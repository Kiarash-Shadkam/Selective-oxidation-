import {
  EPSILON_SI,
  RHO_SI,
  SIGMA_SB,
  SimulationConfig,
  T_MELT_SI,
  cpSiliconEffective,
  invKirchhoffTheta,
  kSilicon,
  kirchhoffTheta,
  opticalProperties,
  oxidationRateNmPerS,
  siO2IRPhononFraction,
} from './siliconPhysics';
import { PdeReferenceSolution } from './pdeReferenceSolver';

export type WeightingMode = 'adaptive' | 'uniform';

export interface PinnTrainingOptions {
  weightingMode: WeightingMode;
  enableCausal: boolean;
  enableLra: boolean;
  enableSelfAdaptive: boolean;
  learningRate: number;
  epsCausal: number;
  /** Enables warm-branch optical homotopy continuation for epochs 1..52 on IR CO2 regimes (100% exact PDE residual from epoch 53+). */
  enableHomotopyInit?: boolean;
}

export interface PinnMetricsPoint {
  epoch: number;
  totalLoss: number;
  pdeLoss: number;
  bcTopLoss: number;
  bcFarLoss: number;
  oxLoss: number;
  lambdaTop: number;
  lambdaFar: number;
  lambdaOx: number;
  meanCausalWeight: number;
  l2TempErrorPct: number;
  oxideRmseNm: number;
}

interface Jet6 {
  v: Float64Array;
  dr: Float64Array;
  dz: Float64Array;
  dt: Float64Array;
  drr: Float64Array;
  dzz: Float64Array;
}

function allocJet6(len: number): Jet6 {
  return {
    v: new Float64Array(len),
    dr: new Float64Array(len),
    dz: new Float64Array(len),
    dt: new Float64Array(len),
    drr: new Float64Array(len),
    dzz: new Float64Array(len),
  };
}

function createMulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * 2-Hidden-Layer Fourier-Feature PINN with exact 2nd-order Jet differentiation
 * and reverse-mode Jet backpropagation + Adam optimizer.
 */
class JetMlp {
  readonly inDim: number;
  readonly hidDim: number;
  readonly numFourier: number;
  readonly gammaR: number;
  readonly gammaZ: number;
  private readonly logNormR: number;
  private readonly logNormZ: number;
  readonly B: Float64Array; // [numFourier * 3]

  // Trainable parameters packed in flat arrays for clean Adam updates
  W1: Float64Array;
  b1: Float64Array;
  W2: Float64Array;
  b2: Float64Array;
  W3: Float64Array;
  b3: Float64Array;

  // Adam state
  private m: Float64Array[];
  private v: Float64Array[];
  private stepCount = 0;

  constructor(
    numFourier = 10,
    sigmaOrScales: number | { r: number; z: number; t: number } = 0.85,
    hidDim = 28,
    seed = 42,
    stretch: { gammaR: number; gammaZ: number } = { gammaR: 4.0, gammaZ: 4.0 }
  ) {
    const rng = createMulberry32(seed);
    this.numFourier = numFourier;
    this.inDim = 3 + 2 * numFourier;
    this.hidDim = hidDim;
    this.gammaR = Math.max(0.05, stretch.gammaR);
    this.gammaZ = Math.max(0.05, stretch.gammaZ);
    this.logNormR = Math.log1p(this.gammaR);
    this.logNormZ = Math.log1p(this.gammaZ);

    const sigR = typeof sigmaOrScales === 'number' ? sigmaOrScales : sigmaOrScales.r;
    const sigZ = typeof sigmaOrScales === 'number' ? sigmaOrScales : sigmaOrScales.z;
    const sigT = typeof sigmaOrScales === 'number' ? sigmaOrScales : sigmaOrScales.t;

    this.B = new Float64Array(numFourier * 3);
    for (let m = 0; m < numFourier; m++) {
      this.B[m * 3] = randNormal(rng) * sigR;
      this.B[m * 3 + 1] = randNormal(rng) * sigZ;
      this.B[m * 3 + 2] = randNormal(rng) * sigT;
    }

    const initXavier = (rows: number, cols: number, gain = 1.0) => {
      const arr = new Float64Array(rows * cols);
      const scale = gain * Math.sqrt(2.0 / (rows + cols));
      for (let i = 0; i < arr.length; i++) arr[i] = randNormal(rng) * scale;
      return arr;
    };

    this.W1 = initXavier(hidDim, this.inDim, 1.0);
    this.b1 = new Float64Array(hidDim);
    this.W2 = initXavier(hidDim, hidDim, 1.0);
    this.b2 = new Float64Array(hidDim);
    // Warm-mid initial bias allows high-T CO2 free-carrier absorption and hot k(T) activation
    this.W3 = initXavier(1, hidDim, 0.08);
    this.b3 = new Float64Array([-0.5]);

    const params = this.paramArrays();
    this.m = params.map((p) => new Float64Array(p.length));
    this.v = params.map((p) => new Float64Array(p.length));
  }

  copyWeightsFrom(src: JetMlp): void {
    this.W1.set(src.W1);
    this.b1.set(src.b1);
    this.W2.set(src.W2);
    this.b2.set(src.b2);
    this.W3.set(src.W3);
    this.b3.set(src.b3);
    this.B.set(src.B);
  }

  /**
   * Analytic log-stretched coordinate u(r) = ln(1 + gamma * r) / ln(1 + gamma), u(0)=0, u(1)=1
   */
  stretchCoord(x: number, gamma: number, logNorm: number): { u: number; du: number; d2u: number } {
    const denom = 1.0 + gamma * x;
    const u = Math.log1p(gamma * x) / logNorm;
    const du = gamma / (logNorm * denom);
    const d2u = -(gamma * gamma) / (logNorm * denom * denom);
    return { u, du, d2u };
  }

  paramArrays(): Float64Array[] {
    return [this.W1, this.b1, this.W2, this.b2, this.W3, this.b3];
  }

  zeroGrads(): Float64Array[] {
    return this.paramArrays().map((p) => new Float64Array(p.length));
  }

