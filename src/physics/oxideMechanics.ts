import { CrystalOrientation, SimulationConfig } from './siliconPhysics';

export interface OxideMechanicsGridResult {
  nx: number;
  ny: number;
  domainHalfUm: number;
  /** Surface temperature gradient magnitude |nabla T| [K/um] on nx*ny grid */
  gradMagKPerUm: Float64Array;
  /** Signed Laplacian nabla^2 T [K/um^2] driving thermal bending moment */
  laplacianKPerUm2: Float64Array;
  /** Trial elastic Von Mises equivalent stress [GPa] prior to yield */
  trialStressGpa: Float64Array;
  /** Elastic-plastic return-mapped Von Mises stress [GPa] */
  vonMisesGpa: Float64Array;
  /** Interfacial gradient shear stress tau_int [GPa] */
  interfacialShearGpa: Float64Array;
  /** Equivalent plastic strain epsilon_p [dimensionless, e.g. 0.002 = 0.2%] */
  plasticStrain: Float64Array;
  /** Total equivalent strain (elastic + plastic) */
  totalStrain: Float64Array;
  /** Temperature-dependent local yield stress sigma_y(T) [GPa] */
  yieldStrengthGpa: Float64Array;
  /** Local out-of-plane thermoelastic-plastic deflection w_z [nm] */
  deflectionNm: Float64Array;
  /** Binary/fractional plastic regime flag (1 if yielded, 0 if pure elastic) */
  isPlasticMask: Uint8Array;

  // Summary KPIs across the wafer
  maxGradKPerUm: number;
  maxTrialStressGpa: number;
  maxVonMisesGpa: number;
  maxShearGpa: number;
  maxPlasticStrainPct: number;
  maxTotalStrainPct: number;
  maxDeflectionNm: number;
  minYieldStrengthGpa: number;
  plasticYieldAreaPct: number;
  fractureSafetyFactor: number;
  regimeClassification: 'pure_elastic' | 'localized_micro_yield' | 'extensive_plastic_flow';

  /** Center-row (y ≈ 0) slice extracted for fast line plotting */
  centerSlice: {
    xUm: number[];
    tempK: number[];
    gradKPerUm: number[];
    trialStressGpa: number[];
    vonMisesGpa: number[];
    yieldStrengthGpa: number[];
    plasticStrainPct: number[];
    deflectionNm: number[];
  };

  /** Theoretical constitutive stress-strain curve sampled at representative T_peak */
  constitutiveCurve: Array<{
    strainPct: number;
    stressGpa: number;
    elasticRefGpa: number;
  }>;
  representativePeakTempK: number;
  representativeYieldGpa: number;
  representativeModulusGpa: number;
  peakNodeState: {
    strainPct: number;
    stressGpa: number;
    isYielded: boolean;
  };
}

export interface RadialMechanicsProfile {
  rUm: number[];
  gradKPerUm: number[];
  vonMisesGpa: number[];
  trialStressGpa: number[];
  plasticStrainPct: number[];
  yieldStrengthGpa: number[];
  deflectionNm: number[];
  maxGradKPerUm: number;
  maxVonMisesGpa: number;
  maxPlasticStrainPct: number;
  maxDeflectionNm: number;
  plasticFractionPct: number;
}

/**
 * Temperature-dependent elastic modulus of thermally grown amorphous SiO2 [GPa].
 */
export function oxideYoungsModulusGPa(TK: number): number {
  const T = Math.min(1800, Math.max(290, TK));
  return 72.0 * Math.max(0.62, 1.0 - 1.4e-4 * (T - 300.0));
}

/**
 * Temperature-dependent yield strength sigma_y(T) [GPa] capturing Kao-McVittie-Nix
 * viscoelastic-viscoplastic softening of SiO2 above T_glass ~ 1230 K.
 */
export function oxideYieldStrengthGPa(
  TK: number,
  orientation: CrystalOrientation = '100'
): number {
  const T = Math.min(1900, Math.max(290, TK));
  const baseYield = orientation === 'poly_topcon' ? 0.96 : 1.12;
  if (T <= 650) return baseYield;
  const soft1 = Math.min(1.0, (T - 650.0) / 580.0);
  const aboveGlass = Math.max(0.0, T - 1230.0) / 450.0;
  const factor = Math.max(0.08, (1.0 - 0.56 * soft1) * Math.exp(-1.15 * aboveGlass));
  return baseYield * factor;
}

