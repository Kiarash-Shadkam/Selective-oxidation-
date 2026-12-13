import {
  EPSILON_SI,
  RHO_SI,
  SIGMA_SB,
  SimulationConfig,
  T_MELT_SI,
  cpSiliconEffective,
  kSiliconEffective,
  opticalProperties,
  oxidationRateNmPerS,
  siO2IRPhononFraction,
} from './siliconPhysics';

export interface TransientSnapshot {
  tS: number;
  tempFieldK: Float64Array;
  surfaceTempK: number[];
  oxideThicknessNm: number[];
  tMaxK: number;
  xOxCenterNm: number;
}

export interface PdeReferenceSolution {
  nr: number;
  nz: number;
  nt: number;
  dtS: number;
  nTimeSteps: number;
  rUm: number[];
  zUm: number[];
  tS: number[];
  /** Temperature field at final time [iz * nr + ir] in K */
  finalTempK: Float64Array;
  /** Peak temperature vs time at (r=0, z=0) in K */
  centerTempHistoryK: number[];
  /** Surface temperature at final time T(r, 0, t_end) in K */
  surfaceTempFinalK: number[];
  /** Grown SiO2 thickness profile at final time x_ox(r, t_end) in nm */
  oxideThicknessFinalNm: number[];
  /** Center oxide thickness vs time x_ox(0, t) in nm */
  centerOxideHistoryNm: number[];
  /** Full space-time frames stored at even intervals for time scrubbing */
  snapshots: TransientSnapshot[];
  /** Selectivity ratio: (x_ox(0) - x_native) / max(1e-6, x_ox(R_max) - x_native) */
  selectivityRatio: number;
  /** Peak temperature reached [K] */
  tMaxK: number;
  /** Peak oxide thickness [nm] */
  xOxMaxNm: number;
}

export interface TemporalConvergenceReport {
  dtCoarseS: number;
  dtFineS: number;
  tMaxCoarseK: number;
  tMaxFineK: number;
  xOxCoarseNm: number;
  xOxFineNm: number;
  relTempDiffPct: number;
  oxideDiffNm: number;
  converged: boolean;
}

/** Solves tridiagonal system a[i]*x[i-1] + b[i]*x[i] + c[i]*x[i+1] = d[i] via Thomas algorithm. */
function solveTridiagonal(
  a: Float64Array,
  b: Float64Array,
  c: Float64Array,
  d: Float64Array,
  x: Float64Array,
  n: number
) {
  const cPrime = new Float64Array(n);
  const dPrime = new Float64Array(n);
  cPrime[0] = c[0] / b[0];
  dPrime[0] = d[0] / b[0];
  for (let i = 1; i < n; i++) {
    const denom = b[i] - a[i] * cPrime[i - 1];
    cPrime[i] = i < n - 1 ? c[i] / denom : 0;
    dPrime[i] = (d[i] - a[i] * dPrime[i - 1]) / denom;
  }
  x[n - 1] = dPrime[n - 1];
  for (let i = n - 2; i >= 0; i--) {
    x[i] = dPrime[i] - cPrime[i] * x[i + 1];
  }
}

/**
 * Unconditionally Monotone & Stable 2D Axisymmetric Fully-Implicit Backward-Euler
 * Line-Gauss-Seidel (Thomas Tridiagonal) PDE Solver for laser heating + coupled oxidation kinetics:
 *   rho * Cp(T) * dT/dt = (1/r) d/dr(r k(T) dT/dr) + d/dz(k(T) dT/dz) + Q_laser(r, z, t)
 *   dx_ox/dt = f_DealGrove_Massoud_Photonic(T_s(r, t), x_ox(r, t), I(r))
 *
 * Accepts either explicit `nTimeSteps` (number) or `{ timeStepS, nTimeSteps, maxSnapshots }` options
 * so users can directly control both total exposure duration and time-step dt.
 */
