import JSZip from 'jszip';
import {
  LITERATURE_PRESETS,
  SILICON_VALIDATION_PAPERS,
  SIMULATION_METHODS_SYNTHESIS,
  WEIGHTING_RECOMMENDATIONS,
} from '../data/literatureData';
import {
  OXIDE_CONTROLLABILITY_FACTORS,
  PROCESS_WALKTHROUGH_STAGES,
} from '../data/processWalkthroughData';
import { PYTORCH_MODULES } from '../data/pytorchModules';
import { buildLiteratureProcessDocxBlob } from './literatureWordExporter';
import {
  METHOD_INNOVATIONS_ADVANTAGES,
  METHOD_LIMITATIONS_DRAWBACKS,
  METHOD_REMEDIATIONS_UPGRADES,
  PRE_LAB_GEOMETRY_FEASIBILITY,
} from './validationReportExporter';

function csvEscape(v: string | number | boolean | undefined): string {
  if (v === undefined) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCompleteProcessMarkdown(): string {
  const stageSections = PROCESS_WALKTHROUGH_STAGES.map(
    (s) =>
      `### ${s.stageNumber}. ${s.titleFa} (${s.timescale})\n\n${s.phenomenaAndReactionsFa}\n\n\`\`\`text\n${s.equations.join('\n')}\n\`\`\`\n\n**نقش در انتخاب‌پذیری:** ${s.selectivityImpactFa}\n`
  ).join('\n');

  const controlRows = OXIDE_CONTROLLABILITY_FACTORS.map(
    (f) =>
      `| ${f.parameterFa} | \`${f.symbol}\` | ${f.typicalRange} | ${f.effectOnThicknessFa} | ${f.constraintOrCaveatFa} |`
  ).join('\n');

  return `# مستند جامع فرآیند اکسیداسیون انتخابی سیلیکون با لیزر و اسکن متحرک (SiOx-PINN)

این فایل شامل شرح مرحله‌به‌مرحله ۷ گام فیزیکی فرآیند از لحظه صفر تابش تا اسکن سطحی، پاسخ تحلیلی به تأخیر کمون گرمایی، سازوکارهای کنترل ضخامت و معادلات حاکم بدون داده‌سازی است.

## ۱. مراحل هفت‌گانه فرآیند و معادلات حاکم

${stageSections}

## ۲. پاسخ تحلیلی به پرسش تأخیر تشکیل اکسید (Thermal Incubation Lag)

خیر — تشکیل لایه اکسید در لحظه صفر تابش رخ نمی‌دهد. جذب فوتون و گرمایش شبکه در مقیاس پیکوثانیه آغاز می‌شود، اما تا رسیدن دمای سطح به آستانه فعال‌سازی آرنیوس (~950–1050 K) نرخ رشد نزدیک صفر است. پس از عبور از زمان آستانه \`t_onset\`, ابتدا جهش سریع لایه نازک (Massoud + اثر فوتونیکی) و سپس رشد نفوذمحدود سهموی Deal–Grove رخ می‌دهد.

## ۳. کنترل‌پذیری ضخامت اکسید از طریق شرایط محیطی و پارامتری

| اهرم کنترلی | نماد | بازه عملی | اثر بر ضخامت | قید و محدودیت |
|---|---|---|---|---|
${controlRows}
`;
}

export function buildMethodDrawbacksAndRemediationsMarkdown(): string {
  const innovations = METHOD_INNOVATIONS_ADVANTAGES.map(
    (x, i) => `${i + 1}. **${x.titleFa}:** ${x.detailFa}`
  ).join('\n');

  const drawbacks = METHOD_LIMITATIONS_DRAWBACKS.map(
    (x, i) => `${i + 1}. **${x.titleFa}:** ${x.detailFa}`
  ).join('\n');

  const upgrades = METHOD_REMEDIATIONS_UPGRADES.map(
    (u, i) =>
      `### ${i + 1}. ${u.remediationTitleFa}\n- **عیب هدف:** ${u.targetDrawbackFa}\n- **فیزیک و الگوریتم پیاده‌سازی‌شده:** ${u.implementedPhysicsFa}\n- **رابطه/لنگر کد:** \`${u.equationOrCodeAnchor}\`\n- **مرز اعتبار باقیمانده:** ${u.remainingBoundaryFa}\n`
  ).join('\n');

  return `# نوآوری‌ها، معایب، راهکارهای رفع معایب و امکان‌سنجی پیش‌بینی هندسه (SiOx-PINN)

## ۱. نوآوری‌ها و مزایای روش پیشنهادی
${innovations}

## ۲. معایب و محدودیت‌های علمی روش
${drawbacks}

## ۳. راهکارهای پیاده‌سازی‌شده برای رفع معایب و ارتقای مدل (بدون داده‌سازی)
${upgrades}

## ۴. جمع‌بندی امکان‌سنجی پیش‌بینی هندسه نهایی پیش از آزمایشگاه
**${PRE_LAB_GEOMETRY_FEASIBILITY.verdictTitleFa}**

${PRE_LAB_GEOMETRY_FEASIBILITY.verdictSummaryFa}

${PRE_LAB_GEOMETRY_FEASIBILITY.reasonsFa.join('\n\n')}
`;
}

export function buildPhysicalEquationsLatex(): string {
  return `%!TEX TS-program = xelatex
\\documentclass[11pt,a4paper]{article}
\\usepackage[margin=2.2cm]{geometry}
\\usepackage{amsmath,amssymb,booktabs}
\\usepackage{xepersian}
\\settextfont{XB Niloofar}
\\setlatintextfont{Latin Modern Roman}

\\title{\\textbf{مرجع جامع معادلات فیزیکی، شیمیایی و وزن‌دهی PINN در اکسیداسیون انتخابی سیلیکون}}
\\author{SiOx-PINN Workbench}
\\date{${new Date().toISOString().slice(0, 10)}}

\\begin{document}
\\maketitle

\\section{انتقال حرارت غیرخطی، تبدیل کیرشهف و جذب فونونی اکسید}
\\begin{align}
  \\rho_{\\text{Si}} C_{p,\\text{eff}}(T) \\frac{\\partial T}{\\partial t} &= \\nabla \\cdot \\left( k_{\\text{eff}}(T) \\nabla T \\right) + Q_{\\text{laser}}(r, z, t) \\\\
  k_{\\text{Si}}(T) &= 150 \\left(\\frac{T}{300}\\right)^{-1.33}\\ [\\text{W}/(\\text{m}\\cdot\\text{K})], \\qquad \\Theta(T) = \\int_{T_0}^{T} \\frac{k_{\\text{Si}}(T')}{k_{\\text{Si}}(T_0)}\\, dT' \\\\
  f_{\\text{ox}}(x_{\\text{ox}}) &= 1 - \\exp(-\\alpha_{\\text{ox}} x_{\\text{ox}}), \\quad \\alpha_{\\text{ox}}(10.6\\,\\mu\\text{m}) = 2.2\\times 10^5\\,\\text{m}^{-1}
\\end{align}

\\section{بافر گرمای نهان ذوب و تخمین تنش حرارتی فصل‌مشترک}
\\begin{align}
  C_{p,\\text{eff}}(T) &= (1-f_{\\text{liq}})C_p(T) + f_{\\text{liq}} C_{p,\\text{liq}} + \\frac{\\Delta H_f}{\\sqrt{2\\pi}\\,\\sigma_m}\\exp\\!\\left(-\\frac{(T-T_m)^2}{2\\sigma_m^2}\\right) \\\\
  \\sigma_{\\text{th}} &= \\frac{E_{\\text{ox}}}{1-\\nu_{\\text{ox}}} \\Delta\\alpha\\,\\Delta T_{\\text{eff}}, \\quad T_{\\text{melt}} = 1687\\,\\text{K},\\ \\Delta H_f = 1.787\\,\\text{MJ/kg}
\\end{align}

\\section{سینتیک اکسیداسیون خشک، رطوبتی، لایه نازک، فوتونیکی و پالس نانوثانیه‌ای}
\\begin{align}
  \\frac{dx_{\\text{ox}}}{dt} &= \\left[ \\frac{B_{\\text{dry}}}{2x_{\\text{ox}}+A_{\\text{dry}}} + \\frac{B_{\\text{wet}}(p_{\\text{H}_2\\text{O}})}{2x_{\\text{ox}}+A_{\\text{wet}}} + C_1 e^{-x_{\\text{ox}}/L_1} + C_2 e^{-x_{\\text{ox}}/L_2} \\right] \\eta_{\\text{photo}} \\\\
  \\Delta T_{\\text{spike}} &= \\frac{2(1-R)(I_{\\text{peak}}-I_{\\text{avg}})\\sqrt{\\tau_p}}{\\sqrt{\\pi}\\sqrt{k\\rho C_p}}, \\qquad \\left\\langle \\frac{dx_{\\text{ox}}}{dt} \\right\\rangle_{\\text{ns}} = \\int_0^1 \\text{rate}\\!\\left(T_{\\text{cool}}+\\Delta T_{\\text{spike}}\\sqrt{u}\\right)du
\\end{align}

\\section{توابع وزن‌دهی تطبیقی PINN و هموتوپی پایستار انرژی فروسرخ}
\\begin{align}
  w_{\\text{causal}}(t_i) &= \\exp\\!\\left(-\\varepsilon \\sum_{k < i} \\mathcal{L}_r(t_k)\\right), \\qquad \\hat{\\lambda}_{\\text{bc}} = \\frac{\\max_\\theta |\\nabla_\\theta \\mathcal{L}_r|}{\\overline{|\\nabla_\\theta \\mathcal{L}_{\\text{bc}}|}} \\\\
  Q_{\\text{hom}}(e) &= (1-s_e)\\,Q_{\\text{skin}} + s_e\\,Q_{\\text{BL}}(T), \\quad s_e = \\operatorname{clamp}\\!\\left(\\frac{e-38}{14},0,1\\right) \\;\\Rightarrow\\; \\text{pure PDE } (e \\ge 53)
\\end{align}

\\end{document}
`;
}

function buildExtractedPapersCatalogCsv(): string {
  const header = [
    'Paper_ID',
    'Category_Folder',
    'Authors',
    'Year',
    'Journal',
    'Title',
    'Laser_or_Source',
    'Substrate',
    'Reported_Condition',
    'Reported_Oxide_nm',
    'Reported_Temp_K',
    'Wavelength_nm',
    'Power_W',
    'Spot_Radius_um',
    'Exposure_s',
    'Substrate_Temp_K',
    'pO2_atm',
    'Orientation',
    'Detailed_Parameters_JSON',
  ].join(',');

  const rows = SILICON_VALIDATION_PAPERS.map((p) =>
    [
      csvEscape(p.id),
      csvEscape(p.categoryFolder),
      csvEscape(p.authors),
      csvEscape(p.year),
      csvEscape(p.journal),
      csvEscape(p.title),
      csvEscape(p.laserOrSource),
      csvEscape(p.substrate),
      csvEscape(p.reportedCondition),
      csvEscape(p.reportedOxideNm),
      csvEscape(p.reportedTempK),
      csvEscape(p.benchmarkConfig.wavelengthNm),
      csvEscape(p.benchmarkConfig.powerW),
      csvEscape(p.benchmarkConfig.spotRadiusUm),
      csvEscape(p.benchmarkConfig.exposureS),
      csvEscape(p.benchmarkConfig.tSubK),
      csvEscape(p.benchmarkConfig.pO2Atm),
      csvEscape(p.benchmarkConfig.orientation),
      csvEscape(JSON.stringify(p.detailedParameters)),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

function buildExtractedDigitizedCurvesCsv(): string {
  const header = [
    'Paper_ID',
    'Authors_Year',
    'Axis_Kind',
    'X_Label',
    'Y_Label',
    'Series_Label',
    'X_Value',
    'Reported_Oxide_nm',
    'Point_Label',
  ].join(',');

  const rows: string[] = [];
  for (const p of SILICON_VALIDATION_PAPERS) {
    for (const pt of p.comparisonFigure.paperPoints) {
      rows.push(
        [
          csvEscape(p.id),
          csvEscape(`${p.authors} (${p.year})`),
          csvEscape(p.comparisonFigure.axisKind),
          csvEscape(p.comparisonFigure.xLabel),
          csvEscape(p.comparisonFigure.yLabel),
          csvEscape(p.comparisonFigure.paperSeriesLabel),
          csvEscape(pt.x),
          csvEscape(pt.y),
          csvEscape(pt.label ?? ''),
        ].join(',')
      );
    }
  }
  return [header, ...rows].join('\n');
}

function buildExtractedPresetRadialProfilesCsv(): string {
  const header = [
    'Preset_ID',
    'Citation',
    'Parameter_Details',
    'Radius_um',
    'Reported_Oxide_nm',
  ].join(',');

  const rows: string[] = [];
  for (const preset of LITERATURE_PRESETS) {
    for (const pt of preset.paperRadialProfile) {
      rows.push(
        [
          csvEscape(preset.id),
          csvEscape(preset.citation),
          csvEscape(preset.parameterDetailsFa),
          csvEscape(pt.rUm),
          csvEscape(pt.oxideNm),
        ].join(',')
      );
    }
  }
  return [header, ...rows].join('\n');
}

function buildMethodsSynthesisCsv(): string {
  const header = [
    'Method_ID',
    'Method_En',
    'Method_Fa',
    'Key_Papers',
    'Governing_Formulation',
    'Strengths',
    'Limitations',
    'Silicon_Suitability',
  ].join(',');
  const rows = SIMULATION_METHODS_SYNTHESIS.map((m) =>
    [
      csvEscape(m.id),
      csvEscape(m.methodNameEn),
      csvEscape(m.methodNameFa),
      csvEscape(m.keyPapers),
      csvEscape(m.governingFormFa),
      csvEscape(m.strengthsFa),
      csvEscape(m.limitationsFa),
      csvEscape(m.siliconSuitability),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

function buildWeightingCatalogCsv(): string {
  const header = ['ID', 'Paper', 'Method_Fa', 'Equation', 'Role_in_Selective_Oxidation'].join(',');
  const rows = WEIGHTING_RECOMMENDATIONS.map((w) =>
    [
      csvEscape(w.id),
      csvEscape(w.paper),
      csvEscape(w.methodFa),
      csvEscape(w.equationLabel),
      csvEscape(w.roleInSelectiveOxidationFa),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

function buildControllabilityCsv(): string {
  const header = [
    'Parameter_Fa',
    'Symbol',
    'Typical_Range',
    'Physical_Mechanism',
    'Effect_on_Thickness',
    'Constraints_or_Caveats',
  ].join(',');
  const rows = OXIDE_CONTROLLABILITY_FACTORS.map((f) =>
    [
      csvEscape(f.parameterFa),
      csvEscape(f.symbol),
      csvEscape(f.typicalRange),
      csvEscape(f.mechanismFa),
      csvEscape(f.effectOnThicknessFa),
      csvEscape(f.constraintOrCaveatFa),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

/**
 * Exports a structured ZIP package containing:
 *  01_Process_Documentation/ (Word .docx, Markdown process guide, XeLaTeX governing equations, drawbacks & remediations)
 *  02_Extracted_Literature_Data/ (CSVs + JSON of all 6 benchmark papers, digitized curves, presets, methods, weights, controllability)
 *  03_PyTorch_Reference_PINN/ (All modular Python/PyTorch PINN scripts + usage README)
 */
export async function exportCompleteDocumentationPackageZip(
  fileName = 'SiOx-PINN_Complete_Docs_Equations_and_Literature_Package.zip'
): Promise<{ totalFiles: number; paperCount: number; pythonFiles: number }> {
  const zip = new JSZip();
  let totalFiles = 0;

  const docsFolder = zip.folder('01_Process_Documentation');
  if (docsFolder) {
    const docxBlob = await buildLiteratureProcessDocxBlob();
    docsFolder.file('Complete_Process_and_Equations_Guide.docx', docxBlob);
    docsFolder.file('Complete_Process_Stages_and_Equations.md', buildCompleteProcessMarkdown());
    docsFolder.file('Physical_Governing_Equations_and_Remediations.tex', buildPhysicalEquationsLatex());
    docsFolder.file('Method_Drawbacks_and_Remediations.md', buildMethodDrawbacksAndRemediationsMarkdown());
    totalFiles += 4;
  }

  const dataFolder = zip.folder('02_Extracted_Literature_Data');
  if (dataFolder) {
    dataFolder.file('Extracted_6_Papers_Catalog.csv', buildExtractedPapersCatalogCsv());
    dataFolder.file('Extracted_Paper_Digitized_Curves.csv', buildExtractedDigitizedCurvesCsv());
    dataFolder.file('Extracted_Preset_Radial_Profiles.csv', buildExtractedPresetRadialProfilesCsv());
    dataFolder.file('Simulation_Methods_Synthesis.csv', buildMethodsSynthesisCsv());
    dataFolder.file('PINN_Adaptive_Weighting_Catalog.csv', buildWeightingCatalogCsv());
    dataFolder.file('Oxide_Controllability_Factors.csv', buildControllabilityCsv());
    dataFolder.file(
      'Literature_Papers_Full_Catalog.json',
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          validationPapers: SILICON_VALIDATION_PAPERS,
          simulatorPresets: LITERATURE_PRESETS,
          simulationMethodsSynthesis: SIMULATION_METHODS_SYNTHESIS,
          weightingRecommendations: WEIGHTING_RECOMMENDATIONS,
          remediationsImplemented: METHOD_REMEDIATIONS_UPGRADES,
        },
        null,
        2
      )
    );
    totalFiles += 7;
  }

  const pyFolder = zip.folder('03_PyTorch_Reference_PINN');
  if (pyFolder) {
    for (const mod of PYTORCH_MODULES) {
      pyFolder.file(mod.filename, mod.code);
      totalFiles += 1;
    }
    pyFolder.file(
      'README.md',
      [
        '# PyTorch Reference PINN Modules for Silicon Selective Laser Oxidation',
        '',
        ...PYTORCH_MODULES.map((m) => `- \`${m.filename}\` — ${m.titleFa}: ${m.descriptionFa}`),
      ].join('\n')
    );
    totalFiles += 1;
  }

  zip.file(
    'README.md',
    [
      '# SiOx-PINN Complete Documentation, Governing Equations & Extracted Literature Package',
      '',
      'Structured research archive containing all process documentation, peer-reviewed governing equations, remediated solver descriptions, digitized paper curves, and PyTorch code:',
      '',
      '- `01_Process_Documentation/` — Formatted RTL Word guide (`.docx`), 7-stage process walkthrough (`.md`), XeLaTeX equations sheet (`.tex`), and documented drawbacks & physics remediations',
      '- `02_Extracted_Literature_Data/` — Extracted parameters and digitized points for all 6 benchmark silicon oxidation papers, 4 simulator presets, method synthesis, PINN adaptive loss weighting rules, and thickness controllability factors',
      '- `03_PyTorch_Reference_PINN/` — Ready-to-run modular PyTorch implementation (`selective_oxidation_pinn.py`, `physics_models.py`, `adaptive_weights.py`)',
      '',
      `Generated at: ${new Date().toISOString()}`,
    ].join('\n')
  );
  totalFiles += 1;

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    totalFiles,
    paperCount: SILICON_VALIDATION_PAPERS.length,
    pythonFiles: PYTORCH_MODULES.length,
  };
}