/**
 * Integrated differential thermal mismatch strain between Si substrate and SiO2 film:
 * alpha_Si(T) ~ 2.6e-6 + 1.8e-9*(T-300), alpha_SiO2 ~ 0.55e-6 [/K].
 * Viscous flow above T_glass ~ 1230 K partially relaxes additional thermal strain.
 */
export function thermalMismatchStrain(TK: number, tSubK: number): number {
  const dT = Math.max(0, TK - tSubK);
  if (dT <= 0) return 0;
  const tMid = 0.5 * (TK + tSubK);
  const alphaSi = 2.6e-6 + 1.8e-9 * Math.max(0, tMid - 300.0);
  const alphaOx = 0.55e-6;
  const dAlpha = Math.max(1.2e-6, alphaSi - alphaOx);
  const effDeltaT =
    TK <= 1230
      ? dT
      : Math.max(0, 1230.0 - tSubK) + 0.28 * (TK - Math.max(1230.0, tSubK));
  return dAlpha * effDeltaT;
}

/**
 * Evaluates a single material point using J2 Von Mises return-mapping plasticity
 * driven by thermal mismatch strain and lateral temperature gradient shear-lag.
 */
export function evaluateElasticPlasticPoint(params: {
  TK: number;
  tSubK: number;
  gradMagKPerUm: number;
  oxideNm: number;
  orientation: CrystalOrientation;
}): {
  biaxialGpa: number;
  shearGpa: number;
  trialGpa: number;
  vonMisesGpa: number;
  yieldGpa: number;
  plasticStrain: number;
  totalStrain: number;
  isYielded: boolean;
} {
  const { TK, tSubK, gradMagKPerUm, oxideNm, orientation } = params;
  const nuOx = 0.17;
  const Eox = oxideYoungsModulusGPa(TK);
  const Mox = Eox / (1.0 - nuOx);
  const Gox = Eox / (2.0 * (1.0 + nuOx));
  const Hp = 0.18 * Eox; // Linear isotropic hardening tangent modulus [GPa]

  const epsTh = thermalMismatchStrain(TK, tSubK);
  const biaxialGpa = Mox * epsTh;

  // Suhir / Blech interfacial shear-lag driven by lateral surface gradient |nabla T|
  const hOxUm = Math.max(0.001, oxideNm * 1e-3);
  const lShearUm = Math.min(35.0, Math.max(4.5, Math.sqrt(hOxUm * 320.0)));
  const dAlpha = Math.max(1.2e-6, 2.6e-6 + 1.8e-9 * Math.max(0, TK - 300.0) - 0.55e-6);
  const shearGpa = Mox * dAlpha * lShearUm * Math.max(0, gradMagKPerUm);

  const trialGpa = Math.sqrt(biaxialGpa * biaxialGpa + 3.0 * shearGpa * shearGpa);
  const yieldGpa = oxideYieldStrengthGPa(TK, orientation);

  if (trialGpa <= yieldGpa) {
    return {
      biaxialGpa,
      shearGpa,
      trialGpa,
      vonMisesGpa: trialGpa,
      yieldGpa,
      plasticStrain: 0,
      totalStrain: trialGpa / Eox,
      isYielded: false,
    };
  }

  // Classic radial return mapping for J2 plasticity
  const dEpsP = (trialGpa - yieldGpa) / (3.0 * Gox + Hp);
  const vonMisesGpa = Math.max(yieldGpa, trialGpa - 3.0 * Gox * dEpsP);
  const elasticStrain = vonMisesGpa / Eox;
  return {
    biaxialGpa,
    shearGpa,
    trialGpa,
    vonMisesGpa,
    yieldGpa,
    plasticStrain: dEpsP,
    totalStrain: elasticStrain + dEpsP,
    isYielded: true,
  };
}

/**
 * Full 2D surface mechanical stress & elastic-plastic deformation field solver
 * from 3D/2D surface temperature T(x,y) and oxide thickness x_ox(x,y).
 */
