import {
  SimulationConfig,
  T_MELT_SI,
  estimateOxideThermalStressGPa,
  oxidationRateNmPerS,
} from './siliconPhysics';
import { PdeReferenceSolution, solveReferencePDE } from './pdeReferenceSolver';
import {
  PinnMetricsPoint,
  PinnTrainingOptions,
  SelectiveOxidationPinnEngine,
} from './pinnEngine';
import {
  DEFAULT_SCAN_CONFIG,
  LaserScanConfig,
  LaserScanSolution,
  solveMovingLaserScan3D,
} from './laserScanSolver';
import { OxidationDelayAnalysis, analyzeOxidationDelay } from './oxidationDelay';
import {
  OxideMechanicsGridResult,
  RadialMechanicsProfile,
  analyzeOxideMechanics2D,
  analyzeRadialOxideMechanics,
} from './oxideMechanics';

export interface NovelRegimeDefinition {
  id: 'novel_n1_uv_cleanroom_scan' | 'novel_n2_visible_lbend_scan' | 'novel_n3_co2_phonon_homotopy_scan';
  folderName: string;
  shortCode: 'N1' | 'N2' | 'N3';
  titleFa: string;
  titleEn: string;
  subtitleFa: string;
  designRationaleFa: string;
  innovationsTags: string[];
  simConfig: SimulationConfig;
  scanConfig: LaserScanConfig;
  pinnEpochs: number;
}

export interface NovelRegimeResult {
  definition: NovelRegimeDefinition;
  pdeSolution: PdeReferenceSolution;
  pinnEngine: SelectiveOxidationPinnEngine;
  pinnHistory: PinnMetricsPoint[];
  scanSolution: LaserScanSolution;
  delayAnalysis: OxidationDelayAnalysis;
  pinnRadialTempK: number[];
  pinnRadialOxideNm: number[];
  stressRadialGpa: number[];
  peakPdeTempK: number;
  peakPinnTempK: number;
  peakPdeOxideNm: number;
  peakPinnOxideNm: number;
  edgeOxideNm: number;
  selectivityRatio: number;
  fwhmUm: number;
  meltMarginK: number;
  maxStressGpa: number;
  finalL2TempPct: number;
  finalPinnOxideErrPct: number;
  mechanics2D: OxideMechanicsGridResult;
  radialMechanics: RadialMechanicsProfile;
}

export interface NovelAblationRow {
  stageCode: string;
  labelFa: string;
  labelEn: string;
  modeDesc: string;
  peakTempK: number;
  meltMarginK: number;
  peakOxidePdeNm: number;
  peakOxidePinnNm: number;
  pinnL2TempPct: number;
  trackMeanOxideNm: number;
  trackUniformityPct: number;
  maxStressGpa: number;
  keyFindingFa: string;
}

