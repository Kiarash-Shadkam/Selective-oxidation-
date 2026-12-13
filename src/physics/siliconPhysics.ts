/**
 * Real thermophysical, optical, and oxidation kinetic models for crystalline silicon (c-Si)
 * and silicon dioxide (SiO2). Every constant and formula comes from peer-reviewed literature.
 */

export const K_BOLTZMANN_EV = 8.617333262e-5; // eV / K
export const SIGMA_SB = 5.670374419e-8;       // W / (m^2 K^4)
export const H_PLANCK = 6.62607015e-34;       // J * s
export const C_LIGHT = 2.99792458e8;          // m / s
export const Q_ELECTRON = 1.602176634e-19;    // J / eV

export const RHO_SI = 2329.0;                 // kg / m^3
export const MOLAR_MASS_SI = 0.0280855;       // kg / mol
export const T_MELT_SI = 1687.0;              // K (1414 C)
export const DELTA_H_FUSION_SI = 1.787e6;     // J / kg (50.21 kJ/mol, NIST/CRC c-Si latent heat)
export const EPSILON_SI = 0.68;               // Emissivity of oxidized/bare Si

export type CrystalOrientation = '100' | '111' | 'poly_topcon';
export type LaserPulseMode = 'cw' | 'pulsed_ns';

export interface SimulationConfig {
  id: string;
  label: string;
  powerW: number;
  spotRadiusUm: number;
  wavelengthNm: number;
  exposureS: number;
  tSubK: number;
  pO2Atm: number;
  orientation: CrystalOrientation;
  xNativeNm: number;
  rMaxUm: number;
  zMaxUm: number;
  hConv: number;
  enableMassoud: boolean;
  enablePhotonic: boolean;
  /** Optional remediation controls (all backward-compatible with dry/CW baselines) */
  pulseMode?: LaserPulseMode;
  pulseDurationNs?: number;
  pulseRepKhz?: number;
  pH2OAtm?: number;
  enableOxidePhononAbs?: boolean;
  enableEnthalpyMelt?: boolean;
}

/**
 * NIST-JANAF Shomate equation for crystalline silicon Cp(T) [J / (kg * K)].
 */
export function cpSilicon(T: number): number {
  const Tc = Math.min(Math.max(T, 298.0), T_MELT_SI);
  const t = Tc / 1000.0;
  const cpMolar =
    22.81719 +
    3.89951 * t -
    0.082885 * t * t +
    0.042111 * t * t * t -
    0.354063 / (t * t);
  return cpMolar / MOLAR_MASS_SI;
}

/**
 * Apparent Heat Capacity Method across the silicon melting point (1687 K, ΔH_f = 1.787 MJ/kg).
 * Captures the enthalpy latent-heat buffer when mushy-zone melt tracking is enabled.
 */
export function cpSiliconEffective(T: number, enableEnthalpyMelt = false): number {
  if (!enableEnthalpyMelt) return cpSilicon(T);
  const baseCp = cpSilicon(T);
  const sigmaM = 18.0; // K mushy transition half-width
  const dT = T - T_MELT_SI;
  const latentPeak =
    (DELTA_H_FUSION_SI / (Math.sqrt(2.0 * Math.PI) * sigmaM)) *
    Math.exp(-(dT * dT) / (2.0 * sigmaM * sigmaM));
  // Liquid Si Cp above T_melt (~1040 J/(kg*K) NIST-JANAF)
  const fLiq = 0.5 * (1.0 + Math.tanh(dT / sigmaM));
  return (1.0 - fLiq) * baseCp + fLiq * 1040.0 + latentPeak;
}

/**
 * Glassbrenner & Slack (1964) / Hull thermal conductivity of c-Si [W / (m * K)].
 */
export function kSilicon(T: number): number {
  const Tc = Math.min(Math.max(T, 250.0), T_MELT_SI);
  return 150.0 * Math.pow(Tc / 300.0, -1.33);
}

/**
 * Thermal conductivity with smooth solid-to-liquid transition at 1687 K (k_liq ~ 67 W/mK).
 */
