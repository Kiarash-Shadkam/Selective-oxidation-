import {
  RHO_SI,
  SimulationConfig,
  T_MELT_SI,
  cpSilicon,
  estimateNanosecondPulseSpikeK,
  kSilicon,
  opticalProperties,
  oxidationRateNmPerS,
} from './siliconPhysics';

export type GuardSeverity = 'ok' | 'warning' | 'error';

export interface ParameterIssue {
  id: string;
  field: keyof SimulationConfig | 'timeStepS' | 'learningRate' | 'epsCausal';
  labelFa: string;
  severity: 'warning' | 'error';
  currentValueStr: string;
  allowedRangeFa: string;
  reasonFa: string;
  recommendedFix?: Partial<SimulationConfig> & {
    timeStepS?: number;
    learningRate?: number;
    epsCausal?: number;
  };
}

export interface ParameterGuardReport {
  status: GuardSeverity;
  canRunSolver: boolean;
  issues: ParameterIssue[];
  estimatedSteadyPeakK: number;
  estimatedDiffusivityM2S: number;
  thermalTimeConstantS: number;
  computedNSteps: number;
  suggestedDtRangeS: [number, number];
}

/**
 * Estimates Kirchhoff steady-state peak temperature [K] for a Gaussian laser beam
 * with Glassbrenner-Slack conductivity k(T) = 150 * (T / 300)^(-1.33).
 */
export function estimateKirchhoffPeakK(cfg: SimulationConfig): number {
  const { reflectivity } = opticalProperties(cfg.tSubK, cfg.wavelengthNm);
  const pAbs = (1.0 - reflectivity) * Math.max(0, cfg.powerW);
  const w0M = Math.max(1e-6, cfg.spotRadiusUm * 1e-6);
  const deltaTheta = pAbs / (2.0 * Math.sqrt(Math.PI) * w0M);

  const gamma = 1.33;
  const k300 = 150.0;
  const T0 = 300.0;
  // Kirchhoff integral from T_sub: theta(T) - theta(T_sub) = deltaTheta
  const cSub = Math.pow(Math.max(250, cfg.tSubK) / T0, 1.0 - gamma);
  const term = cSub - (deltaTheta * (gamma - 1.0)) / (k300 * T0);
  if (term <= 0.04) {
    return T_MELT_SI + 400.0; // well above melting point
  }
  const tSteady = T0 * Math.pow(term, 1.0 / (1.0 - gamma));
  // Transient attenuation if pulse/dwell is shorter than ~2*tau_th
  const D = kSilicon(cfg.tSubK) / (RHO_SI * cpSilicon(cfg.tSubK));
  const tauTh = (w0M * w0M) / (4.0 * Math.max(1e-7, D));
  const transientFactor = 1.0 - Math.exp(-Math.sqrt(Math.max(0, cfg.exposureS) / Math.max(1e-9, tauTh)));
  return cfg.tSubK + (tSteady - cfg.tSubK) * Math.min(1.0, Math.max(0.1, transientFactor * 1.15));
}

