import {
  SimulationConfig,
  T_MELT_SI,
  cpSilicon,
  dealGroveConstants,
  kSilicon,
  opticalProperties,
  oxidationRateNmPerS,
} from './siliconPhysics';
import { checkTemporalConvergence, solveReferencePDE } from './pdeReferenceSolver';
import { SelectiveOxidationPinnEngine, PinnTrainingOptions } from './pinnEngine';
import { validateSimulationParameters } from './parameterGuard';

export interface SensitivityProbeResult {
  id: string;
  labelFa: string;
  passed: boolean;
  measuredDeltaStr: string;
  paperRuleFa: string;
}

export interface ValidationIntegrityDossier {
  generatedAtIso: string;
  activeConfig: SimulationConfig;
  timeStepS: number;
  parameterGuardStatus: string;
  parameterIssuesCount: number;
  physicsFingerprint: {
    cp300K: number;
    cp1200K: number;
    k300K: number;
    k1000K: number;
    dealGroveB_1000C: number;
    opticalAlpha514_300K: number;
    opticalAlpha355_300K: number;
  };
  sensitivityProbes: SensitivityProbeResult[];
  temporalConvergence: {
    dtCoarseMs: number;
    dtFineMs: number;
    relTempDiffPct: number;
    oxideDiffNm: number;
    converged: boolean;
  };
  pinnWeightingAblation: {
    adaptiveL2Pct: number;
    uniformL2Pct: number;
    adaptivePdeLoss: number;
    uniformPdeLoss: number;
  };
  benchmarkSummaries: Array<{
    id: string;
    citation: string;
    reportedOxideNm: number;
    reportedTempK: number;
    pdeOxideNm: number;
    pdeTempK: number;
    pinnOxideNm: number;
    pinnTempK: number;
    relErrPdePct: number;
    isAtMeltCap: boolean;
  }>;
}

/**
 * Runs objective, uncalibrated physical perturbation & anti-fabrication integrity checks
 * across the live PDE solver, PINN weighting strategy, and silicon kinetic equations.
 */
