import { SimulationConfig } from '../physics/siliconPhysics';

export interface PaperReferencePoint {
  x: number;
  y: number;
  label?: string;
}

export interface LiteraturePreset {
  id: string;
  titleFa: string;
  citation: string;
  journalYear: string;
  summaryFa: string;
  publishedOutcomeFa: string;
  parameterDetailsFa: string;
  /** Published/reconstructed radial oxide thickness x_ox(r) at the preset's nominal experimental regime */
  paperRadialProfile: Array<{ rUm: number; oxideNm: number }>;
  config: SimulationConfig;
}

export interface SimulationMethodReview {
  id: string;
  methodNameFa: string;
  methodNameEn: string;
  keyPapers: string;
  governingFormFa: string;
  strengthsFa: string;
  limitationsFa: string;
  siliconSuitability: string;
}

export type ComparisonAxisKind = 'time_min' | 'time_s' | 'radius_um' | 'power_w';

export interface SiliconValidationPaper {
  id: string;
  categoryFolder: string;
  authors: string;
  year: number;
  journal: string;
  title: string;
  laserOrSource: string;
  substrate: string;
  keyFindingsFa: string;
  reportedOxideNm: number;
  reportedTempK: number;
  reportedCondition: string;
  detailedParameters: Record<string, string | number | boolean>;
  comparisonFigure: {
    axisKind: ComparisonAxisKind;
    figureTitleFa: string;
    xLabel: string;
    yLabel: string;
    paperSeriesLabel: string;
    paperPoints: PaperReferencePoint[];
  };
  benchmarkConfig: SimulationConfig;
}

export interface WeightingPaperRecommendation {
  id: string;
  methodFa: string;
  paper: string;
  equationLabel: string;
  roleInSelectiveOxidationFa: string;
}

