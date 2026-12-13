import React, { useState } from 'react';
import { PdeReferenceSolution } from '../physics/pdeReferenceSolver';
import { PinnMetricsPoint } from '../physics/pinnEngine';

interface OxideProfileChartProps {
  rUm: number[];
  pdeOxideNm: number[];
  pinnOxideNm: number[];
  pdeTempK: number[];
  pinnTempK: number[];
  spotRadiusUm: number;
  paperProfile?: Array<{ rUm: number; oxideNm: number }>;
  paperLabel?: string;
}

export const OxideProfileChart: React.FC<OxideProfileChartProps> = ({
  rUm,
  pdeOxideNm,
  pinnOxideNm,
  pdeTempK,
  pinnTempK,
  spotRadiusUm,
  paperProfile,
  paperLabel,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = 540;
  const H = 235;
  const padL = 52;
  const padR = 52;
  const padT = 26;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const rMax = rUm[rUm.length - 1] || 180;
  const paperYs = paperProfile?.map((p) => p.oxideNm) ?? [];
  const oxMin = Math.min(...pdeOxideNm, ...pinnOxideNm, ...(paperYs.length ? paperYs : [999])) * 0.9;
  const oxMax = Math.max(oxMin + 0.5, ...pdeOxideNm, ...pinnOxideNm, ...paperYs) * 1.08;
  const tMin = Math.min(...pdeTempK, ...pinnTempK) - 20;
  const tMax = Math.max(tMin + 50, ...pdeTempK, ...pinnTempK) + 30;

  const xPx = (r: number) => padL + (r / rMax) * plotW;
  const yOxPx = (x: number) => padT + plotH - ((x - oxMin) / (oxMax - oxMin)) * plotH;
  const yTPx = (t: number) => padT + plotH - ((t - tMin) / (tMax - tMin)) * plotH;

  const toPath = (ys: number[], mapY: (v: number) => number) =>
    rUm.map((r, i) => `${i === 0 ? 'M' : 'L'}${xPx(r).toFixed(1)},${mapY(ys[i]).toFixed(1)}`).join(' ');

  const interpPaperAtR = (targetR: number): number | null => {
    if (!paperProfile || paperProfile.length === 0) return null;
    if (targetR <= paperProfile[0].rUm) return paperProfile[0].oxideNm;
    for (let i = 0; i < paperProfile.length - 1; i++) {
      const a = paperProfile[i];
      const b = paperProfile[i + 1];
      if (targetR >= a.rUm && targetR <= b.rUm) {
        const f = (targetR - a.rUm) / Math.max(1e-9, b.rUm - a.rUm);
        return a.oxideNm + f * (b.oxideNm - a.oxideNm);
      }
    }
    return paperProfile[paperProfile.length - 1].oxideNm;
  };

  const paperPath =
    paperProfile && paperProfile.length > 1
      ? paperProfile
          .filter((p) => p.rUm <= rMax * 1.02)
          .map((p, i) => `${i === 0 ? 'M' : 'L'}${xPx(Math.min(rMax, p.rUm)).toFixed(1)},${yOxPx(p.oxideNm).toFixed(1)}`)
          .join(' ')
      : '';

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const xSvg = ((e.clientX - rect.left) / rect.width) * W;
    const rTarget = ((xSvg - padL) / plotW) * rMax;
    if (rTarget < 0 || rTarget > rMax) {
      setHoverIdx(null);
      return;
    }
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < rUm.length; i++) {
      const d = Math.abs(rUm[i] - rTarget);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHoverIdx(best);
  };

  const hoverPaperOx = hoverIdx !== null ? interpPaperAtR(rUm[hoverIdx]) : null;

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            مقایسه هم‌زمان پروفیل ضخامت اکسید SiO₂ (مدل PDE/PINN در برابر مقاله مرجع)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            نشانگر ماوس را روی نمودار حرکت دهید تا اختلاف عددی هر نقطه نسبت به مقاله نمایش داده شود
          </p>
        </div>
      </div>

      {/* Explicit Line Legend Strip */}
      <div
        data-testid="oxide-chart-legend"
        className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-2.5 py-1.5 mb-2 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-700"
      >
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" className="shrink-0" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#0e7490" strokeWidth="2.4" />
          </svg>
          <span>ضخامت PDE دقیق</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" className="shrink-0" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#06b6d4" strokeWidth="2.1" strokeDasharray="5 3" />
          </svg>
          <span>ضخامت PINN</span>
        </span>
        {paperProfile && paperProfile.length > 0 && (
          <span className="inline-flex items-center gap-1.5 text-emerald-800 font-medium">
            <svg width="22" height="10" className="shrink-0" aria-hidden="true">
              <line x1="0" y1="5" x2="22" y2="5" stroke="#059669" strokeWidth="2.1" strokeDasharray="5 2" />
              <circle cx="11" cy="5" r="2.7" fill="#10b981" stroke="#fff" strokeWidth="0.7" />
            </svg>
            <span>مقاله ({paperLabel || 'مرجع'})</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" className="shrink-0" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#d97706" strokeWidth="1.8" />
          </svg>
          <span>دمای سطح PDE</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="22" height="10" className="shrink-0" aria-hidden="true">
            <line x1="0" y1="5" x2="22" y2="5" stroke="#f59e0b" strokeWidth="1.8" strokeDasharray="4 3" />
          </svg>
          <span>دمای سطح PINN</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-2.5 rounded-xs bg-cyan-500/15 border border-cyan-500/40 inline-block shrink-0" />
          <span>شعاع پرتو (<span dir="ltr" className="font-mono">w₀</span>)</span>
        </span>
      </div>

      <div className="relative" dir="ltr">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[235px] select-none cursor-crosshair"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Spot radius zone */}
          <rect
            x={padL}
            y={padT}
            width={Math.min(plotW, (spotRadiusUm / rMax) * plotW)}
            height={plotH}
            fill="rgba(6, 182, 212, 0.06)"
          />

          {/* Axis headers cleanly inside SVG bounds */}
          <text x={4} y={13} textAnchor="start" className="fill-cyan-800 text-[9px] font-mono font-semibold">
            x_ox (nm)
          </text>
          <text x={W - 4} y={13} textAnchor="end" className="fill-amber-700 text-[9px] font-mono font-semibold">
            T_surf (K)
          </text>

          {/* Grid */}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = padT + f * plotH;
            const oxVal = oxMax - f * (oxMax - oxMin);
            const tVal = tMax - f * (tMax - tMin);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-cyan-800 text-[9px] font-mono tabular-nums">
                  {oxVal.toFixed(1)}
                </text>
                <text x={W - padR + 6} y={y + 3} textAnchor="start" className="fill-amber-700 text-[9px] font-mono tabular-nums">
                  {tVal.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* X-axis ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const x = padL + f * plotW;
            return (
              <text key={f} x={x} y={H - 8} textAnchor="middle" className="fill-slate-500 text-[9px] font-mono tabular-nums">
                {(f * rMax).toFixed(0)} µm
              </text>
            );
          })}

          {/* Temperature curves */}
          <path d={toPath(pdeTempK, yTPx)} fill="none" stroke="#d97706" strokeWidth="1.65" opacity="0.8" />
          <path d={toPath(pinnTempK, yTPx)} fill="none" stroke="#f59e0b" strokeWidth="1.65" strokeDasharray="4 3" />

          {/* Paper Reference Curve + Empirical Markers */}
          {paperPath && (
            <>
              <path d={paperPath} fill="none" stroke="#059669" strokeWidth="2.1" strokeDasharray="6 3" />
              {paperProfile
                ?.filter((p) => p.rUm <= rMax * 1.01)
                .map((p, idx) => (
                  <circle
                    key={idx}
                    cx={xPx(Math.min(rMax, p.rUm))}
                    cy={yOxPx(p.oxideNm)}
                    r="2.8"
                    fill="#10b981"
                    stroke="#fff"
                    strokeWidth="0.9"
                  />
                ))}
            </>
          )}

          {/* Oxide thickness curves */}
          <path d={toPath(pdeOxideNm, yOxPx)} fill="none" stroke="#0e7490" strokeWidth="2.3" />
          <path d={toPath(pinnOxideNm, yOxPx)} fill="none" stroke="#06b6d4" strokeWidth="2.0" strokeDasharray="5 3" />

          {/* Crosshair */}
          {hoverIdx !== null && (
            <g>
              <line
                x1={xPx(rUm[hoverIdx])}
                y1={padT}
                x2={xPx(rUm[hoverIdx])}
                y2={padT + plotH}
                stroke="#475569"
                strokeWidth="1"
                strokeDasharray="2 2"
              />
              <circle cx={xPx(rUm[hoverIdx])} cy={yOxPx(pdeOxideNm[hoverIdx])} r="3.5" fill="#0e7490" />
              <circle cx={xPx(rUm[hoverIdx])} cy={yOxPx(pinnOxideNm[hoverIdx])} r="3.5" fill="#06b6d4" />
              {hoverPaperOx !== null && (
                <circle cx={xPx(rUm[hoverIdx])} cy={yOxPx(hoverPaperOx)} r="3.8" fill="#059669" stroke="#fff" strokeWidth="1" />
              )}
            </g>
          )}
        </svg>

        {hoverIdx !== null && (
          <div className="mt-1 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono tabular-nums text-slate-700 flex flex-wrap gap-3">
            <span>r = {rUm[hoverIdx].toFixed(1)} µm</span>
            <span className="text-cyan-800">
              PDE: {pdeOxideNm[hoverIdx].toFixed(2)} nm · PINN: {pinnOxideNm[hoverIdx].toFixed(2)} nm
            </span>
            {hoverPaperOx !== null && (
              <span className="text-emerald-700 font-semibold">
                Paper: {hoverPaperOx.toFixed(2)} nm (Δ {Math.abs(pdeOxideNm[hoverIdx] - hoverPaperOx).toFixed(2)} nm)
              </span>
            )}
            <span className="text-amber-800">
              T_s: {pdeTempK[hoverIdx].toFixed(0)} K
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

interface LossConvergenceChartProps {
  history: PinnMetricsPoint[];
}

export const LossConvergenceChart: React.FC<LossConvergenceChartProps> = ({ history }) => {
  const W = 540;
  const H = 165;
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  if (history.length < 2) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-4 h-full flex flex-col justify-center">
        <div className="text-sm font-semibold text-slate-900">روند همگرایی تابع هزینه و وزن‌های تطبیقی PINN</div>
        <p className="text-xs text-slate-500 mt-1">
          برای مشاهده نمودار واقعی همگرایی لگاریتمی و تغییرات وزن‌های علّی / LRA، دکمه «شروع آموزش PINN» را بزنید.
        </p>
      </div>
    );
  }

  const maxEpoch = history[history.length - 1].epoch;
  const minEpoch = history[0].epoch;
  const allLogs = history.flatMap((h) => [
    Math.log10(Math.max(1e-8, h.pdeLoss)),
    Math.log10(Math.max(1e-8, h.bcTopLoss)),
    Math.log10(Math.max(1e-8, h.totalLoss)),
  ]);
  const minLog = Math.floor(Math.min(...allLogs));
  const maxLog = Math.ceil(Math.max(...allLogs));

  const xPx = (ep: number) =>
    padL + ((ep - minEpoch) / Math.max(1, maxEpoch - minEpoch)) * plotW;
  const yPx = (val: number) => {
    const lv = Math.log10(Math.max(1e-8, val));
    return padT + plotH - ((lv - minLog) / Math.max(1, maxLog - minLog)) * plotH;
  };

  const makePath = (sel: (p: PinnMetricsPoint) => number) =>
    history.map((h, i) => `${i === 0 ? 'M' : 'L'}${xPx(h.epoch).toFixed(1)},${yPx(sel(h)).toFixed(1)}`).join(' ');

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h3 className="text-sm font-semibold text-slate-900">
          همگرایی لگاریتمی خطای فیزیکی (Loss Convergence)
        </h3>
        <div
          data-testid="loss-chart-legend"
          className="flex flex-wrap items-center gap-3 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-700"
        >
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="20" y2="4" stroke="#0f172a" strokeWidth="2.0" />
            </svg>
            <span>خطای کل (Total)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="20" y2="4" stroke="#0891b2" strokeWidth="1.8" />
            </svg>
            <span>مانده گرما (PDE)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="20" y2="4" stroke="#d97706" strokeWidth="1.6" strokeDasharray="3 2" />
            </svg>
            <span>شرط مرزی سطح (BC Top)</span>
          </span>
        </div>
      </div>

      <div dir="ltr">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[165px]">
          {[0, 0.5, 1].map((f) => {
            const y = padT + f * plotH;
            const expVal = maxLog - f * (maxLog - minLog);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-500 text-[9px] font-mono tabular-nums">
                  1e{expVal.toFixed(0)}
                </text>
              </g>
            );
          })}
          <path d={makePath((h) => h.totalLoss)} fill="none" stroke="#0f172a" strokeWidth="1.8" />
          <path d={makePath((h) => h.pdeLoss)} fill="none" stroke="#0891b2" strokeWidth="1.6" />
          <path d={makePath((h) => h.bcTopLoss)} fill="none" stroke="#d97706" strokeWidth="1.4" strokeDasharray="3 2" />
          <text x={padL} y={H - 6} className="fill-slate-500 text-[9px] font-mono tabular-nums">
            Epoch {minEpoch}
          </text>
          <text x={W - padR} y={H - 6} textAnchor="end" className="fill-slate-500 text-[9px] font-mono tabular-nums">
            Epoch {maxEpoch}
          </text>
        </svg>
      </div>
    </div>
  );
};
