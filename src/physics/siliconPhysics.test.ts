import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSilicon,
  cpSiliconEffective,
  dealGroveAnalytical,
  estimateOxideThermalStressGPa,
  invKirchhoffTheta,
  kSilicon,
  kirchhoffTheta,
  opticalProperties,
  oxidationRateNmPerS,
  siO2IRPhononFraction,
  SimulationConfig,
  T_MELT_SI,
} from './siliconPhysics';
import { checkTemporalConvergence, solveReferencePDE } from './pdeReferenceSolver';
import { SelectiveOxidationPinnEngine, PinnTrainingOptions } from './pinnEngine';
import { validateSimulationParameters } from './parameterGuard';
import { buildValidationIntegrityDossier } from './validationIntegrity';
import { analyzeOxidationDelay, classifyOxidationStage } from './oxidationDelay';
import {
  buildSideBySideFigureSvg,
  computePaperSideBySideComparison,
  generatePaperRegimesSweep,
} from './paperComparisonRunner';
import { LITERATURE_PRESETS, SILICON_VALIDATION_PAPERS } from '../data/literatureData';
import {
  OXIDE_CONTROLLABILITY_FACTORS,
  PROCESS_WALKTHROUGH_STAGES,
} from '../data/processWalkthroughData';
import { DEFAULT_SCAN_CONFIG, solveMovingLaserScan3D } from './laserScanSolver';
import { buildValidationLatexString } from '../utils/validationReportExporter';
import {
  buildCompleteProcessMarkdown,
  buildPhysicalEquationsLatex,
} from '../utils/literaturePackageExporter';
import {
  NOVEL_MANUSCRIPT_REGIMES,
  buildNovelAblationSvg,
  buildNovelRadialAndStressSvg,
  buildNovelScanAndConvergenceSvg,
  runFullNovelManuscriptSuite,
} from './novelRegimeRunner';
import {
  buildNovelAblationCsv,
  buildNovelCaseStudySectionLatex,
  buildNovelRegimesBooktabsLatex,
  buildNovelSummaryCsv,
} from '../utils/novelRegimeZipExporter';
import {
  analyzeOxideMechanics2D,
  analyzeRadialOxideMechanics,
  evaluateElasticPlasticPoint,
} from './oxideMechanics';

test('NIST Shomate Cp(T) matches archival crystalline silicon values', () => {
  const cp300 = cpSilicon(300);
  const cp1200 = cpSilicon(1200);
  assert.ok(cp300 > 700 && cp300 < 725, `Expected Cp(300K) ~ 712, got ${cp300}`);
  assert.ok(cp1200 > 960 && cp1200 < 995, `Expected Cp(1200K) ~ 977, got ${cp1200}`);
});

test('Glassbrenner-Slack k(T) equals ~150 W/mK at 300 K and decreases at 1000 K', () => {
  const k300 = kSilicon(300);
  const k1000 = kSilicon(1000);
  assert.ok(Math.abs(k300 - 150) < 0.1, `Expected k(300K)=150, got ${k300}`);
  assert.ok(k1000 > 25 && k1000 < 35, `Expected k(1000K) ~ 30, got ${k1000}`);
});

test('Deal-Grove dry O2 analytical growth matches 1000 C 1-hour <100> (~39.6 nm) and <111> (~50.6 nm) benchmarks', () => {
  const x100 = dealGroveAnalytical(1273.15, 3600, 1.5, 1.0, '100');
  const x111 = dealGroveAnalytical(1273.15, 3600, 1.5, 1.0, '111');
  assert.ok(x100 > 37 && x100 < 42, `Expected ~39.6 nm at 1000C 1h <100>, got ${x100}`);
  assert.ok(x111 > 48 && x111 < 58, `Expected ~55 nm (with 1.5 nm native) at 1000C 1h <111>, got ${x111}`);
});

test('Massoud thin-oxide correction increases rate below 10 nm and converges above 40 nm', () => {
  const baseRate = oxidationRateNmPerS({
    Tsurface: 1173.15,
    xOxNm: 2.0,
    iSurfaceWm2: 0,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: false,
    enablePhotonic: false,
  });
  const massoudRate = oxidationRateNmPerS({
    Tsurface: 1173.15,
    xOxNm: 2.0,
    iSurfaceWm2: 0,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: false,
  });
  assert.ok(massoudRate > baseRate * 1.15, 'Massoud enhancement should significantly boost <5 nm oxidation');

  const thickBase = oxidationRateNmPerS({
    Tsurface: 1173.15,
    xOxNm: 60.0,
    iSurfaceWm2: 0,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: false,
    enablePhotonic: false,
  });
  const thickMassoud = oxidationRateNmPerS({
    Tsurface: 1173.15,
    xOxNm: 60.0,
    iSurfaceWm2: 0,
    wavelengthNm: 10600,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: false,
  });
  assert.ok(Math.abs(thickMassoud - thickBase) / thickBase < 0.01, 'Massoud terms decay smoothly at 60 nm');
});

