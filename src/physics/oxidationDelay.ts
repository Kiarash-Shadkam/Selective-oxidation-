import {
  H_PLANCK,
  C_LIGHT,
  Q_ELECTRON,
  SimulationConfig,
  oxidationRateNmPerS,
} from './siliconPhysics';
import { PdeReferenceSolution } from './pdeReferenceSolver';

export type OxidationStageId = 'incubation' | 'kinetic_burst' | 'diffusion_limited';

export interface OxidationDelayAnalysis {
  rateHistoryNmPerS: number[];
  tOnsetS: number;
  tOnsetTempK: number;
  tPeakRateS: number;
  peakRateNmPerS: number;
  tMidOxideS: number;
  incubationFractionPct: number;
  photonicContributionPct: number;
  photonEnergyEv: number;
  isAboveBandgap: boolean;
}

/**
 * Computes exact transient oxidation rate dx_ox/dt(0, t) across the PDE history
 * to quantify thermal incubation lag vs thin-film kinetic burst vs parabolic diffusion slowdown.
 */
export function analyzeOxidationDelay(
  cfg: SimulationConfig,
  sol: PdeReferenceSolution
): OxidationDelayAnalysis {
  const w0M = cfg.spotRadiusUm * 1e-6;
  const i0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);

  const n = Math.min(
    sol.tS.length,
    sol.centerTempHistoryK.length,
    sol.centerOxideHistoryNm.length
  );
  const rateHistoryNmPerS: number[] = [];
  let peakRateNmPerS = 0;
  let peakIdx = 0;

  for (let k = 0; k < n; k++) {
    const r = oxidationRateNmPerS({
      Tsurface: sol.centerTempHistoryK[k],
      xOxNm: sol.centerOxideHistoryNm[k],
      iSurfaceWm2: i0,
      wavelengthNm: cfg.wavelengthNm,
      pO2Atm: cfg.pO2Atm,
      orientation: cfg.orientation,
      enableMassoud: cfg.enableMassoud,
      enablePhotonic: cfg.enablePhotonic,
    });
    rateHistoryNmPerS.push(r);
    if (r > peakRateNmPerS) {
      peakRateNmPerS = r;
      peakIdx = k;
    }
  }

  // Incubation onset: first time rate reaches max(0.05 nm/s, 5% of peak rate)
  const threshold = Math.max(1e-4, peakRateNmPerS * 0.05);
  let onsetIdx = Math.max(0, n - 1);
  for (let k = 0; k < n; k++) {
    if (rateHistoryNmPerS[k] >= threshold) {
      onsetIdx = k;
      break;
    }
  }

  const finalOx = sol.centerOxideHistoryNm[n - 1] ?? cfg.xNativeNm;
  const halfTarget = cfg.xNativeNm + 0.5 * Math.max(0, finalOx - cfg.xNativeNm);
  let midIdx = Math.max(0, n - 1);
  for (let k = 0; k < n; k++) {
    if (sol.centerOxideHistoryNm[k] >= halfTarget) {
      midIdx = k;
      break;
    }
  }

  const hNuEv = (H_PLANCK * C_LIGHT) / (cfg.wavelengthNm * 1e-9) / Q_ELECTRON;
  const isAboveBandgap = hNuEv > 1.12;

  const peakTotal = rateHistoryNmPerS[peakIdx] || 0;
  const peakThermalOnly = oxidationRateNmPerS({
    Tsurface: sol.centerTempHistoryK[peakIdx] ?? cfg.tSubK,
    xOxNm: sol.centerOxideHistoryNm[peakIdx] ?? cfg.xNativeNm,
    iSurfaceWm2: i0,
    wavelengthNm: cfg.wavelengthNm,
    pO2Atm: cfg.pO2Atm,
    orientation: cfg.orientation,
    enableMassoud: cfg.enableMassoud,
    enablePhotonic: false,
  });

  const photonicContributionPct =
    cfg.enablePhotonic && peakTotal > 1e-12
      ? Math.max(0, ((peakTotal - peakThermalOnly) / peakTotal) * 100)
      : 0;

  const tOnsetS = sol.tS[onsetIdx] ?? 0;

  return {
    rateHistoryNmPerS,
    tOnsetS,
    tOnsetTempK: sol.centerTempHistoryK[onsetIdx] ?? cfg.tSubK,
    tPeakRateS: sol.tS[peakIdx] ?? 0,
    peakRateNmPerS,
    tMidOxideS: sol.tS[midIdx] ?? cfg.exposureS,
    incubationFractionPct: cfg.exposureS > 0 ? (tOnsetS / cfg.exposureS) * 100 : 0,
    photonicContributionPct,
    photonEnergyEv: hNuEv,
    isAboveBandgap,
  };
}

export function classifyOxidationStage(
  tS: number,
  currentOxNm: number,
  analysis: OxidationDelayAnalysis
): {
  id: OxidationStageId;
  titleFa: string;
  detailFa: string;
} {
  if (tS < analysis.tOnsetS || analysis.peakRateNmPerS < 1e-5) {
    return {
      id: 'incubation',
      titleFa: 'مرحله ۱: دوره کمون گرمایی (Thermal Incubation Lag)',
      detailFa:
        'فوتون‌ها جذب شده‌اند اما دما هنوز به آستانه فعال‌سازی آرنیوس (~950–1050 K) نرسیده است؛ بنابراین نرخ شکست پیوند Si–Si تقریباً صفر است و اکسید قابل‌توجهی شکل نمی‌گیرد.',
    };
  }
  if (tS <= Math.max(analysis.tPeakRateS * 1.15, analysis.tOnsetS) || currentOxNm < 10) {
    return {
      id: 'kinetic_burst',
      titleFa: 'مرحله ۲: اوج سینتیک سطح مشترک و اثر Massoud/فوتونیکی',
      detailFa:
        'دما از آستانه عبور کرده و لایه اکسید هنوز نازک است (<10 nm)؛ اکسیژن بی‌واسطه با فصل‌مشترک و حامل‌های برانگیخته واکنش می‌دهد و نرخ رشد dx_ox/dt به بیشینه خود می‌رسد.',
    };
  }
  return {
    id: 'diffusion_limited',
    titleFa: 'مرحله ۳: رژیم نفوذمحدود سهموی (Deal-Grove Diffusion-Limited)',
    detailFa:
      'با ضخیم‌شدن لایه SiO₂ روی سطح، مولکول‌های O₂ باید از سد اکسید عبور کنند؛ بنابراین با گذشت زمان نرخ لحظه‌ای رشد کاهش یافته و منحنی ضخامت حالت سهموی می‌گیرد.',
  };
}
