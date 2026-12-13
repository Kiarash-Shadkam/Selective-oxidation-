import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Pause, Play, RotateCcw } from 'lucide-react';
import { SimulationConfig } from '../physics/siliconPhysics';
import { LaserScanConfig, LaserScanSolution } from '../physics/laserScanSolver';
import { OxideMechanicsGridResult } from '../physics/oxideMechanics';

export type Cavity3DFieldMode = 'thermal_cavity' | 'oxide_growth' | 'stress_strain';
type CameraPresetId = 'iso' | 'side' | 'top';

interface WaferThermalCavity3DProps {
  simCfg: SimulationConfig;
  scanCfg: LaserScanConfig;
  scanSolution: LaserScanSolution;
  mechanics: OxideMechanicsGridResult;
  snapIdx: number;
  onSnapIdxChange: (idx: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
}

const _color = new THREE.Color();
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3(0, 0, 0);

const WAFER_WORLD_SIZE = 7.4; // spans [-3.7, +3.7]
const GRID_RES = 57;

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function wavelengthHexColor(wlNm: number): number {
  if (wlNm <= 400) return 0x8b5cf6; // 355 nm UV violet
  if (wlNm <= 560) return 0x10b981; // 514 / 532 nm green
  return 0xf97316; // 10.6 um CO2 IR amber-orange
}

function thermalPaletteColor(norm: number, out: THREE.Color): void {
  const t = Math.min(1, Math.max(0, norm));
  if (t < 0.25) {
    out.setRGB(0.11 + t * 0.28, 0.16 + t * 0.4, 0.27 + t * 1.4).convertSRGBToLinear();
  } else if (t < 0.55) {
    const f = (t - 0.25) / 0.3;
    out.setRGB(0.18 + f * 0.65, 0.26 - f * 0.08, 0.62 - f * 0.48).convertSRGBToLinear();
  } else if (t < 0.82) {
    const f = (t - 0.55) / 0.27;
    out.setRGB(0.83 + f * 0.14, 0.18 + f * 0.48, 0.14 - f * 0.08).convertSRGBToLinear();
  } else {
    const f = (t - 0.82) / 0.18;
    out.setRGB(0.97 + f * 0.03, 0.66 + f * 0.32, 0.06 + f * 0.72).convertSRGBToLinear();
  }
}

function oxidePaletteColor(norm: number, out: THREE.Color): void {
  const t = Math.min(1, Math.max(0, norm));
  if (t < 0.35) {
    const f = t / 0.35;
    out.setRGB(0.1 + f * 0.02, 0.15 + f * 0.25, 0.24 + f * 0.25).convertSRGBToLinear();
  } else if (t < 0.75) {
    const f = (t - 0.35) / 0.4;
    out.setRGB(0.12 - f * 0.05, 0.4 + f * 0.32, 0.49 + f * 0.24).convertSRGBToLinear();
  } else {
    const f = (t - 0.75) / 0.25;
    out.setRGB(0.07 + f * 0.74, 0.72 + f * 0.26, 0.73 + f * 0.25).convertSRGBToLinear();
  }
}

function stressPaletteColor(norm: number, isYielded: boolean, out: THREE.Color): void {
  const t = Math.min(1, Math.max(0, norm));
  if (isYielded) {
    const f = Math.min(1, Math.max(0, (t - 0.4) / 0.6));
    out.setRGB(0.88 + f * 0.11, 0.22 - f * 0.06, 0.48 + f * 0.18).convertSRGBToLinear();
    return;
  }
  if (t < 0.5) {
    const f = t * 2;
    out.setRGB(0.14 + f * 0.12, 0.21 + f * 0.34, 0.34 + f * 0.42).convertSRGBToLinear();
  } else {
    const f = (t - 0.5) * 2;
    out.setRGB(0.26 + f * 0.64, 0.55 + f * 0.1, 0.76 - f * 0.45).convertSRGBToLinear();
  }
}

function sampleBilinear(
  arr: ArrayLike<number>,
  nx: number,
  ny: number,
  u: number,
  v: number
): number {
  const fx = Math.min(nx - 1, Math.max(0, u * (nx - 1)));
  const fy = Math.min(ny - 1, Math.max(0, v * (ny - 1)));
  const ix0 = Math.min(nx - 2, Math.max(0, Math.floor(fx)));
  const iy0 = Math.min(ny - 2, Math.max(0, Math.floor(fy)));
  const tx = fx - ix0;
  const ty = fy - iy0;
  const v00 = arr[iy0 * nx + ix0];
  const v10 = arr[iy0 * nx + ix0 + 1];
  const v01 = arr[(iy0 + 1) * nx + ix0];
  const v11 = arr[(iy0 + 1) * nx + ix0 + 1];
  return (1 - ty) * ((1 - tx) * v00 + tx * v10) + ty * ((1 - tx) * v01 + tx * v11);
}

/**
 * Interactive Three.js 3D Wafer Thermal Cavity, Oxide Relief & Elastic-Plastic Stress Viewer.
 */
export const WaferThermalCavity3D: React.FC<WaferThermalCavity3DProps> = ({
  simCfg,
  scanCfg,
  scanSolution,
  mechanics,
  snapIdx,
  onSnapIdxChange,
  isPlaying,
  onTogglePlay,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [fieldMode, setFieldMode] = useState<Cavity3DFieldMode>('thermal_cavity');
  const [depthGain, setDepthGain] = useState<number>(1.35);
  const [dockOpen, setDockOpen] = useState<boolean>(true);
  const [hoverData, setHoverData] = useState<{
    xUm: number;
    yUm: number;
    tempK: number;
    oxideNm: number;
    stressGpa: number;
    plasticPct: number;
    isYielded: boolean;
  } | null>(null);

  const clampedIdx = Math.min(
    Math.max(0, snapIdx),
    Math.max(0, scanSolution.snapshots.length - 1)
  );
  const activeSnap = scanSolution.snapshots[clampedIdx];

  // Live scene refs so React prop changes update mesh geometry without tearing down WebGL
  const sceneRefs = useRef<{
    requestRender: () => void;
    surfaceGeo: THREE.BufferGeometry;
    wireGeo: THREE.BufferGeometry;
    beamGroup: THREE.Group;
    beamConeMat: THREE.MeshBasicMaterial;
    beamSpotRing: THREE.Mesh;
    setCameraPreset: (preset: CameraPresetId) => void;
    raycastTarget: THREE.Mesh;
  } | null>(null);

  const latestPropsRef = useRef({
    simCfg,
    scanCfg,
    scanSolution,
    mechanics,
    activeSnap,
    fieldMode,
    depthGain,
  });
  latestPropsRef.current = {
    simCfg,
    scanCfg,
    scanSolution,
    mechanics,
    activeSnap,
    fieldMode,
    depthGain,
  };

  // Mount Three.js scene & renderer once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(320, container.clientWidth || 640);
    const height = Math.max(260, container.clientHeight || 360);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1324);
    scene.fog = new THREE.FogExp2(0x0b1324, 0.032);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(6.6, 5.8, 7.6);
    camera.lookAt(0, -0.55, 0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 4.2;
    controls.maxDistance = 18.0;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(0, -0.55, 0);

    // Warm/cool 3-point studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xcbe7ff, 0x1e293b, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.0);
    keyLight.position.set(5.5, 9.0, 4.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -5.5;
    keyLight.shadow.camera.right = 5.5;
    keyLight.shadow.camera.top = 5.5;
    keyLight.shadow.camera.bottom = -5.5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.9);
    rimLight.position.set(-6.0, 4.0, -5.0);
    scene.add(rimLight);

    // 1. Composite 4-Part Wafer & Chuck Stage Assembly
    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    const shadowDiscGeo = new THREE.CircleGeometry(5.6, 48);
    const shadowDiscMat = new THREE.MeshBasicMaterial({
      color: 0x020617,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const shadowDisc = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = -0.82;
    stageGroup.add(shadowDisc);

    // Matte dark anodized vacuum chuck pedestal
    const chuckGeo = new THREE.CylinderGeometry(4.45, 4.7, 0.42, 64);
    const chuckMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.78,
      metalness: 0.35,
    });
    const chuckMesh = new THREE.Mesh(chuckGeo, chuckMat);
    chuckMesh.position.y = -0.58;
    chuckMesh.receiveShadow = !isSoftwareGl;
    stageGroup.add(chuckMesh);

    // Brushed steel alignment trim ring (varied roughness/metalness)
    const rimGeo = new THREE.TorusGeometry(4.32, 0.08, 16, 72);
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.24,
      metalness: 0.88,
    });
    const rimMesh = new THREE.Mesh(rimGeo, rimMat);
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.y = -0.36;
    stageGroup.add(rimMesh);