  private encodeFourier(r: number, z: number, t: number): {
    h0: Jet6;
    ur: { u: number; du: number; d2u: number };
    vz: { u: number; du: number; d2u: number };
  } {
    const ur = this.stretchCoord(r, this.gammaR, this.logNormR);
    const vz = this.stretchCoord(z, this.gammaZ, this.logNormZ);
    const u = ur.u;
    const v = vz.u;

    const h0 = allocJet6(this.inDim);
    h0.v[0] = u;
    h0.dr[0] = ur.du;
    h0.drr[0] = ur.d2u;
    h0.v[1] = v;
    h0.dz[1] = vz.du;
    h0.dzz[1] = vz.d2u;
    h0.v[2] = t;
    h0.dt[2] = 1;

    for (let m = 0; m < this.numFourier; m++) {
      const ar = 2.0 * Math.PI * this.B[m * 3];
      const az = 2.0 * Math.PI * this.B[m * 3 + 1];
      const at = 2.0 * Math.PI * this.B[m * 3 + 2];
      const theta = ar * u + az * v + at * t;
      const s = Math.sin(theta);
      const c = Math.cos(theta);

      const d_dr = ar * ur.du;
      const d_dz = az * vz.du;
      const d2_dr2 = ar * ur.d2u;
      const d2_dz2 = az * vz.d2u;

      const idxS = 3 + 2 * m;
      h0.v[idxS] = s;
      h0.dr[idxS] = c * d_dr;
      h0.dz[idxS] = c * d_dz;
      h0.dt[idxS] = at * c;
      h0.drr[idxS] = -s * d_dr * d_dr + c * d2_dr2;
      h0.dzz[idxS] = -s * d_dz * d_dz + c * d2_dz2;

      const idxC = idxS + 1;
      h0.v[idxC] = c;
      h0.dr[idxC] = -s * d_dr;
      h0.dz[idxC] = -s * d_dz;
      h0.dt[idxC] = -at * s;
      h0.drr[idxC] = -c * d_dr * d_dr - s * d2_dr2;
      h0.dzz[idxC] = -c * d_dz * d_dz - s * d2_dz2;
    }
    return { h0, ur, vz };
  }

  private linearJetForward(W: Float64Array, b: Float64Array, x: Jet6, rows: number, cols: number): Jet6 {
    const u = allocJet6(rows);
    for (let j = 0; j < rows; j++) {
      let sv = b[j];
      let sdr = 0;
      let sdz = 0;
      let sdt = 0;
      let sdrr = 0;
      let sdzz = 0;
      const rowOff = j * cols;
      for (let i = 0; i < cols; i++) {
        const w = W[rowOff + i];
        sv += w * x.v[i];
        sdr += w * x.dr[i];
        sdz += w * x.dz[i];
        sdt += w * x.dt[i];
        sdrr += w * x.drr[i];
        sdzz += w * x.dzz[i];
      }
      u.v[j] = sv;
      u.dr[j] = sdr;
      u.dz[j] = sdz;
      u.dt[j] = sdt;
      u.drr[j] = sdrr;
      u.dzz[j] = sdzz;
    }
    return u;
  }

  private tanhJetForward(u: Jet6): Jet6 {
    const n = u.v.length;
    const a = allocJet6(n);
    for (let j = 0; j < n; j++) {
      const s = Math.tanh(u.v[j]);
      const p = 1.0 - s * s;
      const q = -2.0 * s * p;
      a.v[j] = s;
      a.dr[j] = p * u.dr[j];
      a.dz[j] = p * u.dz[j];
      a.dt[j] = p * u.dt[j];
      a.drr[j] = q * u.dr[j] * u.dr[j] + p * u.drr[j];
      a.dzz[j] = q * u.dz[j] * u.dz[j] + p * u.dzz[j];
    }
    return a;
  }

  private softplusJetForward(u: Jet6): Jet6 {
    const a = allocJet6(1);
    const y = u.v[0];
    const sp = y > 20 ? y : Math.log1p(Math.exp(y));
    const sig = 1.0 / (1.0 + Math.exp(-y));
    const sig2 = sig * (1.0 - sig);
    a.v[0] = sp;
    a.dr[0] = sig * u.dr[0];
    a.dz[0] = sig * u.dz[0];
    a.dt[0] = sig * u.dt[0];
    a.drr[0] = sig2 * u.dr[0] * u.dr[0] + sig * u.drr[0];
    a.dzz[0] = sig2 * u.dz[0] * u.dz[0] + sig * u.dzz[0];
    return a;
  }

  private farEnvelopeJetForward(
    s: Jet6,
    ur: { u: number; du: number; d2u: number },
    vz: { u: number; du: number; d2u: number }
  ): Jet6 {
    const er = 1.0 - ur.u * ur.u;
    const er1 = -2.0 * ur.u * ur.du;
    const er2 = -2.0 * (ur.du * ur.du + ur.u * ur.d2u);
    const ez = 1.0 - vz.u * vz.u;
    const ez1 = -2.0 * vz.u * vz.du;
    const ez2 = -2.0 * (vz.du * vz.du + vz.u * vz.d2u);

    const h = allocJet6(1);
    h.v[0] = er * ez * s.v[0];
    h.dr[0] = ez * (er * s.dr[0] + er1 * s.v[0]);
    h.dz[0] = er * (ez * s.dz[0] + ez1 * s.v[0]);
    h.dt[0] = er * ez * s.dt[0];
    h.drr[0] = ez * (er * s.drr[0] + 2.0 * er1 * s.dr[0] + er2 * s.v[0]);
    h.dzz[0] = er * (ez * s.dzz[0] + 2.0 * ez1 * s.dz[0] + ez2 * s.v[0]);
    return h;
  }

