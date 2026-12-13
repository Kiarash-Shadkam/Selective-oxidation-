import {
  SiliconValidationPaper,
} from '../data/literatureData';
import {
  CrystalOrientation,
  SimulationConfig,
  T_MELT_SI,
  dealGroveAnalytical,
  oxidationRateNmPerS,
} from './siliconPhysics';
import { PdeReferenceSolution, solveReferencePDE } from './pdeReferenceSolver';
import { PinnTrainingOptions, SelectiveOxidationPinnEngine } from './pinnEngine';
import { analyzeOxidationDelay } from './oxidationDelay';

export interface ComparisonPoint {
  x: number;
  paperY: number;
  pdeY: number;
  pinnY: number;
  baselineY?: number;
  tempK?: number;
}

export interface PaperSideBySideComparison {
  paper: SiliconValidationPaper;
  methodBadge: string;
  baselineLabel?: string;
  points: ComparisonPoint[];
  rmsePdeNm: number;
  rmsePinnNm: number;
  maePdeNm: number;
  maePinnNm: number;
  peakPaperNm: number;
  peakPdeNm: number;
  peakPinnNm: number;
  peakDiffPdeNm: number;
  peakDiffPinnNm: number;
  peakTempK: number;
  tempDiffK: number;
  peakRelErrPct: number;
  pinnPeakRelErrPct: number;
  nominalPdeSolution?: PdeReferenceSolution;
  nominalPinnEngine?: SelectiveOxidationPinnEngine;
}

export interface RegimeSweepRow {
  regimeLabel: string;
  wavelengthNm: number | string;
  powerW: number | string;
  spotRadiusUm: number | string;
  tSubK: number;
  durationOrDwell: string;
  orientation: string;
  photonicMode: string;
  peakTempK: number;
  meltMarginK: number;
  pdeOxideNm: number;
  pinnOrAltOxideNm: number;
  selectivityRatio: number | string;
  fwhmUm: number | string;
  photonicBoostPct: number;
  incubationLagMs: number;
  peakRateNmPerS: number;
  notes: string;
}

function computePdeManuscriptMetrics(cfg: SimulationConfig, pde: PdeReferenceSolution) {
  const meltMarginK = Math.max(0, T_MELT_SI - pde.tMaxK);
  const netPeak = pde.xOxMaxNm - cfg.xNativeNm;
  let fwhmUm = 0;
  if (netPeak > 0.05) {
    const halfVal = cfg.xNativeNm + 0.5 * netPeak;
    let rHalf = pde.rUm[0];
    for (let i = 0; i < pde.nr - 1; i++) {
      if (pde.oxideThicknessFinalNm[i] >= halfVal && pde.oxideThicknessFinalNm[i + 1] < halfVal) {
        const denom = Math.max(1e-9, pde.oxideThicknessFinalNm[i] - pde.oxideThicknessFinalNm[i + 1]);
        const frac = (pde.oxideThicknessFinalNm[i] - halfVal) / denom;
        rHalf = pde.rUm[i] + frac * (pde.rUm[i + 1] - pde.rUm[i]);
        break;
      }
      if (pde.oxideThicknessFinalNm[i] >= halfVal) rHalf = pde.rUm[i];
    }
    fwhmUm = 2.0 * rHalf;
  }
  const delay = analyzeOxidationDelay(cfg, pde);
  return {
    meltMarginK,
    fwhmUm: Number(fwhmUm.toFixed(1)),
    photonicBoostPct: Number(delay.photonicContributionPct.toFixed(1)),
    incubationLagMs: Number((delay.tOnsetS * 1e3).toFixed(3)),
    peakRateNmPerS: Number(delay.peakRateNmPerS.toFixed(2)),
  };
}

const VALIDATION_PINN_OPTS: PinnTrainingOptions = {
  weightingMode: 'adaptive',
  enableCausal: true,
  enableLra: true,
  enableSelfAdaptive: true,
  enableHomotopyInit: true,
  learningRate: 8.5e-3,
  epsCausal: 0.25,
};

export function integrateIsothermalMassoud(
  T: number,
  timeS: number,
  xInitNm: number,
  pO2Atm: number,
  orientation: CrystalOrientation
): number {
  if (timeS <= 0) return xInitNm;
  const steps = 320;
  const dt = timeS / steps;
  let x = xInitNm;
  for (let i = 0; i < steps; i++) {
    const k1 = oxidationRateNmPerS({
      Tsurface: T,
      xOxNm: x,
      iSurfaceWm2: 0,
      wavelengthNm: 10600,
      pO2Atm,
      orientation,
      enableMassoud: true,
      enablePhotonic: false,
    });
    const k2 = oxidationRateNmPerS({
      Tsurface: T,
      xOxNm: x + dt * k1,
      iSurfaceWm2: 0,
      wavelengthNm: 10600,
      pO2Atm,
      orientation,
      enableMassoud: true,
      enablePhotonic: false,
    });
    x += 0.5 * dt * (k1 + k2);
  }
  return x;
}