export function analyzeOxideMechanics2D(params: {
  xUm: number[];
  yUm: number[];
  surfaceTempK: Float64Array;
  oxideNm: Float64Array;
  simCfg: SimulationConfig;
}): OxideMechanicsGridResult {
  const { xUm, yUm, surfaceTempK, oxideNm, simCfg } = params;
  const nx = xUm.length;
  const ny = yUm.length;
  const n = nx * ny;
  const domainHalfUm = Math.max(Math.abs(xUm[0] ?? 180), Math.abs(xUm[nx - 1] ?? 180));

  const gradMagKPerUm = new Float64Array(n);
  const laplacianKPerUm2 = new Float64Array(n);
  const trialStressGpa = new Float64Array(n);
  const vonMisesGpa = new Float64Array(n);
  const interfacialShearGpa = new Float64Array(n);
  const plasticStrain = new Float64Array(n);
  const totalStrain = new Float64Array(n);
  const yieldStrengthGpa = new Float64Array(n);
  const deflectionNm = new Float64Array(n);
  const isPlasticMask = new Uint8Array(n);

  let maxGradKPerUm = 0;
  let maxTrialStressGpa = 0;
  let maxVonMisesGpa = 0;
  let maxShearGpa = 0;
  let maxPlasticStrain = 0;
  let maxTotalStrain = 0;
  let maxDeflectionNm = 0;
  let minYieldStrengthGpa = Infinity;
  let yieldCount = 0;
  let peakTempNodeIdx = 0;
  let peakTempVal = -Infinity;

  const dxDefault = nx > 1 ? Math.abs(xUm[1] - xUm[0]) : 10;
  const dyDefault = ny > 1 ? Math.abs(yUm[1] - yUm[0]) : 10;

  for (let j = 0; j < ny; j++) {
    const jm = Math.max(0, j - 1);
    const jp = Math.min(ny - 1, j + 1);
    const dySpan = Math.max(1e-6, Math.abs(yUm[jp] - yUm[jm]) || dyDefault);
    const dySingle = dyDefault;

    for (let i = 0; i < nx; i++) {
      const im = Math.max(0, i - 1);
      const ip = Math.min(nx - 1, i + 1);
      const dxSpan = Math.max(1e-6, Math.abs(xUm[ip] - xUm[im]) || dxDefault);
      const dxSingle = dxDefault;

      const idx = j * nx + i;
      const Tc = surfaceTempK[idx];
      if (Tc > peakTempVal) {
        peakTempVal = Tc;
        peakTempNodeIdx = idx;
      }

      const txm = surfaceTempK[j * nx + im];
      const txp = surfaceTempK[j * nx + ip];
      const tym = surfaceTempK[jm * nx + i];
      const typ = surfaceTempK[jp * nx + i];

      const gx = (txp - txm) / dxSpan;
      const gy = (typ - tym) / dySpan;
      const gradMag = Math.hypot(gx, gy);
      const lap =
        (txp - 2.0 * Tc + txm) / (dxSingle * dxSingle) +
        (typ - 2.0 * Tc + tym) / (dySingle * dySingle);

      gradMagKPerUm[idx] = gradMag;
      laplacianKPerUm2[idx] = lap;

      const pt = evaluateElasticPlasticPoint({
        TK: Tc,
        tSubK: simCfg.tSubK,
        gradMagKPerUm: gradMag,
        oxideNm: oxideNm[idx],
        orientation: simCfg.orientation,
      });

      trialStressGpa[idx] = pt.trialGpa;
      vonMisesGpa[idx] = pt.vonMisesGpa;
      interfacialShearGpa[idx] = pt.shearGpa;
      plasticStrain[idx] = pt.plasticStrain;
      totalStrain[idx] = pt.totalStrain;
      yieldStrengthGpa[idx] = pt.yieldGpa;
      isPlasticMask[idx] = pt.isYielded ? 1 : 0;

      // Out-of-plane thermoelastic-plastic dome/bowl warpage w_z [nm] (modified Stoney curvature)
      const EsiGPa = 169.0;
      const hSubUm = 50.0;
      const hOxUm = Math.max(0.002, oxideNm[idx] * 1e-3);
      const stoneyScale = (6.0 * pt.vonMisesGpa * hOxUm) / (EsiGPa * hSubUm * hSubUm);
      // Integrated quadratic deflection over characteristic thermal radius + plastic bulge
      const charRadiusUm = Math.max(simCfg.spotRadiusUm * 1.4, 25.0);
      const wNm =
        0.5 * stoneyScale * charRadiusUm * charRadiusUm * 1e3 +
        pt.plasticStrain * oxideNm[idx] * 3.8 +
        Math.max(0, Tc - simCfg.tSubK) * 1.6e-3 * hOxUm * 1e3;
      deflectionNm[idx] = wNm;

      if (gradMag > maxGradKPerUm) maxGradKPerUm = gradMag;
      if (pt.trialGpa > maxTrialStressGpa) maxTrialStressGpa = pt.trialGpa;
      if (pt.vonMisesGpa > maxVonMisesGpa) maxVonMisesGpa = pt.vonMisesGpa;
      if (pt.shearGpa > maxShearGpa) maxShearGpa = pt.shearGpa;
      if (pt.plasticStrain > maxPlasticStrain) maxPlasticStrain = pt.plasticStrain;
      if (pt.totalStrain > maxTotalStrain) maxTotalStrain = pt.totalStrain;
      if (wNm > maxDeflectionNm) maxDeflectionNm = wNm;
      if (pt.yieldGpa < minYieldStrengthGpa) minYieldStrengthGpa = pt.yieldGpa;
      if (pt.isYielded) yieldCount += 1;
    }
  }

  const plasticYieldAreaPct = n > 0 ? (yieldCount / n) * 100.0 : 0;
  const fractureThresholdGpa = 1.85;
  const fractureSafetyFactor = fractureThresholdGpa / Math.max(0.05, maxVonMisesGpa);

  let regimeClassification: OxideMechanicsGridResult['regimeClassification'] = 'pure_elastic';
  if (plasticYieldAreaPct > 12.0 || maxPlasticStrain > 0.002) {
    regimeClassification = 'extensive_plastic_flow';
  } else if (yieldCount > 0) {
    regimeClassification = 'localized_micro_yield';
  }

  // Extract center horizontal slice (y closest to 0)
  let jMid = 0;
  let bestY = Infinity;
  for (let j = 0; j < ny; j++) {
    const ay = Math.abs(yUm[j]);
    if (ay < bestY) {
      bestY = ay;
      jMid = j;
    }
  }

  const centerSlice = {
    xUm: [...xUm],
    tempK: [] as number[],
    gradKPerUm: [] as number[],
    trialStressGpa: [] as number[],
    vonMisesGpa: [] as number[],
    yieldStrengthGpa: [] as number[],
    plasticStrainPct: [] as number[],
    deflectionNm: [] as number[],
  };
  for (let i = 0; i < nx; i++) {
    const idx = jMid * nx + i;
    centerSlice.tempK.push(surfaceTempK[idx]);
    centerSlice.gradKPerUm.push(gradMagKPerUm[idx]);
    centerSlice.trialStressGpa.push(trialStressGpa[idx]);
    centerSlice.vonMisesGpa.push(vonMisesGpa[idx]);
    centerSlice.yieldStrengthGpa.push(yieldStrengthGpa[idx]);
    centerSlice.plasticStrainPct.push(plasticStrain[idx] * 100.0);
    centerSlice.deflectionNm.push(deflectionNm[idx]);
  }

  // Constitutive stress-strain reference curve at peak wafer temperature
  const repT = Math.max(simCfg.tSubK, peakTempVal);
  const repE = oxideYoungsModulusGPa(repT);
  const repY = oxideYieldStrengthGPa(repT, simCfg.orientation);
  const repG = repE / (2.0 * (1.0 + 0.17));
  const repH = 0.18 * repE;
  const maxCurveStrain = Math.max(0.012, maxTotalStrain * 1.25);
  const constitutiveCurve: OxideMechanicsGridResult['constitutiveCurve'] = [];
  const nPts = 28;
  for (let k = 0; k <= nPts; k++) {
    const epsTotal = (k / nPts) * maxCurveStrain;
    const epsYield = repY / repE;
    let stress = repE * epsTotal;
    if (epsTotal > epsYield) {
      // Solve epsTotal = sigma/E + (sigma - sigma_y)/Hp  => sigma = (epsTotal + sigma_y/Hp) / (1/E + 1/Hp)
      const tangentEff = (repE * repH) / (repE + repH);
      const slopeRatio = Math.min(0.45, tangentEff / (3.0 * repG / repE + 1.0));
      stress = repY + slopeRatio * repE * (epsTotal - epsYield);
    }
    constativePush(constitutiveCurve, epsTotal * 100.0, stress, repE * epsTotal);
  }

  return {
    nx,
    ny,
    domainHalfUm,
    gradMagKPerUm,
    laplacianKPerUm2,
    trialStressGpa,
    vonMisesGpa,
    interfacialShearGpa,
    plasticStrain,
    totalStrain,
    yieldStrengthGpa,
    deflectionNm,
    isPlasticMask,
    maxGradKPerUm,
    maxTrialStressGpa,
    maxVonMisesGpa,
    maxShearGpa,
    maxPlasticStrainPct: maxPlasticStrain * 100.0,
    maxTotalStrainPct: maxTotalStrain * 100.0,
    maxDeflectionNm,
    minYieldStrengthGpa: Number.isFinite(minYieldStrengthGpa) ? minYieldStrengthGpa : 1.0,
    plasticYieldAreaPct,
    fractureSafetyFactor,
    regimeClassification,
    centerSlice,
    constitutiveCurve,
    representativePeakTempK: repT,
    representativeYieldGpa: repY,
    representativeModulusGpa: repE,
    peakNodeState: {
      strainPct: totalStrain[peakTempNodeIdx] * 100.0,
      stressGpa: vonMisesGpa[peakTempNodeIdx],
      isYielded: isPlasticMask[peakTempNodeIdx] === 1,
    },
  };
}

