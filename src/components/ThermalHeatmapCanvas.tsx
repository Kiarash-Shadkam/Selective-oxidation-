import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { PdeReferenceSolution } from '../physics/pdeReferenceSolver';
import { SelectiveOxidationPinnEngine } from '../physics/pinnEngine';
import { LaserScanConfig, LaserScanSolution } from '../physics/laserScanSolver';
import {
  C_LIGHT,
  H_PLANCK,
  Q_ELECTRON,
  SimulationConfig,
  T_MELT_SI,
  opticalProperties,
  oxidationRateNmPerS,
} from '../physics/siliconPhysics';

export type HeatmapLayerMode = 'scan2d' | 'pde' | 'pinn' | 'error';

interface ThermalHeatmapCanvasProps {
  simCfg: SimulationConfig;
  pdeSolution: PdeReferenceSolution;
  pinnEngine: SelectiveOxidationPinnEngine;
  pinnEpoch: number;
  mode: HeatmapLayerMode;
  onModeChange: (mode: HeatmapLayerMode) => void;
  tempFieldOverride?: Float64Array;
  oxideProfileOverride?: number[];
  evalTimeS?: number;
  scanConfig?: LaserScanConfig;
  scanSolution?: LaserScanSolution;
  scanSnapIndex?: number;
  onScanSnapIndexChange?: (idx: number) => void;
  isPlayingScan?: boolean;
  onTogglePlayScan?: () => void;
}

// Calibrated perceptually monotonic Inferno/Thermal ramp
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

// Error ramp (white-slate -> cyan -> cobalt)
function errorColorRGB(norm: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, norm));
  const r = Math.round(248 - t * 220);
  const g = Math.round(250 - t * 140);
  const b = Math.round(252 - t * 20);
  return [r, g, b];
}

/**
 * Renders the 2D vertical cross-section (x, z) of the moving-laser surface scan slice:
 * - Translating Gaussian beam cone & downward photons centered at beamXUm(t)
 * - Continuous extended SiO2 dielectric film left behind along the scanned path
 * - Asymmetric moving thermal wake + 1000 K / 1250 K isotherms + reaction dots
 */
