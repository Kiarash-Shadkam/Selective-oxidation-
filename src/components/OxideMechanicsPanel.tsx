import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity } from 'lucide-react';
import { OxideMechanicsGridResult } from '../physics/oxideMechanics';
import { SimulationConfig } from '../physics/siliconPhysics';

interface OxideMechanicsPanelProps {
  simCfg: SimulationConfig;
  mechanics: OxideMechanicsGridResult;
}

type MechanicsMapLayer = 'von_mises' | 'grad_t' | 'plastic_strain' | 'deflection';

function mechanicsColorRGB(norm: number, layer: MechanicsMapLayer): [number, number, number] {
  const t = Math.min(1, Math.max(0, norm));
  if (layer === 'grad_t') {
    const stops: Array<[number, number, number, number]> = [
      [0.0, 15, 23, 42],
      [0.3, 14, 116, 144],
      [0.65, 245, 158, 11],
      [1.0, 254, 240, 138],
    ];
    return interpStops(t, stops);
  }
  if (layer === 'plastic_strain') {
    const stops: Array<[number, number, number, number]> = [
      [0.0, 15, 23, 42],
      [0.25, 30, 58, 138],
      [0.6, 190, 24, 93],
      [1.0, 253, 164, 175],
    ];
    return interpStops(t, stops);
  }
  if (layer === 'deflection') {
    const stops: Array<[number, number, number, number]> = [
      [0.0, 15, 23, 42],
      [0.4, 20, 83, 45],
      [0.75, 16, 185, 129],
      [1.0, 209, 250, 229],
    ];
    return interpStops(t, stops);
  }
  // Von Mises stress
  const stops: Array<[number, number, number, number]> = [
    [0.0, 15, 23, 42],
    [0.3, 37, 99, 235],
    [0.65, 124, 58, 237],
    [1.0, 244, 63, 94],
  ];
  return interpStops(t, stops);
}