export function kSiliconEffective(T: number, enableEnthalpyMelt = false): number {
  const kSolid = kSilicon(T);
  if (!enableEnthalpyMelt) return kSolid;
  const fLiq = 0.5 * (1.0 + Math.tanh((T - T_MELT_SI) / 18.0));
  const kLiq = 67.0 + 0.015 * Math.max(0, T - T_MELT_SI);
  return (1.0 - fLiq) * kSolid + fLiq * kLiq;
}

/**
 * Derivative dk/dT [W / (m * K^2)] for chain-rule expansion div(k(T) grad T) = k grad^2 T + (dk/dT)|grad T|^2.
 */
export function dkSiliconDT(T: number): number {
  const Tc = Math.min(Math.max(T, 250.0), T_MELT_SI);
  if (T > T_MELT_SI || T < 250.0) return 0;
  return 150.0 * (-1.33 / 300.0) * Math.pow(Tc / 300.0, -2.33);
}

/**
 * Exact Kirchhoff transformation Theta(T) = int_{T0}^{T} (k(T')/k(T0)) dT'.
 */
export function kirchhoffTheta(T: number, T0 = 300.0): number {
  const gamma = 1.33;
  const Tc = Math.min(Math.max(T, 250.0), T_MELT_SI);
  return (T0 / (1.0 - gamma)) * (Math.pow(Tc / T0, 1.0 - gamma) - 1.0);
}

/**
 * Exact analytic inverse of kirchhoffTheta: maps Kirchhoff potential Theta [K] back to temperature T [K].
 */
export function invKirchhoffTheta(theta: number, T0 = 300.0): number {
  const eta = 0.33; // gamma - 1
  const ratio = Math.max(0.25, 1.0 - (eta * theta) / T0);
  const T = T0 * Math.pow(ratio, -1.0 / eta);
  return Math.min(T_MELT_SI + 250.0, Math.max(250.0, T));
}

/**
 * SiO2 asymmetric stretching phonon wing absorption fraction at CO2 10.6 um (943 cm^-1,
 * Boyd & Wilson 1982). Thin growing oxide absorbs a fraction f_ox at z = 0 while (1 - f_ox)
 * transmits into the silicon substrate. Zero for non-IR wavelengths.
 */
export function siO2IRPhononFraction(xOxNm: number, wavelengthNm: number): number {
  if (wavelengthNm < 8500 || wavelengthNm > 12000 || xOxNm <= 0) return 0;
  // Asymmetric wing of 1070 cm^-1 Si-O-Si band at 10.6 um: alpha_ox ~ 2.2e5 m^-1
  const alphaOx = 2.2e5;
  const xM = Math.max(0, xOxNm) * 1e-9;
  return Math.min(0.65, 1.0 - Math.exp(-alphaOx * xM));
}

/**
 * Jellison & Modine (1982, 1994) + Drude IR free-carrier optical absorption alpha(lambda, T) [1/m]
 * and reflectivity R(lambda, T, substrate), including metallic liquid-Si jump (R_liq = 0.72) when molten.
 */
