import JSZip from 'jszip';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import {
  NovelAblationRow,
  NovelRegimeResult,
  NovelSuiteBundle,
  buildNovelAblationSvg,
  buildNovelRadialAndStressSvg,
  buildNovelScanAndConvergenceSvg,
} from '../physics/novelRegimeRunner';
import { renderCrossSectionToCanvas, renderScanCrossSectionToCanvas } from '../components/ThermalHeatmapCanvas';
import { oxidationRateNmPerS } from '../physics/siliconPhysics';

function csvEscape(v: string | number | boolean | undefined): string {
  if (v === undefined) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function oxideColorRGB(norm: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, norm));
  const stops: Array<[number, number, number, number]> = [
    [0.0, 15, 23, 42],
    [0.25, 19, 78, 94],
    [0.55, 8, 145, 178],
    [0.82, 52, 211, 153],
    [1.0, 207, 250, 254],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, r0, g0, b0] = stops[i];
    const [t1, r1, g1, b1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return [
        Math.round(r0 + f * (r1 - r0)),
        Math.round(g0 + f * (g1 - g0)),
        Math.round(b0 + f * (b1 - b0)),
      ];
    }
  }
  return [207, 250, 254];
}

function thermalColorRGB(norm: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, norm));
  const stops: Array<[number, number, number, number]> = [
    [0.0, 15, 23, 42],
    [0.25, 30, 64, 175],
    [0.5, 185, 28, 28],
    [0.75, 245, 158, 11],
    [1.0, 254, 249, 195],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, r0, g0, b0] = stops[i];
    const [t1, r1, g1, b1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return [
        Math.round(r0 + f * (r1 - r0)),
        Math.round(g0 + f * (g1 - g0)),
        Math.round(b0 + f * (b1 - b0)),
      ];
    }
  }
  return [254, 249, 195];
}

/**
 * Renders publication-grade 2D Top-Down Surface Oxide/Thermal Topology figure onto a canvas
 * including annotated axes, path trajectory, colorbar, and summary telemetry banner.
 */