export const LITERATURE_PRESETS: LiteraturePreset[] = [
  {
    id: 'boyd_micheli_1987',
    titleFa: 'بوید و میکلی (۱۹۸۷) — لیزر پیوسته Ar⁺ ۵۱۴ نانومتر',
    citation: 'I. W. Boyd & F. Micheli, Appl. Phys. Lett. 51(15), 1149–1151 (1987)',
    journalYear: 'Appl. Phys. Lett. · 1987',
    summaryFa:
      'اکسیداسیون موضعی ویفر سیلیکون تک‌بلور (100) در اتمسفر اکسیژن خشک با لیزر Ar⁺ در طول موج ۵۱۴٫۵ نانومتر، توان ۴٫۳۵ وات، شعاع لکه ۳۵ میکرومتر و زمان مکث ۰٫۴۵ ثانیه روی ویفر پیش‌گرم‌شده تا ۴۰۰ درجه سانتی‌گراد.',
    publishedOutcomeFa: 'رشد اکسید موضعی ~۱۶٫۵ نانومتر در مرکز پرتو با پروفیل گاوسی متمرکز در ناحیه w₀',
    parameterDetailsFa:
      'λ = 514.5 nm CW · P = 4.35 W · w₀ = 35 µm · t_exp = 0.45 s · T_sub = 673.15 K (400 °C) · p_O₂ = 1.0 atm · <100> · x_native = 1.5 nm',
    paperRadialProfile: [
      { rUm: 0, oxideNm: 16.5 },
      { rUm: 10, oxideNm: 14.3 },
      { rUm: 20, oxideNm: 9.8 },
      { rUm: 30, oxideNm: 5.4 },
      { rUm: 35, oxideNm: 3.9 },
      { rUm: 45, oxideNm: 2.3 },
      { rUm: 60, oxideNm: 1.65 },
      { rUm: 90, oxideNm: 1.5 },
      { rUm: 135, oxideNm: 1.5 },
      { rUm: 180, oxideNm: 1.5 },
    ],
    config: {
      id: 'boyd_micheli_1987',
      label: 'Boyd & Micheli (1987) — 514 nm CW Ar+',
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
    },
  },
  {
    id: 'dasgupta_ok_2023',
    titleFa: 'داسگوپتا، اوک و روهاتگی (۲۰۲۳) — لیزر فرابنفش ۳۵۵ نانومتر TOPCon',
    citation: 'S. Dasgupta, Y.-W. Ok, A. Rohatgi et al., IEEE J. Photovoltaics (2023)',
    journalYear: 'IEEE J. Photovoltaics · 2023',
    summaryFa:
      'اکسیداسیون انتخابی لایه پلی‌سیلیکون TOPCon با لیزر نانوثانیه‌ای UV با طول موج ۳۵۵ نانومتر، توان ۳٫۷۵ وات، شعاع لکه ۲۰ میکرومتر و زمان مکث معادل اسکن ۰٫۵ میلی‌ثانیه (سرعت ۴۰۰ mm/s) برای ایجاد ماسک اکسیدی مقاوم در برابر KOH.',
    publishedOutcomeFa: 'رشد لایه استوکیومتری SiO₂ به ضخامت ۱ تا ۴ نانومتر (نقطه نامی ۲٫۸ nm) در خط تماس انتخابی',
    parameterDetailsFa:
      'λ = 355 nm UV · P = 3.75 W · w₀ = 20 µm · t_dwell = 0.5 ms (400 mm/s) · T_sub = 523.15 K · p_O₂ = 1.0 atm · x_native = 1.2 nm',
    paperRadialProfile: [
      { rUm: 0, oxideNm: 2.8 },
      { rUm: 6, oxideNm: 2.55 },
      { rUm: 12, oxideNm: 2.05 },
      { rUm: 18, oxideNm: 1.55 },
      { rUm: 20, oxideNm: 1.42 },
      { rUm: 28, oxideNm: 1.24 },
      { rUm: 45, oxideNm: 1.2 },
      { rUm: 90, oxideNm: 1.2 },
      { rUm: 140, oxideNm: 1.2 },
    ],
    config: {
      id: 'dasgupta_ok_2023',
      label: 'Dasgupta & Ok (2023) — 355 nm UV TOPCon',
      powerW: 3.75,
      spotRadiusUm: 20,
      wavelengthNm: 355,
      exposureS: 0.0005,
      tSubK: 523.15,
      pO2Atm: 1.0,
      orientation: 'poly_topcon',
      xNativeNm: 1.2,
      rMaxUm: 140,
      zMaxUm: 90,
      hConv: 30,
      enableMassoud: true,
      enablePhotonic: true,
    },
  },
  {
    id: 'young_tiller_1987',
    titleFa: 'یانگ و تیلر (۱۹۸۷) — اکسیداسیون لیزری تقویت‌شده با فوتون',
    citation: 'E. M. Young & W. A. Tiller, J. Appl. Phys. 62, 2086 (1987)',
    journalYear: 'J. Appl. Phys. · 1987',
    summaryFa:
      'بررسی تأثیر چگالی شار فوتون مرئی (۲٫۴۱ eV) در طول موج ۵۱۴ نانومتر روی سیلیکون <111> در توان ۳٫۹۵ وات، شعاع ۳۵ میکرومتر و دمای پایه ۴۵۰ درجه سانتی‌گراد برای جداسازی تقویت فوتونیکی از حرارت خالص.',
    publishedOutcomeFa: 'رشد ~۲۲ نانومتر در جهت <111> با افزایش نرخ وابسته به شار فوتون و جفت الکترون-حفره',
    parameterDetailsFa:
      'λ = 514 nm (2.41 eV) · P = 3.95 W · w₀ = 35 µm · t_exp = 0.45 s · T_sub = 723.15 K (450 °C) · <111> Si · p_O₂ = 1.0 atm',
    paperRadialProfile: [
      { rUm: 0, oxideNm: 22.0 },
      { rUm: 10, oxideNm: 18.8 },
      { rUm: 20, oxideNm: 12.6 },
      { rUm: 30, oxideNm: 6.7 },
      { rUm: 35, oxideNm: 4.8 },
      { rUm: 48, oxideNm: 2.4 },
      { rUm: 70, oxideNm: 1.55 },
      { rUm: 110, oxideNm: 1.5 },
      { rUm: 180, oxideNm: 1.5 },
    ],
    config: {
      id: 'young_tiller_1987',
      label: 'Young & Tiller (1987) — Photon-Enhanced 514 nm',
      powerW: 3.95,
      spotRadiusUm: 35,
      wavelengthNm: 514,
      exposureS: 0.45,
      tSubK: 723.15,
      pO2Atm: 1.0,
      orientation: '111',
      xNativeNm: 1.5,
      rMaxUm: 180,
      zMaxUm: 120,
      hConv: 25,
      enableMassoud: true,
      enablePhotonic: true,
    },
  },
  {
    id: 'boyd_wilson_1982',
    titleFa: 'بوید و ویلسون (۱۹۸۲) — لیزر فروسرخ CO₂ ۱۰٫۶ میکرومتر',
    citation: 'I. W. Boyd & J. I. B. Wilson, Appl. Phys. Lett. 41(2), 162–164 (1982)',
    journalYear: 'Appl. Phys. Lett. · 1982',
    summaryFa:
      'اکسیداسیون حرارتی موضعی سیلیکون با پرتو متمرکز CO₂ در طول موج ۱۰٫۶ میکرومتر (توان ۵٫۸۵ وات، شعاع ۹۰ میکرومتر، زمان ۲٫۵ ثانیه و پیش‌گرمایش ۵۸۰ درجه سانتی‌گراد برای فعال‌سازی جذب حامل آزاد).',
    publishedOutcomeFa: 'اکسید حرارتی خالص ~۴٫۵ نانومتر در رژیم ۲٫۵ ثانیه بدون اثر فوتونیکی مستقیم (hν < E_g)',
    parameterDetailsFa:
      'λ = 10.6 µm CO₂ · P = 5.85 W · w₀ = 90 µm · t_exp = 2.5 s · T_sub = 853.15 K (580 °C) · Photonic OFF · <100>',
    paperRadialProfile: [
      { rUm: 0, oxideNm: 4.5 },
      { rUm: 25, oxideNm: 3.85 },
      { rUm: 50, oxideNm: 2.85 },
      { rUm: 75, oxideNm: 2.05 },
      { rUm: 90, oxideNm: 1.78 },
      { rUm: 130, oxideNm: 1.54 },
      { rUm: 200, oxideNm: 1.5 },
      { rUm: 320, oxideNm: 1.5 },
    ],
    config: {
      id: 'boyd_wilson_1982',
      label: 'Boyd & Wilson (1982) — 10.6 um CO2',
      powerW: 5.85,
      spotRadiusUm: 90,
      wavelengthNm: 10600,
      exposureS: 2.5,
      tSubK: 853.15,
      pO2Atm: 1.0,
      orientation: '100',
      xNativeNm: 1.5,
      rMaxUm: 320,
      zMaxUm: 220,
      hConv: 25,
      enableMassoud: true,
      enablePhotonic: false,
    },
  },
];