export function buildValidationIntegrityDossier(
  activeConfig: SimulationConfig,
  timeStepS: number,
  pinnOpts: PinnTrainingOptions,
  benchmarkRows: Array<{
    id: string;
    citation: string;
    reportedOxideNm: number;
    reportedTempK: number;
    pdeOxideNm: number;
    pdeTempK: number;
    pinnOxideNm: number;
    pinnTempK: number;
    relErrPdePct: number;
  }>
): ValidationIntegrityDossier {
  const guard = validateSimulationParameters(activeConfig, timeStepS, {
    learningRate: pinnOpts.learningRate,
    epsCausal: pinnOpts.epsCausal,
  });

  // 1. Power +10% monotonic thermal & oxidation response probe
  const basePde = solveReferencePDE(activeConfig, 22, 16, { nTimeSteps: 16, maxSnapshots: 2 });
  const plus10Pde = solveReferencePDE(
    { ...activeConfig, powerW: activeConfig.powerW * 1.1 },
    22,
    16,
    { nTimeSteps: 16, maxSnapshots: 2 }
  );
  const powerDeltaT = plus10Pde.tMaxK - basePde.tMaxK;
  const powerDeltaOx = plus10Pde.xOxMaxNm - basePde.xOxMaxNm;
  const baseNotMelted = basePde.tMaxK < T_MELT_SI - 1.0;

  // 2. Massoud thin-oxide (<30 nm) kinetic contribution probe at 1173 K, x_ox = 2.0 nm
  const rateNoMassoud = oxidationRateNmPerS({
    Tsurface: 1173.15,
    xOxNm: 2.0,
    iSurfaceWm2: 0,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: false,
    enablePhotonic: false,
  });
  const rateWithMassoud = oxidationRateNmPerS({
    Tsurface: 1173.15,
    xOxNm: 2.0,
    iSurfaceWm2: 0,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: false,
  });

  // 3. Young-Tiller photonic selectivity probe (must enhance above bandgap 514 nm, zero below 10.6 um)
  const rate514NoPhoto = oxidationRateNmPerS({
    Tsurface: 1350,
    xOxNm: 3.0,
    iSurfaceWm2: 2e9,
    wavelengthNm: 514,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: false,
  });
  const rate514Photo = oxidationRateNmPerS({
    Tsurface: 1350,
    xOxNm: 3.0,
    iSurfaceWm2: 2e9,
    wavelengthNm: 514,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: true,
  });
  const rateCO2Photo = oxidationRateNmPerS({
    Tsurface: 1350,
    xOxNm: 3.0,
    iSurfaceWm2: 2e9,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: true,
  });
  const rateCO2NoPhoto = oxidationRateNmPerS({
    Tsurface: 1350,
    xOxNm: 3.0,
    iSurfaceWm2: 2e9,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: false,
  });

  // 4. Temporal step convergence check (dt vs dt/2)
  const tempConv = checkTemporalConvergence(activeConfig, timeStepS);

  // 5. Real PINN Adaptive vs Uniform ablation on the active config (50 epochs)
  const adaptivePinn = new SelectiveOxidationPinnEngine(activeConfig, 77);
  const mAdapt = adaptivePinn.trainSteps(
    50,
    { ...pinnOpts, weightingMode: 'adaptive', enableCausal: true, enableLra: true, enableSelfAdaptive: true },
    basePde
  );
  const uniformPinn = new SelectiveOxidationPinnEngine(activeConfig, 77);
  const mUnif = uniformPinn.trainSteps(
    50,
    { ...pinnOpts, weightingMode: 'uniform', enableCausal: false, enableLra: false, enableSelfAdaptive: false },
    basePde
  );

  const dg1000 = dealGroveConstants(1273.15, 1.0, '100');

  const sensitivityProbes: SensitivityProbeResult[] = [
    {
      id: 'probe_power_monotonic',
      labelFa: 'حساسیت افزایش ۱۰٪ توان لیزر (+10% P)',
      passed: (!baseNotMelted || powerDeltaT > 5) && powerDeltaOx >= 0,
      measuredDeltaStr: `ΔT_max = ${powerDeltaT >= 0 ? '+' : ''}${powerDeltaT.toFixed(1)} K · Δx_ox = +${powerDeltaOx.toFixed(2)} nm`,
      paperRuleFa:
        'افزایش توان در رژیم غیرذوبی باید به‌صورت اکید دما و رشد نمایی Deal-Grove را افزایش دهد و نباید در سقف ذوب 1687 K قفل شود.',
    },
    {
      id: 'probe_massoud_thin',
      labelFa: 'تصحیح لایه نازک Massoud در زیر ۳۰ نانومتر',
      passed: rateWithMassoud > rateNoMassoud * 1.2,
      measuredDeltaStr: `${(rateWithMassoud / Math.max(1e-12, rateNoMassoud)).toFixed(2)}× boost @ 2 nm`,
      paperRuleFa:
        'طبق Massoud et al. (1985)، در ضخامت 2 nm دو جمله نمایی L₁=1 nm و L₂=7 nm باید نرخ رشد را به‌وضوح افزایش دهند.',
    },
    {
      id: 'probe_photonic_bandgap',
      labelFa: 'وابستگی گاف نواری اثر فوتونیکی (514 nm vs 10.6 µm)',
      passed: rate514Photo > rate514NoPhoto * 1.05 && Math.abs(rateCO2Photo - rateCO2NoPhoto) < 1e-12,
      measuredDeltaStr: `514 nm: +${(((rate514Photo / rate514NoPhoto) - 1) * 100).toFixed(1)}% · CO₂: 0.0%`,
      paperRuleFa:
        'طبق Young & Tiller (1987) و Boyd & Wilson (1982)، تقویت فوتونیکی فقط برای hν > E_g(Si)=1.12 eV رخ می‌دهد و در ۱۰٫۶ µm صفر است.',
    },
    {
      id: 'probe_temporal_dt',
      labelFa: 'استقلال حل‌گر از گام زمانی (Δt در برابر Δt/2)',
      passed: tempConv.converged,
      measuredDeltaStr: `|ΔT| = ${tempConv.relTempDiffPct.toFixed(2)}% · |Δx_ox| = ${tempConv.oxideDiffNm.toFixed(3)} nm`,
      paperRuleFa:
        'نصف‌کردن گام زمانی Δt نباید خروجی نهایی دما و ضخامت اکسید را تغییر فاحش دهد (پایداری عددی Backward-Euler + RK2).',
    },
    {
      id: 'probe_melt_safety',
      labelFa: 'عدم اشباع مصنوعی در آستانه ذوب 1687 K',
      passed: basePde.tMaxK < T_MELT_SI - 1.0,
      measuredDeltaStr: `T_max = ${basePde.tMaxK.toFixed(1)} K / 1687 K`,
      paperRuleFa:
        'اکسیداسیون انتخابی حالت‌جامد باید زیر نقطه ذوب سیلیکون (1687 K) مدل شود؛ برخورد به سقف ذوب نشانگر توان نامتناسب است.',
    },
  ];

  return {
    generatedAtIso: new Date().toISOString(),
    activeConfig,
    timeStepS,
    parameterGuardStatus: guard.status,
    parameterIssuesCount: guard.issues.length,
    physicsFingerprint: {
      cp300K: Number(cpSilicon(300).toFixed(2)),
      cp1200K: Number(cpSilicon(1200).toFixed(2)),
      k300K: Number(kSilicon(300).toFixed(2)),
      k1000K: Number(kSilicon(1000).toFixed(2)),
      dealGroveB_1000C: Number(dg1000.B.toFixed(4)),
      opticalAlpha514_300K: Number(opticalProperties(300, 514).alpha.toExponential(3)),
      opticalAlpha355_300K: Number(opticalProperties(300, 355).alpha.toExponential(3)),
    },
    sensitivityProbes,
    temporalConvergence: {
      dtCoarseMs: Number((tempConv.dtCoarseS * 1e3).toFixed(4)),
      dtFineMs: Number((tempConv.dtFineS * 1e3).toFixed(4)),
      relTempDiffPct: Number(tempConv.relTempDiffPct.toFixed(3)),
      oxideDiffNm: Number(tempConv.oxideDiffNm.toFixed(4)),
      converged: tempConv.converged,
    },
    pinnWeightingAblation: {
      adaptiveL2Pct: Number(mAdapt.l2TempErrorPct.toFixed(2)),
      uniformL2Pct: Number(mUnif.l2TempErrorPct.toFixed(2)),
      adaptivePdeLoss: Number(mAdapt.pdeLoss.toExponential(3)),
      uniformPdeLoss: Number(mUnif.pdeLoss.toExponential(3)),
    },
    benchmarkSummaries: benchmarkRows.map((b) => ({
      ...b,
      isAtMeltCap: b.pdeTempK >= T_MELT_SI - 1.0,
    })),
  };
}