export function renderNovelTopologyCanvas(
  canvas: HTMLCanvasElement,
  res: NovelRegimeResult,
  layerMode: 'oxide' | 'temp' = 'oxide'
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const W = canvas.width;
  const H = canvas.height;
  const padT = 42;
  const padB = 46;
  const padL = 44;
  const padR = 78;
  const mapW = Math.max(120, W - padL - padR);
  const mapH = Math.max(120, H - padT - padB);

  const scan = res.scanSolution;
  const { nx, ny, domainHalfUm, kinematics } = scan;
  const field = layerMode === 'oxide' ? scan.finalOxideNm : scan.finalSurfaceTempK;
  const minV = layerMode === 'oxide' ? res.definition.simConfig.xNativeNm : res.definition.simConfig.tSubK;
  const maxV =
    layerMode === 'oxide'
      ? Math.max(minV + 0.15, scan.peakOxideNm)
      : Math.max(minV + 20, scan.peakTempK);
  const invSpan = 1.0 / Math.max(1e-6, maxV - minV);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 12px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    `${res.definition.shortCode} ${layerMode === 'oxide' ? 'Surface SiO2 Topology x_ox(x,y)' : 'End-of-Scan Thermal Field T(x,y)'}`,
    padL,
    18
  );
  ctx.fillStyle = '#475569';
  ctx.font = '10.5px "JetBrains Mono", monospace';
  ctx.fillText(
    `Mean: ${scan.trackMeanOxideNm.toFixed(2)} nm · Unif: ${scan.trackUniformityPct.toFixed(1)}% · FWHM: ${scan.trackWidthFwhmUm.toFixed(1)} um · Melt Margin: ${res.meltMarginK.toFixed(0)} K`,
    padL,
    33
  );

  const img = ctx.createImageData(mapW, mapH);
  const data = img.data;
  for (let py = 0; py < mapH; py++) {
    const fy = (1.0 - py / Math.max(1, mapH - 1)) * (ny - 1);
    const iy0 = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
    const ty = fy - iy0;
    for (let px = 0; px < mapW; px++) {
      const fx = (px / Math.max(1, mapW - 1)) * (nx - 1);
      const ix0 = Math.min(nx - 2, Math.max(0, Math.floor(fx)));
      const tx = fx - ix0;

      const v00 = field[iy0 * nx + ix0];
      const v10 = field[iy0 * nx + ix0 + 1];
      const v01 = field[(iy0 + 1) * nx + ix0];
      const v11 = field[(iy0 + 1) * nx + ix0 + 1];
      const val =
        (1 - ty) * ((1 - tx) * v00 + tx * v10) +
        ty * ((1 - tx) * v01 + tx * v11);

      const norm = (val - minV) * invSpan;
      const rgb = layerMode === 'oxide' ? oxideColorRGB(norm) : thermalColorRGB(norm);
      const off = (py * mapW + px) * 4;
      data[off] = rgb[0];
      data[off + 1] = rgb[1];
      data[off + 2] = rgb[2];
      data[off + 3] = 255;
    }
  }
  ctx.putImageData(img, padL, padT);

  // Border frame
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1;
  ctx.strokeRect(padL, padT, mapW, mapH);

  // Trajectory polyline
  const toPxX = (xUm: number) => padL + ((xUm + domainHalfUm) / (2 * domainHalfUm)) * mapW;
  const toPxY = (yUm: number) => padT + (1 - (yUm + domainHalfUm) / (2 * domainHalfUm)) * mapH;
  const wps = kinematics.waypointsUm;
  if (wps.length >= 2 && res.definition.scanConfig.pathType !== 'spot') {
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    wps.forEach((pt, idx) => {
      const x = toPxX(pt.xUm);
      const y = toPxY(pt.yUm);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    wps.forEach((pt, idx) => {
      ctx.fillStyle = idx === 0 ? '#10b981' : idx === wps.length - 1 ? '#f43f5e' : '#facc15';
      ctx.beginPath();
      ctx.arc(toPxX(pt.xUm), toPxY(pt.yUm), 3.8, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Axis ticks
  ctx.fillStyle = '#334155';
  ctx.font = '9.5px "JetBrains Mono", monospace';
  [-domainHalfUm, -domainHalfUm / 2, 0, domainHalfUm / 2, domainHalfUm].forEach((coord) => {
    const px = toPxX(coord);
    const py = toPxY(coord);
    ctx.textAlign = 'center';
    ctx.fillText(coord.toFixed(0), px, padT + mapH + 14);
    ctx.textAlign = 'right';
    ctx.fillText(coord.toFixed(0), padL - 5, py + 3);
  });
  ctx.textAlign = 'center';
  ctx.font = '10px Arial, sans-serif';
  ctx.fillText('Wafer X Coordinate (um)', padL + mapW / 2, H - 10);

  // Colorbar on right
  const cbX = padL + mapW + 14;
  const cbW = 14;
  for (let py = 0; py < mapH; py++) {
    const norm = 1.0 - py / Math.max(1, mapH - 1);
    const [r, g, b] = layerMode === 'oxide' ? oxideColorRGB(norm) : thermalColorRGB(norm);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(cbX, padT + py, cbW, 1);
  }
  ctx.strokeStyle = '#94a3b8';
  ctx.strokeRect(cbX, padT, cbW, mapH);
  ctx.fillStyle = '#0f172a';
  ctx.font = '9.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  const unit = layerMode === 'oxide' ? 'nm' : 'K';
  ctx.fillText(`${maxV.toFixed(layerMode === 'oxide' ? 2 : 0)} ${unit}`, cbX + cbW + 4, padT + 9);
  ctx.fillText(`${((minV + maxV) * 0.5).toFixed(layerMode === 'oxide' ? 2 : 0)} ${unit}`, cbX + cbW + 4, padT + mapH * 0.5 + 3);
  ctx.fillText(`${minV.toFixed(layerMode === 'oxide' ? 2 : 0)} ${unit}`, cbX + cbW + 4, padT + mapH);
}

async function svgStringToPngBlob(svgStr: string, width = 980, height = 395): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = 1.5;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          resolve(blob);
        }, 'image/png');
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

async function renderTopologyPngBlob(
  res: NovelRegimeResult,
  mode: 'oxide' | 'temp'
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 540;
  renderNovelTopologyCanvas(canvas, res, mode);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

async function renderDepthCrossSectionPngBlob(res: NovelRegimeResult): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 680;
  canvas.height = 400;
  if (res.definition.scanConfig.pathType !== 'spot' && res.scanSolution.snapshots.length > 0) {
    const midIdx = Math.max(0, Math.floor(res.scanSolution.snapshots.length * 0.65));
    renderScanCrossSectionToCanvas(canvas, {
      simCfg: res.definition.simConfig,
      scanSolution: res.scanSolution,
      snapIdx: midIdx,
      showProcessOverlays: true,
    });
  } else {
    renderCrossSectionToCanvas(canvas, {
      pdeSolution: res.pdeSolution,
      pinnEngine: res.pinnEngine,
      mode: 'pde',
      activeField: res.pdeSolution.finalTempK,
      activeOxideNm: res.pdeSolution.oxideThicknessFinalNm,
      activeTimeS: res.definition.simConfig.exposureS,
      showProcessOverlays: true,
    });
  }
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

function buildMatrixGridCsv(
  xCoords: number[],
  yCoords: number[],
  flatGrid: Float64Array,
  nx: number,
  ny: number,
  cornerLabel: string,
  decimals: number
): string {
  const header = [cornerLabel, ...xCoords.map((x) => x.toFixed(1))].join(',');
  const lines: string[] = [];
  for (let j = 0; j < ny; j++) {
    const rowVals: string[] = [yCoords[j].toFixed(1)];
    for (let i = 0; i < nx; i++) {
      rowVals.push(flatGrid[j * nx + i].toFixed(decimals));
    }
    lines.push(rowVals.join(','));
  }
  return [header, ...lines].join('\n');
}

export function buildNovelSummaryCsv(suite: NovelSuiteBundle): string {
  const header = [
    'Regime_Code',
    'Title_En',
    'Wavelength_nm',
    'Substrate',
    'Power_W',
    'Spot_Radius_um',
    'Scan_Path',
    'Scan_Speed_mm_s',
    'Passes',
    'Pulse_Mode',
    'p_H2O_atm',
    'Phonon_10um_Abs',
    'Peak_Temp_K',
    'Melt_Margin_K',
    'PDE_Peak_Oxide_nm',
    'PINN_Peak_Oxide_nm',
    'PINN_Rel_L2_Temp_Pct',
    'Track_Mean_Oxide_nm',
    'Track_Uniformity_Pct',
    'Lateral_FWHM_um',
    'Selectivity_Ratio',
    'Max_Thermoelastic_Stress_GPa',
    'Incubation_Lag_ms',
    'Peclet_Number',
    'Max_Surface_Grad_K_per_um',
    'Max_Von_Mises_GPa',
    'Max_Plastic_Strain_Pct',
    'Plastic_Yield_Area_Pct',
    'Max_Warpage_nm',
    'Fracture_Safety_Factor',
    'Mechanics_Regime',
  ].join(',');

  const lines = suite.results.map((r) => {
    const c = r.definition.simConfig;
    const s = r.definition.scanConfig;
    const m = r.mechanics2D;
    return [
      csvEscape(r.definition.shortCode),
      csvEscape(r.definition.titleEn),
      csvEscape(c.wavelengthNm),
      csvEscape(c.orientation),
      csvEscape(c.powerW.toFixed(2)),
      csvEscape(c.spotRadiusUm),
      csvEscape(s.pathType),
      csvEscape(s.scanSpeedMmPerS.toFixed(2)),
      csvEscape(s.passes),
      csvEscape(c.pulseMode ?? 'cw'),
      csvEscape((c.pH2OAtm ?? 0).toFixed(3)),
      csvEscape(Boolean(c.enableOxidePhononAbs)),
      csvEscape(Math.max(r.peakPdeTempK, r.scanSolution.peakTempK).toFixed(2)),
      csvEscape(r.meltMarginK.toFixed(2)),
      csvEscape(r.peakPdeOxideNm.toFixed(4)),
      csvEscape(r.peakPinnOxideNm.toFixed(4)),
      csvEscape(r.finalL2TempPct.toFixed(2)),
      csvEscape(r.scanSolution.trackMeanOxideNm.toFixed(4)),
      csvEscape(r.scanSolution.trackUniformityPct.toFixed(2)),
      csvEscape(r.scanSolution.trackWidthFwhmUm.toFixed(2)),
      csvEscape(r.selectivityRatio.toFixed(2)),
      csvEscape(r.maxStressGpa.toFixed(4)),
      csvEscape((r.delayAnalysis.tOnsetS * 1e3).toFixed(3)),
      csvEscape(r.scanSolution.kinematics.pecletNumber.toFixed(4)),
      csvEscape(m.maxGradKPerUm.toFixed(3)),
      csvEscape(m.maxVonMisesGpa.toFixed(4)),
      csvEscape(m.maxPlasticStrainPct.toFixed(4)),
      csvEscape(m.plasticYieldAreaPct.toFixed(2)),
      csvEscape(m.maxDeflectionNm.toFixed(3)),
      csvEscape(m.fractureSafetyFactor.toFixed(3)),
      csvEscape(m.regimeClassification),
    ].join(',');
  });
  return [header, ...lines].join('\n');
}

export function buildNovelAblationCsv(ablation: NovelAblationRow[]): string {
  const header = [
    'Stage',
    'Configuration',
    'Mode_Parameters',
    'Peak_Temp_K',
    'Melt_Margin_K',
    'PDE_Peak_Oxide_nm',
    'PINN_Peak_Oxide_nm',
    'PINN_Temp_L2_Err_Pct',
    'Scan_Mean_Oxide_nm',
    'Track_Uniformity_Pct',
    'Max_Stress_GPa',
  ].join(',');

  const lines = ablation.map((a) =>
    [
      csvEscape(a.stageCode),
      csvEscape(a.labelEn),
      csvEscape(a.modeDesc),
      csvEscape(a.peakTempK.toFixed(2)),
      csvEscape(a.meltMarginK.toFixed(2)),
      csvEscape(a.peakOxidePdeNm.toFixed(4)),
      csvEscape(a.peakOxidePinnNm.toFixed(4)),
      csvEscape(a.pinnL2TempPct.toFixed(2)),
      csvEscape(a.trackMeanOxideNm.toFixed(4)),
      csvEscape(a.trackUniformityPct.toFixed(2)),
      csvEscape(a.maxStressGpa.toFixed(4)),
    ].join(',')
  );
  return [header, ...lines].join('\n');
}

export function buildNovelRegimesBooktabsLatex(suite: NovelSuiteBundle): string {
  const rows = suite.results
    .map((r) => {
      const c = r.definition.simConfig;
      const s = r.definition.scanConfig;
      return `  ${r.definition.shortCode} & ${c.wavelengthNm} nm (${s.pathType}, ${s.passes}$\\times$) & ${Math.max(r.peakPdeTempK, r.scanSolution.peakTempK).toFixed(0)} & ${r.meltMarginK.toFixed(0)} & ${r.peakPdeOxideNm.toFixed(2)} & ${r.peakPinnOxideNm.toFixed(2)} & ${r.finalL2TempPct.toFixed(2)}\\% & ${r.scanSolution.trackMeanOxideNm.toFixed(2)} (${r.scanSolution.trackUniformityPct.toFixed(1)}\\%) & ${r.scanSolution.trackWidthFwhmUm.toFixed(1)} & ${r.maxStressGpa.toFixed(2)} \\\\`;
    })
    .join('\n');

  const abRows = suite.ablation
    .map(
      (a) =>
        `  ${a.stageCode} & ${a.labelEn.replace(/&/g, '\\&')} & ${a.peakOxidePdeNm.toFixed(2)} & ${a.peakOxidePinnNm.toFixed(2)} & ${a.pinnL2TempPct.toFixed(2)}\\% & ${a.trackMeanOxideNm.toFixed(2)} & ${a.trackUniformityPct.toFixed(1)}\\% \\\\`
    )
    .join('\n');

  return `\\begin{table*}[t]
\\centering
\\caption{Novel integrated operating regimes designed beyond literature benchmarks using the full SiOx-PINN framework.}
\\label{tab:novel_regimes}
\\scriptsize
\\begin{tabular}{@{}llcccccccc@{}}
\\toprule
Code & Laser & Scan Config & $T_{\\max}$ (K) & Melt Margin (K) & PDE Peak (nm) & PINN Peak (nm) & PINN $L_2$ & Track Mean (Unif.) & FWHM ($\\mu$m) & $\\sigma_{\\text{th}}$ (GPa) \\\\
\\midrule
${rows}
\\bottomrule
\\end{tabular}
\\end{table*}

\\begin{table*}[t]
\\centering
\\caption{Quantitative ablation study on Regime N1 isolating each physics and adaptive-PINN innovation without empirical tuning.}
\\label{tab:novel_ablation}
\\scriptsize
\\begin{tabular}{@{}llccccc@{}}
\\toprule
Stage & Model Configuration & PDE Peak (nm) & PINN Peak (nm) & PINN $L_2$ Err. & Track Mean (nm) & Uniformity \\\\
\\midrule
${abRows}
\\bottomrule
\\end{tabular}
\\end{table*}
`;
}

export function buildNovelCaseStudySectionLatex(suite: NovelSuiteBundle): string {
  const n1 = suite.results[0];
  const n2 = suite.results[1];
  const n3 = suite.results[2];
  return `%!TEX TS-program = xelatex
\\documentclass[11pt,a4paper]{article}
\\usepackage[margin=2.2cm]{geometry}
\\usepackage{amsmath,amssymb,booktabs}
\\usepackage{xepersian}
\\settextfont{XB Niloofar}
\\setlatintextfont{Latin Modern Roman}

\\title{\\textbf{طراحی رژیم‌های کاری نوآورانه و مطالعه موردی مجزا از مقالات برای بخش نتایج مقاله (SiOx-PINN)}}
\\author{SiOx-PINN Workbench}
\\date{${new Date().toISOString().slice(0, 10)}}

\\begin{document}
\\maketitle

\\section{انگیزه طراحی رژیم‌های کاری نوین (فراتر از بازتولید مقالات پیشین)}
پس از اعتبارسنجی حل‌گر روی ۶ مقاله مرجع، برای نمایش توانمندی پیش‌بینی، بهینه‌سازی پنجره فرآیند بدون ذوب و دقت \\lr{PINN} در یک مطالعه موردی جدید، سه رژیم کاری مجزا (\\lr{N1, N2, N3}) با بهره‌گیری هم‌زمان از تمام نوآوری‌های مدل طراحی و به‌طور کامل بدون داده‌سازی شبیه‌سازی شدند.

\\section{رژیم شاخص \\lr{N1}: اسکن دو‌عبوری پالسی \\lr{UV 355 nm} در کلین‌روم روی \\lr{TOPCon}}
در رژیم \\lr{N1} (توان \\lr{3.15 W}، شعاع \\lr{24 $\\mu$m}، پالس \\lr{25 ns @ 80 kHz}، رطوبت کلین‌روم \\lr{$p_{\\text{H}_2\\text{O}} = 0.03$ atm} و حرکت دو‌عبوری با سرعت \\lr{4.0 mm/s})، بیشینه دمای سطح \\lr{${Math.max(n1.peakPdeTempK, n1.scanSolution.peakTempK).toFixed(1)} K} با حاشیه ایمنی ذوب \\lr{${n1.meltMarginK.toFixed(0)} K} و تنش حرارتی حداکثر \\lr{${n1.maxStressGpa.toFixed(2)} GPa} ثبت شد. شبکه عصبی کیرشهف \\lr{PINN} دمای سه‌بعدی-مقطعی را با خطای نسبی \\lr{L$_2$ = ${n1.finalL2TempPct.toFixed(2)}\\%} بازتولید کرد و حرکت خطی پرتو ضخامت میانگین نوار اکسید را به \\lr{${n1.scanSolution.trackMeanOxideNm.toFixed(2)} nm} با یکنواختی \\lr{${n1.scanSolution.trackUniformityPct.toFixed(1)}\\%} و پهنای خط \\lr{FWHM = ${n1.scanSolution.trackWidthFwhmUm.toFixed(1)}\\,$\\mu$m} رساند.

\\section{توپولوژی گوشه ۹۰ درجه (\\lr{N2}) و رژیم هموتوپی فروسرخ (\\lr{N3})}
در رژیم \\lr{N2} (\\lr{514 nm}، مسیر \\lr{L-bend} دو‌عبوری در \\lr{0.85 mm/s})، اثر تجمع گرمایی در زانویی ۹۰ درجه زیر نقطه ذوب کنترل شد (حاشیه ذوب \\lr{${n2.meltMarginK.toFixed(0)} K}، یکنواختی \\lr{${n2.scanSolution.trackUniformityPct.toFixed(1)}\\%}، خطای \\lr{PINN L$_2$ = ${n2.finalL2TempPct.toFixed(2)}\\%}). در رژیم \\lr{N3} (\\lr{10.6 $\\mu$m CO$_2$}) با فعال‌سازی بازخورد فونونی \\lr{Si--O--Si} و ادامه هموتوپی اپتیکی (بازگشت به \\lr{PDE} خالص از اپوک ۵۳ به بعد)، \\lr{PINN} از شاخه سرد گریخت و خط اکسید به ضخامت میانگین \\lr{${n3.scanSolution.trackMeanOxideNm.toFixed(2)} nm} با خطای \\lr{L$_2$ = ${n3.finalL2TempPct.toFixed(2)}\\%} در سرعت \\lr{0.04 mm/s} تشکیل داد.

\\section{جداول آماده درج در مقاله}
${buildNovelRegimesBooktabsLatex(suite)}

\\end{document}
`;
}

function rtlPara(text: string, opts?: { bold?: boolean; color?: string; spaceAfter?: number }): Paragraph {
  return new Paragraph({
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    spacing: { after: opts?.spaceAfter ?? 110, line: 320 },
    children: [
      new TextRun({
        text,
        bold: opts?.bold ?? false,
        size: 22,
        color: opts?.color ?? '1E293B',
        font: 'Tahoma',
        rightToLeft: true,
      }),
    ],
  });
}

function rtlHeading(text: string, level: typeof HeadingLevel.HEADING_1 | typeof HeadingLevel.HEADING_2): Paragraph {
  return new Paragraph({
    heading: level,
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    spacing: { before: 200, after: 100 },
    children: [
      new TextRun({
        text,
        bold: true,
        size: level === HeadingLevel.HEADING_1 ? 28 : 24,
        color: '0F172A',
        font: 'Tahoma',
        rightToLeft: true,
      }),
    ],
  });
}

function makeCell(text: string, opts?: { header?: boolean; ltr?: boolean }): TableCell {
  return new TableCell({
    shading: opts?.header ? { type: ShadingType.CLEAR, fill: 'E2E8F0' } : undefined,
    margins: { top: 70, bottom: 70, left: 85, right: 85 },
    children: [
      new Paragraph({
        bidirectional: !(opts?.ltr ?? false),
        alignment: opts?.ltr ? AlignmentType.LEFT : AlignmentType.RIGHT,
        children: [
          new TextRun({
            text,
            bold: opts?.header ?? false,
            size: 18,
            color: opts?.header ? '0F172A' : '334155',
            font: opts?.ltr ? 'Consolas' : 'Tahoma',
            rightToLeft: !(opts?.ltr ?? false),
          }),
        ],
      }),
    ],
  });
}

export function createNovelCaseStudyDocument(suite: NovelSuiteBundle): Document {
  return new Document({
    sections: [
      {
        properties: {},
        children: [
          rtlHeading('گزارش مطالعه موردی رژیم‌های کاری نوآورانه (مجزا از مقالات چاپی) برای نگارش مقاله', HeadingLevel.HEADING_1),
          rtlPara(
            'این گزارش شامل طراحی کامل و نتایج شبیه‌سازی سه رژیم کاری جدید (N1, N2, N3) است که با استفاده از تمامی نوآوری‌های مدل SiOx-PINN (شامل انتگرال پالس دوهامل–ینسن، کانال رطوبت کلین‌روم، جذب فونونی اکسید، بافر گرمای نهان ذوب و تنش حرارتی، حل‌گر اسکن سه‌بعدی و شبکه عصبی کیرشهف-PINN با هموتوپی) به‌دست آمده‌اند.',
            { color: '475569', spaceAfter: 160 }
          ),

          rtlHeading('۱. مقایسه عددی رژیم‌های کاری نوآورانه طراحی‌شده', HeadingLevel.HEADING_2),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('کد رژیم', { header: true }),
                  makeCell('شرایط و نوآوری‌های فعال', { header: true }),
                  makeCell('T_max / حاشیه ذوب', { header: true }),
                  makeCell('قله PDE vs PINN', { header: true }),
                  makeCell('میانگین و یکنواختی مسیر', { header: true }),
                  makeCell('تنش و خطای L2', { header: true }),
                ],
              }),
              ...suite.results.map(
                (r) =>
                  new TableRow({
                    children: [
                      makeCell(r.definition.shortCode, { ltr: true }),
                      makeCell(r.definition.titleFa),
                      makeCell(`${Math.max(r.peakPdeTempK, r.scanSolution.peakTempK).toFixed(1)} K (Margin ${r.meltMarginK.toFixed(0)} K)`, { ltr: true }),
                      makeCell(`${r.peakPdeOxideNm.toFixed(2)} vs ${r.peakPinnOxideNm.toFixed(2)} nm`, { ltr: true }),
                      makeCell(`${r.scanSolution.trackMeanOxideNm.toFixed(2)} nm (${r.scanSolution.trackUniformityPct.toFixed(1)}%, FWHM ${r.scanSolution.trackWidthFwhmUm.toFixed(1)} um)`, { ltr: true }),
                      makeCell(`${r.maxStressGpa.toFixed(2)} GPa · L2 ${r.finalL2TempPct.toFixed(2)}%`, { ltr: true }),
                    ],
                  })
              ),
            ],
          }),

          rtlHeading('۲. تحلیل کمی سهم هر نوآوری روی رژیم شاخص N1 (Ablation Study)', HeadingLevel.HEADING_2),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('مرحله', { header: true }),
                  makeCell('پیکربندی مدل', { header: true }),
                  makeCell('قله PDE (nm)', { header: true }),
                  makeCell('خطای L2 PINN', { header: true }),
                  makeCell('میانگین و یکنواختی اسکن', { header: true }),
                  makeCell('نتیجه کلیدی', { header: true }),
                ],
              }),
              ...suite.ablation.map(
                (a) =>
                  new TableRow({
                    children: [
                      makeCell(a.stageCode, { ltr: true }),
                      makeCell(a.labelFa),
                      makeCell(`${a.peakOxidePdeNm.toFixed(2)} nm`, { ltr: true }),
                      makeCell(`${a.pinnL2TempPct.toFixed(2)}%`, { ltr: true }),
                      makeCell(`${a.trackMeanOxideNm.toFixed(2)} nm (${a.trackUniformityPct.toFixed(1)}%)`, { ltr: true }),
                      makeCell(a.keyFindingFa),
                    ],
                  })
              ),
            ],
          }),

          rtlHeading('۳. تشریح علمی و توپولوژی نهایی هر رژیم', HeadingLevel.HEADING_2),
          ...suite.results.flatMap((r) => [
            rtlPara(r.definition.titleFa, { bold: true, color: '0E7490', spaceAfter: 40 }),
            rtlPara(r.definition.designRationaleFa, { spaceAfter: 120 }),
          ]),
        ],
      },
    ],
  });
}