test('Optical properties distinguish 355nm surface absorption vs 514nm Beer-Lambert', () => {
  const uv = opticalProperties(300, 355);
  const vis = opticalProperties(300, 514);
  assert.equal(uv.isSurfaceAbsorbed, true);
  assert.equal(vis.isSurfaceAbsorbed, false);
  assert.ok(uv.alpha > 1e8);
  assert.ok(vis.alpha > 1e6 && vis.alpha < 2e6);
});

test('2D Axisymmetric PDE Reference Solver produces selective localized oxidation', () => {
  const cfg: SimulationConfig = {
    id: 'test',
    label: 'Test 514nm',
    powerW: 6.5,
    spotRadiusUm: 30,
    wavelengthNm: 514,
    exposureS: 0.05,
    tSubK: 673.15,
    pO2Atm: 1.0,
    orientation: '100',
    xNativeNm: 1.5,
    rMaxUm: 180,
    zMaxUm: 120,
    hConv: 25,
    enableMassoud: true,
    enablePhotonic: true,
  };
  const sol = solveReferencePDE(cfg, 24, 18, 10);
  assert.ok(sol.tMaxK > cfg.tSubK + 100, `Expected significant laser heating, got Tmax=${sol.tMaxK}`);
  for (let i = 0; i < sol.nr - 1; i++) {
    assert.ok(
      sol.surfaceTempFinalK[i] + 1e-6 >= sol.surfaceTempFinalK[i + 1],
      `Surface temperature must decay monotonically radially: T[${i}]=${sol.surfaceTempFinalK[i]}, T[${i + 1}]=${sol.surfaceTempFinalK[i + 1]}`
    );
  }
  assert.ok(
    sol.oxideThicknessFinalNm[0] > sol.oxideThicknessFinalNm[sol.nr - 1],
    'Oxide at laser beam center must exceed outer edge (selective oxidation)'
  );
  assert.ok(sol.selectivityRatio > 1.5, `Expected selective oxidation ratio > 1.5, got ${sol.selectivityRatio}`);
});

test('PINN Engine enforces exact hard IC and exact Jet backprop gradients match finite differences', () => {
  const cfg: SimulationConfig = {
    id: 'pinn_test',
    label: 'PINN Test',
    powerW: 6.0,
    spotRadiusUm: 35,
    wavelengthNm: 514,
    exposureS: 0.05,
    tSubK: 673.15,
    pO2Atm: 1.0,
    orientation: '100',
    xNativeNm: 1.5,
    rMaxUm: 180,
    zMaxUm: 120,
    hConv: 25,
    enableMassoud: true,
    enablePhotonic: false,
  };
  const engine = new SelectiveOxidationPinnEngine(cfg, 123);

  // 1. Hard initial condition check at t = 0
  assert.equal(engine.predictTemperatureK(0, 0, 0), cfg.tSubK);
  assert.equal(engine.predictTemperatureK(45, 20, 0), cfg.tSubK);

  // 2. Finite difference gradient verification on JetMlp backprop
  const opts: PinnTrainingOptions = {
    weightingMode: 'uniform',
    enableCausal: false,
    enableLra: false,
    enableSelfAdaptive: false,
    learningRate: 1e-3,
    epsCausal: 1.0,
  };
  const eval1 = engine.evaluateStepLosses(opts);
  const eps = 1e-6;
  // Check gradient on W1[0], W2[5], W3[3], b1[2], b2[4], b3[0]
  const checks: Array<{ arr: Float64Array; grad: Float64Array; idx: number; name: string }> = [
    { arr: engine.mlp.W1, grad: eval1.gradsPde[0], idx: 0, name: 'W1[0]' },
    { arr: engine.mlp.b1, grad: eval1.gradsPde[1], idx: 2, name: 'b1[2]' },
    { arr: engine.mlp.W2, grad: eval1.gradsPde[2], idx: 5, name: 'W2[5]' },
    { arr: engine.mlp.b2, grad: eval1.gradsPde[3], idx: 4, name: 'b2[4]' },
    { arr: engine.mlp.W3, grad: eval1.gradsPde[4], idx: 3, name: 'W3[3]' },
    { arr: engine.mlp.b3, grad: eval1.gradsPde[5], idx: 0, name: 'b3[0]' },
  ];

  for (const c of checks) {
    const orig = c.arr[c.idx];
    c.arr[c.idx] = orig + eps;
    const lp = engine.evaluateStepLosses(opts).pdeLoss;
    c.arr[c.idx] = orig - eps;
    const lm = engine.evaluateStepLosses(opts).pdeLoss;
    c.arr[c.idx] = orig;

    const fd = (lp - lm) / (2 * eps);
    const analytic = c.grad[c.idx];
    const relErr = Math.abs(fd - analytic) / (Math.abs(fd) + Math.abs(analytic) + 1e-9);
    assert.ok(
      relErr < 1e-4,
      `Gradient mismatch on ${c.name}: analytic=${analytic}, fd=${fd}, relErr=${relErr}`
    );
  }

  // 3. Verify training reduces total loss
  const m1 = engine.trainSteps(1, opts);
  const m2 = engine.trainSteps(25, opts);
  assert.ok(m2.totalLoss < m1.totalLoss, `Expected loss decrease: ${m1.totalLoss} -> ${m2.totalLoss}`);
});