  /**
   * Forward pass returning cached intermediate jets plus hard-far-BC positive normalized output g(r, z, t).
   */
  forwardWithCache(r: number, z: number, t: number) {
    const { h0, ur, vz } = this.encodeFourier(r, z, t);
    const u1 = this.linearJetForward(this.W1, this.b1, h0, this.hidDim, this.inDim);
    const a1 = this.tanhJetForward(u1);
    const u2 = this.linearJetForward(this.W2, this.b2, a1, this.hidDim, this.hidDim);
    const a2 = this.tanhJetForward(u2);
    const u3 = this.linearJetForward(this.W3, this.b3, a2, 1, this.hidDim);
    const s = this.softplusJetForward(u3);
    const g = this.farEnvelopeJetForward(s, ur, vz);
    return { h0, u1, a1, u2, a2, u3, s, g, ur, vz };
  }

  private linearJetBackward(
    W: Float64Array,
    x: Jet6,
    du: Jet6,
    gW: Float64Array,
    gb: Float64Array,
    rows: number,
    cols: number
  ): Jet6 {
    const dx = allocJet6(cols);
    for (let j = 0; j < rows; j++) {
      gb[j] += du.v[j];
      const rowOff = j * cols;
      const uv = du.v[j];
      const udr = du.dr[j];
      const udz = du.dz[j];
      const udt = du.dt[j];
      const udrr = du.drr[j];
      const udzz = du.dzz[j];
      for (let i = 0; i < cols; i++) {
        gW[rowOff + i] +=
          uv * x.v[i] +
          udr * x.dr[i] +
          udz * x.dz[i] +
          udt * x.dt[i] +
          udrr * x.drr[i] +
          udzz * x.dzz[i];
        const w = W[rowOff + i];
        dx.v[i] += w * uv;
        dx.dr[i] += w * udr;
        dx.dz[i] += w * udz;
        dx.dt[i] += w * udt;
        dx.drr[i] += w * udrr;
        dx.dzz[i] += w * udzz;
      }
    }
    return dx;
  }

  private tanhJetBackward(u: Jet6, da: Jet6): Jet6 {
    const n = u.v.length;
    const du = allocJet6(n);
    for (let j = 0; j < n; j++) {
      const s = Math.tanh(u.v[j]);
      const p = 1.0 - s * s;
      const q = -2.0 * s * p;
      const r3 = -2.0 * p * p + 4.0 * s * s * p; // d/du (-2 s (1-s^2)) = -2(1-s^2)^2 + 4s^2(1-s^2)
      du.drr[j] = da.drr[j] * p;
      du.dzz[j] = da.dzz[j] * p;
      du.dr[j] = da.dr[j] * p + da.drr[j] * (2.0 * q * u.dr[j]);
      du.dz[j] = da.dz[j] * p + da.dzz[j] * (2.0 * q * u.dz[j]);
      du.dt[j] = da.dt[j] * p;
      du.v[j] =
        da.v[j] * p +
        (da.dr[j] * u.dr[j] + da.dz[j] * u.dz[j] + da.dt[j] * u.dt[j]) * q +
        (da.drr[j] * u.drr[j] + da.dzz[j] * u.dzz[j]) * q +
        (da.drr[j] * u.dr[j] * u.dr[j] + da.dzz[j] * u.dz[j] * u.dz[j]) * r3;
    }
    return du;
  }

  private softplusJetBackward(u: Jet6, da: Jet6): Jet6 {
    const du = allocJet6(1);
    const y = u.v[0];
    const sig = 1.0 / (1.0 + Math.exp(-y));
    const sig2 = sig * (1.0 - sig);
    const sig3 = sig2 * (1.0 - 2.0 * sig);
    du.drr[0] = da.drr[0] * sig;
    du.dzz[0] = da.dzz[0] * sig;
    du.dr[0] = da.dr[0] * sig + da.drr[0] * (2.0 * sig2 * u.dr[0]);
    du.dz[0] = da.dz[0] * sig + da.dzz[0] * (2.0 * sig2 * u.dz[0]);
    du.dt[0] = da.dt[0] * sig;
    du.v[0] =
      da.v[0] * sig +
      (da.dr[0] * u.dr[0] + da.dz[0] * u.dz[0] + da.dt[0] * u.dt[0]) * sig2 +
      (da.drr[0] * u.drr[0] + da.dzz[0] * u.dzz[0]) * sig2 +
      (da.drr[0] * u.dr[0] * u.dr[0] + da.dzz[0] * u.dz[0] * u.dz[0]) * sig3;
    return du;
  }

  private farEnvelopeJetBackward(
    dh: Jet6,
    ur: { u: number; du: number; d2u: number },
    vz: { u: number; du: number; d2u: number }
  ): Jet6 {
    const er = 1.0 - ur.u * ur.u;
    const er1 = -2.0 * ur.u * ur.du;
    const er2 = -2.0 * (ur.du * ur.du + ur.u * ur.d2u);
    const ez = 1.0 - vz.u * vz.u;
    const ez1 = -2.0 * vz.u * vz.du;
    const ez2 = -2.0 * (vz.du * vz.du + vz.u * vz.d2u);

    const ds = allocJet6(1);
    ds.drr[0] = ez * er * dh.drr[0];
    ds.dzz[0] = er * ez * dh.dzz[0];
    ds.dr[0] = ez * er * dh.dr[0] + 2.0 * ez * er1 * dh.drr[0];
    ds.dz[0] = er * ez * dh.dz[0] + 2.0 * er * ez1 * dh.dzz[0];
    ds.dt[0] = er * ez * dh.dt[0];
    ds.v[0] =
      er * ez * dh.v[0] +
      ez * er1 * dh.dr[0] +
      er * ez1 * dh.dz[0] +
      ez * er2 * dh.drr[0] +
      er * ez2 * dh.dzz[0];
    return ds;
  }

  /**
   * Accumulate parameter gradients given adjoint `dg` at the output `g` of `forwardWithCache`.
   */
  backwardAccumulate(cache: ReturnType<JetMlp['forwardWithCache']>, dg: Jet6, grads: Float64Array[]) {
    const [gW1, gb1, gW2, gb2, gW3, gb3] = grads;
    const ds = this.farEnvelopeJetBackward(dg, cache.ur, cache.vz);
    const du3 = this.softplusJetBackward(cache.u3, ds);
    const da2 = this.linearJetBackward(this.W3, cache.a2, du3, gW3, gb3, 1, this.hidDim);
    const du2 = this.tanhJetBackward(cache.u2, da2);
    const da1 = this.linearJetBackward(this.W2, cache.a1, du2, gW2, gb2, this.hidDim, this.hidDim);
    const du1 = this.tanhJetBackward(cache.u1, da1);
    this.linearJetBackward(this.W1, cache.h0, du1, gW1, gb1, this.hidDim, this.inDim);
  }