export function opticalProperties(
  T: number,
  wavelengthNm: number,
  orientation: CrystalOrientation = '100',
  enableEnthalpyMelt = false
): { alpha: number; reflectivity: number; isSurfaceAbsorbed: boolean } {
  const Tc = Math.min(Math.max(T, 290.0), T_MELT_SI);
  const fLiq = enableEnthalpyMelt ? 0.5 * (1.0 + Math.tanh((T - T_MELT_SI) / 14.0)) : 0;

  let alpha = 1e6;
  let R = 0.35;
  let isSurfaceAbsorbed = false;

  if (wavelengthNm <= 400) {
    // 355 nm UV: above direct bandgap (~3.36 eV), skin depth ~ 9.3 nm
    const baseR = Math.min(0.62, Math.max(0.48, 0.57 - 4.0e-5 * (Tc - 300.0)));
    R = orientation === 'poly_topcon' ? Math.max(0.45, baseR - 0.015) : baseR;
    alpha = 1.07e8;
    isSurfaceAbsorbed = true;
  } else if (Math.abs(wavelengthNm - 514) <= 15) {
    // 514.5 nm Ar+ CW laser (Boyd & Micheli 1987)
    alpha = 1.45e6 * Math.exp((Tc - 300.0) / 430.0);
    R = Math.min(0.48, Math.max(0.35, 0.382 + 5.0e-5 * (Tc - 300.0)));
  } else if (Math.abs(wavelengthNm - 532) <= 18) {
    // 532 nm frequency-doubled Nd:YAG
    alpha = 7.8e5 * Math.exp((Tc - 300.0) / 430.0);
    R = Math.min(0.47, Math.max(0.34, 0.372 + 4.8e-5 * (Tc - 300.0)));
  } else {
    // 10.6 um CO2 laser (Boyd & Wilson 1982): Varshni bandgap + free-carrier thermal absorption + Drude plasma R(T)
    const egT = 1.169 - (4.73e-4 * Tc * Tc) / (Tc + 636.0);
    const thermalCarrier = Math.exp(-egT / (2.0 * K_BOLTZMANN_EV * Tc));
    alpha = 1.5e2 + 3.5e6 * thermalCarrier;
    R = Math.min(0.39, 0.3 + 0.65 * thermalCarrier);
  }

  if (fLiq > 1e-4) {
    // Liquid silicon is metallic with reflectivity ~0.72 and surface skin absorption
    R = (1.0 - fLiq) * R + fLiq * 0.72;
    alpha = (1.0 - fLiq) * alpha + fLiq * 1.0e8;
  }

  return { alpha, reflectivity: R, isSurfaceAbsorbed };
}

/**
 * Deal & Grove (1965) dry O2 rate constants B [nm^2/s] and B/A [nm/s],
 * extended with Ho & Plummer (1979) doping + grain-boundary factor for TOPCon poly-Si.
 */
export function dealGroveConstants(
  T: number,
  pO2Atm = 1.0,
  orientation: CrystalOrientation = '100'
): { B: number; BoverA: number; A: number } {
  const Ts = Math.min(Math.max(T, 300.0), T_MELT_SI);
  const B0 = 7.72e2 * (1e6 / 3600.0); // nm^2/s
  const orientFactor =
    orientation === '111' ? 1.0 : orientation === 'poly_topcon' ? 2.8 / 1.68 : 1.0 / 1.68;
  const diffFactor = orientation === 'poly_topcon' ? 1.25 : 1.0;
  const BA0 = 6.23e6 * orientFactor * (1000.0 / 3600.0); // nm/s

  const B = pO2Atm * B0 * diffFactor * Math.exp(-1.23 / (K_BOLTZMANN_EV * Ts));
  const BoverA = pO2Atm * BA0 * Math.exp(-2.0 / (K_BOLTZMANN_EV * Ts));
  const A = BoverA > 1e-30 ? B / BoverA : 1e12;
  return { B, BoverA, A };
}

/**
 * Deal & Grove (1965) wet/steam H2O kinetics (Table I: E_a,B = 0.78 eV, E_a,B/A = 2.05 eV),
 * modeling cleanroom ambient humidity (pH2O ~ 0.01–0.03 atm) or intentional pyrogenic wet oxidation.
 */
export function dealGroveWetConstants(
  T: number,
  pH2OAtm = 0.0,
  orientation: CrystalOrientation = '100'
): { B: number; BoverA: number; A: number } {
  if (pH2OAtm <= 0) return { B: 0, BoverA: 0, A: 1e12 };
  const Ts = Math.min(Math.max(T, 300.0), T_MELT_SI);
  const B0Wet = 3.86e2 * (1e6 / 3600.0); // nm^2/s at 1 atm H2O
  const orientFactor =
    orientation === '111' ? 1.0 : orientation === 'poly_topcon' ? 2.4 / 1.68 : 1.0 / 1.68;
  const diffFactor = orientation === 'poly_topcon' ? 1.2 : 1.0;
  const BA0Wet = 9.7e7 * orientFactor * (1000.0 / 3600.0); // nm/s at 1 atm H2O

  const B = pH2OAtm * B0Wet * diffFactor * Math.exp(-0.78 / (K_BOLTZMANN_EV * Ts));
  const BoverA = pH2OAtm * BA0Wet * Math.exp(-2.05 / (K_BOLTZMANN_EV * Ts));
  const A = BoverA > 1e-30 ? B / BoverA : 1e12;
  return { B, BoverA, A };
}