export async function buildNovelCaseStudyDocxBlob(suite: NovelSuiteBundle): Promise<Blob> {
  return Packer.toBlob(createNovelCaseStudyDocument(suite));
}

export async function buildNovelCaseStudyDocxBuffer(suite: NovelSuiteBundle): Promise<Uint8Array> {
  return Packer.toBuffer(createNovelCaseStudyDocument(suite));
}

/**
 * Generates all deterministic JSON, CSV, LaTeX, and SVG artifacts for the 3 novel
 * operating regimes (N1, N2, N3) and the 5-stage ablation study (Node & browser safe).
 */
export function buildNovelSuiteTextFiles(suite: NovelSuiteBundle): Record<string, string> {
  const files: Record<string, string> = {};

  files['00_Manuscript_Overview_and_LaTeX/Novel_Regimes_Design_Summary.csv'] = buildNovelSummaryCsv(suite);
  files['00_Manuscript_Overview_and_LaTeX/Table_Novel_Regimes_Booktabs.tex'] = buildNovelRegimesBooktabsLatex(suite);
  files['00_Manuscript_Overview_and_LaTeX/Novel_Case_Study_Section_Draft.tex'] = buildNovelCaseStudySectionLatex(suite);

  for (const res of suite.results) {
    const dir = res.definition.folderName;
    const cfg = res.definition.simConfig;
    const scanCfg = res.definition.scanConfig;
    const scan = res.scanSolution;

    files[`${dir}/regime_parameters.json`] = JSON.stringify(
      {
        code: res.definition.shortCode,
        titleEn: res.definition.titleEn,
        titleFa: res.definition.titleFa,
        innovationsTags: res.definition.innovationsTags,
        simulationConfig: cfg,
        scanConfig: scanCfg,
        kinematics: scan.kinematics,
        keyMetrics: {
          peakPdeTempK: Number(res.peakPdeTempK.toFixed(2)),
          peakPinnTempK: Number(res.peakPinnTempK.toFixed(2)),
          meltMarginK: Number(res.meltMarginK.toFixed(2)),
          peakPdeOxideNm: Number(res.peakPdeOxideNm.toFixed(4)),
          peakPinnOxideNm: Number(res.peakPinnOxideNm.toFixed(4)),
          trackMeanOxideNm: Number(scan.trackMeanOxideNm.toFixed(4)),
          trackUniformityPct: Number(scan.trackUniformityPct.toFixed(2)),
          trackWidthFwhmUm: Number(scan.trackWidthFwhmUm.toFixed(2)),
          selectivityRatio: Number(res.selectivityRatio.toFixed(2)),
          maxThermoelasticStressGpa: Number(res.maxStressGpa.toFixed(4)),
          pinnFinalRelL2TempPct: Number(res.finalL2TempPct.toFixed(2)),
          pinnPeakOxideErrPct: Number(res.finalPinnOxideErrPct.toFixed(2)),
          thermalIncubationLagMs: Number((res.delayAnalysis.tOnsetS * 1e3).toFixed(3)),
          elasticPlasticMechanics: {
            maxGradKPerUm: Number(res.mechanics2D.maxGradKPerUm.toFixed(3)),
            maxTrialStressGpa: Number(res.mechanics2D.maxTrialStressGpa.toFixed(4)),
            maxVonMisesGpa: Number(res.mechanics2D.maxVonMisesGpa.toFixed(4)),
            maxPlasticStrainPct: Number(res.mechanics2D.maxPlasticStrainPct.toFixed(4)),
            plasticYieldAreaPct: Number(res.mechanics2D.plasticYieldAreaPct.toFixed(2)),
            maxWarpageDeflectionNm: Number(res.mechanics2D.maxDeflectionNm.toFixed(3)),
            fractureSafetyFactor: Number(res.mechanics2D.fractureSafetyFactor.toFixed(3)),
            regimeClassification: res.mechanics2D.regimeClassification,
          },
        },
      },
      null,
      2
    );

    const w0M = cfg.spotRadiusUm * 1e-6;
    const I0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);
    const radHeader = 'r_um,T_surf_PDE_K,T_surf_PINN_K,Abs_T_Diff_K,x_ox_PDE_nm,x_ox_PINN_nm,Oxidation_Rate_nm_s,Thermoelastic_Stress_GPa';
    const radRows = res.pdeSolution.rUm.map((r: number, i: number) => {
      const rM = r * 1e-6;
      const tPde = res.pdeSolution.surfaceTempFinalK[i];
      const tPinn = res.pinnRadialTempK[i];
      const rate = oxidationRateNmPerS({
        Tsurface: tPde,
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
      return [
        r.toFixed(2),
        tPde.toFixed(2),
        tPinn.toFixed(2),
        Math.abs(tPde - tPinn).toFixed(2),
        res.pdeSolution.oxideThicknessFinalNm[i].toFixed(4),
        res.pinnRadialOxideNm[i].toFixed(4),
        rate.toFixed(4),
        res.stressRadialGpa[i].toFixed(4),
      ].join(',');
    });
    files[`${dir}/01_Spatial_Radial_and_Stress_Profile.csv`] = [radHeader, ...radRows].join('\n');

    const pinnSeries = res.pinnEngine.predictCenterTimeSeries(res.pdeSolution.tS);
    const trHeader = 't_s,t_ms,T_center_PDE_K,T_center_PINN_K,x_ox_center_PDE_nm,x_ox_center_PINN_nm,dx_dt_center_nm_s';
    const trRows = res.pdeSolution.tS.map((t: number, i: number) =>
      [
        t.toExponential(4),
        (t * 1e3).toFixed(4),
        res.pdeSolution.centerTempHistoryK[i].toFixed(2),
        (pinnSeries.tempK[i] ?? res.pdeSolution.centerTempHistoryK[i]).toFixed(2),
        res.pdeSolution.centerOxideHistoryNm[i].toFixed(4),
        (pinnSeries.oxideNm[i] ?? res.pdeSolution.centerOxideHistoryNm[i]).toFixed(4),
        (res.delayAnalysis.rateHistoryNmPerS[i] ?? 0).toFixed(4),
      ].join(',')
    );
    files[`${dir}/02_Transient_Kinetics_and_Delay.csv`] = [trHeader, ...trRows].join('\n');

    files[`${dir}/03_Surface_Topology_3D_Grid_Oxide_nm.csv`] = buildMatrixGridCsv(
      scan.xUm, scan.yUm, scan.finalOxideNm, scan.nx, scan.ny, 'y_um\\x_um', 4
    );
    files[`${dir}/04_Surface_Topology_3D_Grid_Temp_K.csv`] = buildMatrixGridCsv(
      scan.xUm, scan.yUm, scan.finalSurfaceTempK, scan.nx, scan.ny, 'y_um\\x_um', 2
    );

    const midSnap = scan.snapshots[Math.max(0, Math.floor(scan.snapshots.length * 0.65))];
    if (midSnap) {
      files[`${dir}/05_CrossSection_2D_XZ_Temp_K.csv`] = buildMatrixGridCsv(
        scan.xUm, scan.zUm, midSnap.sliceTempXZ, scan.nx, scan.nz, 'z_um\\x_um', 2
      );
    }

    const profHeader = 'Along_Coord_um,Along_Oxide_nm,Along_Temp_K,Cross_Offset_um,Cross_Oxide_nm,Cross_Temp_K';
    const nRows = Math.max(scan.alongTrackCoordsUm.length, scan.crossTrackCoordsUm.length);
    const profRows: string[] = [];
    for (let i = 0; i < nRows; i++) {
      profRows.push(
        [
          scan.alongTrackCoordsUm[i] !== undefined ? scan.alongTrackCoordsUm[i].toFixed(2) : '',
          scan.alongTrackOxideNm[i] !== undefined ? scan.alongTrackOxideNm[i].toFixed(4) : '',
          scan.alongTrackTempK[i] !== undefined ? scan.alongTrackTempK[i].toFixed(2) : '',
          scan.crossTrackCoordsUm[i] !== undefined ? scan.crossTrackCoordsUm[i].toFixed(2) : '',
          scan.crossTrackOxideNm[i] !== undefined ? scan.crossTrackOxideNm[i].toFixed(4) : '',
          scan.crossTrackTempK[i] !== undefined ? scan.crossTrackTempK[i].toFixed(2) : '',
        ].join(',')
      );
    }
    files[`${dir}/06_Along_and_Cross_Track_Scan_Profiles.csv`] = [profHeader, ...profRows].join('\n');

    const convHeader = 'Epoch,Loss_Total,Loss_PDE,Loss_BC,Relative_L2_Temp_Pct,Adaptive_Lambda_BC,Causal_Min_Weight';
    const convRows = res.pinnHistory.map((h) =>
      [
        h.epoch,
        h.totalLoss.toExponential(4),
        h.pdeLoss.toExponential(4),
        h.bcTopLoss.toExponential(4),
        h.l2TempErrorPct.toFixed(3),
        h.lambdaTop.toFixed(3),
        h.meanCausalWeight.toFixed(4),
      ].join(',')
    );
    files[`${dir}/07_PINN_Training_Convergence.csv`] = [convHeader, ...convRows].join('\n');

    const mechHeader = 'x_um,T_surf_K,Surface_Grad_K_per_um,Trial_Elastic_GPa,Von_Mises_GPa,Yield_Strength_GPa,Plastic_Strain_Pct,Deflection_nm';
    const mechSlice = res.mechanics2D.centerSlice;
    const mechRows = mechSlice.xUm.map((x, idx) =>
      [
        x.toFixed(2),
        mechSlice.tempK[idx].toFixed(2),
        mechSlice.gradKPerUm[idx].toFixed(4),
        mechSlice.trialStressGpa[idx].toFixed(4),
        mechSlice.vonMisesGpa[idx].toFixed(4),
        mechSlice.yieldStrengthGpa[idx].toFixed(4),
        mechSlice.plasticStrainPct[idx].toFixed(5),
        mechSlice.deflectionNm[idx].toFixed(4),
      ].join(',')
    );
    files[`${dir}/08_Elastic_Plastic_Mechanics_and_Gradient.csv`] = [mechHeader, ...mechRows].join('\n');

    files[`${dir}/Fig1_Radial_Oxide_Temp_Stress_PDE_vs_PINN.svg`] = buildNovelRadialAndStressSvg(res);
    files[`${dir}/Fig4_Scan_Along_Cross_Profile_and_Convergence.svg`] = buildNovelScanAndConvergenceSvg(res);
  }

  files['04_Ablation_Innovation_Contribution_Study/ablation_matrix.csv'] = buildNovelAblationCsv(suite.ablation);
  files['04_Ablation_Innovation_Contribution_Study/Fig5_Ablation_Comparison.svg'] = buildNovelAblationSvg(suite.ablation);

  files['README.md'] = [
    '# SiOx-PINN Novel Working Regimes & Publication Case-Study Bundle',
    '',
    'This categorized archive provides original, non-literature-duplicate operating regimes designed specifically to demonstrate all implemented physical and PINN innovations in your research manuscript:',
    '',
    '- `00_Manuscript_Overview_and_LaTeX/` — Summary CSV, LaTeX booktabs tables (`Table_Novel_Regimes_Booktabs.tex`), XeLaTeX Case-Study draft (`Novel_Case_Study_Section_Draft.tex`), and formatted RTL Word report (`Novel_Case_Study_Report.docx`).',
    '- `01_N1_Flagship_UV355_Pulsed_Cleanroom_MultiPass/` — Flagship unified regime combining UV 355nm photoemission, Ho-Plummer poly-Si, Duhamel-Jensen 25ns pulse integrator, cleanroom H2O (`0.03 atm`), 2-pass 4 mm/s moving scan, enthalpy melt buffer, elastic-plastic thermo-mechanics, and Kirchhoff-PINN.',
    '- `02_N2_Visible514_Humid_LBend_Corner_Topology/` — Multi-pass 90-degree L-bend corner heat accumulation and lateral oxide flattening study at 514nm.',
    '- `03_N3_CO2_10600nm_Phonon_Homotopy_Scan/` — Preheated 10.6um CO2 scan with Si-O-Si 1070 cm^-1 phonon feedback, Drude R(T), and energy-conserving PINN homotopy (pure PDE from epoch 53+).',
    '- `04_Ablation_Innovation_Contribution_Study/` — 5-stage controlled ablation isolating every physical and PINN innovation.',
    '',
    'Each regime folder exports 31x31 surface topology grids (`03_Surface_Topology_3D_Grid_Oxide_nm.csv`, `04_Surface_Topology_3D_Grid_Temp_K.csv`), 2D `(x,z)` subsurface slices (`05_CrossSection_2D_XZ_Temp_K.csv`), radial & elastic-plastic gradient mechanics (`08_Elastic_Plastic_Mechanics_and_Gradient.csv`), transient kinetics, convergence logs, and vector SVG publication figures.',
    '',
    `Generated at: ${new Date().toISOString()}`,
  ].join('\n');

  return files;
}

export async function exportNovelRegimesManuscriptZip(
  suite: NovelSuiteBundle,
  fileName = 'SiOx-PINN_Novel_Innovation_Regimes_Manuscript_Bundle.zip'
): Promise<{ totalFiles: number; totalRegimes: number }> {
  const zip = new JSZip();
  let totalFiles = 0;

  const textFiles = buildNovelSuiteTextFiles(suite);
  for (const [relPath, content] of Object.entries(textFiles)) {
    zip.file(relPath, content);
    totalFiles += 1;
  }

  zip.file(
    '00_Manuscript_Overview_and_LaTeX/Novel_Case_Study_Report.docx',
    await buildNovelCaseStudyDocxBlob(suite)
  );
  totalFiles += 1;

  for (const res of suite.results) {
    const folder = zip.folder(res.definition.folderName);
    if (!folder) continue;

    const fig1Svg = textFiles[`${res.definition.folderName}/Fig1_Radial_Oxide_Temp_Stress_PDE_vs_PINN.svg`];
    const fig4Svg = textFiles[`${res.definition.folderName}/Fig4_Scan_Along_Cross_Profile_and_Convergence.svg`];
    const fig1Png = await svgStringToPngBlob(fig1Svg, 980, 395);
    if (fig1Png) {
      folder.file('Fig1_Radial_Oxide_Temp_Stress_PDE_vs_PINN.png', fig1Png);
      totalFiles += 1;
    }
    const fig4Png = await svgStringToPngBlob(fig4Svg, 980, 395);
    if (fig4Png) {
      folder.file('Fig4_Scan_Along_Cross_Profile_and_Convergence.png', fig4Png);
      totalFiles += 1;
    }
    const topoOxPng = await renderTopologyPngBlob(res, 'oxide');
    if (topoOxPng) {
      folder.file('Fig2_Wafer_Surface_Oxide_Topology.png', topoOxPng);
      totalFiles += 1;
    }
    const topoTempPng = await renderTopologyPngBlob(res, 'temp');
    if (topoTempPng) {
      folder.file('Fig2b_Wafer_Surface_Thermal_Wake.png', topoTempPng);
      totalFiles += 1;
    }
    const depthPng = await renderDepthCrossSectionPngBlob(res);
    if (depthPng) {
      folder.file('Fig3_Depth_2D_XZ_CrossSection.png', depthPng);
      totalFiles += 1;
    }
  }

  const abFolder = zip.folder('04_Ablation_Innovation_Contribution_Study');
  if (abFolder) {
    const abSvg = textFiles['04_Ablation_Innovation_Contribution_Study/Fig5_Ablation_Comparison.svg'];
    const abPng = await svgStringToPngBlob(abSvg, 980, 395);
    if (abPng) {
      abFolder.file('Fig5_Ablation_Comparison.png', abPng);
      totalFiles += 1;
    }
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  if (typeof document !== 'undefined') {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  return { totalFiles, totalRegimes: suite.results.length + suite.ablation.length };
}
