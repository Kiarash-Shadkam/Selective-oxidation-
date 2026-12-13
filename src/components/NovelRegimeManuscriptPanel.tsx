import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderArchive, Layers, PlayCircle } from 'lucide-react';
import {
  NOVEL_MANUSCRIPT_REGIMES,
  NovelAblationRow,
  NovelRegimeResult,
  NovelSuiteBundle,
  buildNovelRadialAndStressSvg,
  buildNovelScanAndConvergenceSvg,
  computeNovelAblationStudy,
  runSingleNovelRegime,
} from '../physics/novelRegimeRunner';
import { SimulationConfig } from '../physics/siliconPhysics';
import { LaserScanConfig } from '../physics/laserScanSolver';
import {
  exportNovelRegimesManuscriptZip,
  renderNovelTopologyCanvas,
} from '../utils/novelRegimeZipExporter';
import { renderScanCrossSectionToCanvas } from './ThermalHeatmapCanvas';

interface NovelRegimeManuscriptPanelProps {
  onLoadRegimeInSimulator: (simCfg: SimulationConfig, scanCfg: LaserScanConfig) => void;
  deferCompute?: boolean;
}

type TopologyCanvasMode = 'oxide' | 'temp' | 'depth_xz';
type ChartViewMode = 'radial_stress' | 'scan_conv';