  adamStep(grads: Float64Array[], lr: number) {
    this.stepCount += 1;
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    const b1c = 1.0 - Math.pow(beta1, this.stepCount);
    const b2c = 1.0 - Math.pow(beta2, this.stepCount);
    const params = this.paramArrays();

    // Global gradient norm clipping (max norm = 5.0) for stiff thermal gradients
    let normSq = 0;
    for (let k = 0; k < grads.length; k++) {
      for (let i = 0; i < grads[k].length; i++) normSq += grads[k][i] * grads[k][i];
    }
    const norm = Math.sqrt(normSq);
    const clip = norm > 5.0 ? 5.0 / norm : 1.0;

    for (let k = 0; k < params.length; k++) {
      const p = params[k];
      const g = grads[k];
      const mk = this.m[k];
      const vk = this.v[k];
      for (let i = 0; i < p.length; i++) {
        const gi = g[i] * clip;
        mk[i] = beta1 * mk[i] + (1.0 - beta1) * gi;
        vk[i] = beta2 * vk[i] + (1.0 - beta2) * gi * gi;
        const mHat = mk[i] / b1c;
        const vHat = vk[i] / b2c;
        p[i] -= (lr * mHat) / (Math.sqrt(vHat) + eps);
      }
    }
  }
}

export class SelectiveOxidationPinnEngine {
  readonly cfg: SimulationConfig;
  readonly mlp: JetMlp;
  private dtScale = 1000.0;
  epoch = 0;
  lambdaTop = 8.0;
  lambdaFar = 4.0;
  lambdaOx = 10.0;

  // Collocation points (normalized [0, 1]) + Self-Adaptive pointwise weights
  private intPts: Array<{ r: number; z: number; t: number }> = [];
  private saLogWeights: Float64Array;
  private surfPts: Array<{ r: number; t: number }> = [];
  private axisPts: Array<{ z: number; t: number }> = [];
  private farPts: Array<{ r: number; z: number; t: number }> = [];

  constructor(cfg: SimulationConfig, seed = 2026) {
    this.cfg = cfg;
    const w0Norm = Math.min(0.6, Math.max(0.015, cfg.spotRadiusUm / cfg.rMaxUm));
    const alphaThApprox = 2.0e-5; // m^2/s
    const deltaThUm = Math.sqrt(4.0 * alphaThApprox * Math.max(1e-6, cfg.exposureS)) * 1e6;
    const { alpha: alphaHot, isSurfaceAbsorbed: isSurfHot } = opticalProperties(
      Math.min(1480.0, cfg.tSubK + 550.0),
      cfg.wavelengthNm,
      cfg.orientation
    );
    const optDepthUm = 1e6 / Math.max(1e3, alphaHot);
    const zPhysUm = isSurfHot || alphaHot > 5e5
      ? Math.max(8.0, Math.min(cfg.spotRadiusUm * 1.1, deltaThUm * 0.45))
      : Math.max(6.0, Math.min(cfg.spotRadiusUm * 0.85, optDepthUm * 3.0));
    const zLayerUm = Math.min(cfg.zMaxUm * 0.4, zPhysUm);
    const zScaleFrac = Math.min(0.45, Math.max(0.03, zLayerUm / cfg.zMaxUm));

    // Stretch spot radius w0 -> u ~ 0.25..0.35 and conduction/optical layer zLayer -> v ~ 0.25..0.35
    const gammaR = Math.max(2.0, Math.min(85.0, 0.55 / w0Norm));
    const gammaZ = Math.max(2.5, Math.min(55.0, 0.55 / zScaleFrac));

    // sigT = 0 prevents periodic sin/cos temporal arching while keeping direct t input + physical rise phi(t)
    this.mlp = new JetMlp(12, { r: 0.85, z: 0.85, t: 0.0 }, 32, seed, { gammaR, gammaZ });
    this.dtScale = Math.max(150.0, kirchhoffTheta(T_MELT_SI, cfg.tSubK));

    const rng = createMulberry32(seed + 7);
    const invU = (u: number) => (Math.exp(u * Math.log1p(gammaR)) - 1.0) / gammaR;
    const invV = (v: number) => (Math.exp(v * Math.log1p(gammaZ)) - 1.0) / gammaZ;

    // 256 interior collocation points using 3D R3 low-discrepancy sequence in stretched (u, v, t)
    const nInt = 256;
    const g3 = 1.2207440846057595; // plastic constant
    const aU = 1.0 / g3;
    const aV = 1.0 / (g3 * g3);
    const aT = 1.0 / (g3 * g3 * g3);
    const rawInt: Array<{ r: number; z: number; t: number }> = [];
    for (let i = 0; i < nInt; i++) {
      const qU = ((i + 1) * aU) % 1;
      const qV = ((i + 1) * aV) % 1;
      const qT = ((i + 1) * aT) % 1;
      const inPlume = i % 2 === 0;
      const u = inPlume ? 0.62 * qU : qU;
      const v = inPlume ? 0.62 * qV : qV;
      rawInt.push({
        r: Math.min(0.985, Math.max(0.001, invU(u))),
        z: Math.min(0.985, Math.max(0.001, invV(v))),
        t: Math.min(0.995, Math.max(0.02, qT)),
      });
    }
    rawInt.sort((a, b) => a.t - b.t);
    this.intPts = rawInt;
    this.saLogWeights = new Float64Array(nInt).fill(0.0);

    // 80 top surface points (z = 0): stratified 10 radii x 7 time levels in plume + outer points
    // Ensures laser center ALWAYS constrains BC all the way to t = 1.0
    const nRCore = 10;
    const nTCore = 7;
    for (let ir = 0; ir < nRCore; ir++) {
      const u = (ir / (nRCore - 1)) * 0.55;
      const r = Math.min(0.985, invU(u));
      for (let it = 0; it < nTCore; it++) {
        const t = 0.08 + (it / (nTCore - 1)) * 0.91;
        this.surfPts.push({ r, t });
      }
    }
    for (let i = 0; i < 14; i++) {
      const u = 0.58 + ((i + 0.5) / 14) * 0.40;
      const t = 0.15 + ((i * 0.6180339887) % 1) * 0.84;
      this.surfPts.push({ r: Math.min(0.985, invU(u)), t });
    }

    // 20 centerline axis points (r = 0) enforcing dT/dr = 0
    for (let i = 0; i < 20; i++) {
      const v = ((i + 0.25) / 20) * 0.88;
      this.axisPts.push({ z: invV(v), t: 0.05 + ((i * 0.6180339887) % 1) * 0.94 });
    }

    // 32 far-field Dirichlet points (r = 1 or z = 1)
    for (let i = 0; i < 32; i++) {
      const isR = i % 2 === 0;
      this.farPts.push({
        r: isR ? 1.0 : invU(rng()),
        z: isR ? invV(rng()) : 1.0,
        t: rng(),
      });
    }
  }