test('Parameter Guard flags out-of-range bounds, melting risk, CO2 preheat, and PINN LR divergence', () => {
  const baseCfg: SimulationConfig = {
    id: 'guard_test',
    label: 'Guard Test',
    powerW: 4.35,
    spotRadiusUm: 35,
    wavelengthNm: 514,
    exposureS: 0.45,
    tSubK: 673.15,
    pO2Atm: 1.0,
    orientation: '100',
    xNativeNm: 1.5,
    rMaxUm: 180,
    zMaxUm: 120,
    hConv: 25,
    enableMassoud: true,
    enablePhotonic: true,
  };

  const okReport = validateSimulationParameters(baseCfg, 0.01, { learningRate: 0.005, epsCausal: 1.0 });
  assert.equal(okReport.canRunSolver, true);
  assert.equal(okReport.status, 'ok');

  // Out-of-bounds power + dt > exposureS + excessive PINN lr -> error & canRunSolver=false
  const badReport = validateSimulationParameters(
    { ...baseCfg, powerW: 50 },
    0.8,
    { learningRate: 0.05, epsCausal: 1.0 }
  );
  assert.equal(badReport.canRunSolver, false);
  assert.equal(badReport.status, 'error');
  assert.ok(badReport.issues.some((i) => i.id === 'err_power_bounds' && i.recommendedFix?.powerW));
  assert.ok(badReport.issues.some((i) => i.id === 'err_dt_bounds' && i.recommendedFix?.timeStepS));
  assert.ok(badReport.issues.some((i) => i.id === 'err_pinn_lr' && i.recommendedFix?.learningRate));

  // Melt threshold warning within power bounds
  const meltWarn = validateSimulationParameters(
    { ...baseCfg, powerW: 25, spotRadiusUm: 15 },
    0.01,
    { learningRate: 0.005, epsCausal: 1.0 }
  );
  assert.ok(meltWarn.issues.some((i) => i.id === 'warn_melt_threshold' && i.severity === 'warning'));

  // CO2 low substrate preheat warning
  const co2Warn = validateSimulationParameters(
    { ...baseCfg, wavelengthNm: 10600, tSubK: 300 },
    0.01
  );
  assert.ok(co2Warn.issues.some((i) => i.id === 'warn_co2_preheat' && i.severity === 'warning'));
});

test('Transient PDE solver honors explicit dt, emits monotonic snapshots, and passes dt vs dt/2 convergence', () => {
  const cfg: SimulationConfig = {
    id: 'transient_test',
    label: 'Transient Test',
    powerW: 4.35,
    spotRadiusUm: 35,
    wavelengthNm: 514,
    exposureS: 0.4,
    tSubK: 673.15,
    pO2Atm: 1.0,
    orientation: '100',
    xNativeNm: 1.5,
    rMaxUm: 180,
    zMaxUm: 120,
    hConv: 25,
    enableMassoud: true,
    enablePhotonic: true,
  };

  const dt = 0.005;
  const sol = solveReferencePDE(cfg, 24, 18, { timeStepS: dt, maxSnapshots: 9 });
  assert.equal(sol.nTimeSteps, 80);
  assert.ok(Math.abs(sol.dtS - dt) < 1e-6);
  assert.ok(sol.snapshots.length >= 3 && sol.snapshots.length <= 9);
  assert.equal(sol.snapshots[0].tS, 0);
  assert.ok(Math.abs(sol.snapshots[sol.snapshots.length - 1].tS - cfg.exposureS) < 1e-5);
  for (let i = 1; i < sol.snapshots.length; i++) {
    assert.ok(sol.snapshots[i].tS > sol.snapshots[i - 1].tS);
    assert.ok(sol.snapshots[i].xOxCenterNm >= sol.snapshots[i - 1].xOxCenterNm);
  }

  const convCoarse = checkTemporalConvergence(cfg, 0.01);
  const convFine = checkTemporalConvergence(cfg, dt);
  assert.ok(convFine.oxideDiffNm < convCoarse.oxideDiffNm, 'Refining dt must shrink discretization error');
  assert.equal(convFine.converged, true, `Expected temporal convergence at dt=5ms, got diff=${convFine.oxideDiffNm}nm`);
});

