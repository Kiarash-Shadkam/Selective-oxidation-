import JSZip from 'jszip';
import {
  PaperSideBySideComparison,
  buildSideBySideFigureSvg,
  generatePaperRegimesSweep,
} from '../physics/paperComparisonRunner';
import { renderCrossSectionToCanvas } from '../components/ThermalHeatmapCanvas';
import { analyzeOxidationDelay } from '../physics/oxidationDelay';
import {
  C_LIGHT,
  DELTA_H_FUSION_SI,
  EPSILON_SI,
  H_PLANCK,
  K_BOLTZMANN_EV,
  Q_ELECTRON,
  RHO_SI,
  SIGMA_SB,
  SimulationConfig,
  T_MELT_SI,
  estimateOxideThermalStressGPa,
  oxidationRateNmPerS,
} from '../physics/siliconPhysics';
import {
  DEFAULT_SCAN_CONFIG,
  LaserScanConfig,
  LaserScanSolution,
  solveMovingLaserScan3D,
} from '../physics/laserScanSolver';
import {
  ActiveScanReportSummary,
  METHOD_LIMITATIONS_DRAWBACKS,
  METHOD_REMEDIATIONS_UPGRADES,
  buildValidationLatexString,
  buildValidationWordDocxBlob,
} from './validationReportExporter';
import { ValidationIntegrityDossier } from '../physics/validationIntegrity';