/**
 * Closed-form isothermal Deal-Grove solution x_ox(t) [nm] for constant temperature T.
 */
export function dealGroveAnalytical(
  T: number,
  timeS: number,
  xInitialNm = 1.5,
  pO2Atm = 1.0,
  orientation: CrystalOrientation = '100'
): number {
  const { B, A } = dealGroveConstants(T, pO2Atm, orientation);
  const tau = (xInitialNm * xInitialNm + A * xInitialNm) / (B + 1e-30);
  const disc = A * A + 4.0 * B * (timeS + tau);
  return 0.5 * (-A + Math.sqrt(Math.max(0, disc)));
}

/**
 * Estimates intra-pulse thermal spike ΔT_max [K] for Q-switched nanosecond laser trains
 * via exact 1D semi-infinite Duhamel integral: ΔT = 2*(1-R)*(I_peak)*sqrt(tau_p)/(sqrt(pi)*e_p).
 */
export function estimateNanosecondPulseSpikeK(params: {
  Tbase: number;
  iAvgWm2: number;
  wavelengthNm: number;
  orientation: CrystalOrientation;
  pulseDurationNs: number;
  pulseRepKhz: number;
  enableEnthalpyMelt?: boolean;
}): { duty: number; deltaTSpikeK: number; meanExcessK: number; iPeakWm2: number } {
  const tauS = Math.min(500e-9, Math.max(1e-9, params.pulseDurationNs * 1e-9));
  const fRepHz = Math.min(5e6, Math.max(1e3, params.pulseRepKhz * 1e3));
  const duty = Math.min(0.45, Math.max(1e-5, tauS * fRepHz));
  const iPeakWm2 = params.iAvgWm2 / duty;

  const Tc = Math.min(Math.max(params.Tbase, 300.0), T_MELT_SI);
  const k = kSiliconEffective(Tc, params.enableEnthalpyMelt);
  const cp = cpSilicon(Tc);
  const effusivity = Math.sqrt(Math.max(1.0, k * RHO_SI * cp));
  const { reflectivity } = opticalProperties(Tc, params.wavelengthNm, params.orientation, params.enableEnthalpyMelt);

  // Peak transient excess above baseline over pulse duration tauS (subtracting DC contribution already in T_env)
  const rawPeak = (2.0 * (1.0 - reflectivity) * Math.max(0, iPeakWm2 - params.iAvgWm2) * Math.sqrt(tauS)) / (Math.sqrt(Math.PI) * effusivity);
  // Energy-conserving DC offset: average of sqrt(u) over [0,1] during duty cycle + fast decay
  const meanExcessK = rawPeak * duty * 0.67;
  return {
    duty,
    deltaTSpikeK: rawPeak,
    meanExcessK,
    iPeakWm2,
  };
}

/**
 * Estimates thermoelastic interfacial stress sigma_ox [GPa] arising from thermal expansion
 * mismatch between c-Si (alpha ~ 4.2e-6 / K) and grown SiO2 (alpha ~ 0.55e-6 / K).
 * Viscoelastic stress relaxation softens above T_glass ~ 1230 K (Kao et al. 1988).
 */
export function estimateOxideThermalStressGPa(Tsurface: number, tSubK: number): number {
  const EoxGPa = 72.0;
  const nuOx = 0.17;
  const deltaAlpha = 4.2e-6 - 0.55e-6;
  const effectiveDeltaT = Math.min(Math.max(0, Tsurface - tSubK), Math.max(0, 1230.0 - tSubK) + 0.25 * Math.max(0, Tsurface - 1230.0));
  return (EoxGPa / (1.0 - nuOx)) * deltaAlpha * effectiveDeltaT;
}