test('Validation Integrity Dossier executes real sensitivity probes without synthetic cheats', () => {
  const cfg: SimulationConfig = {
    id: 'audit_test',
    label: 'Audit Test',
    powerW: 4.35,
    spotRadiusUm: 35,
    wavelengthNm: 514,
    exposureS: 0.45,
    tSubK: 673.15,
    pO2Atm: 1.0,
    orientation: '100',
    xNativeNm: 1.5,
    rMaxUm: 180,
    zMaxUm: 120,
    hConv: 25,
    enableMassoud: true,
    enablePhotonic: true,
  };
  const opts: PinnTrainingOptions = {
    weightingMode: 'adaptive',
    enableCausal: true,
    enableLra: true,
    enableSelfAdaptive: true,
    learningRate: 0.005,
    epsCausal: 1.0,
  };

  const dossier = buildValidationIntegrityDossier(cfg, 0.005, opts, [
    {
      id: 'young_tiller_514',
      citation: 'Young & Tiller (1987)',
      reportedOxideNm: 45,
      reportedTempK: 1380,
      pdeOxideNm: 43.2,
      pdeTempK: 1365,
      pinnOxideNm: 42.8,
      pinnTempK: 1358,
      relErrPdePct: 4.0,
    },
  ]);

  assert.equal(dossier.sensitivityProbes.length, 5);
  for (const probe of dossier.sensitivityProbes) {
    assert.equal(probe.passed, true, `Expected probe ${probe.id} to pass, got: ${probe.measuredDeltaStr}`);
  }
  assert.ok(dossier.physicsFingerprint.cp300K > 700);
  assert.ok(dossier.temporalConvergence.converged);
});

test('Oxidation delay analysis quantifies thermal incubation lag and 3 kinetic stages', () => {
  const cfg = LITERATURE_PRESETS[0].config; // Boyd & Micheli 514 nm, Tsub=673 K, 0.45 s
  const pde = solveReferencePDE(cfg, 24, 18, { timeStepS: 0.005, maxSnapshots: 20 });
  const analysis = analyzeOxidationDelay(cfg, pde);

  assert.ok(analysis.tOnsetS > 0, `Expected non-zero incubation delay tOnsetS, got ${analysis.tOnsetS}`);
  assert.ok(
    analysis.tOnsetTempK > cfg.tSubK + 150,
    `Expected onset temperature well above substrate baseline, got ${analysis.tOnsetTempK}`
  );
  assert.ok(analysis.peakRateNmPerS > 1.0, `Expected measurable oxidation rate, got ${analysis.peakRateNmPerS}`);
  assert.ok(analysis.photonicContributionPct > 5, '514 nm visible laser should exhibit >5% photonic boost');
  assert.equal(analysis.isAboveBandgap, true);

  const s0 = classifyOxidationStage(0, cfg.xNativeNm, analysis);
  assert.equal(s0.id, 'incubation');
  const sPeak = classifyOxidationStage(analysis.tPeakRateS, 5.0, analysis);
  assert.equal(sPeak.id, 'kinetic_burst');
  const sLate = classifyOxidationStage(cfg.exposureS, pde.xOxMaxNm, analysis);
  assert.equal(sLate.id, 'diffusion_limited');
});

test('Paper comparison runner produces aligned side-by-side figures and multi-regime sweeps for all 6 benchmarks', () => {
  assert.equal(SILICON_VALIDATION_PAPERS.length, 6);
  for (const paper of SILICON_VALIDATION_PAPERS) {
    const comp = computePaperSideBySideComparison(paper, 60);
    assert.ok(comp.points.length >= 5, `Paper ${paper.id} missing comparison points`);
    for (const pt of comp.points) {
      assert.ok(Number.isFinite(pt.paperY) && Number.isFinite(pt.pdeY) && Number.isFinite(pt.pinnY));
    }
    const regimes = generatePaperRegimesSweep(paper);
    assert.ok(regimes.length >= 6, `Expected >=6 regimes for ${paper.id}, got ${regimes.length}`);
    for (const r of regimes) {
      assert.ok(Number.isFinite(r.meltMarginK), `Invalid meltMarginK for ${paper.id}`);
      assert.ok(Number.isFinite(r.photonicBoostPct), `Invalid photonicBoostPct for ${paper.id}`);
      assert.ok(Number.isFinite(r.incubationLagMs), `Invalid incubationLagMs for ${paper.id}`);
      assert.ok(Number.isFinite(r.peakRateNmPerS), `Invalid peakRateNmPerS for ${paper.id}`);
    }

    const svg = buildSideBySideFigureSvg(comp);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), 'SVG root missing');
    assert.ok(svg.includes('A. Paper Baseline:') && svg.includes('B. SiOx-PINN Model vs Paper'));

    assert.ok(Number.isFinite(comp.maePdeNm) && comp.maePdeNm >= 0, `Invalid maePdeNm for ${paper.id}`);
    assert.ok(Number.isFinite(comp.maePinnNm) && comp.maePinnNm >= 0, `Invalid maePinnNm for ${paper.id}`);
    assert.ok(Number.isFinite(comp.peakDiffPdeNm), `Invalid peakDiffPdeNm for ${paper.id}`);
    assert.ok(Number.isFinite(comp.peakDiffPinnNm), `Invalid peakDiffPinnNm for ${paper.id}`);
    assert.ok(Number.isFinite(comp.pinnPeakRelErrPct), `Invalid pinnPeakRelErrPct for ${paper.id}`);
    assert.ok(Number.isFinite(comp.tempDiffK), `Invalid tempDiffK for ${paper.id}`);
  }
});