async function svgStringToPngBlob(svgStr: string, width = 980, height = 395): Promise<Blob | null> {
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

async function renderCrossSectionPngBlob(comp: PaperSideBySideComparison): Promise<Blob | null> {
  if (!comp.nominalPdeSolution) return null;
  const pde = comp.nominalPdeSolution;
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 380;

  renderCrossSectionToCanvas(canvas, {
    pdeSolution: pde,
    pinnEngine: comp.nominalPinnEngine,
    mode: 'pde',
    activeField: pde.finalTempK,
    activeOxideNm: pde.oxideThicknessFinalNm,
    activeTimeS: pde.tS[pde.tS.length - 1] || 0,
    showProcessOverlays: true,
  });

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

function csvEscape(v: string | number | undefined): string {
  if (v === undefined) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildSideBySideCsv(comp: PaperSideBySideComparison): string {
  const header = [
    comp.paper.comparisonFigure.xLabel,
    'Paper_Reference_nm',
    'Physics_PDE_nm',
    'PINN_Prediction_nm',
    comp.baselineLabel ? `Baseline_${comp.baselineLabel}_nm` : 'Baseline_nm',
    'Temperature_K',
    'Abs_Err_PDE_nm',
    'Rel_Err_PDE_Pct',
  ].join(',');

  const lines = comp.points.map((pt) => {
    const absErr = Math.abs(pt.pdeY - pt.paperY);
    const relErr = (absErr / Math.max(0.5, pt.paperY)) * 100;
    return [
      csvEscape(pt.x),
      csvEscape(pt.paperY.toFixed(4)),
      csvEscape(pt.pdeY.toFixed(4)),
      csvEscape(pt.pinnY.toFixed(4)),
      csvEscape(pt.baselineY !== undefined ? pt.baselineY.toFixed(4) : ''),
      csvEscape(pt.tempK !== undefined ? pt.tempK.toFixed(2) : ''),
      csvEscape(absErr.toFixed(4)),
      csvEscape(relErr.toFixed(2)),
    ].join(',');
  });

  return [header, ...lines].join('\n');
}

function buildRegimesCsv(comp: PaperSideBySideComparison): string {
  const rows = generatePaperRegimesSweep(comp.paper);
  const header = [
    'Regime_Label',
    'Wavelength_nm',
    'Power_W',
    'Spot_Radius_um',
    'Substrate_Temp_K',
    'Duration_or_Dwell',
    'Orientation',
    'Photonic_Mode',
    'Peak_Temp_K',
    'Melt_Margin_K',
    'PDE_Peak_Oxide_nm',
    'Edge_or_Alt_Oxide_nm',
    'Selectivity_Ratio',
    'FWHM_um',
    'Photonic_Boost_Pct',
    'Incubation_Lag_ms',
    'Peak_Ox_Rate_nm_s',
    'Notes',
  ].join(',');

  const lines = rows.map((r) =>
    [
      csvEscape(r.regimeLabel),
      csvEscape(r.wavelengthNm),
      csvEscape(r.powerW),
      csvEscape(r.spotRadiusUm),
      csvEscape(r.tSubK.toFixed(2)),
      csvEscape(r.durationOrDwell),
      csvEscape(r.orientation),
      csvEscape(r.photonicMode),
      csvEscape(r.peakTempK.toFixed(2)),
      csvEscape(r.meltMarginK.toFixed(2)),
      csvEscape(r.pdeOxideNm.toFixed(4)),
      csvEscape(r.pinnOrAltOxideNm.toFixed(4)),
      csvEscape(r.selectivityRatio),
      csvEscape(r.fwhmUm),
      csvEscape(r.photonicBoostPct.toFixed(1)),
      csvEscape(r.incubationLagMs.toFixed(3)),
      csvEscape(r.peakRateNmPerS.toFixed(3)),
      csvEscape(r.notes),
    ].join(',')
  );

  return [header, ...lines].join('\n');
}

function buildRadialAndTransientCsvs(comp: PaperSideBySideComparison): {
  radialCsv?: string;
  transientCsv?: string;
} {
  const pde = comp.nominalPdeSolution;
  const pinn = comp.nominalPinnEngine;
  if (!pde) return {};

  const cfg = comp.paper.benchmarkConfig;
  const w0M = cfg.spotRadiusUm * 1e-6;
  const I0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);

  const pinnRadialOx = pinn
    ? pinn.predictOxideProfileNm(pde.rUm, 24)
    : pde.oxideThicknessFinalNm;

  const rHeader = [
    'r_um',
    'T_surf_PDE_K',
    'T_surf_PINN_K',
    'x_ox_PDE_nm',
    'x_ox_PINN_nm',
    'Surface_Ox_Rate_nm_s',
    'Thermoelastic_Stress_GPa',
  ].join(',');
  const rLines = pde.rUm.map((r, i) => {
    const tPinn = pinn
      ? pinn.predictTemperatureK(r, 0, pde.tS[pde.tS.length - 1] || cfg.exposureS)
      : pde.surfaceTempFinalK[i];
    const rM = r * 1e-6;
    const rate = oxidationRateNmPerS({
      Tsurface: pde.surfaceTempFinalK[i],
      xOxNm: pde.oxideThicknessFinalNm[i],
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
    const stressGpa = estimateOxideThermalStressGPa(pde.surfaceTempFinalK[i], cfg.tSubK);
    return [
      r.toFixed(2),
      pde.surfaceTempFinalK[i].toFixed(2),
      tPinn.toFixed(2),
      pde.oxideThicknessFinalNm[i].toFixed(4),
      (pinnRadialOx[i] ?? pde.oxideThicknessFinalNm[i]).toFixed(4),
      rate.toFixed(4),
      stressGpa.toFixed(4),
    ].join(',');
  });

  const delay = analyzeOxidationDelay(cfg, pde);
  const pinnSeries = pinn ? pinn.predictCenterTimeSeries(pde.tS) : null;

  const tHeader = [
    't_s',
    't_ms',
    'T_center_PDE_K',
    'T_center_PINN_K',
    'x_ox_center_PDE_nm',
    'x_ox_center_PINN_nm',
    'dx_dt_center_nm_s',
  ].join(',');
  const tLines = pde.tS.map((tS, i) =>
    [
      tS.toExponential(4),
      (tS * 1e3).toFixed(4),
      pde.centerTempHistoryK[i].toFixed(2),
      (pinnSeries?.tempK[i] ?? pde.centerTempHistoryK[i]).toFixed(2),
      pde.centerOxideHistoryNm[i].toFixed(4),
      (pinnSeries?.oxideNm[i] ?? pde.centerOxideHistoryNm[i]).toFixed(4),
      (delay.rateHistoryNmPerS[i] ?? 0).toFixed(4),
    ].join(',')
  );

  return {
    radialCsv: [rHeader, ...rLines].join('\n'),
    transientCsv: [tHeader, ...tLines].join('\n'),
  };
}

function buildConstantsTableCsv(): string {
  const rows = [
    ['Group', 'Symbol', 'Value_or_Formula', 'Units', 'Archival_Reference'],
    ['Substrate', 'rho_Si', String(RHO_SI), 'kg/m^3', 'CRC / NIST Silicon Density'],
    ['Substrate', 'T_melt_Si', String(T_MELT_SI), 'K', 'Crystalline Silicon Melting Point'],
    ['PhaseChange', 'Delta_H_fusion', String(DELTA_H_FUSION_SI), 'J/kg', 'Mushy-Zone Apparent Cp Latent Buffer (sigma_m=18K)'],
    ['Thermal', 'k_Si(T)', '150 * (T/300)^(-1.33)', 'W/(m*K)', 'Glassbrenner & Slack (1964) / Hull'],
    ['Thermal', 'Cp_Si(T)', 'NIST Shomate (A + B*t + C*t^2 + D*t^3 + E/t^2)/0.0280855', 'J/(kg*K)', 'NIST-JANAF Thermochemical Tables'],
    ['Radiation', 'epsilon_Si / sigma_SB', `${EPSILON_SI} / ${SIGMA_SB}`, '1 / W/(m^2*K^4)', 'Stefan-Boltzmann Radiative Loss'],
    ['OpticalIR', 'alpha_ox(10.6 um)', '2.2e5', '1/m', 'Si-O-Si Phonon Wing Absorption (Boyd & Wilson 1982)'],
    ['Kinetics', 'E_a,lin / E_a,par', '2.00 / 1.23', 'eV', 'Deal & Grove (1965) Dry O2 (<100>)'],
    ['KineticsWet', 'E_a,lin_wet / E_a,par_wet', '2.05 / 0.78', 'eV', 'Deal & Grove (1965) Table I Parallel H2O Channel'],
    ['Kinetics', 'Massoud L1 / L2', '1.0 / 7.0', 'nm', 'Massoud, Plummer & Irene (1985)'],
    ['Photonic', 'h*c / q_e', `${H_PLANCK} * ${C_LIGHT} / ${Q_ELECTRON}`, 'eV*m', 'Planck-Einstein Bandgap Check (Eg=1.12 eV)'],
    ['Mechanics', 'sigma_th(T_s)', '(E_ox/(1-nu))*Delta_alpha*Delta_T_eff', 'GPa', 'Thermoelastic Interfacial Stress w/ >1230K Softening'],
    ['Kinetics', 'k_B', String(K_BOLTZMANN_EV), 'eV/K', 'Boltzmann Constant'],
    ['MovingScan', 'tau_dwell / Pe', '2*w0/v_scan ; (v_scan*w0)/(2*alpha_th)', 's ; dimensionless', '3D ADI Moving Gaussian Heat Source'],
  ];
  return rows.map((r) => r.map(csvEscape).join(',')).join('\n');
}

function buildLimitationsAndRemediationsTableCsv(): string {
  const header = [
    'Target_Drawback',
    'Remediation_Title',
    'Implemented_Physics_or_Numerics',
    'Equation_or_Code_Anchor',
    'Remaining_Boundary_Notes',
  ].join(',');
  const rows = METHOD_REMEDIATIONS_UPGRADES.map((u, idx) => {
    const lim = METHOD_LIMITATIONS_DRAWBACKS[idx];
    return [
      csvEscape(lim ? lim.titleFa : u.targetDrawbackFa),
      csvEscape(u.remediationTitleFa),
      csvEscape(u.implementedPhysicsFa),
      csvEscape(u.equationOrCodeAnchor),
      csvEscape(u.remainingBoundaryFa),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

function buildLatexSummaryTable(comparisons: PaperSideBySideComparison[]): string {
  const body = comparisons
    .map((c) => {
      const cit = `${c.paper.authors} (${c.paper.year})`.replace(/&/g, '\\&');
      const cond = c.paper.reportedCondition.replace(/&/g, '\\&').replace(/µ/g, '\\textmu{}');
      return `  ${cit} & ${cond} & ${c.peakPaperNm.toFixed(2)} & ${c.peakPdeNm.toFixed(2)} & ${c.peakPinnNm.toFixed(2)} & ${c.peakRelErrPct.toFixed(1)}\\% & ${c.rmsePdeNm.toFixed(2)} & ${c.peakTempK.toFixed(0)} \\\\`;
    })
    .join('\n');

  return `\\begin{table*}[t]
\\centering
\\caption{Validation summary of un-calibrated SiOx-PINN (ADI PDE + Kirchhoff $\\Theta$ PINN) against archival silicon oxidation benchmarks.}
\\label{tab:siox_pinn_validation}
\\scriptsize
\\begin{tabular}{@{}llcccccc@{}}
\\toprule
Reference Study & Experimental Condition & Paper (nm) & PDE (nm) & PINN (nm) & Peak Err. & Curve RMSE (nm) & $T_{\\max}$ (K) \\\\
\\midrule
${body}
\\bottomrule
\\end{tabular}
\\end{table*}
`;
}

function buildMovingScanBundleFiles(
  baseSimCfg: SimulationConfig,
  activeScan?: ActiveScanReportSummary | null
): { matrixCsv: string; profilesCsv: string; summaryJson: string } {
  const baseScan = activeScan?.scanConfig ?? DEFAULT_SCAN_CONFIG;
  const regimes: Array<{ label: string; cfg: LaserScanConfig }> = [
    { label: 'Stationary_Spot_Reference', cfg: { ...baseScan, pathType: 'spot' } },
    { label: 'Line_Scan_0.6mm_s', cfg: { ...baseScan, pathType: 'line', scanSpeedMmPerS: 0.6, passes: 1 } },
    { label: 'Line_Scan_2.0mm_s', cfg: { ...baseScan, pathType: 'line', scanSpeedMmPerS: 2.0, passes: 1 } },
    { label: 'L_Bend_90deg_0.6mm_s', cfg: { ...baseScan, pathType: 'l_bend', scanSpeedMmPerS: 0.6, passes: 1 } },
    { label: 'Raster_4x_Hatch36um', cfg: { ...baseScan, pathType: 'raster', scanSpeedMmPerS: 0.6, rasterLines: 4, hatchPitchUm: 36, passes: 1 } },
  ];

  const header = [
    'Scan_Regime',
    'Path_Type',
    'Speed_mm_s',
    'Passes',
    'Total_Path_um',
    'Duration_s',
    'Effective_Dwell_ms',
    'Peclet_Number',
    'Peak_Temp_K',
    'Peak_Oxide_nm',
    'Track_Mean_Oxide_nm',
    'Track_Uniformity_Pct',
    'Track_FWHM_um',
    'OffTrack_Background_nm',
  ].join(',');

  const matrixLines = regimes.map((r) => {
    const sol = solveMovingLaserScan3D(baseSimCfg, r.cfg);
    return [
      csvEscape(r.label),
      csvEscape(r.cfg.pathType),
      csvEscape(r.cfg.scanSpeedMmPerS.toFixed(2)),
      csvEscape(r.cfg.passes),
      csvEscape(sol.kinematics.totalPathLengthUm.toFixed(1)),
      csvEscape(sol.kinematics.totalScanDurationS.toFixed(4)),
      csvEscape(sol.kinematics.effectiveDwellMs.toFixed(2)),
      csvEscape(sol.kinematics.pecletNumber.toFixed(4)),
      csvEscape(sol.peakTempK.toFixed(2)),
      csvEscape(sol.peakOxideNm.toFixed(4)),
      csvEscape(sol.trackMeanOxideNm.toFixed(4)),
      csvEscape(sol.trackUniformityPct.toFixed(2)),
      csvEscape(sol.trackWidthFwhmUm.toFixed(2)),
      csvEscape(sol.offTrackEdgeOxideNm.toFixed(4)),
    ].join(',');
  });

  const activeSol: LaserScanSolution =
    activeScan?.scanSolution ?? solveMovingLaserScan3D(baseSimCfg, baseScan);

  const profHeader = [
    'Along_Coord_um',
    'Along_Oxide_nm',
    'Along_Final_Temp_K',
    'Cross_Offset_um',
    'Cross_Oxide_nm',
    'Cross_Final_Temp_K',
  ].join(',');

  const nRows = Math.max(
    activeSol.alongTrackCoordsUm.length,
    activeSol.crossTrackCoordsUm.length
  );
  const profLines: string[] = [];
  for (let i = 0; i < nRows; i++) {
    profLines.push(
      [
        activeSol.alongTrackCoordsUm[i] !== undefined ? activeSol.alongTrackCoordsUm[i].toFixed(2) : '',
        activeSol.alongTrackOxideNm[i] !== undefined ? activeSol.alongTrackOxideNm[i].toFixed(4) : '',
        activeSol.alongTrackTempK[i] !== undefined ? activeSol.alongTrackTempK[i].toFixed(2) : '',
        activeSol.crossTrackCoordsUm[i] !== undefined ? activeSol.crossTrackCoordsUm[i].toFixed(2) : '',
        activeSol.crossTrackOxideNm[i] !== undefined ? activeSol.crossTrackOxideNm[i].toFixed(4) : '',
        activeSol.crossTrackTempK[i] !== undefined ? activeSol.crossTrackTempK[i].toFixed(2) : '',
      ].join(',')
    );
  }

  const summaryJson = JSON.stringify(
    {
      laserOpticsConfig: baseSimCfg,
      activeScanConfig: baseScan,
      kinematics: activeSol.kinematics,
      metrics: {
        peakTempK: Number(activeSol.peakTempK.toFixed(2)),
        peakOxideNm: Number(activeSol.peakOxideNm.toFixed(4)),
        trackMeanOxideNm: Number(activeSol.trackMeanOxideNm.toFixed(4)),
        trackMinOxideNm: Number(activeSol.trackMinOxideNm.toFixed(4)),
        trackUniformityPct: Number(activeSol.trackUniformityPct.toFixed(2)),
        trackWidthFwhmUm: Number(activeSol.trackWidthFwhmUm.toFixed(2)),
        offTrackEdgeOxideNm: Number(activeSol.offTrackEdgeOxideNm.toFixed(4)),
      },
    },
    null,
    2
  );

  return {
    matrixCsv: [header, ...matrixLines].join('\n'),
    profilesCsv: [profHeader, ...profLines].join('\n'),
    summaryJson,
  };
}

export async function exportCategorizedBenchmarksZip(
  comparisons: PaperSideBySideComparison[],
  fileName = 'SiOx-PINN_Literature_Validation_Bundle.zip',
  extra?: {
    dossier?: ValidationIntegrityDossier | null;
    activeSimCfg?: SimulationConfig;
    activeScan?: ActiveScanReportSummary | null;
  }
): Promise<{ totalFiles: number; totalRegimes: number }> {
  const zip = new JSZip();
  let totalFiles = 0;
  let totalRegimes = 0;

  const summaryHeader = [
    'Category_Folder',
    'Paper_ID',
    'Citation',
    'Condition',
    'Paper_Peak_Oxide_nm',
    'PDE_Peak_Oxide_nm',
    'PINN_Peak_Oxide_nm',
    'PDE_Peak_Diff_nm',
    'PDE_Peak_Rel_Err_Pct',
    'PINN_Peak_Diff_nm',
    'PINN_Peak_Rel_Err_Pct',
    'Curve_MAE_PDE_nm',
    'Curve_RMSE_PDE_nm',
    'Curve_RMSE_PINN_nm',
    'Temp_Diff_K',
    'Regimes_Simulated',
  ].join(',');

  const summaryLines: string[] = [];

  for (const comp of comparisons) {
    const folder = zip.folder(comp.paper.categoryFolder);
    if (!folder) continue;

    const svgStr = buildSideBySideFigureSvg(comp);
    const regimeRows = generatePaperRegimesSweep(comp.paper);
    totalRegimes += regimeRows.length;

    folder.file(
      'params.json',
      JSON.stringify(
        {
          paperId: comp.paper.id,
          authors: comp.paper.authors,
          year: comp.paper.year,
          journal: comp.paper.journal,
          title: comp.paper.title,
          reportedCondition: comp.paper.reportedCondition,
          detailedParameters: comp.paper.detailedParameters,
          metrics: {
            peakPaperNm: Number(comp.peakPaperNm.toFixed(3)),
            peakPdeNm: Number(comp.peakPdeNm.toFixed(3)),
            peakPinnNm: Number(comp.peakPinnNm.toFixed(3)),
            peakDiffPdeNm: Number(comp.peakDiffPdeNm.toFixed(3)),
            peakDiffPinnNm: Number(comp.peakDiffPinnNm.toFixed(3)),
            peakTempK: Number(comp.peakTempK.toFixed(2)),
            tempDiffK: Number(comp.tempDiffK.toFixed(2)),
            peakRelErrPct: Number(comp.peakRelErrPct.toFixed(2)),
            pinnPeakRelErrPct: Number(comp.pinnPeakRelErrPct.toFixed(2)),
            maePdeNm: Number(comp.maePdeNm.toFixed(3)),
            maePinnNm: Number(comp.maePinnNm.toFixed(3)),
            rmsePdeNm: Number(comp.rmsePdeNm.toFixed(3)),
            rmsePinnNm: Number(comp.rmsePinnNm.toFixed(3)),
          },
        },
        null,
        2
      )
    );
    folder.file('side_by_side_data.csv', buildSideBySideCsv(comp));
    folder.file('regimes_sweep.csv', buildRegimesCsv(comp));
    folder.file('side_by_side_figure.svg', svgStr);
    totalFiles += 4;

    const { radialCsv, transientCsv } = buildRadialAndTransientCsvs(comp);
    if (radialCsv) {
      folder.file('radial_profile_full.csv', radialCsv);
      totalFiles += 1;
    }
    if (transientCsv) {
      folder.file('transient_kinetics_center.csv', transientCsv);
      totalFiles += 1;
    }

    const figPng = await svgStringToPngBlob(svgStr, 980, 395);
    if (figPng) {
      folder.file('side_by_side_figure.png', figPng);
      totalFiles += 1;
    }

    const crossPng = await renderCrossSectionPngBlob(comp);
    if (crossPng) {
      folder.file('thermal_2d_cross_section.png', crossPng);
      totalFiles += 1;
    }

    summaryLines.push(
      [
        csvEscape(comp.paper.categoryFolder),
        csvEscape(comp.paper.id),
        csvEscape(`${comp.paper.authors} (${comp.paper.year})`),
        csvEscape(comp.paper.reportedCondition),
        csvEscape(comp.peakPaperNm.toFixed(2)),
        csvEscape(comp.peakPdeNm.toFixed(3)),
        csvEscape(comp.peakPinnNm.toFixed(3)),
        csvEscape(comp.peakDiffPdeNm.toFixed(3)),
        csvEscape(comp.peakRelErrPct.toFixed(2)),
        csvEscape(comp.peakDiffPinnNm.toFixed(3)),
        csvEscape(comp.pinnPeakRelErrPct.toFixed(2)),
        csvEscape(comp.maePdeNm.toFixed(3)),
        csvEscape(comp.rmsePdeNm.toFixed(3)),
        csvEscape(comp.rmsePinnNm.toFixed(3)),
        csvEscape(comp.tempDiffK.toFixed(2)),
        csvEscape(regimeRows.length),
      ].join(',')
    );
  }

  // Manuscript-ready summary folder (Tables + Constants + XeLaTeX & Word reports)
  const manuscriptFolder = zip.folder('00_Manuscript_Summary_Tables');
  if (manuscriptFolder) {
    manuscriptFolder.file('Table1_Validation_Summary.csv', [summaryHeader, ...summaryLines].join('\n'));
    manuscriptFolder.file('Table2_Validation_LaTeX.tex', buildLatexSummaryTable(comparisons));
    manuscriptFolder.file('Table3_Physical_Constants_and_Equations.csv', buildConstantsTableCsv());
    manuscriptFolder.file('Table4_Limitations_and_Remediations.csv', buildLimitationsAndRemediationsTableCsv());
    manuscriptFolder.file(
      'Manuscript_Validation_Executive_Report.tex',
      buildValidationLatexString(comparisons, extra?.dossier ?? null, extra?.activeScan ?? null)
    );
    const wordBlob = await buildValidationWordDocxBlob(
      comparisons,
      extra?.dossier ?? null,
      extra?.activeScan ?? null
    );
    manuscriptFolder.file('Executive_Validation_Report.docx', wordBlob);
    totalFiles += 6;
  }

  // Moving-beam 3D / 2D cross-section surface scan window data (for paper results section)
  const refLaserCfg =
    extra?.activeSimCfg ??
    comparisons.find((c) => c.paper.id === 'val_boyd_micheli')?.paper.benchmarkConfig ??
    comparisons[0]?.paper.benchmarkConfig;
  if (refLaserCfg) {
    const scanFolder = zip.folder('05_Moving_Laser_Surface_Scan_Window');
    if (scanFolder) {
      const scanBundle = buildMovingScanBundleFiles(refLaserCfg, extra?.activeScan ?? null);
      scanFolder.file('scan_kinematics_matrix.csv', scanBundle.matrixCsv);
      scanFolder.file('active_scan_along_and_cross_profiles.csv', scanBundle.profilesCsv);
      scanFolder.file('active_scan_summary.json', scanBundle.summaryJson);
      totalFiles += 3;
      totalRegimes += 5;
    }
  }

  zip.file(
    'README.md',
    [
      '# SiOx-PINN Publication-Ready Research Bundle',
      '',
      'All CSV, JSON, SVG, PNG, Word, and LaTeX files are generated directly from physics-based ADI PDE, 3D Moving-Laser ADI, and Kirchhoff-PINN solvers without empirical curve fitting:',
      '',
      '- `00_Manuscript_Summary_Tables/` — Manuscript Tables 1-4 (`CSV` + `LaTeX booktabs`), constants/equations reference, limitations & remediations matrix, full XeLaTeX report, and formatted RTL Word Executive Report (`.docx`)',
      '- `01_Thermal_Furnace_Kinetics/` — Deal & Grove (1965), Massoud et al. (1985)',
      '- `02_IR_FreeCarrier_Laser_10600nm/` — Boyd & Wilson (1982) including dry baseline vs Si-O-Si phonon & wet humidity regimes',
      '- `03_Visible_Photonic_Laser_514nm/` — Boyd & Micheli (1987), Young & Tiller (1987)',
      '- `04_UV_TOPCon_Laser_355nm/` — Dasgupta, Ok & Rohatgi et al. (2023) including CW baseline vs Duhamel-Jensen ns pulsed & cleanroom humidity regimes',
      '- `05_Moving_Laser_Surface_Scan_Window/` — Moving-beam kinematics matrix (Spot vs Line vs L-bend vs Raster), Péclet Pe, Track Uniformity %, FWHM, and along/cross-track profiles',
      '',
      'Each paper subfolder includes manuscript-grade datasets:',
      '1. `params.json` — Exact published parameters and PDE/PINN error telemetry',
      '2. `side_by_side_data.csv` — Point-by-point plotting coordinates + residual absolute & relative errors',
      '3. `regimes_sweep.csv` — Multi-regime matrix with Melt Margin (K), FWHM (um), Photonic Boost (%), Incubation Lag (ms), and Peak Rate (nm/s)',
      '4. `radial_profile_full.csv` & `transient_kinetics_center.csv` (laser studies) — Full spatial, thermal stress (GPa), & time-evolution curves for journal plots',
      '5. `side_by_side_figure.svg/.png` & `thermal_2d_cross_section.png` — High-resolution vector & raster figures',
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

  return { totalFiles, totalRegimes };
}