export function renderScanCrossSectionToCanvas(
  canvas: HTMLCanvasElement,
  params: {
    simCfg: SimulationConfig;
    scanSolution: LaserScanSolution;
    snapIdx: number;
    showProcessOverlays?: boolean;
  }
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { simCfg, scanSolution, snapIdx, showProcessOverlays = true } = params;
  const clamped = Math.min(Math.max(0, snapIdx), Math.max(0, scanSolution.snapshots.length - 1));
  const snap = scanSolution.snapshots[clamped];
  if (!snap) return;

  const W = canvas.width;
  const H = canvas.height;
  const topHeaderH = 50;
  const siH = H - topHeaderH;

  const { nx, nz, domainHalfUm, xUm, zUm } = scanSolution;
  const zMaxUm = zUm[nz - 1] || simCfg.zMaxUm;
  const tMin = simCfg.tSubK;
  const tMax = Math.max(tMin + 20, scanSolution.peakTempK);

  ctx.fillStyle = '#090e1a';
  ctx.fillRect(0, 0, W, H);

  const sampleXZ = (xFrac: number, zFrac: number) => {
    const fi = Math.min(nx - 1.0001, Math.max(0, xFrac * (nx - 1)));
    const fj = Math.min(nz - 1.0001, Math.max(0, zFrac * (nz - 1)));
    const i0 = Math.floor(fi);
    const j0 = Math.floor(fj);
    const tx = fi - i0;
    const ty = fj - j0;
    const t00 = snap.sliceTempXZ[j0 * nx + i0];
    const t10 = snap.sliceTempXZ[j0 * nx + i0 + 1];
    const t01 = snap.sliceTempXZ[(j0 + 1) * nx + i0];
    const t11 = snap.sliceTempXZ[(j0 + 1) * nx + i0 + 1];
    return (1 - tx) * (1 - ty) * t00 + tx * (1 - ty) * t10 + (1 - tx) * ty * t01 + tx * ty * t11;
  };

  const img = ctx.createImageData(W, siH);
  const data = img.data;
  for (let y = 0; y < siH; y++) {
    const zFrac = y / (siH - 1);
    for (let x = 0; x < W; x++) {
      const xFrac = x / (W - 1);
      const val = sampleXZ(xFrac, zFrac);
      const rgb = thermalColorRGB((val - tMin) / (tMax - tMin));
      const off = (y * W + x) * 4;
      data[off] = rgb[0];
      data[off + 1] = rgb[1];
      data[off + 2] = rgb[2];
      data[off + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, topHeaderH);

  const sampleSliceOx = (xFrac: number) => {
    const fi = Math.min(nx - 1.0001, Math.max(0, xFrac * (nx - 1)));
    const i0 = Math.floor(fi);
    const tx = fi - i0;
    return (1 - tx) * snap.sliceOxideX[i0] + tx * snap.sliceOxideX[i0 + 1];
  };

  if (showProcessOverlays) {
    // 1. Moving Incident Laser Beam Cone centered at beamXUm
    const bxPx = ((snap.beamXUm + domainHalfUm) / (2 * domainHalfUm)) * W;
    const halfBeamPx = Math.max(8, (simCfg.spotRadiusUm / (2 * domainHalfUm)) * W);
    const beamGrad = ctx.createLinearGradient(bxPx - halfBeamPx, 0, bxPx + halfBeamPx, 0);
    const isUV = simCfg.wavelengthNm <= 400;
    const isCO2 = simCfg.wavelengthNm >= 5000;
    const beamColor = isUV ? '167, 139, 250' : isCO2 ? '248, 113, 113' : '34, 211, 238';
    beamGrad.addColorStop(0.0, `rgba(${beamColor}, 0.0)`);
    beamGrad.addColorStop(0.25, `rgba(${beamColor}, 0.16)`);
    beamGrad.addColorStop(0.5, `rgba(${beamColor}, 0.42)`);
    beamGrad.addColorStop(0.75, `rgba(${beamColor}, 0.16)`);
    beamGrad.addColorStop(1.0, `rgba(${beamColor}, 0.0)`);

    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(bxPx - halfBeamPx * 1.18, 0);
    ctx.lineTo(bxPx + halfBeamPx * 1.18, 0);
    ctx.lineTo(bxPx + halfBeamPx, topHeaderH);
    ctx.lineTo(bxPx - halfBeamPx, topHeaderH);
    ctx.closePath();
    ctx.fill();

    // Photon rays inside translating beam
    ctx.strokeStyle = `rgba(${beamColor}, 0.9)`;
    ctx.lineWidth = 1.25;
    for (const rf of [-0.55, 0, 0.55]) {
      const rx = bxPx + rf * halfBeamPx;
      ctx.beginPath();
      ctx.moveTo(rx, 4);
      ctx.lineTo(rx, topHeaderH - 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(rx - 3, topHeaderH - 16);
      ctx.lineTo(rx, topHeaderH - 11);
      ctx.lineTo(rx + 3, topHeaderH - 16);
      ctx.stroke();
    }

    // 2. Continuously Grown Horizontal SiO2 Film Track along z = 0
    const oxBase = simCfg.xNativeNm;
    const oxPeak = Math.max(oxBase + 0.35, scanSolution.peakOxideNm);
    const oxidePointsY: number[] = new Array(W);
    for (let x = 0; x < W; x++) {
      const ox = sampleSliceOx(x / (W - 1));
      const growthFrac = Math.max(0, Math.min(1, (ox - oxBase) / (oxPeak - oxBase)));
      const hPx = 3.5 + growthFrac * 24.0;
      oxidePointsY[x] = topHeaderH - hPx;
    }

    const oxGrad = ctx.createLinearGradient(0, topHeaderH - 29, 0, topHeaderH);
    oxGrad.addColorStop(0, 'rgba(103, 232, 249, 0.85)');
    oxGrad.addColorStop(1, 'rgba(14, 116, 144, 0.95)');
    ctx.fillStyle = oxGrad;
    ctx.beginPath();
    ctx.moveTo(0, topHeaderH);
    for (let x = 0; x < W; x++) ctx.lineTo(x, oxidePointsY[x]);
    ctx.lineTo(W - 1, topHeaderH);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#a5f3fc';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    for (let x = 0; x < W; x++) {
      if (x === 0) ctx.moveTo(x, oxidePointsY[x]);
      else ctx.lineTo(x, oxidePointsY[x]);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, topHeaderH);
    ctx.lineTo(W, topHeaderH);
    ctx.stroke();

    // 3. Moving interfacial Si + O2 -> SiO2 active zone markers directly beneath beam
    const w0M = simCfg.spotRadiusUm * 1e-6;
    const I0 = (2.0 * simCfg.powerW) / (Math.PI * w0M * w0M);
    for (let x = 8; x < W - 8; x += 10) {
      const xPhysUm = -domainHalfUm + (x / (W - 1)) * 2 * domainHalfUm;
      const dxM = (xPhysUm - snap.beamXUm) * 1e-6;
      const xFrac = x / (W - 1);
      const tSurf = sampleXZ(xFrac, 0);
      const xOxHere = sampleSliceOx(xFrac);
      const rRate = oxidationRateNmPerS({
        Tsurface: tSurf,
        xOxNm: xOxHere,
        iSurfaceWm2: I0 * Math.exp((-2 * dxM * dxM) / (w0M * w0M)),
        wavelengthNm: simCfg.wavelengthNm,
        pO2Atm: simCfg.pO2Atm,
        orientation: simCfg.orientation,
        enableMassoud: simCfg.enableMassoud,
        enablePhotonic: simCfg.enablePhotonic,
      });
      if (rRate > 0.2) {
        const glow = Math.min(1, rRate / 25.0);
        ctx.fillStyle = `rgba(251, 191, 36, ${0.35 + 0.6 * glow})`;
        ctx.beginPath();
        ctx.arc(x, topHeaderH, 1.5 + 1.8 * glow, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Thermal Isotherms (1000 K & 1250 K) highlighting trailing heat wake
    const drawIsotherm = (thresholdK: number, strokeStyle: string, dash: number[]) => {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1.15;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let x = 0; x < W; x += 2) {
        const xFrac = x / (W - 1);
        let isoY = -1;
        for (let y = 0; y < siH; y += 2) {
          const zFrac = y / (siH - 1);
          if (sampleXZ(xFrac, zFrac) >= thresholdK) isoY = topHeaderH + y;
          else break;
        }
        if (isoY > topHeaderH + 2) {
          if (!started) {
            ctx.moveTo(x, isoY);
            started = true;
          } else ctx.lineTo(x, isoY);
        } else {
          started = false;
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };

    drawIsotherm(1000, 'rgba(103, 232, 249, 0.72)', [4, 3]);
    drawIsotherm(1250, 'rgba(253, 224, 71, 0.8)', [2, 2]);
    if (scanSolution.peakTempK >= T_MELT_SI - 5) {
      drawIsotherm(T_MELT_SI - 2, 'rgba(244, 63, 94, 0.95)', []);
    }

    // 5. Annotations
    const hNuEv = (H_PLANCK * C_LIGHT) / (simCfg.wavelengthNm * 1e-9) / Q_ELECTRON;
    const maxSliceOx = Math.max(...snap.sliceOxideX);
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText(
      `Slice y=${snap.sliceYUm.toFixed(0)}µm · SiO2 max ${maxSliceOx.toFixed(2)} nm`,
      8,
      14
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = '#fde047';
    ctx.fillText(
      `x_beam=${snap.beamXUm.toFixed(0)}µm · λ=${simCfg.wavelengthNm}nm (${hNuEv.toFixed(2)}eV)`,
      W - 8,
      14
    );

    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.fillText('z = 0 (Moving Beam Si/SiO2 Path)', 8, topHeaderH + 12);
    ctx.fillText(`z = ${zMaxUm.toFixed(0)} µm`, 8, H - 8);
  }

  // Subtle vertical beam crosshair inside substrate
  const bxLine = ((snap.beamXUm + domainHalfUm) / (2 * domainHalfUm)) * W;
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(bxLine, topHeaderH);
  ctx.lineTo(bxLine, H);
  ctx.stroke();
  ctx.setLineDash([]);
}

/**
 * Stationary Axisymmetric (r, z) Cross-Section Renderer (also used for ZIP PNG exports).
 */
export function renderCrossSectionToCanvas(
  canvas: HTMLCanvasElement,
  params: {
    pdeSolution: PdeReferenceSolution;
    pinnEngine?: SelectiveOxidationPinnEngine;
    mode: HeatmapLayerMode;
    activeField: Float64Array;
    activeOxideNm: number[];
    activeTimeS: number;
    showProcessOverlays?: boolean;
  }
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const {
    pdeSolution,
    pinnEngine,
    mode,
    activeField,
    activeOxideNm,
    activeTimeS,
    showProcessOverlays = true,
  } = params;

  const cfg = pinnEngine?.cfg ?? {
    powerW: 4.35,
    spotRadiusUm: 35,
    wavelengthNm: 514,
    exposureS: pdeSolution.tS[pdeSolution.tS.length - 1] || 0.45,
    tSubK: pdeSolution.finalTempK[pdeSolution.finalTempK.length - 1] || 673.15,
    pO2Atm: 1.0,
    orientation: '100' as const,
    xNativeNm: activeOxideNm[activeOxideNm.length - 1] ?? 1.5,
    enableMassoud: true,
    enablePhotonic: true,
  };

  const W = canvas.width;
  const H = canvas.height;
  const topHeaderH = 50;
  const siH = H - topHeaderH;

  const nr = pdeSolution.nr;
  const nz = pdeSolution.nz;
  const rMaxUm = pdeSolution.rUm[nr - 1] || 180;
  const zMaxUm = pdeSolution.zUm[nz - 1] || 120;
  const tMin = pdeSolution.finalTempK[pdeSolution.finalTempK.length - 1];
  const tMax = Math.max(tMin + 10, pdeSolution.tMaxK);

  ctx.fillStyle = '#090e1a';
  ctx.fillRect(0, 0, W, H);

  const img = ctx.createImageData(W, siH);
  const data = img.data;

  const sampleField = (field: Float64Array, rFrac: number, zFrac: number) => {
    const fi = Math.min(nr - 1.0001, Math.max(0, rFrac * (nr - 1)));
    const fj = Math.min(nz - 1.0001, Math.max(0, zFrac * (nz - 1)));
    const i0 = Math.floor(fi);
    const j0 = Math.floor(fj);
    const tx = fi - i0;
    const ty = fj - j0;
    const t00 = field[j0 * nr + i0];
    const t10 = field[j0 * nr + i0 + 1];
    const t01 = field[(j0 + 1) * nr + i0];
    const t11 = field[(j0 + 1) * nr + i0 + 1];
    return (1 - tx) * (1 - ty) * t00 + tx * (1 - ty) * t10 + (1 - tx) * ty * t01 + tx * ty * t11;
  };

  const pGrid = new Float64Array(nr * nz);
  if (mode !== 'pde' && pinnEngine) {
    for (let j = 0; j < nz; j++) {
      const zUm = pdeSolution.zUm[j];
      for (let i = 0; i < nr; i++) {
        pGrid[j * nr + i] = pinnEngine.predictTemperatureK(pdeSolution.rUm[i], zUm, activeTimeS);
      }
    }
  } else {
    pGrid.set(activeField);
  }

  for (let y = 0; y < siH; y++) {
    const zFrac = y / (siH - 1);
    for (let x = 0; x < W; x++) {
      const rFrac = Math.abs(x - W / 2) / (W / 2);
      let rgb: [number, number, number];
      if (mode === 'pde' || !pinnEngine) {
        const val = sampleField(activeField, rFrac, zFrac);
        rgb = thermalColorRGB((val - tMin) / (tMax - tMin));
      } else if (mode === 'pinn') {
        const val = sampleField(pGrid, rFrac, zFrac);
        rgb = thermalColorRGB((val - tMin) / (tMax - tMin));
      } else {
        const dT = Math.abs(sampleField(pGrid, rFrac, zFrac) - sampleField(activeField, rFrac, zFrac));
        rgb = errorColorRGB(dT / Math.max(25, (tMax - tMin) * 0.25));
      }
      const off = (y * W + x) * 4;
      data[off] = rgb[0];
      data[off + 1] = rgb[1];
      data[off + 2] = rgb[2];
      data[off + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, topHeaderH);

  const sampleOxideNm = (rFrac: number) => {
    const fi = Math.min(nr - 1.0001, Math.max(0, rFrac * (nr - 1)));
    const i0 = Math.floor(fi);
    const tx = fi - i0;
    return (1 - tx) * activeOxideNm[i0] + tx * activeOxideNm[i0 + 1];
  };

  const w0Frac = Math.min(0.95, cfg.spotRadiusUm / rMaxUm);
  const halfBeamPx = (w0Frac * W) / 2;

  if (showProcessOverlays) {
    const beamGrad = ctx.createLinearGradient(W / 2 - halfBeamPx, 0, W / 2 + halfBeamPx, 0);
    const isUV = cfg.wavelengthNm <= 400;
    const isCO2 = cfg.wavelengthNm >= 5000;
    const beamColor = isUV ? '167, 139, 250' : isCO2 ? '248, 113, 113' : '34, 211, 238';
    beamGrad.addColorStop(0.0, `rgba(${beamColor}, 0.0)`);
    beamGrad.addColorStop(0.25, `rgba(${beamColor}, 0.14)`);
    beamGrad.addColorStop(0.5, `rgba(${beamColor}, 0.34)`);
    beamGrad.addColorStop(0.75, `rgba(${beamColor}, 0.14)`);
    beamGrad.addColorStop(1.0, `rgba(${beamColor}, 0.0)`);

    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(W / 2 - halfBeamPx * 1.15, 0);
    ctx.lineTo(W / 2 + halfBeamPx * 1.15, 0);
    ctx.lineTo(W / 2 + halfBeamPx, topHeaderH);
    ctx.lineTo(W / 2 - halfBeamPx, topHeaderH);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = `rgba(${beamColor}, 0.85)`;
    ctx.lineWidth = 1.2;
    for (const rf of [-0.6, -0.25, 0, 0.25, 0.6]) {
      const rx = W / 2 + rf * halfBeamPx;
      ctx.beginPath();
      ctx.moveTo(rx, 4);
      ctx.lineTo(rx, topHeaderH - 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(rx - 3, topHeaderH - 16);
      ctx.lineTo(rx, topHeaderH - 11);
      ctx.lineTo(rx + 3, topHeaderH - 16);
      ctx.stroke();
    }

    const maxOxRef = Math.max(5.0, ...pdeSolution.oxideThicknessFinalNm, cfg.xNativeNm + 1);
    const pxPerNm = 26 / maxOxRef;
    const oxidePointsY: number[] = new Array(W);
    for (let x = 0; x < W; x++) {
      const rFrac = Math.abs(x - W / 2) / (W / 2);
      const ox = sampleOxideNm(rFrac);
      oxidePointsY[x] = topHeaderH - Math.max(2, ox * pxPerNm);
    }

    const oxGrad = ctx.createLinearGradient(0, topHeaderH - 28, 0, topHeaderH);
    oxGrad.addColorStop(0, 'rgba(103, 232, 249, 0.78)');
    oxGrad.addColorStop(1, 'rgba(14, 116, 144, 0.92)');
    ctx.fillStyle = oxGrad;
    ctx.beginPath();
    ctx.moveTo(0, topHeaderH);
    for (let x = 0; x < W; x++) ctx.lineTo(x, oxidePointsY[x]);
    ctx.lineTo(W - 1, topHeaderH);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#a5f3fc';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let x = 0; x < W; x++) {
      if (x === 0) ctx.moveTo(x, oxidePointsY[x]);
      else ctx.lineTo(x, oxidePointsY[x]);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, topHeaderH);
    ctx.lineTo(W, topHeaderH);
    ctx.stroke();

    const w0M = cfg.spotRadiusUm * 1e-6;
    const I0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);
    const activeFieldSample = mode === 'pinn' && pinnEngine ? pGrid : activeField;
    let peakLocalRate = 0;
    const sampleRates: number[] = [];
    for (let i = 0; i < nr; i++) {
      const rM = pdeSolution.rUm[i] * 1e-6;
      const rVal = oxidationRateNmPerS({
        Tsurface: activeFieldSample[i],
        xOxNm: activeOxideNm[i],
        iSurfaceWm2: I0 * Math.exp((-2 * rM * rM) / (w0M * w0M)),
        wavelengthNm: cfg.wavelengthNm,
        pO2Atm: cfg.pO2Atm,
        orientation: cfg.orientation,
        enableMassoud: cfg.enableMassoud,
        enablePhotonic: cfg.enablePhotonic,
      });
      sampleRates.push(rVal);
      if (rVal > peakLocalRate) peakLocalRate = rVal;
    }

    if (peakLocalRate > 1e-4) {
      for (let x = 8; x < W - 8; x += 14) {
        const rFrac = Math.abs(x - W / 2) / (W / 2);
        const i = Math.min(nr - 1, Math.round(rFrac * (nr - 1)));
        const intensity = Math.min(1, sampleRates[i] / Math.max(0.05, peakLocalRate));
        if (intensity > 0.08) {
          ctx.fillStyle = `rgba(251, 191, 36, ${0.25 + 0.7 * intensity})`;
          ctx.beginPath();
          ctx.arc(x, topHeaderH, 1.5 + 2.0 * intensity, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const drawIsotherm = (thresholdK: number, strokeStyle: string, dash: number[]) => {
      const displayField = mode === 'pinn' && pinnEngine ? pGrid : activeField;
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1.1;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let x = 0; x < W; x += 2) {
        const rFrac = Math.abs(x - W / 2) / (W / 2);
        let isoY = -1;
        for (let y = 0; y < siH; y += 2) {
          const zFrac = y / (siH - 1);
          const Tval = sampleField(displayField, rFrac, zFrac);
          if (Tval >= thresholdK) isoY = topHeaderH + y;
          else break;
        }
        if (isoY > topHeaderH + 2) {
          if (!started) {
            ctx.moveTo(x, isoY);
            started = true;
          } else ctx.lineTo(x, isoY);
        } else {
          started = false;
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };

    if (mode !== 'error') {
      drawIsotherm(1000, 'rgba(103, 232, 249, 0.7)', [4, 3]);
      drawIsotherm(1250, 'rgba(253, 224, 71, 0.75)', [2, 2]);
      if (pdeSolution.tMaxK >= T_MELT_SI - 5) {
        drawIsotherm(T_MELT_SI - 2, 'rgba(244, 63, 94, 0.95)', []);
      }
    }

    const opt = opticalProperties(cfg.tSubK, cfg.wavelengthNm);
    const deltaUm = (1.0 / Math.max(1, opt.alpha)) * 1e6;
    const hNuEv = (H_PLANCK * C_LIGHT) / (cfg.wavelengthNm * 1e-9) / Q_ELECTRON;

    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText(
      `SiO2 Cap max ${Math.max(...activeOxideNm).toFixed(2)} nm · O2 ${cfg.pO2Atm} atm`,
      8,
      14
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = hNuEv > 1.12 ? '#67e8f9' : '#fca5a5';
    ctx.fillText(
      `λ=${cfg.wavelengthNm}nm (${hNuEv.toFixed(2)}eV ${hNuEv > 1.12 ? '>Eg' : '<Eg'}) · δ=${
        deltaUm < 0.05 ? `${(deltaUm * 1000).toFixed(0)}nm` : `${deltaUm.toFixed(1)}µm`
      }`,
      W - 8,
      14
    );

    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.8)';
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.fillText('z = 0 (Si/SiO2 Reaction Interface)', 8, topHeaderH + 12);
    ctx.fillText(`z = ${zMaxUm.toFixed(0)} µm`, 8, H - 8);
  }

  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(W / 2, topHeaderH);
  ctx.lineTo(W / 2, H);
  ctx.stroke();
  ctx.setLineDash([]);
}

export const ThermalHeatmapCanvas: React.FC<ThermalHeatmapCanvasProps> = ({
  simCfg,
  pdeSolution,
  pinnEngine,
  pinnEpoch,
  mode,
  onModeChange,
  tempFieldOverride,
  oxideProfileOverride,
  evalTimeS,
  scanConfig,
  scanSolution,
  scanSnapIndex = 0,
  onScanSnapIndexChange,
  isPlayingScan = false,
  onTogglePlayScan,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showOverlays, setShowOverlays] = useState(true);
  const [probe, setProbe] = useState<{
    coordLabel: string;
    zUm: number;
    tPrimary: number;
    tSecondary?: number;
    xOxNm: number;
    rateNmPerS: number;
  } | null>(null);

  const isScan2D = mode === 'scan2d' && Boolean(scanSolution);
  const activeField = tempFieldOverride ?? pdeSolution.finalTempK;
  const activeOxideNm = oxideProfileOverride ?? pdeSolution.oxideThicknessFinalNm;
  const activeTimeS = evalTimeS ?? simCfg.exposureS;

  const tMin = isScan2D
    ? simCfg.tSubK
    : pdeSolution.finalTempK[pdeSolution.finalTempK.length - 1];
  const tMax = isScan2D
    ? Math.max(simCfg.tSubK + 20, scanSolution?.peakTempK ?? simCfg.tSubK + 20)
    : Math.max(tMin + 10, pdeSolution.tMaxK);

  const rMaxUm = pdeSolution.rUm[pdeSolution.rUm.length - 1];
  const zMaxUm = isScan2D
    ? scanSolution?.zUm[scanSolution.zUm.length - 1] ?? simCfg.zMaxUm
    : pdeSolution.zUm[pdeSolution.zUm.length - 1];

  const activeScanSnap =
    scanSolution && scanSolution.snapshots.length > 0
      ? scanSolution.snapshots[
          Math.min(Math.max(0, scanSnapIndex), scanSolution.snapshots.length - 1)
        ]
      : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (isScan2D && scanSolution) {
      renderScanCrossSectionToCanvas(canvas, {
        simCfg,
        scanSolution,
        snapIdx: scanSnapIndex,
        showProcessOverlays: showOverlays,
      });
    } else {
      renderCrossSectionToCanvas(canvas, {
        pdeSolution,
        pinnEngine,
        mode: mode === 'scan2d' ? 'pinn' : mode,
        activeField,
        activeOxideNm,
        activeTimeS,
        showProcessOverlays: showOverlays,
      });
    }
  }, [
    isScan2D,
    simCfg,
    scanSolution,
    scanSnapIndex,
    pdeSolution,
    activeField,
    activeOxideNm,
    activeTimeS,
    pinnEngine,
    pinnEpoch,
    mode,
    showOverlays,
  ]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const xFrac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const topFrac = 50 / canvas.height;
    const rawYFrac = (e.clientY - rect.top) / rect.height;
    const yFrac = Math.min(1, Math.max(0, (rawYFrac - topFrac) / Math.max(0.1, 1 - topFrac)));

    if (isScan2D && scanSolution && activeScanSnap) {
      const { nx, nz, domainHalfUm } = scanSolution;
      const xUmVal = -domainHalfUm + xFrac * 2 * domainHalfUm;
      const zUm = yFrac * zMaxUm;
      const i = Math.min(nx - 1, Math.round(xFrac * (nx - 1)));
      const k = Math.min(nz - 1, Math.round(yFrac * (nz - 1)));
      const tVal = activeScanSnap.sliceTempXZ[k * nx + i];
      const tSurf = activeScanSnap.sliceTempXZ[i];
      const xOxNm = activeScanSnap.sliceOxideX[i];

      const w0M = simCfg.spotRadiusUm * 1e-6;
      const I0 = (2.0 * simCfg.powerW) / (Math.PI * w0M * w0M);
      const dxM = (xUmVal - activeScanSnap.beamXUm) * 1e-6;
      const rateNmPerS = oxidationRateNmPerS({
        Tsurface: tSurf,
        xOxNm,
        iSurfaceWm2: I0 * Math.exp((-2 * dxM * dxM) / (w0M * w0M)),
        wavelengthNm: simCfg.wavelengthNm,
        pO2Atm: simCfg.pO2Atm,
        orientation: simCfg.orientation,
        enableMassoud: simCfg.enableMassoud,
        enablePhotonic: simCfg.enablePhotonic,
      });

      setProbe({
        coordLabel: `x=${xUmVal.toFixed(0)}µm (y=${activeScanSnap.sliceYUm.toFixed(0)}µm)`,
        zUm,
        tPrimary: tVal,
        xOxNm,
        rateNmPerS,
      });
      return;
    }

    const rFrac = Math.min(1, Math.abs(xFrac - 0.5) * 2);
    const rUm = rFrac * rMaxUm;
    const zUm = yFrac * zMaxUm;

    const nr = pdeSolution.nr;
    const nz = pdeSolution.nz;
    const i = Math.min(nr - 1, Math.round(rFrac * (nr - 1)));
    const j = Math.min(nz - 1, Math.round(yFrac * (nz - 1)));
    const tPde = activeField[j * nr + i];
    const tPinn = pinnEngine.predictTemperatureK(rUm, zUm, activeTimeS);
    const xOxNm = activeOxideNm[i] ?? simCfg.xNativeNm;

    const w0M = simCfg.spotRadiusUm * 1e-6;
    const I0 = (2.0 * simCfg.powerW) / (Math.PI * w0M * w0M);
    const rM = rUm * 1e-6;
    const rateNmPerS = oxidationRateNmPerS({
      Tsurface: activeField[i],
      xOxNm,
      iSurfaceWm2: I0 * Math.exp((-2 * rM * rM) / (w0M * w0M)),
      wavelengthNm: simCfg.wavelengthNm,
      pO2Atm: simCfg.pO2Atm,
      orientation: simCfg.orientation,
      enableMassoud: simCfg.enableMassoud,
      enablePhotonic: simCfg.enablePhotonic,
    });

    setProbe({
      coordLabel: `r = ${rUm.toFixed(1)} µm`,
      zUm,
      tPrimary: tPde,
      tSecondary: tPinn,
      xOxNm,
      rateNmPerS,
    });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {isScan2D
                ? 'مقطع عمقی دو‌بعدی (x, z) — حرکت پرتو و تشکیل لایه اکسید روی مسیر'
                : 'مقطع عمقی دو‌بعدی (r, z) — واکنش و لایه SiO₂ در تابش ساکن'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isScan2D
                ? 'مخروط پرتو در راستای مسیر حرکت می‌کند و لایه SiO₂ پیوسته و یکنواخت بر جای می‌گذارد'
                : 'مخروط پرتو ساکن روی r=0 · نقاط زرد: ناحیه واکنش فعال · خطوط‌چین: همدمای 1000K / 1250K'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowOverlays((v) => !v)}
              className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                showOverlays
                  ? 'bg-cyan-50 text-cyan-800 border-cyan-200'
                  : 'bg-slate-50 text-slate-600 border-slate-200'
              }`}
            >
              {showOverlays ? 'مخفی‌سازی لایه‌ها' : 'نمایش لایه‌ها'}
            </button>

            <div className="flex items-center gap-0.5 p-1 bg-slate-100 rounded-md" role="group" aria-label="لایه میدان دما">
              {scanSolution && (
                <button
                  type="button"
                  data-testid="mode-scan2d-btn"
                  onClick={() => onModeChange('scan2d')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    mode === 'scan2d' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  اسکن ۲بعدی
                </button>
              )}
              <button
                type="button"
                onClick={() => onModeChange('pinn')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  mode === 'pinn' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                PINN
              </button>
              <button
                type="button"
                onClick={() => onModeChange('pde')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  mode === 'pde' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                PDE
              </button>
              <button
                type="button"
                onClick={() => onModeChange('error')}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                  mode === 'error' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                |ΔT|
              </button>
            </div>
          </div>
        </div>

        <div className="relative border border-slate-200 rounded overflow-hidden bg-slate-950" dir="ltr">
          <canvas
            ref={canvasRef}
            width={500}
            height={290}
            data-testid="thermal-heatmap-canvas"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setProbe(null)}
            className="w-full h-[275px] block cursor-crosshair"
          />

          <div className="flex items-center justify-between px-2.5 py-1 bg-slate-950/95 text-[10.5px] font-mono tabular-nums text-slate-300 border-t border-slate-800">
            <span>{isScan2D ? `-${scanSolution?.domainHalfUm} µm` : `-${rMaxUm.toFixed(0)} µm`}</span>
            <span>
              {isScan2D && activeScanSnap
                ? `Moving Beam (${scanConfig?.pathType}) · x_b=${activeScanSnap.beamXUm.toFixed(0)}µm · t=${(activeScanSnap.tS * 1e3).toFixed(1)} ms`
                : `r = 0 (Stationary · w₀=${simCfg.spotRadiusUm}µm · t=${(activeTimeS * 1e3).toFixed(2)} ms)`}
            </span>
            <span>{isScan2D ? `+${scanSolution?.domainHalfUm} µm` : `+${rMaxUm.toFixed(0)} µm`}</span>
          </div>

          {probe && (
            <div className="absolute bottom-8 left-2.5 bg-slate-950/92 text-slate-100 border border-slate-700 rounded px-2.5 py-1.5 text-[10.5px] font-mono tabular-nums pointer-events-none space-y-0.5">
              <div>{probe.coordLabel} · z = {probe.zUm.toFixed(1)} µm</div>
              <div className="text-amber-300">
                {probe.tSecondary !== undefined
                  ? `PDE: ${probe.tPrimary.toFixed(1)} K · PINN: ${probe.tSecondary.toFixed(1)} K`
                  : `T_3D: ${probe.tPrimary.toFixed(1)} K`}
              </div>
              <div className="text-cyan-300">
                x_ox: {probe.xOxNm.toFixed(2)} nm · dx/dt: {probe.rateNmPerS.toFixed(2)} nm/s
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-2 mt-2.5">
        {/* Synchronized Moving Scan Playback Bar inside 2D view when in scan2d mode */}
        {isScan2D && scanSolution && onScanSnapIndexChange && (
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5" dir="ltr">
            {onTogglePlayScan && (
              <button
                type="button"
                data-testid="cross-section-scan-play"
                onClick={onTogglePlayScan}
                className="p-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white shrink-0"
                aria-label={isPlayingScan ? 'Pause moving laser' : 'Play moving laser'}
              >
                {isPlayingScan ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => onScanSnapIndexChange(scanSolution.snapshots.length - 1)}
              className="p-1.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 shrink-0"
              aria-label="Reset scan to end"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
            <input
              type="range"
              aria-label="2D cross section scan frame"
              min={0}
              max={Math.max(0, scanSolution.snapshots.length - 1)}
              value={Math.min(Math.max(0, scanSnapIndex), Math.max(0, scanSolution.snapshots.length - 1))}
              onChange={(e) => onScanSnapIndexChange(Number(e.target.value))}
              className="flex-1"
            />
            <span className="text-[10.5px] font-mono tabular-nums text-slate-600 shrink-0">
              {Math.min(scanSnapIndex, scanSolution.snapshots.length - 1) + 1}/{scanSolution.snapshots.length}
            </span>
          </div>
        )}

        {/* Color Scale Legend */}
        <div className="flex items-center justify-between gap-3 text-xs font-mono tabular-nums text-slate-600" dir="ltr">
          <span>{mode === 'error' ? '0.0 K' : `${tMin.toFixed(0)} K`}</span>
          <div
            className="flex-1 h-2 rounded-sm border border-slate-200"
            style={{
              background:
                mode === 'error'
                  ? 'linear-gradient(to right, #f8fafc, #06b6d4, #1e40af)'
                  : 'linear-gradient(to right, #0f172a, #1e40af, #b91c1c, #f59e0b, #fef9c3)',
            }}
          />
          <span>{mode === 'error' ? `≥ ${Math.max(25, (tMax - tMin) * 0.25).toFixed(0)} K` : `${tMax.toFixed(0)} K`}</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 pt-1.5 border-t border-slate-100 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2 bg-cyan-400/75 border border-cyan-300 rounded-xs inline-block" />
            <span>لایه <span dir="ltr" className="font-mono">SiO₂</span></span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400 inline-block" />
            <span>واکنش فعال</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="16" y2="4" stroke="#38bdf8" strokeWidth="1.6" strokeDasharray="3 2" />
            </svg>
            <span dir="ltr" className="font-mono">1000 K</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="16" y2="4" stroke="#facc15" strokeWidth="1.6" strokeDasharray="2 2" />
            </svg>
            <span dir="ltr" className="font-mono">1250 K</span>
          </span>
        </div>
      </div>
    </div>
  );
};