export function validateSimulationParameters(
  cfg: SimulationConfig,
  timeStepS: number,
  pinnOpts?: { learningRate: number; epsCausal: number }
): ParameterGuardReport {
  const issues: ParameterIssue[] = [];

  const cpSub = cpSilicon(Math.min(Math.max(cfg.tSubK || 300, 298), T_MELT_SI));
  const kSub = kSilicon(Math.min(Math.max(cfg.tSubK || 300, 250), T_MELT_SI));
  const D = kSub / (RHO_SI * cpSub);
  const w0M = Math.max(1e-6, (cfg.spotRadiusUm || 35) * 1e-6);
  const tauTh = (w0M * w0M) / (4.0 * D);

  const dtMin = Math.max(1e-7, cfg.exposureS / 2000);
  const dtMax = Math.max(dtMin, cfg.exposureS / 8);
  const computedNSteps =
    Number.isFinite(timeStepS) && timeStepS > 0 && Number.isFinite(cfg.exposureS) && cfg.exposureS > 0
      ? Math.round(cfg.exposureS / timeStepS)
      : 0;

  const estPeak = estimateKirchhoffPeakK(cfg);

  // 1. Laser Power P
  const powerOutOfBounds = !Number.isFinite(cfg.powerW) || cfg.powerW < 0.2 || cfg.powerW > 35.0;
  if (powerOutOfBounds) {
    issues.push({
      id: 'err_power_bounds',
      field: 'powerW',
      labelFa: 'توان لیزر (P)',
      severity: 'error',
      currentValueStr: `${cfg.powerW} W`,
      allowedRangeFa: '0.2 W – 35.0 W',
      reasonFa:
        'توان خارج از بازه فیزیکی اکسیداسیون غیرذوبی سیلیکون است؛ توان منفی یا بیش‌ازحد بالا موجب واگرایی معادله انرژی یا تبخیر پلاسمایی می‌شود.',
      recommendedFix: { powerW: !Number.isFinite(cfg.powerW) || cfg.powerW < 0.2 ? 2.5 : 4.35 },
    });
  } else if (estPeak >= T_MELT_SI) {
    const safePower = Number(
      (cfg.powerW * ((T_MELT_SI - 120 - cfg.tSubK) / Math.max(100, estPeak - cfg.tSubK))).toFixed(2)
    );
    issues.push({
      id: 'warn_melt_threshold',
      field: 'powerW',
      labelFa: 'آستانه ذوب سیلیکون (1687 K)',
      severity: 'warning',
      currentValueStr: `T_est ≈ ${Math.min(2600, estPeak).toFixed(0)} K`,
      allowedRangeFa: `T_max < 1687 K (توان پیشنهادی ≤ ${Math.max(0.5, safePower)} W)`,
      reasonFa:
        'چگالی شار لیزر دما را به نقطه ذوب سیلیکون (1687 K) می‌رساند؛ در رژیم ذوب، معادله حالت‌جامد Deal-Grove دیگر معتبر نیست و پروفیل اکسید تخت می‌شود.',
      recommendedFix: { powerW: Math.max(0.8, safePower) },
    });
  }

  // 2. Spot Radius w0
  if (!Number.isFinite(cfg.spotRadiusUm) || cfg.spotRadiusUm < 8 || cfg.spotRadiusUm > 120) {
    issues.push({
      id: 'err_spot_bounds',
      field: 'spotRadiusUm',
      labelFa: 'شعاع پرتو گاوسی (w₀)',
      severity: 'error',
      currentValueStr: `${cfg.spotRadiusUm} µm`,
      allowedRangeFa: '8 µm تا 120 µm',
      reasonFa:
        'شعاع کوچکتر از 8 µm گرادیان شعاعی تندتر از تفکیک‌پذیری مش مرجع ایجاد می‌کند و شعاع بزرگتر از 120 µm از مرز دامنه R_max خارج می‌شود.',
      recommendedFix: { spotRadiusUm: Math.min(100, Math.max(15, Number.isFinite(cfg.spotRadiusUm) ? cfg.spotRadiusUm : 35)) },
    });
  } else if (cfg.spotRadiusUm > 0.45 * cfg.rMaxUm) {
    issues.push({
      id: 'warn_domain_truncation',
      field: 'spotRadiusUm',
      labelFa: 'نسبت لکه به دامنه شعاعی (w₀ / R_max)',
      severity: 'warning',
      currentValueStr: `${cfg.spotRadiusUm} / ${cfg.rMaxUm} µm`,
      allowedRangeFa: `w₀ ≤ ${(0.45 * cfg.rMaxUm).toFixed(0)} µm`,
      reasonFa:
        'وقتی w₀ > 0.45 R_max باشد، شرط مرزی دمای ثابت دور (T = T_sub) به اشتباه گرمای پرتو را جذب کرده و دما را کمتر از واقعیت نشان می‌دهد.',
      recommendedFix: { rMaxUm: Math.min(600, Math.round(cfg.spotRadiusUm * 3.5)) },
    });
  }

  // 3. Exposure Time & Wavelength Consistency
  if (!Number.isFinite(cfg.exposureS) || cfg.exposureS < 1e-5 || cfg.exposureS > 10.0) {
    issues.push({
      id: 'err_exposure_bounds',
      field: 'exposureS',
      labelFa: 'زمان تابش کل (t_exp)',
      severity: 'error',
      currentValueStr: `${cfg.exposureS} s`,
      allowedRangeFa: '10 µs (1e-5 s) تا 10.0 s',
      reasonFa:
        'زمان تابش خارج از بازه معتبر عددی است و باعث خطای تقسیم بر صفر یا واگرایی زمان‌گام در حل‌گر گذرا و PINN می‌شود.',
      recommendedFix: { exposureS: cfg.wavelengthNm <= 400 ? 0.0005 : 0.45 },
    });
  } else if (cfg.wavelengthNm <= 400 && cfg.exposureS > 0.005) {
    issues.push({
      id: 'warn_uv_long_exposure',
      field: 'exposureS',
      labelFa: 'رژیم تابش فرابنفش ۳۵۵ نانومتر',
      severity: 'warning',
      currentValueStr: `${(cfg.exposureS * 1e3).toFixed(1)} ms`,
      allowedRangeFa: '20 µs تا 5 ms (برای اسکن/پالس UV)',
      reasonFa:
        'در مقالات اکسیداسیون UV (مانند Dasgupta 2023)، زمان مکث موثر اسکن لیزر زیر چند میلی‌ثانیه است؛ زمان‌های طولانی‌تر باعث آسیب سطحی و ذوب شدید می‌شود.',
      recommendedFix: { exposureS: 0.0005, timeStepS: 0.000025 },
    });
  }

  // 4. Substrate Temperature T_sub
  if (!Number.isFinite(cfg.tSubK) || cfg.tSubK < 290 || cfg.tSubK > 1350) {
    issues.push({
      id: 'err_tsub_bounds',
      field: 'tSubK',
      labelFa: 'دمای پایه ویفر (T_sub)',
      severity: 'error',
      currentValueStr: `${cfg.tSubK} K`,
      allowedRangeFa: '290 K تا 1350 K',
      reasonFa:
        'دمای پایه زیر دمای اتاق یا نزدیک به نقطه ذوب سیلیکون (1687 K) مدل‌های Shomate Cp(T) و Glassbrenner k(T) را از محدوده کالیبراسیون خارج می‌کند.',
      recommendedFix: { tSubK: Math.min(1100, Math.max(300, Number.isFinite(cfg.tSubK) ? cfg.tSubK : 673.15)) },
    });
  } else if (cfg.tSubK > 1050) {
    issues.push({
      id: 'warn_selectivity_loss',
      field: 'tSubK',
      labelFa: 'افت انتخاب‌پذیری دمای پایه بالا',
      severity: 'warning',
      currentValueStr: `${cfg.tSubK.toFixed(0)} K`,
      allowedRangeFa: '300 K تا 1050 K برای انتخاب‌پذیری بالا',
      reasonFa:
        'در دمای پایه بالای 1050 K، نواحی خارج از پرتو لیزر نیز دچار اکسیداسیون پس‌زمینه قابل‌توجه می‌شوند و نسبت انتخاب‌پذیری کاهش می‌یابد.',
    });
  } else if (cfg.wavelengthNm >= 5000 && cfg.tSubK < 673) {
    issues.push({
      id: 'warn_co2_preheat',
      field: 'tSubK',
      labelFa: 'پیش‌گرمایش لازم برای لیزر CO₂ ۱۰٫۶ µm',
      severity: 'warning',
      currentValueStr: `${cfg.tSubK.toFixed(0)} K`,
      allowedRangeFa: '673 K تا 950 K (پیش‌گرمایش ویفر)',
      reasonFa:
        'طبق Boyd & Wilson (1982)، در طول موج ۱۰٫۶ میکرومتر (hν < E_g) سیلیکون سرد تقریباً شفاف است؛ پیش‌گرمایش بالای ~673 K برای فعال‌شدن جذب حامل‌های آزاد و جلوگیری از دوشاخه‌شدن ناگهانی دما ضروری است.',
      recommendedFix: { tSubK: 853.15 },
    });
  }

  // 5. Oxygen Partial Pressure pO2
  if (!Number.isFinite(cfg.pO2Atm) || cfg.pO2Atm < 0.05 || cfg.pO2Atm > 5.0) {
    issues.push({
      id: 'err_po2_bounds',
      field: 'pO2Atm',
      labelFa: 'فشار جزئی اکسیژن (p_O₂)',
      severity: 'error',
      currentValueStr: `${cfg.pO2Atm} atm`,
      allowedRangeFa: '0.05 atm تا 5.0 atm',
      reasonFa:
        'مدل Deal-Grove و Massoud بر اساس قانون هنری خطی در بازه فشار خشک 0.05 تا 5 اتمسفر اعتبارسنجی شده است.',
      recommendedFix: { pO2Atm: Math.min(5.0, Math.max(0.1, Number.isFinite(cfg.pO2Atm) ? cfg.pO2Atm : 1.0)) },
    });
  }

  // 5b. Water Vapor Partial Pressure p_H2O (Cleanroom moisture / wet oxidation)
  const pH2O = cfg.pH2OAtm ?? 0;
  if (!Number.isFinite(pH2O) || pH2O < 0 || pH2O > 1.5) {
    issues.push({
      id: 'err_ph2o_bounds',
      field: 'pH2OAtm',
      labelFa: 'فشار بخار آب محیطی (p_H₂O)',
      severity: 'error',
      currentValueStr: `${pH2O} atm`,
      allowedRangeFa: '0.0 atm (خشک) تا 1.5 atm (بخار)',
      reasonFa: 'فشار بخار آب منفی یا بیش از حد مجاز با معادله موازی تر/خشک Deal-Grove سازگار نیست.',
      recommendedFix: { pH2OAtm: 0.02 },
    });
  }

  // 5c. Nanosecond Pulsed Sub-Pulse Peak Melt Check
  if (cfg.pulseMode === 'pulsed_ns' && !powerOutOfBounds) {
    const w0MVal = cfg.spotRadiusUm * 1e-6;
    const iAvg = (2.0 * Math.max(0.2, cfg.powerW)) / (Math.PI * w0MVal * w0MVal);
    const spike = estimateNanosecondPulseSpikeK({
      Tbase: Math.min(T_MELT_SI, Math.max(cfg.tSubK, estPeak)),
      iAvgWm2: iAvg,
      wavelengthNm: cfg.wavelengthNm,
      orientation: cfg.orientation,
      pulseDurationNs: cfg.pulseDurationNs ?? 30,
      pulseRepKhz: cfg.pulseRepKhz ?? 1500,
      enableEnthalpyMelt: cfg.enableEnthalpyMelt,
    });
    const peakInstantK = Math.min(T_MELT_SI, estPeak) + spike.deltaTSpikeK;
    if (peakInstantK > T_MELT_SI && !cfg.enableEnthalpyMelt) {
      issues.push({
        id: 'warn_pulse_micro_melt',
        field: 'pulseDurationNs',
        labelFa: 'اوج لحظه‌ای پالس نانوثانیه‌ای',
        severity: 'warning',
        currentValueStr: `ΔT_pulse ≈ +${spike.deltaTSpikeK.toFixed(0)} K`,
        allowedRangeFa: 'بافر آنتالپی ذوب یا افزایش بسامد تکرار پالس (f_rep)',
        reasonFa:
          'در این عرض پالس و نرخ تکرار، قله لحظه‌ای پالس به دمای ذوب سطحی می‌رسد؛ برای مدل‌سازی دقیق‌تر ناحیه گذار، بافر آنتالپی ذوب را فعال کنید یا نرخ تکرار پالس را افزایش دهید.',
        recommendedFix: { enableEnthalpyMelt: true },
      });
    }
  }

  // 6. Native Oxide x_native
  if (!Number.isFinite(cfg.xNativeNm) || cfg.xNativeNm < 0 || cfg.xNativeNm > 50) {
    issues.push({
      id: 'err_native_ox',
      field: 'xNativeNm',
      labelFa: 'ضخامت اکسید بومی (x_native)',
      severity: 'error',
      currentValueStr: `${cfg.xNativeNm} nm`,
      allowedRangeFa: '0.0 nm تا 50.0 nm',
      reasonFa: 'ضخامت منفی یا غیرفیزیکی باعث واگرایی جمله خطی-سهموی Deal-Grove می‌شود.',
      recommendedFix: { xNativeNm: 1.5 },
    });
  }

  // 7. Time-Step dt Control (Transient Solver Guard)
  if (!Number.isFinite(timeStepS) || timeStepS <= 0 || timeStepS > cfg.exposureS) {
    issues.push({
      id: 'err_dt_bounds',
      field: 'timeStepS',
      labelFa: 'گام زمانی (Δt)',
      severity: 'error',
      currentValueStr: `${timeStepS} s`,
      allowedRangeFa: `${(dtMin * 1e3).toFixed(4)} ms تا ${(dtMax * 1e3).toFixed(3)} ms`,
      reasonFa:
        'گام زمانی باید اکیداً بزرگتر از صفر و کوچکتر از زمان تابش کل باشد تا انتگرال‌گیری گذرای دما و اکسید واگرا نشود.',
      recommendedFix: { timeStepS: cfg.exposureS / 40 },
    });
  } else if (computedNSteps < 6 || computedNSteps > 2400) {
    issues.push({
      id: 'err_nsteps_bounds',
      field: 'timeStepS',
      labelFa: 'تعداد گام‌های زمانی (N_t = t_exp / Δt)',
      severity: 'error',
      currentValueStr: `${computedNSteps} گام`,
      allowedRangeFa: '6 تا 2400 گام زمانی',
      reasonFa:
        computedNSteps < 6
          ? 'تعداد گام زمانی کمتر از 6 خطای برش زمانی بزرگی در رشد نمایی اکسید ایجاد می‌کند.'
          : 'تعداد گام زمانی بیش از 2400 بار محاسباتی بیش‌ازحد در مرورگر ایجاد می‌کند.',
      recommendedFix: { timeStepS: cfg.exposureS / 45 },
    });
  } else {
    // Check oxidation RK2 step stiffness at peak estimated temperature
    const checkT = Math.min(T_MELT_SI, Math.max(cfg.tSubK, estPeak));
    const w0MVal = cfg.spotRadiusUm * 1e-6;
    const i0 = (2.0 * Math.max(0.2, cfg.powerW)) / (Math.PI * w0MVal * w0MVal);
    const maxRate = oxidationRateNmPerS({
      Tsurface: checkT,
      xOxNm: Math.max(0.5, cfg.xNativeNm),
      iSurfaceWm2: i0,
      wavelengthNm: cfg.wavelengthNm,
      pO2Atm: cfg.pO2Atm,
      orientation: cfg.orientation,
      enableMassoud: cfg.enableMassoud,
      enablePhotonic: cfg.enablePhotonic,
      pH2OAtm: cfg.pH2OAtm,
      pulseMode: cfg.pulseMode,
      pulseDurationNs: cfg.pulseDurationNs,
      pulseRepKhz: cfg.pulseRepKhz,
      enableEnthalpyMelt: cfg.enableEnthalpyMelt,
    });
    if (!powerOutOfBounds && maxRate * timeStepS > 1.2) {
      issues.push({
        id: 'warn_ox_rk2_stiff',
        field: 'timeStepS',
        labelFa: 'سختی گام زمانی در سینتیک رشد اکسید',
        severity: 'warning',
        currentValueStr: `${(maxRate * timeStepS).toFixed(2)} nm/step`,
        allowedRangeFa: `Δt ≤ ${((0.8 / maxRate) * 1e3).toFixed(2)} ms`,
        reasonFa:
          'در این دما و توان، ضخامت اکسید در یک گام زمانی بیش از 1.2 nm تغییر می‌کند و ممکن است ناحیه نازک Massoud (L₁ = 1 nm) به‌درستی تفکیک نشود. گام زمانی Δt را کوچک‌تر کنید.',
        recommendedFix: { timeStepS: Math.max(dtMin, 0.5 / maxRate) },
      });
    } else if (timeStepS > 0.6 * tauTh && cfg.exposureS < 8 * tauTh) {
      issues.push({
        id: 'warn_dt_transient',
        field: 'timeStepS',
        labelFa: 'تفکیک‌زمانی پاسخ گذرای گرمایی',
        severity: 'warning',
        currentValueStr: `Δt / τ_th = ${(timeStepS / tauTh).toFixed(2)}`,
        allowedRangeFa: `Δt ≤ ${(0.5 * tauTh * 1e3).toFixed(3)} ms`,
        reasonFa:
          'گام زمانی نسبت به ثابت زمانی نفوذ گرمایی (τ_th = w₀² / 4D) درشت است و شیب صعود اولیه T(t) را هموار می‌کند.',
      });
    }
  }

  // 8. PINN Optimizer Stability Guard
  if (pinnOpts) {
    if (!Number.isFinite(pinnOpts.learningRate) || pinnOpts.learningRate < 1e-4 || pinnOpts.learningRate > 0.025) {
      issues.push({
        id: 'err_pinn_lr',
        field: 'learningRate',
        labelFa: 'نرخ یادگیری PINN (lr)',
        severity: 'error',
        currentValueStr: `${pinnOpts.learningRate}`,
        allowedRangeFa: '0.0001 تا 0.020',
        reasonFa:
          'نرخ یادگیری بالاتر از 0.025 روی مشتقات مرتبه دوم Jet باعث نوسان شدید گرادیان LRA و واگرایی شبکه PINN می‌شود.',
        recommendedFix: { learningRate: 0.005 },
      });
    }
    if (!Number.isFinite(pinnOpts.epsCausal) || pinnOpts.epsCausal < 0.05 || pinnOpts.epsCausal > 5.0) {
      issues.push({
        id: 'warn_pinn_causal_eps',
        field: 'epsCausal',
        labelFa: 'ضریب علیت زمانی (ε_causal)',
        severity: 'warning',
        currentValueStr: `${pinnOpts.epsCausal}`,
        allowedRangeFa: '0.1 تا 4.0',
        reasonFa:
          'مقدار ε بیش‌ازحد بزرگ وزن نقاط زمانی پایانی t ≈ t_exp را کاملاً صفر کرده و مانع یادگیری پروفیل اکسید نهایی می‌شود.',
        recommendedFix: { epsCausal: 1.0 },
      });
    }
  }

  const hasError = issues.some((i) => i.severity === 'error');
  const hasWarning = issues.some((i) => i.severity === 'warning');

  return {
    status: hasError ? 'error' : hasWarning ? 'warning' : 'ok',
    canRunSolver: !hasError,
    issues,
    estimatedSteadyPeakK: estPeak,
    estimatedDiffusivityM2S: D,
    thermalTimeConstantS: tauTh,
    computedNSteps,
    suggestedDtRangeS: [dtMin, dtMax],
  };
}