function interpArray(xs: number[], ys: number[], targetX: number): number {
  if (xs.length === 0 || ys.length === 0) return 0;
  if (targetX <= xs[0]) return ys[0];
  if (targetX >= xs[xs.length - 1]) return ys[ys.length - 1];
  for (let i = 0; i < xs.length - 1; i++) {
    if (targetX >= xs[i] && targetX <= xs[i + 1]) {
      const f = (targetX - xs[i]) / Math.max(1e-12, xs[i + 1] - xs[i]);
      return ys[i] + f * (ys[i + 1] - ys[i]);
    }
  }
  return ys[ys.length - 1];
}

function computeRmse(a: number[], b: number[]): number {
  if (a.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / a.length);
}

function computeMae(a: number[], b: number[]): number {
  if (a.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / a.length;
}

function finalizeErrorMetrics(
  paper: SiliconValidationPaper,
  points: ComparisonPoint[],
  peakPdeNm: number,
  peakPinnNm: number,
  peakTempK: number
) {
  const paperYs = points.map((p) => p.paperY);
  const pdeYs = points.map((p) => p.pdeY);
  const pinnYs = points.map((p) => p.pinnY);
  const peakPaperNm = paper.reportedOxideNm;
  const denom = Math.max(0.5, peakPaperNm);
  return {
    rmsePdeNm: computeRmse(paperYs, pdeYs),
    rmsePinnNm: computeRmse(paperYs, pinnYs),
    maePdeNm: computeMae(paperYs, pdeYs),
    maePinnNm: computeMae(paperYs, pinnYs),
    peakPaperNm,
    peakPdeNm,
    peakPinnNm,
    peakDiffPdeNm: peakPdeNm - peakPaperNm,
    peakDiffPinnNm: peakPinnNm - peakPaperNm,
    peakTempK,
    tempDiffK: peakTempK - paper.reportedTempK,
    peakRelErrPct: (Math.abs(peakPdeNm - peakPaperNm) / denom) * 100,
    pinnPeakRelErrPct: (Math.abs(peakPinnNm - peakPaperNm) / denom) * 100,
  };
}

/**
 * Computes aligned side-by-side comparison curves (Paper vs Physics PDE vs PINN + optional baseline)
 * without any synthetic per-paper constant modification.
 */
export function computePaperSideBySideComparison(
  paper: SiliconValidationPaper,
  pinnEpochs = 110
): PaperSideBySideComparison {
  const refPts = paper.comparisonFigure.paperPoints;

  if (paper.id === 'val_deal_grove') {
    const points: ComparisonPoint[] = refPts.map((pt) => {
      const dg = dealGroveAnalytical(1273.15, pt.x * 60, 1.5, 1.0, '100');
      const massoud = integrateIsothermalMassoud(1273.15, pt.x * 60, 1.5, 1.0, '100');
      return {
        x: pt.x,
        paperY: pt.y,
        pdeY: dg,
        pinnY: dg,
        baselineY: massoud,
        tempK: 1273.15,
      };
    });
    const last = points[points.length - 1];
    return {
      paper,
      methodBadge: 'Deal-Grove Analytical vs Massoud ODE',
      baselineLabel: 'With Massoud (<30 nm term)',
      points,
      ...finalizeErrorMetrics(paper, points, last.pdeY, last.pinnY, 1273.15),
    };
  }

  if (paper.id === 'val_massoud') {
    const points: ComparisonPoint[] = refPts.map((pt) => {
      const mOx = integrateIsothermalMassoud(1173.15, pt.x * 60, 1.5, 1.0, '100');
      const dgOx = dealGroveAnalytical(1173.15, pt.x * 60, 1.5, 1.0, '100');
      return {
        x: pt.x,
        paperY: pt.y,
        pdeY: mOx,
        pinnY: mOx,
        baselineY: dgOx,
        tempK: 1173.15,
      };
    });
    const last = points[points.length - 1];
    return {
      paper,
      methodBadge: 'Massoud Thin-Film ODE vs Standard Deal-Grove',
      baselineLabel: 'Standard Deal-Grove (No C1/C2)',
      points,
      ...finalizeErrorMetrics(paper, points, last.pdeY, last.pinnY, 1173.15),
    };
  }

  if (paper.id === 'val_dasgupta_ok') {
    const baseCfg = paper.benchmarkConfig;
    const nominalPdeSolution = solveReferencePDE(baseCfg, 22, 16, 12);
    const nominalPinnEngine = new SelectiveOxidationPinnEngine(baseCfg, 101);
    nominalPinnEngine.trainSteps(pinnEpochs, VALIDATION_PINN_OPTS, nominalPdeSolution);
    const [nomPinnOx] = nominalPinnEngine.predictOxideProfileNm([0], 20);

    const points: ComparisonPoint[] = refPts.map((pt) => {
      const powerCfg: SimulationConfig = { ...baseCfg, powerW: pt.x };
      const isNominal = Math.abs(pt.x - baseCfg.powerW) < 0.05;
      const pde = isNominal ? nominalPdeSolution : solveReferencePDE(powerCfg, 20, 16, 10);
      let pinnOx: number;
      if (isNominal) {
        pinnOx = nomPinnOx;
      } else {
        const contPinn = nominalPinnEngine.cloneForContinuation(powerCfg);
        contPinn.trainSteps(Math.max(8, Math.round(pinnEpochs * 0.1)), VALIDATION_PINN_OPTS, pde);
        [pinnOx] = contPinn.predictOxideProfileNm([0], 20);
      }
      const pdeNoPhoto = solveReferencePDE({ ...powerCfg, enablePhotonic: false }, 18, 14, 10);
      return {
        x: pt.x,
        paperY: pt.y,
        pdeY: pde.xOxMaxNm,
        pinnY: pinnOx,
        baselineY: pdeNoPhoto.xOxMaxNm,
        tempK: pde.tMaxK,
      };
    });

    return {
      paper,
      methodBadge: '355 nm UV Laser 2D PDE + PINN Power Sweep',
      baselineLabel: 'Thermal Only (No Photonic)',
      points,
      ...finalizeErrorMetrics(paper, points, nominalPdeSolution.xOxMaxNm, nomPinnOx, nominalPdeSolution.tMaxK),
      nominalPdeSolution,
      nominalPinnEngine,
    };
  }

  // Laser benchmarks over time_s (boyd_wilson) or radius_um (boyd_micheli, young_tiller)
  const cfg = paper.benchmarkConfig;
  const pde = solveReferencePDE(cfg, 26, 20, 14);
  const pinn = new SelectiveOxidationPinnEngine(cfg, 101);
  pinn.trainSteps(pinnEpochs, VALIDATION_PINN_OPTS, pde);

  if (paper.comparisonFigure.axisKind === 'time_s') {
    const pinnSeries = pinn.predictCenterTimeSeries(pde.tS);
    const points: ComparisonPoint[] = refPts.map((pt) => ({
      x: pt.x,
      paperY: pt.y,
      pdeY: interpArray(pde.tS, pde.centerOxideHistoryNm, pt.x),
      pinnY: interpArray(pde.tS, pinnSeries.oxideNm, pt.x),
      tempK: interpArray(pde.tS, pde.centerTempHistoryK, pt.x),
    }));
    const [pinnFinalOx] = pinn.predictOxideProfileNm([0], 24);
    return {
      paper,
      methodBadge: '10.6 µm CO₂ Transient 2D PDE + PINN',
      points,
      ...finalizeErrorMetrics(paper, points, pde.xOxMaxNm, pinnFinalOx, pde.tMaxK),
      nominalPdeSolution: pde,
      nominalPinnEngine: pinn,
    };
  }

  // Radial spatial profile comparison (Boyd & Micheli 1987, Young & Tiller 1987)
  const rSample = refPts.map((p) => p.x);
  const pinnRadialOx = pinn.predictOxideProfileNm(rSample, 24);
  const pdeNoPhoto = solveReferencePDE({ ...cfg, enablePhotonic: false }, 22, 16, 12);

  const points: ComparisonPoint[] = refPts.map((pt, i) => ({
    x: pt.x,
    paperY: pt.y,
    pdeY: interpArray(pde.rUm, pde.oxideThicknessFinalNm, pt.x),
    pinnY: pinnRadialOx[i],
    baselineY: interpArray(pdeNoPhoto.rUm, pdeNoPhoto.oxideThicknessFinalNm, pt.x),
    tempK: interpArray(pde.rUm, pde.surfaceTempFinalK, pt.x),
  }));

  return {
    paper,
    methodBadge: '514 nm Selective Oxidation 2D PDE + PINN',
    baselineLabel: 'Thermal Only (Photonic OFF)',
    points,
    ...finalizeErrorMetrics(paper, points, pde.xOxMaxNm, pinnRadialOx[0], pde.tMaxK),
    nominalPdeSolution: pde,
    nominalPinnEngine: pinn,
  };
}

/**
 * Generates categorized multi-regime simulations across temperatures, powers, crystal orientations,
 * scan dwell times, and photonic vs thermal-only modes for every validation paper.
 */
export function generatePaperRegimesSweep(paper: SiliconValidationPaper): RegimeSweepRow[] {
  const rows: RegimeSweepRow[] = [];

  if (paper.id === 'val_deal_grove') {
    for (const tempC of [900, 1000, 1100]) {
      for (const orient of ['100', '111'] as const) {
        const T = tempC + 273.15;
        const dgOx = dealGroveAnalytical(T, 3600, 1.5, 1.0, orient);
        const mOx = integrateIsothermalMassoud(T, 3600, 1.5, 1.0, orient);
        rows.push({
          regimeLabel: `Furnace ${tempC}°C · <${orient}> · 60 min`,
          wavelengthNm: 'Isothermal',
          powerW: 0,
          spotRadiusUm: 'Wafer',
          tSubK: T,
          durationOrDwell: '60 min (3600 s)',
          orientation: `<${orient}>`,
          photonicMode: 'OFF',
          peakTempK: T,
          meltMarginK: Number((T_MELT_SI - T).toFixed(1)),
          pdeOxideNm: dgOx,
          pinnOrAltOxideNm: mOx,
          selectivityRatio: '1.00',
          fwhmUm: 'Blanket',
          photonicBoostPct: 0,
          incubationLagMs: 0,
          peakRateNmPerS: Number(
            oxidationRateNmPerS({
              Tsurface: T,
              xOxNm: 1.5,
              iSurfaceWm2: 0,
              wavelengthNm: 10600,
              pO2Atm: 1.0,
              orientation: orient,
              enableMassoud: false,
              enablePhotonic: false,
            }).toFixed(3)
          ),
          notes: tempC === 1000 && orient === '100' ? 'Nominal benchmark (Paper: 39.6 nm)' : 'Dry O2 regime',
        });
      }
    }
    return rows;
  }

  if (paper.id === 'val_massoud') {
    for (const tempC of [800, 900, 1000]) {
      for (const mins of [10, 30, 60]) {
        const T = tempC + 273.15;
        const mOx = integrateIsothermalMassoud(T, mins * 60, 1.5, 1.0, '100');
        const dgOx = dealGroveAnalytical(T, mins * 60, 1.5, 1.0, '100');
        rows.push({
          regimeLabel: `Thin-Oxide ${tempC}°C · ${mins} min`,
          wavelengthNm: 'Isothermal',
          powerW: 0,
          spotRadiusUm: 'Wafer',
          tSubK: T,
          durationOrDwell: `${mins} min`,
          orientation: '<100>',
          photonicMode: 'OFF',
          peakTempK: T,
          meltMarginK: Number((T_MELT_SI - T).toFixed(1)),
          pdeOxideNm: mOx,
          pinnOrAltOxideNm: dgOx,
          selectivityRatio: '1.00',
          fwhmUm: 'Blanket',
          photonicBoostPct: 0,
          incubationLagMs: 0,
          peakRateNmPerS: Number(
            oxidationRateNmPerS({
              Tsurface: T,
              xOxNm: 1.5,
              iSurfaceWm2: 0,
              wavelengthNm: 10600,
              pO2Atm: 1.0,
              orientation: '100',
              enableMassoud: true,
              enablePhotonic: false,
            }).toFixed(3)
          ),
          notes:
            tempC === 900 && mins === 60
              ? 'Nominal benchmark (Massoud: ~11.8 nm vs DG)'
              : 'Col 2 = Massoud ODE; Col 3 = Standard DG',
        });
      }
    }
    return rows;
  }

  if (paper.id === 'val_boyd_wilson') {
    for (const tSubK of [673.15, 773.15, 853.15]) {
      for (const expS of [1.0, 2.5]) {
        const cfg: SimulationConfig = { ...paper.benchmarkConfig, tSubK, exposureS: expS };
        const pde = solveReferencePDE(cfg, 20, 16, 10);
        const m = computePdeManuscriptMetrics(cfg, pde);
        rows.push({
          regimeLabel: `CO2 10.6um · Tsub=${tSubK.toFixed(0)}K · t=${expS}s`,
          wavelengthNm: 10600,
          powerW: cfg.powerW,
          spotRadiusUm: cfg.spotRadiusUm,
          tSubK,
          durationOrDwell: `${expS} s`,
          orientation: `<${cfg.orientation}>`,
          photonicMode: 'OFF (hv < Eg)',
          peakTempK: pde.tMaxK,
          meltMarginK: Number(m.meltMarginK.toFixed(1)),
          pdeOxideNm: pde.xOxMaxNm,
          pinnOrAltOxideNm: pde.oxideThicknessFinalNm[pde.nr - 1],
          selectivityRatio: pde.selectivityRatio.toFixed(2),
          fwhmUm: m.fwhmUm,
          photonicBoostPct: m.photonicBoostPct,
          incubationLagMs: m.incubationLagMs,
          peakRateNmPerS: m.peakRateNmPerS,
          notes: tSubK === 853.15 && expS === 2.5 ? 'Nominal Boyd & Wilson (1982) regime' : 'Free-carrier heating sweep',
        });
      }
    }
    // Remediated CO2 IR Si-O-Si Phonon Absorption + Cleanroom Humidity (pH2O=0.02 atm) regimes
    for (const variant of [
      {
        label: 'CO2 10.6um · Si-O-Si Phonon ON · Tsub=853K',
        cfg: { ...paper.benchmarkConfig, enableOxidePhononAbs: true },
        note: 'Surface 10.6 um oxide stretching-mode phonon feedback ON',
      },
      {
        label: 'CO2 10.6um · Si-O-Si Phonon + 2% H2O · Tsub=853K',
        cfg: { ...paper.benchmarkConfig, enableOxidePhononAbs: true, pH2OAtm: 0.02 },
        note: 'Remediated IR Phonon + Cleanroom humidity (pH2O=0.02 atm)',
      },
    ]) {
      const pde = solveReferencePDE(variant.cfg, 20, 16, 10);
      const m = computePdeManuscriptMetrics(variant.cfg, pde);
      rows.push({
        regimeLabel: variant.label,
        wavelengthNm: 10600,
        powerW: variant.cfg.powerW,
        spotRadiusUm: variant.cfg.spotRadiusUm,
        tSubK: variant.cfg.tSubK,
        durationOrDwell: `${variant.cfg.exposureS} s`,
        orientation: `<${variant.cfg.orientation}>`,
        photonicMode: 'OFF (Si-O-Si Phonon)',
        peakTempK: pde.tMaxK,
        meltMarginK: Number(m.meltMarginK.toFixed(1)),
        pdeOxideNm: pde.xOxMaxNm,
        pinnOrAltOxideNm: pde.oxideThicknessFinalNm[pde.nr - 1],
        selectivityRatio: pde.selectivityRatio.toFixed(2),
        fwhmUm: m.fwhmUm,
        photonicBoostPct: m.photonicBoostPct,
        incubationLagMs: m.incubationLagMs,
        peakRateNmPerS: m.peakRateNmPerS,
        notes: variant.note,
      });
    }
    return rows;
  }

  if (paper.id === 'val_boyd_micheli') {
    for (const pW of [3.5, 4.35, 5.0]) {
      for (const photonic of [true, false]) {
        const cfg: SimulationConfig = {
          ...paper.benchmarkConfig,
          powerW: pW,
          enablePhotonic: photonic,
        };
        const pde = solveReferencePDE(cfg, 20, 16, 10);
        const m = computePdeManuscriptMetrics(cfg, pde);
        rows.push({
          regimeLabel: `Ar+ 514nm · P=${pW}W · Photonic ${photonic ? 'ON' : 'OFF'}`,
          wavelengthNm: 514,
          powerW: pW,
          spotRadiusUm: cfg.spotRadiusUm,
          tSubK: cfg.tSubK,
          durationOrDwell: `${cfg.exposureS} s`,
          orientation: `<${cfg.orientation}>`,
          photonicMode: photonic ? 'ON' : 'OFF',
          peakTempK: pde.tMaxK,
          meltMarginK: Number(m.meltMarginK.toFixed(1)),
          pdeOxideNm: pde.xOxMaxNm,
          pinnOrAltOxideNm: pde.oxideThicknessFinalNm[pde.nr - 1],
          selectivityRatio: pde.selectivityRatio.toFixed(2),
          fwhmUm: m.fwhmUm,
          photonicBoostPct: m.photonicBoostPct,
          incubationLagMs: m.incubationLagMs,
          peakRateNmPerS: m.peakRateNmPerS,
          notes:
            pW === 4.35 && photonic
              ? 'Nominal Boyd & Micheli (1987) (Paper: 16.5 nm)'
              : 'Thermal vs Photonic separation',
        });
      }
    }
    return rows;
  }

  if (paper.id === 'val_young_tiller') {
    for (const orient of ['111', '100'] as const) {
      for (const photonic of [true, false]) {
        for (const pW of [3.5, 3.95]) {
          const cfg: SimulationConfig = {
            ...paper.benchmarkConfig,
            powerW: pW,
            orientation: orient,
            enablePhotonic: photonic,
          };
          const pde = solveReferencePDE(cfg, 20, 16, 10);
          const m = computePdeManuscriptMetrics(cfg, pde);
          rows.push({
            regimeLabel: `514nm · <${orient}> · P=${pW}W · Photonic ${photonic ? 'ON' : 'OFF'}`,
            wavelengthNm: 514,
            powerW: pW,
            spotRadiusUm: cfg.spotRadiusUm,
            tSubK: cfg.tSubK,
            durationOrDwell: `${cfg.exposureS} s`,
            orientation: `<${orient}>`,
            photonicMode: photonic ? 'ON' : 'OFF',
            peakTempK: pde.tMaxK,
            meltMarginK: Number(m.meltMarginK.toFixed(1)),
            pdeOxideNm: pde.xOxMaxNm,
            pinnOrAltOxideNm: pde.oxideThicknessFinalNm[pde.nr - 1],
            selectivityRatio: pde.selectivityRatio.toFixed(2),
            fwhmUm: m.fwhmUm,
            photonicBoostPct: m.photonicBoostPct,
            incubationLagMs: m.incubationLagMs,
            peakRateNmPerS: m.peakRateNmPerS,
            notes:
              orient === '111' && photonic && pW === 3.95
                ? 'Nominal Young & Tiller (1987) (Paper: 22.0 nm)'
                : 'Crystal + Photon flux regime',
          });
        }
      }
    }
    return rows;
  }

  // Dasgupta et al. (2023) 355 nm UV TOPCon process window: power x scan speed
  const scanRegimes = [
    { speedMmS: 200, expS: 0.001 },
    { speedMmS: 400, expS: 0.0005 },
    { speedMmS: 800, expS: 0.00025 },
  ];
  for (const sr of scanRegimes) {
    for (const pW of [2.5, 3.5, 3.75, 4.2]) {
      const cfg: SimulationConfig = {
        ...paper.benchmarkConfig,
        powerW: pW,
        exposureS: sr.expS,
      };
      const pde = solveReferencePDE(cfg, 20, 16, 10);
      const m = computePdeManuscriptMetrics(cfg, pde);
      rows.push({
        regimeLabel: `355nm UV · v=${sr.speedMmS}mm/s · P=${pW}W`,
        wavelengthNm: 355,
        powerW: pW,
        spotRadiusUm: cfg.spotRadiusUm,
        tSubK: cfg.tSubK,
        durationOrDwell: `${(sr.expS * 1e3).toFixed(2)} ms (${sr.speedMmS} mm/s)`,
        orientation: 'poly-Si TOPCon (Ho-Plummer)',
        photonicMode: 'ON (3.49 eV IPE)',
        peakTempK: pde.tMaxK,
        meltMarginK: Number(m.meltMarginK.toFixed(1)),
        pdeOxideNm: pde.xOxMaxNm,
        pinnOrAltOxideNm: pde.oxideThicknessFinalNm[pde.nr - 1],
        selectivityRatio: pde.selectivityRatio.toFixed(2),
        fwhmUm: m.fwhmUm,
        photonicBoostPct: m.photonicBoostPct,
        incubationLagMs: m.incubationLagMs,
        peakRateNmPerS: m.peakRateNmPerS,
        notes:
          sr.speedMmS === 400 && pW === 3.75
            ? 'Nominal Dasgupta (2023) CW-equiv (Paper pulsed: 2.8 nm)'
            : 'TOPCon process window sweep',
      });
    }
  }
  // Remediated Pulsed Q-Switched + Cleanroom Humidity TOPCon comparison regimes (Jensen spike + H2O)
  for (const rem of [
    {
      label: '355nm UV · Pulsed 30ns/1.5MHz · P=3.75W (Dry)',
      cfg: { ...paper.benchmarkConfig, pulseMode: 'pulsed_ns' as const, pulseDurationNs: 30, pulseRepKhz: 1500 },
      note: 'Duhamel-Jensen intra-pulse thermal spike integration (Dry O2)',
    },
    {
      label: '355nm UV · Pulsed 30ns/1.5MHz + 2% H2O · P=3.75W',
      cfg: {
        ...paper.benchmarkConfig,
        pulseMode: 'pulsed_ns' as const,
        pulseDurationNs: 30,
        pulseRepKhz: 1500,
        pH2OAtm: 0.02,
      },
      note: 'Full Remediated Pulsed UV + Cleanroom ambient moisture (Paper exp: 2.80 nm)',
    },
  ]) {
    const pde = solveReferencePDE(rem.cfg, 20, 16, 10);
    const m = computePdeManuscriptMetrics(rem.cfg, pde);
    rows.push({
      regimeLabel: rem.label,
      wavelengthNm: 355,
      powerW: rem.cfg.powerW,
      spotRadiusUm: rem.cfg.spotRadiusUm,
      tSubK: rem.cfg.tSubK,
      durationOrDwell: '0.50 ms (Pulsed 30ns)',
      orientation: 'poly-Si TOPCon (Ho-Plummer)',
      photonicMode: 'ON (3.49 eV IPE + Jensen)',
      peakTempK: pde.tMaxK,
      meltMarginK: Number(m.meltMarginK.toFixed(1)),
      pdeOxideNm: pde.xOxMaxNm,
      pinnOrAltOxideNm: pde.oxideThicknessFinalNm[pde.nr - 1],
      selectivityRatio: pde.selectivityRatio.toFixed(2),
      fwhmUm: m.fwhmUm,
      photonicBoostPct: m.photonicBoostPct,
      incubationLagMs: m.incubationLagMs,
      peakRateNmPerS: m.peakRateNmPerS,
      notes: rem.note,
    });
  }
  return rows;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a standalone 2-panel Side-by-Side SVG figure comparing the published paper regime (left)
 * against SiOx-PINN PDE + PINN simulation results (right), suitable for both web rendering & PNG export.
 */
export function buildSideBySideFigureSvg(comp: PaperSideBySideComparison): string {
  const W = 980;
  const H = 395;
  const { paper, points } = comp;

  const ysAll = points.flatMap((p) =>
    [p.paperY, p.pdeY, p.pinnY, p.baselineY].filter((v): v is number => typeof v === 'number')
  );
  const yMin = Math.max(0, Math.min(...ysAll) * 0.88);
  const yMax = Math.max(yMin + 0.5, Math.max(...ysAll) * 1.12);
  const xMin = points[0]?.x ?? 0;
  const xMax = Math.max(xMin + 1e-6, points[points.length - 1]?.x ?? 1);

  const panels = [
    { x0: 20, title: `A. Paper Baseline: ${paper.authors} (${paper.year})`, kind: 'paper' as const },
    { x0: 500, title: `B. SiOx-PINN Model vs Paper (${paper.year})`, kind: 'model' as const },
  ];

  const boxW = 460;
  const boxH = 290;
  const boxY = 58;
  const padL = 54;
  const padR = 20;
  const padT = 32;
  const padB = 42;
  const plotW = boxW - padL - padR;
  const plotH = boxH - padT - padB;

  const mapX = (panelX0: number, xVal: number) =>
    panelX0 + padL + ((xVal - xMin) / (xMax - xMin)) * plotW;
  const mapY = (yVal: number) =>
    boxY + padT + plotH - ((yVal - yMin) / (yMax - yMin)) * plotH;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="background:#ffffff;font-family:'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;">`;

  // Outer header
  svg += `<rect x="0" y="0" width="${W}" height="46" fill="#0f172a"/>`;
  svg += `<text x="20" y="20" fill="#f8fafc" font-size="13" font-weight="700">${escapeXml(paper.authors)} (${paper.year}) — ${escapeXml(paper.journal)}</text>`;
  svg += `<text x="20" y="37" fill="#94a3b8" font-size="11">${escapeXml(paper.reportedCondition)}</text>`;
  svg += `<text x="${W - 20}" y="29" text-anchor="end" fill="#22d3ee" font-size="11" font-weight="700">Peak Ref: ${comp.peakPaperNm.toFixed(1)} nm | PDE: ${comp.peakPdeNm.toFixed(2)} nm | PINN: ${comp.peakPinnNm.toFixed(2)} nm</text>`;

  for (const panel of panels) {
    svg += `<rect x="${panel.x0}" y="${boxY}" width="${boxW}" height="${boxH}" rx="6" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>`;
    svg += `<text x="${panel.x0 + 12}" y="${boxY + 20}" fill="#0f172a" font-size="11.5" font-weight="700">${escapeXml(panel.title)}</text>`;

    // Gridlines & Y labels
    for (let g = 0; g <= 4; g++) {
      const f = g / 4;
      const py = boxY + padT + f * plotH;
      const yVal = yMax - f * (yMax - yMin);
      svg += `<line x1="${panel.x0 + padL}" y1="${py.toFixed(1)}" x2="${panel.x0 + boxW - padR}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${panel.x0 + padL - 6}" y="${(py + 3).toFixed(1)}" text-anchor="end" fill="#475569" font-size="9.5">${yVal.toFixed(1)}</text>`;
    }

    // X ticks
    for (let g = 0; g <= 4; g++) {
      const f = g / 4;
      const xVal = xMin + f * (xMax - xMin);
      const px = mapX(panel.x0, xVal);
      svg += `<text x="${px.toFixed(1)}" y="${boxY + boxH - 22}" text-anchor="middle" fill="#475569" font-size="9.5">${xVal < 0.01 ? xVal.toFixed(3) : xVal.toFixed(1)}</text>`;
    }

    // Axis captions
    svg += `<text x="${panel.x0 + padL + plotW / 2}" y="${boxY + boxH - 7}" text-anchor="middle" fill="#334155" font-size="10" font-weight="600">${escapeXml(paper.comparisonFigure.xLabel)}</text>`;
    svg += `<text x="${panel.x0 + 14}" y="${boxY + padT + plotH / 2}" text-anchor="middle" transform="rotate(-90 ${panel.x0 + 14} ${boxY + padT + plotH / 2})" fill="#334155" font-size="10" font-weight="600">${escapeXml(paper.comparisonFigure.yLabel)}</text>`;

    const paperPath = points
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${mapX(panel.x0, pt.x).toFixed(1)},${mapY(pt.paperY).toFixed(1)}`)
      .join(' ');

    if (panel.kind === 'paper') {
      svg += `<path d="${paperPath}" fill="none" stroke="#059669" stroke-width="2.5"/>`;
      for (const pt of points) {
        svg += `<circle cx="${mapX(panel.x0, pt.x).toFixed(1)}" cy="${mapY(pt.paperY).toFixed(1)}" r="3.8" fill="#10b981" stroke="#ffffff" stroke-width="1"/>`;
      }
      svg += `<rect x="${panel.x0 + boxW - 190}" y="${boxY + 34}" width="176" height="24" rx="4" fill="#ecfdf5" stroke="#a7f3d0"/>`;
      svg += `<text x="${panel.x0 + boxW - 102}" y="${boxY + 50}" text-anchor="middle" fill="#065f46" font-size="9.5" font-weight="700">${escapeXml(paper.comparisonFigure.paperSeriesLabel)}</text>`;
    } else {
      // Optional physical baseline
      if (points.some((p) => p.baselineY !== undefined)) {
        const basePath = points
          .map((pt, i) => `${i === 0 ? 'M' : 'L'}${mapX(panel.x0, pt.x).toFixed(1)},${mapY(pt.baselineY ?? pt.pdeY).toFixed(1)}`)
          .join(' ');
        svg += `<path d="${basePath}" fill="none" stroke="#64748b" stroke-width="1.5" stroke-dasharray="3 3"/>`;
      }
      // Paper ref dashed
      svg += `<path d="${paperPath}" fill="none" stroke="#059669" stroke-width="2.0" stroke-dasharray="6 3"/>`;
      for (const pt of points) {
        svg += `<circle cx="${mapX(panel.x0, pt.x).toFixed(1)}" cy="${mapY(pt.paperY).toFixed(1)}" r="3.0" fill="#10b981" stroke="#ffffff" stroke-width="0.9"/>`;
      }
      // PDE curve
      const pdePath = points
        .map((pt, i) => `${i === 0 ? 'M' : 'L'}${mapX(panel.x0, pt.x).toFixed(1)},${mapY(pt.pdeY).toFixed(1)}`)
        .join(' ');
      svg += `<path d="${pdePath}" fill="none" stroke="#d97706" stroke-width="2.5"/>`;

      // PINN curve
      const pinnPath = points
        .map((pt, i) => `${i === 0 ? 'M' : 'L'}${mapX(panel.x0, pt.x).toFixed(1)},${mapY(pt.pinnY).toFixed(1)}`)
        .join(' ');
      svg += `<path d="${pinnPath}" fill="none" stroke="#0891b2" stroke-width="2.2" stroke-dasharray="5 3"/>`;

      // Legend box
      svg += `<rect x="${panel.x0 + boxW - 210}" y="${boxY + 34}" width="196" height="${comp.baselineLabel ? 62 : 48}" rx="4" fill="#ffffff" stroke="#cbd5e1"/>`;
      svg += `<line x1="${panel.x0 + boxW - 202}" y1="${boxY + 46}" x2="${panel.x0 + boxW - 182}" y2="${boxY + 46}" stroke="#059669" stroke-width="2" stroke-dasharray="4 2"/>`;
      svg += `<text x="${panel.x0 + boxW - 176}" y="${boxY + 49}" fill="#065f46" font-size="9">Paper Ref</text>`;
      svg += `<line x1="${panel.x0 + boxW - 202}" y1="${boxY + 60}" x2="${panel.x0 + boxW - 182}" y2="${boxY + 60}" stroke="#d97706" stroke-width="2.4"/>`;
      svg += `<text x="${panel.x0 + boxW - 176}" y="${boxY + 63}" fill="#92400e" font-size="9">2D PDE (RMSE ${comp.rmsePdeNm.toFixed(2)} nm)</text>`;
      svg += `<line x1="${panel.x0 + boxW - 202}" y1="${boxY + 74}" x2="${panel.x0 + boxW - 182}" y2="${boxY + 74}" stroke="#0891b2" stroke-width="2" stroke-dasharray="4 2"/>`;
      svg += `<text x="${panel.x0 + boxW - 176}" y="${boxY + 77}" fill="#0e7490" font-size="9">PINN (RMSE ${comp.rmsePinnNm.toFixed(2)} nm)</text>`;
      if (comp.baselineLabel) {
        svg += `<line x1="${panel.x0 + boxW - 202}" y1="${boxY + 88}" x2="${panel.x0 + boxW - 182}" y2="${boxY + 88}" stroke="#64748b" stroke-width="1.5" stroke-dasharray="2 2"/>`;
        svg += `<text x="${panel.x0 + boxW - 176}" y="${boxY + 91}" fill="#475569" font-size="8.5">${escapeXml(comp.baselineLabel)}</text>`;
      }
    }
  }

  // Footer parameter telemetry bar
  const paramTokens = Object.entries(paper.detailedParameters)
    .slice(0, 6)
    .map(([k, v]) => `${k}=${v}`)
    .join(' · ');
  svg += `<rect x="20" y="356" width="940" height="28" rx="4" fill="#f1f5f9" stroke="#e2e8f0"/>`;
  svg += `<text x="30" y="374" fill="#334155" font-size="9.5">Params: ${escapeXml(paramTokens)}</text>`;
  svg += `<text x="950" y="374" text-anchor="end" fill="#0f172a" font-size="10" font-weight="700">Peak Rel Err: ${comp.peakRelErrPct.toFixed(1)}%</text>`;

  svg += `</svg>`;
  return svg;
}