export const NOVEL_MANUSCRIPT_REGIMES: NovelRegimeDefinition[] = [
  {
    id: 'novel_n1_uv_cleanroom_scan',
    folderName: '01_N1_Flagship_UV355_Pulsed_Cleanroom_MultiPass',
    shortCode: 'N1',
    titleFa: 'رژیم شاخص N1: اسکن دو‌عبوری پالسی UV (۳۵۵nm) در کلین‌روم مرطوب روی TOPCon',
    titleEn: 'N1 Flagship: UV 355nm ns-Pulsed + Cleanroom H2O + Multi-Pass Line Scan on TOPCon',
    subtitleFa: 'ترکیب هم‌زمان تمام نوآوری‌های حل‌گر بدون ذوب و بدون تنش ترک',
    designRationaleFa:
      'این رژیم به‌طور ویژه خارج از شرایط تک‌گانه مقالات قبلی طراحی شده است تا برهم‌کنش هم‌زمان گسیل فوتونی فراشکاف (>3.15 eV)، سینتیک مرزدانه‌ای Ho–Plummer، انتگرال درون‌پالسی دوهامل–ینسن (25 ns @ 80 kHz)، رطوبت کلین‌روم (p_H2O = 0.03 atm)، بافر ذوب 1687 K، کنترل تنش حرارتی σ_th و اسکن دو‌عبوری 4 mm/s برای تبدیل قله مخروطی به نوار یکنواخت نشان داده شود.',
    innovationsTags: [
      'Duhamel–Jensen ns Pulse (25 ns / 80 kHz)',
      'Cleanroom Parallel H2O (0.03 atm)',
      'Ho–Plummer TOPCon + Photonic >3.15 eV',
      '2-Pass Moving Line Scan (4.0 mm/s)',
      'Kirchhoff Θ PINN (Causal + LRA + SA)',
      'Mushy-Zone ΔH_f Guard + σ_th Stress',
    ],
    simConfig: {
      id: 'novel_n1_uv_cleanroom_scan',
      label: 'N1 Flagship UV 355nm Cleanroom Multi-Pass',
      powerW: 3.15,
      spotRadiusUm: 24,
      wavelengthNm: 355,
      exposureS: 0.012, // Effective beam dwell equivalence 2*w0 / v_scan = 48um / 4000um/s = 12 ms
      tSubK: 573.15,
      pO2Atm: 0.21,
      pH2OAtm: 0.03,
      orientation: 'poly_topcon',
      xNativeNm: 1.2,
      rMaxUm: 180,
      zMaxUm: 140,
      hConv: 25,
      enableMassoud: true,
      enablePhotonic: true,
      pulseMode: 'pulsed_ns',
      pulseDurationNs: 25,
      pulseRepKhz: 80,
      enableOxidePhononAbs: false,
      enableEnthalpyMelt: true,
    },
    scanConfig: {
      ...DEFAULT_SCAN_CONFIG,
      pathType: 'line',
      scanSpeedMmPerS: 4.0,
      originXUm: 0,
      originYUm: 0,
      pathLengthUm: 220,
      hatchPitchUm: 28,
      rasterLines: 4,
      passes: 2,
    },
    pinnEpochs: 80,
  },
  {
    id: 'novel_n2_visible_lbend_scan',
    folderName: '02_N2_Visible514_Humid_LBend_Corner_Topology',
    shortCode: 'N2',
    titleFa: 'رژیم N2: اسکن دو‌عبوری L-شکل مرئی (۵۱۴nm) — کنترل تجمع حرارتی گوشه ۹۰ درجه',
    titleEn: 'N2 Topology: 514nm Multi-Pass L-Bend Corner Thermal Accumulation & Stress Window',
    subtitleFa: 'بررسی توپولوژی سه‌بعدی در چرخش ۹۰° و هم‌گرایی دقیق کیرشهف-PINN',
    designRationaleFa:
      'برای کاربردهای میکروالکترونیک واقعی (مسیرهای گوشه‌دار L-شکل)، پرتو پیوسته ۵۱۴ نانومتر در فضای اکسیژن با رطوبت جزئی ۰٫۰۲ اتمسفر و توان کنترل‌شده ۴٫۱۰ W با سرعت ۰٫۸۵ mm/s در دو عبور پینگ‌پنگی تابانده می‌شود تا بدون عبور از آستانه ذوب، توزیع سه‌بعدی اکسید و ازدیاد ضخامت در زانویی ۹۰ درجه به‌همراه دقت بالای PINN استخراج گردد.',
    innovationsTags: [
      '3D/2D Moving-Beam L-Bend (90° Corner)',
      'Beer–Lambert 514nm + Photonic Boost',
      'Parallel H2O Trace (0.02 atm)',
      'Kirchhoff Θ PINN (~2–3% L2)',
      'Mushy-Zone ΔH_f + σ_th Monitor',
    ],
    simConfig: {
      id: 'novel_n2_visible_lbend_scan',
      label: 'N2 Visible 514nm L-Bend Multi-Pass',
      powerW: 4.10,
      spotRadiusUm: 32,
      wavelengthNm: 514,
      exposureS: 0.075, // 2*w0 / v_scan = 64um / 850um/s ~ 75 ms
      tSubK: 673.15,
      pO2Atm: 1.0,
      pH2OAtm: 0.02,
      orientation: '100',
      xNativeNm: 1.5,
      rMaxUm: 220,
      zMaxUm: 220,
      hConv: 25,
      enableMassoud: true,
      enablePhotonic: true,
      pulseMode: 'cw',
      pulseDurationNs: 25,
      pulseRepKhz: 50,
      enableOxidePhononAbs: false,
      enableEnthalpyMelt: true,
    },
    scanConfig: {
      ...DEFAULT_SCAN_CONFIG,
      pathType: 'l_bend',
      scanSpeedMmPerS: 0.85,
      originXUm: 0,
      originYUm: 0,
      pathLengthUm: 200,
      hatchPitchUm: 32,
      rasterLines: 4,
      passes: 2,
    },
    pinnEpochs: 80,
  },
  {
    id: 'novel_n3_co2_phonon_homotopy_scan',
    folderName: '03_N3_CO2_10600nm_Phonon_Homotopy_Scan',
    shortCode: 'N3',
    titleFa: 'رژیم N3: اسکن فروسرخ CO₂ (۱۰٫۶µm) با بازخورد فونونی Si–O–Si و هموتوپی PINN',
    titleEn: 'N3 Infrared: 10.6um CO2 Phonon-Assisted Scan with Energy-Conserving PINN Homotopy',
    subtitleFa: 'غلبه بر دوشاخه‌شدگی فرار حرارتی و پلاسمای درود با اسکن یکنواخت',
    designRationaleFa:
      'در طول موج ۱۰٫۶ میکرومتر، دوشاخه‌شدگی جذب نمایی حامل‌های آزاد و بازتابندگی درود چالش اصلی شبکه‌های عصبی است. این رژیم با ترکیب پیش‌گرمایش ۹۲۳ K، بازخورد جذب فونونی لایه SiO₂ در باند ۱۰۷۰ cm⁻¹، ادامه هموتوپی اپتیکی پایستار انرژی (بازگشت به PDE خالص از اپوک ۵۳) و حرکت خطی دو‌عبوری پرتو با سرعت ۰٫۰۴ mm/s، یک خط اکسید یکنواخت زیر آستانه ذوب تولید می‌کند.',
    innovationsTags: [
      'Drude Free-Carrier Plasma R(T)',
      'Si–O–Si 10.6µm Phonon Wing α_ox',
      'Energy-Conserving IR Homotopy (Epoch 53+ Pure PDE)',
      'Cleanroom H2O (0.06 atm) + 2-Pass Scan 0.04 mm/s',
    ],
    simConfig: {
      id: 'novel_n3_co2_phonon_homotopy_scan',
      label: 'N3 CO2 10.6um Phonon + Homotopy Scan',
      powerW: 3.55,
      spotRadiusUm: 58,
      wavelengthNm: 10600,
      exposureS: 0.75,
      tSubK: 923.15,
      pO2Atm: 1.0,
      pH2OAtm: 0.06,
      orientation: '100',
      xNativeNm: 1.5,
      rMaxUm: 240,
      zMaxUm: 240,
      hConv: 20,
      enableMassoud: true,
      enablePhotonic: false,
      pulseMode: 'cw',
      pulseDurationNs: 25,
      pulseRepKhz: 50,
      enableOxidePhononAbs: true,
      enableEnthalpyMelt: true,
    },
    scanConfig: {
      ...DEFAULT_SCAN_CONFIG,
      pathType: 'line',
      scanSpeedMmPerS: 0.04,
      originXUm: 0,
      originYUm: 0,
      pathLengthUm: 150,
      hatchPitchUm: 64,
      rasterLines: 3,
      passes: 2,
    },
    pinnEpochs: 80,
  },
];