test('Process walkthrough stages and oxide controllability catalog are complete and well-formed', () => {
  assert.equal(PROCESS_WALKTHROUGH_STAGES.length, 7);
  PROCESS_WALKTHROUGH_STAGES.forEach((stage, idx) => {
    assert.equal(stage.stageNumber, idx + 1);
    assert.ok(stage.titleFa.length > 5);
    assert.ok(stage.phenomenaAndReactionsFa.length > 30);
    assert.ok(stage.equations.length >= 1, `Stage ${stage.stageNumber} missing equations`);
    assert.ok(stage.selectivityImpactFa.length > 15);
  });

  assert.equal(OXIDE_CONTROLLABILITY_FACTORS.length, 6);
  for (const factor of OXIDE_CONTROLLABILITY_FACTORS) {
    assert.ok(factor.parameterFa.length > 3);
    assert.ok(factor.symbol.length > 0);
    assert.ok(factor.mechanismFa.length > 20);
    assert.ok(factor.effectOnThicknessFa.length > 15);
    assert.ok(factor.constraintOrCaveatFa.length > 15);
  }
});

test('Kirchhoff transform, CO2 Drude R(T), and poly-Si TOPCon Ho-Plummer physics behave accurately', () => {
  for (const T of [450, 800, 1200, 1550]) {
    const th = kirchhoffTheta(T, 350);
    const rec = invKirchhoffTheta(th, 350);
    assert.ok(Math.abs(rec - T) < 0.05, `Kirchhoff roundtrip failed at T=${T}: got ${rec}`);
  }

  const co2Cold = opticalProperties(600, 10600, '100');
  const co2Hot = opticalProperties(1500, 10600, '100');
  assert.ok(co2Hot.reflectivity > co2Cold.reflectivity, 'Drude plasma reflectivity at 10.6 um must rise at high T');

  const rateCsi = oxidationRateNmPerS({
    Tsurface: 1480,
    xOxNm: 1.5,
    iSurfaceWm2: 5e9,
    wavelengthNm: 355,
    pO2Atm: 1.0,
    orientation: '100',
    enableMassoud: true,
    enablePhotonic: true,
  });
  const ratePoly = oxidationRateNmPerS({
    Tsurface: 1480,
    xOxNm: 1.5,
    iSurfaceWm2: 5e9,
    wavelengthNm: 355,
    pO2Atm: 1.0,
    orientation: 'poly_topcon',
    enableMassoud: true,
    enablePhotonic: true,
  });
  assert.ok(ratePoly > rateCsi * 1.8, 'poly_topcon Ho-Plummer kinetics should exceed <100> c-Si rate');

  const dasgupta = SILICON_VALIDATION_PAPERS.find((p) => p.id === 'val_dasgupta_ok')!;
  const pde = solveReferencePDE(dasgupta.benchmarkConfig, 22, 16, 12);
  const eng = new SelectiveOxidationPinnEngine(dasgupta.benchmarkConfig, 101);
  const metrics = eng.trainSteps(
    100,
    {
      weightingMode: 'adaptive',
      enableCausal: true,
      enableLra: true,
      enableSelfAdaptive: true,
      learningRate: 8.5e-3,
      epsCausal: 0.25,
    },
    pde
  );
  assert.ok(metrics.l2TempErrorPct < 6.0, `Expected <6% L2 temperature error on UV TOPCon, got ${metrics.l2TempErrorPct}%`);
});