export function solveReferencePDE(
  cfg: SimulationConfig,
  nr = 36,
  nz = 28,
  timeOrSteps: number | { timeStepS?: number; nTimeSteps?: number; maxSnapshots?: number } = 45
): PdeReferenceSolution {
  const rMaxM = cfg.rMaxUm * 1e-6;
  const zMaxM = cfg.zMaxUm * 1e-6;
  const w0M = cfg.spotRadiusUm * 1e-6;
  const dr = rMaxM / (nr - 1);
  const dz = zMaxM / (nz - 1);

  const rUm = Array.from({ length: nr }, (_, i) => (i * cfg.rMaxUm) / (nr - 1));
  const zUm = Array.from({ length: nz }, (_, j) => (j * cfg.zMaxUm) / (nz - 1));

  const T = new Float64Array(nr * nz).fill(cfg.tSubK);
  const TNew = new Float64Array(nr * nz).fill(cfg.tSubK);
  const xOx = new Float64Array(nr).fill(cfg.xNativeNm);

  let requestedSteps = 45;
  let maxSnapshots = 36;
  if (typeof timeOrSteps === 'number') {
    requestedSteps = timeOrSteps;
  } else {
    maxSnapshots = timeOrSteps.maxSnapshots ?? 36;
    if (timeOrSteps.timeStepS && timeOrSteps.timeStepS > 0) {
      requestedSteps = Math.round(cfg.exposureS / timeOrSteps.timeStepS);
    } else if (timeOrSteps.nTimeSteps) {
      requestedSteps = timeOrSteps.nTimeSteps;
    }
  }

  const totalSteps = Math.min(2400, Math.max(6, requestedSteps));
  const dt = cfg.exposureS / totalSteps;
  const I0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);

  const tS: number[] = [0];
  const centerTempHistoryK: number[] = [cfg.tSubK];
  const centerOxideHistoryNm: number[] = [cfg.xNativeNm];
  let tMaxK = cfg.tSubK;

  const snapshots: TransientSnapshot[] = [
    {
      tS: 0,
      tempFieldK: new Float64Array(T),
      surfaceTempK: Array.from({ length: nr }, (_, i) => T[i]),
      oxideThicknessNm: Array.from(xOx),
      tMaxK: cfg.tSubK,
      xOxCenterNm: cfg.xNativeNm,
    },
  ];
  const snapshotStride = Math.max(1, Math.ceil(totalSteps / Math.max(2, maxSnapshots - 2)));

  const aR = new Float64Array(nr);
  const bR = new Float64Array(nr);
  const cR = new Float64Array(nr);
  const dR = new Float64Array(nr);
  const solR = new Float64Array(nr);

  const aZ = new Float64Array(nz);
  const bZ = new Float64Array(nz);
  const cZ = new Float64Array(nz);
  const dZ = new Float64Array(nz);
  const solZ = new Float64Array(nz);

  const meltEnabled = Boolean(cfg.enableEnthalpyMelt);
  const tUpperBound = meltEnabled ? 2600.0 : T_MELT_SI;
  const kEff = (tVal: number) => kSiliconEffective(tVal, meltEnabled);
  const cpEff = (tVal: number) => cpSiliconEffective(tVal, meltEnabled);

  const cellHeatSource = (i: number, j: number, Tijk: number) => {
    const { alpha, reflectivity, isSurfaceAbsorbed } = opticalProperties(
      Tijk,
      cfg.wavelengthNm,
      cfg.orientation,
      meltEnabled
    );
    const rM = i * dr;
    const gaussR = Math.exp((-2.0 * rM * rM) / (w0M * w0M));
    const iSurf = I0 * gaussR;
    if (isSurfaceAbsorbed) {
      return { qVol: 0, qInSurf: j === 0 ? (1.0 - reflectivity) * iSurf : 0, iSurf };
    }
    const fOxPhonon = cfg.enableOxidePhononAbs ? siO2IRPhononFraction(xOx[i], cfg.wavelengthNm) : 0;
    const qInSurf = j === 0 ? (1.0 - reflectivity) * iSurf * fOxPhonon : 0;
    const transFrac = 1.0 - fOxPhonon;
    if (j === 0) {
      const atten = (1.0 - Math.exp(-alpha * 0.5 * dz)) / (0.5 * dz);
      return { qVol: (1.0 - reflectivity) * transFrac * iSurf * atten, qInSurf, iSurf };
    }
    const zTop = Math.max(0, j * dz - 0.5 * dz);
    const zBot = j * dz + 0.5 * dz;
    const atten = (Math.exp(-alpha * zTop) - Math.exp(-alpha * zBot)) / dz;
    return { qVol: (1.0 - reflectivity) * transFrac * iSurf * atten, qInSurf: 0, iSurf };
  };

  for (let step = 1; step <= totalSteps; step++) {
    TNew.set(T);

    // Alternating-Direction Implicit (r-line + z-column Thomas sweeps + Picard nonlinear k, Cp, optical updates)
    const maxSweeps = 30;
    for (let sweep = 0; sweep < maxSweeps; sweep++) {
      let maxDelta = 0;

      // 1) Implicit along r for each depth row j
      for (let j = 0; j < nz - 1; j++) {
        for (let i = 0; i < nr; i++) {
          if (i === nr - 1) {
            aR[i] = 0;
            bR[i] = 1;
            cR[i] = 0;
            dR[i] = cfg.tSubK;
            continue;
          }

          const idx = j * nr + i;
          const Tprev = T[idx];
          const Tk = TNew[idx];
          const cap = RHO_SI * cpEff(Tk);
          const kC = kEff(Tk);
          const { qVol, qInSurf } = cellHeatSource(i, j, Tk);

          let cUp = 0;
          let cDown = 0;
          let zRhs = 0;
          let cRad = 0;

          if (j === 0) {
            const kDown = 0.5 * (kC + kEff(TNew[1 * nr + i]));
            cDown = (dt / cap) * (kDown / (0.5 * dz * dz));
            const hEff = cfg.hConv + 4.0 * EPSILON_SI * SIGMA_SB * Math.pow(Tk, 3);
            const qLossConst =
              EPSILON_SI * SIGMA_SB * (Math.pow(Tk, 4) - Math.pow(300.0, 4)) -
              4.0 * EPSILON_SI * SIGMA_SB * Math.pow(Tk, 3) * Tk -
              cfg.hConv * 300.0;
            cRad = (dt / cap) * (hEff / (0.5 * dz));
            zRhs = cDown * TNew[1 * nr + i] + (dt / cap) * ((qInSurf - qLossConst) / (0.5 * dz));
          } else {
            const kDown = 0.5 * (kC + kEff(TNew[(j + 1) * nr + i]));
            const kUp = 0.5 * (kC + kEff(TNew[(j - 1) * nr + i]));
            cDown = (dt / cap) * (kDown / (dz * dz));
            cUp = (dt / cap) * (kUp / (dz * dz));
            zRhs = cUp * TNew[(j - 1) * nr + i] + cDown * TNew[(j + 1) * nr + i];
          }

          let cMinus = 0;
          let cPlus = 0;
          if (i === 0) {
            const kPlus = 0.5 * (kC + kEff(TNew[j * nr + 1]));
            cPlus = (dt / cap) * ((4.0 * kPlus) / (dr * dr));
            aR[0] = 0;
            bR[0] = 1.0 + cPlus + cUp + cDown + cRad;
            cR[0] = -cPlus;
          } else {
            const rM = i * dr;
            const rPlus = rM + 0.5 * dr;
            const rMinus = rM - 0.5 * dr;
            const kPlus = 0.5 * (kC + kEff(TNew[j * nr + i + 1]));
            const kMinus = 0.5 * (kC + kEff(TNew[j * nr + i - 1]));
            cPlus = (dt / cap) * ((rPlus * kPlus) / (rM * dr * dr));
            cMinus = (dt / cap) * ((rMinus * kMinus) / (rM * dr * dr));
            aR[i] = -cMinus;
            bR[i] = 1.0 + cMinus + cPlus + cUp + cDown + cRad;
            cR[i] = -cPlus;
          }

          dR[i] = Tprev + (dt / cap) * qVol + zRhs;
        }

        solveTridiagonal(aR, bR, cR, dR, solR, nr);
        for (let i = 0; i < nr; i++) {
          const val = Math.min(tUpperBound, Math.max(250.0, solR[i]));
          const d = Math.abs(val - TNew[j * nr + i]);
          if (d > maxDelta) maxDelta = d;
          TNew[j * nr + i] = val;
        }
      }

      // 2) Implicit along z for each radial column i (eliminates z-conduction lag at large Fo_z)
      for (let i = 0; i < nr - 1; i++) {
        for (let j = 0; j < nz; j++) {
          if (j === nz - 1) {
            aZ[j] = 0;
            bZ[j] = 1;
            cZ[j] = 0;
            dZ[j] = cfg.tSubK;
            continue;
          }

          const idx = j * nr + i;
          const Tprev = T[idx];
          const Tk = TNew[idx];
          const cap = RHO_SI * cpEff(Tk);
          const kC = kEff(Tk);
          const { qVol, qInSurf } = cellHeatSource(i, j, Tk);

          let cMinus = 0;
          let cPlus = 0;
          let rRhs = 0;
          if (i === 0) {
            const kPlus = 0.5 * (kC + kEff(TNew[j * nr + 1]));
            cPlus = (dt / cap) * ((4.0 * kPlus) / (dr * dr));
            rRhs = cPlus * TNew[j * nr + 1];
          } else {
            const rM = i * dr;
            const rPlus = rM + 0.5 * dr;
            const rMinus = rM - 0.5 * dr;
            const kPlus = 0.5 * (kC + kEff(TNew[j * nr + i + 1]));
            const kMinus = 0.5 * (kC + kEff(TNew[j * nr + i - 1]));
            cPlus = (dt / cap) * ((rPlus * kPlus) / (rM * dr * dr));
            cMinus = (dt / cap) * ((rMinus * kMinus) / (rM * dr * dr));
            rRhs = cMinus * TNew[j * nr + i - 1] + cPlus * TNew[j * nr + i + 1];
          }

          let cUp = 0;
          let cDown = 0;
          let cRad = 0;
          let bcRhs = 0;
          if (j === 0) {
            const kDown = 0.5 * (kC + kEff(TNew[1 * nr + i]));
            cDown = (dt / cap) * (kDown / (0.5 * dz * dz));
            const hEff = cfg.hConv + 4.0 * EPSILON_SI * SIGMA_SB * Math.pow(Tk, 3);
            const qLossConst =
              EPSILON_SI * SIGMA_SB * (Math.pow(Tk, 4) - Math.pow(300.0, 4)) -
              4.0 * EPSILON_SI * SIGMA_SB * Math.pow(Tk, 3) * Tk -
              cfg.hConv * 300.0;
            cRad = (dt / cap) * (hEff / (0.5 * dz));
            bcRhs = (dt / cap) * ((qInSurf - qLossConst) / (0.5 * dz));
            aZ[0] = 0;
            bZ[0] = 1.0 + cMinus + cPlus + cDown + cRad;
            cZ[0] = -cDown;
          } else {
            const kDown = 0.5 * (kC + kEff(TNew[(j + 1) * nr + i]));
            const kUp = 0.5 * (kC + kEff(TNew[(j - 1) * nr + i]));
            cDown = (dt / cap) * (kDown / (dz * dz));
            cUp = (dt / cap) * (kUp / (dz * dz));
            aZ[j] = -cUp;
            bZ[j] = 1.0 + cMinus + cPlus + cUp + cDown;
            cZ[j] = -cDown;
          }

          dZ[j] = Tprev + (dt / cap) * qVol + rRhs + bcRhs;
        }

        solveTridiagonal(aZ, bZ, cZ, dZ, solZ, nz);
        for (let j = 0; j < nz; j++) {
          const val = Math.min(tUpperBound, Math.max(250.0, solZ[j]));
          const d = Math.abs(val - TNew[j * nr + i]);
          if (d > maxDelta) maxDelta = d;
          TNew[j * nr + i] = val;
        }
      }

      if (maxDelta < 5e-3) break;
    }

    const surfTStart = new Float64Array(nr);
    for (let i = 0; i < nr; i++) {
      surfTStart[i] = T[i];
    }

    T.set(TNew);
    let stepMaxT = cfg.tSubK;
    for (let i = 0; i < nr; i++) {
      if (T[i] > stepMaxT) stepMaxT = T[i];
      if (T[i] > tMaxK) tMaxK = T[i];
    }

    // Advance surface oxidation ODE dx_ox/dt at every radial node (sub-stepped RK2 using interpolated T^n -> T^{n+1})
    for (let i = 0; i < nr; i++) {
      const rM = i * dr;
      const iSurf = I0 * Math.exp((-2.0 * rM * rM) / (w0M * w0M));
      const t0 = surfTStart[i];
      const t1 = T[i];
      const probeRate = oxidationRateNmPerS({
        Tsurface: Math.max(t0, t1),
        xOxNm: xOx[i],
        iSurfaceWm2: iSurf,
        wavelengthNm: cfg.wavelengthNm,
        pO2Atm: cfg.pO2Atm,
        orientation: cfg.orientation,
        enableMassoud: cfg.enableMassoud,
        enablePhotonic: cfg.enablePhotonic,
        pH2OAtm: cfg.pH2OAtm,
        pulseMode: cfg.pulseMode,
        pulseDurationNs: cfg.pulseDurationNs,
        pulseRepKhz: cfg.pulseRepKhz,
        enableEnthalpyMelt: meltEnabled,
      });
      // Keep dx_ox per substep below ~0.15 nm so Massoud exponential term (L1 = 1 nm) is accurately resolved
      const nSub = Math.min(24, Math.max(1, Math.ceil((probeRate * dt) / 0.15)));
      const subDt = dt / nSub;
      let curX = xOx[i];
      for (let s = 0; s < nSub; s++) {
        const f0 = s / nSub;
        const f1 = (s + 1) / nSub;
        const Ts0 = t0 + (t1 - t0) * f0;
        const Ts1 = t0 + (t1 - t0) * f1;
        const k1 = oxidationRateNmPerS({
          Tsurface: Ts0,
          xOxNm: curX,
          iSurfaceWm2: iSurf,
          wavelengthNm: cfg.wavelengthNm,
          pO2Atm: cfg.pO2Atm,
          orientation: cfg.orientation,
          enableMassoud: cfg.enableMassoud,
          enablePhotonic: cfg.enablePhotonic,
          pH2OAtm: cfg.pH2OAtm,
          pulseMode: cfg.pulseMode,
          pulseDurationNs: cfg.pulseDurationNs,
          pulseRepKhz: cfg.pulseRepKhz,
          enableEnthalpyMelt: meltEnabled,
        });
        const k2 = oxidationRateNmPerS({
          Tsurface: Ts1,
          xOxNm: curX + subDt * k1,
          iSurfaceWm2: iSurf,
          wavelengthNm: cfg.wavelengthNm,
          pO2Atm: cfg.pO2Atm,
          orientation: cfg.orientation,
          enableMassoud: cfg.enableMassoud,
          enablePhotonic: cfg.enablePhotonic,
          pH2OAtm: cfg.pH2OAtm,
          pulseMode: cfg.pulseMode,
          pulseDurationNs: cfg.pulseDurationNs,
          pulseRepKhz: cfg.pulseRepKhz,
          enableEnthalpyMelt: meltEnabled,
        });
        curX += 0.5 * subDt * (k1 + k2);
      }
      xOx[i] = curX;
    }

    const curT = step * dt;
    tS.push(curT);
    centerTempHistoryK.push(T[0]);
    centerOxideHistoryNm.push(xOx[0]);

    if (step % snapshotStride === 0 || step === totalSteps) {
      snapshots.push({
        tS: curT,
        tempFieldK: new Float64Array(T),
        surfaceTempK: Array.from({ length: nr }, (_, i) => T[i]),
        oxideThicknessNm: Array.from(xOx),
        tMaxK: stepMaxT,
        xOxCenterNm: xOx[0],
      });
    }
  }

  const surfaceTempFinalK = Array.from({ length: nr }, (_, i) => T[i]);
  const oxideThicknessFinalNm = Array.from(xOx);
  const xOxMaxNm = Math.max(...oxideThicknessFinalNm);
  const centerGrowth = Math.max(0, oxideThicknessFinalNm[0] - cfg.xNativeNm);
  const edgeGrowth = Math.max(1e-6, oxideThicknessFinalNm[nr - 1] - cfg.xNativeNm);

  return {
    nr,
    nz,
    nt: tS.length,
    dtS: dt,
    nTimeSteps: totalSteps,
    rUm,
    zUm,
    tS,
    finalTempK: T,
    centerTempHistoryK,
    surfaceTempFinalK,
    oxideThicknessFinalNm,
    centerOxideHistoryNm,
    snapshots,
    selectivityRatio: centerGrowth / edgeGrowth,
    tMaxK,
    xOxMaxNm,
  };
}