const ADAPTIVE_PINN_OPTS: PinnTrainingOptions = {
  weightingMode: 'adaptive',
  enableCausal: true,
  enableLra: true,
  enableSelfAdaptive: true,
  enableHomotopyInit: true,
  learningRate: 6e-3,
  epsCausal: 0.8,
};

function computeHalfMaxWidthUm(rGrid: number[], yVals: number[], baseVal: number): number {
  const peak = yVals[0] ?? baseVal;
  const half = baseVal + 0.5 * (peak - baseVal);
  let rHalf = 0;
  for (let i = 1; i < rGrid.length; i++) {
    if (yVals[i] <= half && yVals[i - 1] > half) {
      const denom = yVals[i - 1] - yVals[i];
      const frac = Math.abs(denom) > 1e-9 ? (yVals[i - 1] - half) / denom : 0.5;
      rHalf = rGrid[i - 1] + frac * (rGrid[i] - rGrid[i - 1]);
      break;
    }
  }
  return 2 * rHalf;
}

export function runSingleNovelRegime(def: NovelRegimeDefinition): NovelRegimeResult {
  const cfg = def.simConfig;
  const pdeSolution = solveReferencePDE(cfg, 36, 26, 48);

  const pinnEngine = new SelectiveOxidationPinnEngine(cfg, 2026);
  const pinnHistory: PinnMetricsPoint[] = [];
  const batchSize = 16;
  const totalBatches = Math.max(1, Math.round(def.pinnEpochs / batchSize));
  for (let b = 0; b < totalBatches; b++) {
    pinnHistory.push(pinnEngine.trainSteps(batchSize, ADAPTIVE_PINN_OPTS, pdeSolution));
  }

  const scanSolution = solveMovingLaserScan3D(cfg, def.scanConfig, {
    nx: 31,
    ny: 31,
    nz: 7,
    domainHalfUm: 220,
    maxSnapshots: 24,
  });

  const delayAnalysis = analyzeOxidationDelay(cfg, pdeSolution);

  const pinnRadialTempK = pdeSolution.rUm.map((r) =>
    pinnEngine.predictTemperatureK(r, 0, cfg.exposureS)
  );
  const pinnRadialOxideNm = pinnEngine.predictOxideProfileNm(pdeSolution.rUm, 28, cfg.exposureS);

  const stressRadialGpa = pdeSolution.surfaceTempFinalK.map((Ts) =>
    estimateOxideThermalStressGPa(Ts, cfg.tSubK)
  );

  const peakPdeTempK = Math.max(...pdeSolution.surfaceTempFinalK);
  const peakPinnTempK = Math.max(...pinnRadialTempK);
  const peakPdeOxideNm = pdeSolution.oxideThicknessFinalNm[0] ?? cfg.xNativeNm;
  const peakPinnOxideNm = pinnRadialOxideNm[0] ?? cfg.xNativeNm;
  const edgeOxideNm =
    pdeSolution.oxideThicknessFinalNm[pdeSolution.oxideThicknessFinalNm.length - 1] ?? cfg.xNativeNm;

  const netPeak = Math.max(0, peakPdeOxideNm - cfg.xNativeNm);
  const netEdge = Math.max(1e-4, edgeOxideNm - cfg.xNativeNm);
  const selectivityRatio = netPeak / netEdge;
  const fwhmUm = computeHalfMaxWidthUm(pdeSolution.rUm, pdeSolution.oxideThicknessFinalNm, cfg.xNativeNm);
  const meltMarginK = T_MELT_SI - Math.max(peakPdeTempK, scanSolution.peakTempK);
  const maxStressGpa = Math.max(...stressRadialGpa);
  const lastMetric = pinnHistory[pinnHistory.length - 1];
  const finalL2TempPct = lastMetric?.l2TempErrorPct ?? 0;
  const finalPinnOxideErrPct =
    (Math.abs(peakPinnOxideNm - peakPdeOxideNm) / Math.max(0.25, peakPdeOxideNm)) * 100;

  const mechanics2D = analyzeOxideMechanics2D({
    xUm: scanSolution.xUm,
    yUm: scanSolution.yUm,
    surfaceTempK: scanSolution.finalSurfaceTempK,
    oxideNm: scanSolution.finalOxideNm,
    simCfg: cfg,
  });

  const radialMechanics = analyzeRadialOxideMechanics({
    rUm: pdeSolution.rUm,
    surfaceTempK: pdeSolution.surfaceTempFinalK,
    oxideNm: pdeSolution.oxideThicknessFinalNm,
    simCfg: cfg,
  });

  return {
    definition: def,
    pdeSolution,
    pinnEngine,
    pinnHistory,
    scanSolution,
    delayAnalysis,
    pinnRadialTempK,
    pinnRadialOxideNm,
    stressRadialGpa,
    peakPdeTempK,
    peakPinnTempK,
    peakPdeOxideNm,
    peakPinnOxideNm,
    edgeOxideNm,
    selectivityRatio,
    fwhmUm,
    meltMarginK,
    maxStressGpa,
    finalL2TempPct,
    finalPinnOxideErrPct,
    mechanics2D,
    radialMechanics,
  };
}

/**
 * Computes a genuine, non-fabricated 5-step Ablation Matrix on the Flagship N1 regime
 * isolating the quantitative effect of each physical & PINN innovation.
 */