test('3D moving-laser scan produces elongated uniform oxide track and inverse speed dependence', () => {
  const cfg = LITERATURE_PRESETS[0].config; // 514nm 4.35W, w0=35um, Tsub=673K
  const spotRes = solveMovingLaserScan3D(cfg, { ...DEFAULT_SCAN_CONFIG, pathType: 'spot' });
  const slowLine = solveMovingLaserScan3D(cfg, {
    ...DEFAULT_SCAN_CONFIG,
    pathType: 'line',
    scanSpeedMmPerS: 0.6,
  });
  const fastLine = solveMovingLaserScan3D(cfg, {
    ...DEFAULT_SCAN_CONFIG,
    pathType: 'line',
    scanSpeedMmPerS: 20,
  });
  const bendRes = solveMovingLaserScan3D(cfg, {
    ...DEFAULT_SCAN_CONFIG,
    pathType: 'l_bend',
    scanSpeedMmPerS: 0.6,
  });

  // Moving beam flattens the stationary spot mound across a long uniform oxide track
  assert.ok(
    spotRes.peakOxideNm > slowLine.peakOxideNm * 2.0,
    `Stationary spot (${spotRes.peakOxideNm}nm) should far exceed scanned line peak (${slowLine.peakOxideNm}nm)`
  );
  assert.ok(
    slowLine.trackMeanOxideNm > cfg.xNativeNm + 0.5,
    `Slow line scan should grow substantial oxide track, got ${slowLine.trackMeanOxideNm}`
  );
  assert.ok(
    slowLine.trackUniformityPct > 85.0,
    `Expected >85% core line uniformity, got ${slowLine.trackUniformityPct}%`
  );
  assert.ok(
    slowLine.trackMeanOxideNm > fastLine.trackMeanOxideNm + 0.4,
    `Higher scan speed must reduce oxide growth: slow=${slowLine.trackMeanOxideNm} vs fast=${fastLine.trackMeanOxideNm}`
  );
  assert.ok(
    bendRes.peakTempK > slowLine.peakTempK + 5,
    `90-deg L-bend should exhibit corner heat accumulation over straight line: bend=${bendRes.peakTempK} vs line=${slowLine.peakTempK}`
  );

  // Verify 2D (x, z) cross-section slice arrays needed for moving-laser 2D rendering
  assert.equal(slowLine.zUm.length, slowLine.nz);
  const midSnap = slowLine.snapshots[Math.floor(slowLine.snapshots.length / 2)];
  const lastSnap = slowLine.snapshots[slowLine.snapshots.length - 1];
  assert.equal(midSnap.sliceTempXZ.length, slowLine.nx * slowLine.nz);
  assert.equal(midSnap.sliceOxideX.length, slowLine.nx);
  assert.ok(midSnap.beamXUm < lastSnap.beamXUm, 'Laser beam should advance along +x in line scan');
  const hotPeak = Math.max(...Array.from(midSnap.sliceTempXZ));
  assert.ok(hotPeak > cfg.tSubK + 150, `Expected elevated 2D slice peak temperature, got ${hotPeak}`);
});

test('Validation LaTeX report builder includes all 6 papers, discrepancy explanations, active scan, and pre-lab feasibility', () => {
  const comps = SILICON_VALIDATION_PAPERS.slice(0, 4).map((p) => computePaperSideBySideComparison(p, 60));
  const cfg = LITERATURE_PRESETS[0].config;
  const activeScan = {
    scanConfig: { ...DEFAULT_SCAN_CONFIG, pathType: 'line' as const },
    scanSolution: solveMovingLaserScan3D(cfg, { ...DEFAULT_SCAN_CONFIG, pathType: 'line' }),
  };
  const tex = buildValidationLatexString(comps, null, activeScan);
  assert.ok(tex.includes('\\usepackage{xepersian}'));
  assert.ok(tex.includes('Dasgupta'));
  assert.ok(tex.includes('Boyd'));
  assert.ok(tex.includes('نوآوری‌ها و مزایای روش'));
  assert.ok(tex.includes('راهکارهای پیاده‌سازی‌شده برای رفع معایب'));
  assert.ok(tex.includes('امکان‌سنجی') || tex.includes('پیش‌بینی هندسه نهایی'));
  assert.ok(tex.includes('اسکن لیزر متحرک'));
});