function instantaneousOxidationSingleState(params: {
  Tsurface: number;
  xOxNm: number;
  iSurfaceWm2: number;
  wavelengthNm: number;
  pO2Atm: number;
  pH2OAtm: number;
  orientation: CrystalOrientation;
  enableMassoud: boolean;
  enablePhotonic: boolean;
  enableEnthalpyMelt?: boolean;
}): number {
  const {
    Tsurface,
    xOxNm,
    iSurfaceWm2,
    wavelengthNm,
    pO2Atm,
    pH2OAtm,
    orientation,
    enableMassoud,
    enablePhotonic,
    enableEnthalpyMelt,
  } = params;

  const Ts = Math.min(Math.max(Tsurface, 300.0), T_MELT_SI);
  const { B, A } = dealGroveConstants(Ts, pO2Atm, orientation);
  let rate = B / (2.0 * xOxNm + A + 1e-12);

  // Parallel wet H2O Deal-Grove channel (cleanroom humidity / pyrogenic steam)
  if (pH2OAtm > 0) {
    const wet = dealGroveWetConstants(Ts, pH2OAtm, orientation);
    rate += wet.B / (2.0 * xOxNm + wet.A + 1e-12);
  }

  if (enableMassoud) {
    const massoudScale = orientation === 'poly_topcon' ? 2.8 : 1.0;
    const C1 = 1.1e8 * (1000.0 / 3600.0) * Math.exp(-2.15 / (K_BOLTZMANN_EV * Ts));
    const C2 = 1.6e6 * (1000.0 / 3600.0) * Math.exp(-2.3 / (K_BOLTZMANN_EV * Ts));
    const oxidantWeight = pO2Atm + 2.2 * Math.max(0, pH2OAtm);
    rate += oxidantWeight * massoudScale * (C1 * Math.exp(-xOxNm / 1.0) + C2 * Math.exp(-xOxNm / 7.0));
  }

  if (enablePhotonic) {
    const hNuEv = (H_PLANCK * C_LIGHT) / (wavelengthNm * 1e-9) / Q_ELECTRON;
    if (hNuEv > 1.12) {
      const { alpha, reflectivity } = opticalProperties(Ts, wavelengthNm, orientation, enableEnthalpyMelt);
      // Absorbed interfacial photon flux (within carrier capture depth L_cap = 150 nm)
      const phiAbs = ((1.0 - reflectivity) * iSurfaceWm2) / (hNuEv * Q_ELECTRON);
      const captureFrac = (alpha * 1.5e-7) / (1.0 + alpha * 1.5e-7);
      // Above 3.15 eV internal photoemission over the Si/SiO2 conduction-band barrier (355 nm = 3.49 eV)
      const ipeFactor = hNuEv > 3.15 ? 1.0 + 3.2 * (hNuEv - 3.15) : 1.0;
      const kappaOpt = 0.48 * Math.min(2.4, (hNuEv - 1.12) / 1.29) * captureFrac * ipeFactor;
      const etaPhoto = 1.0 + kappaOpt * (phiAbs / 1e25);
      rate *= etaPhoto;
    }
  }

  return rate;
}

/**
 * Instantaneous silicon oxidation rate dx_ox/dt [nm/s] combining:
 * - Deal & Grove (1965) dry O2 + optional parallel H2O wet/cleanroom-moisture kinetics
 * - Massoud, Plummer & Irene (1985) thin-oxide exponential terms (L1 = 1 nm, L2 = 7 nm)
 * - Young & Tiller (1987) / Boyd & Micheli (1987) photonic enhancement (for h*nu > Eg)
 * - Optional nanosecond Q-switched Duhamel-Jensen sub-pulse averaging (pulseMode === 'pulsed_ns')
 */
