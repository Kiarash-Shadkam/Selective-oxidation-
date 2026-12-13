export interface PyTorchModuleFile {
  id: string;
  filename: string;
  titleFa: string;
  descriptionFa: string;
  code: string;
}

export const PYTORCH_MODULES: PyTorchModuleFile[] = [
  {
    id: 'main',
    filename: 'selective_oxidation_pinn.py',
    titleFa: 'حل‌گر اصلی PINN اکسیداسیون انتخابی (PyTorch)',
    descriptionFa:
      'معماری دو-شبکه‌ای همبسته (ThermalPINN + OxidationPINN) با نگاشت فوریه، اعمال سخت شرط اولیه، گرادیان‌گیری خودکار مرتبه دوم و حلقه آموزش Adam + CosineAnnealing.',
    code: `"""
selective_oxidation_pinn.py
Coupled Axisymmetric Physics-Informed Neural Network (PyTorch) for Selective
Laser Oxidation of Crystalline Silicon (c-Si -> SiO2).
"""
from dataclasses import dataclass
import torch
import torch.nn as nn

from physics_models import (
    RHO_SI, SIGMA_SB, EPSILON_SI,
    cp_silicon_torch, k_silicon_torch,
    optical_properties_torch, oxidation_rate_nm_per_s,
)
from adaptive_weights import (
    compute_causal_temporal_weights, update_lra_weights, SelfAdaptivePointWeights,
)

@dataclass
class LaserProcessConfig:
    power_W: float = 7.2
    spot_radius_um: float = 35.0
    wavelength_nm: float = 514.0
    exposure_s: float = 0.08
    t_sub_K: float = 673.15
    p_o2_atm: float = 1.0
    orientation: str = "100"
    x_native_nm: float = 1.5
    R_max_um: float = 180.0
    Z_max_um: float = 120.0
    h_conv: float = 25.0
    enable_massoud: bool = True
    enable_photonic: bool = True

class FourierFeatureLayer(nn.Module):
    def __init__(self, in_dim: int, num_features: int = 64, sigma: float = 3.0):
        super().__init__()
        self.register_buffer("B", torch.randn(in_dim, num_features) * sigma)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        proj = 2.0 * torch.pi * (x @ self.B)
        return torch.cat([x, torch.sin(proj), torch.cos(proj)], dim=-1)

class ThermalPINN(nn.Module):
    """Hard IC: T(r, z, 0) == t_sub_K identically."""
    def __init__(self, t_sub_K: float, dT_scale: float = 1000.0, hidden: int = 128):
        super().__init__()
        self.t_sub_K = t_sub_K
        self.dT_scale = dT_scale
        self.ff = FourierFeatureLayer(in_dim=3, num_features=48, sigma=2.5)
        in_features = 3 + 2 * 48
        self.net = nn.Sequential(
            nn.Linear(in_features, hidden), nn.Tanh(),
            nn.Linear(hidden, hidden), nn.Tanh(),
            nn.Linear(hidden, hidden), nn.Tanh(),
            nn.Linear(hidden, hidden), nn.Tanh(),
            nn.Linear(hidden, 1),
        )

    def forward(self, r_norm: torch.Tensor, z_norm: torch.Tensor, t_norm: torch.Tensor) -> torch.Tensor:
        raw = self.net(self.ff(torch.cat([r_norm, z_norm, t_norm], dim=-1)))
        return self.t_sub_K + t_norm * self.dT_scale * torch.nn.functional.softplus(raw)

class OxidationPINN(nn.Module):
    """Hard IC: x_ox(r, 0) == x_native_nm identically."""
    def __init__(self, x_native_nm: float = 1.5, hidden: int = 64):
        super().__init__()
        self.x_native_nm = x_native_nm
        self.ff = FourierFeatureLayer(in_dim=2, num_features=32, sigma=3.0)
        in_features = 2 + 2 * 32
        self.net = nn.Sequential(
            nn.Linear(in_features, hidden), nn.Tanh(),
            nn.Linear(hidden, hidden), nn.Tanh(),
            nn.Linear(hidden, hidden), nn.Tanh(),
            nn.Linear(hidden, 1),
        )

    def forward(self, r_norm: torch.Tensor, t_norm: torch.Tensor) -> torch.Tensor:
        raw = self.net(self.ff(torch.cat([r_norm, t_norm], dim=-1)))
        return self.x_native_nm + t_norm * 50.0 * torch.nn.functional.softplus(raw)

class SelectiveOxidationSolver:
    def __init__(self, cfg: LaserProcessConfig, device: str = "cpu"):
        self.cfg = cfg
        self.device = torch.device(device)
        self.T_net = ThermalPINN(cfg.t_sub_K).to(self.device)
        self.Ox_net = OxidationPINN(cfg.x_native_nm).to(self.device)
        self.sa_weights = SelfAdaptivePointWeights(n_points=1024).to(self.device)
        self.lambdas = {"bc_top": 10.0, "bc_sym": 5.0, "bc_far": 5.0, "ox_ode": 20.0}

    def sample_collocation(self, n_int: int = 1024, n_bc: int = 256):
        u_r = torch.rand(n_int, 1, device=self.device)
        u_z = torch.rand(n_int, 1, device=self.device)
        r_norm = (0.7 * u_r ** 1.5 + 0.3 * u_r).requires_grad_(True)
        z_norm = (0.7 * u_z ** 1.5 + 0.3 * u_z).requires_grad_(True)
        t_norm = torch.rand(n_int, 1, device=self.device, requires_grad=True)

        r_surf = torch.rand(n_bc, 1, device=self.device, requires_grad=True)
        z_surf = torch.zeros(n_bc, 1, device=self.device, requires_grad=True)
        t_surf = torch.rand(n_bc, 1, device=self.device, requires_grad=True)
        return (r_norm, z_norm, t_norm), (r_surf, z_surf, t_surf)

    def compute_losses(self, interior, surface):
        cfg = self.cfg
        R_m, Z_m, w0_m = cfg.R_max_um * 1e-6, cfg.Z_max_um * 1e-6, cfg.spot_radius_um * 1e-6
        r_n, z_n, t_n = interior
        T = self.T_net(r_n, z_n, t_n)

        dT_dr_n = torch.autograd.grad(T, r_n, torch.ones_like(T), create_graph=True)[0]
        dT_dz_n = torch.autograd.grad(T, z_n, torch.ones_like(T), create_graph=True)[0]
        dT_dt_n = torch.autograd.grad(T, t_n, torch.ones_like(T), create_graph=True)[0]

        k_T, cp_T = k_silicon_torch(T), cp_silicon_torch(T)
        r_phys = torch.clamp(r_n * R_m, min=1e-7)
        flux_r = r_phys * k_T * (dT_dr_n / R_m)
        flux_z = k_T * (dT_dz_n / Z_m)

        d_flux_r = torch.autograd.grad(flux_r, r_n, torch.ones_like(flux_r), create_graph=True)[0] / R_m
        d_flux_z = torch.autograd.grad(flux_z, z_n, torch.ones_like(flux_z), create_graph=True)[0] / Z_m
        div_k_grad_T = d_flux_r / r_phys + d_flux_z

        alpha, R_opt = optical_properties_torch(T, cfg.wavelength_nm)
        I0 = 2.0 * cfg.power_W / (torch.pi * w0_m ** 2)
        is_surface_uv = cfg.wavelength_nm < 400.0
        Q_vol = torch.zeros_like(T) if is_surface_uv else (
            (1.0 - R_opt) * I0 * alpha * torch.exp(-2.0 * (r_phys / w0_m) ** 2 - alpha * (z_n * Z_m))
        )

        Q_scale = max(1e9, 0.65 * I0 / max(w0_m, 1e-6))
        res_pde = (RHO_SI * cp_T * (dT_dt_n / cfg.exposure_s) - div_k_grad_T - Q_vol) / Q_scale
        loss_pde, w_causal = compute_causal_temporal_weights(
            self.sa_weights() * (res_pde ** 2), t_n, n_bins=16, eps_causal=1.2
        )

        r_s, z_s, t_s = surface
        T_s = self.T_net(r_s, z_s, t_s)
        dT_dz_s = torch.autograd.grad(T_s, z_s, torch.ones_like(T_s), create_graph=True)[0] / Z_m
        k_s = k_silicon_torch(T_s)
        _, R_s = optical_properties_torch(T_s, cfg.wavelength_nm)
        I_surf = I0 * torch.exp(-2.0 * ((r_s * R_m) / w0_m) ** 2)
        q_rad_conv = cfg.h_conv * (T_s - 300.0) + EPSILON_SI * SIGMA_SB * (T_s ** 4 - 300.0 ** 4)
        q_in_uv = (1.0 - R_s) * I_surf if is_surface_uv else torch.zeros_like(T_s)
        loss_bc_top = torch.mean(((-k_s * dT_dz_s - q_in_uv + q_rad_conv) / max(1e5, I0 * 0.2)) ** 2)

        r_zero = torch.zeros_like(r_s, requires_grad=True)
        dT_dr_sym = torch.autograd.grad(self.T_net(r_zero, z_s, t_s), r_zero, torch.ones_like(r_s), create_graph=True)[0]
        loss_bc_sym = torch.mean((dT_dr_sym / 1000.0) ** 2)

        loss_bc_far = (
            torch.mean(((self.T_net(torch.ones_like(r_s), torch.rand_like(z_s), t_s) - cfg.t_sub_K) / 1000.0) ** 2)
            + torch.mean(((self.T_net(torch.rand_like(r_s), torch.ones_like(z_s), t_s) - cfg.t_sub_K) / 1000.0) ** 2)
        )

        x_ox = self.Ox_net(r_s, t_s)
        dx_dt = torch.autograd.grad(x_ox, t_s, torch.ones_like(x_ox), create_graph=True)[0] / cfg.exposure_s
        rate = oxidation_rate_nm_per_s(
            T_s.detach(), x_ox, I_surf, cfg.wavelength_nm,
            cfg.p_o2_atm, cfg.orientation, cfg.enable_massoud, cfg.enable_photonic
        )
        loss_ox = torch.mean(((dx_dt - rate) * cfg.exposure_s / 5.0) ** 2)

        return loss_pde, {"bc_top": loss_bc_top, "bc_sym": loss_bc_sym, "bc_far": loss_bc_far, "ox_ode": loss_ox}, w_causal`,
  },
  {
    id: 'physics',
    filename: 'physics_models.py',
    titleFa: 'ثوابت و معادلات واقعی فیزیک سیلیکون',
    descriptionFa:
      'معادله شومات NIST-JANAF برای Cp(T)، رابطه گلس‌برنر-اسلک برای k(T)، خواص اپتیکی جلیسون-مودین و سینتیک Deal-Grove + Massoud + Young-Tiller.',
    code: `"""
physics_models.py
Real thermophysical, optical, and oxidation kinetic properties for crystalline silicon.
"""
import torch

K_BOLTZMANN_EV = 8.617333262e-5  # eV / K
SIGMA_SB = 5.670374419e-8        # W / (m^2 K^4)
H_PLANCK = 6.62607015e-34        # J * s
C_LIGHT = 2.99792458e8           # m / s
Q_ELECTRON = 1.602176634e-19     # J / eV
RHO_SI = 2329.0                  # kg / m^3
MOLAR_MASS_SI = 0.0280855        # kg / mol
T_MELT_SI = 1687.0               # K
EPSILON_SI = 0.68

def cp_silicon_torch(T: torch.Tensor) -> torch.Tensor:
    """NIST-JANAF WebBook Shomate equation for c-Si (298-1685 K)."""
    t_s = torch.clamp(T, min=298.0, max=T_MELT_SI) / 1000.0
    cp_molar = 22.81719 + 3.899510 * t_s - 0.082885 * t_s**2 + 0.042111 * t_s**3 - 0.354063 / t_s**2
    return cp_molar / MOLAR_MASS_SI

def k_silicon_torch(T: torch.Tensor) -> torch.Tensor:
    """Glassbrenner & Slack (1964) thermal conductivity k(T) = 150 * (T/300)^(-1.33)."""
    return 150.0 * torch.pow(torch.clamp(T, min=250.0, max=T_MELT_SI) / 300.0, -1.33)

def optical_properties_torch(T: torch.Tensor, wavelength_nm: float, orientation: str = "100"):
    """Jellison & Modine (1982, 1994) + Drude IR R(T) alpha(lambda, T) & reflectivity R(lambda, T)."""
    Tc = torch.clamp(T, min=290.0, max=T_MELT_SI)
    if abs(wavelength_nm - 355.0) < 15.0:
        base_R = torch.clamp(0.57 - 4.0e-5 * (Tc - 300.0), 0.48, 0.62)
        R = torch.clamp(base_R - 0.015, min=0.45) if orientation == "poly_topcon" else base_R
        return 1.07e8 * torch.ones_like(Tc), R
    elif abs(wavelength_nm - 514.0) < 15.0:
        return 1.45e6 * torch.exp((Tc - 300.0) / 430.0), torch.clamp(0.382 + 5.0e-5 * (Tc - 300.0), 0.35, 0.48)
    elif abs(wavelength_nm - 532.0) < 18.0:
        return 7.80e5 * torch.exp((Tc - 300.0) / 430.0), torch.clamp(0.372 + 4.8e-5 * (Tc - 300.0), 0.34, 0.47)
    else:
        Eg_T = 1.169 - (4.73e-4 * Tc**2) / (Tc + 636.0)
        thermal_carrier = torch.exp(-Eg_T / (2.0 * K_BOLTZMANN_EV * Tc))
        alpha = 1.5e2 + 3.5e6 * thermal_carrier
        R_drude = torch.clamp(0.30 + 0.65 * thermal_carrier, max=0.39)
        return alpha, R_drude

def oxidation_rate_nm_per_s(
    T_surface: torch.Tensor, x_ox_nm: torch.Tensor, I_surface_W_m2: torch.Tensor,
    wavelength_nm: float, p_o2_atm: float = 1.0, orientation: str = "100",
    enable_massoud: bool = True, enable_photonic: bool = True,
) -> torch.Tensor:
    T_s = torch.clamp(T_surface, min=300.0, max=T_MELT_SI)
    B0_nm2_s = 7.72e2 * (1.0e6 / 3600.0)
    orient_factor = 1.0 if orientation == "111" else (2.8 / 1.68 if orientation == "poly_topcon" else 1.0 / 1.68)
    diff_factor = 1.25 if orientation == "poly_topcon" else 1.0
    BA0_nm_s = 6.23e6 * orient_factor * (1000.0 / 3600.0)
    B = p_o2_atm * B0_nm2_s * diff_factor * torch.exp(-1.23 / (K_BOLTZMANN_EV * T_s))
    B_over_A = p_o2_atm * BA0_nm_s * torch.exp(-2.00 / (K_BOLTZMANN_EV * T_s))
    A = B / (B_over_A + 1e-30)
    rate = B / (2.0 * x_ox_nm + A + 1e-12)

    if enable_massoud:
        m_scale = 2.8 if orientation == "poly_topcon" else 1.0
        C1 = (1.1e8 * 1000.0 / 3600.0) * torch.exp(-2.15 / (K_BOLTZMANN_EV * T_s))
        C2 = (1.6e6 * 1000.0 / 3600.0) * torch.exp(-2.30 / (K_BOLTZMANN_EV * T_s))
        rate = rate + p_o2_atm * m_scale * (C1 * torch.exp(-x_ox_nm / 1.0) + C2 * torch.exp(-x_ox_nm / 7.0))

    if enable_photonic:
        h_nu_eV = (H_PLANCK * C_LIGHT / (wavelength_nm * 1e-9)) / Q_ELECTRON
        if h_nu_eV > 1.12:
            alpha, refl = optical_properties_torch(T_s, wavelength_nm, orientation)
            phi_abs = ((1.0 - refl) * I_surface_W_m2) / (h_nu_eV * Q_ELECTRON)
            capture_frac = (alpha * 1.5e-7) / (1.0 + alpha * 1.5e-7)
            ipe_factor = 1.0 + 3.2 * (h_nu_eV - 3.15) if h_nu_eV > 3.15 else 1.0
            kappa = 0.48 * min(2.4, (h_nu_eV - 1.12) / 1.29) * capture_frac * ipe_factor
            rate = rate * (1.0 + kappa * (phi_abs / 1.0e25))
    return rate`,
  },
  {
    id: 'weights',
    filename: 'adaptive_weights.py',
    titleFa: 'وزن‌دهی تطبیقی، علّی و خودتنظیم (Wang / McClenny)',
    descriptionFa:
      'پیاده‌سازی سه‌گانه وزن‌دهی‌های پیشنهادی مقالات مرجع PINN برای غلبه بر سفتی حرارتی لیزر و شروط مرزی.',
    code: `"""
adaptive_weights.py
1. Causal Temporal Weighting (Wang, Sankaran & Perdikaris, JCP 2024)
2. Gradient-Norm Learning Rate Annealing / LRA (Wang, Teng & Perdikaris, SISC 2021)
3. Self-Adaptive Pointwise Weights (McClenny & Braga-Neto, JCP 2023)
"""
import torch
import torch.nn as nn

def compute_causal_temporal_weights(pde_residuals_sq: torch.Tensor, t_norm: torch.Tensor, n_bins: int = 16, eps_causal: float = 1.0):
    edges = torch.linspace(0.0, 1.0 + 1e-6, n_bins + 1, device=t_norm.device)
    bin_losses = []
    for i in range(n_bins):
        mask = (t_norm >= edges[i]) & (t_norm < edges[i + 1])
        bin_losses.append(pde_residuals_sq[mask].mean() if mask.any() else torch.tensor(0.0, device=t_norm.device))
    bin_losses_t = torch.stack(bin_losses)
    prev_cum = torch.cat([torch.zeros(1, device=t_norm.device), torch.cumsum(bin_losses_t.detach(), dim=0)[:-1]])
    w_bins = torch.exp(-eps_causal * prev_cum)
    return torch.sum(w_bins * bin_losses_t) / n_bins, w_bins

def update_lra_weights(model: nn.Module, loss_pde: torch.Tensor, loss_terms: dict, current_lambdas: dict, alpha: float = 0.1, max_lambda: float = 1e4):
    params = [p for p in model.parameters() if p.requires_grad]
    grads_pde = torch.autograd.grad(loss_pde, params, retain_graph=True, allow_unused=True)
    max_grad_pde = max(g.abs().max().item() for g in grads_pde if g is not None)
    new_lambdas = dict(current_lambdas)
    for name, loss_k in loss_terms.items():
        if not loss_k.requires_grad:
            continue
        grads_k = torch.autograd.grad(loss_k, params, retain_graph=True, allow_unused=True)
        valid = [g.abs().mean().item() for g in grads_k if g is not None]
        mean_grad_k = (sum(valid) / max(1, len(valid))) + 1e-12
        lam_hat = min(max_lambda, max_grad_pde / mean_grad_k)
        new_lambdas[name] = (1.0 - alpha) * current_lambdas[name] + alpha * lam_hat
    return new_lambdas

class SelfAdaptivePointWeights(nn.Module):
    def __init__(self, n_points: int, init_val: float = 1.0):
        super().__init__()
        self.raw_weights = nn.Parameter(torch.full((n_points, 1), init_val))

    def forward(self) -> torch.Tensor:
        return torch.nn.functional.softplus(self.raw_weights) ** 2`,
  },
];