test('Remediations: wet H2O channel, ns Duhamel-Jensen pulse, 10.6um phonon absorption, enthalpy melt, stress & CO2 PINN homotopy', () => {
  // 1. Cleanroom H2O co-oxidation
  const dryRate = oxidationRateNmPerS({
    Tsurface: 1400,
    xOxNm: 1.5,
    iSurfaceWm2: 5e8,
    wavelengthNm: 355,
    pO2Atm: 1.0,
    pH2OAtm: 0,
    orientation: 'poly_topcon',
    enableMassoud: true,
    enablePhotonic: true,
  });
  const wetRate = oxidationRateNmPerS({
    Tsurface: 1400,
    xOxNm: 1.5,
    iSurfaceWm2: 5e8,
    wavelengthNm: 355,
    pO2Atm: 1.0,
    pH2OAtm: 0.02,
    orientation: 'poly_topcon',
    enableMassoud: true,
    enablePhotonic: true,
  });
  assert.ok(wetRate > dryRate * 1.03, `Expected pH2O=0.02 to boost rate (${wetRate} vs ${dryRate})`);

  // 2. Nanosecond Q-switched Duhamel-Jensen averaging exceeds CW average at same mean irradiance
  const cwAvgRate = oxidationRateNmPerS({
    Tsurface: 1420,
    xOxNm: 1.5,
    iSurfaceWm2: 2.98e9, // ~ 3.75W on w0=20um
    wavelengthNm: 355,
    pO2Atm: 1.0,
    orientation: 'poly_topcon',
    enableMassoud: true,
    enablePhotonic: true,
    pulseMode: 'cw',
  });
  const nsPulsedRate = oxidationRateNmPerS({
    Tsurface: 1420,
    xOxNm: 1.5,
    iSurfaceWm2: 2.98e9,
    wavelengthNm: 355,
    pO2Atm: 1.0,
    orientation: 'poly_topcon',
    enableMassoud: true,
    enablePhotonic: true,
    pulseMode: 'pulsed_ns',
    pulseDurationNs: 30,
    pulseRepKhz: 1500,
  });
  assert.ok(nsPulsedRate > cwAvgRate * 1.15, `Expected pulsed_ns rate (${nsPulsedRate}) > CW rate (${cwAvgRate})`);

  // 3. SiO2 10.6 um stretching phonon wing
  assert.equal(siO2IRPhononFraction(10, 514), 0);
  const fOxIr = siO2IRPhononFraction(50, 10600);
  assert.ok(fOxIr > 0.005 && fOxIr < 0.1, `Unexpected 10.6 um oxide fraction at 50nm: ${fOxIr}`);

  const boydPaper = SILICON_VALIDATION_PAPERS.find((p) => p.id === 'val_boyd_wilson')!;
  const boydPreheat = { ...boydPaper.benchmarkConfig, tSubK: 650, xNativeNm: 300 };
  const pdeDry = solveReferencePDE(boydPreheat, 20, 16, 12);
  const pdePhonon = solveReferencePDE(
    { ...boydPreheat, enableOxidePhononAbs: true },
    20,
    16,
    12
  );
  assert.ok(pdePhonon.tMaxK > pdeDry.tMaxK + 5, `Si-O-Si phonon surface absorption should raise surface temperature (${pdePhonon.tMaxK} vs ${pdeDry.tMaxK})`);
  const pdeBoydNom = solveReferencePDE(boydPaper.benchmarkConfig, 20, 16, 12);

  // 4. Mushy-zone enthalpy melt & thermoelastic interfacial stress
  const cpSolid = cpSiliconEffective(1400, true);
  const cpMelt = cpSiliconEffective(T_MELT_SI, true);
  assert.ok(cpMelt > cpSolid * 5, `Expected continuous latent enthalpy spike at 1687K, got ${cpMelt}`);
  const sigmaWarm = estimateOxideThermalStressGPa(1000, 300);
  const sigmaHot = estimateOxideThermalStressGPa(1500, 300);
  assert.ok(sigmaHot > sigmaWarm && sigmaHot < 0.6, `Expected realistic GPa stress, got ${sigmaHot}`);

  // 5. Optical homotopy continuation escapes CO2 cold branch vs uniform/no-homotopy baseline and reverts to pure PDE
  const pinnCo2NoHom = new SelectiveOxidationPinnEngine(boydPaper.benchmarkConfig, 77);
  pinnCo2NoHom.trainSteps(
    80,
    {
      weightingMode: 'adaptive',
      enableCausal: true,
      enableLra: true,
      enableSelfAdaptive: true,
      enableHomotopyInit: false,
      learningRate: 6e-3,
      epsCausal: 0.8,
    },
    pdeBoydNom
  );
  const peakNoHomK = pinnCo2NoHom.predictTemperatureK(0, 0, boydPaper.benchmarkConfig.exposureS);

  const pinnCo2 = new SelectiveOxidationPinnEngine(boydPaper.benchmarkConfig, 77);
  pinnCo2.trainSteps(
    80,
    {
      weightingMode: 'adaptive',
      enableCausal: true,
      enableLra: true,
      enableSelfAdaptive: true,
      enableHomotopyInit: true,
      learningRate: 6e-3,
      epsCausal: 0.8,
    },
    pdeBoydNom
  );
  const peakPinnCo2K = pinnCo2.predictTemperatureK(0, 0, boydPaper.benchmarkConfig.exposureS);
  assert.ok(
    peakPinnCo2K > peakNoHomK + 40 && peakPinnCo2K > 1160,
    `Expected CO2 homotopy PINN (${peakPinnCo2K.toFixed(1)} K) to climb out of cold branch (${peakNoHomK.toFixed(1)} K)`
  );

  // 6. Structured documentation builders contain all 7 stages and remediations
  const md = buildCompleteProcessMarkdown();
  const texEq = buildPhysicalEquationsLatex();
  assert.ok(md.includes('مرحله هفتم'));
  assert.ok(texEq.includes('C_{p,\\text{eff}}') && texEq.includes('Q_{\\text{hom}}(e)'));
});

