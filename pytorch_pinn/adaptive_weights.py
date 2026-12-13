"""
adaptive_weights.py
-------------------
Literature-grounded adaptive loss weighting and collocation refinement methods
critical for stiff laser-induced selective oxidation PINNs:

  1. Causal Temporal Weighting (Wang, Sankaran & Perdikaris, JCP 2024 / arXiv:2203.07404):
     Enforces strict physical causality across time windows so early laser heating
     converges before downstream thermal diffusion and oxidation kinetics.
  2. Gradient-Norm Learning Rate Annealing / LRA (Wang, Teng & Perdikaris, SISC 2021):
     Balances gradient magnitudes between stiff PDE residuals and boundary fluxes.
  3. Self-Adaptive Pointwise Masking (McClenny & Braga-Neto, JCP 2023):
     Learnable collocation weights updated via gradient ascent at high-gradient
     laser spot (r=0, z=0) regions.
  4. Residual-Based Adaptive Refinement / RAR (Lu et al., SIAM Review 2021):
     Concentrates collocation points where PDE/oxidation residuals peak.
"""

import torch
import torch.nn as nn


def compute_causal_temporal_weights(
    pde_residuals_sq: torch.Tensor,
    t_norm: torch.Tensor,
    n_bins: int = 16,
    eps_causal: float = 1.0,
) -> tuple[torch.Tensor, torch.Tensor]:
    """
    Partitions [0, 1] normalized time into `n_bins` ordered chunks and computes
    causal weights w_i = exp(-eps_causal * sum_{k < i} L_k).
    """
    edges = torch.linspace(0.0, 1.0 + 1e-6, n_bins + 1, device=t_norm.device)
    bin_losses = []
    bin_masks = []
    for i in range(n_bins):
        mask = (t_norm >= edges[i]) & (t_norm < edges[i + 1])
        bin_masks.append(mask)
        if mask.any():
            bin_losses.append(pde_residuals_sq[mask].mean())
        else:
            bin_losses.append(torch.tensor(0.0, device=t_norm.device))

    bin_losses_t = torch.stack(bin_losses)
    # Cumulative sum strictly preceding bin i
    cumsum = torch.cumsum(bin_losses_t.detach(), dim=0)
    prev_cum = torch.cat([torch.zeros(1, device=t_norm.device), cumsum[:-1]])
    w_bins = torch.exp(-eps_causal * prev_cum)

    weighted_loss = torch.sum(w_bins * bin_losses_t) / n_bins
    return weighted_loss, w_bins


def update_lra_weights(
    model: nn.Module,
    loss_pde: torch.Tensor,
    loss_terms: dict[str, torch.Tensor],
    current_lambdas: dict[str, float],
    alpha: float = 0.1,
    max_lambda: float = 1e4,
) -> dict[str, float]:
    """
    Wang, Teng & Perdikaris (2021) Learning Rate Annealing (LRA):
      lambda_hat_k = max(|grad_theta L_pde|) / mean(|grad_theta L_k|)
      lambda_k <- (1 - alpha) * lambda_k + alpha * lambda_hat_k
    """
    params = [p for p in model.parameters() if p.requires_grad]

    grads_pde = torch.autograd.grad(
        loss_pde, params, retain_graph=True, allow_unused=True
    )
    max_grad_pde = max(
        g.abs().max().item() for g in grads_pde if g is not None
    )

    new_lambdas = dict(current_lambdas)
    for name, loss_k in loss_terms.items():
        if not loss_k.requires_grad:
            continue
        grads_k = torch.autograd.grad(
            loss_k, params, retain_graph=True, allow_unused=True
        )
        valid = [g.abs().mean().item() for g in grads_k if g is not None]
        mean_grad_k = (sum(valid) / max(1, len(valid))) + 1e-12
        lam_hat = min(max_lambda, max_grad_pde / mean_grad_k)
        new_lambdas[name] = (1.0 - alpha) * current_lambdas[name] + alpha * lam_hat

    return new_lambdas


class SelfAdaptivePointWeights(nn.Module):
    """
    McClenny & Braga-Neto (2023) SA-PINN pointwise attention weights:
      m(lambda) = softplus(lambda) or lambda^2, optimized via gradient ascent.
    """

    def __init__(self, n_points: int, init_val: float = 1.0):
        super().__init__()
        self.raw_weights = nn.Parameter(torch.full((n_points, 1), init_val))

    def forward(self) -> torch.Tensor:
        return torch.nn.functional.softplus(self.raw_weights) ** 2