    // Silicon wafer substrate housing slab under the deformable active grid
    const subGeo = new THREE.BoxGeometry(WAFER_WORLD_SIZE, 0.34, WAFER_WORLD_SIZE);
    const subMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.36,
      metalness: 0.65,
    });
    const subMesh = new THREE.Mesh(subGeo, subMat);
    subMesh.position.y = -0.2;
    subMesh.receiveShadow = !isSoftwareGl;
    stageGroup.add(subMesh);

    // Deformable 3D Thermal Cavity / Oxide Relief Surface Mesh
    const surfaceGeo = new THREE.PlaneGeometry(
      WAFER_WORLD_SIZE,
      WAFER_WORLD_SIZE,
      GRID_RES - 1,
      GRID_RES - 1
    );
    surfaceGeo.rotateX(-Math.PI / 2);
    const vCount = surfaceGeo.attributes.position.count;
    const colorArr = new Float32Array(vCount * 3);
    surfaceGeo.setAttribute('color', new THREE.BufferAttribute(colorArr, 3));

    const surfaceMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.34,
      metalness: 0.28,
      side: THREE.DoubleSide,
    });
    const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
    surfaceMesh.position.y = 0.01;
    surfaceMesh.castShadow = !isSoftwareGl;
    surfaceMesh.receiveShadow = !isSoftwareGl;
    stageGroup.add(surfaceMesh);

    // Subtle contour wireframe overlay (offset via polygonOffset so no Z-fighting)
    const wireGeo = surfaceGeo.clone();
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      wireframe: true,
      transparent: true,
      opacity: 0.14,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const wireMesh = new THREE.Mesh(wireGeo, wireMat);
    wireMesh.position.y = 0.014;
    stageGroup.add(wireMesh);

    // 2. Composite 4-Part Laser Objective Head & Volumetric Beam Cone
    const beamGroup = new THREE.Group();
    scene.add(beamGroup);

    const housingGeo = new THREE.CylinderGeometry(0.42, 0.36, 0.72, 24);
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.62,
      metalness: 0.45,
    });
    const housingMesh = new THREE.Mesh(housingGeo, housingMat);
    housingMesh.position.y = 3.25;
    beamGroup.add(housingMesh);

    const collarGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.16, 24);
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.22,
      metalness: 0.9,
    });
    const collarMesh = new THREE.Mesh(collarGeo, collarMat);
    collarMesh.position.y = 2.95;
    beamGroup.add(collarMesh);

    const lensGeo = new THREE.CylinderGeometry(0.3, 0.28, 0.08, 24);
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.45,
      clearcoat: 1.0,
    });
    const lensMesh = new THREE.Mesh(lensGeo, lensMat);
    lensMesh.position.y = 2.86;
    beamGroup.add(lensMesh);

    const coneGeo = new THREE.CylinderGeometry(0.28, 0.09, 2.86, 24, 1, true);
    const beamConeMat = new THREE.MeshBasicMaterial({
      color: wavelengthHexColor(latestPropsRef.current.simCfg.wavelengthNm),
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coneMesh = new THREE.Mesh(coneGeo, beamConeMat);
    coneMesh.position.y = 1.43;
    beamGroup.add(coneMesh);

    const spotRingGeo = new THREE.RingGeometry(0.11, 0.19, 32);
    const spotRingMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamSpotRing = new THREE.Mesh(spotRingGeo, spotRingMat);
    beamSpotRing.rotation.x = -Math.PI / 2;
    beamSpotRing.position.y = 0.05;
    beamGroup.add(beamSpotRing);

    // Pre-compile on GPU hardware; skip on software WebGL
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // On-demand render & camera preset damping state
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let camTransitionActive = false;
    let lastTimeMs = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((nowMs) => {
        renderDirty = false;
        const dt = Math.min(0.1, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
        lastTimeMs = nowMs;

        if (camTransitionActive) {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetPos.x, 7, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetPos.y, 7, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetPos.z, 7, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetLook.x, 7, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetLook.y, 7, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetLook.z, 7, dt);
          if (camera.position.distanceTo(_targetPos) < 0.04) {
            camTransitionActive = false;
          } else {
            renderDirty = true;
          }
        }

        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    const handleControlChange = () => requestRender();
    const handleControlStart = () => {
      camTransitionActive = false;
    };
    controls.addEventListener('change', handleControlChange);
    controls.addEventListener('start', handleControlStart);

    const setCameraPreset = (preset: CameraPresetId) => {
      if (preset === 'iso') {
        _targetPos.set(6.6, 5.8, 7.6);
        _targetLook.set(0, -0.55, 0);
      } else if (preset === 'side') {
        _targetPos.set(0.0, 2.5, 9.2);
        _targetLook.set(0, -0.45, 0);
      } else {
        _targetPos.set(0.0, 10.6, 0.3);
        _targetLook.set(0, -0.35, 0);
      }
      camTransitionActive = true;
      requestRender();
    };

    // Throttled Raycasting on surfaceMesh only
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let lastRaycastMs = 0;

    const handlePointerMove = (ev: PointerEvent) => {
      const now = performance.now();
      if (now - lastRaycastMs < 55) return;
      lastRaycastMs = now;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObject(surfaceMesh, false);
      if (hits.length === 0) {
        setHoverData(null);
        return;
      }
      const pt = hits[0].point;
      const { scanSolution: sol, mechanics: mech, activeSnap: snap } = latestPropsRef.current;
      const u = Math.min(1, Math.max(0, (pt.x + WAFER_WORLD_SIZE * 0.5) / WAFER_WORLD_SIZE));
      // PlaneGeometry rotated -PI/2 around X maps local +Y -> -Z (world z = -yUm)
      const v = Math.min(1, Math.max(0, (-pt.z + WAFER_WORLD_SIZE * 0.5) / WAFER_WORLD_SIZE));
      const xUm = -sol.domainHalfUm + u * 2 * sol.domainHalfUm;
      const yUm = -sol.domainHalfUm + v * 2 * sol.domainHalfUm;
      const tField = snap ? snap.surfaceTempK : sol.finalSurfaceTempK;
      const oxField = snap ? snap.oxideNm : sol.finalOxideNm;
      const tempK = sampleBilinear(tField, sol.nx, sol.ny, u, v);
      const oxideNm = sampleBilinear(oxField, sol.nx, sol.ny, u, v);
      const stressGpa = sampleBilinear(mech.vonMisesGpa, mech.nx, mech.ny, u, v);
      const plasticPct = sampleBilinear(mech.plasticStrain, mech.nx, mech.ny, u, v) * 100.0;
      const yieldGpa = sampleBilinear(mech.yieldStrengthGpa, mech.nx, mech.ny, u, v);
      setHoverData({
        xUm,
        yUm,
        tempK,
        oxideNm,
        stressGpa,
        plasticPct,
        isYielded: stressGpa >= yieldGpa * 0.99,
      });
    };

    const handlePointerLeave = () => setHoverData(null);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(300, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    sceneRefs.current = {
      requestRender,
      surfaceGeo,
      wireGeo,
      beamGroup,
      beamConeMat,
      beamSpotRing,
      setCameraPreset,
      raycastTarget: surfaceMesh,
    };

    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', handleControlChange);
      controls.removeEventListener('start', handleControlStart);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      controls.dispose();
      [
        shadowDiscGeo,
        chuckGeo,
        rimGeo,
        subGeo,
        surfaceGeo,
        wireGeo,
        housingGeo,
        collarGeo,
        lensGeo,
        coneGeo,
        spotRingGeo,
      ].forEach((g) => g.dispose());
      [
        shadowDiscMat,
        chuckMat,
        rimMat,
        subMat,
        surfaceMat,
        wireMat,
        housingMat,
        collarMat,
        lensMat,
        beamConeMat,
        spotRingMat,
      ].forEach((m) => m.dispose());
      envRT.dispose();
      renderer.dispose();
      sceneRefs.current = null;
    };
  }, []);

  // Update 3D wafer vertex elevation & colors whenever physics data, snapIdx, or fieldMode changes
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    const { surfaceGeo, wireGeo, beamGroup, beamConeMat, beamSpotRing, requestRender } = refs;
    const pos = surfaceGeo.attributes.position as THREE.BufferAttribute;
    const col = surfaceGeo.attributes.color as THREE.BufferAttribute;
    const wirePos = wireGeo.attributes.position as THREE.BufferAttribute;

    const nx = scanSolution.nx;
    const ny = scanSolution.ny;
    const tField = activeSnap ? activeSnap.surfaceTempK : scanSolution.finalSurfaceTempK;
    const oxField = activeSnap ? activeSnap.oxideNm : scanSolution.finalOxideNm;

    const tMin = simCfg.tSubK;
    const tMax = Math.max(tMin + 30, scanSolution.peakTempK);
    const oxMin = simCfg.xNativeNm;
    const oxMax = Math.max(oxMin + 0.15, scanSolution.peakOxideNm);
    const sMin = 0;
    const sMax = Math.max(0.25, mechanics.maxVonMisesGpa);

    const cavityAmp = 1.28 * depthGain;

    for (let j = 0; j < GRID_RES; j++) {
      // PlaneGeometry vertices run top-to-bottom in local Y (which maps to -Z -> +Z after rotateX(-PI/2))
      // Using consistent mapping: v = 1 - j / (GRID_RES - 1) maps world -z to +yUm
      const v = 1.0 - j / (GRID_RES - 1);
      for (let i = 0; i < GRID_RES; i++) {
        const u = i / (GRID_RES - 1);
        const idx = j * GRID_RES + i;

        let elevY = 0;
        if (fieldMode === 'thermal_cavity') {
          const tVal = sampleBilinear(tField, nx, ny, u, v);
          const norm = Math.min(1, Math.max(0, (tVal - tMin) / (tMax - tMin)));
          // Thermal cavity crater depressed smoothly into wafer (with hot rim lip)
          elevY = -cavityAmp * Math.pow(norm, 0.92);
          thermalPaletteColor(norm, _color);
        } else if (fieldMode === 'oxide_growth') {
          const oxVal = sampleBilinear(oxField, nx, ny, u, v);
          const norm = Math.min(1, Math.max(0, (oxVal - oxMin) / (oxMax - oxMin)));
          elevY = 0.85 * depthGain * norm;
          oxidePaletteColor(norm, _color);
        } else {
          const vmVal = sampleBilinear(mechanics.vonMisesGpa, nx, ny, u, v);
          const yVal = sampleBilinear(mechanics.yieldStrengthGpa, nx, ny, u, v);
          const defVal = sampleBilinear(mechanics.deflectionNm, nx, ny, u, v);
          const norm = Math.min(1, Math.max(0, (vmVal - sMin) / (sMax - sMin)));
          const maxDef = Math.max(0.5, mechanics.maxDeflectionNm);
          elevY = 0.9 * depthGain * (defVal / maxDef) - 0.15 * norm;
          stressPaletteColor(norm, vmVal >= yVal * 0.99, _color);
        }

        pos.setY(idx, elevY);
        wirePos.setY(idx, elevY + 0.005);
        col.setXYZ(idx, _color.r, _color.g, _color.b);
      }
    }

    pos.needsUpdate = true;
    wirePos.needsUpdate = true;
    col.needsUpdate = true;
    surfaceGeo.computeVertexNormals();
    surfaceGeo.computeBoundingSphere();

    // Sync moving laser beam cone position with active snapshot
    if (activeSnap) {
      const bxWorld = (activeSnap.beamXUm / scanSolution.domainHalfUm) * (WAFER_WORLD_SIZE * 0.5);
      const bzWorld = -(activeSnap.beamYUm / scanSolution.domainHalfUm) * (WAFER_WORLD_SIZE * 0.5);
      beamGroup.position.set(bxWorld, 0, bzWorld);
      const uBeam = (activeSnap.beamXUm + scanSolution.domainHalfUm) / (2 * scanSolution.domainHalfUm);
      const vBeam = (activeSnap.beamYUm + scanSolution.domainHalfUm) / (2 * scanSolution.domainHalfUm);
      const tBeam = sampleBilinear(tField, nx, ny, uBeam, vBeam);
      const beamNorm = Math.min(1, Math.max(0, (tBeam - tMin) / (tMax - tMin)));
      beamSpotRing.position.y =
        fieldMode === 'thermal_cavity' ? -cavityAmp * Math.pow(beamNorm, 0.92) + 0.04 : 0.06;
    }
    beamConeMat.color.setHex(wavelengthHexColor(simCfg.wavelengthNm));

    requestRender();
  }, [
    activeSnap,
    depthGain,
    fieldMode,
    mechanics,
    scanSolution,
    simCfg.wavelengthNm,
    simCfg.tSubK,
    simCfg.xNativeNm,
  ]);

  const modeSummary = useMemo(() => {
    if (fieldMode === 'thermal_cavity') {
      return {
        minLabel: `${simCfg.tSubK.toFixed(0)} K`,
        maxLabel: `${scanSolution.peakTempK.toFixed(0)} K`,
        grad: 'linear-gradient(to right, #1e293b, #2563eb, #dc2626, #f59e0b, #fef3c7)',
      };
    }
    if (fieldMode === 'oxide_growth') {
      return {
        minLabel: `${simCfg.xNativeNm.toFixed(2)} nm`,
        maxLabel: `${scanSolution.peakOxideNm.toFixed(2)} nm`,
        grad: 'linear-gradient(to right, #1e293b, #0e7490, #10b981, #cffafe)',
      };
    }
    return {
      minLabel: '0.00 GPa',
      maxLabel: `${mechanics.maxVonMisesGpa.toFixed(2)} GPa`,
      grad: 'linear-gradient(to right, #1e293b, #38bdf8, #f59e0b, #ec4899)',
    };
  }, [fieldMode, mechanics.maxVonMisesGpa, scanSolution.peakOxideNm, scanSolution.peakTempK, simCfg.tSubK, simCfg.xNativeNm]);

  return (
    <div
      data-testid="threejs-thermal-cavity-wrapper"
      className="relative border border-slate-200 rounded-md overflow-hidden bg-slate-950"
      dir="ltr"
    >
      {/* Top minimal telemetry header badge */}
      <div className="absolute top-2.5 left-2.5 z-10 bg-slate-950/90 border border-slate-700/80 rounded px-2.5 py-1 text-[10.5px] font-mono tabular-nums text-slate-200 pointer-events-none">
        <div>
          Three.js 3D · {fieldMode === 'thermal_cavity' ? 'Thermal Cavity T(x,y)' : fieldMode === 'oxide_growth' ? 'SiO2 Relief x_ox(x,y)' : 'Von Mises & Plasticity'}
        </div>
        <div className="text-cyan-300">
          |∇T|_max = {mechanics.maxGradKPerUm.toFixed(1)} K/µm · σ_vM = {mechanics.maxVonMisesGpa.toFixed(2)} GPa · ε_p = {mechanics.maxPlasticStrainPct.toFixed(3)}%
        </div>
      </div>

      {/* Hover raycast probe readout */}
      {hoverData && (
        <div className="absolute top-2.5 right-2.5 z-10 bg-slate-950/90 border border-slate-700 rounded px-2.5 py-1 text-[10.5px] font-mono tabular-nums text-slate-100 pointer-events-none">
          <div>
            ({hoverData.xUm.toFixed(0)}, {hoverData.yUm.toFixed(0)}) µm · T={hoverData.tempK.toFixed(0)} K · x_ox={hoverData.oxideNm.toFixed(2)} nm
          </div>
          <div className={hoverData.isYielded ? 'text-rose-300' : 'text-emerald-300'}>
            σ_vM={hoverData.stressGpa.toFixed(2)} GPa · ε_p={hoverData.plasticPct.toFixed(3)}% ({hoverData.isYielded ? 'Plastic' : 'Elastic'})
          </div>
        </div>
      )}

      {/* Isolated empty mount container for WebGLRenderer */}
      <div
        ref={mountRef}
        data-testid="threejs-canvas-mount"
        className="w-full h-[360px] sm:h-[400px]"
      />

      {/* Collapsible Bottom Control Dock (Zero Viewport Center Occlusion, No backdrop-blur) */}
      <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 w-[min(96%,640px)] flex flex-col items-center">
        <button
          type="button"
          data-testid="threejs-toggle-dock-btn"
          onClick={() => setDockOpen((v) => !v)}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[10px] font-medium bg-slate-900 text-slate-200 border border-slate-700 border-b-0 rounded-t"
          dir="rtl"
        >
          {dockOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          {dockOpen ? 'مخفی کردن کنترل‌ها' : 'نمایش کنترل‌های ۳بعدی'}
        </button>

        {dockOpen && (
          <div className="w-full bg-slate-900/95 border border-slate-700 rounded-md px-3 py-2 space-y-2 text-[11px] text-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Field Layer Selector */}
              <div className="flex items-center gap-1 bg-slate-800 p-0.5 rounded" dir="rtl">
                {(
                  [
                    { id: 'thermal_cavity', label: 'حفره حرارتی' },
                    { id: 'oxide_growth', label: 'لایه اکسید' },
                    { id: 'stress_strain', label: 'تنش پلاستیک' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`threejs-mode-${m.id}`}
                    onClick={() => setFieldMode(m.id)}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                      fieldMode === m.id ? 'bg-cyan-600 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Camera Presets */}
              <div className="flex items-center gap-1 bg-slate-800 p-0.5 rounded" dir="rtl">
                {(
                  [
                    { id: 'iso', label: 'ایزومتریک' },
                    { id: 'side', label: 'برش جانبی' },
                    { id: 'top', label: 'نمای بالا' },
                  ] as const
                ).map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    data-testid={`threejs-cam-${cam.id}`}
                    onClick={() => sceneRefs.current?.setCameraPreset(cam.id)}
                    className="px-2 py-0.5 rounded text-[10.5px] font-medium text-slate-300 hover:bg-slate-700 hover:text-white whitespace-nowrap"
                  >
                    {cam.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Playback + Depth Gain + Colorbar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (clampedIdx >= scanSolution.snapshots.length - 1) onSnapIdxChange(0);
                    onTogglePlay();
                  }}
                  aria-label={isPlaying ? 'Pause 3D scan' : 'Play 3D scan'}
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white"
                >
                  {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                </button>
                <button
                  type="button"
                  onClick={() => onSnapIdxChange(scanSolution.snapshots.length - 1)}
                  aria-label="Reset 3D scan"
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  {clampedIdx + 1}/{scanSolution.snapshots.length}
                </span>
              </div>

              <label className="flex items-center gap-1.5 text-[10px] text-slate-300">
                <span>عمق حفره</span>
                <input
                  type="range"
                  aria-label="3D cavity depth gain"
                  min={0.5}
                  max={2.4}
                  step={0.05}
                  value={depthGain}
                  onChange={(e) => setDepthGain(Number(e.target.value))}
                  className="w-20"
                />
              </label>

              <div className="flex-1 min-w-[140px] flex items-center gap-1.5 font-mono text-[10px] tabular-nums">
                <span>{modeSummary.minLabel}</span>
                <div
                  className="flex-1 h-1.5 rounded-sm border border-slate-700"
                  style={{ background: modeSummary.grad }}
                />
                <span>{modeSummary.maxLabel}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