export const NovelRegimeManuscriptPanel: React.FC<NovelRegimeManuscriptPanelProps> = ({
  onLoadRegimeInSimulator,
  deferCompute = false,
}) => {
  const [results, setResults] = useState<NovelRegimeResult[]>([]);
  const [ablation, setAblation] = useState<NovelAblationRow[]>([]);
  const [isComputing, setIsComputing] = useState<boolean>(true);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [topoMode, setTopoMode] = useState<TopologyCanvasMode>('oxide');
  const [chartMode, setChartMode] = useState<ChartViewMode>('radial_stress');
  const [isExportingZip, setIsExportingZip] = useState<boolean>(false);
  const [exportStatusFa, setExportStatusFa] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Progressive non-blocking execution of N1, N2, N3 + 5-stage ablation
  useEffect(() => {
    if (deferCompute || ablation.length > 0) return;
    let cancelled = false;
    const computed: NovelRegimeResult[] = [];
    let step = 0;

    const tick = () => {
      if (cancelled) return;
      if (step < NOVEL_MANUSCRIPT_REGIMES.length) {
        const res = runSingleNovelRegime(NOVEL_MANUSCRIPT_REGIMES[step]);
        computed.push(res);
        setResults([...computed]);
        step += 1;
        window.setTimeout(tick, 24);
      } else {
        const abRows = computeNovelAblationStudy(computed[0]);
        if (!cancelled) {
          setAblation(abRows);
          setIsComputing(false);
        }
      }
    };

    const timer = window.setTimeout(tick, 40);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [deferCompute, ablation.length]);

  const activeResult = results[selectedIdx] ?? results[0] ?? null;

  // Render active canvas (3D/2D Surface Topology or 2D XZ Depth Cross-Section)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeResult) return;

    if (topoMode === 'depth_xz') {
      const midSnap = Math.max(
        0,
        Math.floor(activeResult.scanSolution.snapshots.length * 0.65)
      );
      renderScanCrossSectionToCanvas(canvas, {
        simCfg: activeResult.definition.simConfig,
        scanSolution: activeResult.scanSolution,
        snapIdx: midSnap,
        showProcessOverlays: true,
      });
    } else {
      renderNovelTopologyCanvas(canvas, activeResult, topoMode);
    }
  }, [activeResult, topoMode]);

  const activeSvgHtml = useMemo(() => {
    if (!activeResult) return '';
    return chartMode === 'radial_stress'
      ? buildNovelRadialAndStressSvg(activeResult)
      : buildNovelScanAndConvergenceSvg(activeResult);
  }, [activeResult, chartMode]);

  const handleDownloadNovelZip = async () => {
    if (results.length < NOVEL_MANUSCRIPT_REGIMES.length || ablation.length === 0) return;
    setIsExportingZip(true);
    setExportStatusFa(null);
    try {
      const bundle: NovelSuiteBundle = { results, ablation };
      const out = await exportNovelRegimesManuscriptZip(bundle);
      setExportStatusFa(
        `بسته زیپ رژیم‌های کاری نوآورانه مقاله با ${out.totalFiles} فایل (شامل شبکه‌های سه‌بعدی 31×31 توپولوژی، مقطع عمقی 2D، مطالعه سهم نوآوری‌ها، جداول LaTeX و گزارش Word) دانلود شد.`
      );
    } finally {
      setIsExportingZip(false);
    }
  };

  return (
    <section
      data-testid="novel-manuscript-regime-section"
      className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-5 space-y-5 min-w-0 overflow-hidden"
    >
      {/* Top Title + Primary Export Action */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="max-w-3xl min-w-0">
          <div className="flex items-center gap-2 text-xs text-cyan-800 font-medium">
            <Layers className="w-4 h-4 shrink-0" />
            <span>بخش مطالعه موردی جدید مقاله · رژیم‌های طراحی‌شده مستقل از مقالات پیشین</span>
          </div>
          <h3 className="text-base sm:text-lg font-semibold text-slate-900 mt-1">
            رژیم‌های کاری نوآورانه یکپارچه (همراه با توپولوژی ۳بعدی، مقطع ۲بعدی، تنش و مطالعه سهم نوآوری‌ها)
          </h3>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            علاوه بر اعتبارسنجی ۶ مقاله مرجع، این بخش ۳ رژیم جدید را با بهره‌گیری هم‌زمان از انتگرال پالس دوهامل–ینسن، کانال رطوبت کلین‌روم، جذب فونونی اکسید، بافر گرمای نهان ذوب، تنش حرارتی فصل‌مشترک، اسکن لیزر متحرک و PINN کیرشهف شبیه‌سازی می‌کند.
          </p>
        </div>

        <button
          type="button"
          data-testid="download-novel-regime-zip-btn"
          onClick={handleDownloadNovelZip}
          disabled={isComputing || isExportingZip}
          className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors sm:whitespace-nowrap max-w-full"
        >
          <FolderArchive className="w-4 h-4 text-cyan-400 shrink-0" />
          {isComputing
            ? `در حال محاسبه (${results.length}/${NOVEL_MANUSCRIPT_REGIMES.length})...`
            : isExportingZip
            ? 'در حال بسته‌بندی ZIP...'
            : 'دانلود ZIP کامل رژیم‌های نوآورانه مقاله'}
        </button>
      </div>

      {exportStatusFa && (
        <div
          data-testid="novel-zip-status"
          className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md px-4 py-2.5 text-xs font-medium"
        >
          {exportStatusFa}
        </div>
      )}

      {/* Segmented Regime Switcher + Load into Live Simulator */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg"
          role="tablist"
          aria-label="انتخاب رژیم کاری نوآورانه"
        >
          {NOVEL_MANUSCRIPT_REGIMES.map((def, idx) => {
            const isSelected = selectedIdx === idx;
            return (
              <button
                key={def.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`novel-regime-tab-${def.shortCode}`}
                onClick={() => setSelectedIdx(idx)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {def.shortCode} · {def.simConfig.wavelengthNm === 10600 ? '10.6 µm CO₂' : `${def.simConfig.wavelengthNm} nm`} ({def.scanConfig.pathType})
              </button>
            );
          })}
        </div>

        {activeResult && (
          <button
            type="button"
            data-testid="load-novel-in-simulator-btn"
            onClick={() =>
              onLoadRegimeInSimulator(
                activeResult.definition.simConfig,
                activeResult.definition.scanConfig
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-cyan-900 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <PlayCircle className="w-4 h-4 text-cyan-700" />
            بارگذاری {activeResult.definition.shortCode} در شبیه‌ساز تعاملی
          </button>
        )}
      </div>

      {/* Active Regime Description & Precision KPI Strip */}
      {activeResult ? (
        <>
          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2">
            <div className="text-sm font-semibold text-slate-900">
              {activeResult.definition.titleFa}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {activeResult.definition.designRationaleFa}
            </p>
            <div
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono text-slate-600 pt-1"
              dir="ltr"
            >
              {activeResult.definition.innovationsTags.map((tag, i) => (
                <React.Fragment key={tag}>
                  {i > 0 && <span aria-hidden="true">·</span>}
                  <span>{tag}</span>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3" dir="ltr">
            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-[11px] text-slate-500">Peak Oxide (PDE / PINN)</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-cyan-800 mt-0.5">
                {activeResult.peakPdeOxideNm.toFixed(2)}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {activeResult.peakPinnOxideNm.toFixed(2)} nm
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-[11px] text-slate-500">Scan Ribbon Mean &amp; Unif.</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-emerald-700 mt-0.5">
                {activeResult.scanSolution.trackMeanOxideNm.toFixed(2)} nm{' '}
                <span className="text-xs font-normal text-slate-500">
                  ({activeResult.scanSolution.trackUniformityPct.toFixed(1)}%)
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-[11px] text-slate-500">Peak T / Melt Margin (1687 K)</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-amber-700 mt-0.5">
                {Math.max(activeResult.peakPdeTempK, activeResult.scanSolution.peakTempK).toFixed(0)} K{' '}
                <span className="text-xs font-normal text-emerald-700">
                  (+{activeResult.meltMarginK.toFixed(0)} K)
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-[11px] text-slate-500">Max Stress σ_th / Selectivity</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-violet-700 mt-0.5">
                {activeResult.maxStressGpa.toFixed(2)} GPa{' '}
                <span className="text-xs font-normal text-slate-500">
                  · {activeResult.selectivityRatio.toFixed(1)}×
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-3 col-span-2 md:col-span-1">
              <div className="text-[11px] text-slate-500">PINN Rel. L₂ / FWHM</div>
              <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {activeResult.finalL2TempPct.toFixed(2)}%{' '}
                <span className="text-xs font-normal text-slate-500">
                  · {activeResult.scanSolution.trackWidthFwhmUm.toFixed(1)} µm
                </span>
              </div>
            </div>
          </div>

          {/* 2-Column Visual Topology & Quantitative Curves */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch min-w-0">
            {/* Wafer Topology / Depth Cross-Section Canvas */}
            <div className="border border-slate-200 rounded-md p-3 flex flex-col justify-between bg-slate-50/40 space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  توپولوژی سطحی ۳بعدی و مقطع عمقی ۲بعدی
                </span>
                <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-200/70 rounded max-w-full">
                  <button
                    type="button"
                    onClick={() => setTopoMode('oxide')}
                    className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                      topoMode === 'oxide' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    توپولوژی اکسید (x,y)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopoMode('temp')}
                    className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                      topoMode === 'temp' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    دمای پایان اسکن
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopoMode('depth_xz')}
                    className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                      topoMode === 'depth_xz' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    مقطع عمقی (x,z)
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded bg-white overflow-hidden flex items-center justify-center">
                <canvas
                  ref={canvasRef}
                  width={560}
                  height={400}
                  data-testid="novel-topology-canvas"
                  className="w-full h-auto block"
                />
              </div>
            </div>

            {/* Publication Vector SVG Preview */}
            <div className="border border-slate-200 rounded-md p-3 flex flex-col justify-between bg-slate-50/40 space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  نمودارهای پروفیل، تنش و همگرایی آماده مقاله
                </span>
                <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-200/70 rounded max-w-full">
                  <button
                    type="button"
                    onClick={() => setChartMode('radial_stress')}
                    className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                      chartMode === 'radial_stress' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    پروفیل PDE/PINN و تنش
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('scan_conv')}
                    className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
                      chartMode === 'scan_conv' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    یکنواختی مسیر و L₂
                  </button>
                </div>
              </div>

              <div
                className="border border-slate-200 rounded bg-white p-2 overflow-hidden flex-1 flex items-center"
                dir="ltr"
                dangerouslySetInnerHTML={{ __html: activeSvgHtml }}
              />
            </div>
          </div>

          {/* 5-Stage Ablation Table */}
          {ablation.length > 0 && (
            <div className="space-y-2 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  آنالیز سهم هر نوآوری بر روی رژیم شاخص N1 (Ablation Study برای مقاله)
                </h4>
                <span className="text-[11px] text-slate-500">
                  مقایسه گام‌به‌گام بدون تغییر ضرایب ثابت · آماده درج در بخش Results &amp; Discussion
                </span>
              </div>
              <div className="border border-slate-200 rounded-md overflow-x-auto">
                <table className="w-full text-right border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                      <th className="py-2.5 px-3">مرحله</th>
                      <th className="py-2.5 px-3">پیکربندی مدل</th>
                      <th className="py-2.5 px-3 text-left" dir="ltr">T_max (K)</th>
                      <th className="py-2.5 px-3 text-left" dir="ltr">PDE / PINN (nm)</th>
                      <th className="py-2.5 px-3 text-left" dir="ltr">PINN L₂</th>
                      <th className="py-2.5 px-3 text-left" dir="ltr">Track Uniformity</th>
                      <th className="py-2.5 px-3">دستاورد فیزیکی / عددی</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-slate-700">
                    {ablation.map((row) => (
                      <tr key={row.stageCode} className="hover:bg-slate-50/80">
                        <td className="py-2 px-3 font-mono font-semibold text-cyan-800">{row.stageCode}</td>
                        <td className="py-2 px-3 font-medium text-slate-900">{row.labelFa}</td>
                        <td className="py-2 px-3 font-mono tabular-nums text-left" dir="ltr">
                          {row.peakTempK.toFixed(0)} K
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-left" dir="ltr">
                          {row.peakOxidePdeNm.toFixed(2)} / {row.peakOxidePinnNm.toFixed(2)} nm
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-left" dir="ltr">
                          {row.pinnL2TempPct.toFixed(2)}%
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-left" dir="ltr">
                          {row.trackUniformityPct.toFixed(1)}%
                        </td>
                        <td className="py-2 px-3 text-[11px] text-slate-600">{row.keyFindingFa}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="bg-slate-50 border border-slate-200 rounded-md p-6 text-center text-xs text-slate-600">
          در حال حل معادلات PDE/ADI، اسکن سه‌بعدی و آموزش Kirchhoff-PINN برای رژیم‌های نوآورانه...
        </div>
      )}
    </section>
  );
};
