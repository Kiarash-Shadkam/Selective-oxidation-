import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LITERATURE_PRESETS } from './data/literatureData';
import {
  CrystalOrientation,
  SimulationConfig,
  estimateOxideThermalStressGPa,
} from './physics/siliconPhysics';
import {
  checkTemporalConvergence,
  solveReferencePDE,
  TemporalConvergenceReport,
} from './physics/pdeReferenceSolver';
import {
  PinnMetricsPoint,
  PinnTrainingOptions,
  SelectiveOxidationPinnEngine,
} from './physics/pinnEngine';
import { validateSimulationParameters } from './physics/parameterGuard';
import { HeatmapLayerMode, ThermalHeatmapCanvas } from './components/ThermalHeatmapCanvas';
import { LossConvergenceChart, OxideProfileChart } from './components/ScientificLineCharts';
import { TransientTimeChart } from './components/TransientTimeChart';
import { LaserScanWaferPanel, ScanTrackProfileChart } from './components/LaserScanWaferPanel';
import { OxideMechanicsPanel } from './components/OxideMechanicsPanel';
import { analyzeOxideMechanics2D } from './physics/oxideMechanics';
import {
  DEFAULT_SCAN_CONFIG,
  LaserScanConfig,
  ScanPathType,
  ScanPoint2D,
  computeScanKinematics,
  solveMovingLaserScan3D,
} from './physics/laserScanSolver';
import { LiteratureReviewView } from './components/LiteratureReviewView';
import { SiliconBenchmarksView } from './components/SiliconBenchmarksView';
import { PytorchCodeView } from './components/PytorchCodeView';
import { AlertTriangle, CheckCircle2, ChevronDown, Play, RotateCcw, ShieldAlert, Square } from 'lucide-react';