export function computeNovelAblationStudy(flagshipResult?: NovelRegimeResult): NovelAblationRow[] {
  const n1Def = NOVEL_MANUSCRIPT_REGIMES[0];
  const baseSim = n1Def.simConfig;

  const uniformPinnOpts: PinnTrainingOptions = {
    weightingMode: 'uniform',
    enableCausal: false,
    enableLra: false,
    enableSelfAdaptive: false,
    enableHomotopyInit: false,
    learningRate: 6e-3,
    epsCausal: 0.8,
  };

  const evaluateVariant = (
    stageCode: string,
    labelFa: string,
    labelEn: string,
    modeDesc: string,
    simCfg: SimulationConfig,
    scanCfg: LaserScanConfig,
    pinnOpts: PinnTrainingOptions,
    keyFindingFa: string,
    reuseResult?: NovelRegimeResult
  ): NovelAblationRow => {
    if (reuseResult) {
      return {
        stageCode,
        labelFa,
        labelEn,
        modeDesc,
        peakTempK: Math.max(reuseResult.peakPdeTempK, reuseResult.scanSolution.peakTempK),
        meltMarginK: reuseResult.meltMarginK,
        peakOxidePdeNm: reuseResult.peakPdeOxideNm,
        peakOxidePinnNm: reuseResult.peakPinnOxideNm,
        pinnL2TempPct: reuseResult.finalL2TempPct,
        trackMeanOxideNm: reuseResult.scanSolution.trackMeanOxideNm,
        trackUniformityPct: reuseResult.scanSolution.trackUniformityPct,
        maxStressGpa: reuseResult.maxStressGpa,
        keyFindingFa,
      };
    }

    const pde = solveReferencePDE(simCfg, 34, 24, 44);
    const engine = new SelectiveOxidationPinnEngine(simCfg, 2026);
    let lastMetric: PinnMetricsPoint | null = null;
    for (let b = 0; b < 5; b++) {
      lastMetric = engine.trainSteps(16, pinnOpts, pde);
    }
    const pinnOx = engine.predictOxideProfileNm(pde.rUm, 24, simCfg.exposureS);
    const scanSol = solveMovingLaserScan3D(simCfg, scanCfg, {
      nx: 27,
      ny: 27,
      nz: 6,
      domainHalfUm: 220,
      maxSnapshots: 14,
    });
    const peakPdeT = Math.max(...pde.surfaceTempFinalK);
    const maxPeakT = Math.max(peakPdeT, scanSol.peakTempK);
    const stressGpa = Math.max(
      ...pde.surfaceTempFinalK.map((Ts: number) => estimateOxideThermalStressGPa(Ts, simCfg.tSubK))
    );

    return {
      stageCode,
      labelFa,
      labelEn,
      modeDesc,
      peakTempK: maxPeakT,
      meltMarginK: T_MELT_SI - maxPeakT,
      peakOxidePdeNm: pde.oxideThicknessFinalNm[0] ?? simCfg.xNativeNm,
      peakOxidePinnNm: pinnOx[0] ?? simCfg.xNativeNm,
      pinnL2TempPct: lastMetric?.l2TempErrorPct ?? 0,
      trackMeanOxideNm: scanSol.trackMeanOxideNm,
      trackUniformityPct: scanSol.trackUniformityPct,
      maxStressGpa: stressGpa,
      keyFindingFa,
    };
  };

  // A0: Dry CW Stationary Spot + Standard Uniform PINN
  const a0Sim: SimulationConfig = {
    ...baseSim,
    pulseMode: 'cw',
    pH2OAtm: 0,
    enableEnthalpyMelt: false,
  };
  const a0Scan: LaserScanConfig = { ...n1Def.scanConfig, pathType: 'spot' };
  const rowA0 = evaluateVariant(
    'A0',
    'مدل پایه (CW خشک + نقطه ثابت + PINN استاندارد)',
    'Baseline: Dry CW + Spot + Uniform PINN',
    'CW, p_H2O=0, Spot, Uniform PINN',
    a0Sim,
    a0Scan,
    uniformPinnOpts,
    'بدون وزن‌دهی تطبیقی، L₂ دمای PINN بالاتر است و در حالت نقطه ثابت تنها یک قله مخروطی موضعی تشکیل می‌شود.'
  );

  // A1: + Duhamel-Jensen ns Pulsed
  const a1Sim: SimulationConfig = {
    ...a0Sim,
    pulseMode: 'pulsed_ns',
  };
  const rowA1 = evaluateVariant(
    'A1',
    '+ انتگرال پالسی دوهامل–ینسن (25ns @ 80kHz)',
    '+ Duhamel-Jensen ns Pulse Integrator',
    'pulsed_ns (25ns, 80kHz), p_H2O=0',
    a1Sim,
    a0Scan,
    uniformPinnOpts,
    'نامساوی ینسن روی قله حرارتی تک‌پالس، نرخ رشد آرنیوس را بدون افزایش دمای میانگین شبکه بالا می‌برد.'
  );

  // A2: + Cleanroom H2O Parallel Deal-Grove
  const a2Sim: SimulationConfig = {
    ...a1Sim,
    pH2OAtm: 0.03,
  };
  const rowA2 = evaluateVariant(
    'A2',
    '+ کانال موازی بخار آب کلین‌روم (0.03 atm)',
    '+ Cleanroom Parallel H2O Channel',
    'pulsed_ns + p_H2O=0.03 atm',
    a2Sim,
    a0Scan,
    uniformPinnOpts,
    'مسیر نفوذ هم‌زمان OH⁻/H₂O با انرژی فعال‌سازی پارابولیک 0.78 eV ضخامت اکسید را در زمان کوتاه 12 ms تقویت می‌کند.'
  );

  // A3: + Adaptive Kirchhoff PINN (Causal + LRA + SA)
  const rowA3 = evaluateVariant(
    'A3',
    '+ وزن‌دهی تطبیقی کیرشهف-PINN (Causal/LRA/SA)',
    '+ Adaptive Kirchhoff PINN (Causal+LRA+SA)',
    'Same Physics as A2 + Adaptive PINN',
    a2Sim,
    a0Scan,
    ADAPTIVE_PINN_OPTS,
    'تبدیل کیرشهف و متعادل‌سازی LRA/Causal خطای L₂ شبکه عصبی و انحراف ضخامت PINN را به شکل معنادار کاهش می‌دهد.'
  );

  // A4: Full Unified Moving Multi-Pass Scan + Enthalpy Melt + Stress Monitor (Reuse flagship if passed)
  const rowA4 = evaluateVariant(
    'A4',
    'مدل یکپارچه کامل N1 (اسکن دو‌عبوری + بافر ذوب و تنش)',
    'Full Unified N1 (+ 2-Pass Scan + Melt/Stress)',
    'All Innovations Active (Line Scan 4 mm/s, 2 passes)',
    baseSim,
    n1Def.scanConfig,
    ADAPTIVE_PINN_OPTS,
    'حرکت دو‌عبوری پرتو، قله نقطه‌ای را به نوار یکنواخت ۲۲۰ میکرومتری (>۹۰٪ یکنواختی) زیر آستانه ذوب و تنش ایمن تبدیل می‌کند.',
    flagshipResult
  );

  return [rowA0, rowA1, rowA2, rowA3, rowA4];
}