function constativePush(
  arr: OxideMechanicsGridResult['constitutiveCurve'],
  strainPct: number,
  stressGpa: number,
  elasticRefGpa: number
) {
  arr.push({ strainPct, stressGpa, elasticRefGpa });
}

/**
 * 1D Axisymmetric radial mechanical stress & elastic-plastic profile solver
 * from PDE/PINN radial profiles (used for stationary spot & novel regime exports).
 */
export function analyzeRadialOxideMechanics(params: {
  rUm: number[];
  surfaceTempK: number[];
  oxideNm: number[];
  simCfg: SimulationConfig;
}): RadialMechanicsProfile {
  const { rUm, surfaceTempK, oxideNm, simCfg } = params;
  const n = rUm.length;
  const gradKPerUm: number[] = [];
  const vonMisesGpa: number[] = [];
  const trialStressGpa: number[] = [];
  const plasticStrainPct: number[] = [];
  const yieldStrengthGpa: number[] = [];
  const deflectionNm: number[] = [];

  let maxGradKPerUm = 0;
  let maxVonMisesGpa = 0;
  let maxPlasticStrainPct = 0;
  let maxDeflectionNm = 0;
  let yieldedNodes = 0;

  for (let i = 0; i < n; i++) {
    const im = Math.max(0, i - 1);
    const ip = Math.min(n - 1, i + 1);
    const dr = Math.max(1e-6, Math.abs(rUm[ip] - rUm[im]));
    const grad = Math.abs(surfaceTempK[ip] - surfaceTempK[im]) / dr;

    const pt = evaluateElasticPlasticPoint({
      TK: surfaceTempK[i],
      tSubK: simCfg.tSubK,
      gradMagKPerUm: grad,
      oxideNm: oxideNm[i],
      orientation: simCfg.orientation,
    });

    const hOxUm = Math.max(0.002, oxideNm[i] * 1e-3);
    const wNm =
      ((6.0 * pt.vonMisesGpa * hOxUm) / (169.0 * 50.0 * 50.0)) *
        0.5 *
        Math.pow(Math.max(simCfg.spotRadiusUm * 1.4, 25.0), 2) *
        1e3 +
      pt.plasticStrain * oxideNm[i] * 3.8;

    gradKPerUm.push(grad);
    trialStressGpa.push(pt.trialGpa);
    vonMisesGpa.push(pt.vonMisesGpa);
    plasticStrainPct.push(pt.plasticStrain * 100.0);
    yieldStrengthGpa.push(pt.yieldGpa);
    deflectionNm.push(wNm);

    if (grad > maxGradKPerUm) maxGradKPerUm = grad;
    if (pt.vonMisesGpa > maxVonMisesGpa) maxVonMisesGpa = pt.vonMisesGpa;
    if (pt.plasticStrain * 100.0 > maxPlasticStrainPct) {
      maxPlasticStrainPct = pt.plasticStrain * 100.0;
    }
    if (wNm > maxDeflectionNm) maxDeflectionNm = wNm;
    if (pt.isYielded) yieldedNodes += 1;
  }

  return {
    rUm,
    gradKPerUm,
    vonMisesGpa,
    trialStressGpa,
    plasticStrainPct,
    yieldStrengthGpa,
    deflectionNm,
    maxGradKPerUm,
    maxVonMisesGpa,
    maxPlasticStrainPct,
    maxDeflectionNm,
    plasticFractionPct: n > 0 ? (yieldedNodes / n) * 100.0 : 0,
  };
}