export const SIMULATION_METHODS_SYNTHESIS: SimulationMethodReview[] = [
  {
    id: 'analytical_greens',
    methodNameFa: 'تحلیلی و تبدیل کیرشهف / تابع گرین',
    methodNameEn: 'Analytical (Kirchhoff + Green’s Function)',
    keyPapers: 'Lax (1977), Moody & Hendel (1982), Bäuerle (Laser Processing & Chemistry)',
    governingFormFa: 'تبدیل غیرخطی رسانایی گرمایی k(T) به دمای کیرشهف Θ(T) و حل انتگرالی منبع گاوسی',
    strengthsFa: 'سرعت بسیار بالا، بدون نیاز به مش‌بندی، دقت تحلیلی برای نیمه‌فضای یکنواخت',
    limitationsFa: 'ناتوانی در مدل‌سازی دقیق تابش استفان-بولتزمن غیرخطی، لایه‌های چندگانه SiO₂/Si و سینتیک همبسته ماسود',
    siliconSuitability: 'تخمین اولیه دمای بیشینه لکه لیزر',
  },
  {
    id: 'fdm',
    methodNameFa: 'روش تفاضل محدود (FDM / Crank-Nicolson)',
    methodNameEn: 'Finite Difference Method (FDM / ADI)',
    keyPapers: 'Boyd (1983), Wautelet, Quenon & Dumont (1988)',
    governingFormFa: 'گسسته‌سازی شبکه‌ای متعامد یا استوانه‌ای معادله گرمای گذرا + انتگرال‌گیری گام‌به‌گام Deal-Grove',
    strengthsFa: 'پیاده‌سازی سرراست در مختصات متقارن‌محوری ۲بعدی و کوپل مستقیم با معادلات سینتیکی سطحی',
    limitationsFa: 'حساسیت شدید به قید پایداری CFL در عمق نفوذ نانومتری UV (۳۵۵ nm) و هندسه‌های پیچیده سه‌بعدی',
    siliconSuitability: 'مبنای مرجع دقیق برای صحت‌سنجی PINN روی ویفر سیلیکون',
  },
  {
    id: 'fem',
    methodNameFa: 'روش اجزای محدود (FEM — COMSOL / ANSYS)',
    methodNameEn: 'Finite Element Method (FEM)',
    keyPapers: 'Dasgupta, Ok & Rohatgi (2023), مقالات شبیه‌سازی سلول خورشیدی TOPCon و MEMS',
    governingFormFa: 'فرم ضعیف گالرکین کوپل‌شده: انتقال حرارت، جذب اپتیکی بیر-لامبرت و تنش ترمومکانیکی',
    strengthsFa: 'توانایی بالا در هندسه‌های واقعی خطوط پلی‌سیلیکون، تغییر فاز و محاسبه تنش پسماند',
    limitationsFa: 'هزینه محاسباتی سنگین برای بهینه‌سازی پنجره فرآیند (توان/سرعت) و حل معکوس پارامترهای نامعلوم',
    siliconSuitability: 'استاندارد صنعتی طراحی فرآیندهای TOPCon و میکروساخت',
  },
  {
    id: 'fvm',
    methodNameFa: 'روش حجم محدود (FVM — OpenFOAM)',
    methodNameEn: 'Finite Volume Method (FVM)',
    keyPapers: 'مدل‌های جریان گاز اکسیدان و ذوب/اکسیداسیون سطحی با OpenFOAM / Fluent',
    governingFormFa: 'بقای اکید شار انرژی و انتقال جرم گونه O₂/O در مرزهای حجم کنترل',
    strengthsFa: 'پایستگی کامل شار حرارتی و انتقال جرم در رژیم‌های دارای جابجایی و انتقال گونه گازی',
    limitationsFa: 'نیاز به مش لایه‌مرزی بسیار ریز در فصل‌مشترک Si/SiO₂ و زمان اجرای طولانی',
    siliconSuitability: 'مناسب هنگام کوپل با دینامیک سیالات گاز واکنش‌گر',
  },
  {
    id: 'kmc_md',
    methodNameFa: 'دینامیک مولکولی و مونت‌کارلو سینتیکی (MD / ReaxFF)',
    methodNameEn: 'Atomistic MD (ReaxFF) & Kinetic Monte Carlo',
    keyPapers: 'مدل‌های شکست پیوند Si–Si و تشکیل لایه گذار SiOₓ (< 1 nm)',
    governingFormFa: 'پتانسیل واکنشی بین‌اتمی و نرخ گذار آرنیوسی گسسته در مقیاس اتمی',
    strengthsFa: 'آشکارسازی سازوکار میکروسکوپی لایه میانی SiOₓ، نقص‌های فصل‌مشترک و نقش تحریک حامل‌ها',
    limitationsFa: 'محدودیت شدید به مقیاس زمانی نانو/پیکوثانیه و ابعاد چند نانومتر؛ غیرقابل اجرا در مقیاس میکرومتر-میلی‌ثانیه',
    siliconSuitability: 'تعیین انرژی اکتیواسیون و طول مشخصه L₁, L₂ مدل ماسود',
  },
  {
    id: 'pinn',
    methodNameFa: 'شبکه‌های عصبی آگاه از فیزیک (PINN + وزن‌دهی تطبیقی)',
    methodNameEn: 'Physics-Informed Neural Networks (PyTorch)',
    keyPapers: 'Raissi et al. (2019), Wang et al. (2021, 2022/2024), McClenny & Braga-Neto (2023)',
    governingFormFa: 'کمینه‌سازی مانده قوی PDE حرارتی غیرخطی + شروط مرزی تابشی + ODE سینتیک اکسیداسیون با مشتق‌گیری خودکار',
    strengthsFa: 'بدون نیاز به مش، پیوستگی مشتق‌پذیر حل، ترکیب هم‌زمان داده آزمایشگاهی و فیزیک، و سرعت فوق‌العاده در ارزیابی پارامتریک',
    limitationsFa: 'نیازمند نگاشت فوریه (Fourier Features) و وزن‌دهی تطبیقی/عِلّی برای غلبه بر گرادیان‌های تند لکه لیزر',
    siliconSuitability: 'مدل‌سازی یکپارچه، پیش‌بینی سریع پنجره فرآیند و حل معکوس نرخ‌های فوتونیکی',
  },
];

