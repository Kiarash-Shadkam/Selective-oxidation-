import {
  EPSILON_SI,
  RHO_SI,
  SIGMA_SB,
  SimulationConfig,
  T_MELT_SI,
  cpSiliconEffective,
  kSilicon,
  kSiliconEffective,
  cpSilicon,
  opticalProperties,
  oxidationRateNmPerS,
  siO2IRPhononFraction,
} from './siliconPhysics';

export type ScanPathType = 'spot' | 'line' | 'raster' | 'ring' | 'l_bend' | 'custom';

export interface ScanPoint2D {
  xUm: number;
  yUm: number;
}

export interface LaserScanConfig {
  pathType: ScanPathType;
  scanSpeedMmPerS: number; // mm/s (1 mm/s = 1000 um/s)
  originXUm: number;
  originYUm: number;
  pathLengthUm: number;    // span or diameter
  hatchPitchUm: number;    // spacing between raster passes
  rasterLines: number;     // number of raster legs (2..7)
  passes: number;          // repeat passes along the path (1..5)
  customWaypoints: ScanPoint2D[];
}

export const DEFAULT_SCAN_CONFIG: LaserScanConfig = {
  pathType: 'line',
  scanSpeedMmPerS: 0.6,
  originXUm: 0,
  originYUm: 0,
  pathLengthUm: 220,
  hatchPitchUm: 36,
  rasterLines: 4,
  passes: 1,
  customWaypoints: [
    { xUm: -110, yUm: -50 },
    { xUm: 20, yUm: -50 },
    { xUm: 20, yUm: 60 },
    { xUm: 120, yUm: 60 },
  ],
};

export interface ScanKinematicsSummary {
  singlePassLengthUm: number;
  totalPathLengthUm: number;
  effectiveSpeedMmPerS: number;
  effectiveDwellMs: number;
  totalScanDurationS: number;
  pecletNumber: number;
  waypointsUm: ScanPoint2D[];
}

export interface LaserScanSnapshot {
  tS: number;
  beamXUm: number;
  beamYUm: number;
  sliceYUm: number;
  surfaceTempK: Float64Array;
  oxideNm: Float64Array;
  sliceTempXZ: Float64Array; // nx * nz slice at y = beamYUm
  sliceOxideX: Float64Array; // nx oxide slice at y = beamYUm
  tMaxK: number;
  xOxMaxNm: number;
}

export interface LaserScanSolution {
  nx: number;
  ny: number;
  nz: number;
  domainHalfUm: number;
  xUm: number[];
  yUm: number[];
  zUm: number[];
  kinematics: ScanKinematicsSummary;
  snapshots: LaserScanSnapshot[];
  finalSurfaceTempK: Float64Array;
  finalOxideNm: Float64Array;
  alongTrackCoordsUm: number[];
  alongTrackOxideNm: number[];
  alongTrackTempK: number[];
  crossTrackCoordsUm: number[];
  crossTrackOxideNm: number[];
  crossTrackTempK: number[];
  peakTempK: number;
  peakOxideNm: number;
  trackMeanOxideNm: number;
  trackMinOxideNm: number;
  trackUniformityPct: number;
  trackWidthFwhmUm: number;
  offTrackEdgeOxideNm: number;
}

/** Builds physical 2D surface waypoints in micrometers from the selected trajectory mode. */
export function buildTrajectoryWaypoints(scanCfg: LaserScanConfig, domainHalfUm = 220): ScanPoint2D[] {
  const clampPt = (x: number, y: number): ScanPoint2D => ({
    xUm: Math.max(-domainHalfUm * 0.85, Math.min(domainHalfUm * 0.85, x)),
    yUm: Math.max(-domainHalfUm * 0.85, Math.min(domainHalfUm * 0.85, y)),
  });

  const cx = scanCfg.originXUm;
  const cy = scanCfg.originYUm;
  const L = Math.max(40, Math.min(domainHalfUm * 1.65, scanCfg.pathLengthUm));

  if (scanCfg.pathType === 'spot') {
    const p = clampPt(cx, cy);
    return [p, p];
  }

  if (scanCfg.pathType === 'line') {
    return [clampPt(cx - 0.5 * L, cy), clampPt(cx + 0.5 * L, cy)];
  }

  if (scanCfg.pathType === 'l_bend') {
    const arm = 0.5 * L;
    return [
      clampPt(cx - arm, cy + 0.45 * arm),
      clampPt(cx, cy + 0.45 * arm),
      clampPt(cx, cy - 0.55 * arm),
    ];
  }

  if (scanCfg.pathType === 'ring') {
    const rad = Math.max(25, Math.min(domainHalfUm * 0.72, 0.45 * L));
    const nSeg = 32;
    const pts: ScanPoint2D[] = [];
    for (let k = 0; k <= nSeg; k++) {
      const ang = (2 * Math.PI * k) / nSeg;
      pts.push(clampPt(cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)));
    }
    return pts;
  }

  if (scanCfg.pathType === 'raster') {
    const nLines = Math.min(7, Math.max(2, Math.round(scanCfg.rasterLines)));
    const pitch = Math.max(12, Math.min(90, scanCfg.hatchPitchUm));
    const totalHeight = Math.min(domainHalfUm * 1.5, (nLines - 1) * pitch);
    const yStart = cy - 0.5 * totalHeight;
    const actualPitch = nLines > 1 ? totalHeight / (nLines - 1) : 0;
    const xLeft = cx - 0.5 * L;
    const xRight = cx + 0.5 * L;
    const pts: ScanPoint2D[] = [];
    for (let row = 0; row < nLines; row++) {
      const y = yStart + row * actualPitch;
      if (row % 2 === 0) {
        pts.push(clampPt(xLeft, y), clampPt(xRight, y));
      } else {
        pts.push(clampPt(xRight, y), clampPt(xLeft, y));
      }
    }
    return pts;
  }

  // Custom user waypoints (fallback to 2-point horizontal segment if < 2)
  if (scanCfg.customWaypoints.length >= 2) {
    return scanCfg.customWaypoints.map((p) => clampPt(p.xUm, p.yUm));
  }
  return [clampPt(cx - 80, cy), clampPt(cx + 80, cy)];
}

