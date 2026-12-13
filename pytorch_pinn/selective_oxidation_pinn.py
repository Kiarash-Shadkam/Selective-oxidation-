"""
selective_oxidation_pinn.py
---------------------------
Coupled Axisymmetric Physics-Informed Neural Network (PyTorch) for Selective
Laser Oxidation of Crystalline Silicon (c-Si -> SiO2).

Architecture highlights:
  - Dimensionless coordinate scaling (r/R_max, z/Z_max, t/t_max)
  - Random Fourier Feature embeddings (Tancik et al. 2020; Wang et al. 2021)
    to capture sharp Gaussian beam spatial gradients (w0 ~ 10-100 um)
  - Hard-enforced Initial Conditions:
      T(r, z, 0) = T_sub  and  x_ox(r, 0) = x_native
  - Coupled dual-network solver:
      1) Thermal Net: 2D axisymmetric nonlinear heat PDE with T-dependent k(T), Cp(T), alpha(T), R(T)
      2) Oxidation Net: Deal-Grove + Massoud thin-oxide + Young-Tiller photonic kinetics ODE
  - Three adaptive weighting modules: Causal temporal weights, Gradient-Norm LRA, SA-PINN
"""

from dataclasses import dataclass
import torch
import torch.nn as nn

from physics_models import (
    RHO_SI,
    SIGMA_SB,
    EPSILON_SI,
    cp_silicon_torch,
    k_silicon_torch,
    optical_properties_torch,
    oxidation_rate_nm_per_s,
)
from adaptive_weights import (
    compute_causal_temporal_weights,
    update_lra_weights,
    SelfAdaptivePointWeights,
)


@dataclass
class LaserProcessConfig:
    power_W: float = 8.0
    spot_radius_um: float = 35.0
    wavelength_nm: float = 514.0
    exposure_s: float = 0.05
    t_sub_K: float = 673.15          # 400 C substrate bias
    p_o2_atm: float = 1.0
    orientation: str = "100"
    x_native_nm: float = 1.5
    R_max_um: float = 180.0
    Z_max_um: float = 120.0
    h_conv: float = 25.0             # W / (m^2 K)
    enable_massoud: bool = True
    enable_photonic: bool = True


class FourierFeatureLayer(nn.Module):
    def __init__(self, in_dim: int, num_features: int = 64, sigma: float = 3.0):
        super().__init__()
        B = torch.randn(in_dim, num_features) * sigma
        self.register_buffer("B", B)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        proj = 2.0 * torch.pi * (x @ self.B)
        return torch.cat([x, torch.sin(proj), torch.cos(proj)], dim=-1)


class ThermalPINN(nn.Module):
    """Predicts T(r, z, t) [K] with exact hard initial condition T(r, z, 0) = T_sub."""

    def __init__(self, t_sub_K: float, dT_scale: float = 1000.0, hidden: int = 128):
        super().__init__()
        self.t_sub_K = t_sub_K
        self.dT_scale = dT_scale
        self.ff = FourierFeatureLayer(in_dim=3, num_features=48, sigma=2.5)
        in_features = 3 + 2 * 48
        self.net = nn.Sequential(
            nn.Linear(in_features, hidden),
            nn.Tanh(),
            nn.Linear(hidden, hidden),
            nn.Tanh(),
            nn.Linear(hidden, hidden),
            nn.Tanh(),
            nn.Linear(hidden, hidden),
            nn.Tanh(),
            nn.Linear(hidden, 1),
        )

    def forward(self, r_norm: torch.Tensor, z_norm: torch.Tensor, t_norm: torch.Tensor) -> torch.Tensor:
        inp = torch.cat([r_norm, z_norm, t_norm], dim=-1)
        raw = self.net(self.ff(inp))
        # Hard IC enforcement: at t_norm = 0, T == t_sub_K identically
        delta_T = t_norm * self.dT_scale * torch.nn.functional.softplus(raw)
        return self.t_sub_K + delta_T


class OxidationPINN(nn.Module):
    """Predicts oxide thickness x_ox(r, t) [nm] with exact IC x_ox(r, 0) = x_native."""

    def __init__(self, x_native_nm: float = 1.5, hidden: int = 64):
        super().__init__()
        self.x_native_nm = x_native_nm
        self.ff = FourierFeatureLayer(in_dim=2, num_features=32, sigma=3.0)
        in_features = 2 + 2 * 32
        self.net = nn.Sequential(
            nn.Linear(in_features, hidden),
            nn.Tanh(),
            nn.Linear(hidden, hidden),
            nn.Tanh(),
            nn.Linear(hidden, hidden),
            nn.Tanh(),
            nn.Linear(hidden, 1),
        )

    def forward(self, r_norm: torch.Tensor, t_norm: torch.Tensor) -> torch.Tensor:
        inp = torch.cat([r_norm, t_norm], dim=-1)
        raw = self.net(self.ff(inp))
        # Hard IC enforcement + positive oxide growth guarantee
        growth = t_norm * 50.0 * torch.nn.functional.softplus(raw)
        return self.x_native_nm + growth