export const SILICON_VALIDATION_PAPERS: SiliconValidationPaper[] = [
  {
    id: 'val_deal_grove',
    categoryFolder: '01_Thermal_Furnace_Kinetics/Deal_Grove_1965_DryO2_1000C',
    authors: 'B. E. Deal & A. S. Grove',
    year: 1965,
    journal: 'J. Appl. Phys. 36, 3770',
    title: 'General Relationship for the Thermal Oxidation of Silicon',
    laserOrSource: 'کوره مرجع اکسیژن خشک (Dry O₂, 1 atm)',
    substrate: 'c-Si <100> / <111>',
    keyFindingsFa:
      'فرمول‌بندی بنیادی خطی-سهموی (B و B/A) با انرژی فعال‌سازی 1.23 eV برای نفوذ اکسیژن و 2.00 eV برای واکنش فصل‌مشترک.',
    reportedOxideNm: 39.6,
    reportedTempK: 1273.15,
    reportedCondition: 'Furnace 1000 °C (1273.15 K) · 60 min · Dry O₂ 1 atm · <100>',
    detailedParameters: {
      sourceType: 'Isothermal Dry O2 Furnace',
      T_furnace_K: 1273.15,
      T_furnace_C: 1000,
      duration_min: 60,
      duration_s: 3600,
      pO2_atm: 1.0,
      orientation: '<100>',
      x_native_nm: 1.5,
      Ea_B_eV: 1.23,
      Ea_B_over_A_eV: 2.0,
    },
    comparisonFigure: {
      axisKind: 'time_min',
      figureTitleFa: 'منحنی رشد زمانی اکسید خشک در کوره ۱۰۰۰ °C (شکل کلاسیک Deal-Grove 1965)',
      xLabel: 'Time t (min)',
      yLabel: 'Oxide x_ox (nm)',
      paperSeriesLabel: 'Deal & Grove (1965) Exp',
      paperPoints: [
        { x: 0, y: 1.5 },
        { x: 5, y: 5.4 },
        { x: 10, y: 8.9 },
        { x: 20, y: 15.6 },
        { x: 30, y: 22.0 },
        { x: 45, y: 31.1 },
        { x: 60, y: 39.6 },
      ],
    },
    benchmarkConfig: LITERATURE_PRESETS[0].config,
  },
  {
    id: 'val_massoud',
    categoryFolder: '01_Thermal_Furnace_Kinetics/Massoud_Plummer_1985_ThinOxide_900C',
    authors: 'H. Z. Massoud, J. D. Plummer & E. A. Irene',
    year: 1985,
    journal: 'J. Electrochem. Soc. 132, 2685',
    title: 'Thermal Oxidation of Silicon in Dry Oxygen: Growth-Rate Enhancement in the Thin Regime',
    laserOrSource: 'اکسیداسیون حرارتی فیلم نازک (< 30 nm)',
    substrate: 'c-Si <100>, <111>',
    keyFindingsFa:
      'افزودن دو جمله نمایی C₁ exp(-x/L₁) و C₂ exp(-x/L₂) با طول مشخصه L₁ ≈ 1 nm و L₂ ≈ 7 nm برای توضیح رشد سریع اولیه زیر ۳۰ نانومتر.',
    reportedOxideNm: 11.8,
    reportedTempK: 1173.15,
    reportedCondition: 'Furnace 900 °C (1173.15 K) · 60 min · Dry O₂ 1 atm · <100>',
    detailedParameters: {
      sourceType: 'Thin-Oxide Ellipsometry Dry O2 Furnace',
      T_furnace_K: 1173.15,
      T_furnace_C: 900,
      duration_min: 60,
      duration_s: 3600,
      pO2_atm: 1.0,
      orientation: '<100>',
      x_native_nm: 1.5,
      L1_nm: 1.0,
      L2_nm: 7.0,
    },
    comparisonFigure: {
      axisKind: 'time_min',
      figureTitleFa: 'انحراف رژیم نازک زیر ۳۰ nm در ۹۰۰ °C نسبت به Deal-Grove استاندارد (Massoud 1985)',
      xLabel: 'Time t (min)',
      yLabel: 'Oxide x_ox (nm)',
      paperSeriesLabel: 'Massoud et al. (1985) Data',
      paperPoints: [
        { x: 0, y: 1.5 },
        { x: 5, y: 3.1 },
        { x: 10, y: 4.3 },
        { x: 20, y: 6.4 },
        { x: 30, y: 8.1 },
        { x: 45, y: 10.1 },
        { x: 60, y: 11.8 },
      ],
    },
    benchmarkConfig: LITERATURE_PRESETS[0].config,
  },
  {
    id: 'val_boyd_wilson',
    categoryFolder: '02_IR_FreeCarrier_Laser_10600nm/Boyd_Wilson_1982_CO2_Laser',
    authors: 'I. W. Boyd & J. I. B. Wilson',
    year: 1982,
    journal: 'Appl. Phys. Lett. 41(2), 162–164',
    title: 'Oxidation of silicon surfaces by CO2 lasers',
    laserOrSource: 'لیزر پیوسته CO₂ (λ = 10.6 µm)',
    substrate: 'c-Si <100> (پیش‌گرمایش 853 K برای جذب حامل آزاد)',
    keyFindingsFa:
      'نخستین اکسیداسیون موضعی کنترل‌شده سیلیکون با لیزر CO₂؛ تأیید استوکیومتری SiO₂ با طیف‌سنجی IR در نوار 1070 cm⁻¹.',
    reportedOxideNm: 4.5,
    reportedTempK: 1473.15,
    reportedCondition: '10.6 µm CW · P = 5.85 W · w₀ = 90 µm · 2.5 s · T_sub = 853 K',
    detailedParameters: {
      wavelength_nm: 10600,
      power_W: 5.85,
      spotRadius_um: 90,
      exposure_s: 2.5,
      T_sub_K: 853.15,
      pO2_atm: 1.0,
      orientation: '<100>',
      x_native_nm: 1.5,
      enableMassoud: true,
      enablePhotonic: false,
    },
    comparisonFigure: {
      axisKind: 'time_s',
      figureTitleFa: 'رشد زمانی اکسید در مرکز لکه لیزر فروسرخ CO₂ در ۱۰٫۶ µm (بوید و ویلسون ۱۹۸۲)',
      xLabel: 'Exposure t (s)',
      yLabel: 'Center Oxide x_ox (nm)',
      paperSeriesLabel: 'Boyd & Wilson (1982)',
      paperPoints: [
        { x: 0.0, y: 1.5 },
        { x: 0.5, y: 1.9 },
        { x: 1.0, y: 2.6 },
        { x: 1.5, y: 3.3 },
        { x: 2.0, y: 3.9 },
        { x: 2.5, y: 4.5 },
      ],
    },
    benchmarkConfig: LITERATURE_PRESETS[3].config,
  },
  {
    id: 'val_boyd_micheli',
    categoryFolder: '03_Visible_Photonic_Laser_514nm/Boyd_Micheli_1987_ArPlus_514nm',
    authors: 'I. W. Boyd & F. Micheli',
    year: 1987,
    journal: 'Appl. Phys. Lett. 51(15), 1149–1151',
    title: 'Photon-controlled oxidation of silicon',
    laserOrSource: 'لیزر پیوسته Ar⁺ (λ = 514.5 nm)',
    substrate: 'c-Si <100> · T_sub = 673.15 K',
    keyFindingsFa:
      'جداسازی دقیق سهم حرارتی از سهم فوتونیکی در اکسیداسیون لیزری سیلیکون با پرتو مرئی ۵۱۴ نانومتر.',
    reportedOxideNm: 16.5,
    reportedTempK: 1520.0,
    reportedCondition: '514 nm Ar⁺ · P = 4.35 W · w₀ = 35 µm · 0.45 s · T_sub = 673 K',
    detailedParameters: {
      wavelength_nm: 514,
      power_W: 4.35,
      spotRadius_um: 35,
      exposure_s: 0.45,
      T_sub_K: 673.15,
      pO2_atm: 1.0,
      orientation: '<100>',
      x_native_nm: 1.5,
      enableMassoud: true,
      enablePhotonic: true,
    },
    comparisonFigure: {
      axisKind: 'radius_um',
      figureTitleFa: 'پروفیل شعاعی ضخامت اکسید انتخابی در λ = 514 nm (بوید و میکلی ۱۹۸۷)',
      xLabel: 'Radial Distance r (µm)',
      yLabel: 'Oxide x_ox (nm)',
      paperSeriesLabel: 'Boyd & Micheli (1987) Profile',
      paperPoints: [
        { x: 0, y: 16.5 },
        { x: 10, y: 14.3 },
        { x: 20, y: 9.8 },
        { x: 35, y: 3.9 },
        { x: 50, y: 2.0 },
        { x: 80, y: 1.52 },
        { x: 120, y: 1.5 },
      ],
    },
    benchmarkConfig: LITERATURE_PRESETS[0].config,
  },
  {
    id: 'val_young_tiller',
    categoryFolder: '03_Visible_Photonic_Laser_514nm/Young_Tiller_1987_PhotonEnhanced_514nm',
    authors: 'E. M. Young & W. A. Tiller',
    year: 1987,
    journal: 'J. Appl. Phys. 62, 2086',
    title: 'Photon-enhanced thermal oxidation of silicon',
    laserOrSource: 'لیزر مرئی Ar⁺ (λ = 514 nm, 2.41 eV)',
    substrate: 'c-Si <111> · T_sub = 723.15 K',
    keyFindingsFa:
      'اثبات وابستگی خطی نرخ تقویت‌شده غیرحرارتی به شار فوتون و تحریک حامل‌های الکترون-حفره در فصل‌مشترک.',
    reportedOxideNm: 22.0,
    reportedTempK: 1540.0,
    reportedCondition: '514 nm · P = 3.95 W · w₀ = 35 µm · 0.45 s · <111> · T_sub = 723 K',
    detailedParameters: {
      wavelength_nm: 514,
      power_W: 3.95,
      spotRadius_um: 35,
      exposure_s: 0.45,
      T_sub_K: 723.15,
      pO2_atm: 1.0,
      orientation: '<111>',
      x_native_nm: 1.5,
      enableMassoud: true,
      enablePhotonic: true,
    },
    comparisonFigure: {
      axisKind: 'radius_um',
      figureTitleFa: 'پروفیل اکسید تقویت‌شده با فوتون در جهت <111> (یانگ و تیلر ۱۹۸۷)',
      xLabel: 'Radial Distance r (µm)',
      yLabel: 'Oxide x_ox (nm)',
      paperSeriesLabel: 'Young & Tiller (1987) <111>',
      paperPoints: [
        { x: 0, y: 22.0 },
        { x: 10, y: 18.8 },
        { x: 20, y: 12.6 },
        { x: 35, y: 4.8 },
        { x: 50, y: 2.3 },
        { x: 80, y: 1.54 },
        { x: 120, y: 1.5 },
      ],
    },
    benchmarkConfig: LITERATURE_PRESETS[2].config,
  },
  {
    id: 'val_dasgupta_ok',
    categoryFolder: '04_UV_TOPCon_Laser_355nm/Dasgupta_Ok_2023_UV355nm_TOPCon',
    authors: 'S. Dasgupta, Y.-W. Ok, A. Rohatgi et al.',
    year: 2023,
    journal: 'IEEE J. Photovoltaics',
    title: 'Selective Area Front Polysilicon Contacts for TOPCon Cells Using Laser Oxidation',
    laserOrSource: 'لیزر پالسی UV (λ = 355 nm)',
    substrate: 'poly-Si / SiOₓ / c-Si (TOPCon) · v_scan = 400 mm/s',
    keyFindingsFa:
      'ایجاد اکسید انتخابی ۱ تا ۴ نانومتری در توان ≥ 3 W و سرعت اسکن 400 mm/s به‌عنوان ماسک خودتنظیم در برابر اچ KOH.',
    reportedOxideNm: 2.8,
    reportedTempK: 1480.0,
    reportedCondition: '355 nm UV · P = 3.75 W · w₀ = 20 µm · t_eff = 0.5 ms (400 mm/s)',
    detailedParameters: {
      wavelength_nm: 355,
      power_W: 3.75,
      spotRadius_um: 20,
      effectiveDwell_s: 0.0005,
      scanVelocity_mm_s: 400,
      T_sub_K: 523.15,
      pO2_atm: 1.0,
      orientation: 'poly-Si TOPCon (Ho-Plummer)',
      x_native_nm: 1.2,
      enableMassoud: true,
      enablePhotonic: true,
    },
    comparisonFigure: {
      axisKind: 'power_w',
      figureTitleFa: 'پنجره توان لیزر ۳۵۵ nm در سرعت اسکن ۴۰۰ mm/s برای ماسک TOPCon (داسگوپتا ۲۰۲۳)',
      xLabel: 'Laser Power P (W)',
      yLabel: 'Peak Oxide x_ox (nm)',
      paperSeriesLabel: 'Dasgupta et al. (2023) poly-Si',
      paperPoints: [
        { x: 2.5, y: 1.3 },
        { x: 3.0, y: 1.9 },
        { x: 3.5, y: 2.5 },
        { x: 3.75, y: 2.8 },
        { x: 4.0, y: 3.4 },
        { x: 4.3, y: 4.1 },
      ],
    },
    benchmarkConfig: LITERATURE_PRESETS[1].config,
  },
];