/** Computes arc-length kinematics, effective dwell time, and thermal Péclet number. */
export function computeScanKinematics(
  scanCfg: LaserScanConfig,
  simCfg: SimulationConfig,
  domainHalfUm = 220
): ScanKinematicsSummary {
  const waypointsUm = buildTrajectoryWaypoints(scanCfg, domainHalfUm);
  let singlePassLengthUm = 0;
  for (let i = 1; i < waypointsUm.length; i++) {
    const dx = waypointsUm[i].xUm - waypointsUm[i - 1].xUm;
    const dy = waypointsUm[i].yUm - waypointsUm[i - 1].yUm;
    singlePassLengthUm += Math.hypot(dx, dy);
  }

  const passes = Math.max(1, Math.min(6, Math.round(scanCfg.passes)));
  const speedMmS = Math.max(0.05, Math.min(1200, scanCfg.scanSpeedMmPerS));
  const speedUmS = speedMmS * 1000.0;

  if (scanCfg.pathType === 'spot' || singlePassLengthUm < 1e-3) {
    return {
      singlePassLengthUm: 0,
      totalPathLengthUm: 0,
      effectiveSpeedMmPerS: 0,
      effectiveDwellMs: simCfg.exposureS * 1e3,
      totalScanDurationS: simCfg.exposureS,
      pecletNumber: 0,
      waypointsUm,
    };
  }

  const totalPathLengthUm = singlePassLengthUm * passes;
  const totalScanDurationS = totalPathLengthUm / speedUmS;
  const effectiveDwellMs = ((2.0 * simCfg.spotRadiusUm) / speedUmS) * 1e3;

  // Thermal diffusivity of Si near ~950 K (~ 2.2e-5 m^2/s)
  const tMid = Math.min(T_MELT_SI, simCfg.tSubK + 380.0);
  const alphaTh = kSilicon(tMid) / (RHO_SI * cpSilicon(tMid));
  const pecletNumber = ((speedUmS * 1e-6) * (simCfg.spotRadiusUm * 1e-6)) / (2.0 * alphaTh);

  return {
    singlePassLengthUm,
    totalPathLengthUm,
    effectiveSpeedMmPerS: speedMmS,
    effectiveDwellMs,
    totalScanDurationS,
    pecletNumber,
    waypointsUm,
  };
}

/** Evaluates laser spot center (x_b, y_b) along multi-pass polyline waypoints at normalized progress s in [0, 1]. */
export function sampleBeamAlongPath(
  waypointsUm: ScanPoint2D[],
  singlePassLengthUm: number,
  passes: number,
  fracTotal: number
): ScanPoint2D {
  if (waypointsUm.length === 0) return { xUm: 0, yUm: 0 };
  if (waypointsUm.length === 1 || singlePassLengthUm <= 1e-6) return waypointsUm[0];

  const clamped = Math.min(1, Math.max(0, fracTotal));
  const passFloat = clamped * Math.max(1, passes);
  const passIdx = Math.min(Math.max(0, passes - 1), Math.floor(passFloat));
  let passFrac = passFloat - passIdx;
  if (clamped >= 1.0) passFrac = 1.0;

  // Ping-pong reverse on odd passes if open path, loop seamlessly for closed paths
  const isClosed =
    Math.hypot(
      waypointsUm[0].xUm - waypointsUm[waypointsUm.length - 1].xUm,
      waypointsUm[0].yUm - waypointsUm[waypointsUm.length - 1].yUm
    ) < 2.0;
  const targetArc =
    passIdx % 2 === 1 && !isClosed
      ? (1.0 - passFrac) * singlePassLengthUm
      : passFrac * singlePassLengthUm;

  let accum = 0;
  for (let i = 1; i < waypointsUm.length; i++) {
    const p0 = waypointsUm[i - 1];
    const p1 = waypointsUm[i];
    const segLen = Math.hypot(p1.xUm - p0.xUm, p1.yUm - p0.yUm);
    if (accum + segLen >= targetArc || i === waypointsUm.length - 1) {
      const localF = segLen > 1e-9 ? Math.min(1, Math.max(0, (targetArc - accum) / segLen)) : 0;
      return {
        xUm: p0.xUm + localF * (p1.xUm - p0.xUm),
        yUm: p0.yUm + localF * (p1.yUm - p0.yUm),
      };
    }
    accum += segLen;
  }
  return waypointsUm[waypointsUm.length - 1];
}