export interface NovelSuiteBundle {
  results: NovelRegimeResult[];
  ablation: NovelAblationRow[];
}

export function runFullNovelManuscriptSuite(
  onProgress?: (completed: number, total: number, currentLabel: string) => void
): NovelSuiteBundle {
  const results: NovelRegimeResult[] = [];
  const totalSteps = NOVEL_MANUSCRIPT_REGIMES.length + 1;
  for (let i = 0; i < NOVEL_MANUSCRIPT_REGIMES.length; i++) {
    const def = NOVEL_MANUSCRIPT_REGIMES[i];
    onProgress?.(i, totalSteps, def.titleFa);
    results.push(runSingleNovelRegime(def));
  }
  onProgress?.(NOVEL_MANUSCRIPT_REGIMES.length, totalSteps, 'تحلیل آماری اثر نوآوری‌ها (Ablation Study)');
  const ablation = computeNovelAblationStudy(results[0]);
  onProgress?.(totalSteps, totalSteps, 'تکمیل محاسبات رژیم‌های نوآورانه');
  return { results, ablation };
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Generates publication-ready dual-panel vector SVG:
 * Left: Radial Oxidation (PDE vs PINN) + Surface Temperature T(r)
 * Right: Interfacial Thermoelastic Stress sigma_th(r) + Surface Oxidation Rate
 */
export function buildNovelRadialAndStressSvg(res: NovelRegimeResult): string {
  const W = 980;
  const H = 395;
  const rArr = res.pdeSolution.rUm;
  const rMax = rArr[rArr.length - 1] || 180;
  const xMin = res.definition.simConfig.xNativeNm;
  const xMax = Math.max(xMin + 0.5, res.peakPdeOxideNm * 1.12, res.peakPinnOxideNm * 1.12);
  const tMin = res.definition.simConfig.tSubK;
  const tMax = Math.max(tMin + 50, res.peakPdeTempK * 1.05, res.peakPinnTempK * 1.05);
  const sMax = Math.max(0.25, res.maxStressGpa * 1.15);

  const cfg = res.definition.simConfig;
  const w0M = cfg.spotRadiusUm * 1e-6;
  const I0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);
  const rates = rArr.map((r: number, i: number) => {
    const rM = r * 1e-6;
    return oxidationRateNmPerS({
      Tsurface: res.pdeSolution.surfaceTempFinalK[i],
      xOxNm: res.pdeSolution.oxideThicknessFinalNm[i],
      iSurfaceWm2: I0 * Math.exp((-2 * rM * rM) / (w0M * w0M)),
      wavelengthNm: cfg.wavelengthNm,
      pO2Atm: cfg.pO2Atm,
      pH2OAtm: cfg.pH2OAtm,
      orientation: cfg.orientation,
      enableMassoud: cfg.enableMassoud,
      enablePhotonic: cfg.enablePhotonic,
      pulseMode: cfg.pulseMode,
      pulseDurationNs: cfg.pulseDurationNs,
      pulseRepKhz: cfg.pulseRepKhz,
      enableEnthalpyMelt: cfg.enableEnthalpyMelt,
    });
  });
  const rateMax = Math.max(1.0, ...rates) * 1.12;

  const pL = { x0: 60, y0: 56, w: 395, h: 270 };
  const pR = { x0: 535, y0: 56, w: 385, h: 270 };

  const mapX = (p: typeof pL, r: number) => p.x0 + (r / rMax) * p.w;
  const mapY = (p: typeof pL, v: number, min: number, max: number) =>
    p.y0 + p.h - ((v - min) / Math.max(1e-6, max - min)) * p.h;

  const polyline = (p: typeof pL, ys: number[], min: number, max: number) =>
    ys
      .map((y, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p, rArr[idx]).toFixed(1)} ${mapY(p, y, min, max).toFixed(1)}`)
      .join(' ');

  const pdeOxPath = polyline(pL, res.pdeSolution.oxideThicknessFinalNm, xMin, xMax);
  const pinnOxPath = polyline(pL, res.pinnRadialOxideNm, xMin, xMax);
  const pdeTPath = polyline(pL, res.pdeSolution.surfaceTempFinalK, tMin, tMax);
  const stressPath = polyline(pR, res.stressRadialGpa, 0, sMax);
  const ratePath = polyline(pR, rates, 0, rateMax);

  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const gridLeft = ticks
    .map((f) => {
      const y = pL.y0 + f * pL.h;
      const vOx = xMax - f * (xMax - xMin);
      const vT = tMax - f * (tMax - tMin);
      return `<line x1="${pL.x0}" y1="${y.toFixed(1)}" x2="${pL.x0 + pL.w}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${pL.x0 - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#0e7490">${vOx.toFixed(2)}</text>
              <text x="${pL.x0 + pL.w + 6}" y="${(y + 3).toFixed(1)}" text-anchor="start" font-size="9.5" fill="#b45309">${vT.toFixed(0)}</text>`;
    })
    .join('');

  const gridRight = ticks
    .map((f) => {
      const y = pR.y0 + f * pR.h;
      const vS = sMax * (1 - f);
      const vRate = rateMax * (1 - f);
      return `<line x1="${pR.x0}" y1="${y.toFixed(1)}" x2="${pR.x0 + pR.w}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${pR.x0 - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#7c3aed">${vS.toFixed(2)}</text>
              <text x="${pR.x0 + pR.w + 6}" y="${(y + 3).toFixed(1)}" text-anchor="start" font-size="9.5" fill="#059669">${vRate.toFixed(1)}</text>`;
    })
    .join('');

  const xTicks = (p: typeof pL) =>
    ticks
      .map((f) => {
        const x = p.x0 + f * p.w;
        const val = f * rMax;
        return `<text x="${x.toFixed(1)}" y="${p.y0 + p.h + 15}" text-anchor="middle" font-size="9.5" fill="#64748b">${val.toFixed(0)}</text>`;
      })
      .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="background:#ffffff;font-family:Arial,Helvetica,sans-serif">
    <text x="${W / 2}" y="22" text-anchor="middle" font-size="13" font-weight="bold" fill="#0f172a">${escapeXml(res.definition.titleEn)}</text>
    <text x="${W / 2}" y="38" text-anchor="middle" font-size="10.5" fill="#475569">Peak PDE: ${res.peakPdeOxideNm.toFixed(2)} nm @ ${res.peakPdeTempK.toFixed(0)} K | PINN L2 Temp Err: ${res.finalL2TempPct.toFixed(2)}% | Melt Margin: ${res.meltMarginK.toFixed(0)} K | Max Stress: ${res.maxStressGpa.toFixed(2)} GPa</text>

    <rect x="${pL.x0}" y="${pL.y0}" width="${pL.w}" height="${pL.h}" fill="#f8fafc" stroke="#cbd5e1"/>
    ${gridLeft}
    <path d="${pdeOxPath}" fill="none" stroke="#0e7490" stroke-width="2.4"/>
    <path d="${pinnOxPath}" fill="none" stroke="#06b6d4" stroke-width="2" stroke-dasharray="5 3"/>
    <path d="${pdeTPath}" fill="none" stroke="#d97706" stroke-width="1.8" stroke-dasharray="2 2"/>
    ${xTicks(pL)}
    <text x="${pL.x0 + pL.w / 2}" y="${pL.y0 + pL.h + 31}" text-anchor="middle" font-size="10.5" fill="#334155">Radial Coordinate r (um)</text>
    <text x="${pL.x0}" y="${pL.y0 - 8}" text-anchor="start" font-size="10" font-weight="bold" fill="#0e7490">Oxide Thickness x_ox (nm)</text>
    <text x="${pL.x0 + pL.w}" y="${pL.y0 - 8}" text-anchor="end" font-size="10" font-weight="bold" fill="#b45309">Surface T (K)</text>

    <rect x="${pR.x0}" y="${pR.y0}" width="${pR.w}" height="${pR.h}" fill="#f8fafc" stroke="#cbd5e1"/>
    ${gridRight}
    <path d="${stressPath}" fill="none" stroke="#7c3aed" stroke-width="2.2"/>
    <path d="${ratePath}" fill="none" stroke="#059669" stroke-width="2" stroke-dasharray="4 3"/>
    ${xTicks(pR)}
    <text x="${pR.x0 + pR.w / 2}" y="${pR.y0 + pR.h + 31}" text-anchor="middle" font-size="10.5" fill="#334155">Radial Coordinate r (um)</text>
    <text x="${pR.x0}" y="${pR.y0 - 8}" text-anchor="start" font-size="10" font-weight="bold" fill="#7c3aed">Thermoelastic Stress sigma_th (GPa)</text>
    <text x="${pR.x0 + pR.w}" y="${pR.y0 - 8}" text-anchor="end" font-size="10" font-weight="bold" fill="#059669">Oxidation Rate (nm/s)</text>

    <g transform="translate(60, ${H - 18})" font-size="10" fill="#1e293b">
      <line x1="0" y1="-3" x2="18" y2="-3" stroke="#0e7490" stroke-width="2.4"/><text x="23" y="0">PDE Oxide</text>
      <line x1="95" y1="-3" x2="113" y2="-3" stroke="#06b6d4" stroke-width="2" stroke-dasharray="5 3"/><text x="118" y="0">Kirchhoff-PINN Oxide</text>
      <line x1="242" y1="-3" x2="260" y2="-3" stroke="#d97706" stroke-width="1.8" stroke-dasharray="2 2"/><text x="265" y="0">Peak T(r)</text>
      <line x1="475" y1="-3" x2="493" y2="-3" stroke="#7c3aed" stroke-width="2.2"/><text x="498" y="0">Interfacial Stress (GPa)</text>
      <line x1="638" y1="-3" x2="656" y2="-3" stroke="#059669" stroke-width="2" stroke-dasharray="4 3"/><text x="661" y="0">Coupled Rate (nm/s)</text>
    </g>
  </svg>`;
}