/**
 * Verifies temporal discretization convergence by comparing Δt against Δt/2 on the same physical setup.
 */
export function checkTemporalConvergence(
  cfg: SimulationConfig,
  timeStepS: number
): TemporalConvergenceReport {
  const coarseSteps = Math.min(800, Math.max(6, Math.round(cfg.exposureS / Math.max(1e-9, timeStepS))));
  const fineSteps = Math.min(1600, coarseSteps * 2);
  const coarse = solveReferencePDE(cfg, 24, 18, { nTimeSteps: coarseSteps, maxSnapshots: 4 });
  const fine = solveReferencePDE(cfg, 24, 18, { nTimeSteps: fineSteps, maxSnapshots: 4 });

  const relTempDiffPct =
    (Math.abs(coarse.tMaxK - fine.tMaxK) / Math.max(1.0, fine.tMaxK)) * 100.0;
  const oxideDiffNm = Math.abs(coarse.xOxMaxNm - fine.xOxMaxNm);
  const relOxDiffPct = (oxideDiffNm / Math.max(1.0, fine.xOxMaxNm)) * 100.0;

  return {
    dtCoarseS: coarse.dtS,
    dtFineS: fine.dtS,
    tMaxCoarseK: coarse.tMaxK,
    tMaxFineK: fine.tMaxK,
    xOxCoarseNm: coarse.xOxMaxNm,
    xOxFineNm: fine.xOxMaxNm,
    relTempDiffPct,
    oxideDiffNm,
    converged: relTempDiffPct < 1.5 && (oxideDiffNm < 0.5 || relOxDiffPct < 2.5),
  };
}