  cloneForContinuation(newCfg: SimulationConfig): SelectiveOxidationPinnEngine {
    const next = new SelectiveOxidationPinnEngine(newCfg);
    next.mlp.copyWeightsFrom(this.mlp);
    next.lambdaTop = this.lambdaTop;
    next.lambdaFar = this.lambdaFar;
    return next;
  }

  private riseBeta(): number {
    // Dimensionless thermal diffusion Fourier number Fo = alpha_th * t_exp / w0^2
    const w0M = Math.max(1e-6, this.cfg.spotRadiusUm * 1e-6);
    const fo = (2.0e-5 * Math.max(1e-7, this.cfg.exposureS)) / (w0M * w0M);
    return Math.min(18.0, Math.max(4.0, 2.5 + 0.6 * fo));
  }

  /**
   * Predicts T(r_um, z_um, t_s) [K] via exact inverse Kirchhoff potential with hard IC T(r,z,0) = T_sub.
   */
  predictTemperatureK(rUm: number, zUm: number, tS: number): number {
    const rN = Math.min(1, Math.max(0, rUm / this.cfg.rMaxUm));
    const zN = Math.min(1, Math.max(0, zUm / this.cfg.zMaxUm));
    const tN = Math.min(1, Math.max(0, tS / this.cfg.exposureS));
    const phi = 1.0 - Math.exp(-this.riseBeta() * tN);
    const { g } = this.mlp.forwardWithCache(rN, zN, tN);
    const theta = phi * this.dtScale * g.v[0];
    const T = invKirchhoffTheta(theta, this.cfg.tSubK);
    const maxCap = this.cfg.enableEnthalpyMelt ? 2600.0 : T_MELT_SI;
    return Math.min(maxCap, Math.max(250.0, T));
  }

  /**
   * Computes coupled surface oxide thickness profile x_ox(r_um, tEndS) [nm] driven by
   * the PINN's own predicted surface temperature trajectory T_theta(r, 0, t).
   */
  predictOxideProfileNm(
    rValuesUm: number[],
    nTimeSteps = 32,
    tEndS = this.cfg.exposureS
  ): number[] {
    const clampedEnd = Math.min(this.cfg.exposureS, Math.max(0, tEndS));
    if (clampedEnd <= 0) {
      return rValuesUm.map(() => this.cfg.xNativeNm);
    }
    const steps = Math.max(4, nTimeSteps);
    const dt = clampedEnd / steps;
    const w0M = this.cfg.spotRadiusUm * 1e-6;
    const I0 = (2.0 * this.cfg.powerW) / (Math.PI * w0M * w0M);

    return rValuesUm.map((rUm) => {
      const rM = rUm * 1e-6;
      const iSurf = I0 * Math.exp((-2.0 * rM * rM) / (w0M * w0M));
      let xOx = this.cfg.xNativeNm;
      for (let s = 0; s < steps; s++) {
        const tMid = (s + 0.5) * dt;
        const Ts = this.predictTemperatureK(rUm, 0, tMid);
        const rate = oxidationRateNmPerS({
          Tsurface: Ts,
          xOxNm: xOx,
          iSurfaceWm2: iSurf,
          wavelengthNm: this.cfg.wavelengthNm,
          pO2Atm: this.cfg.pO2Atm,
          orientation: this.cfg.orientation,
          enableMassoud: this.cfg.enableMassoud,
          enablePhotonic: this.cfg.enablePhotonic,
          pH2OAtm: this.cfg.pH2OAtm,
          pulseMode: this.cfg.pulseMode,
          pulseDurationNs: this.cfg.pulseDurationNs,
          pulseRepKhz: this.cfg.pulseRepKhz,
          enableEnthalpyMelt: this.cfg.enableEnthalpyMelt,
        });
        xOx += dt * rate;
      }
      return xOx;
    });
  }

  /**
   * Integrates PINN center temperature T(0,0,t) and coupled oxide thickness x_ox(0,t) along time array tSamplesS.
   */
  predictCenterTimeSeries(tSamplesS: number[]): { tempK: number[]; oxideNm: number[] } {
    const w0M = this.cfg.spotRadiusUm * 1e-6;
    const I0 = (2.0 * this.cfg.powerW) / (Math.PI * w0M * w0M);
    const tempK: number[] = [];
    const oxideNm: number[] = [];
    let xOx = this.cfg.xNativeNm;

    for (let idx = 0; idx < tSamplesS.length; idx++) {
      const t = tSamplesS[idx];
      if (idx > 0) {
        const dt = Math.max(0, t - tSamplesS[idx - 1]);
        const tMid = 0.5 * (t + tSamplesS[idx - 1]);
        const TsMid = this.predictTemperatureK(0, 0, tMid);
        const rate = oxidationRateNmPerS({
          Tsurface: TsMid,
          xOxNm: xOx,
          iSurfaceWm2: I0,
          wavelengthNm: this.cfg.wavelengthNm,
          pO2Atm: this.cfg.pO2Atm,
          orientation: this.cfg.orientation,
          enableMassoud: this.cfg.enableMassoud,
          enablePhotonic: this.cfg.enablePhotonic,
          pH2OAtm: this.cfg.pH2OAtm,
          pulseMode: this.cfg.pulseMode,
          pulseDurationNs: this.cfg.pulseDurationNs,
          pulseRepKhz: this.cfg.pulseRepKhz,
          enableEnthalpyMelt: this.cfg.enableEnthalpyMelt,
        });
        xOx += dt * rate;
      }
      tempK.push(this.predictTemperatureK(0, 0, t));
      oxideNm.push(xOx);
    }
    return { tempK, oxideNm };
  }

