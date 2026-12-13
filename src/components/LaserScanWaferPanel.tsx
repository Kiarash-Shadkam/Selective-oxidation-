import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Crosshair, Pause, Play, RotateCcw } from 'lucide-react';
import { SimulationConfig } from '../physics/siliconPhysics';
import {
  LaserScanConfig,
  LaserScanSolution,
  ScanPoint2D,
} from '../physics/laserScanSolver';
import { OxideMechanicsGridResult } from '../physics/oxideMechanics';
import { WaferThermalCavity3D } from './WaferThermalCavity3D';

interface LaserScanWaferPanelProps {
  simCfg: SimulationConfig;
  scanCfg: LaserScanConfig;
  scanSolution: LaserScanSolution;
  mechanics: OxideMechanicsGridResult;
  snapIdx: number;
  onSnapIdxChange: (idx: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onAddCustomWaypoint?: (pt: ScanPoint2D) => void;
}

type WaferLayerMode = 'oxide' | 'temp';
type ProfileAxisMode = 'along' | 'cross';
type SurfaceViewDim = '3d' | '2d';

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

/** Streamlined Top-Down Wafer Surface (x, y) Canvas synchronized with the 2D cross-section */
export const LaserScanWaferPanel: React.FC<LaserScanWaferPanelProps> = ({
  simCfg,
  scanCfg,
  scanSolution,
  mechanics,
  snapIdx,
  onSnapIdxChange,
  isPlaying,
  onTogglePlay,
  onAddCustomWaypoint,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [layerMode, setLayerMode] = useState<WaferLayerMode>('oxide');
  const [viewDim, setViewDim] = useState<SurfaceViewDim>('3d');
  const effectiveViewDim: SurfaceViewDim = scanCfg.pathType === 'custom' ? '2d' : viewDim;
  const [hoverProbe, setHoverProbe] = useState<{
    xUm: number;
    yUm: number;
    oxideNm: number;
    tempK: number;
  } | null>(null);

  const clampedIdx = Math.min(
    Math.max(0, snapIdx),
    Math.max(0, scanSolution.snapshots.length - 1)
  );
  const activeSnap = scanSolution.snapshots[clampedIdx];

  const rangeMinMax = useMemo(() => {
    if (layerMode === 'oxide') {
      const minV = simCfg.xNativeNm;
      const maxV = Math.max(minV + 0.15, scanSolution.peakOxideNm);
      return { minV, maxV };
    }
    const minV = simCfg.tSubK;
    const maxV = Math.max(minV + 20, scanSolution.peakTempK);
    return { minV, maxV };
  }, [layerMode, simCfg.xNativeNm, simCfg.tSubK, scanSolution.peakOxideNm, scanSolution.peakTempK]);

  useEffect(() => {
    if (effectiveViewDim !== '2d') return;
    const canvas = canvasRef.current;
    if (!canvas || !activeSnap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const { nx, ny, domainHalfUm, kinematics } = scanSolution;
    const field = layerMode === 'oxide' ? activeSnap.oxideNm : activeSnap.surfaceTempK;
    const { minV, maxV } = rangeMinMax;
    const invSpan = 1.0 / Math.max(1e-6, maxV - minV);

    const img = ctx.createImageData(W, H);
    const data = img.data;

    for (let py = 0; py < H; py++) {
      const fy = (1.0 - py / Math.max(1, H - 1)) * (ny - 1);
      const iy0 = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
      const ty = fy - iy0;
      for (let px = 0; px < W; px++) {
        const fx = (px / Math.max(1, W - 1)) * (nx - 1);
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
        const off = (py * W + px) * 4;
        data[off] = rgb[0];
        data[off + 1] = rgb[1];
        data[off + 2] = rgb[2];
        data[off + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    const toPxX = (xUm: number) => ((xUm + domainHalfUm) / (2 * domainHalfUm)) * W;
    const toPxY = (yUm: number) => (1 - (yUm + domainHalfUm) / (2 * domainHalfUm)) * H;

    // Slice indicator line matching the 2D (x, z) cross-section plane
    const sliceY = toPxY(activeSnap.sliceYUm);
    ctx.strokeStyle = 'rgba(103, 232, 249, 0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, sliceY);
    ctx.lineTo(W, sliceY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Planned trajectory polyline + directional arrows
    const wps = kinematics.waypointsUm;
    if (wps.length >= 2 && scanCfg.pathType !== 'spot') {
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
      ctx.lineWidth = 1.5;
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

      for (let i = 1; i < wps.length; i++) {
        const x0 = toPxX(wps[i - 1].xUm);
        const y0 = toPxY(wps[i - 1].yUm);
        const x1 = toPxX(wps[i].xUm);
        const y1 = toPxY(wps[i].yUm);
        if (Math.hypot(x1 - x0, y1 - y0) > 26 && (wps.length <= 10 || i % 4 === 1)) {
          const mx = 0.5 * (x0 + x1);
          const my = 0.5 * (y0 + y1);
          const ang = Math.atan2(y1 - y0, x1 - x0);
          ctx.fillStyle = 'rgba(253, 224, 71, 0.9)';
          ctx.beginPath();
          ctx.moveTo(mx + 6 * Math.cos(ang), my + 6 * Math.sin(ang));
          ctx.lineTo(mx - 5 * Math.cos(ang - 0.55), my - 5 * Math.sin(ang - 0.55));
          ctx.lineTo(mx - 5 * Math.cos(ang + 0.55), my - 5 * Math.sin(ang + 0.55));
          ctx.closePath();
          ctx.fill();
        }
      }

      if (scanCfg.pathType === 'custom' || wps.length <= 16) {
        wps.forEach((pt, idx) => {
          const px = toPxX(pt.xUm);
          const py = toPxY(pt.yUm);
          ctx.fillStyle = idx === 0 ? '#10b981' : idx === wps.length - 1 ? '#f43f5e' : '#facc15';
          ctx.beginPath();
          ctx.arc(px, py, idx === 0 || idx === wps.length - 1 ? 4.2 : 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.stroke();
        });
      }
    }

    // Active Laser Spot Reticle (1/e^2 w0)
    const bx = toPxX(activeSnap.beamXUm);
    const by = toPxY(activeSnap.beamYUm);
    const rPx = Math.max(4, (simCfg.spotRadiusUm / (2 * domainHalfUm)) * W);

    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(bx, by, rPx, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(bx - 8, by);
    ctx.lineTo(bx + 8, by);
    ctx.moveTo(bx, by - 8);
    ctx.lineTo(bx, by + 8);
    ctx.stroke();

    const barPx = (100 / (2 * domainHalfUm)) * W;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(W - barPx - 18, H - 24, barPx + 10, 18);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W - barPx - 13, H - 11);
    ctx.lineTo(W - 13, H - 11);
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('100 µm', W - 13 - barPx / 2, H - 14);
  }, [activeSnap, effectiveViewDim, layerMode, rangeMinMax, scanCfg.pathType, scanSolution, simCfg.spotRadiusUm]);

  const sampleSurfaceAt = (xUm: number, yUm: number) => {
    if (!activeSnap) return { oxideNm: simCfg.xNativeNm, tempK: simCfg.tSubK };
    const { nx, ny, domainHalfUm } = scanSolution;
    const fx = ((xUm + domainHalfUm) / (2 * domainHalfUm)) * (nx - 1);
    const fy = ((yUm + domainHalfUm) / (2 * domainHalfUm)) * (ny - 1);
    const ix0 = Math.min(nx - 2, Math.max(0, Math.floor(fx)));
    const iy0 = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
    const tx = Math.min(1, Math.max(0, fx - ix0));
    const ty = Math.min(1, Math.max(0, fy - iy0));
    const bilin = (arr: Float64Array) =>
      (1 - ty) * ((1 - tx) * arr[iy0 * nx + ix0] + tx * arr[iy0 * nx + ix0 + 1]) +
      ty * ((1 - tx) * arr[(iy0 + 1) * nx + ix0] + tx * arr[(iy0 + 1) * nx + ix0 + 1]);
    return {
      oxideNm: bilin(activeSnap.oxideNm),
      tempK: bilin(activeSnap.surfaceTempK),
    };
  };

  const mapPointerToUm = (e: React.MouseEvent<HTMLCanvasElement>): ScanPoint2D | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const u = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const v = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const { domainHalfUm } = scanSolution;
    return {
      xUm: Number((-domainHalfUm + u * 2 * domainHalfUm).toFixed(1)),
      yUm: Number((domainHalfUm - v * 2 * domainHalfUm).toFixed(1)),
    };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = mapPointerToUm(e);
    if (!pt) return;
    const sampled = sampleSurfaceAt(pt.xUm, pt.yUm);
    setHoverProbe({ xUm: pt.xUm, yUm: pt.yUm, ...sampled });
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (scanCfg.pathType !== 'custom' || !onAddCustomWaypoint) return;
    const pt = mapPointerToUm(e);
    if (pt) onAddCustomWaypoint(pt);
  };

  return (
    <section
      data-testid="laser-scan-wafer-panel"
      className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between"
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              نقشه سطح ویفر (x, y) — مسیر اسکن سه‌بعدی و دنباله گرمایی
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {scanCfg.pathType === 'custom'
                ? 'روی سطح ویفر کلیک کنید تا نقطه جدید به مسیر دلخواه اضافه شود'
                : 'خط‌چین افقی نشان‌دهنده صفحه مقطع دو‌بعدی (x, z) هم‌زمان است'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md" role="group" aria-label="بعد نمایش ویفر">
              <button
                type="button"
                data-testid="wafer-view-3d-btn"
                onClick={() => setViewDim('3d')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  effectiveViewDim === '3d' ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Box className="w-3 h-3" />
                حفره حرارتی 3D
              </button>
              <button
                type="button"
                data-testid="wafer-view-2d-btn"
                onClick={() => setViewDim('2d')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  effectiveViewDim === '2d' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                نقشه 2D (x,y)
              </button>
            </div>

            {effectiveViewDim === '2d' && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md" role="group" aria-label="لایه نقشه ویفر">
                <button
                  type="button"
                  onClick={() => setLayerMode('oxide')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    layerMode === 'oxide' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ضخامت اکسید
                </button>
                <button
                  type="button"
                  onClick={() => setLayerMode('temp')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    layerMode === 'temp' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  دمای سطحی
                </button>
              </div>
            )}
          </div>
        </div>

        {effectiveViewDim === '3d' ? (
          <WaferThermalCavity3D
            simCfg={simCfg}
            scanCfg={scanCfg}
            scanSolution={scanSolution}
            mechanics={mechanics}
            snapIdx={clampedIdx}
            onSnapIdxChange={onSnapIdxChange}
            isPlaying={isPlaying}
            onTogglePlay={onTogglePlay}
          />
        ) : (
          <div className="relative border border-slate-200 rounded overflow-hidden bg-slate-950" dir="ltr">
            <canvas
              ref={canvasRef}
              width={420}
              height={290}
              data-testid="laser-scan-wafer-canvas"
              onMouseMove={handleCanvasMouseMove}
              onMouseLeave={() => setHoverProbe(null)}
              onClick={handleCanvasClick}
              className={`w-full h-[275px] block ${
                scanCfg.pathType === 'custom' ? 'cursor-cell' : 'cursor-crosshair'
              }`}
            />

            {activeSnap && (
              <div className="flex items-center justify-between px-2.5 py-1 bg-slate-950/95 text-[10.5px] font-mono tabular-nums text-slate-300 border-t border-slate-800">
                <span>±{scanSolution.domainHalfUm} µm</span>
                <span>
                  Beam: ({activeSnap.beamXUm.toFixed(0)}, {activeSnap.beamYUm.toFixed(0)}) µm · t={(activeSnap.tS * 1e3).toFixed(1)} ms
                </span>
              </div>
            )}

            {hoverProbe && (
              <div className="absolute top-2 left-2 bg-slate-950/90 text-slate-100 border border-slate-700 rounded px-2.5 py-1 text-[10.5px] font-mono tabular-nums pointer-events-none">
                <div>(x, y) = ({hoverProbe.xUm.toFixed(0)}, {hoverProbe.yUm.toFixed(0)}) µm</div>
                <div className="text-cyan-300">
                  x_ox = {hoverProbe.oxideNm.toFixed(2)} nm · T = {hoverProbe.tempK.toFixed(0)} K
                </div>
              </div>
            )}

            {scanCfg.pathType === 'custom' && (
              <div className="absolute top-2 right-2 inline-flex items-center gap-1 bg-cyan-950/90 text-cyan-200 border border-cyan-700/70 rounded px-2 py-0.5 text-[10px]">
                <Crosshair className="w-3 h-3" />
                Click to add waypoint
              </div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2 mt-2.5">
        {effectiveViewDim === '2d' && (
          <>
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5" dir="ltr">
              <button
                type="button"
                data-testid="scan-play-toggle"
                onClick={() => {
                  if (clampedIdx >= scanSolution.snapshots.length - 1) onSnapIdxChange(0);
                  onTogglePlay();
                }}
                className="p-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white shrink-0"
                aria-label={isPlaying ? 'Pause scan' : 'Play scan'}
              >
                {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
              <button
                type="button"
                onClick={() => onSnapIdxChange(scanSolution.snapshots.length - 1)}
                className="p-1.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 shrink-0"
                aria-label="Jump to end of scan"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
              <input
                type="range"
                aria-label="Scan snapshot timeline"
                min={0}
                max={Math.max(0, scanSolution.snapshots.length - 1)}
                value={clampedIdx}
                onChange={(e) => onSnapIdxChange(Number(e.target.value))}
                className="flex-1"
              />
              <span className="text-[10.5px] font-mono tabular-nums text-slate-600 shrink-0">
                {clampedIdx + 1}/{scanSolution.snapshots.length}
              </span>
            </div>

            {/* Color Scale Legend */}
            <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-600" dir="ltr">
              <span>
                {layerMode === 'oxide'
                  ? `${rangeMinMax.minV.toFixed(2)} nm`
                  : `${rangeMinMax.minV.toFixed(0)} K`}
              </span>
              <div
                className="flex-1 h-2 rounded-sm border border-slate-200"
                style={{
                  background:
                    layerMode === 'oxide'
                      ? 'linear-gradient(to right, #0f172a, #134e5e, #0891b2, #34d399, #cffafe)'
                      : 'linear-gradient(to right, #0f172a, #1e40af, #b91c1c, #f59e0b, #fef9c3)',
                }}
              />
              <span>
                {layerMode === 'oxide'
                  ? `${rangeMinMax.maxV.toFixed(2)} nm`
                  : `${rangeMinMax.maxV.toFixed(0)} K`}
              </span>
            </div>
          </>
        )}

        {/* Concise 4-Chip Scan Kinematics Strip */}
        <div
          data-testid="scan-kinematics-strip"
          className="grid grid-cols-4 gap-2 pt-1.5 border-t border-slate-100 text-[11px]"
        >
          <div>
            <div className="text-[10px] text-slate-500">مسیر و مکث</div>
            <div className="font-mono font-semibold text-slate-900 whitespace-nowrap" dir="ltr">
              {scanSolution.kinematics.totalPathLengthUm.toFixed(0)}µm · {scanSolution.kinematics.effectiveDwellMs.toFixed(0)}ms
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">عدد پکله (Pe)</div>
            <div className="font-mono font-semibold text-amber-800 whitespace-nowrap" dir="ltr">
              {scanSolution.kinematics.pecletNumber.toFixed(3)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">یکنواختی مسیر</div>
            <div className="font-mono font-semibold text-emerald-800 whitespace-nowrap" dir="ltr">
              {scanSolution.trackMeanOxideNm.toFixed(2)}nm ({scanSolution.trackUniformityPct.toFixed(0)}%)
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">پهنای خط FWHM</div>
            <div className="font-mono font-semibold text-cyan-800 whitespace-nowrap" dir="ltr">
              {scanSolution.trackWidthFwhmUm > 0 ? `${scanSolution.trackWidthFwhmUm.toFixed(1)} µm` : '—'}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

/** Separate streamlined card for Along-Track & Cross-Track scan profile curves */
export const ScanTrackProfileChart: React.FC<{
  simCfg: SimulationConfig;
  scanSolution: LaserScanSolution;
}> = ({ simCfg, scanSolution }) => {
  const [profileMode, setProfileMode] = useState<ProfileAxisMode>('along');

  const coords =
    profileMode === 'along'
      ? scanSolution.alongTrackCoordsUm
      : scanSolution.crossTrackCoordsUm;
  const profOx =
    profileMode === 'along'
      ? scanSolution.alongTrackOxideNm
      : scanSolution.crossTrackOxideNm;
  const profT =
    profileMode === 'along'
      ? scanSolution.alongTrackTempK
      : scanSolution.crossTrackTempK;

  const PW = 540;
  const PH = 235;
  const padL = 50;
  const padR = 50;
  const padT = 26;
  const padB = 32;
  const pW = PW - padL - padR;
  const pH = PH - padT - padB;

  const cMin = coords[0] ?? 0;
  const cMax = Math.max(cMin + 1, coords[coords.length - 1] ?? 100);
  const oxMin = Math.min(simCfg.xNativeNm * 0.9, ...profOx) * 0.95;
  const oxMax = Math.max(oxMin + 0.4, ...profOx) * 1.1;
  const tMin = Math.min(simCfg.tSubK, ...profT) - 20;
  const tMax = Math.max(tMin + 40, ...profT) + 30;

  const pxX = (v: number) => padL + ((v - cMin) / (cMax - cMin)) * pW;
  const pxOxY = (v: number) => padT + pH - ((v - oxMin) / (oxMax - oxMin)) * pH;
  const pxTY = (v: number) => padT + pH - ((v - tMin) / (tMax - tMin)) * pH;

  const oxPath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${pxX(c).toFixed(1)},${pxOxY(profOx[i]).toFixed(1)}`)
    .join(' ');
  const tPath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'}${pxX(c).toFixed(1)},${pxTY(profT[i]).toFixed(1)}`)
    .join(' ');

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            پروفیل ضخامت اکسید و دما روی مسیر اسکن
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {profileMode === 'along'
              ? 'یکنواختی طولی اکسید در طول حرکت پرتو (مقایسه با قله نقطه‌ای)'
              : 'پروفیل عرضی خط برای سنجش FWHM و انتخاب‌پذیری'}
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setProfileMode('along')}
            className={`px-2 py-1 text-[11px] font-medium rounded ${
              profileMode === 'along' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            طول مسیر (Along)
          </button>
          <button
            type="button"
            onClick={() => setProfileMode('cross')}
            className={`px-2 py-1 text-[11px] font-medium rounded ${
              profileMode === 'cross' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            عرض خط (Cross)
          </button>
        </div>
      </div>

      <div
        data-testid="scan-profile-legend"
        className="flex flex-wrap items-center gap-4 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-700"
      >
        <span className="inline-flex items-center gap-1.5">
          <svg width="20" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="20" y2="4" stroke="#0e7490" strokeWidth="2.3" />
          </svg>
          <span>ضخامت اکسید SiO₂ (nm)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="20" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="20" y2="4" stroke="#d97706" strokeWidth="1.8" strokeDasharray="4 3" />
          </svg>
          <span>دمای پایان اسکن (K)</span>
        </span>
      </div>

      <div dir="ltr">
        <svg viewBox={`0 0 ${PW} ${PH}`} className="w-full h-[235px] select-none">
          <text x={4} y={13} className="fill-cyan-800 text-[9px] font-mono font-semibold">
            x_ox (nm)
          </text>
          <text x={PW - 4} y={13} textAnchor="end" className="fill-amber-700 text-[9px] font-mono font-semibold">
            T_end (K)
          </text>

          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = padT + f * pH;
            const oVal = oxMax - f * (oxMax - oxMin);
            const tVal = tMax - f * (tMax - tMin);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={PW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text x={padL - 5} y={y + 3} textAnchor="end" className="fill-cyan-800 text-[9px] font-mono tabular-nums">
                  {oVal.toFixed(2)}
                </text>
                <text x={PW - padR + 5} y={y + 3} textAnchor="start" className="fill-amber-700 text-[9px] font-mono tabular-nums">
                  {tVal.toFixed(0)}
                </text>
              </g>
            );
          })}

          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const cVal = cMin + f * (cMax - cMin);
            return (
              <text
                key={f}
                x={pxX(cVal)}
                y={PH - 8}
                textAnchor="middle"
                className="fill-slate-500 text-[9px] font-mono tabular-nums"
              >
                {cVal.toFixed(0)} µm
              </text>
            );
          })}

          <path d={tPath} fill="none" stroke="#d97706" strokeWidth="1.7" strokeDasharray="4 3" />
          <path d={oxPath} fill="none" stroke="#0e7490" strokeWidth="2.4" />
        </svg>
      </div>
    </div>
  );
};