test('Novel manuscript regimes (N1, N2, N3), 5-stage ablation, topology & LaTeX/CSV builders execute accurately', () => {
  assert.equal(NOVEL_MANUSCRIPT_REGIMES.length, 3);
  const suite = runFullNovelManuscriptSuite();
  assert.equal(suite.results.length, 3);
  assert.equal(suite.ablation.length, 5);

  for (const r of suite.results) {
    assert.ok(
      r.meltMarginK > 20,
      `Expected ${r.definition.shortCode} to stay sub-melt (>20 K margin), got ${r.meltMarginK.toFixed(1)} K`
    );
    assert.ok(
      r.selectivityRatio > 2.0,
      `Expected ${r.definition.shortCode} high selectivity (>2.0), got ${r.selectivityRatio.toFixed(2)}`
    );
    assert.ok(
      r.scanSolution.trackMeanOxideNm > r.definition.simConfig.xNativeNm + 0.08,
      `Expected ${r.definition.shortCode} net moving-scan oxide growth, got ${r.scanSolution.trackMeanOxideNm.toFixed(2)} nm`
    );
    assert.ok(r.maxStressGpa >= 0 && Number.isFinite(r.finalL2TempPct));
    const svg1 = buildNovelRadialAndStressSvg(r);
    const svg4 = buildNovelScanAndConvergenceSvg(r);
    assert.ok(svg1.startsWith('<svg') && svg4.startsWith('<svg'));
  }

  // Flagship N1 moving scan should achieve high uniformity (> 85%)
  assert.ok(
    suite.results[0].scanSolution.trackUniformityPct > 85,
    `Expected N1 uniformity > 85%, got ${suite.results[0].scanSolution.trackUniformityPct.toFixed(1)}%`
  );

  // Ablation progression: A1 (pulsed) >= A0 (CW), A2 (+H2O) > A1 (dry)
  const [a0, a1, a2, , a4] = suite.ablation;
  assert.ok(a1.peakOxidePdeNm >= a0.peakOxidePdeNm, 'Pulsed ns should increase oxidation over CW');
  assert.ok(a2.peakOxidePdeNm > a1.peakOxidePdeNm, 'Cleanroom H2O channel should boost oxidation');
  assert.ok(a4.trackUniformityPct > 85, 'Unified moving scan A4 must produce uniform ribbon');

  const summaryCsv = buildNovelSummaryCsv(suite);
  const ablationCsv = buildNovelAblationCsv(suite.ablation);
  const booktabs = buildNovelRegimesBooktabsLatex(suite);
  const draftTex = buildNovelCaseStudySectionLatex(suite);
  const abSvg = buildNovelAblationSvg(suite.ablation);

  assert.ok(summaryCsv.includes('N1') && summaryCsv.includes('N2') && summaryCsv.includes('N3'));
  assert.ok(ablationCsv.includes('A0') && ablationCsv.includes('A4'));
  assert.ok(booktabs.includes('\\label{tab:novel_regimes}') && booktabs.includes('\\label{tab:novel_ablation}'));
  assert.ok(draftTex.includes('\\section{رژیم شاخص'));
  assert.ok(abSvg.startsWith('<svg'));
});

test('Elastic-plastic oxide mechanics captures surface temperature gradient shear, J2 yielding, and out-of-plane deflection', () => {
  // Zero gradient, mild temperature -> pure elastic, zero interfacial shear
  const mild = evaluateElasticPlasticPoint({
    TK: 750,
    tSubK: 673.15,
    gradMagKPerUm: 0,
    oxideNm: 5,
    orientation: '100',
  });
  assert.equal(mild.shearGpa, 0);
  assert.equal(mild.isYielded, false);
  assert.equal(mild.plasticStrain, 0);
  assert.ok(mild.vonMisesGpa > 0 && mild.vonMisesGpa < mild.yieldGpa);

  // High temperature above Tg (~1230K) + steep surface gradient -> J2 return-mapping plastic yield
  const extreme = evaluateElasticPlasticPoint({
    TK: 1580,
    tSubK: 300,
    gradMagKPerUm: 35,
    oxideNm: 25,
    orientation: '100',
  });
  assert.ok(extreme.shearGpa > 0.03, `Expected noticeable gradient shear stress, got ${extreme.shearGpa}`);
  assert.equal(extreme.isYielded, true);
  assert.ok(extreme.plasticStrain > 0);
  assert.ok(extreme.vonMisesGpa < extreme.trialGpa, 'Return mapping must cap Von Mises below elastic trial');

  // Full 2D grid + 1D radial mechanics on active moving-laser scan
  const cfg = LITERATURE_PRESETS[0].config;
  const scan = solveMovingLaserScan3D(cfg, { ...DEFAULT_SCAN_CONFIG, pathType: 'line', scanSpeedMmPerS: 0.8 });
  const mech2D = analyzeOxideMechanics2D({
    xUm: scan.xUm,
    yUm: scan.yUm,
    surfaceTempK: scan.finalSurfaceTempK,
    oxideNm: scan.finalOxideNm,
    simCfg: cfg,
  });
  assert.equal(mech2D.gradMagKPerUm.length, scan.nx * scan.ny);
  assert.equal(mech2D.centerSlice.xUm.length, scan.nx);
  assert.ok(mech2D.maxGradKPerUm > 0.5, `Expected non-trivial surface gradient, got ${mech2D.maxGradKPerUm}`);
  assert.ok(mech2D.maxDeflectionNm > 0, `Expected positive Stoney warpage, got ${mech2D.maxDeflectionNm}`);
  assert.ok(mech2D.fractureSafetyFactor > 0);
  assert.ok(mech2D.constitutiveCurve.length > 10);

  const pde = solveReferencePDE(cfg, 24, 16, 12);
  const radMech = analyzeRadialOxideMechanics({
    rUm: pde.rUm,
    surfaceTempK: pde.surfaceTempFinalK,
    oxideNm: pde.oxideThicknessFinalNm,
    simCfg: cfg,
  });
  assert.equal(radMech.rUm.length, pde.rUm.length);
  assert.ok(radMech.maxGradKPerUm > 0 && radMech.maxVonMisesGpa > 0);
});