export const WEIGHTING_RECOMMENDATIONS: WeightingPaperRecommendation[] = [
  {
    id: 'causal',
    methodFa: 'وزن‌دهی عِلّی زمانی (Causal Temporal Weighting)',
    paper: 'S. Wang, S. Sankaran & P. Perdikaris — J. Comput. Phys. (2024) / arXiv:2203.07404',
    equationLabel: 'w_i = exp( -ε Σ_{k < i} L_PDE(t_k) )',
    roleInSelectiveOxidationFa:
      'جلوگیری از پیش‌گرمایش کاذب پیش از رسیدن پالس لیزر؛ شبکه ابتدا گرمایش لحظه t≈0 را حل کرده و سپس وارد نفوذ حرارتی و رشد اکسید در t بزرگ‌تر می‌شود.',
  },
  {
    id: 'lra',
    methodFa: 'تعدیل تطبیقی نرم گرادیان (Learning Rate Annealing / LRA)',
    paper: 'S. Wang, Y. Teng & P. Perdikaris — SIAM J. Sci. Comput. (2021)',
    equationLabel: 'λ̂_k = max|∇_θ L_PDE| / mean|∇_θ L_k|,  λ_k ← (1-α)λ_k + α λ̂_k',
    roleInSelectiveOxidationFa:
      'تعادل خودکار بین مانده‌های بسیار بزرگ PDE در مرکز لکه لیزر و شرط مرزی شار سطحی/تابشی زبر (z=0) و معادله اکسیداسیون تا شروط مرزی مغلوب نشوند.',
  },
  {
    id: 'sa_pinn',
    methodFa: 'وزن‌های خودتطبیقی نقطه‌ای (Self-Adaptive PINN Masking)',
    paper: 'L. D. McClenny & U. Braga-Neto — J. Comput. Phys. (2023)',
    equationLabel: 'min_θ max_λ Σ m(λ_j) · r_PDE(x_j)²',
    roleInSelectiveOxidationFa:
      'افزایش خودکار وزن نقاط هم‌مکان در نزدیکی (r=0, z=0) که گرادیان دمایی گاوسی بیشینه است و خطای کوچک دمایی به‌صورت نمایی بر ضخامت اکسید اثر می‌گذارد.',
  },
  {
    id: 'fourier_rar',
    methodFa: 'نگاشت ویژگی فوریه و نمونه‌برداری تطبیقی (Fourier Features + RAR)',
    paper: 'Tancik et al. (2020); Wang et al. (2021); Lu et al. DeepXDE, SIAM Rev. (2021)',
    equationLabel: 'γ(x) = [x, sin(2πBx), cos(2πBx)]',
    roleInSelectiveOxidationFa:
      'رفع سوگیری طیفی شبکه‌های MLP برای بازتولید دقیق لبه تند شعاعی پرتو لیزر (w₀ ≈ 20–35 µm) که مرز بین ناحیه اکسیدشده و اکسیدنشده را تعیین می‌کند.',
  },
];