  /**
   * Evaluates PDE + BC loss and exact parameter gradients (separated for LRA norm inspection).
   */
  evaluateStepLosses(options: PinnTrainingOptions) {
    const cfg = this.cfg;
    const rMaxM = cfg.rMaxUm * 1e-6;
    const zMaxM = cfg.zMaxUm * 1e-6;
    const w0M = cfg.spotRadiusUm * 1e-6;
    const tMaxS = cfg.exposureS;
    const I0 = (2.0 * cfg.powerW) / (Math.PI * w0M * w0M);
    const { alpha: alphaRef, reflectivity: reflRef, isSurfaceAbsorbed } = opticalProperties(
      cfg.tSubK,
      cfg.wavelengthNm,
      cfg.orientation
    );
    // Asymptotic thin optical skin equivalence: when optical penetration 1/alpha < 2 um (<< w0),
    // treat absorbed fluence as surface boundary flux -k dT/dz = (1-R)*I(r) to match Bäuerle/FDM integral.
    const useSkinFlux = isSurfaceAbsorbed || alphaRef > 5e5;
    const kSub = kSilicon(cfg.tSubK);
    const { alpha: alphaMid } = opticalProperties(
      Math.min(1380.0, cfg.tSubK + 480.0),
      cfg.wavelengthNm,
      cfg.orientation
    );
    const qScale = useSkinFlux
      ? Math.max(1e10, (kSub * this.dtScale) / (w0M * w0M))
      : Math.max(1e10, 0.35 * (1.0 - reflRef) * I0 * Math.max(alphaMid, 5e4));
    const beta = this.riseBeta();

    const useHomotopy =
      !useSkinFlux &&
      cfg.wavelengthNm >= 5000 &&
      (options.enableHomotopyInit ?? options.weightingMode === 'adaptive') &&
      this.epoch <= 52;
    const sHom = useHomotopy ? Math.min(1.0, Math.max(0.0, (this.epoch - 38) / 14.0)) : 1.0;
    const meltEnabled = Boolean(cfg.enableEnthalpyMelt);
    const fOxPhononBase = cfg.enableOxidePhononAbs
      ? siO2IRPhononFraction(cfg.xNativeNm + 1.0, cfg.wavelengthNm)
      : 0;

    // 1) Interior PDE residual evaluation grouped into 8 causal time bins
    // Kirchhoff transform Theta(T): div(k(T) grad T) = kSub * laplacian(Theta) (linear!)
    // rho * cp(T) * dT/dt = rho * cp(T) * (kSub / k(T)) * dTheta/dt
    const nBins = 8;
    const binResSqSum = new Float64Array(nBins);
    const binCounts = new Int32Array(nBins);
    const cachedInt: Array<{
      cache: ReturnType<JetMlp['forwardWithCache']>;
      phi: number;
      phiPrime: number;
      res: number;
      dRes_dTheta: number;
      dRes_dThR: number;
      dRes_dThZ: number;
      dRes_dThT: number;
      dRes_dThRR: number;
      dRes_dThZZ: number;
      bin: number;
    }> = [];

    for (let i = 0; i < this.intPts.length; i++) {
      const { r, z, t } = this.intPts[i];
      const cache = this.mlp.forwardWithCache(r, z, t);
      const g = cache.g;

      const expBt = Math.exp(-beta * t);
      const phi = 1.0 - expBt;
      const phiPrime = beta * expBt;

      // Hard IC: Theta = phi(t) * S * g(r, z, t)
      const S = this.dtScale;
      const theta = phi * S * g.v[0];
      const dTh_dr = (phi * S * g.dr[0]) / rMaxM;
      const dTh_dt = (S * (phiPrime * g.v[0] + phi * g.dt[0])) / tMaxS;
      const d2Th_dr2 = (phi * S * g.drr[0]) / (rMaxM * rMaxM);
      const d2Th_dz2 = (phi * S * g.dzz[0]) / (zMaxM * zMaxM);

      const rPhys = Math.max(1e-7, r * rMaxM);
      const zPhys = z * zMaxM;

      const localQScale = Math.max(
        1e9,
        (kSub * S) / (w0M * w0M + 0.35 * rPhys * rPhys + 0.35 * zPhys * zPhys)
      );

      const T = invKirchhoffTheta(theta, cfg.tSubK);
      const k = kSilicon(T);
      const cp = cpSiliconEffective(T, meltEnabled);
      const lapTheta = d2Th_dr2 + dTh_dr / rPhys + d2Th_dz2;

      const evalResAtTheta = (thVal: number) => {
        const Tv = invKirchhoffTheta(thVal, cfg.tSubK);
        const kV = kSilicon(Tv);
        const cpV = cpSiliconEffective(Tv, meltEnabled);
        const dTdtV = (kSub / kV) * dTh_dt;
        const optV = opticalProperties(Tv, cfg.wavelengthNm, cfg.orientation, meltEnabled);
        const qVolV = useSkinFlux
          ? 0
          : sHom *
            (1.0 - optV.reflectivity) *
            (1.0 - fOxPhononBase) *
            I0 *
            optV.alpha *
            Math.exp((-2.0 * rPhys * rPhys) / (w0M * w0M) - optV.alpha * zPhys);
        return (RHO_SI * cpV * dTdtV - kSub * lapTheta - qVolV) / localQScale;
      };

      const res = evalResAtTheta(theta);
      const epsTh = 1e-3;
      const dRes_dTheta = (evalResAtTheta(theta + epsTh) - evalResAtTheta(theta - epsTh)) / (2.0 * epsTh);

      const dRes_dThT = (RHO_SI * cp * (kSub / k)) / localQScale;
      const dRes_dThRR = -kSub / localQScale;
      const dRes_dThZZ = -kSub / localQScale;
      const dRes_dThR = -(kSub / rPhys) / localQScale;
      const dRes_dThZ = 0;

      const bin = Math.min(nBins - 1, Math.floor(t * nBins));
      const saM = options.enableSelfAdaptive ? 1.0 + 0.5 * Math.tanh(this.saLogWeights[i]) : 1.0;
      binResSqSum[bin] += saM * res * res;
      binCounts[bin] += 1;
      cachedInt.push({
        cache,
        phi,
        phiPrime,
        res,
        dRes_dTheta,
        dRes_dThR,
        dRes_dThZ,
        dRes_dThT,
        dRes_dThRR,
        dRes_dThZZ,
        bin,
      });
    }

    const wBins = new Float64Array(nBins).fill(1.0);
    let prevCum = 0;
    let pdeLoss = 0;
    for (let b = 0; b < nBins; b++) {
      const binMean = binCounts[b] > 0 ? binResSqSum[b] / binCounts[b] : 0;
      if (options.enableCausal) {
        wBins[b] = Math.exp(-options.epsCausal * prevCum);
      }
      prevCum += binMean;
      pdeLoss += (wBins[b] * binMean) / nBins;
    }

    const meanCausalWeight = wBins.reduce((acc, v) => acc + v, 0) / nBins;

    const gradsPde = this.mlp.zeroGrads();
    for (let i = 0; i < cachedInt.length; i++) {
      const item = cachedInt[i];
      const binScale = wBins[item.bin] / Math.max(1, binCounts[item.bin]) / nBins;
      const saM = options.enableSelfAdaptive ? 1.0 + 0.5 * Math.tanh(this.saLogWeights[i]) : 1.0;
      const dL_dRes = 2.0 * item.res * binScale * saM;

      if (options.enableSelfAdaptive) {
        const dSa = 0.5 * (1.0 - Math.pow(Math.tanh(this.saLogWeights[i]), 2));
        this.saLogWeights[i] = Math.min(2.5, Math.max(-1.0, this.saLogWeights[i] + 0.06 * item.res * item.res * dSa));
      }

      const phi = item.phi;
      const S = this.dtScale;
      const dg = allocJet6(1);
      dg.v[0] =
        dL_dRes * (item.dRes_dTheta * phi * S + (item.dRes_dThT * item.phiPrime * S) / tMaxS);
      dg.dr[0] = dL_dRes * ((item.dRes_dThR * phi * S) / rMaxM);
      dg.dz[0] = dL_dRes * ((item.dRes_dThZ * phi * S) / zMaxM);
      dg.dt[0] = dL_dRes * ((item.dRes_dThT * phi * S) / tMaxS);
      dg.drr[0] = dL_dRes * ((item.dRes_dThRR * phi * S) / (rMaxM * rMaxM));
      dg.dzz[0] = dL_dRes * ((item.dRes_dThZZ * phi * S) / (zMaxM * zMaxM));

      this.mlp.backwardAccumulate(item.cache, dg, gradsPde);
    }

    // 2) Top surface BC (z = 0): -kSub * dTheta/dz = q_in_skin - q_rad_conv
    const gradsTop = this.mlp.zeroGrads();
    let bcTopLoss = 0;
    const fluxScale = useSkinFlux
      ? Math.max(1e5, 0.5 * (1.0 - reflRef) * I0)
      : Math.max(1e5, (kSub * this.dtScale) / w0M);
    const nSurf = this.surfPts.length;
    for (let i = 0; i < nSurf; i++) {
      const { r, t } = this.surfPts[i];
      const phi = 1.0 - Math.exp(-beta * t);
      const cache = this.mlp.forwardWithCache(r, 0.0, t);
      const g = cache.g;
      const S = this.dtScale;
      const theta = phi * S * g.v[0];
      const dTh_dz = (phi * S * g.dz[0]) / zMaxM;
      const rPhys = r * rMaxM;
      const iSurf = I0 * Math.exp((-2.0 * rPhys * rPhys) / (w0M * w0M));

      const evalBcAtTheta = (thVal: number) => {
        const Tval = invKirchhoffTheta(thVal, cfg.tSubK);
        const { reflectivity: rV } = opticalProperties(Tval, cfg.wavelengthNm, cfg.orientation, meltEnabled);
        const qInV = useSkinFlux
          ? (1.0 - rV) * iSurf
          : (1.0 - rV) * iSurf * (fOxPhononBase + (1.0 - sHom) * (1.0 - fOxPhononBase));
        const qLossV =
          cfg.hConv * (Tval - 300.0) +
          EPSILON_SI * SIGMA_SB * (Math.pow(Tval, 4) - Math.pow(300.0, 4));
        return (-kSub * dTh_dz - qInV + qLossV) / fluxScale;
      };

      const resBc = evalBcAtTheta(theta);
      bcTopLoss += (resBc * resBc) / nSurf;

      const dL_dRes = (2.0 * resBc) / nSurf;
      const dRes_dThZ = -kSub / fluxScale;
      const epsTh = 1e-3;
      const dRes_dTheta = (evalBcAtTheta(theta + epsTh) - evalBcAtTheta(theta - epsTh)) / (2.0 * epsTh);
      const dg = allocJet6(1);
      dg.v[0] = dL_dRes * dRes_dTheta * phi * S;
      dg.dz[0] = dL_dRes * ((dRes_dThZ * phi * S) / zMaxM);
      this.mlp.backwardAccumulate(cache, dg, gradsTop);
    }

    // 2b) Axisymmetric centerline Neumann symmetry (r = 0): dg/dr = 0
    const nAxis = this.axisPts.length;
    for (let i = 0; i < nAxis; i++) {
      const { z, t } = this.axisPts[i];
      const phi = 1.0 - Math.exp(-beta * t);
      const cache = this.mlp.forwardWithCache(0.0, z, t);
      const resAx = phi * cache.g.dr[0];
      bcTopLoss += (0.25 * resAx * resAx) / nAxis;
      const dg = allocJet6(1);
      dg.dr[0] = (0.5 * resAx * phi) / nAxis;
      this.mlp.backwardAccumulate(cache, dg, gradsTop);
    }

    // 3) Far-field Dirichlet BC (r=1 or z=1): T = T_sub -> g = 0
    const gradsFar = this.mlp.zeroGrads();
    let bcFarLoss = 0;
    const nFar = this.farPts.length;
    for (let i = 0; i < nFar; i++) {
      const { r, z, t } = this.farPts[i];
      const phi = 1.0 - Math.exp(-beta * t);
      const cache = this.mlp.forwardWithCache(r, z, t);
      const resFar = phi * cache.g.v[0];
      bcFarLoss += (resFar * resFar) / nFar;

      const dg = allocJet6(1);
      dg.v[0] = (2.0 * resFar * phi) / nFar;
      this.mlp.backwardAccumulate(cache, dg, gradsFar);
    }

    return {
      pdeLoss,
      bcTopLoss,
      bcFarLoss,
      meanCausalWeight,
      gradsPde,
      gradsTop,
      gradsFar,
    };
  }

