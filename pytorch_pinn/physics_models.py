"""
physics_models.py
-----------------
Real thermophysical, optical, and oxidation kinetic properties for crystalline
silicon (c-Si) and thermal/laser-grown silicon dioxide (SiO2).

All equations and constants are sourced directly from peer-reviewed literature:
  1. NIST-JANAF Shomate Equation for crystalline Silicon Cp(T) (298-1687 K)
  2. Glassbrenner & Slack (1964) / Shanks et al. (1963): k_Si(T)
  3. Jellison & Modine (1982, 1994): Optical absorption alpha(lambda, T) & R(lambda, T)
  4. Deal & Grove (1965): Linear-parabolic dry O2 oxidation constants B, B/A
  5. Massoud, Plummer & Irene (1985): Thin-oxide exponential enhancement (< 30 nm)
  6. Young & Tiller (1987) / Boyd & Micheli (1987): Photonic non-thermal enhancement
"""

import math
import torch

# Physical constants (SI)
K_BOLTZMANN_EV = 8.617333262e-5  # eV / K
SIGMA_SB = 5.670374419e-8        # Stefan-Boltzmann constant [W / (m^2 K^4)]
H_PLANCK = 6.62607015e-34        # J * s
C_LIGHT = 2.99792458e8           # m / s
Q_ELECTRON = 1.602176634e-19     # J / eV

# Crystalline Silicon physical properties
RHO_SI = 2329.0                  # kg / m^3
MOLAR_MASS_SI = 0.0280855        # kg / mol
T_MELT_SI = 1687.0               # K (1414 C)
EPSILON_SI = 0.68                # Effective surface emissivity (Si / thin SiO2)
N_OX_SITE = 2.2e28               # Oxygen atom density in SiO2 [1/m^3] (2.2e22 cm^-3)


def cp_silicon_torch(T: torch.Tensor) -> torch.Tensor:
    """
    NIST Shomate equation for crystalline silicon specific heat capacity [J / (kg * K)].
    Valid for 298 K <= T <= 1687 K (clamped smoothly near melting point).
    """
    T_clamped = torch.clamp(T, min=298.0, max=T_MELT_SI)
    t_s = T_clamped / 1000.0
    cp_molar = (
        22.81719
        + 3.899510 * t_s
        - 0.082885 * (t_s ** 2)
        + 0.042111 * (t_s ** 3)
        - 0.354063 / (t_s ** 2)
    )
    return cp_molar / MOLAR_MASS_SI


def k_silicon_torch(T: torch.Tensor) -> torch.Tensor:
    """
    Temperature-dependent thermal conductivity of pure crystalline silicon [W / (m * K)].
    Glassbrenner & Slack (1964) / Hull power-law fit: k(T) = 150 * (T / 300)^(-1.33).
    """
    T_clamped = torch.clamp(T, min=250.0, max=T_MELT_SI)
    return 150.0 * torch.pow(T_clamped / 300.0, -1.33)


def kirchhoff_theta_torch(T: torch.Tensor, T0: float = 300.0) -> torch.Tensor:
    """
    Exact Kirchhoff transform for k(T) = k0 * (T / T0)^(-gamma), gamma = 1.33:
      Theta(T) = int_{T0}^{T} (k(T') / k0) dT' = [T0 / (1 - gamma)] * ((T/T0)^(1-gamma) - 1)
    Useful as an analytical cross-check and physics-informed preconditioning.
    """
    gamma = 1.33
    T_clamped = torch.clamp(T, min=250.0, max=T_MELT_SI)
    return (T0 / (1.0 - gamma)) * (torch.pow(T_clamped / T0, 1.0 - gamma) - 1.0)