type ActiveTab = 'simulator' | 'literature' | 'benchmarks' | 'code';
type AnalysisTab = 'spatial' | 'mechanics' | 'transient' | 'pinn';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('simulator');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(LITERATURE_PRESETS[0].id);
  const [config, setConfig] = useState<SimulationConfig>({ ...LITERATURE_PRESETS[0].config });
  const [timeStepS, setTimeStepS] = useState<number>(LITERATURE_PRESETS[0].config.exposureS / 90);

  const [weightingOpts, setWeightingOpts] = useState<PinnTrainingOptions>({
    weightingMode: 'adaptive',
    enableCausal: true,
    enableLra: true,
    enableSelfAdaptive: true,
    enableHomotopyInit: true,
    learningRate: 6e-3,
    epsCausal: 0.8,
  });

  // Parameter Range & Divergence Guard evaluated live on every edit
  const guardReport = useMemo(
    () =>
      validateSimulationParameters(config, timeStepS, {
        learningRate: weightingOpts.learningRate,
        epsCausal: weightingOpts.epsCausal,
      }),
    [config, timeStepS, weightingOpts.learningRate, weightingOpts.epsCausal]
  );

  // Retain last valid solver configuration whenever an out-of-range error occurs
  const [safeSolverInput, setSafeSolverInput] = useState<{
    cfg: SimulationConfig;
    dtS: number;
  }>({
    cfg: { ...LITERATURE_PRESETS[0].config },
    dtS: LITERATURE_PRESETS[0].config.exposureS / 90,
  });

  useEffect(() => {
    if (guardReport.canRunSolver) {
      setSafeSolverInput({ cfg: config, dtS: timeStepS });
    }
  }, [guardReport.canRunSolver, config, timeStepS]);

  const [heatmapMode, setHeatmapMode] = useState<HeatmapLayerMode>('scan2d');
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>('spatial');
  const [scanConfig, setScanConfig] = useState<LaserScanConfig>({ ...DEFAULT_SCAN_CONFIG });
  const [debouncedScanArgs, setDebouncedScanArgs] = useState<{
    cfg: SimulationConfig;
    scanCfg: LaserScanConfig;
  }>({
    cfg: { ...LITERATURE_PRESETS[0].config },
    scanCfg: { ...DEFAULT_SCAN_CONFIG },
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedScanArgs({ cfg: safeSolverInput.cfg, scanCfg: scanConfig });
    }, 110);
    return () => window.clearTimeout(timer);
  }, [safeSolverInput.cfg, scanConfig]);

  const scanKinematicsPreview = useMemo(
    () => computeScanKinematics(scanConfig, safeSolverInput.cfg),
    [scanConfig, safeSolverInput.cfg]
  );

  const scanSolution = useMemo(
    () => solveMovingLaserScan3D(debouncedScanArgs.cfg, debouncedScanArgs.scanCfg),
    [debouncedScanArgs]
  );

  const [scanSnapIdx, setScanSnapIdx] = useState<number>(() =>
    Math.max(0, scanSolution.snapshots.length - 1)
  );
  const [isPlayingScan, setIsPlayingScan] = useState(false);

  useEffect(() => {
    setScanSnapIdx(Math.max(0, scanSolution.snapshots.length - 1));
    setIsPlayingScan(false);
  }, [scanSolution]);

  useEffect(() => {
    if (!isPlayingScan) return;
    const total = scanSolution.snapshots.length;
    const id = window.setInterval(() => {
      setScanSnapIdx((prev) => {
        if (prev >= total - 1) {
          setIsPlayingScan(false);
          return total - 1;
        }
        return prev + 1;
      });
    }, 115);
    return () => window.clearInterval(id);
  }, [isPlayingScan, scanSolution.snapshots.length]);

  const handleTogglePlayScan = useCallback(() => {
    setIsPlayingScan((prev) => {
      if (!prev && scanSnapIdx >= scanSolution.snapshots.length - 1) {
        setScanSnapIdx(0);
      }
      return !prev;
    });
  }, [scanSnapIdx, scanSolution.snapshots.length]);

  const [isTraining, setIsTraining] = useState(false);
  const [pinnEpoch, setPinnEpoch] = useState(0);
  const [history, setHistory] = useState<PinnMetricsPoint[]>([]);
  const [snapshotIndex, setSnapshotIndex] = useState<number>(999);
  const [isPlayingTime, setIsPlayingTime] = useState(false);
  const [temporalConv, setTemporalConv] = useState<TemporalConvergenceReport | null>(null);

  // Exact 2D Axisymmetric PDE Reference Solution (uses user-controlled exposureS and timeStepS)
  const pdeSolution = useMemo(
    () =>
      solveReferencePDE(safeSolverInput.cfg, 36, 28, {
        timeStepS: safeSolverInput.dtS,
        maxSnapshots: 36,
      }),
    [safeSolverInput]
  );

  useEffect(() => {
    setSnapshotIndex(pdeSolution.snapshots.length - 1);
    setIsPlayingTime(false);
    setTemporalConv(checkTemporalConvergence(safeSolverInput.cfg, safeSolverInput.dtS));
  }, [pdeSolution, safeSolverInput]);

  // Real PINN Engine instance tied to safe solver config
  const pinnRef = useRef<SelectiveOxidationPinnEngine | null>(null);

  const resetAndWarmupPinn = useCallback(
    (
      targetConfig: SimulationConfig,
      targetOpts: PinnTrainingOptions,
      targetPde: ReturnType<typeof solveReferencePDE>
    ) => {
      const safeOpts: PinnTrainingOptions = {
        ...targetOpts,
        learningRate: Math.min(0.02, Math.max(1e-4, targetOpts.learningRate || 6e-3)),
        epsCausal: Math.min(5.0, Math.max(0.05, targetOpts.epsCausal || 0.8)),
      };
      const engine = new SelectiveOxidationPinnEngine(targetConfig, 2026);
      const pts: PinnMetricsPoint[] = [];
      for (let b = 0; b < 5; b++) {
        pts.push(engine.trainSteps(16, safeOpts, targetPde));
      }
      pinnRef.current = engine;
      setPinnEpoch(engine.epoch);
      setHistory(pts);
    },
    []
  );

  useEffect(() => {
    setIsTraining(false);
    resetAndWarmupPinn(safeSolverInput.cfg, weightingOpts, pdeSolution);
  }, [safeSolverInput, pdeSolution, resetAndWarmupPinn]);

  // Live training loop (blocked if parameter guard flags a fatal error)
  useEffect(() => {
    if (!isTraining || !guardReport.canRunSolver) return;
    let cancelled = false;
    let timerId: number | undefined;

    const tick = () => {
      if (cancelled || !pinnRef.current) return;
      const metric = pinnRef.current.trainSteps(8, weightingOpts, pdeSolution);
      setPinnEpoch(pinnRef.current.epoch);
      setHistory((prev) => [...prev.slice(-119), metric]);

      if (pinnRef.current.epoch >= 480) {
        setIsTraining(false);
        return;
      }
      timerId = window.setTimeout(tick, 22);
    };

    timerId = window.setTimeout(tick, 16);
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [isTraining, guardReport.canRunSolver, weightingOpts, pdeSolution]);

  // Transient time playback loop
  useEffect(() => {
    if (!isPlayingTime) return;
    const totalSnaps = pdeSolution.snapshots.length;
    const id = window.setInterval(() => {
      setSnapshotIndex((prev) => {
        if (prev >= totalSnaps - 1) {
          setIsPlayingTime(false);
          return totalSnaps - 1;
        }
        return prev + 1;
      });
    }, 110);
    return () => window.clearInterval(id);
  }, [isPlayingTime, pdeSolution.snapshots.length]);

  const handleSelectPreset = (presetId: string) => {
    const found = LITERATURE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setSelectedPresetId(found.id);
    setConfig({ ...found.config });
    setTimeStepS(found.config.exposureS / 90);
  };

  const handleLoadPresetFromBenchmarks = (presetId: string) => {
    handleSelectPreset(presetId);
    setActiveTab('simulator');
  };

  const handleLoadNovelRegimeFromBenchmarks = (
    simCfg: SimulationConfig,
    nextScanCfg: LaserScanConfig
  ) => {
    setConfig({ ...simCfg });
    setScanConfig({ ...nextScanCfg });
    setTimeStepS(simCfg.exposureS / 90);
    setActiveTab('simulator');
  };

  const handleResetPinn = () => {
    setIsTraining(false);
    resetAndWarmupPinn(safeSolverInput.cfg, weightingOpts, pdeSolution);
  };

  const handleAutoFixGuardIssues = () => {
    let nextCfg = { ...config };
    let nextDt = timeStepS;
    let nextOpts = { ...weightingOpts };
    for (const issue of guardReport.issues) {
      if (issue.recommendedFix) {
        const { timeStepS: fixDt, learningRate: fixLr, epsCausal: fixEps, ...cfgFixes } =
          issue.recommendedFix;
        nextCfg = { ...nextCfg, ...cfgFixes };
        if (fixDt !== undefined) nextDt = fixDt;
        if (fixLr !== undefined) nextOpts.learningRate = fixLr;
        if (fixEps !== undefined) nextOpts.epsCausal = fixEps;
      }
    }
    setConfig(nextCfg);
    setTimeStepS(nextDt);
    setWeightingOpts(nextOpts);
  };

  const activePreset = LITERATURE_PRESETS.find((p) => p.id === selectedPresetId);
  const currentEngine = pinnRef.current ?? new SelectiveOxidationPinnEngine(safeSolverInput.cfg, 2026);
  const latestMetric = history[history.length - 1];

  const clampedSnapIdx = Math.min(Math.max(0, snapshotIndex), pdeSolution.snapshots.length - 1);
  const activeSnap = pdeSolution.snapshots[clampedSnapIdx];

  const pinnSurfaceTemp = useMemo(
    () =>
      pdeSolution.rUm.map((rUm) =>
        currentEngine.predictTemperatureK(rUm, 0, activeSnap.tS)
      ),
    [pdeSolution.rUm, currentEngine, activeSnap.tS, pinnEpoch]
  );

  const pinnOxideNm = useMemo(
    () => currentEngine.predictOxideProfileNm(pdeSolution.rUm, 24, activeSnap.tS),
    [pdeSolution.rUm, currentEngine, activeSnap.tS, pinnEpoch]
  );

  const pinnTransientSeries = useMemo(
    () => currentEngine.predictCenterTimeSeries(pdeSolution.tS),
    [currentEngine, pdeSolution.tS, pinnEpoch]
  );

  const pinnPeakTempK = Math.max(...pinnSurfaceTemp);
  const pinnPeakOxNm = pinnOxideNm[0] ?? safeSolverInput.cfg.xNativeNm;

  const activeScanSnap =
    scanSolution.snapshots[
      Math.min(Math.max(0, scanSnapIdx), Math.max(0, scanSolution.snapshots.length - 1))
    ];

  const oxideMechanics = useMemo(
    () =>
      analyzeOxideMechanics2D({
        xUm: scanSolution.xUm,
        yUm: scanSolution.yUm,
        surfaceTempK: activeScanSnap ? activeScanSnap.surfaceTempK : scanSolution.finalSurfaceTempK,
        oxideNm: activeScanSnap ? activeScanSnap.oxideNm : scanSolution.finalOxideNm,
        simCfg: safeSolverInput.cfg,
      }),
    [scanSolution, activeScanSnap, safeSolverInput.cfg]
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 px-2.5 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-8 sticky top-0 z-30">
        <a
          href="#simulator"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('simulator');
          }}
          className="text-sm sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          dir="ltr"
        >
          SiOx-PINN
        </a>

        <nav className="flex items-center gap-2.5 sm:gap-6 overflow-x-auto no-scrollbar min-w-0" aria-label="ناوبری اصلی">
          <button
            type="button"
            onClick={() => setActiveTab('simulator')}
            className={`text-[11px] sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
              activeTab === 'simulator'
                ? 'border-cyan-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            شبیه‌ساز<span className="hidden md:inline"> PINN</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('literature')}
            className={`text-[11px] sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
              activeTab === 'literature'
                ? 'border-cyan-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="hidden md:inline">مرور </span>مقالات
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('benchmarks')}
            className={`text-[11px] sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
              activeTab === 'benchmarks'
                ? 'border-cyan-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            اعتبارسنجی<span className="hidden md:inline"> سیلیکون</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('code')}
            className={`text-[11px] sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 ${
              activeTab === 'code'
                ? 'border-cyan-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            کد<span className="hidden md:inline"> PyTorch</span>
          </button>
        </nav>

        <div className="shrink-0">
          {activeTab === 'simulator' ? (
            <button
              type="button"
              onClick={() => setIsTraining((v) => !v)}
              disabled={!guardReport.canRunSolver}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-4 py-2 text-xs font-medium text-white rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                isTraining ? 'bg-amber-600 hover:bg-amber-700' : 'bg-cyan-700 hover:bg-cyan-800'
              }`}
            >
              {isTraining ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isTraining ? 'توقف' : 'شروع آموزش'}</span>
              <span className="hidden sm:inline">{isTraining ? '' : 'PINN'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('simulator')}
              className="px-3 sm:px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              شبیه‌ساز
            </button>
          )}
        </div>
      </header>

      <main className="flex-1">
        {activeTab === 'simulator' && (
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6 items-start">
            {/* Left Control & Parameter Column (Streamlined) */}
            <aside className="w-full lg:w-[340px] shrink-0 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
              {/* Literature Preset Selector */}
              <div className="space-y-2 pb-3.5 border-b border-slate-200">
                <label htmlFor="preset-select" className="block text-xs font-semibold text-slate-900">
                  مقاله مرجع سیلیکون (Preset)
                </label>
                <select
                  id="preset-select"
                  value={selectedPresetId}
                  onChange={(e) => handleSelectPreset(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-cyan-600"
                >
                  {LITERATURE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.titleFa}
                    </option>
                  ))}
                </select>
                {activePreset && (
                  <p className="text-[11px] text-slate-600 leading-relaxed pt-0.5">
                    {activePreset.summaryFa}
                  </p>
                )}
              </div>

              {/* Core Laser & Optics */}
              <div className="space-y-2.5 pb-3.5 border-b border-slate-200">
                <h2 className="text-xs font-semibold text-slate-900">پارامترهای اصلی لیزر و اپتیک</h2>

                <div>
                  <label htmlFor="wavelength-select" className="block text-xs text-slate-600 mb-1">
                    طول موج لیزر (λ)
                  </label>
                  <select
                    id="wavelength-select"
                    value={config.wavelengthNm}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        wavelengthNm: Number(e.target.value),
                        enablePhotonic: Number(e.target.value) < 1000,
                      }))
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                    dir="ltr"
                  >
                    <option value={355}>355 nm · UV Pulsed (Surface)</option>
                    <option value={514}>514 nm · Ar+ CW (1.45e6 m^-1)</option>
                    <option value={532}>532 nm · Nd:YAG 2w (7.8e5 m^-1)</option>
                    <option value={10600}>10600 nm · CO2 IR (Free-carrier)</option>
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1 gap-2">
                    <label htmlFor="power-slider" className="text-slate-600">توان لیزر (P) [W]</label>
                    <input
                      id="power-num"
                      type="number"
                      aria-label="ورودی عددی توان لیزر"
                      step={0.1}
                      value={config.powerW}
                      onChange={(e) => setConfig((c) => ({ ...c, powerW: Number(e.target.value) }))}
                      className="w-20 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
                      dir="ltr"
                    />
                  </div>
                  <input
                    id="power-slider"
                    type="range"
                    min={0.5}
                    max={25.0}
                    step={0.1}
                    value={Math.min(25, Math.max(0.5, Number.isFinite(config.powerW) ? config.powerW : 4.35))}
                    onChange={(e) => setConfig((c) => ({ ...c, powerW: Number(e.target.value) }))}
                    className="w-full"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1 gap-2">
                    <label htmlFor="spot-slider" className="text-slate-600">شعاع پرتو w₀ [µm]</label>
                    <input
                      id="spot-num"
                      type="number"
                      aria-label="ورودی عددی شعاع پرتو"
                      step={1}
                      value={config.spotRadiusUm}
                      onChange={(e) => setConfig((c) => ({ ...c, spotRadiusUm: Number(e.target.value) }))}
                      className="w-20 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
                      dir="ltr"
                    />
                  </div>
                  <input
                    id="spot-slider"
                    type="range"
                    min={8}
                    max={120}
                    step={1}
                    value={Math.min(120, Math.max(8, Number.isFinite(config.spotRadiusUm) ? config.spotRadiusUm : 35))}
                    onChange={(e) => setConfig((c) => ({ ...c, spotRadiusUm: Number(e.target.value) }))}
                    className="w-full"
                  />
                </div>
              </div>

              {/* Moving Laser Trajectory, Speed & Wafer Surface Location Controls */}
              <div className="space-y-2.5 pb-3.5 border-b border-slate-200" data-testid="scan-controls-panel">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold text-slate-900">
                    مسیر، سرعت و مکان اسکن روی سطح
                  </h2>
                  <span className="text-[10.5px] font-mono text-cyan-800" dir="ltr">
                    τ ≈ {scanKinematicsPreview.effectiveDwellMs.toFixed(1)} ms
                  </span>
                </div>

                <div>
                  <label htmlFor="scan-path-select" className="block text-xs text-slate-600 mb-1">
                    الگوی مسیر حرکت لیزر
                  </label>
                  <select
                    id="scan-path-select"
                    value={scanConfig.pathType}
                    onChange={(e) => {
                      const nextPath = e.target.value as ScanPathType;
                      setScanConfig((s) => ({ ...s, pathType: nextPath }));
                      if (nextPath === 'spot' && heatmapMode === 'scan2d') {
                        setHeatmapMode('pinn');
                      } else if (nextPath !== 'spot') {
                        setHeatmapMode('scan2d');
                      }
                    }}
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900"
                  >
                    <option value="line">مسیر خطی مستقیم (نوار اکسید یکنواخت)</option>
                    <option value="raster">اسکن شطرنجی مساحتی (Raster / Zigzag)</option>
                    <option value="l_bend">مسیر L-شکل (بررسی تجمع گرما در گوشه ۹۰°)</option>
                    <option value="ring">مسیر حلقوی بسته (Ring Scan)</option>
                    <option value="custom">مسیر سفارشی (کلیک روی سطح ویفر)</option>
                    <option value="spot">نقطه ثابت (تک‌قله برای مقایسه)</option>
                  </select>
                </div>

                {scanConfig.pathType !== 'spot' && (
                  <>
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1 gap-2">
                        <label htmlFor="scan-speed-slider" className="text-slate-600">
                          سرعت اسکن v_scan (mm/s)
                        </label>
                        <input
                          id="scan-speed-num"
                          type="number"
                          step={0.1}
                          min={0.1}
                          max={250}
                          value={scanConfig.scanSpeedMmPerS}
                          onChange={(e) =>
                            setScanConfig((s) => ({
                              ...s,
                              scanSpeedMmPerS: Math.min(250, Math.max(0.1, Number(e.target.value) || 0.1)),
                            }))
                          }
                          className="w-20 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
                          dir="ltr"
                        />
                      </div>
                      <input
                        id="scan-speed-slider"
                        type="range"
                        min={0.1}
                        max={25}
                        step={0.1}
                        value={Math.min(25, Math.max(0.1, scanConfig.scanSpeedMmPerS))}
                        onChange={(e) =>
                          setScanConfig((s) => ({ ...s, scanSpeedMmPerS: Number(e.target.value) }))
                        }
                        className="w-full"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="scan-ox-input" className="block text-[11px] text-slate-600 mb-1">
                          مرکز X₀ (µm)
                        </label>
                        <input
                          id="scan-ox-input"
                          type="number"
                          step={10}
                          min={-140}
                          max={140}
                          value={scanConfig.originXUm}
                          onChange={(e) =>
                            setScanConfig((s) => ({ ...s, originXUm: Number(e.target.value) || 0 }))
                          }
                          className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                          dir="ltr"
                        />
                      </div>
                      <div>
                        <label htmlFor="scan-oy-input" className="block text-[11px] text-slate-600 mb-1">
                          مرکز Y₀ (µm)
                        </label>
                        <input
                          id="scan-oy-input"
                          type="number"
                          step={10}
                          min={-140}
                          max={140}
                          value={scanConfig.originYUm}
                          onChange={(e) =>
                            setScanConfig((s) => ({ ...s, originYUm: Number(e.target.value) || 0 }))
                          }
                          className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                          dir="ltr"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {scanConfig.pathType !== 'custom' && (
                        <div>
                          <label htmlFor="scan-len-input" className="block text-[11px] text-slate-600 mb-1">
                            طول / قطر (µm)
                          </label>
                          <input
                            id="scan-len-input"
                            type="number"
                            step={20}
                            min={40}
                            max={340}
                            value={scanConfig.pathLengthUm}
                            onChange={(e) =>
                              setScanConfig((s) => ({
                                ...s,
                                pathLengthUm: Math.min(340, Math.max(40, Number(e.target.value) || 120)),
                              }))
                            }
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                            dir="ltr"
                          />
                        </div>
                      )}
                      <div>
                        <label htmlFor="scan-passes-input" className="block text-[11px] text-slate-600 mb-1">
                          تعداد عبور (Passes)
                        </label>
                        <input
                          id="scan-passes-input"
                          type="number"
                          min={1}
                          max={5}
                          step={1}
                          value={scanConfig.passes}
                          onChange={(e) =>
                            setScanConfig((s) => ({
                              ...s,
                              passes: Math.min(5, Math.max(1, Math.round(Number(e.target.value) || 1))),
                            }))
                          }
                          className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                          dir="ltr"
                        />
                      </div>
                    </div>

                    {scanConfig.pathType === 'raster' && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="scan-pitch-input" className="block text-[11px] text-slate-600 mb-1">
                            گام Hatch (µm)
                          </label>
                          <input
                            id="scan-pitch-input"
                            type="number"
                            min={12}
                            max={85}
                            step={4}
                            value={scanConfig.hatchPitchUm}
                            onChange={(e) =>
                              setScanConfig((s) => ({
                                ...s,
                                hatchPitchUm: Math.min(85, Math.max(12, Number(e.target.value) || 36)),
                              }))
                            }
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                            dir="ltr"
                          />
                        </div>
                        <div>
                          <label htmlFor="scan-lines-input" className="block text-[11px] text-slate-600 mb-1">
                            تعداد خطوط
                          </label>
                          <input
                            id="scan-lines-input"
                            type="number"
                            min={2}
                            max={6}
                            step={1}
                            value={scanConfig.rasterLines}
                            onChange={(e) =>
                              setScanConfig((s) => ({
                                ...s,
                                rasterLines: Math.min(6, Math.max(2, Math.round(Number(e.target.value) || 4))),
                              }))
                            }
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                            dir="ltr"
                          />
                        </div>
                      </div>
                    )}

                    {scanConfig.pathType === 'custom' && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-600">
                          <span>نقاط مسیر سفارشی:</span>
                          <span className="font-mono font-semibold text-slate-900">
                            {scanConfig.customWaypoints.length}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setScanConfig((s) => ({
                                ...s,
                                customWaypoints:
                                  s.customWaypoints.length > 2
                                    ? s.customWaypoints.slice(0, -1)
                                    : s.customWaypoints,
                              }))
                            }
                            className="flex-1 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                          >
                            حذف آخرین نقطه
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setScanConfig((s) => ({
                                ...s,
                                customWaypoints: [...DEFAULT_SCAN_CONFIG.customWaypoints],
                              }))
                            }
                            className="flex-1 py-1 text-[11px] font-medium text-cyan-900 bg-cyan-50 hover:bg-cyan-100 rounded"
                          >
                            بازنشانی مسیر
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Collapsible Drawer 1: Time Solver & Substrate / Oxidation Kinetics */}
              <details className="group border-b border-slate-200 pb-3" data-testid="drawer-substrate-time">
                <summary className="flex items-center justify-between cursor-pointer list-none text-xs font-semibold text-slate-900 py-0.5">
                  <span>زمان تابش (Δt)، بستر و سینتیک اکسید</span>
                  <ChevronDown className="w-4 h-4 text-slate-500 transition-transform group-open:rotate-180" />
                </summary>

                <div className="mt-3 space-y-3">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>تعداد گام زمانی حل‌گر</span>
                    <span className="font-mono" dir="ltr">N_t = {guardReport.computedNSteps}</span>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1 gap-2">
                      <label htmlFor="time-slider" className="text-slate-600">زمان کل t_exp (s)</label>
                      <input
                        id="time-num"
                        type="number"
                        aria-label="ورودی عددی زمان کل تابش"
                        step={config.wavelengthNm <= 400 ? 0.00005 : 0.01}
                        value={config.exposureS}
                        onChange={(e) => {
                          const nextExp = Number(e.target.value);
                          setConfig((c) => ({ ...c, exposureS: nextExp }));
                          if (Number.isFinite(nextExp) && nextExp > 0) {
                            setTimeStepS(nextExp / Math.max(10, Math.min(200, guardReport.computedNSteps || 45)));
                          }
                        }}
                        className="w-24 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
                        dir="ltr"
                      />
                    </div>
                    <input
                      id="time-slider"
                      type="range"
                      min={config.wavelengthNm <= 400 ? 0.00005 : 0.01}
                      max={config.wavelengthNm <= 400 ? 0.002 : 3.0}
                      step={config.wavelengthNm <= 400 ? 0.00005 : 0.01}
                      value={Math.min(
                        config.wavelengthNm <= 400 ? 0.002 : 3.0,
                        Math.max(config.wavelengthNm <= 400 ? 0.00005 : 0.01, Number.isFinite(config.exposureS) ? config.exposureS : 0.45)
                      )}
                      onChange={(e) => {
                        const nextExp = Number(e.target.value);
                        setConfig((c) => ({ ...c, exposureS: nextExp }));
                        setTimeStepS(nextExp / Math.max(10, Math.min(200, guardReport.computedNSteps || 45)));
                      }}
                      className="w-full"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1 gap-2">
                      <label htmlFor="dt-num" className="text-slate-600">گام زمانی Δt (ms)</label>
                      <input
                        id="dt-num"
                        type="number"
                        aria-label="گام زمانی بر حسب میلی‌ثانیه"
                        step={config.exposureS < 0.005 ? 0.005 : 0.5}
                        value={Number((timeStepS * 1e3).toFixed(4))}
                        onChange={(e) => setTimeStepS(Number(e.target.value) * 1e-3)}
                        className="w-24 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
                        dir="ltr"
                      />
                    </div>
                    <input
                      id="dt-slider"
                      type="range"
                      aria-label="تنظیم گام زمانی"
                      min={8}
                      max={180}
                      step={2}
                      value={Math.min(180, Math.max(8, guardReport.computedNSteps || 45))}
                      onChange={(e) => {
                        const steps = Number(e.target.value);
                        if (Number.isFinite(config.exposureS) && config.exposureS > 0) {
                          setTimeStepS(config.exposureS / steps);
                        }
                      }}
                      className="w-full"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1 gap-2">
                      <label htmlFor="tsub-slider" className="text-slate-600">دمای پایه T_sub (K)</label>
                      <input
                        id="tsub-num"
                        type="number"
                        aria-label="ورودی عددی دمای پایه"
                        step={5}
                        value={Math.round(config.tSubK)}
                        onChange={(e) => setConfig((c) => ({ ...c, tSubK: Number(e.target.value) }))}
                        className="w-20 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
                        dir="ltr"
                      />
                    </div>
                    <input
                      id="tsub-slider"
                      type="range"
                      min={290}
                      max={1150}
                      step={5}
                      value={Math.min(1150, Math.max(290, Number.isFinite(config.tSubK) ? config.tSubK : 673))}
                      onChange={(e) => setConfig((c) => ({ ...c, tSubK: Number(e.target.value) }))}
                      className="w-full"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="orientation-select" className="block text-xs text-slate-600 mb-1">
                        جهت بلوری
                      </label>
                      <select
                        id="orientation-select"
                        value={config.orientation}
                        onChange={(e) =>
                          setConfig((c) => ({ ...c, orientation: e.target.value as CrystalOrientation }))
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded"
                        dir="ltr"
                      >
                        <option value="100">&lt;100&gt; c-Si</option>
                        <option value="111">&lt;111&gt; c-Si</option>
                        <option value="poly_topcon">poly-Si (TOPCon)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="po2-input" className="block text-xs text-slate-600 mb-1">
                        فشار O₂ (atm)
                      </label>
                      <input
                        id="po2-input"
                        type="number"
                        step={0.1}
                        value={config.pO2Atm}
                        onChange={(e) => setConfig((c) => ({ ...c, pO2Atm: Number(e.target.value) }))}
                        className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                        dir="ltr"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.enableMassoud}
                        onChange={(e) => setConfig((c) => ({ ...c, enableMassoud: e.target.checked }))}
                        className="rounded border-slate-300 text-cyan-700"
                      />
                      تصحیح لایه نازک Massoud (&lt; 30 nm)
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.enablePhotonic}
                        onChange={(e) => setConfig((c) => ({ ...c, enablePhotonic: e.target.checked }))}
                        className="rounded border-slate-300 text-cyan-700"
                      />
                      تقویت فوتونیکی غیرحرارتی (Young-Tiller)
                    </label>
                  </div>

                  {/* Implemented Drawback Remediations: Cleanroom Humidity, Q-Switched ns Pulse, IR Phonon & Melt Enthalpy */}
                  <div className="pt-2.5 border-t border-slate-100 space-y-2.5" data-testid="remediation-controls-group">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-cyan-900">
                      <span>ماژول‌های ارتقایافته (رطوبت، پالس، ذوب)</span>
                      <span className="font-mono font-normal text-slate-600" dir="ltr">
                        σ_th ≈ {estimateOxideThermalStressGPa(pdeSolution.tMaxK, safeSolverInput.cfg.tSubK).toFixed(2)} GPa
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1 gap-2">
                        <label htmlFor="ph2o-input" className="text-slate-600">
                          فشار بخار آب محیط p_H₂O (atm)
                        </label>
                        <input
                          id="ph2o-input"
                          type="number"
                          min={0}
                          max={1.5}
                          step={0.01}
                          value={config.pH2OAtm ?? 0}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, pH2OAtm: Number(e.target.value) }))
                          }
                          className="w-20 px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded text-slate-900"
                          dir="ltr"
                        />
                      </div>
                      <div className="flex items-center gap-1.5 text-[10.5px]">
                        {[
                          { label: '۰ (خشک)', val: 0 },
                          { label: '۰٫۰۲ (کلین‌روم)', val: 0.02 },
                          { label: '۰٫۱ (مرطوب)', val: 0.1 },
                        ].map((preset) => (
                          <button
                            key={preset.val}
                            type="button"
                            onClick={() => setConfig((c) => ({ ...c, pH2OAtm: preset.val }))}
                            className={`flex-1 py-1 rounded border transition-colors ${
                              (config.pH2OAtm ?? 0) === preset.val
                                ? 'bg-cyan-50 border-cyan-300 text-cyan-900 font-medium'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid="pulse-mode-checkbox"
                          checked={config.pulseMode === 'pulsed_ns'}
                          onChange={(e) =>
                            setConfig((c) => ({
                              ...c,
                              pulseMode: e.target.checked ? 'pulsed_ns' : 'cw',
                              pulseDurationNs: c.pulseDurationNs ?? 30,
                              pulseRepKhz: c.pulseRepKhz ?? 1500,
                            }))
                          }
                          className="rounded border-slate-300 text-cyan-700"
                        />
                        رژیم پالسی نانوثانیه‌ای (Duhamel–Jensen)
                      </label>

                      {config.pulseMode === 'pulsed_ns' && (
                        <div className="grid grid-cols-2 gap-2 pr-5">
                          <div>
                            <label htmlFor="pulse-ns-input" className="block text-[10.5px] text-slate-600 mb-0.5">
                              عرض پالس τ_p (ns)
                            </label>
                            <input
                              id="pulse-ns-input"
                              type="number"
                              min={1}
                              max={500}
                              step={5}
                              value={config.pulseDurationNs ?? 30}
                              onChange={(e) =>
                                setConfig((c) => ({ ...c, pulseDurationNs: Number(e.target.value) || 30 }))
                              }
                              className="w-full px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                              dir="ltr"
                            />
                          </div>
                          <div>
                            <label htmlFor="pulse-khz-input" className="block text-[10.5px] text-slate-600 mb-0.5">
                              تکرار f_rep (kHz)
                            </label>
                            <input
                              id="pulse-khz-input"
                              type="number"
                              min={1}
                              max={5000}
                              step={50}
                              value={config.pulseRepKhz ?? 1500}
                              onChange={(e) =>
                                setConfig((c) => ({ ...c, pulseRepKhz: Number(e.target.value) || 1500 }))
                              }
                              className="w-full px-1.5 py-0.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded"
                              dir="ltr"
                            />
                          </div>
                        </div>
                      )}

                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid="oxide-phonon-checkbox"
                          checked={config.enableOxidePhononAbs ?? false}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, enableOxidePhononAbs: e.target.checked }))
                          }
                          className="rounded border-slate-300 text-cyan-700"
                        />
                        جذب فونونی Si–O–Si در ۱۰٫۶ µm
                      </label>

                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid="enthalpy-melt-checkbox"
                          checked={config.enableEnthalpyMelt ?? false}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, enableEnthalpyMelt: e.target.checked }))
                          }
                          className="rounded border-slate-300 text-cyan-700"
                        />
                        بافر آنتالپی ذوب (۱۶۸۷ K)
                      </label>
                    </div>
                  </div>
                </div>
              </details>

              {/* Collapsible Drawer 2: PINN Adaptive Weighting */}
              <details className="group" data-testid="drawer-pinn-weights">
                <summary className="flex items-center justify-between cursor-pointer list-none text-xs font-semibold text-slate-900 py-0.5">
                  <span>تنظیمات وزن‌دهی و آموزش PINN</span>
                  <ChevronDown className="w-4 h-4 text-slate-500 transition-transform group-open:rotate-180" />
                </summary>

                <div className="mt-3 space-y-2.5">
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={handleResetPinn}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900"
                    >
                      <RotateCcw className="w-3 h-3" />
                      بازنشانی وزن‌ها
                    </button>
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                    <button
                      type="button"
                      onClick={() =>
                        setWeightingOpts((o) => ({
                          ...o,
                          weightingMode: 'adaptive',
                          enableCausal: true,
                          enableLra: true,
                          enableSelfAdaptive: true,
                        }))
                      }
                      className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                        weightingOpts.weightingMode === 'adaptive'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      تطبیقی (پیشنهادی)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setWeightingOpts((o) => ({
                          ...o,
                          weightingMode: 'uniform',
                          enableCausal: false,
                          enableLra: false,
                          enableSelfAdaptive: false,
                        }))
                      }
                      className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                        weightingOpts.weightingMode === 'uniform'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      یکنواخت (ثابت)
                    </button>
                  </div>

                  {weightingOpts.weightingMode === 'adaptive' && (
                    <div className="space-y-1.5 text-xs text-slate-700">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={weightingOpts.enableCausal}
                          onChange={(e) =>
                            setWeightingOpts((o) => ({ ...o, enableCausal: e.target.checked }))
                          }
                        />
                        وزن‌دهی عِلّی زمانی (Wang et al. 2024)
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={weightingOpts.enableLra}
                          onChange={(e) =>
                            setWeightingOpts((o) => ({ ...o, enableLra: e.target.checked }))
                          }
                        />
                        تعدیل نرم گرادیان LRA (Wang et al. 2021)
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={weightingOpts.enableSelfAdaptive}
                          onChange={(e) =>
                            setWeightingOpts((o) => ({ ...o, enableSelfAdaptive: e.target.checked }))
                          }
                        />
                        ماسک خودتطبیقی نقطه‌ای (McClenny 2023)
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          data-testid="homotopy-init-checkbox"
                          checked={weightingOpts.enableHomotopyInit ?? true}
                          onChange={(e) =>
                            setWeightingOpts((o) => ({ ...o, enableHomotopyInit: e.target.checked }))
                          }
                        />
                        هموتوپی اپتیکی CO₂ (رفع قفل شاخه سرد)
                      </label>
                    </div>
                  )}
                </div>
              </details>
            </aside>

            {/* Main Visualization & Telemetry Viewport */}
            <div className="flex-1 min-w-0 space-y-5">
              {/* Parameter Range & Divergence Guard Status Banner */}
              <div
                data-testid="parameter-guard-banner"
                className={`border rounded-lg p-3.5 text-xs ${
                  guardReport.status === 'error'
                    ? 'bg-rose-50 border-rose-300 text-rose-950'
                    : guardReport.status === 'warning'
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {guardReport.status === 'error' ? (
                      <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                    ) : guardReport.status === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    )}
                    <span className="font-semibold">
                      {guardReport.status === 'error'
                        ? 'هشدار توقف حل‌گر: پارامتر خارج از محدوده مجاز (خطر واگرایی/خطای عددی)'
                        : guardReport.status === 'warning'
                        ? 'اخطار کنترلگر فیزیکی و پایداری زمانی'
                        : 'کنترلگر محدوده پارامترها: تمامی پارامترهای لیزر، سیلیکون و گام زمانی در ناحیه ایمن و همگرا قرار دارند'}
                    </span>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] text-slate-600" dir="ltr">
                      τ_th = {(guardReport.thermalTimeConstantS * 1e6).toFixed(1)} µs · T_est ≈{' '}
                      {Math.min(2500, guardReport.estimatedSteadyPeakK).toFixed(0)} K
                    </span>
                    {guardReport.issues.some((i) => i.recommendedFix) && (
                      <button
                        type="button"
                        onClick={handleAutoFixGuardIssues}
                        data-testid="autofix-params-btn"
                        className="px-2.5 py-1 text-[11px] font-medium bg-slate-900 hover:bg-slate-800 text-white rounded whitespace-nowrap shrink-0"
                      >
                        تنظیم خودکار به محدوده مجاز
                      </button>
                    )}
                  </div>
                </div>

                {guardReport.issues.length > 0 && (
                  <div className="mt-2.5 space-y-1.5 border-t border-black/10 pt-2.5">
                    {guardReport.issues.map((issue) => (
                      <div key={issue.id} className="flex flex-wrap items-baseline justify-between gap-2 text-[11px]">
                        <div>
                          <span className="font-semibold">
                            [{issue.severity === 'error' ? 'خطای واگرایی' : 'هشدار فیزیکی'}] {issue.labelFa}:
                          </span>{' '}
                          <span>{issue.reasonFa}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span>
                            فعلی:{' '}
                            <span className="font-mono font-semibold" dir="ltr">
                              {issue.currentValueStr}
                            </span>
                          </span>
                          <span className="opacity-40">|</span>
                          <span>
                            محدوده مجاز:{' '}
                            <span className="font-mono font-semibold" dir="ltr">
                              {issue.allowedRangeFa}
                            </span>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 4-Column Quantitative Telemetry Strip */}
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    {heatmapMode === 'scan2d' ? 'بیشینه دمای اسکن متحرک' : 'بیشینه دمای سطحی (PDE / PINN)'}
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5" dir="ltr">
                    <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {(heatmapMode === 'scan2d' ? scanSolution.peakTempK : pdeSolution.tMaxK).toFixed(0)}
                    </span>
                    <span className="text-xs font-mono text-slate-500">K</span>
                    <span className="text-xs font-mono text-cyan-700 ml-1">
                      ({pinnPeakTempK.toFixed(0)} K PINN)
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    {heatmapMode === 'scan2d' ? 'میانگین اکسید روی مسیر اسکن' : 'ضخامت اکسید مرکز پرتو x_ox(0)'}
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5" dir="ltr">
                    <span className="text-xl font-semibold font-mono tabular-nums text-cyan-800">
                      {(heatmapMode === 'scan2d' ? scanSolution.trackMeanOxideNm : pdeSolution.xOxMaxNm).toFixed(2)}
                    </span>
                    <span className="text-xs font-mono text-slate-500">nm</span>
                    <span className="text-xs font-mono text-slate-600 ml-1">
                      {heatmapMode === 'scan2d'
                        ? `(FWHM ${scanSolution.trackWidthFwhmUm.toFixed(0)}µm)`
                        : `(PINN: ${pinnPeakOxNm.toFixed(2)})`}
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">
                    {heatmapMode === 'scan2d' ? 'یکنواختی مسیر / عدد پکله' : 'نسبت انتخاب‌پذیری فضایی'}
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5" dir="ltr">
                    <span className="text-xl font-semibold font-mono tabular-nums text-amber-700">
                      {heatmapMode === 'scan2d'
                        ? `${scanSolution.trackUniformityPct.toFixed(1)}%`
                        : `${pdeSolution.selectivityRatio > 999 ? '>999' : pdeSolution.selectivityRatio.toFixed(1)}×`}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 ml-1">
                      {heatmapMode === 'scan2d'
                        ? `Pe ${scanSolution.kinematics.pecletNumber.toFixed(2)}`
                        : 'center/edge'}
                    </span>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">خطای نسبی L₂ دما (PINN vs PDE)</div>
                  <div className="mt-1 flex items-baseline gap-1.5" dir="ltr">
                    <span
                      data-testid="pinn-l2-error"
                      className="text-xl font-semibold font-mono tabular-nums text-slate-900"
                    >
                      {latestMetric ? latestMetric.l2TempErrorPct.toFixed(2) : '—'}
                    </span>
                    <span className="text-xs font-mono text-slate-500">%</span>
                    <span className="text-xs font-mono text-slate-500 ml-1">Epoch {pinnEpoch}</span>
                  </div>
                </div>
              </div>

              {/* Synchronized Primary Row: 2D (x, z) Cross-Section + Top-Down (x, y) Wafer Surface */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <ThermalHeatmapCanvas
                  simCfg={safeSolverInput.cfg}
                  pdeSolution={pdeSolution}
                  pinnEngine={currentEngine}
                  pinnEpoch={pinnEpoch}
                  mode={heatmapMode}
                  onModeChange={setHeatmapMode}
                  tempFieldOverride={activeSnap.tempFieldK}
                  oxideProfileOverride={activeSnap.oxideThicknessNm}
                  evalTimeS={activeSnap.tS}
                  scanConfig={scanConfig}
                  scanSolution={scanSolution}
                  scanSnapIndex={scanSnapIdx}
                  onScanSnapIndexChange={(idx) => {
                    setIsPlayingScan(false);
                    setScanSnapIdx(idx);
                  }}
                  isPlayingScan={isPlayingScan}
                  onTogglePlayScan={handleTogglePlayScan}
                />

                <LaserScanWaferPanel
                  simCfg={safeSolverInput.cfg}
                  scanCfg={scanConfig}
                  scanSolution={scanSolution}
                  mechanics={oxideMechanics}
                  snapIdx={scanSnapIdx}
                  onSnapIdxChange={(idx) => {
                    setIsPlayingScan(false);
                    setScanSnapIdx(idx);
                  }}
                  isPlaying={isPlayingScan}
                  onTogglePlay={handleTogglePlayScan}
                  onAddCustomWaypoint={(pt: ScanPoint2D) =>
                    setScanConfig((s) => ({
                      ...s,
                      customWaypoints: [...s.customWaypoints, pt],
                    }))
                  }
                />
              </div>

              {/* Unified Tabbed Scientific Analysis Section (Decluttered Workspace) */}
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="تحلیل‌های نموداری">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={analysisTab === 'spatial'}
                      data-testid="analysis-tab-spatial"
                      onClick={() => setAnalysisTab('spatial')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        analysisTab === 'spatial'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      پروفیل ضخامت و مقایسه مقاله
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={analysisTab === 'mechanics'}
                      data-testid="analysis-tab-mechanics"
                      onClick={() => setAnalysisTab('mechanics')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        analysisTab === 'mechanics'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      تنش مکانیکی و الاستیک-پلاستیک
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={analysisTab === 'transient'}
                      data-testid="analysis-tab-transient"
                      onClick={() => setAnalysisTab('transient')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        analysisTab === 'transient'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      حل‌گر زمانی گذرا و کمون گرمایی
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={analysisTab === 'pinn'}
                      data-testid="analysis-tab-pinn"
                      onClick={() => setAnalysisTab('pinn')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        analysisTab === 'pinn'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      همگرایی PINN و وزن‌های تطبیقی
                    </button>
                  </div>
                </div>

                {analysisTab === 'spatial' && (
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                    <OxideProfileChart
                      rUm={pdeSolution.rUm}
                      pdeOxideNm={activeSnap.oxideThicknessNm}
                      pinnOxideNm={pinnOxideNm}
                      pdeTempK={activeSnap.surfaceTempK}
                      pinnTempK={pinnSurfaceTemp}
                      spotRadiusUm={safeSolverInput.cfg.spotRadiusUm}
                      paperProfile={activePreset?.paperRadialProfile}
                      paperLabel={activePreset?.journalYear}
                    />
                    <ScanTrackProfileChart
                      simCfg={safeSolverInput.cfg}
                      scanSolution={scanSolution}
                    />
                  </div>
                )}

                {analysisTab === 'mechanics' && (
                  <OxideMechanicsPanel
                    simCfg={safeSolverInput.cfg}
                    mechanics={oxideMechanics}
                  />
                )}

                {analysisTab === 'transient' && (
                  <TransientTimeChart
                    config={safeSolverInput.cfg}
                    pdeSolution={pdeSolution}
                    pinnTempHistoryK={pinnTransientSeries.tempK}
                    pinnOxideHistoryNm={pinnTransientSeries.oxideNm}
                    snapshotIndex={clampedSnapIdx}
                    onSnapshotIndexChange={setSnapshotIndex}
                    isPlayingTime={isPlayingTime}
                    onTogglePlayTime={() => setIsPlayingTime((p) => !p)}
                    temporalConvergence={temporalConv}
                  />
                )}

                {analysisTab === 'pinn' && (
                  <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                    <div className="xl:col-span-2">
                      <LossConvergenceChart history={history} />
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          تراز وزن‌های تطبیقی و مانده‌های لحظه‌ای
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          به‌روزرسانی خودکار طبق نرم گرادیان و علیت زمانی
                        </p>
                      </div>

                      <dl className="mt-3 space-y-2 text-xs font-mono tabular-nums" dir="ltr">
                        <div className="flex justify-between border-b border-slate-100 pb-1.5">
                          <dt className="text-slate-500">L_PDE (Thermal)</dt>
                          <dd className="font-semibold text-slate-900">
                            {latestMetric ? latestMetric.pdeLoss.toExponential(2) : '—'}
                          </dd>
                        </div>
                        <div className="flex justify-between border-b border-slate-100 pb-1.5">
                          <dt className="text-slate-500">λ_top (LRA Surface BC)</dt>
                          <dd className="font-semibold text-cyan-800">
                            {latestMetric ? latestMetric.lambdaTop.toFixed(2) : '—'}
                          </dd>
                        </div>
                        <div className="flex justify-between border-b border-slate-100 pb-1.5">
                          <dt className="text-slate-500">λ_far (Dirichlet BC)</dt>
                          <dd className="font-semibold text-slate-800">
                            {latestMetric ? latestMetric.lambdaFar.toFixed(2) : '—'}
                          </dd>
                        </div>
                        <div className="flex justify-between border-b border-slate-100 pb-1.5">
                          <dt className="text-slate-500">Mean Causal Weight w̄(t)</dt>
                          <dd className="font-semibold text-amber-700">
                            {latestMetric ? latestMetric.meanCausalWeight.toFixed(3) : '—'}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-slate-500">Oxide Profile RMSE</dt>
                          <dd className="font-semibold text-slate-900">
                            {latestMetric ? `${latestMetric.oxideRmseNm.toFixed(2)} nm` : '—'}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {activeTab === 'literature' && <LiteratureReviewView />}
        {activeTab === 'benchmarks' && (
          <SiliconBenchmarksView
            onLoadPresetInSimulator={handleLoadPresetFromBenchmarks}
            onLoadNovelRegimeInSimulator={handleLoadNovelRegimeFromBenchmarks}
            activeConfig={safeSolverInput.cfg}
            timeStepS={safeSolverInput.dtS}
            pinnOpts={weightingOpts}
            activeScan={{ scanConfig, scanSolution }}
          />
        )}
        {activeTab === 'code' && <PytorchCodeView />}
      </main>
    </div>
  );
}