  /**
   * Executes `steps` Adam training epochs and returns latest training telemetry.
   */
  trainSteps(steps: number, options: PinnTrainingOptions, refSolution?: PdeReferenceSolution): PinnMetricsPoint {
    let lastPde = 0;
    let lastTop = 0;
    let lastFar = 0;
    let lastCausal = 1;

    for (let s = 0; s < steps; s++) {
      this.epoch += 1;
      const res = this.evaluateStepLosses(options);
      lastPde = res.pdeLoss;
      lastTop = res.bcTopLoss;
      lastFar = res.bcFarLoss;
      lastCausal = res.meanCausalWeight;

      if (options.weightingMode === 'adaptive' && options.enableLra && this.epoch % 5 === 1) {
        // Wang, Teng & Perdikaris (2021) LRA gradient balancing
        let maxPde = 0;
        let sumTop = 0;
        let cntTop = 0;
        let sumFar = 0;
        let cntFar = 0;
        for (let k = 0; k < res.gradsPde.length; k++) {
          for (let i = 0; i < res.gradsPde[k].length; i++) {
            const ap = Math.abs(res.gradsPde[k][i]);
            if (ap > maxPde) maxPde = ap;
            sumTop += Math.abs(res.gradsTop[k][i]);
            cntTop++;
            sumFar += Math.abs(res.gradsFar[k][i]);
            cntFar++;
          }
        }
        const lamTopHat = Math.min(6.0, maxPde / (sumTop / Math.max(1, cntTop) + 1e-12));
        const lamFarHat = Math.min(6.0, maxPde / (sumFar / Math.max(1, cntFar) + 1e-12));
        this.lambdaTop = 0.85 * this.lambdaTop + 0.15 * Math.max(1.0, lamTopHat);
        this.lambdaFar = 0.85 * this.lambdaFar + 0.15 * Math.max(1.0, lamFarHat);
      } else if (options.weightingMode === 'uniform') {
        this.lambdaTop = 1.0;
        this.lambdaFar = 1.0;
      }

      const combinedGrads = this.mlp.zeroGrads();
      for (let k = 0; k < combinedGrads.length; k++) {
        for (let i = 0; i < combinedGrads[k].length; i++) {
          combinedGrads[k][i] =
            res.gradsPde[k][i] +
            this.lambdaTop * res.gradsTop[k][i] +
            this.lambdaFar * res.gradsFar[k][i];
        }
      }

      this.mlp.adamStep(combinedGrads, options.learningRate);
    }

    // Real L2 validation against the Reference PDE solver (if supplied)
    let l2TempErrorPct = 0;
    let oxideRmseNm = 0;
    if (refSolution) {
      let errSq = 0;
      let refSq = 0;
      const stepR = Math.max(1, Math.floor(refSolution.nr / 12));
      const stepZ = Math.max(1, Math.floor(refSolution.nz / 10));
      for (let j = 0; j < refSolution.nz; j += stepZ) {
        for (let i = 0; i < refSolution.nr; i += stepR) {
          const tRef = refSolution.finalTempK[j * refSolution.nr + i];
          const tPred = this.predictTemperatureK(
            refSolution.rUm[i],
            refSolution.zUm[j],
            this.cfg.exposureS
          );
          const d = tPred - tRef;
          errSq += d * d;
          refSq += tRef * tRef;
        }
      }
      l2TempErrorPct = 100.0 * Math.sqrt(errSq / Math.max(1e-9, refSq));

      const sampleR = refSolution.rUm.filter((_, idx) => idx % 3 === 0);
      const predOx = this.predictOxideProfileNm(sampleR, 20);
      let oxSq = 0;
      sampleR.forEach((_, k) => {
        const refOx = refSolution.oxideThicknessFinalNm[k * 3];
        const d = predOx[k] - refOx;
        oxSq += d * d;
      });
      oxideRmseNm = Math.sqrt(oxSq / sampleR.length);
    }

    const totalLoss = lastPde + this.lambdaTop * lastTop + this.lambdaFar * lastFar;
    return {
      epoch: this.epoch,
      totalLoss,
      pdeLoss: lastPde,
      bcTopLoss: lastTop,
      bcFarLoss: lastFar,
      oxLoss: oxideRmseNm,
      lambdaTop: this.lambdaTop,
      lambdaFar: this.lambdaFar,
      lambdaOx: this.lambdaOx,
      meanCausalWeight: lastCausal,
      l2TempErrorPct,
      oxideRmseNm,
    };
  }
}