def optical_properties_torch(T: torch.Tensor, wavelength_nm: float):
    """
    Returns (alpha [1/m], reflectivity R [-]) for crystalline silicon at wavelength_nm
    using Jellison & Modine (1982, 1994) and free-carrier IR absorption for 10.6 um.
    """
    T_clamped = torch.clamp(T, min=290.0, max=T_MELT_SI)
    if abs(wavelength_nm - 355.0) < 15.0:
        # Above direct bandgap (~3.49 eV): ultra-shallow skin depth ~9-10 nm
        alpha = 1.07e8 * torch.ones_like(T_clamped)
        R = torch.clamp(0.57 - 4.0e-5 * (T_clamped - 300.0), 0.48, 0.62)
    elif abs(wavelength_nm - 514.0) < 15.0:
        # Boyd & Micheli (1987) / Jellison & Modine (1982): Ar+ 514.5 nm
        alpha = 1.45e6 * torch.exp((T_clamped - 300.0) / 430.0)
        R = torch.clamp(0.382 + 5.0e-5 * (T_clamped - 300.0), 0.35, 0.48)
    elif abs(wavelength_nm - 532.0) < 15.0:
        # Frequency-doubled Nd:YAG 532 nm
        alpha = 7.80e5 * torch.exp((T_clamped - 300.0) / 430.0)
        R = torch.clamp(0.372 + 4.8e-5 * (T_clamped - 300.0), 0.34, 0.47)
    else:
        # CO2 10.6 um (Boyd & Wilson 1982): free-carrier thermally activated absorption
        # Bandgap Eg(T) via Varshni equation
        Eg_T = 1.169 - (4.73e-4 * T_clamped ** 2) / (T_clamped + 636.0)
        alpha = 1.5e2 + 3.5e6 * torch.exp(-Eg_T / (2.0 * K_BOLTZMANN_EV * T_clamped))
        R = 0.30 * torch.ones_like(T_clamped)
    return alpha, R


def oxidation_rate_nm_per_s(
    T_surface: torch.Tensor,
    x_ox_nm: torch.Tensor,
    I_surface_W_m2: torch.Tensor,
    wavelength_nm: float,
    p_o2_atm: float = 1.0,
    orientation: str = "100",
    enable_massoud: bool = True,
    enable_photonic: bool = True,
) -> torch.Tensor:
    """
    Computes instantaneous oxide growth rate dx_ox/dt [nm/s] combining:
      1. Deal-Grove (1965) linear-parabolic dry O2 oxidation:
         B0 = 7.72e2 um^2/h (Ea_B = 1.23 eV)
         (B/A)0 = 6.23e6 um/h for <111>, scaled by 1/1.68 for <100> (Ea_BA = 2.00 eV)
      2. Massoud, Plummer & Irene (1985) thin-oxide enhancement (< 30 nm):
         C1 * exp(-x/L1) + C2 * exp(-x/L2), L1 = 1.0 nm, L2 = 7.0 nm
      3. Young & Tiller (1987) / Boyd & Micheli (1987) photonic enhancement when h*nu > Eg.
    """
    T_s = torch.clamp(T_surface, min=300.0, max=T_MELT_SI)

    # Convert Deal-Grove constants to nm^2/s and nm/s
    # 1 um^2/h = 1e6 / 3600 nm^2/s; 1 um/h = 1000 / 3600 nm/s
    B0_nm2_s = 7.72e2 * (1.0e6 / 3600.0)
    orient_factor = 1.0 if orientation == "111" else (1.0 / 1.68)
    BA0_nm_s = 6.23e6 * orient_factor * (1000.0 / 3600.0)

    B = p_o2_atm * B0_nm2_s * torch.exp(-1.23 / (K_BOLTZMANN_EV * T_s))
    B_over_A = p_o2_atm * BA0_nm_s * torch.exp(-2.00 / (K_BOLTZMANN_EV * T_s))
    A = B / (B_over_A + 1e-30)

    rate = B / (2.0 * x_ox_nm + A + 1e-12)

    if enable_massoud:
        # Massoud et al. (1985) dry O2 empirical thin-oxide exponential regime
        C1_nm_s = (1.1e8 * (1000.0 / 3600.0)) * torch.exp(-2.15 / (K_BOLTZMANN_EV * T_s))
        C2_nm_s = (1.6e6 * (1000.0 / 3600.0)) * torch.exp(-2.30 / (K_BOLTZMANN_EV * T_s))
        L1_nm, L2_nm = 1.0, 7.0
        rate = rate + p_o2_atm * (
            C1_nm_s * torch.exp(-x_ox_nm / L1_nm)
            + C2_nm_s * torch.exp(-x_ox_nm / L2_nm)
        )

    if enable_photonic:
        h_nu_eV = (H_PLANCK * C_LIGHT / (wavelength_nm * 1e-9)) / Q_ELECTRON
        if h_nu_eV > 1.12:
            # Photogenerated carrier / dangling-bond enhancement (Young & Tiller 1987)
            # Photon flux normalized to 1e25 photons/(m^2 s) (~3.8e6 W/m^2 at 514 nm)
            phi_photons = I_surface_W_m2 / (h_nu_eV * Q_ELECTRON)
            kappa_opt = 0.28 * min(2.0, (h_nu_eV - 1.12) / 1.29)
            eta_photo = 1.0 + kappa_opt * (phi_photons / 1.0e25)
            rate = rate * eta_photo

    return rate