class SelectiveOxidationSolver:
    def __init__(self, cfg: LaserProcessConfig, device: str = "cpu"):
        self.cfg = cfg
        self.device = torch.device(device)
        self.T_net = ThermalPINN(cfg.t_sub_K).to(self.device)
        self.Ox_net = OxidationPINN(cfg.x_native_nm).to(self.device)
        self.sa_weights = SelfAdaptivePointWeights(n_points=1024).to(self.device)

        self.lambdas = {"bc_top": 10.0, "bc_sym": 5.0, "bc_far": 5.0, "ox_ode": 20.0}

    def sample_collocation(self, n_int: int = 1024, n_bc: int = 256):
        # Importance-biased sampling near laser spot (r=0, z=0) via squared uniform
        u_r = torch.rand(n_int, 1, device=self.device)
        u_z = torch.rand(n_int, 1, device=self.device)
        r_norm = (0.7 * u_r ** 1.5 + 0.3 * u_r).requires_grad_(True)
        z_norm = (0.7 * u_z ** 1.5 + 0.3 * u_z).requires_grad_(True)
        t_norm = torch.rand(n_int, 1, device=self.device, requires_grad=True)

        # Surface (z=0) points for radiation/convection BC & oxidation coupling
        r_surf = torch.rand(n_bc, 1, device=self.device, requires_grad=True)
        z_surf = torch.zeros(n_bc, 1, device=self.device, requires_grad=True)
        t_surf = torch.rand(n_bc, 1, device=self.device, requires_grad=True)
        return (r_norm, z_norm, t_norm), (r_surf, z_surf, t_surf)

    def compute_losses(self, interior, surface):
        cfg = self.cfg
        R_m = cfg.R_max_um * 1e-6
        Z_m = cfg.Z_max_um * 1e-6
        w0_m = cfg.spot_radius_um * 1e-6
        t_max = cfg.exposure_s

        r_n, z_n, t_n = interior
        T = self.T_net(r_n, z_n, t_n)

        # First derivatives (chain rule to physical coordinates)
        dT_dr_n = torch.autograd.grad(T, r_n, torch.ones_like(T), create_graph=True)[0]
        dT_dz_n = torch.autograd.grad(T, z_n, torch.ones_like(T), create_graph=True)[0]
        dT_dt_n = torch.autograd.grad(T, t_n, torch.ones_like(T), create_graph=True)[0]

        k_T = k_silicon_torch(T)
        cp_T = cp_silicon_torch(T)

        r_phys = torch.clamp(r_n * R_m, min=1e-7)
        flux_r = r_phys * k_T * (dT_dr_n / R_m)
        flux_z = k_T * (dT_dz_n / Z_m)

        d_flux_r_dr = torch.autograd.grad(flux_r, r_n, torch.ones_like(flux_r), create_graph=True)[0] / R_m
        d_flux_z_dz = torch.autograd.grad(flux_z, z_n, torch.ones_like(flux_z), create_graph=True)[0] / Z_m

        div_k_grad_T = d_flux_r_dr / r_phys + d_flux_z_dz
        dT_dt = dT_dt_n / t_max

        alpha, R_opt = optical_properties_torch(T, cfg.wavelength_nm)
        I0 = 2.0 * cfg.power_W / (torch.pi * w0_m ** 2)
        z_phys = z_n * Z_m

        # Volumetric Beer-Lambert heating (for UV < 400nm, treated via surface flux BC)
        is_surface_uv = cfg.wavelength_nm < 400.0
        if is_surface_uv:
            Q_vol = torch.zeros_like(T)
        else:
            Q_vol = (1.0 - R_opt) * I0 * alpha * torch.exp(
                -2.0 * (r_phys / w0_m) ** 2 - alpha * z_phys
            )

        # Dimensionless PDE residual (scaled by characteristic power density)
        Q_scale = max(1e9, (1.0 - 0.35) * I0 / max(w0_m, 1e-6))
        res_pde = (RHO_SI * cp_T * dT_dt - div_k_grad_T - Q_vol) / Q_scale

        # Self-adaptive pointwise weights + Causal temporal weighting
        sa_m = self.sa_weights()
        loss_pde, w_causal = compute_causal_temporal_weights(
            sa_m * (res_pde ** 2), t_n, n_bins=16, eps_causal=1.2
        )

        # Top Surface Boundary Condition (z = 0): -k dT/dz = q_laser_uv - h(T-Tinf) - eps*sigma*(T^4-Tinf^4)
        r_s, z_s, t_s = surface
        T_s = self.T_net(r_s, z_s, t_s)
        dT_dz_s = torch.autograd.grad(T_s, z_s, torch.ones_like(T_s), create_graph=True)[0] / Z_m
        k_s = k_silicon_torch(T_s)
        _, R_s = optical_properties_torch(T_s, cfg.wavelength_nm)
        I_surf = I0 * torch.exp(-2.0 * ((r_s * R_m) / w0_m) ** 2)
        q_rad_conv = cfg.h_conv * (T_s - 300.0) + EPSILON_SI * SIGMA_SB * (T_s ** 4 - 300.0 ** 4)
        q_in_uv = (1.0 - R_s) * I_surf if is_surface_uv else torch.zeros_like(T_s)

        res_bc_top = (-k_s * dT_dz_s - q_in_uv + q_rad_conv) / max(1e5, I0 * 0.2)
        loss_bc_top = torch.mean(res_bc_top ** 2)

        # Symmetry BC at r = 0: dT/dr = 0
        r_zero = torch.zeros_like(r_s, requires_grad=True)
        T_sym = self.T_net(r_zero, z_s, t_s)
        dT_dr_sym = torch.autograd.grad(T_sym, r_zero, torch.ones_like(T_sym), create_graph=True)[0]
        loss_bc_sym = torch.mean((dT_dr_sym / 1000.0) ** 2)

        # Far-field Dirichlet BC at r = R_max or z = Z_max: T = T_sub
        r_far = torch.ones_like(r_s)
        z_far = torch.ones_like(z_s)
        T_far_r = self.T_net(r_far, torch.rand_like(z_s), t_s)
        T_far_z = self.T_net(torch.rand_like(r_s), z_far, t_s)
        loss_bc_far = (
            torch.mean(((T_far_r - cfg.t_sub_K) / 1000.0) ** 2)
            + torch.mean(((T_far_z - cfg.t_sub_K) / 1000.0) ** 2)
        )

        # Coupled Selective Oxidation Kinetics ODE at surface z = 0
        x_ox = self.Ox_net(r_s, t_s)
        dx_dt_n = torch.autograd.grad(x_ox, t_s, torch.ones_like(x_ox), create_graph=True)[0]
        dx_dt = dx_dt_n / t_max
        kinetic_rate = oxidation_rate_nm_per_s(
            T_surface=T_s.detach(),
            x_ox_nm=x_ox,
            I_surface_W_m2=I_surf,
            wavelength_nm=cfg.wavelength_nm,
            p_o2_atm=cfg.p_o2_atm,
            orientation=cfg.orientation,
            enable_massoud=cfg.enable_massoud,
            enable_photonic=cfg.enable_photonic,
        )
        res_ox = (dx_dt - kinetic_rate) * t_max / 5.0
        loss_ox = torch.mean(res_ox ** 2)

        return loss_pde, {
            "bc_top": loss_bc_top,
            "bc_sym": loss_bc_sym,
            "bc_far": loss_bc_far,
            "ox_ode": loss_ox,
        }, w_causal

    def train(self, epochs: int = 2000, lr: float = 1e-3):
        opt_net = torch.optim.Adam(
            list(self.T_net.parameters()) + list(self.Ox_net.parameters()), lr=lr
        )
        opt_sa = torch.optim.Adam(self.sa_weights.parameters(), lr=5e-3, maximize=True)
        scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(opt_net, T_max=epochs)

        interior, surface = self.sample_collocation()
        for epoch in range(1, epochs + 1):
            opt_net.zero_grad()
            opt_sa.zero_grad()

            loss_pde, aux, w_causal = self.compute_losses(interior, surface)
            if epoch % 25 == 0:
                self.lambdas = update_lra_weights(
                    self.T_net, loss_pde, aux, self.lambdas, alpha=0.1
                )

            total_loss = loss_pde + sum(self.lambdas[k] * v for k, v in aux.items())
            total_loss.backward()
            opt_net.step()
            opt_sa.step()
            scheduler.step()

            if epoch % 200 == 0:
                interior, surface = self.sample_collocation()
                print(
                    f"Epoch {epoch:04d} | PDE: {loss_pde.item():.3e} | "
                    f"BC_top: {aux['bc_top'].item():.3e} | Ox_ODE: {aux['ox_ode'].item():.3e}"
                )


if __name__ == "__main__":
    cfg = LaserProcessConfig(
        power_W=8.0, spot_radius_um=35.0, wavelength_nm=514.0, exposure_s=0.05
    )
    solver = SelectiveOxidationSolver(cfg)
    solver.train(epochs=1000)