function interpStops(
  t: number,
  stops: Array<[number, number, number, number]>
): [number, number, number] {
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
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

export const OxideMechanicsPanel: React.FC<OxideMechanicsPanelProps> = ({
  simCfg,
  mechanics,
}) => {
  const [mapLayer, setMapLayer] = useState<MechanicsMapLayer>('von_mises');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const layerRange = useMemo(() => {
    if (mapLayer === 'grad_t') {
      return { min: 0, max: Math.max(0.5, mechanics.maxGradKPerUm), unit: 'K/µm' };
    }
    if (mapLayer === 'plastic_strain') {
      return { min: 0, max: Math.max(0.05, mechanics.maxPlasticStrainPct), unit: '%' };
    }
    if (mapLayer === 'deflection') {
      return { min: 0, max: Math.max(0.5, mechanics.maxDeflectionNm), unit: 'nm' };
    }
    return { min: 0, max: Math.max(0.25, mechanics.maxVonMisesGpa), unit: 'GPa' };
  }, [mapLayer, mechanics]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const { nx, ny } = mechanics;
    const img = ctx.createImageData(W, H);
    const data = img.data;
    const span = Math.max(1e-6, layerRange.max - layerRange.min);

    for (let py = 0; py < H; py++) {
      const fy = (1.0 - py / Math.max(1, H - 1)) * (ny - 1);
      const iy0 = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
      const ty = fy - iy0;
      for (let px = 0; px < W; px++) {
        const fx = (px / Math.max(1, W - 1)) * (nx - 1);
        const ix0 = Math.min(nx - 2, Math.max(0, Math.floor(fx)));
        const tx = fx - ix0;

        const pick = (i: number) => {
          if (mapLayer === 'grad_t') return mechanics.gradMagKPerUm[i];
          if (mapLayer === 'plastic_strain') return mechanics.plasticStrain[i] * 100.0;
          if (mapLayer === 'deflection') return mechanics.deflectionNm[i];
          return mechanics.vonMisesGpa[i];
        };

        const v00 = pick(iy0 * nx + ix0);
        const v10 = pick(iy0 * nx + ix0 + 1);
        const v01 = pick((iy0 + 1) * nx + ix0);
        const v11 = pick((iy0 + 1) * nx + ix0 + 1);
        const val =
          (1 - ty) * ((1 - tx) * v00 + tx * v10) + ty * ((1 - tx) * v01 + tx * v11);

        const norm = (val - layerRange.min) / span;
        const [r, g, b] = mechanicsColorRGB(norm, mapLayer);
        const off = (py * W + px) * 4;
        data[off] = r;
        data[off + 1] = g;
        data[off + 2] = b;
        data[off + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [layerRange, mapLayer, mechanics]);

  // SVG 1: Constitutive Elastic-Plastic Curve
  const curveSvg = useMemo(() => {
    const W = 460;
    const H = 225;
    const pL = 48;
    const pR = 20;
    const pT = 22;
    const pB = 34;
    const pW = W - pL - pR;
    const pH = H - pT - pB;

    const pts = mechanics.constitutiveCurve;
    const xMax = Math.max(0.5, pts[pts.length - 1]?.strainPct ?? 1.2);
    const yMax = Math.max(
      1.2,
      ...pts.map((p) => p.stressGpa),
      mechanics.representativeYieldGpa * 1.4
    );

    const mx = (eps: number) => pL + (eps / xMax) * pW;
    const my = (sig: number) => pT + pH - (sig / yMax) * pH;

    const epPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${mx(p.strainPct).toFixed(1)},${my(p.stressGpa).toFixed(1)}`)
      .join(' ');
    const elPts = pts.filter((p) => p.elasticRefGpa <= yMax * 1.15);
    const elPath = elPts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${mx(p.strainPct).toFixed(1)},${my(Math.min(yMax, p.elasticRefGpa)).toFixed(1)}`)
      .join(' ');

    const peakX = mx(Math.min(xMax, mechanics.peakNodeState.strainPct));
    const peakY = my(Math.min(yMax, mechanics.peakNodeState.stressGpa));
    const yieldY = my(mechanics.representativeYieldGpa);

    return { W, H, pL, pR, pT, pB, pW, pH, xMax, yMax, epPath, elPath, peakX, peakY, yieldY };
  }, [mechanics]);

  // SVG 2: Spatial Gradient & Stress Slice along y ≈ 0
  const sliceSvg = useMemo(() => {
    const W = 500;
    const H = 225;
    const pL = 46;
    const pR = 46;
    const pT = 22;
    const pB = 34;
    const pW = W - pL - pR;
    const pH = H - pT - pB;

    const sl = mechanics.centerSlice;
    const xMin = sl.xUm[0] ?? -220;
    const xMax = Math.max(xMin + 1, sl.xUm[sl.xUm.length - 1] ?? 220);
    const sMax = Math.max(0.4, ...sl.trialStressGpa, ...sl.yieldStrengthGpa) * 1.12;
    const gMax = Math.max(1.0, ...sl.gradKPerUm) * 1.12;

    const mx = (x: number) => pL + ((x - xMin) / (xMax - xMin)) * pW;
    const ms = (s: number) => pT + pH - (s / sMax) * pH;
    const mg = (g: number) => pT + pH - (g / gMax) * pH;

    const mk = (vals: number[], mapY: (v: number) => number) =>
      sl.xUm.map((x, i) => `${i === 0 ? 'M' : 'L'}${mx(x).toFixed(1)},${mapY(vals[i]).toFixed(1)}`).join(' ');

    return {
      W,
      H,
      pL,
      pR,
      pT,
      pB,
      pW,
      pH,
      xMin,
      xMax,
      sMax,
      gMax,
      trialPath: mk(sl.trialStressGpa, ms),
      vmPath: mk(sl.vonMisesGpa, ms),
      yieldPath: mk(sl.yieldStrengthGpa, ms),
      gradPath: mk(sl.gradKPerUm, mg),
      mx,
    };
  }, [mechanics]);

  const regimeBadge =
    mechanics.regimeClassification === 'extensive_plastic_flow'
      ? {
          text: 'جریان ویسکوپلاستیک موضعی (Plastic Yielding)',
          cls: 'bg-rose-50 border-rose-200 text-rose-900',
        }
      : mechanics.regimeClassification === 'localized_micro_yield'
      ? {
          text: 'تسلیم موضعی محدود در لبه گرادیان حرارتی',
          cls: 'bg-amber-50 border-amber-200 text-amber-900',
        }
      : {
          text: 'ناحیه تماماً کشسان خطی (Pure Elastic)',
          cls: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        };

  return (
    <div
      data-testid="oxide-mechanics-panel"
      className="bg-white border border-slate-200 rounded-lg p-4 space-y-4"
    >
      {/* Header + Regime Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Activity className="w-4 h-4 text-violet-700 shrink-0" />
            <span>تحلیل تنش مکانیکی و تغییر شکل الاستیک-پلاستیک لایه اکسید (J₂ Plasticity)</span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            محاسبه مستقیم از گرادیان دمایی سطحی ∇T(x,y)، ناهمخوانی انبساط حرارتی Si/SiO₂، برش فصل‌مشترک Suhir و نرم‌شدگی ویسکوپلاستیک بالای ۱۲۳۰ K
          </p>
        </div>

        <span className={`px-3 py-1 rounded border text-xs font-medium whitespace-nowrap ${regimeBadge.cls}`}>
          {regimeBadge.text}
        </span>
      </div>

      {/* 5-KPI Quantitative Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" dir="ltr">
        <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
          <div className="text-[11px] text-slate-500">Max Surface |∇T|</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-amber-700 mt-0.5">
            {mechanics.maxGradKPerUm.toFixed(2)} <span className="text-xs font-normal text-slate-500">K/µm</span>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
          <div className="text-[11px] text-slate-500">Von Mises σ_vM (Trial)</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-violet-700 mt-0.5">
            {mechanics.maxVonMisesGpa.toFixed(2)}{' '}
            <span className="text-xs font-normal text-slate-500">
              ({mechanics.maxTrialStressGpa.toFixed(2)}) GPa
            </span>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
          <div className="text-[11px] text-slate-500">Plastic Strain ε_p / Area</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-rose-700 mt-0.5">
            {mechanics.maxPlasticStrainPct.toFixed(3)}%{' '}
            <span className="text-xs font-normal text-slate-500">
              ({mechanics.plasticYieldAreaPct.toFixed(1)}%)
            </span>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
          <div className="text-[11px] text-slate-500">Out-of-Plane Warpage u_z</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-emerald-700 mt-0.5">
            {mechanics.maxDeflectionNm.toFixed(2)} <span className="text-xs font-normal text-slate-500">nm</span>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-3 col-span-2 lg:col-span-1">
          <div className="text-[11px] text-slate-500">Fracture Safety (σ_f/σ_vM)</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5 whitespace-nowrap">
            {mechanics.fractureSafetyFactor.toFixed(2)}×{' '}
            <span className="text-[11px] font-normal text-slate-500">
              (σ_y {mechanics.minYieldStrengthGpa.toFixed(2)})
            </span>
          </div>
        </div>
      </div>

      {/* Charts & Spatial Stress Map */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
        {/* 1. Elastic-Plastic Constitutive Stress-Strain Curve */}
        <div className="border border-slate-200 rounded-md p-3 space-y-2 flex flex-col justify-between">
          <div>
            <h4 className="text-xs font-semibold text-slate-900">
              منحنی رفتار الاستیک-پلاستیک (σ–ε در دمای قله {mechanics.representativePeakTempK.toFixed(0)} K)
            </h4>
            <p className="text-[11px] text-slate-500">
              E_ox = {mechanics.representativeModulusGpa.toFixed(1)} GPa · σ_y(T) = {mechanics.representativeYieldGpa.toFixed(2)} GPa
            </p>
          </div>
          <div dir="ltr">
            <svg viewBox={`0 0 ${curveSvg.W} ${curveSvg.H}`} className="w-full h-auto select-none">
              <text x={4} y={13} className="fill-violet-800 text-[9px] font-mono font-semibold">
                σ_vM (GPa)
              </text>
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const py = curveSvg.pT + f * curveSvg.pH;
                const val = curveSvg.yMax * (1 - f);
                return (
                  <g key={f}>
                    <line x1={curveSvg.pL} y1={py} x2={curveSvg.W - curveSvg.pR} y2={py} stroke="#e2e8f0" strokeWidth="1" />
                    <text x={curveSvg.pL - 5} y={py + 3} textAnchor="end" className="fill-slate-500 text-[9px] font-mono">
                      {val.toFixed(2)}
                    </text>
                  </g>
                );
              })}
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const px = curveSvg.pL + f * curveSvg.pW;
                const val = f * curveSvg.xMax;
                return (
                  <text key={f} x={px} y={curveSvg.H - 10} textAnchor="middle" className="fill-slate-500 text-[9px] font-mono">
                    {val.toFixed(2)}%
                  </text>
                );
              })}
              <line
                x1={curveSvg.pL}
                y1={curveSvg.yieldY}
                x2={curveSvg.W - curveSvg.pR}
                y2={curveSvg.yieldY}
                stroke="#e11d48"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <path d={curveSvg.elPath} fill="none" stroke="#94a3b8" strokeWidth="1.4" strokeDasharray="3 3" />
              <path d={curveSvg.epPath} fill="none" stroke="#6d28d9" strokeWidth="2.4" />
              <circle
                cx={curveSvg.peakX}
                cy={curveSvg.peakY}
                r="4.5"
                fill={mechanics.peakNodeState.isYielded ? '#e11d48' : '#10b981'}
                stroke="#ffffff"
                strokeWidth="1.3"
              />
            </svg>
          </div>
          <div className="flex flex-wrap gap-3 text-[10.5px] text-slate-600 border-t border-slate-100 pt-1.5" dir="ltr">
            <span className="text-violet-800 font-semibold">— J₂ Elastic-Plastic</span>
            <span className="text-slate-500">--- Pure Elastic</span>
            <span className="text-rose-700">-- σ_y(T) Yield</span>
          </div>
        </div>

        {/* 2. Spatial Gradient & Stress Slice */}
        <div className="border border-slate-200 rounded-md p-3 space-y-2 flex flex-col justify-between">
          <div>
            <h4 className="text-xs font-semibold text-slate-900">
              پروفیل مکانی گرادیان دمایی |∇T| و تنش الاستیک-پلاستیک (برش y = 0)
            </h4>
            <p className="text-[11px] text-slate-500">
              مقایسه تنش آزمون کشسان با تنش واقعی پس از تسلیم و حد تسلیم دمایی
            </p>
          </div>
          <div dir="ltr">
            <svg viewBox={`0 0 ${sliceSvg.W} ${sliceSvg.H}`} className="w-full h-auto select-none">
              <text x={4} y={13} className="fill-violet-800 text-[9px] font-mono font-semibold">
                σ (GPa)
              </text>
              <text x={sliceSvg.W - 4} y={13} textAnchor="end" className="fill-amber-700 text-[9px] font-mono font-semibold">
                |∇T| (K/µm)
              </text>
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const py = sliceSvg.pT + f * sliceSvg.pH;
                const sVal = sliceSvg.sMax * (1 - f);
                const gVal = sliceSvg.gMax * (1 - f);
                return (
                  <g key={f}>
                    <line x1={sliceSvg.pL} y1={py} x2={sliceSvg.W - sliceSvg.pR} y2={py} stroke="#e2e8f0" strokeWidth="1" />
                    <text x={sliceSvg.pL - 4} y={py + 3} textAnchor="end" className="fill-violet-800 text-[9px] font-mono">
                      {sVal.toFixed(2)}
                    </text>
                    <text x={sliceSvg.W - sliceSvg.pR + 4} y={py + 3} textAnchor="start" className="fill-amber-700 text-[9px] font-mono">
                      {gVal.toFixed(1)}
                    </text>
                  </g>
                );
              })}
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const xVal = sliceSvg.xMin + f * (sliceSvg.xMax - sliceSvg.xMin);
                return (
                  <text key={f} x={sliceSvg.mx(xVal)} y={sliceSvg.H - 10} textAnchor="middle" className="fill-slate-500 text-[9px] font-mono">
                    {xVal.toFixed(0)}µm
                  </text>
                );
              })}
              <path d={sliceSvg.gradPath} fill="none" stroke="#d97706" strokeWidth="1.7" />
              <path d={sliceSvg.trialPath} fill="none" stroke="#94a3b8" strokeWidth="1.4" strokeDasharray="3 3" />
              <path d={sliceSvg.yieldPath} fill="none" stroke="#e11d48" strokeWidth="1.3" strokeDasharray="5 3" />
              <path d={sliceSvg.vmPath} fill="none" stroke="#6d28d9" strokeWidth="2.3" />
            </svg>
          </div>
          <div className="flex flex-wrap gap-3 text-[10.5px] text-slate-600 border-t border-slate-100 pt-1.5" dir="ltr">
            <span className="text-violet-800 font-semibold">— σ_vM (EP)</span>
            <span className="text-amber-700 font-semibold">— |∇T|</span>
            <span className="text-rose-700">-- σ_y(T)</span>
            <span className="text-slate-500">.. σ_trial</span>
          </div>
        </div>

        {/* 3. Interactive 2D Spatial Mechanics Map */}
        <div className="border border-slate-200 rounded-md p-3 space-y-2 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <h4 className="text-xs font-semibold text-slate-900">نقشه دوبعدی تنش و تغییر شکل</h4>
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-0.5 rounded">
              {(
                [
                  { id: 'von_mises', label: 'σ_vM' },
                  { id: 'grad_t', label: '|∇T|' },
                  { id: 'plastic_strain', label: 'ε_p' },
                  { id: 'deflection', label: 'u_z' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`mech-layer-${item.id}`}
                  onClick={() => setMapLayer(item.id)}
                  className={`px-2 py-0.5 text-[10.5px] font-mono rounded ${
                    mapLayer === item.id ? 'bg-white text-slate-900 shadow-xs font-semibold' : 'text-slate-600'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="border border-slate-200 rounded overflow-hidden bg-slate-950">
            <canvas
              ref={canvasRef}
              width={280}
              height={190}
              data-testid="oxide-mechanics-map-canvas"
              className="w-full h-[175px] block"
            />
          </div>

          <div className="flex items-center gap-2 text-[10.5px] font-mono tabular-nums text-slate-600" dir="ltr">
            <span>{layerRange.min.toFixed(1)} {layerRange.unit}</span>
            <div
              className="flex-1 h-2 rounded-sm border border-slate-200"
              style={{
                background:
                  mapLayer === 'grad_t'
                    ? 'linear-gradient(to right, #0f172a, #0e7490, #f59e0b, #fef08a)'
                    : mapLayer === 'plastic_strain'
                    ? 'linear-gradient(to right, #0f172a, #1e3a8a, #be185d, #fda4af)'
                    : mapLayer === 'deflection'
                    ? 'linear-gradient(to right, #0f172a, #14532d, #10b981, #d1fae5)'
                    : 'linear-gradient(to right, #0f172a, #2563eb, #7c3aed, #f43f5e)',
              }}
            />
            <span>{layerRange.max.toFixed(2)} {layerRange.unit}</span>
          </div>
        </div>
      </div>

      {/* Physical interpretation note */}
      <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2 leading-relaxed">
        پیکره ویفر با زیرلایه {simCfg.orientation} در دمای پایه {simCfg.tSubK.toFixed(0)} K دارای حداکثر گرادیان حرارتی{' '}
        <span className="font-mono font-semibold text-slate-900" dir="ltr">
          {mechanics.maxGradKPerUm.toFixed(2)} K/µm
        </span>{' '}
        است که تنش برشی فصل‌مشترک تا{' '}
        <span className="font-mono font-semibold text-slate-900" dir="ltr">
          {mechanics.maxShearGpa.toFixed(2)} GPa
        </span>{' '}
        ایجاد می‌کند. در نقاطی که تنش آزمون از آستانه تسلیم دمایی{' '}
        <span className="font-mono font-semibold text-slate-900" dir="ltr">
          σ_y(T)
        </span>{' '}
        فراتر می‌رود، نگاشت بازگشتی <span className="font-mono">J₂</span> تنش واقعی را تعدیل کرده و کرنش پلاستیک ماندگار را ثبت می‌کند.
      </div>
    </div>
  );
};
