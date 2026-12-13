import React, { useMemo, useState } from 'react';
import { Clock, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { PdeReferenceSolution, TemporalConvergenceReport } from '../physics/pdeReferenceSolver';
import { SimulationConfig } from '../physics/siliconPhysics';
import { analyzeOxidationDelay, classifyOxidationStage } from '../physics/oxidationDelay';

interface TransientTimeChartProps {
  config: SimulationConfig;
  pdeSolution: PdeReferenceSolution;
  pinnTempHistoryK: number[];
  pinnOxideHistoryNm: number[];
  snapshotIndex: number;
  onSnapshotIndexChange: (idx: number) => void;
  isPlayingTime: boolean;
  onTogglePlayTime: () => void;
  temporalConvergence: TemporalConvergenceReport | null;
}

function formatTimeUnit(tS: number, maxS: number): string {
  if (maxS < 0.005) {
    return `${(tS * 1e6).toFixed(0)} µs`;
  }
  if (maxS >= 1.5) {
    return `${tS.toFixed(2)} s`;
  }
  return `${(tS * 1e3).toFixed(1)} ms`;
}

export const TransientTimeChart: React.FC<TransientTimeChartProps> = ({
  config,
  pdeSolution,
  pinnTempHistoryK,
  pinnOxideHistoryNm,
  snapshotIndex,
  onSnapshotIndexChange,
  isPlayingTime,
  onTogglePlayTime,
  temporalConvergence,
}) => {
  const [showRateOverlay, setShowRateOverlay] = useState(true);

  const delayAnalysis = useMemo(
    () => analyzeOxidationDelay(config, pdeSolution),
    [config, pdeSolution]
  );

  const snapshots = pdeSolution.snapshots;
  const clampedIdx = Math.min(Math.max(0, snapshotIndex), snapshots.length - 1);
  const currentSnap = snapshots[clampedIdx];
  const tMaxS = pdeSolution.tS[pdeSolution.tS.length - 1] || 1e-6;

  const currentStage = useMemo(
    () => classifyOxidationStage(currentSnap.tS, currentSnap.xOxCenterNm, delayAnalysis),
    [currentSnap.tS, currentSnap.xOxCenterNm, delayAnalysis]
  );

  // Interpolate center oxidation rate at current snapshot time
  const currentFrac = Math.min(1, Math.max(0, currentSnap.tS / tMaxS));
  const rateIdx = Math.min(
    delayAnalysis.rateHistoryNmPerS.length - 1,
    Math.round(currentFrac * (delayAnalysis.rateHistoryNmPerS.length - 1))
  );
  const currentRateNmPerS = delayAnalysis.rateHistoryNmPerS[rateIdx] ?? 0;

  const W = 540;
  const H = 220;
  const padL = 48;
  const padR = 54;
  const padT = 26;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allOx = [...pdeSolution.centerOxideHistoryNm, ...pinnOxideHistoryNm];
  const oxMin = Math.min(...allOx) * 0.95;
  const oxMax = Math.max(oxMin + 0.5, Math.max(...allOx) * 1.08);

  const allT = [...pdeSolution.centerTempHistoryK, ...pinnTempHistoryK];
  const tMin = Math.min(...allT) - 20;
  const tMax = Math.max(tMin + 50, Math.max(...allT) + 35);

  const rateMax = Math.max(1e-3, delayAnalysis.peakRateNmPerS * 1.15);

  const xScale = (tS: number) => padL + (tS / tMaxS) * plotW;
  const yOxScale = (ox: number) => padT + plotH - ((ox - oxMin) / (oxMax - oxMin)) * plotH;
  const yTScale = (T: number) => padT + plotH - ((T - tMin) / (tMax - tMin)) * plotH;
  const yRateScale = (r: number) => padT + plotH - (r / rateMax) * plotH;

  const buildPath = (xs: number[], ys: number[], yFn: (v: number) => number) =>
    xs
      .map((t, i) => `${i === 0 ? 'M' : 'L'}${xScale(t).toFixed(1)},${yFn(ys[i]).toFixed(1)}`)
      .join(' ');

  const pdeOxPath = buildPath(pdeSolution.tS, pdeSolution.centerOxideHistoryNm, yOxScale);
  const pdeTempPath = buildPath(pdeSolution.tS, pdeSolution.centerTempHistoryK, yTScale);
  const pinnOxPath = buildPath(pdeSolution.tS, pinnOxideHistoryNm, yOxScale);
  const pinnTempPath = buildPath(pdeSolution.tS, pinnTempHistoryK, yTScale);
  const ratePath = buildPath(pdeSolution.tS, delayAnalysis.rateHistoryNmPerS, yRateScale);

  const rateFillPath =
    pdeSolution.tS.length > 1
      ? `${ratePath} L${xScale(tMaxS).toFixed(1)},${(padT + plotH).toFixed(1)} L${xScale(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  const cursorX = xScale(currentSnap.tS);
  const onsetX = xScale(Math.min(tMaxS, delayAnalysis.tOnsetS));

  const pinnAtCurT =
    pinnTempHistoryK[Math.min(pinnTempHistoryK.length - 1, Math.round(currentFrac * (pinnTempHistoryK.length - 1)))] ??
    currentSnap.tMaxK;
  const pinnOxAtCurT =
    pinnOxideHistoryNm[Math.min(pinnOxideHistoryNm.length - 1, Math.round(currentFrac * (pinnOxideHistoryNm.length - 1)))] ??
    currentSnap.xOxCenterNm;

  const stageStyle =
    currentStage.id === 'incubation'
      ? 'bg-slate-50 border-slate-300 text-slate-900'
      : currentStage.id === 'kinetic_burst'
      ? 'bg-violet-50/70 border-violet-300 text-violet-950'
      : 'bg-cyan-50/70 border-cyan-300 text-cyan-950';

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            حل‌گر زمانی گذرا: تحول دمای مرکز، نرخ لحظه‌ای واکنش و رشد اکسید
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            گام زمانی فعال:{' '}
            <span className="font-mono text-slate-800" dir="ltr">
              Δt = {formatTimeUnit(pdeSolution.dtS, tMaxS)} ({pdeSolution.nTimeSteps} steps)
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowRateOverlay((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs transition-colors whitespace-nowrap shrink-0 ${
            showRateOverlay
              ? 'bg-violet-50 border-violet-300 text-violet-800 font-medium'
              : 'bg-slate-50 border-slate-200 text-slate-600'
          }`}
        >
          <span className="w-3 h-0.5 bg-violet-600 inline-block" />
          {showRateOverlay ? 'مخفی‌سازی نرخ واکنش dx_ox/dt' : 'نمایش نرخ واکنش dx_ox/dt'}
        </button>
      </div>

      {/* Explicit Line Legend Bar */}
      <div
        data-testid="transient-chart-legend"
        className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-700"
      >
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#0e7490" strokeWidth="2.4" />
          </svg>
          <span>ضخامت اکسید PDE</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#06b6d4" strokeWidth="2.0" strokeDasharray="5 3" />
          </svg>
          <span>ضخامت اکسید PINN</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#d97706" strokeWidth="2.1" />
          </svg>
          <span>دمای مرکز PDE</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#f59e0b" strokeWidth="1.9" strokeDasharray="5 3" />
          </svg>
          <span>دمای مرکز PINN</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#9333ea" strokeWidth="1.8" strokeDasharray="3 2" />
          </svg>
          <span>نرخ لحظه‌ای <span dir="ltr" className="font-mono">dx_ox/dt</span></span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="10" aria-hidden="true">
            <line x1="7" y1="0" x2="7" y2="10" stroke="#7c3aed" strokeWidth="1.6" strokeDasharray="3 2" />
          </svg>
          <span>زمان شروع اکسید (<span dir="ltr" className="font-mono">t_onset</span>)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-2.5 rounded-xs bg-slate-300/60 border border-slate-400/50 inline-block shrink-0" />
          <span>کمون گرمایی</span>
        </span>
      </div>

      <div dir="ltr">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[215px] select-none"
          role="img"
          aria-label="نمودار زمانی تحول دمای مرکز، نرخ واکنش و رشد ضخامت اکسید"
        >
          {/* Incubation lag shading zone (0 -> t_onset) */}
          {delayAnalysis.tOnsetS > 0 && (
            <rect
              x={padL}
              y={padT}
              width={Math.max(0, onsetX - padL)}
              height={plotH}
              fill="rgba(148, 163, 184, 0.14)"
            />
          )}

          <text x={4} y={14} fontSize="10" fontWeight="600" fill="#0e7490" fontFamily="JetBrains Mono, monospace">
            x_ox (nm)
          </text>
          <text
            x={W - 4}
            y={14}
            textAnchor="end"
            fontSize="10"
            fontWeight="600"
            fill="#d97706"
            fontFamily="JetBrains Mono, monospace"
          >
            T_center (K)
          </text>

          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const y = padT + frac * plotH;
            const oxVal = oxMax - frac * (oxMax - oxMin);
            const tVal = tMax - frac * (tMax - tMin);
            return (
              <g key={frac}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9.5"
                  fill="#0e7490"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {oxVal.toFixed(1)}
                </text>
                <text
                  x={W - padR + 6}
                  y={y + 3}
                  textAnchor="start"
                  fontSize="9.5"
                  fill="#d97706"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tVal.toFixed(0)}
                </text>
              </g>
            );
          })}

          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const t = frac * tMaxS;
            const x = xScale(t);
            return (
              <text
                key={frac}
                x={x}
                y={H - 8}
                textAnchor="middle"
                fontSize="9.5"
                fill="#64748b"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatTimeUnit(t, tMaxS)}
              </text>
            );
          })}

          {showRateOverlay && rateFillPath && (
            <>
              <path d={rateFillPath} fill="rgba(147, 51, 234, 0.08)" />
              <path d={ratePath} fill="none" stroke="#9333ea" strokeWidth="1.6" strokeDasharray="3 2" />
            </>
          )}

          {/* Onset marker t_onset */}
          {delayAnalysis.tOnsetS > 0 && delayAnalysis.tOnsetS < tMaxS * 0.96 && (
            <g>
              <line
                x1={onsetX}
                y1={padT}
                x2={onsetX}
                y2={padT + plotH}
                stroke="#7c3aed"
                strokeWidth="1.2"
                strokeDasharray="4 2"
              />
              <text
                x={Math.min(W - padR - 45, onsetX + 4)}
                y={padT + 11}
                fontSize="9"
                fontWeight="600"
                fill="#6d28d9"
                fontFamily="JetBrains Mono, monospace"
              >
                t_onset = {formatTimeUnit(delayAnalysis.tOnsetS, tMaxS)}
              </text>
            </g>
          )}

          <path d={pdeTempPath} fill="none" stroke="#d97706" strokeWidth="2.1" />
          <path d={pinnTempPath} fill="none" stroke="#f59e0b" strokeWidth="1.8" strokeDasharray="5 4" />
          <path d={pdeOxPath} fill="none" stroke="#0e7490" strokeWidth="2.4" />
          <path d={pinnOxPath} fill="none" stroke="#06b6d4" strokeWidth="1.9" strokeDasharray="5 4" />

          <line x1={cursorX} y1={padT} x2={cursorX} y2={padT + plotH} stroke="#0f172a" strokeWidth="1.2" strokeDasharray="3 3" />
          <circle cx={cursorX} cy={yTScale(currentSnap.tMaxK)} r="3.5" fill="#d97706" stroke="#fff" strokeWidth="1" />
          <circle cx={cursorX} cy={yOxScale(currentSnap.xOxCenterNm)} r="3.5" fill="#0e7490" stroke="#fff" strokeWidth="1" />
          {showRateOverlay && (
            <circle cx={cursorX} cy={yRateScale(currentRateNmPerS)} r="3.2" fill="#9333ea" stroke="#fff" strokeWidth="1" />
          )}
        </svg>
      </div>

      {/* Time Playback & Snapshot Scrubber */}
      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSnapshotIndexChange(Math.max(0, clampedIdx - 1))}
            disabled={clampedIdx === 0}
            className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-35 border border-slate-200 rounded bg-slate-50"
            title="گام قبلی"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onTogglePlayTime}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded whitespace-nowrap shrink-0"
          >
            {isPlayingTime ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlayingTime ? 'توقف زمان' : 'پخش زمانی'}
          </button>
          <button
            type="button"
            onClick={() => onSnapshotIndexChange(Math.min(snapshots.length - 1, clampedIdx + 1))}
            disabled={clampedIdx >= snapshots.length - 1}
            className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-35 border border-slate-200 rounded bg-slate-50"
            title="گام بعدی"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 min-w-[160px] flex items-center gap-2.5">
          <input
            type="range"
            aria-label="اسلایدر لحظه زمانی نمایش"
            min={0}
            max={Math.max(0, snapshots.length - 1)}
            step={1}
            value={clampedIdx}
            onChange={(e) => onSnapshotIndexChange(Number(e.target.value))}
            className="w-full"
          />
          <span className="text-xs font-mono tabular-nums text-slate-900 whitespace-nowrap" dir="ltr">
            t = {formatTimeUnit(currentSnap.tS, tMaxS)}
          </span>
        </div>

        <div className="text-[11px] font-mono tabular-nums text-slate-600 flex flex-wrap items-center gap-3" dir="ltr">
          <span>
            T(t): <strong className="text-amber-700">{currentSnap.tMaxK.toFixed(0)} K</strong> /{' '}
            <span className="text-slate-500">{pinnAtCurT.toFixed(0)} K PINN</span>
          </span>
          <span>
            x_ox(t): <strong className="text-cyan-800">{currentSnap.xOxCenterNm.toFixed(2)} nm</strong> /{' '}
            <span className="text-slate-500">{pinnOxAtCurT.toFixed(2)} nm</span>
          </span>
          <span className="text-violet-800">
            Rate: <strong>{currentRateNmPerS.toFixed(2)} nm/s</strong>
          </span>
          {temporalConvergence && (
            <span className={temporalConvergence.converged ? 'text-emerald-700' : 'text-amber-700'}>
              Δt vs Δt/2: ΔT {temporalConvergence.relTempDiffPct.toFixed(2)}% · Δx {temporalConvergence.oxideDiffNm.toFixed(2)} nm
            </span>
          )}
        </div>
      </div>

      {/* Physical Answer: Does oxide form instantaneously or with thermal incubation lag? */}
      <div
        data-testid="oxidation-delay-panel"
        className="border-t border-slate-200 pt-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch"
      >
        <div className="lg:col-span-7 bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <Clock className="w-3.5 h-3.5 text-violet-700 shrink-0" />
            <span>آیا اکسید بلافاصله در لحظه تابش تولید می‌شود یا با گذشت زمان؟</span>
          </div>
          <p className="text-[11px] text-slate-700 leading-relaxed">
            <strong>خیر — با یک دوره تأخیر و کمون گرمایی (Thermal Incubation Lag) شکل می‌گیرد.</strong>{' '}
            در لحظه <span dir="ltr" className="font-mono">t = 0</span> جذب فوتون‌ها و تولید حامل‌های داغ فوری است، اما تا زمانی که دمای سطح از آستانه سینتیکی آرنیوس (حدود <span dir="ltr" className="font-mono">950–1050 K</span>) عبور نکند، نرخ شکست پیوند <span dir="ltr" className="font-mono">Si–Si</span> ناچیز است و تنها اکسید بومی اولیه (<span dir="ltr" className="font-mono">{config.xNativeNm.toFixed(1)} nm</span>) وجود دارد. پس از گذشت <span dir="ltr" className="font-mono font-semibold text-violet-800">t_onset = {formatTimeUnit(delayAnalysis.tOnsetS, tMaxS)}</span> رشد جهشی لایه نازک (Massoud + فوتونیکی) آغاز و سپس وارد رژیم نفوذمحدود سهموی می‌شود.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono tabular-nums text-[11px]" dir="ltr">
            <div className="bg-white border border-slate-200 rounded px-2 py-1">
              <div className="text-[10px] text-slate-500">t_onset (Lag)</div>
              <div className="font-semibold text-violet-800">
                {formatTimeUnit(delayAnalysis.tOnsetS, tMaxS)} ({delayAnalysis.incubationFractionPct.toFixed(1)}%)
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-2 py-1">
              <div className="text-[10px] text-slate-500">T @ t_onset</div>
              <div className="font-semibold text-amber-700">
                {delayAnalysis.tOnsetTempK.toFixed(0)} K
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-2 py-1">
              <div className="text-[10px] text-slate-500">Peak dx/dt</div>
              <div className="font-semibold text-slate-900">
                {delayAnalysis.peakRateNmPerS.toFixed(2)} nm/s
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded px-2 py-1">
              <div className="text-[10px] text-slate-500">Photonic Share</div>
              <div className="font-semibold text-cyan-800">
                {delayAnalysis.photonicContributionPct.toFixed(1)}% ({delayAnalysis.photonEnergyEv.toFixed(2)} eV)
              </div>
            </div>
          </div>
        </div>

        <div className={`lg:col-span-5 border rounded-md p-3 flex flex-col justify-between ${stageStyle}`}>
          <div>
            <div className="text-[10px] font-mono opacity-75" dir="ltr">
              ACTIVE TRANSIENT STAGE @ t = {formatTimeUnit(currentSnap.tS, tMaxS)}
            </div>
            <div className="text-xs font-semibold mt-1">{currentStage.titleFa}</div>
            <p className="text-[11px] opacity-90 mt-1.5 leading-relaxed">{currentStage.detailFa}</p>
          </div>
          <div className="mt-2 pt-2 border-t border-black/10 flex items-center justify-between text-[11px] font-mono tabular-nums" dir="ltr">
            <span>dx_ox/dt = {currentRateNmPerS.toFixed(2)} nm/s</span>
            <span>x_ox = {currentSnap.xOxCenterNm.toFixed(2)} nm</span>
          </div>
        </div>
      </div>
    </div>
  );
};