function solveTridiagonal(
  a: Float64Array,
  b: Float64Array,
  c: Float64Array,
  d: Float64Array,
  x: Float64Array,
  n: number
) {
  const cPrime = new Float64Array(n);
  const dPrime = new Float64Array(n);
  cPrime[0] = c[0] / b[0];
  dPrime[0] = d[0] / b[0];
  for (let i = 1; i < n; i++) {
    const denom = b[i] - a[i] * cPrime[i - 1];
    cPrime[i] = i < n - 1 ? c[i] / denom : 0;
    dPrime[i] = (d[i] - a[i] * dPrime[i - 1]) / denom;
  }
  x[n - 1] = dPrime[n - 1];
  for (let i = n - 2; i >= 0; i--) {
    x[i] = dPrime[i] - cPrime[i] * x[i + 1];
  }
}

/**
 * Full 3D Transient Moving-Heat-Source ADI Solver on silicon wafer (x, y, z_stretched)
 * coupled at every surface cell (x_i, y_j, 0) to Deal-Grove + Massoud + Photonic oxidation ODE.
 */
export function solveMovingLaserScan3D(
  cfg: SimulationConfig,
  scanCfg: LaserScanConfig,
  options?: { nx?: number; ny?: number; nz?: number; domainHalfUm?: number; maxSnapshots?: number }
): LaserScanSolution {
  // Odd grid sizes place (0,0) squarely on a central grid node
  const nx = options?.nx ?? 31;
  const ny = options?.ny ?? 31;
  const nz = options?.nz ?? 7;
  const domainHalfUm = options?.domainHalfUm ?? 220;
  const maxSnapshots = options?.maxSnapshots ?? 26;

  const kinematics = computeScanKinematics(scanCfg, cfg, domainHalfUm);
  const w0M = cfg.spotRadiusUm * 1e-6;
  const I0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);

  const dxUm = (2.0 * domainHalfUm) / (nx - 1);
  const dyUm = (2.0 * domainHalfUm) / (ny - 1);
  const dx = dxUm * 1e-6;
  const dy = dyUm * 1e-6;
  const xUm = Array.from({ length: nx }, (_, i) => -domainHalfUm + i * dxUm);
  const yUm = Array.from({ length: ny }, (_, j) => -domainHalfUm + j * dyUm);

  // Quadratically stretched vertical depth grid z[k] in m (dense near surface skin)
  const zMaxM = cfg.zMaxUm * 1e-6;
  const zM = new Float64Array(nz);
  const zUm: number[] = [];
  for (let k = 0; k < nz; k++) {
    const u = k / (nz - 1);
    zM[k] = zMaxM * u * u;
    zUm.push(cfg.zMaxUm * u * u);
  }

  const totalS = Math.max(1e-6, kinematics.totalScanDurationS);
  const minMotionSteps =
    scanCfg.pathType === 'spot'
      ? 22
      : Math.ceil(kinematics.totalPathLengthUm / Math.max(6.0, 0.55 * cfg.spotRadiusUm)) + 5;
  const totalSteps = Math.min(72, Math.max(20, minMotionSteps));
  const dt = totalS / totalSteps;

  const nXY = nx * ny;
  const nTotal = nXY * nz;
  const T = new Float64Array(nTotal).fill(cfg.tSubK);
  const TNew = new Float64Array(nTotal).fill(cfg.tSubK);
  const kArr = new Float64Array(nTotal);
  const capArr = new Float64Array(nTotal);
  const xOx = new Float64Array(nXY).fill(cfg.xNativeNm);

  const idx3 = (k: number, j: number, i: number) => (k * ny + j) * nx + i;

  const aX = new Float64Array(nx);
  const bX = new Float64Array(nx);
  const cX = new Float64Array(nx);
  const dX = new Float64Array(nx);
  const solX = new Float64Array(nx);

  const aY = new Float64Array(ny);
  const bY = new Float64Array(ny);
  const cY = new Float64Array(ny);
  const dY = new Float64Array(ny);
  const solY = new Float64Array(ny);

  const aZ = new Float64Array(nz);
  const bZ = new Float64Array(nz);
  const cZ = new Float64Array(nz);
  const dZ = new Float64Array(nz);
  const solZ = new Float64Array(nz);

  const extractXZSlice = (
    temp3D: Float64Array,
    ox2D: Float64Array,
    sliceYUm: number
  ): { sliceTempXZ: Float64Array; sliceOxideX: Float64Array } => {
    const fy = ((sliceYUm + domainHalfUm) / (2.0 * domainHalfUm)) * (ny - 1);
    const iy0 = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
    const ty = Math.min(1, Math.max(0, fy - iy0));
    const sliceTempXZ = new Float64Array(nx * nz);
    const sliceOxideX = new Float64Array(nx);
    for (let i = 0; i < nx; i++) {
      sliceOxideX[i] =
        (1 - ty) * ox2D[iy0 * nx + i] + ty * ox2D[(iy0 + 1) * nx + i];
      for (let k = 0; k < nz; k++) {
        sliceTempXZ[k * nx + i] =
          (1 - ty) * temp3D[idx3(k, iy0, i)] + ty * temp3D[idx3(k, iy0 + 1, i)];
      }
    }
    return { sliceTempXZ, sliceOxideX };
  };

  const snapshotStride = Math.max(1, Math.ceil(totalSteps / Math.max(2, maxSnapshots - 2)));
  const startBeam = sampleBeamAlongPath(
    kinematics.waypointsUm,
    kinematics.singlePassLengthUm,
    scanCfg.passes,
    0
  );
  const startSlice = extractXZSlice(T, xOx, startBeam.yUm);
  const snapshots: LaserScanSnapshot[] = [
    {
      tS: 0,
      beamXUm: startBeam.xUm,
      beamYUm: startBeam.yUm,
      sliceYUm: startBeam.yUm,
      surfaceTempK: Float64Array.from(T.subarray(0, nXY)),
      oxideNm: new Float64Array(xOx),
      sliceTempXZ: startSlice.sliceTempXZ,
      sliceOxideX: startSlice.sliceOxideX,
      tMaxK: cfg.tSubK,
      xOxMaxNm: cfg.xNativeNm,
    },
  ];

  let peakTempK = cfg.tSubK;
  const dzSurf = 0.5 * (zM[1] - zM[0]);
  const invDx2 = 1.0 / (dx * dx);
  const invDy2 = 1.0 / (dy * dy);

  for (let step = 1; step <= totalSteps; step++) {
    const fracMid = (step - 0.5) / totalSteps;
    const beam = sampleBeamAlongPath(
      kinematics.waypointsUm,
      kinematics.singlePassLengthUm,
      scanCfg.passes,
      fracMid
    );
    const beamXM = beam.xUm * 1e-6;
    const beamYM = beam.yUm * 1e-6;

    const surfI = new Float64Array(nXY);
    for (let j = 0; j < ny; j++) {
      const dyM = yUm[j] * 1e-6 - beamYM;
      for (let i = 0; i < nx; i++) {
        const dxM = xUm[i] * 1e-6 - beamXM;
        surfI[j * nx + i] = I0 * Math.exp((-2.0 * (dxM * dxM + dyM * dyM)) / (w0M * w0M));
      }
    }

    const surfTStart = Float64Array.from(T.subarray(0, nXY));
    TNew.set(T);

    // Cache temperature-dependent properties per Picard iteration (cuts trig/pow overhead ~5x)
    const qVolArr = new Float64Array(nTotal);
    const qInSurfArr = new Float64Array(nXY);

    for (let sweep = 0; sweep < 3; sweep++) {
      let maxDelta = 0;

      const meltEnabled = Boolean(cfg.enableEnthalpyMelt);
      for (let idx = 0; idx < nTotal; idx++) {
        const Tk = TNew[idx];
        kArr[idx] = kSiliconEffective(Tk, meltEnabled);
        capArr[idx] = RHO_SI * cpSiliconEffective(Tk, meltEnabled);
      }

      for (let ij = 0; ij < nXY; ij++) {
        const iSurf = surfI[ij];
        if (iSurf < 1.0) {
          qInSurfArr[ij] = 0;
          for (let k = 0; k < nz - 1; k++) qVolArr[k * nXY + ij] = 0;
          continue;
        }
        const opt = opticalProperties(TNew[ij], cfg.wavelengthNm, cfg.orientation, meltEnabled);
        if (opt.isSurfaceAbsorbed) {
          qInSurfArr[ij] = (1.0 - opt.reflectivity) * iSurf;
          for (let k = 0; k < nz - 1; k++) qVolArr[k * nXY + ij] = 0;
        } else {
          const fOx = cfg.enableOxidePhononAbs ? siO2IRPhononFraction(xOx[ij], cfg.wavelengthNm) : 0;
          qInSurfArr[ij] = (1.0 - opt.reflectivity) * iSurf * fOx;
          const absSurf = (1.0 - opt.reflectivity) * (1.0 - fOx) * iSurf;
          const alpha0 = opt.alpha;
          qVolArr[ij] = absSurf * ((1.0 - Math.exp(-alpha0 * dzSurf)) / dzSurf);
          for (let k = 1; k < nz - 1; k++) {
            const zTop = 0.5 * (zM[k - 1] + zM[k]);
            const zBot = 0.5 * (zM[k] + zM[k + 1]);
            const dzK = Math.max(1e-8, zBot - zTop);
            qVolArr[k * nXY + ij] = absSurf * ((Math.exp(-alpha0 * zTop) - Math.exp(-alpha0 * zBot)) / dzK);
          }
        }
      }

      // Sweep 1: Implicit along X
      for (let k = 0; k < nz - 1; k++) {
        const dzDown = zM[k + 1] - zM[k];
        const dzUp = k > 0 ? zM[k] - zM[k - 1] : dzSurf;
        const dzVol = k === 0 ? dzSurf : 0.5 * (dzUp + dzDown);

        for (let j = 1; j < ny - 1; j++) {
          for (let i = 0; i < nx; i++) {
            if (i === 0 || i === nx - 1) {
              aX[i] = 0;
              bX[i] = 1;
              cX[i] = 0;
              dX[i] = cfg.tSubK;
              continue;
            }
            const id = idx3(k, j, i);
            const ij = j * nx + i;
            const Tk = TNew[id];
            const dtOverCap = dt / capArr[id];
            const kC = kArr[id];

            const cxM = dtOverCap * (0.5 * (kC + kArr[id - 1]) * invDx2);
            const cxP = dtOverCap * (0.5 * (kC + kArr[id + 1]) * invDx2);
            const cyM = dtOverCap * (0.5 * (kC + kArr[id - nx]) * invDy2);
            const cyP = dtOverCap * (0.5 * (kC + kArr[id + nx]) * invDy2);
            const yRhs = cyM * TNew[id - nx] + cyP * TNew[id + nx];

            const idDown = id + nXY;
            const cDown = dtOverCap * ((0.5 * (kC + kArr[idDown])) / (dzDown * dzVol));
            let cUp = 0;
            let zRhs = cDown * TNew[idDown];
            let cRad = 0;
            let bcRhs = 0;

            if (k === 0) {
              const t3 = Tk * Tk * Tk;
              const hEff = cfg.hConv + 4.0 * EPSILON_SI * SIGMA_SB * t3;
              const qLossConst =
                EPSILON_SI * SIGMA_SB * (t3 * Tk - 8.1e9) -
                4.0 * EPSILON_SI * SIGMA_SB * t3 * Tk -
                cfg.hConv * 300.0;
              cRad = dtOverCap * (hEff / dzSurf);
              bcRhs = dtOverCap * ((qInSurfArr[ij] - qLossConst) / dzSurf);
            } else {
              const idUp = id - nXY;
              cUp = dtOverCap * ((0.5 * (kC + kArr[idUp])) / (dzUp * dzVol));
              zRhs += cUp * TNew[idUp];
            }

            aX[i] = -cxM;
            bX[i] = 1.0 + cxM + cxP + cyM + cyP + cUp + cDown + cRad;
            cX[i] = -cxP;
            dX[i] = T[id] + dtOverCap * qVolArr[id] + yRhs + zRhs + bcRhs;
          }
          solveTridiagonal(aX, bX, cX, dX, solX, nx);
          for (let i = 1; i < nx - 1; i++) {
            const val = Math.min(T_MELT_SI, Math.max(250.0, solX[i]));
            const id = idx3(k, j, i);
            const d = Math.abs(val - TNew[id]);
            if (d > maxDelta) maxDelta = d;
            TNew[id] = val;
          }
        }
      }

      // Sweep 2: Implicit along Y
      for (let k = 0; k < nz - 1; k++) {
        const dzDown = zM[k + 1] - zM[k];
        const dzUp = k > 0 ? zM[k] - zM[k - 1] : dzSurf;
        const dzVol = k === 0 ? dzSurf : 0.5 * (dzUp + dzDown);

        for (let i = 1; i < nx - 1; i++) {
          for (let j = 0; j < ny; j++) {
            if (j === 0 || j === ny - 1) {
              aY[j] = 0;
              bY[j] = 1;
              cY[j] = 0;
              dY[j] = cfg.tSubK;
              continue;
            }
            const id = idx3(k, j, i);
            const ij = j * nx + i;
            const Tk = TNew[id];
            const dtOverCap = dt / capArr[id];
            const kC = kArr[id];

            const cxM = dtOverCap * (0.5 * (kC + kArr[id - 1]) * invDx2);
            const cxP = dtOverCap * (0.5 * (kC + kArr[id + 1]) * invDx2);
            const xRhs = cxM * TNew[id - 1] + cxP * TNew[id + 1];
            const cyM = dtOverCap * (0.5 * (kC + kArr[id - nx]) * invDy2);
            const cyP = dtOverCap * (0.5 * (kC + kArr[id + nx]) * invDy2);

            const idDown = id + nXY;
            const cDown = dtOverCap * ((0.5 * (kC + kArr[idDown])) / (dzDown * dzVol));
            let cUp = 0;
            let zRhs = cDown * TNew[idDown];
            let cRad = 0;
            let bcRhs = 0;

            if (k === 0) {
              const t3 = Tk * Tk * Tk;
              const hEff = cfg.hConv + 4.0 * EPSILON_SI * SIGMA_SB * t3;
              const qLossConst =
                EPSILON_SI * SIGMA_SB * (t3 * Tk - 8.1e9) -
                4.0 * EPSILON_SI * SIGMA_SB * t3 * Tk -
                cfg.hConv * 300.0;
              cRad = dtOverCap * (hEff / dzSurf);
              bcRhs = dtOverCap * ((qInSurfArr[ij] - qLossConst) / dzSurf);
            } else {
              const idUp = id - nXY;
              cUp = dtOverCap * ((0.5 * (kC + kArr[idUp])) / (dzUp * dzVol));
              zRhs += cUp * TNew[idUp];
            }

            aY[j] = -cyM;
            bY[j] = 1.0 + cxM + cxP + cyM + cyP + cUp + cDown + cRad;
            cY[j] = -cyP;
            dY[j] = T[id] + dtOverCap * qVolArr[id] + xRhs + zRhs + bcRhs;
          }
          solveTridiagonal(aY, bY, cY, dY, solY, ny);
          for (let j = 1; j < ny - 1; j++) {
            const val = Math.min(T_MELT_SI, Math.max(250.0, solY[j]));
            const id = idx3(k, j, i);
            const d = Math.abs(val - TNew[id]);
            if (d > maxDelta) maxDelta = d;
            TNew[id] = val;
          }
        }
      }

      // Sweep 3: Implicit along vertical depth Z
      for (let j = 1; j < ny - 1; j++) {
        for (let i = 1; i < nx - 1; i++) {
          const ij = j * nx + i;
          for (let k = 0; k < nz; k++) {
            if (k === nz - 1) {
              aZ[k] = 0;
              bZ[k] = 1;
              cZ[k] = 0;
              dZ[k] = cfg.tSubK;
              continue;
            }
            const id = idx3(k, j, i);
            const Tk = TNew[id];
            const dtOverCap = dt / capArr[id];
            const kC = kArr[id];

            const cxM = dtOverCap * (0.5 * (kC + kArr[id - 1]) * invDx2);
            const cxP = dtOverCap * (0.5 * (kC + kArr[id + 1]) * invDx2);
            const xRhs = cxM * TNew[id - 1] + cxP * TNew[id + 1];
            const cyM = dtOverCap * (0.5 * (kC + kArr[id - nx]) * invDy2);
            const cyP = dtOverCap * (0.5 * (kC + kArr[id + nx]) * invDy2);
            const yRhs = cyM * TNew[id - nx] + cyP * TNew[id + nx];

            const dzDown = zM[k + 1] - zM[k];
            const dzUp = k > 0 ? zM[k] - zM[k - 1] : dzSurf;
            const dzVol = k === 0 ? dzSurf : 0.5 * (dzUp + dzDown);
            const idDown = id + nXY;
            const cDown = dtOverCap * ((0.5 * (kC + kArr[idDown])) / (dzDown * dzVol));
            let cUp = 0;
            let cRad = 0;
            let bcRhs = 0;

            if (k === 0) {
              const t3 = Tk * Tk * Tk;
              const hEff = cfg.hConv + 4.0 * EPSILON_SI * SIGMA_SB * t3;
              const qLossConst =
                EPSILON_SI * SIGMA_SB * (t3 * Tk - 8.1e9) -
                4.0 * EPSILON_SI * SIGMA_SB * t3 * Tk -
                cfg.hConv * 300.0;
              cRad = dtOverCap * (hEff / dzSurf);
              bcRhs = dtOverCap * ((qInSurfArr[ij] - qLossConst) / dzSurf);
            } else {
              const idUp = id - nXY;
              cUp = dtOverCap * ((0.5 * (kC + kArr[idUp])) / (dzUp * dzVol));
            }

            aZ[k] = -cUp;
            bZ[k] = 1.0 + cxM + cxP + cyM + cyP + cUp + cDown + cRad;
            cZ[k] = -cDown;
            dZ[k] = T[id] + dtOverCap * qVolArr[id] + xRhs + yRhs + bcRhs;
          }
          solveTridiagonal(aZ, bZ, cZ, dZ, solZ, nz);
          for (let k = 0; k < nz - 1; k++) {
            const val = Math.min(T_MELT_SI, Math.max(250.0, solZ[k]));
            const id = idx3(k, j, i);
            const d = Math.abs(val - TNew[id]);
            if (d > maxDelta) maxDelta = d;
            TNew[id] = val;
          }
        }
      }

      if (maxDelta < 0.25) break;
    }

    T.set(TNew);
    let stepTMax = cfg.tSubK;
    for (let ij = 0; ij < nXY; ij++) {
      if (T[ij] > stepTMax) stepTMax = T[ij];
      if (T[ij] > peakTempK) peakTempK = T[ij];

      const t0 = surfTStart[ij];
      const t1 = T[ij];
      const iS = surfI[ij];
      if (t0 < 620 && t1 < 620 && iS < 10) continue;
      const curX = xOx[ij];
      const k1 = oxidationRateNmPerS({
        Tsurface: t0,
        xOxNm: curX,
        iSurfaceWm2: iS,
        wavelengthNm: cfg.wavelengthNm,
        pO2Atm: cfg.pO2Atm,
        orientation: cfg.orientation,
        enableMassoud: cfg.enableMassoud,
        enablePhotonic: cfg.enablePhotonic,
        pH2OAtm: cfg.pH2OAtm,
        pulseMode: cfg.pulseMode,
        pulseDurationNs: cfg.pulseDurationNs,
        pulseRepKhz: cfg.pulseRepKhz,
        enableEnthalpyMelt: cfg.enableEnthalpyMelt,
      });
      const k2 = oxidationRateNmPerS({
        Tsurface: t1,
        xOxNm: curX + dt * k1,
        iSurfaceWm2: iS,
        wavelengthNm: cfg.wavelengthNm,
        pO2Atm: cfg.pO2Atm,
        orientation: cfg.orientation,
        enableMassoud: cfg.enableMassoud,
        enablePhotonic: cfg.enablePhotonic,
        pH2OAtm: cfg.pH2OAtm,
        pulseMode: cfg.pulseMode,
        pulseDurationNs: cfg.pulseDurationNs,
        pulseRepKhz: cfg.pulseRepKhz,
        enableEnthalpyMelt: cfg.enableEnthalpyMelt,
      });
      xOx[ij] = curX + 0.5 * dt * (k1 + k2);
    }

    if (step % snapshotStride === 0 || step === totalSteps) {
      let stepOxMax = cfg.xNativeNm;
      for (let ij = 0; ij < nXY; ij++) {
        if (xOx[ij] > stepOxMax) stepOxMax = xOx[ij];
      }
      const endBeam = sampleBeamAlongPath(
        kinematics.waypointsUm,
        kinematics.singlePassLengthUm,
        scanCfg.passes,
        step / totalSteps
      );
      const endSlice = extractXZSlice(T, xOx, endBeam.yUm);
      snapshots.push({
        tS: step * dt,
        beamXUm: endBeam.xUm,
        beamYUm: endBeam.yUm,
        sliceYUm: endBeam.yUm,
        surfaceTempK: Float64Array.from(T.subarray(0, nXY)),
        oxideNm: new Float64Array(xOx),
        sliceTempXZ: endSlice.sliceTempXZ,
        sliceOxideX: endSlice.sliceOxideX,
        tMaxK: stepTMax,
        xOxMaxNm: stepOxMax,
      });
    }
  }

  const finalSurfaceTempK = Float64Array.from(T.subarray(0, nXY));
  const finalOxideNm = new Float64Array(xOx);

  let peakOxideNm = cfg.xNativeNm;
  for (let ij = 0; ij < nXY; ij++) {
    if (finalOxideNm[ij] > peakOxideNm) peakOxideNm = finalOxideNm[ij];
  }

  // Bilinear sampler for arbitrary surface coordinates (x, y)
  const sampleField = (field: Float64Array, x: number, y: number): number => {
    const fx = ((x + domainHalfUm) / (2.0 * domainHalfUm)) * (nx - 1);
    const fy = ((y + domainHalfUm) / (2.0 * domainHalfUm)) * (ny - 1);
    const ix0 = Math.min(nx - 2, Math.max(0, Math.floor(fx)));
    const iy0 = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
    const tx = Math.min(1, Math.max(0, fx - ix0));
    const ty = Math.min(1, Math.max(0, fy - iy0));
    const v00 = field[iy0 * nx + ix0];
    const v10 = field[iy0 * nx + (ix0 + 1)];
    const v01 = field[(iy0 + 1) * nx + ix0];
    const v11 = field[(iy0 + 1) * nx + (ix0 + 1)];
    return (1 - ty) * ((1 - tx) * v00 + tx * v10) + ty * ((1 - tx) * v01 + tx * v11);
  };

  // Sample along-track oxide & temperature along the path
  const nAlong = 41;
  const alongTrackCoordsUm: number[] = [];
  const alongTrackOxideNm: number[] = [];
  const alongTrackTempK: number[] = [];
  for (let s = 0; s < nAlong; s++) {
    const f = s / (nAlong - 1);
    const pt = sampleBeamAlongPath(kinematics.waypointsUm, kinematics.singlePassLengthUm, 1, f);
    alongTrackCoordsUm.push(f * kinematics.singlePassLengthUm);
    alongTrackOxideNm.push(sampleField(finalOxideNm, pt.xUm, pt.yUm));
    alongTrackTempK.push(sampleField(finalSurfaceTempK, pt.xUm, pt.yUm));
  }

  // Sample cross-track profile perpendicular at midpoint of path (or horizontal cut through mid-point)
  const midPt = sampleBeamAlongPath(kinematics.waypointsUm, kinematics.singlePassLengthUm, 1, 0.5);
  const pBefore = sampleBeamAlongPath(kinematics.waypointsUm, kinematics.singlePassLengthUm, 1, 0.48);
  const pAfter = sampleBeamAlongPath(kinematics.waypointsUm, kinematics.singlePassLengthUm, 1, 0.52);
  let tx = pAfter.xUm - pBefore.xUm;
  let ty = pAfter.yUm - pBefore.yUm;
  const tNorm = Math.hypot(tx, ty);
  let nxDir = 0;
  let nyDir = 1;
  if (tNorm > 1e-4) {
    nxDir = -ty / tNorm;
    nyDir = tx / tNorm;
  }

  const nCross = 41;
  const crossSpan = Math.min(domainHalfUm * 0.85, Math.max(90, cfg.spotRadiusUm * 3.5));
  const crossTrackCoordsUm: number[] = [];
  const crossTrackOxideNm: number[] = [];
  const crossTrackTempK: number[] = [];
  for (let c = 0; c < nCross; c++) {
    const offset = -crossSpan + (2.0 * crossSpan * c) / (nCross - 1);
    const sx = Math.max(-domainHalfUm, Math.min(domainHalfUm, midPt.xUm + offset * nxDir));
    const sy = Math.max(-domainHalfUm, Math.min(domainHalfUm, midPt.yUm + offset * nyDir));
    crossTrackCoordsUm.push(offset);
    crossTrackOxideNm.push(sampleField(finalOxideNm, sx, sy));
    crossTrackTempK.push(sampleField(finalSurfaceTempK, sx, sy));
  }

  // Interior along-track uniformity metrics (excluding edge 10% turnarounds)
  const iStart = Math.floor(0.1 * nAlong);
  const iEnd = Math.ceil(0.9 * nAlong);
  const coreOx = alongTrackOxideNm.slice(iStart, iEnd);
  const trackMeanOxideNm =
    coreOx.reduce((acc, v) => acc + v, 0) / Math.max(1, coreOx.length);
  const trackMinOxideNm = Math.min(...coreOx);
  const variance =
    coreOx.reduce((acc, v) => acc + Math.pow(v - trackMeanOxideNm, 2), 0) /
    Math.max(1, coreOx.length);
  const stdOx = Math.sqrt(variance);
  const trackUniformityPct =
    trackMeanOxideNm > cfg.xNativeNm + 0.02
      ? Math.max(0, Math.min(100, (1.0 - stdOx / trackMeanOxideNm) * 100.0))
      : 100.0;

  // Cross-track FWHM of net grown oxide
  const crossPeak = Math.max(...crossTrackOxideNm);
  const halfTarget = cfg.xNativeNm + 0.5 * (crossPeak - cfg.xNativeNm);
  let leftCross = 0;
  let rightCross = 0;
  if (crossPeak > cfg.xNativeNm + 0.02) {
    const midIdx = Math.floor(nCross / 2);
    for (let c = midIdx; c >= 0; c--) {
      if (crossTrackOxideNm[c] >= halfTarget) leftCross = crossTrackCoordsUm[c];
      else break;
    }
    for (let c = midIdx; c < nCross; c++) {
      if (crossTrackOxideNm[c] >= halfTarget) rightCross = crossTrackCoordsUm[c];
      else break;
    }
  }
  const trackWidthFwhmUm = Math.max(0, rightCross - leftCross);
  const offTrackEdgeOxideNm = finalOxideNm[nx + 1];

  return {
    nx,
    ny,
    nz,
    domainHalfUm,
    xUm,
    yUm,
    zUm,
    kinematics,
    snapshots,
    finalSurfaceTempK,
    finalOxideNm,
    alongTrackCoordsUm,
    alongTrackOxideNm,
    alongTrackTempK,
    crossTrackCoordsUm,
    crossTrackOxideNm,
    crossTrackTempK,
    peakTempK,
    peakOxideNm,
    trackMeanOxideNm,
    trackMinOxideNm,
    trackUniformityPct,
    trackWidthFwhmUm,
    offTrackEdgeOxideNm,
  };
}