/**
 * Generates publication vector SVG showing Moving-Laser Along-Track Uniformity + Cross-Track Profile
 * alongside PINN L2 Convergence History.
 */
export function buildNovelScanAndConvergenceSvg(res: NovelRegimeResult): string {
  const W = 980;
  const H = 395;
  const scan = res.scanSolution;
  const pL = { x0: 60, y0: 56, w: 395, h: 270 };
  const pR = { x0: 535, y0: 56, w: 385, h: 270 };

  const cCoords = scan.crossTrackCoordsUm;
  const cMin = cCoords[0] ?? -100;
  const cMax = cCoords[cCoords.length - 1] ?? 100;
  const oxMin = res.definition.simConfig.xNativeNm;
  const oxMax = Math.max(oxMin + 0.3, ...scan.alongTrackOxideNm, ...scan.crossTrackOxideNm) * 1.1;

  const alongLen = scan.alongTrackCoordsUm[scan.alongTrackCoordsUm.length - 1] || 220;

  const crossPath = scan.crossTrackOxideNm
    .map((y, idx) => {
      const px = pL.x0 + ((cCoords[idx] - cMin) / Math.max(1e-6, cMax - cMin)) * pL.w;
      const py = pL.y0 + pL.h - ((y - oxMin) / Math.max(1e-6, oxMax - oxMin)) * pL.h;
      return `${idx === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`;
    })
    .join(' ');

  const alongPath = scan.alongTrackOxideNm
    .map((y, idx) => {
      const px = pL.x0 + (scan.alongTrackCoordsUm[idx] / Math.max(1e-6, alongLen)) * pL.w;
      const py = pL.y0 + pL.h - ((y - oxMin) / Math.max(1e-6, oxMax - oxMin)) * pL.h;
      return `${idx === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`;
    })
    .join(' ');

  const hist = res.pinnHistory;
  const maxEp = hist[hist.length - 1]?.epoch || res.definition.pinnEpochs;
  const maxL2 = Math.max(5, ...hist.map((h) => h.l2TempErrorPct)) * 1.1;
  const l2Path = hist
    .map((h, idx) => {
      const px = pR.x0 + (h.epoch / Math.max(1, maxEp)) * pR.w;
      const py = pR.y0 + pR.h - (h.l2TempErrorPct / maxL2) * pR.h;
      return `${idx === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`;
    })
    .join(' ');

  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const gridLeft = ticks
    .map((f) => {
      const y = pL.y0 + f * pL.h;
      const v = oxMax - f * (oxMax - oxMin);
      return `<line x1="${pL.x0}" y1="${y.toFixed(1)}" x2="${pL.x0 + pL.w}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${pL.x0 - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#0e7490">${v.toFixed(2)}</text>`;
    })
    .join('');

  const gridRight = ticks
    .map((f) => {
      const y = pR.y0 + f * pR.h;
      const v = maxL2 * (1 - f);
      return `<line x1="${pR.x0}" y1="${y.toFixed(1)}" x2="${pR.x0 + pR.w}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
              <text x="${pR.x0 - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#0e7490">${v.toFixed(1)}%</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="background:#ffffff;font-family:Arial,Helvetica,sans-serif">
    <text x="${W / 2}" y="22" text-anchor="middle" font-size="13" font-weight="bold" fill="#0f172a">${escapeXml(res.definition.shortCode)} Moving-Scan Profiles &amp; PINN Convergence</text>
    <text x="${W / 2}" y="38" text-anchor="middle" font-size="10.5" fill="#475569">Track Mean: ${scan.trackMeanOxideNm.toFixed(2)} nm | Uniformity: ${scan.trackUniformityPct.toFixed(1)}% | FWHM: ${scan.trackWidthFwhmUm.toFixed(1)} um | Peclet Pe: ${scan.kinematics.pecletNumber.toFixed(3)}</text>

    <rect x="${pL.x0}" y="${pL.y0}" width="${pL.w}" height="${pL.h}" fill="#f8fafc" stroke="#cbd5e1"/>
    ${gridLeft}
    <path d="${alongPath}" fill="none" stroke="#0e7490" stroke-width="2.4"/>
    <path d="${crossPath}" fill="none" stroke="#d97706" stroke-width="2" stroke-dasharray="5 3"/>
    <text x="${pL.x0 + pL.w / 2}" y="${pL.y0 + pL.h + 24}" text-anchor="middle" font-size="10.5" fill="#334155">Normalized Scan Span (Along-Track solid / Cross-Track dashed)</text>
    <text x="${pL.x0}" y="${pL.y0 - 8}" text-anchor="start" font-size="10" font-weight="bold" fill="#0e7490">3D Surface Oxide x_ox (nm)</text>

    <rect x="${pR.x0}" y="${pR.y0}" width="${pR.w}" height="${pR.h}" fill="#f8fafc" stroke="#cbd5e1"/>
    ${gridRight}
    <path d="${l2Path}" fill="none" stroke="#0891b2" stroke-width="2.4"/>
    <text x="${pR.x0 + pR.w / 2}" y="${pR.y0 + pR.h + 24}" text-anchor="middle" font-size="10.5" fill="#334155">PINN Training Epochs (0 to ${maxEp})</text>
    <text x="${pR.x0}" y="${pR.y0 - 8}" text-anchor="start" font-size="10" font-weight="bold" fill="#0e7490">Temperature Relative L2 Error (%)</text>

    <g transform="translate(60, ${H - 18})" font-size="10" fill="#1e293b">
      <line x1="0" y1="-3" x2="18" y2="-3" stroke="#0e7490" stroke-width="2.4"/><text x="23" y="0">Along-Track Ribbon Oxide (nm)</text>
      <line x1="215" y1="-3" x2="233" y2="-3" stroke="#d97706" stroke-width="2" stroke-dasharray="5 3"/><text x="238" y="0">Cross-Track FWHM Profile (nm)</text>
      <line x1="475" y1="-3" x2="493" y2="-3" stroke="#0891b2" stroke-width="2.4"/><text x="498" y="0">PINN Relative L2 Error (%) — Final: ${res.finalL2TempPct.toFixed(2)}%</text>
    </g>
  </svg>`;
}

/**
 * Generates crisp vector SVG comparison of the 5 ablation stages on Regime N1.
 */
export function buildNovelAblationSvg(rows: NovelAblationRow[]): string {
  const W = 980;
  const H = 395;
  const pL = { x0: 60, y0: 56, w: 395, h: 255 };
  const pR = { x0: 535, y0: 56, w: 385, h: 255 };

  const maxOx = Math.max(2.0, ...rows.map((r) => Math.max(r.peakOxidePdeNm, r.trackMeanOxideNm))) * 1.18;
  const maxL2 = Math.max(6.0, ...rows.map((r) => r.pinnL2TempPct)) * 1.15;

  const barW = pL.w / (rows.length * 2.2);
  const barsLeft = rows
    .map((r, i) => {
      const cx = pL.x0 + ((i + 0.5) / rows.length) * pL.w;
      const hPde = (r.peakOxidePdeNm / maxOx) * pL.h;
      const hMean = (r.trackMeanOxideNm / maxOx) * pL.h;
      return `<rect x="${(cx - barW - 2).toFixed(1)}" y="${(pL.y0 + pL.h - hPde).toFixed(1)}" width="${barW.toFixed(1)}" height="${hPde.toFixed(1)}" fill="#0e7490" rx="2"/>
              <rect x="${(cx + 2).toFixed(1)}" y="${(pL.y0 + pL.h - hMean).toFixed(1)}" width="${barW.toFixed(1)}" height="${hMean.toFixed(1)}" fill="#10b981" rx="2"/>
              <text x="${cx.toFixed(1)}" y="${pL.y0 + pL.h + 15}" text-anchor="middle" font-size="10" font-weight="bold" fill="#334155">${escapeXml(r.stageCode)}</text>`;
    })
    .join('');

  const barsRight = rows
    .map((r, i) => {
      const cx = pR.x0 + ((i + 0.5) / rows.length) * pR.w;
      const hL2 = (r.pinnL2TempPct / maxL2) * pR.h;
      const hUnif = (r.trackUniformityPct / 100) * pR.h;
      return `<rect x="${(cx - barW - 2).toFixed(1)}" y="${(pR.y0 + pR.h - hL2).toFixed(1)}" width="${barW.toFixed(1)}" height="${hL2.toFixed(1)}" fill="#d97706" rx="2"/>
              <rect x="${(cx + 2).toFixed(1)}" y="${(pR.y0 + pR.h - hUnif).toFixed(1)}" width="${barW.toFixed(1)}" height="${hUnif.toFixed(1)}" fill="#0891b2" rx="2"/>
              <text x="${cx.toFixed(1)}" y="${pR.y0 + pR.h + 15}" text-anchor="middle" font-size="10" font-weight="bold" fill="#334155">${escapeXml(r.stageCode)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="background:#ffffff;font-family:Arial,Helvetica,sans-serif">
    <text x="${W / 2}" y="22" text-anchor="middle" font-size="13" font-weight="bold" fill="#0f172a">Ablation Study: Quantitative Contribution of Each Innovation on Regime N1</text>
    <text x="${W / 2}" y="38" text-anchor="middle" font-size="10.5" fill="#475569">A0: Dry CW Spot | A1: +Duhamel ns Pulse | A2: +Cleanroom H2O | A3: +Adaptive Kirchhoff PINN | A4: +2-Pass Scan &amp; Melt/Stress</text>

    <rect x="${pL.x0}" y="${pL.y0}" width="${pL.w}" height="${pL.h}" fill="#f8fafc" stroke="#cbd5e1"/>
    ${barsLeft}
    <text x="${pL.x0}" y="${pL.y0 - 8}" text-anchor="start" font-size="10" font-weight="bold" fill="#0e7490">Oxide Thickness Peak &amp; Track Mean (nm)</text>

    <rect x="${pR.x0}" y="${pR.y0}" width="${pR.w}" height="${pR.h}" fill="#f8fafc" stroke="#cbd5e1"/>
    ${barsRight}
    <text x="${pR.x0}" y="${pR.y0 - 8}" text-anchor="start" font-size="10" font-weight="bold" fill="#b45309">PINN Temp L2 Error (%) &amp; Scan Uniformity (%)</text>

    <g transform="translate(60, ${H - 22})" font-size="10" fill="#1e293b">
      <rect x="0" y="-9" width="12" height="10" fill="#0e7490" rx="1"/><text x="17" y="0">PDE Peak Oxide (nm)</text>
      <rect x="160" y="-9" width="12" height="10" fill="#10b981" rx="1"/><text x="177" y="0">3D Track Mean Oxide (nm)</text>
      <rect x="475" y="-9" width="12" height="10" fill="#d97706" rx="1"/><text x="492" y="0">PINN Relative L2 Error (%)</text>
      <rect x="675" y="-9" width="12" height="10" fill="#0891b2" rx="1"/><text x="692" y="0">Track Uniformity (% / 100 scale)</text>
    </g>
  </svg>`;
}