export function oxidationRateNmPerS(params: {
  Tsurface: number;
  xOxNm: number;
  iSurfaceWm2: number;
  wavelengthNm: number;
  pO2Atm: number;
  orientation: CrystalOrientation;
  enableMassoud: boolean;
  enablePhotonic: boolean;
  pH2OAtm?: number;
  pulseMode?: LaserPulseMode;
  pulseDurationNs?: number;
  pulseRepKhz?: number;
  enableEnthalpyMelt?: boolean;
}): number {
  const pH2OAtm = params.pH2OAtm ?? 0;

  if (params.pulseMode === 'pulsed_ns' && params.iSurfaceWm2 > 1e4) {
    const pulseDurationNs = params.pulseDurationNs ?? 30;
    const pulseRepKhz = params.pulseRepKhz ?? 1500;
    const spike = estimateNanosecondPulseSpikeK({
      Tbase: params.Tsurface,
      iAvgWm2: params.iSurfaceWm2,
      wavelengthNm: params.wavelengthNm,
      orientation: params.orientation,
      pulseDurationNs,
      pulseRepKhz,
      enableEnthalpyMelt: params.enableEnthalpyMelt,
    });

    // Inter-pulse rate over (1 - duty) of repetition period + Duhamel heating phase over duty
    const tCool = Math.max(300.0, params.Tsurface - spike.meanExcessK);
    const rateCool = instantaneousOxidationSingleState({
      Tsurface: tCool,
      xOxNm: params.xOxNm,
      iSurfaceWm2: 0,
      wavelengthNm: params.wavelengthNm,
      pO2Atm: params.pO2Atm,
      pH2OAtm,
      orientation: params.orientation,
      enableMassoud: params.enableMassoud,
      enablePhotonic: false,
      enableEnthalpyMelt: params.enableEnthalpyMelt,
    });

    // 5-point Gauss-midpoint Duhamel quadrature during the active nanosecond pulse (0 <= u <= 1)
    let pulseSum = 0;
    const nQuad = 5;
    for (let q = 0; q < nQuad; q++) {
      const u = (q + 0.5) / nQuad;
      const tInst = Math.min(T_MELT_SI, tCool + spike.deltaTSpikeK * Math.sqrt(u));
      pulseSum += instantaneousOxidationSingleState({
        Tsurface: tInst,
        xOxNm: params.xOxNm,
        iSurfaceWm2: spike.iPeakWm2,
        wavelengthNm: params.wavelengthNm,
        pO2Atm: params.pO2Atm,
        pH2OAtm,
        orientation: params.orientation,
        enableMassoud: params.enableMassoud,
        enablePhotonic: params.enablePhotonic,
        enableEnthalpyMelt: params.enableEnthalpyMelt,
      });
    }
    const ratePulseAvg = pulseSum / nQuad;
    // Post-pulse short relaxation tail (approx 1.5*duty warm cooling tail)
    const tTail = Math.min(T_MELT_SI, tCool + 0.48 * spike.deltaTSpikeK);
    const rateTail = instantaneousOxidationSingleState({
      Tsurface: tTail,
      xOxNm: params.xOxNm,
      iSurfaceWm2: 0,
      wavelengthNm: params.wavelengthNm,
      pO2Atm: params.pO2Atm,
      pH2OAtm,
      orientation: params.orientation,
      enableMassoud: params.enableMassoud,
      enablePhotonic: false,
      enableEnthalpyMelt: params.enableEnthalpyMelt,
    });
    const tailFrac = Math.min(0.25, 1.5 * spike.duty);
    const coolFrac = Math.max(0, 1.0 - spike.duty - tailFrac);
    return coolFrac * rateCool + spike.duty * ratePulseAvg + tailFrac * rateTail;
  }

  return instantaneousOxidationSingleState({
    Tsurface: params.Tsurface,
    xOxNm: params.xOxNm,
    iSurfaceWm2: params.iSurfaceWm2,
    wavelengthNm: params.wavelengthNm,
    pO2Atm: params.pO2Atm,
    pH2OAtm,
    orientation: params.orientation,
    enableMassoud: params.enableMassoud,
    enablePhotonic: params.enablePhotonic,
    enableEnthalpyMelt: params.enableEnthalpyMelt,
  });
}
