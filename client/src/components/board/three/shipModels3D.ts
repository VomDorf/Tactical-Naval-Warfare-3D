import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import {
  normalizeRotation,
  type Orientation,
  type PlacedShipDto,
  type SunkShipDto
} from '@schiffe/shared';
import { sampleWaveHeight } from './waterShader3D.js';

export interface TurretRig3D {
  pivot: THREE.Group;
  restYaw: number;
  muzzleFlash: THREE.Mesh;
}

export interface BrokenShipAnimRig {
  bowPivot: THREE.Group;
  sternPivot: THREE.Group;
  targetGap: number;
  targetBowPosY: number;
  targetSternPosY: number;
  targetBowRot: [number, number, number];
  targetSternRot: [number, number, number];
}

export interface ShipInstance3D {
  key: string;
  shipClass: string;
  length: number;
  root: THREE.Group;
  bobGroup: THREE.Group;
  turrets: TurretRig3D[];
  radars: THREE.Object3D[];
  hullMaterials: THREE.MeshStandardMaterial[];
  shieldMesh: THREE.Mesh | null;
  ecmRing: THREE.Mesh | null;
  wakeGroup: THREE.Group | null;
  sunkSmokePuffs?: THREE.Mesh[];
  brokenRig?: BrokenShipAnimRig | null;
  phaseOffset: number;
  listDirection: number;
  isSunk: boolean;
  sunkProgress: number;
  sinkAnimActive: boolean;
  sinkAnimElapsed: number;
  sinkAnimWasAfloat: boolean;
  isFlagship: boolean;
  usedGlb: boolean;
  worldX: number;
  worldZ: number;
  orientation: Orientation;
  cellsSignature: string;
  dispose: () => void;
}

// ---------------------------------------------------------------------------
// Optional .glb / .gltf model override registry (mirrors SoundEngine sample hook)
// ---------------------------------------------------------------------------
const shipGlbOverrides = new Map<string, string>();
const glbTemplateCache = new Map<string, THREE.Group>();
const glbPending = new Map<string, Promise<THREE.Group | null>>();
let sharedGltfLoader: GLTFLoader | null = null;
let sharedDracoLoader: DRACOLoader | null = null;
let glbCacheVersion = 0;

export function getShipModelCacheVersion(): number {
  return glbCacheVersion;
}

export function hasShipGlbLoaded(shipClass: string): boolean {
  return glbTemplateCache.has(shipClass.toUpperCase());
}

function getOrCreateGltfLoader(): GLTFLoader {
  if (!sharedGltfLoader) {
    sharedGltfLoader = new GLTFLoader();
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath(resolveAssetUrl('assets/draco/'));
    sharedGltfLoader.setDRACOLoader(sharedDracoLoader);
  }
  return sharedGltfLoader;
}

/**
 * Register an optional `.glb` / `.gltf` URL for a given ship class
 * (`CVN`, `BB`, `CG`, `SSN`, `DDG`). When loaded, newly created ships of that
 * class clone the GLB scene while falling back seamlessly to the procedural
 * PBR warship builder if unavailable.
 */
export function registerShipModelOverride(shipClass: string, url: string): void {
  const key = shipClass.toUpperCase();
  shipGlbOverrides.set(key, url);
  if (!glbTemplateCache.has(key) && !glbPending.has(key)) {
    const loader = getOrCreateGltfLoader();
    const promise = loader
      .loadAsync(url)
      .then((gltf) => {
        gltf.scene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        glbTemplateCache.set(key, gltf.scene);
        glbCacheVersion += 1;
        return gltf.scene;
      })
      .catch(() => null);
    glbPending.set(key, promise);
  }
}

export function clearShipModelOverrides(): void {
  shipGlbOverrides.clear();
  glbTemplateCache.clear();
  glbPending.clear();
  glbCacheVersion += 1;
}

let defaultModelsProbed = false;

const SHIP_MODEL_ASSET_VERSION = 'hs3';

/**
 * Probes `client/public/assets/models/ships/{cvn,bb,cg,ssn,ddg}.glb` once at startup.
 * Loads hard-surface `.glb` warships via GLTFLoader + DRACOLoader; silently keeps
 * the procedural PBR warships as fallback if any model is unavailable.
 */
export function preloadDefaultShipModels(): void {
  if (defaultModelsProbed || typeof window === 'undefined' || typeof fetch !== 'function') return;
  defaultModelsProbed = true;

  const classes = ['CVN', 'BB', 'CG', 'SSN', 'DDG'] as const;
  for (const cls of classes) {
    if (shipGlbOverrides.has(cls)) continue;
    const url = resolveAssetUrl(
      `assets/models/ships/${cls.toLowerCase()}.glb?v=${SHIP_MODEL_ASSET_VERSION}`
    );
    void fetch(url, { method: 'HEAD', cache: 'no-cache' })
      .then((res) => {
        const ct = res.headers.get('content-type') ?? '';
        if (res.ok && !ct.includes('text/html')) {
          registerShipModelOverride(cls, url);
        }
      })
      .catch(() => {
        // Optional asset not present; procedural warship remains active
      });
  }
}

// ---------------------------------------------------------------------------
// Procedural CanvasTextures for crisp carrier runway & naval steel decking
// ---------------------------------------------------------------------------
function createCarrierDeckTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  // Dark non-skid flight deck asphalt
  ctx.fillStyle = '#2d3642';
  ctx.fillRect(0, 0, 512, 160);

  // Subtle steel plate seams
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let x = 24; x < 512; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 160);
    ctx.stroke();
  }

  // Angled landing strip
  ctx.save();
  ctx.translate(230, 82);
  ctx.rotate(-0.11);
  ctx.fillStyle = '#222a34';
  ctx.fillRect(-200, -34, 410, 68);

  // Crisp white/yellow runway edge lines
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-195, -31);
  ctx.lineTo(200, -31);
  ctx.moveTo(-195, 31);
  ctx.lineTo(200, 31);
  ctx.stroke();

  // Dashed runway centerline
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 3;
  ctx.setLineDash([16, 12]);
  ctx.beginPath();
  ctx.moveTo(-190, 0);
  ctx.lineTo(195, 0);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Bow catapult tracks
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(280, 42);
  ctx.lineTo(485, 42);
  ctx.moveTo(295, 62);
  ctx.lineTo(485, 62);
  ctx.stroke();

  // Stern hull number "78"
  ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('78', 435, 118);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createWarshipDeckTexture(isCruiser: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#475569';
  ctx.fillRect(0, 0, 256, 96);

  // Subtle plank/steel deck seams + weathering scuffs
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.lineWidth = 1;
  for (let x = 16; x < 256; x += 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 96);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  for (let i = 0; i < 18; i += 1) {
    ctx.fillRect((i * 37) % 240, (i * 23) % 86, 14 + (i % 9), 4 + (i % 5));
  }
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.16)';
  ctx.beginPath();
  ctx.moveTo(10, 14);
  ctx.lineTo(246, 14);
  ctx.moveTo(10, 82);
  ctx.lineTo(246, 82);
  ctx.stroke();
  // Helipad / turret safety ring markings
  ctx.strokeStyle = 'rgba(234, 179, 8, 0.42)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(38, 48, 16, 0, Math.PI * 2);
  ctx.stroke();

  if (isCruiser) {
    // Stern helipad circle + H
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(40, 48, 22, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('H', 40, 49);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------------------
// Shared geometry/material helpers for tapered hulls, turrets & mini-jets
// ---------------------------------------------------------------------------
function createExtrudedHull(
  points: Array<[number, number]>,
  height: number,
  bevel = 0.025
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < points.length; i += 1) {
    const [x, y] = points[i]!;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelSegments: 2
  });
  // ExtrudeGeometry extrudes along +Z; rotate so shape lies in XZ and depth goes up +Y
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function createTurretRig(
  scale: number,
  doubleBarrel: boolean,
  armorMat: THREE.Material,
  darkMat: THREE.Material,
  muzzleMat: THREE.Material,
  restYaw: number
): TurretRig3D {
  const pivot = new THREE.Group();
  pivot.rotation.y = restYaw;

  // Barbette ring
  const barbette = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14 * scale, 0.16 * scale, 0.07 * scale, 12),
    darkMat
  );
  barbette.position.y = 0.035 * scale;
  barbette.castShadow = true;
  pivot.add(barbette);

  // Sloped armored turret house
  const house = new THREE.Mesh(
    new THREE.BoxGeometry(0.24 * scale, 0.11 * scale, 0.2 * scale),
    armorMat
  );
  house.position.set(-0.02 * scale, 0.105 * scale, 0);
  house.castShadow = true;
  house.receiveShadow = true;
  pivot.add(house);

  // Gun barrels extending along local +X
  const barrelLen = 0.34 * scale;
  const barrelGeo = new THREE.CylinderGeometry(0.017 * scale, 0.023 * scale, barrelLen, 8);
  barrelGeo.rotateZ(-Math.PI / 2);

  if (doubleBarrel) {
    const offsets = [-0.045 * scale, 0.045 * scale];
    for (const oz of offsets) {
      const barrel = new THREE.Mesh(barrelGeo, darkMat);
      barrel.position.set(0.18 * scale, 0.12 * scale, oz);
      barrel.rotation.z = 0.07;
      barrel.castShadow = true;
      pivot.add(barrel);
    }
  } else {
    const barrel = new THREE.Mesh(barrelGeo, darkMat);
    barrel.position.set(0.18 * scale, 0.12 * scale, 0);
    barrel.rotation.z = 0.08;
    barrel.castShadow = true;
    pivot.add(barrel);
  }

  // Muzzle flash cone (hidden unless firing)
  const flashGeo = new THREE.ConeGeometry(0.09 * scale, 0.32 * scale, 7);
  flashGeo.rotateZ(-Math.PI / 2);
  const muzzleFlash = new THREE.Mesh(flashGeo, muzzleMat);
  muzzleFlash.position.set(0.44 * scale, 0.14 * scale, 0);
  muzzleFlash.visible = false;
  pivot.add(muzzleFlash);

  return { pivot, restYaw, muzzleFlash };
}

function createMiniJet(jetMat: THREE.Material, canopyMat: THREE.Material): THREE.Group {
  const jet = new THREE.Group();

  // Fuselage
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.26, 6), jetMat);
  body.rotation.z = -Math.PI / 2;
  body.position.y = 0.035;
  body.castShadow = true;
  jet.add(body);

  // Swept delta wings
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.04, 0);
  wingShape.lineTo(-0.08, 0.14);
  wingShape.lineTo(-0.11, 0.12);
  wingShape.lineTo(-0.06, 0);
  wingShape.lineTo(-0.11, -0.12);
  wingShape.lineTo(-0.08, -0.14);
  wingShape.closePath();

  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.012,
    bevelEnabled: false
  });
  wingGeo.rotateX(-Math.PI / 2);
  const wings = new THREE.Mesh(wingGeo, jetMat);
  wings.position.y = 0.025;
  wings.castShadow = true;
  jet.add(wings);

  // Twin canted tail fins
  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.045, 0.008), jetMat);
    fin.position.set(-0.095, 0.055, side * 0.03);
    fin.rotation.x = side * 0.28;
    jet.add(fin);
  }

  // Canopy
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.022), canopyMat);
  canopy.position.set(0.04, 0.052, 0);
  jet.add(canopy);

  return jet;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

// ---------------------------------------------------------------------------
// Exact CPU triangle splitter for breaking any 3D warship cleanly in half
// ---------------------------------------------------------------------------
interface ClipVertex {
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  u: number;
  v: number;
}

function lerpClipVertex(a: ClipVertex, b: ClipVertex, t: number): ClipVertex {
  let nx = a.nx + (b.nx - a.nx) * t;
  let ny = a.ny + (b.ny - a.ny) * t;
  let nz = a.nz + (b.nz - a.nz) * t;
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen > 1e-5) {
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
  }
  return {
    px: a.px + (b.px - a.px) * t,
    py: a.py + (b.py - a.py) * t,
    pz: a.pz + (b.pz - a.pz) * t,
    nx,
    ny,
    nz,
    u: a.u + (b.u - a.u) * t,
    v: a.v + (b.v - a.v) * t
  };
}

function clipGeometryAtLocalX(
  sourceGeo: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  splitX: number,
  keepPositive: boolean
): THREE.BufferGeometry | null {
  const nonIndexed = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo;
  const posAttr = nonIndexed.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    if (nonIndexed !== sourceGeo) nonIndexed.dispose();
    return null;
  }
  const normAttr = nonIndexed.getAttribute('normal');
  const uvAttr = nonIndexed.getAttribute('uv');
  const hasUv = Boolean(uvAttr);

  const normalMat = new THREE.Matrix3().getNormalMatrix(relMatrix);
  const tmpPos = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();

  const readVert = (idx: number): ClipVertex => {
    tmpPos.set(posAttr.getX(idx), posAttr.getY(idx), posAttr.getZ(idx)).applyMatrix4(relMatrix);
    if (normAttr) {
      tmpNorm
        .set(normAttr.getX(idx), normAttr.getY(idx), normAttr.getZ(idx))
        .applyMatrix3(normalMat)
        .normalize();
    } else {
      tmpNorm.set(0, 1, 0);
    }
    return {
      px: tmpPos.x,
      py: tmpPos.y,
      pz: tmpPos.z,
      nx: tmpNorm.x,
      ny: tmpNorm.y,
      nz: tmpNorm.z,
      u: uvAttr ? uvAttr.getX(idx) : 0,
      v: uvAttr ? uvAttr.getY(idx) : 0
    };
  };

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];

  const pushTri = (a: ClipVertex, b: ClipVertex, c: ClipVertex) => {
    outPos.push(a.px, a.py, a.pz, b.px, b.py, b.pz, c.px, c.py, c.pz);
    outNorm.push(a.nx, a.ny, a.nz, b.nx, b.ny, b.nz, c.nx, c.ny, c.nz);
    if (hasUv) {
      outUv.push(a.u, a.v, b.u, b.v, c.u, c.v);
    }
  };

  const sign = keepPositive ? 1 : -1;
  const triCount = Math.floor(posAttr.count / 3);

  for (let t = 0; t < triCount; t += 1) {
    const v0 = readVert(t * 3);
    const v1 = readVert(t * 3 + 1);
    const v2 = readVert(t * 3 + 2);

    const d0 = (v0.px - splitX) * sign;
    const d1 = (v1.px - splitX) * sign;
    const d2 = (v2.px - splitX) * sign;

    const in0 = d0 >= 0;
    const in1 = d1 >= 0;
    const in2 = d2 >= 0;
    const inCount = (in0 ? 1 : 0) + (in1 ? 1 : 0) + (in2 ? 1 : 0);

    if (inCount === 0) continue;
    if (inCount === 3) {
      pushTri(v0, v1, v2);
      continue;
    }

    if (inCount === 1) {
      let a: ClipVertex;
      let b: ClipVertex;
      let c: ClipVertex;
      let da: number;
      let db: number;
      let dc: number;
      if (in0) {
        a = v0; b = v1; c = v2; da = d0; db = d1; dc = d2;
      } else if (in1) {
        a = v1; b = v2; c = v0; da = d1; db = d2; dc = d0;
      } else {
        a = v2; b = v0; c = v1; da = d2; db = d0; dc = d1;
      }
      const ab = lerpClipVertex(a, b, da / (da - db));
      const ac = lerpClipVertex(a, c, da / (da - dc));
      pushTri(a, ab, ac);
    } else {
      let a: ClipVertex;
      let b: ClipVertex;
      let c: ClipVertex;
      let da: number;
      let db: number;
      let dc: number;
      if (!in2) {
        a = v0; b = v1; c = v2; da = d0; db = d1; dc = d2;
      } else if (!in0) {
        a = v1; b = v2; c = v0; da = d1; db = d2; dc = d0;
      } else {
        a = v2; b = v0; c = v1; da = d2; db = d0; dc = d1;
      }
      const ac = lerpClipVertex(a, c, da / (da - dc));
      const bc = lerpClipVertex(b, c, db / (db - dc));
      pushTri(a, b, bc);
      pushTri(a, bc, ac);
    }
  }

  if (nonIndexed !== sourceGeo) nonIndexed.dispose();
  if (outPos.length === 0) return null;

  const clipped = new THREE.BufferGeometry();
  clipped.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  clipped.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  if (hasUv) {
    clipped.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
  }
  return clipped;
}

function buildBrokenLinearShip(
  sourceModel: THREE.Group,
  spanLength: number,
  spanWidth: number,
  charMat: THREE.MeshStandardMaterial,
  smokeMat: THREE.MeshBasicMaterial,
  extraDisposables: Array<{ dispose: () => void }>,
  startIntact = false
): { brokenGroup: THREE.Group; smokePuffs: THREE.Mesh[]; brokenRig: BrokenShipAnimRig } {
  const brokenGroup = new THREE.Group();
  const bowPivot = new THREE.Group();
  const sternPivot = new THREE.Group();

  sourceModel.updateMatrixWorld(true);

  const collectedMeshes: Array<{ mesh: THREE.Mesh; matrix: THREE.Matrix4 }> = [];
  sourceModel.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      collectedMeshes.push({ mesh, matrix: mesh.matrixWorld.clone() });
    }
  });

  // Slice every mesh of the original ship cleanly at x = 0 into bow (+X) and stern (-X)
  for (const { mesh, matrix } of collectedMeshes) {
    // Clipped BufferGeometry omits vertex colors; disable vertexColors on cloned sunk materials so halves never render black
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (m instanceof THREE.MeshStandardMaterial && m.vertexColors) {
        m.vertexColors = false;
        m.needsUpdate = true;
      }
    }
    const bowGeo = clipGeometryAtLocalX(mesh.geometry, matrix, 0, true);
    if (bowGeo) {
      const bowMesh = new THREE.Mesh(bowGeo, mesh.material);
      bowMesh.castShadow = true;
      bowMesh.receiveShadow = true;
      bowPivot.add(bowMesh);
    }
    const sternGeo = clipGeometryAtLocalX(mesh.geometry, matrix, 0, false);
    if (sternGeo) {
      const sternMesh = new THREE.Mesh(sternGeo, mesh.material);
      sternMesh.castShadow = true;
      sternMesh.receiveShadow = true;
      sternPivot.add(sternMesh);
    }
  }

  for (const { mesh } of collectedMeshes) {
    if (!mesh.userData.sharedGlbGeometry) {
      mesh.geometry.dispose();
    }
  }

  // Dark charred bulkhead fracture caps at the inner break faces so neither half looks hollow
  const capWidth = Math.min(0.58, spanWidth * 0.58);
  const capGeo = new THREE.BoxGeometry(0.055, 0.22, capWidth);
  const bowCap = new THREE.Mesh(capGeo, charMat);
  bowCap.position.set(0.025, 0.08, 0);
  bowPivot.add(bowCap);

  const sternCap = new THREE.Mesh(capGeo.clone(), charMat);
  sternCap.position.set(-0.025, 0.08, 0);
  sternPivot.add(sternCap);

  // Subtle V-fracture pose: small center gap + opposing pitch (~9-10 deg) & roll (~5.5 deg)
  const targetGap = 0.032;
  const targetBowPosY = -0.02;
  const targetSternPosY = -0.025;
  const targetBowRot: [number, number, number] = [0.095, 0.025, 0.155];
  const targetSternRot: [number, number, number] = [-0.105, -0.025, -0.165];

  // Apply final broken pose first so the strict cell-bounds clamp measures the full tilted extent
  bowPivot.position.set(targetGap, targetBowPosY, 0);
  bowPivot.rotation.set(targetBowRot[0], targetBowRot[1], targetBowRot[2]);

  sternPivot.position.set(-targetGap, targetSternPosY, 0);
  sternPivot.rotation.set(targetSternRot[0], targetSternRot[1], targetSternRot[2]);

  brokenGroup.add(bowPivot, sternPivot);

  // Strict cell-bounds check after tilting so neither broken half ever overflows neighbor cells
  brokenGroup.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(brokenGroup);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxLen = spanLength * 0.94;
  const maxBeam = spanWidth * 0.84;
  let clampScale = 1.0;
  if (size.x > maxLen && size.x > 0.001) {
    clampScale = Math.min(clampScale, maxLen / size.x);
  }
  if (size.z > maxBeam && size.z > 0.001) {
    clampScale = Math.min(clampScale, maxBeam / size.z);
  }
  if (clampScale < 1.0) {
    brokenGroup.scale.setScalar(clampScale);
  }
  brokenGroup.position.set(-center.x * clampScale, 0, -center.z * clampScale);

  // When animating a fresh sinking, start both halves cleanly aligned before cracking apart!
  if (startIntact) {
    bowPivot.position.set(0, 0, 0);
    bowPivot.rotation.set(0, 0, 0);
    sternPivot.position.set(0, 0, 0);
    sternPivot.rotation.set(0, 0, 0);
  }

  // Minimal low dark smoke wisps rising softly from the center fracture seam (no flames!)
  const smokePuffs: THREE.Mesh[] = [];
  const puffGeo = new THREE.SphereGeometry(0.085, 8, 6);
  extraDisposables.push(puffGeo);
  for (let i = 0; i < 2; i += 1) {
    const puff = new THREE.Mesh(puffGeo, smokeMat);
    puff.position.set((i - 0.5) * 0.06, 0.16 + i * 0.12, 0);
    brokenGroup.add(puff);
    smokePuffs.push(puff);
  }

  return {
    brokenGroup,
    smokePuffs,
    brokenRig: {
      bowPivot,
      sternPivot,
      targetGap,
      targetBowPosY,
      targetSternPosY,
      targetBowRot,
      targetSternRot
    }
  };
}

// ---------------------------------------------------------------------------
// Per-class procedural builders
// ---------------------------------------------------------------------------
function buildCarrier(
  halfL: number,
  materials: ShipPalette,
  turrets: TurretRig3D[],
  radars: THREE.Object3D[]
): THREE.Group {
  const g = new THREE.Group();
  const halfB = 0.36;

  // Lower hull with tapered bow
  const lowerHull = new THREE.Mesh(
    createExtrudedHull(
      [
        [-halfL * 0.94, -halfB * 0.7],
        [halfL * 0.52, -halfB * 0.72],
        [halfL * 0.98, 0],
        [halfL * 0.52, halfB * 0.72],
        [-halfL * 0.94, halfB * 0.7]
      ],
      0.22,
      0.02
    ),
    materials.hull
  );
  lowerHull.position.y = -0.06;
  lowerHull.castShadow = true;
  lowerHull.receiveShadow = true;
  g.add(lowerHull);

  // Red waterline boot-top stripe
  const waterline = new THREE.Mesh(
    createExtrudedHull(
      [
        [-halfL * 0.95, -halfB * 0.71],
        [halfL * 0.52, -halfB * 0.73],
        [halfL * 0.99, 0],
        [halfL * 0.52, halfB * 0.73],
        [-halfL * 0.95, halfB * 0.71]
      ],
      0.045,
      0.005
    ),
    materials.waterline
  );
  waterline.position.y = -0.04;
  g.add(waterline);

  // Overhanging angled flight deck
  const deckMat = new THREE.MeshStandardMaterial({
    map: createCarrierDeckTexture(),
    roughness: 0.78,
    metalness: 0.18
  });
  materials.extraDisposables.push(deckMat, deckMat.map!);

  const flightDeck = new THREE.Mesh(
    new THREE.BoxGeometry(halfL * 1.94, 0.05, halfB * 2.18),
    deckMat
  );
  flightDeck.position.set(0, 0.2, 0);
  flightDeck.castShadow = true;
  flightDeck.receiveShadow = true;
  g.add(flightDeck);

  // Starboard bridge island (+Z side)
  const islandBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.34, 0.18),
    materials.superstructure
  );
  islandBase.position.set(-0.45, 0.39, halfB * 0.76);
  islandBase.castShadow = true;
  islandBase.receiveShadow = true;
  g.add(islandBase);

  const bridgeWindows = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.05, 0.19),
    materials.windowGlow
  );
  bridgeWindows.position.set(-0.28, 0.48, halfB * 0.76);
  g.add(bridgeWindows);

  // Radar mast + rotating dish
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.032, 0.34, 8),
    materials.darkSteel
  );
  mast.position.set(-0.56, 0.72, halfB * 0.76);
  mast.castShadow = true;
  g.add(mast);

  const radarPivot = new THREE.Group();
  radarPivot.position.set(-0.56, 0.89, halfB * 0.76);
  const radarBar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.22), materials.accentTrim);
  radarPivot.add(radarBar);
  g.add(radarPivot);
  radars.push(radarPivot);

  // 3 stylized Mini-Jets parked on deck
  const jetSpecs: Array<{ x: number; z: number; rotY: number }> = [
    { x: halfL * 0.48, z: -0.14, rotY: 0.08 },
    { x: 0.25, z: 0.14, rotY: -0.35 },
    { x: -halfL * 0.56, z: -0.16, rotY: 0.42 }
  ];
  for (const spec of jetSpecs) {
    const jet = createMiniJet(materials.jetBody, materials.windowGlow);
    jet.position.set(spec.x, 0.228, spec.z);
    jet.rotation.y = spec.rotY;
    g.add(jet);
  }

  // Small CIWS / defense turret on stern corner for subtle firing cue
  const ciws = createTurretRig(0.45, false, materials.superstructure, materials.darkSteel, materials.muzzleFlash, 0);
  ciws.pivot.position.set(halfL * 0.82, 0.22, halfB * 0.78);
  g.add(ciws.pivot);
  turrets.push(ciws);

  return g;
}

function buildBattleship(
  halfL: number,
  materials: ShipPalette,
  turrets: TurretRig3D[],
  radars: THREE.Object3D[]
): THREE.Group {
  const g = new THREE.Group();
  const halfB = 0.34;

  // Armored flared hull
  const hull = new THREE.Mesh(
    createExtrudedHull(
      [
        [-halfL * 0.94, -halfB * 0.62],
        [-halfL * 0.35, -halfB * 0.92],
        [halfL * 0.32, -halfB * 0.9],
        [halfL * 0.78, -halfB * 0.48],
        [halfL, 0],
        [halfL * 0.78, halfB * 0.48],
        [halfL * 0.32, halfB * 0.9],
        [-halfL * 0.35, halfB * 0.92],
        [-halfL * 0.94, halfB * 0.62]
      ],
      0.22,
      0.025
    ),
    materials.hull
  );
  hull.position.y = -0.05;
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Textured main deck inlay
  const deckMat = new THREE.MeshStandardMaterial({
    map: createWarshipDeckTexture(false),
    roughness: 0.72,
    metalness: 0.28
  });
  materials.extraDisposables.push(deckMat, deckMat.map!);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(halfL * 1.48, 0.02, halfB * 1.38), deckMat);
  deck.position.set(-0.08, 0.19, 0);
  deck.receiveShadow = true;
  g.add(deck);

  // Stepped midship citadel
  const citadel1 = new THREE.Mesh(
    new THREE.BoxGeometry(halfL * 0.72, 0.18, halfB * 1.05),
    materials.superstructure
  );
  citadel1.position.set(-0.08, 0.28, 0);
  citadel1.castShadow = true;
  citadel1.receiveShadow = true;
  g.add(citadel1);

  const bridgeTower = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.28, 0.28),
    materials.superstructure
  );
  bridgeTower.position.set(0.14, 0.46, 0);
  bridgeTower.castShadow = true;
  g.add(bridgeTower);

  const bridgeGlass = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.045, 0.22),
    materials.windowGlow
  );
  bridgeGlass.position.set(0.15, 0.54, 0);
  g.add(bridgeGlass);

  // Dual raked smokestacks
  for (const fx of [-0.22, -0.48]) {
    const funnel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.065, 0.085, 0.24, 10),
      materials.darkSteel
    );
    funnel.position.set(fx, 0.45, 0);
    funnel.rotation.z = 0.16;
    funnel.castShadow = true;
    g.add(funnel);
  }

  // Tall fire-control mast & rotating radar
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.032, 0.32, 8),
    materials.darkSteel
  );
  mast.position.set(0.14, 0.74, 0);
  mast.castShadow = true;
  g.add(mast);

  const radarPivot = new THREE.Group();
  radarPivot.position.set(0.14, 0.9, 0);
  radarPivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.04, 0.2), materials.accentTrim));
  g.add(radarPivot);
  radars.push(radarPivot);

  // 3 rotating twin-gun 3D turrets (2 superfiring bow, 1 stern)
  const turretA = createTurretRig(
    0.92,
    true,
    materials.superstructure,
    materials.darkSteel,
    materials.muzzleFlash,
    0
  );
  turretA.pivot.position.set(halfL * 0.56, 0.19, 0);
  g.add(turretA.pivot);
  turrets.push(turretA);

  const turretB = createTurretRig(
    0.88,
    true,
    materials.superstructure,
    materials.darkSteel,
    materials.muzzleFlash,
    0
  );
  turretB.pivot.position.set(halfL * 0.29, 0.28, 0);
  g.add(turretB.pivot);
  turrets.push(turretB);

  const turretC = createTurretRig(
    0.92,
    true,
    materials.superstructure,
    materials.darkSteel,
    materials.muzzleFlash,
    Math.PI
  );
  turretC.pivot.position.set(-halfL * 0.62, 0.19, 0);
  g.add(turretC.pivot);
  turrets.push(turretC);

  return g;
}

function buildCruiser(
  halfL: number,
  materials: ShipPalette,
  turrets: TurretRig3D[],
  radars: THREE.Object3D[]
): THREE.Group {
  const g = new THREE.Group();
  const halfB = 0.29;

  const hull = new THREE.Mesh(
    createExtrudedHull(
      [
        [-halfL * 0.96, -halfB * 0.6],
        [-halfL * 0.2, -halfB * 0.88],
        [halfL * 0.38, -halfB * 0.84],
        [halfL, 0],
        [halfL * 0.38, halfB * 0.84],
        [-halfL * 0.2, halfB * 0.88],
        [-halfL * 0.96, halfB * 0.6]
      ],
      0.19,
      0.02
    ),
    materials.hull
  );
  hull.position.y = -0.05;
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Deck with stern helipad
  const deckMat = new THREE.MeshStandardMaterial({
    map: createWarshipDeckTexture(true),
    roughness: 0.72,
    metalness: 0.25
  });
  materials.extraDisposables.push(deckMat, deckMat.map!);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(halfL * 1.44, 0.02, halfB * 1.28), deckMat);
  deck.position.set(-0.14, 0.16, 0);
  deck.receiveShadow = true;
  g.add(deck);

  // Forward VLS missile bay
  const vls = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.22), materials.darkSteel);
  vls.position.set(halfL * 0.34, 0.18, 0);
  g.add(vls);

  // Angled Aegis-style superstructure
  const superBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.22, 0.3),
    materials.superstructure
  );
  superBase.position.set(-0.02, 0.26, 0);
  superBase.castShadow = true;
  g.add(superBase);

  const upperBridge = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.18, 0.24),
    materials.superstructure
  );
  upperBridge.position.set(0.1, 0.44, 0);
  upperBridge.castShadow = true;
  g.add(upperBridge);

  const bridgeGlass = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.04, 0.19),
    materials.windowGlow
  );
  bridgeGlass.position.set(0.11, 0.49, 0);
  g.add(bridgeGlass);

  // Mast + rotating radar
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.026, 0.28, 8),
    materials.darkSteel
  );
  mast.position.set(0.06, 0.65, 0);
  g.add(mast);

  const radarPivot = new THREE.Group();
  radarPivot.position.set(0.06, 0.79, 0);
  radarPivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.18), materials.accentTrim));
  g.add(radarPivot);
  radars.push(radarPivot);

  // Bow turret
  const bowTurret = createTurretRig(
    0.72,
    false,
    materials.superstructure,
    materials.darkSteel,
    materials.muzzleFlash,
    0
  );
  bowTurret.pivot.position.set(halfL * 0.62, 0.16, 0);
  g.add(bowTurret.pivot);
  turrets.push(bowTurret);

  return g;
}

function buildSubmarine(halfL: number, materials: ShipPalette): THREE.Group {
  const g = new THREE.Group();

  // Sleek dark hydrodynamic teardrop hull (scaled sphere/capsule combo)
  const hullBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, halfL * 1.38, 8, 16), materials.subHull);
  hullBody.rotation.z = Math.PI / 2;
  hullBody.scale.set(1, 0.72, 1.05);
  hullBody.position.y = 0.02;
  hullBody.castShadow = true;
  hullBody.receiveShadow = true;
  g.add(hullBody);

  // Conning tower (sail)
  const sail = new THREE.Mesh(
    createExtrudedHull(
      [
        [-0.24, -0.075],
        [0.14, -0.08],
        [0.24, 0],
        [0.14, 0.08],
        [-0.24, 0.075]
      ],
      0.24,
      0.014
    ),
    materials.subHull
  );
  sail.position.set(0.14, 0.11, 0);
  sail.castShadow = true;
  g.add(sail);

  // Fairwater diving planes on the sail
  const planes = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.02, 0.42), materials.darkSteel);
  planes.position.set(0.18, 0.25, 0);
  g.add(planes);

  // Periscope + radar mast
  const periscope = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.015, 0.22, 8),
    materials.accentTrim
  );
  periscope.position.set(0.18, 0.44, 0);
  g.add(periscope);

  const periscopeHead = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.022, 0.022), materials.windowGlow);
  periscopeHead.position.set(0.2, 0.54, 0);
  g.add(periscopeHead);

  const antenna = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.01, 0.18, 6),
    materials.darkSteel
  );
  antenna.position.set(0.04, 0.42, 0);
  g.add(antenna);

  // Stern vertical fin
  const sternFin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.025), materials.darkSteel);
  sternFin.position.set(-halfL * 0.78, 0.11, 0);
  g.add(sternFin);

  return g;
}

function buildDestroyer(
  halfL: number,
  materials: ShipPalette,
  turrets: TurretRig3D[],
  radars: THREE.Object3D[]
): THREE.Group {
  const g = new THREE.Group();
  const halfB = 0.25;

  // Sharp angular stealth hull
  const hull = new THREE.Mesh(
    createExtrudedHull(
      [
        [-halfL * 0.94, -halfB * 0.62],
        [halfL * 0.24, -halfB * 0.85],
        [halfL, 0],
        [halfL * 0.24, halfB * 0.85],
        [-halfL * 0.94, halfB * 0.62]
      ],
      0.17,
      0.018
    ),
    materials.hull
  );
  hull.position.y = -0.04;
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Stealth angled deckhouse
  const house = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.2, 0.26),
    materials.superstructure
  );
  house.position.set(-0.08, 0.23, 0);
  house.castShadow = true;
  g.add(house);

  const bridgeGlass = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.04, 0.21),
    materials.windowGlow
  );
  bridgeGlass.position.set(0.14, 0.29, 0);
  g.add(bridgeGlass);

  // Raked stealth mast
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.026, 0.26, 6),
    materials.darkSteel
  );
  mast.position.set(-0.05, 0.44, 0);
  mast.rotation.z = 0.14;
  g.add(mast);

  const radarPivot = new THREE.Group();
  radarPivot.position.set(-0.07, 0.57, 0);
  radarPivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.03, 0.15), materials.accentTrim));
  g.add(radarPivot);
  radars.push(radarPivot);

  // Forward gun turret
  const gun = createTurretRig(
    0.66,
    false,
    materials.superstructure,
    materials.darkSteel,
    materials.muzzleFlash,
    0
  );
  gun.pivot.position.set(halfL * 0.5, 0.15, 0);
  g.add(gun.pivot);
  turrets.push(gun);

  return g;
}

interface ShipPalette {
  hull: THREE.MeshStandardMaterial;
  superstructure: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  subHull: THREE.MeshStandardMaterial;
  waterline: THREE.MeshStandardMaterial;
  accentTrim: THREE.MeshStandardMaterial;
  jetBody: THREE.MeshStandardMaterial;
  windowGlow: THREE.MeshStandardMaterial;
  muzzleFlash: THREE.MeshBasicMaterial;
  extraDisposables: Array<{ dispose: () => void }>;
}

interface SteelPbrMaps {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
}

let cachedSteelPbrMaps: SteelPbrMaps | null = null;

function resolveAssetUrl(relativePath: string): string {
  try {
    const base =
      (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    return `${normalizedBase}${relativePath}`;
  } catch {
    return `/${relativePath}`;
  }
}

export function getSharedSteelPbrMaps(): SteelPbrMaps | null {
  if (typeof window === 'undefined') return null;
  if (cachedSteelPbrMaps) return cachedSteelPbrMaps;

  const loader = new THREE.TextureLoader();
  const configure = (tex: THREE.Texture, isColor: boolean): THREE.Texture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.anisotropy = 4;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    return tex;
  };

  cachedSteelPbrMaps = {
    albedo: configure(loader.load(resolveAssetUrl('assets/textures/steel_albedo.webp')), true),
    normal: configure(loader.load(resolveAssetUrl('assets/textures/steel_normal.webp')), false),
    roughness: configure(loader.load(resolveAssetUrl('assets/textures/steel_roughness.webp')), false)
  };
  return cachedSteelPbrMaps;
}

let cachedWakeTrailTex: THREE.CanvasTexture | null = null;
let cachedHullFoamTex: THREE.CanvasTexture | null = null;

/**
 * Generates a very fine, narrow, semi-transparent stern wake trail with delicate
 * twin Kelvin lines and soft fading propeller wash (no chunky white foam blobs).
 */
function getSharedWakeTrailTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedWakeTrailTex) return cachedWakeTrailTex;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 128);

  // Subtle narrow center propeller wash ribbon fading smoothly astern (x=256 -> x=16)
  const centerGrad = ctx.createLinearGradient(254, 64, 24, 64);
  centerGrad.addColorStop(0, 'rgba(220, 238, 248, 0.24)');
  centerGrad.addColorStop(0.35, 'rgba(205, 228, 240, 0.11)');
  centerGrad.addColorStop(1, 'rgba(205, 228, 240, 0)');
  ctx.strokeStyle = centerGrad;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(254, 64);
  ctx.lineTo(30, 64);
  ctx.stroke();

  // Delicate, narrow twin V-kelvin wake lines
  for (const dir of [-1, 1]) {
    const outerGrad = ctx.createLinearGradient(254, 64 + dir * 6, 18, 64 + dir * 32);
    outerGrad.addColorStop(0, 'rgba(232, 245, 252, 0.34)');
    outerGrad.addColorStop(0.45, 'rgba(216, 236, 246, 0.14)');
    outerGrad.addColorStop(1, 'rgba(216, 236, 246, 0)');
    ctx.strokeStyle = outerGrad;
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(254, 64 + dir * 7);
    ctx.quadraticCurveTo(150, 64 + dir * 16, 20, 64 + dir * 31);
    ctx.stroke();

    const innerGrad = ctx.createLinearGradient(254, 64 + dir * 4, 48, 64 + dir * 18);
    innerGrad.addColorStop(0, 'rgba(224, 240, 249, 0.20)');
    innerGrad.addColorStop(0.5, 'rgba(210, 232, 244, 0.07)');
    innerGrad.addColorStop(1, 'rgba(210, 232, 244, 0)');
    ctx.strokeStyle = innerGrad;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(254, 64 + dir * 4);
    ctx.quadraticCurveTo(165, 64 + dir * 10, 50, 64 + dir * 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cachedWakeTrailTex = tex;
  return tex;
}

/**
 * Generates a razor-fine, soft, semi-transparent waterline bow-wave and hull-edge
 * hairline (replaces chunky blurry foam blobs around ships).
 */
function getSharedHullFoamTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedHullFoamTex) return cachedHullFoamTex;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 128);

  // Subtle narrow waterline contact lines along port & starboard flanks converging at +X bow
  for (const dir of [-1, 1]) {
    const flankGrad = ctx.createLinearGradient(244, 64, 18, 64);
    flankGrad.addColorStop(0, 'rgba(235, 246, 252, 0.42)');
    flankGrad.addColorStop(0.22, 'rgba(220, 238, 248, 0.22)');
    flankGrad.addColorStop(0.75, 'rgba(210, 232, 244, 0.12)');
    flankGrad.addColorStop(1, 'rgba(210, 232, 244, 0)');

    ctx.strokeStyle = flankGrad;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(244, 64);
    ctx.quadraticCurveTo(192, 64 + dir * 24, 128, 64 + dir * 27);
    ctx.quadraticCurveTo(64, 64 + dir * 26, 22, 64 + dir * 20);
    ctx.stroke();

    // Very faint outer bow-wave ripple line
    const bowGrad = ctx.createLinearGradient(246, 64, 120, 64 + dir * 44);
    bowGrad.addColorStop(0, 'rgba(235, 246, 252, 0.26)');
    bowGrad.addColorStop(0.5, 'rgba(218, 236, 246, 0.10)');
    bowGrad.addColorStop(1, 'rgba(218, 236, 246, 0)');
    ctx.strokeStyle = bowGrad;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(246, 64);
    ctx.quadraticCurveTo(196, 64 + dir * 28, 122, 64 + dir * 43);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cachedHullFoamTex = tex;
  return tex;
}

function createShipPalette(isSunk: boolean): ShipPalette {
  const hullColor = isSunk ? 0x222830 : 0x6e7985;
  const superColor = isSunk ? 0x2b313a : 0x7d8894;
  const darkColor = isSunk ? 0x181c22 : 0x4e565e;
  const subColor = isSunk ? 0x181d24 : 0x3b434c;
  const steelMaps = getSharedSteelPbrMaps();
  const normalScale = new THREE.Vector2(0.32, 0.32);

  return {
    hull: new THREE.MeshStandardMaterial({
      color: hullColor,
      map: steelMaps?.albedo ?? null,
      normalMap: steelMaps?.normal ?? null,
      normalScale,
      roughnessMap: steelMaps?.roughness ?? null,
      roughness: isSunk ? 0.94 : 0.82,
      metalness: isSunk ? 0.10 : 0.18,
      envMapIntensity: 0.45
    }),
    superstructure: new THREE.MeshStandardMaterial({
      color: superColor,
      map: steelMaps?.albedo ?? null,
      normalMap: steelMaps?.normal ?? null,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: steelMaps?.roughness ?? null,
      roughness: isSunk ? 0.92 : 0.80,
      metalness: isSunk ? 0.10 : 0.16,
      envMapIntensity: 0.45
    }),
    darkSteel: new THREE.MeshStandardMaterial({
      color: darkColor,
      normalMap: steelMaps?.normal ?? null,
      normalScale: new THREE.Vector2(0.26, 0.26),
      roughnessMap: steelMaps?.roughness ?? null,
      roughness: isSunk ? 0.92 : 0.85,
      metalness: isSunk ? 0.12 : 0.22,
      envMapIntensity: 0.42
    }),
    subHull: new THREE.MeshStandardMaterial({
      color: subColor,
      map: steelMaps?.albedo ?? null,
      normalMap: steelMaps?.normal ?? null,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughnessMap: steelMaps?.roughness ?? null,
      roughness: isSunk ? 0.94 : 0.84,
      metalness: isSunk ? 0.10 : 0.18,
      envMapIntensity: 0.42
    }),
    waterline: new THREE.MeshStandardMaterial({
      color: isSunk ? 0x2b1718 : 0x922323,
      roughness: isSunk ? 0.88 : 0.52,
      metalness: isSunk ? 0.12 : 0.28
    }),
    accentTrim: new THREE.MeshStandardMaterial({
      color: isSunk ? 0x3b424c : 0xd8a84e,
      roughness: isSunk ? 0.82 : 0.28,
      metalness: isSunk ? 0.25 : 0.85
    }),
    jetBody: new THREE.MeshStandardMaterial({
      color: isSunk ? 0x333a44 : 0xc2d0e0,
      roughness: isSunk ? 0.85 : 0.32,
      metalness: isSunk ? 0.2 : 0.68
    }),
    windowGlow: new THREE.MeshStandardMaterial({
      color: 0x0b1420,
      emissive: isSunk ? 0x000000 : 0x67e8f9,
      emissiveIntensity: isSunk ? 0 : 1.15,
      roughness: 0.12,
      metalness: 0.88
    }),
    muzzleFlash: new THREE.MeshBasicMaterial({
      color: 0xfff0a0,
      transparent: true,
      opacity: 0.96
    }),
    extraDisposables: []
  };
}

/**
 * Create a full 3D warship instance (with optional `.glb` override support).
 */
export function createShipInstance3D(
  ship: PlacedShipDto | SunkShipDto,
  boardWidth: number,
  boardHeight: number,
  isFlagship: boolean,
  animateSinking?: { wasAfloat: boolean }
): ShipInstance3D {
  preloadDefaultShipModels();
  const isSunk = 'isSunk' in ship ? ship.isSunk : true;
  const shouldAnimateSink = Boolean(isSunk && animateSinking);
  const key = `${ship.ownerId ?? 'own'}:${ship.templateId}`;
  const shipClass = ship.shipClass.toUpperCase();

  const root = new THREE.Group();
  const bobGroup = new THREE.Group();
  root.add(bobGroup);

  const turrets: TurretRig3D[] = [];
  const radars: THREE.Object3D[] = [];
  const palette = createShipPalette(isSunk);
  let sunkSmokePuffs: THREE.Mesh[] = [];
  let brokenRig: BrokenShipAnimRig | null = null;

  const charMat = new THREE.MeshStandardMaterial({
    color: 0x121417,
    roughness: 0.96,
    metalness: 0.08
  });
  const sunkSmokeMat = new THREE.MeshBasicMaterial({
    color: 0x1c222a,
    transparent: true,
    opacity: 0.38,
    depthWrite: false
  });
  palette.extraDisposables.push(charMat, sunkSmokeMat);

  const halfL = Math.max(0.75, ship.length * 0.46);
  const glbTemplate = glbTemplateCache.get(shipClass);

  // Detect whether this ship occupies a non-linear 2D shape (2x2, L, T, Plus, Z, S, U)
  const xs = ship.cells.map((c) => c.x);
  const ys = ship.cells.map((c) => c.y);
  const minX = xs.length > 0 ? Math.min(...xs) : ship.origin.x;
  const maxX = xs.length > 0 ? Math.max(...xs) : ship.origin.x;
  const minY = ys.length > 0 ? Math.min(...ys) : ship.origin.y;
  const maxY = ys.length > 0 ? Math.max(...ys) : ship.origin.y;
  const spanX = maxX - minX + 1;
  const spanY = maxY - minY + 1;
  const isNonLinear2D = spanX > 1 && spanY > 1;

  const centerGridX = (minX + maxX + 1) * 0.5;
  const centerGridY = (minY + maxY + 1) * 0.5;
  const worldX = centerGridX - boardWidth * 0.5;
  const worldZ = centerGridY - boardHeight * 0.5;

  const glbClonedMaterials: THREE.MeshStandardMaterial[] = [];
  let usedGlb = false;
  let modelGroup: THREE.Group;
  if (isNonLinear2D) {
    // Cohesive, connected 3D multi-hull naval vessel for 2D commander shapes
    // (L-Cruiser, 2x2 Fortress, T-Carrier, Cross-Flagship, Z-Corsair, S-Carrier, U-Command)
    // When sunk, splits cleanly between primary segments into two gently tilted halves!
    modelGroup = new THREE.Group();
    const halfAGroup = new THREE.Group();
    const halfBGroup = new THREE.Group();
    const splitAlongX = spanX >= spanY;
    const isCellInHalfA = (c: { x: number; y: number }): boolean =>
      splitAlongX ? c.x + 0.5 < centerGridX : c.y + 0.5 < centerGridY;

    if (isSunk) {
      modelGroup.add(halfAGroup, halfBGroup);
    }

    const deckTex = createWarshipDeckTexture(shipClass !== 'CVN');
    palette.extraDisposables.push(deckTex);
    const deckMat = new THREE.MeshStandardMaterial({
      map: deckTex,
      roughness: isSunk ? 0.9 : 0.62,
      metalness: isSunk ? 0.16 : 0.35,
      color: isSunk ? 0x262c34 : 0xdbe3ec
    });
    palette.extraDisposables.push(deckMat);

    const lifeboatMat = new THREE.MeshStandardMaterial({
      color: isSunk ? 0x333c47 : 0xe2e8f0,
      roughness: isSunk ? 0.85 : 0.45,
      metalness: 0.15
    });
    palette.extraDisposables.push(lifeboatMat);

    const cellSet = new Set(ship.cells.map((c) => `${c.x},${c.y}`));
    const hasNeighbor = (x: number, y: number) => cellSet.has(`${x},${y}`);

    let bridgeCellIdx = 0;
    let bestNeighborCount = -1;
    for (let i = 0; i < ship.cells.length; i += 1) {
      const c = ship.cells[i]!;
      const nCount =
        (hasNeighbor(c.x + 1, c.y) ? 1 : 0) +
        (hasNeighbor(c.x - 1, c.y) ? 1 : 0) +
        (hasNeighbor(c.x, c.y + 1) ? 1 : 0) +
        (hasNeighbor(c.x, c.y - 1) ? 1 : 0);
      if (nCount > bestNeighborCount) {
        bestNeighborCount = nCount;
        bridgeCellIdx = i;
      }
    }

    const coreHullGeo = new THREE.BoxGeometry(0.82, 0.24, 0.82);
    const coreWaterlineGeo = new THREE.BoxGeometry(0.85, 0.08, 0.85);
    const coreDeckGeo = new THREE.BoxGeometry(0.74, 0.04, 0.74);
    const connXGeo = new THREE.BoxGeometry(0.36, 0.23, 0.7);
    const connXDeckGeo = new THREE.BoxGeometry(0.38, 0.042, 0.62);
    const connZGeo = new THREE.BoxGeometry(0.7, 0.23, 0.36);
    const connZDeckGeo = new THREE.BoxGeometry(0.62, 0.042, 0.38);
    const prowGeo = new THREE.ConeGeometry(0.26, 0.24, 4);
    prowGeo.rotateY(Math.PI * 0.25);

    for (let idx = 0; idx < ship.cells.length; idx += 1) {
      const c = ship.cells[idx]!;
      const targetParent = isSunk ? (isCellInHalfA(c) ? halfAGroup : halfBGroup) : modelGroup;
      const lx = c.x + 0.5 - centerGridX;
      const lz = c.y + 0.5 - centerGridY;

      const right = hasNeighbor(c.x + 1, c.y);
      const left = hasNeighbor(c.x - 1, c.y);
      const down = hasNeighbor(c.x, c.y + 1);
      const up = hasNeighbor(c.x, c.y - 1);
      const neighborCount = (right ? 1 : 0) + (left ? 1 : 0) + (down ? 1 : 0) + (up ? 1 : 0);

      const hullBlock = new THREE.Mesh(coreHullGeo, palette.hull);
      hullBlock.position.set(lx, 0.08, lz);
      hullBlock.castShadow = true;
      hullBlock.receiveShadow = true;
      targetParent.add(hullBlock);

      const waterline = new THREE.Mesh(coreWaterlineGeo, palette.waterline);
      waterline.position.set(lx, -0.02, lz);
      targetParent.add(waterline);

      const deck = new THREE.Mesh(coreDeckGeo, deckMat);
      deck.position.set(lx, 0.21, lz);
      deck.receiveShadow = true;
      targetParent.add(deck);

      if (right && (!isSunk || isCellInHalfA(c) === isCellInHalfA({ x: c.x + 1, y: c.y }))) {
        const cx = new THREE.Mesh(connXGeo, palette.hull);
        cx.position.set(lx + 0.5, 0.08, lz);
        cx.castShadow = true;
        cx.receiveShadow = true;
        targetParent.add(cx);

        const cdx = new THREE.Mesh(connXDeckGeo, deckMat);
        cdx.position.set(lx + 0.5, 0.21, lz);
        targetParent.add(cdx);
      }
      if (down && (!isSunk || isCellInHalfA(c) === isCellInHalfA({ x: c.x, y: c.y + 1 }))) {
        const cz = new THREE.Mesh(connZGeo, palette.hull);
        cz.position.set(lx, 0.08, lz + 0.5);
        cz.castShadow = true;
        cz.receiveShadow = true;
        targetParent.add(cz);

        const cdz = new THREE.Mesh(connZDeckGeo, deckMat);
        cdz.position.set(lx, 0.21, lz + 0.5);
        targetParent.add(cdz);
      }

      if (neighborCount === 1) {
        const prow = new THREE.Mesh(prowGeo, palette.hull);
        prow.scale.set(0.82, 0.68, 0.82);
        if (left) {
          prow.rotation.z = -Math.PI * 0.5;
          prow.position.set(lx + 0.41, 0.09, lz);
        } else if (right) {
          prow.rotation.z = Math.PI * 0.5;
          prow.position.set(lx - 0.41, 0.09, lz);
        } else if (up) {
          prow.rotation.x = Math.PI * 0.5;
          prow.position.set(lx, 0.09, lz + 0.41);
        } else {
          prow.rotation.x = -Math.PI * 0.5;
          prow.position.set(lx, 0.09, lz - 0.41);
        }
        prow.castShadow = true;
        targetParent.add(prow);
      }

      if (idx === bridgeCellIdx) {
        const lowerSuper = new THREE.Mesh(
          new THREE.BoxGeometry(0.56, 0.18, 0.56),
          palette.superstructure
        );
        lowerSuper.position.set(lx, 0.31, lz);
        lowerSuper.castShadow = true;
        targetParent.add(lowerSuper);

        const upperBridge = new THREE.Mesh(
          new THREE.BoxGeometry(0.38, 0.17, 0.38),
          palette.superstructure
        );
        upperBridge.position.set(lx, 0.48, lz);
        upperBridge.castShadow = true;
        targetParent.add(upperBridge);

        const bridgeWin = new THREE.Mesh(
          new THREE.BoxGeometry(0.4, 0.055, 0.24),
          palette.windowGlow
        );
        bridgeWin.position.set(lx, 0.5, lz);
        targetParent.add(bridgeWin);

        const funnel = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.085, 0.24, 8),
          palette.darkSteel
        );
        funnel.position.set(lx - 0.14, 0.44, lz + 0.14);
        funnel.castShadow = true;
        targetParent.add(funnel);

        const mast = new THREE.Mesh(
          new THREE.CylinderGeometry(0.02, 0.032, 0.34, 6),
          palette.darkSteel
        );
        mast.position.set(lx + 0.06, 0.72, lz - 0.04);
        targetParent.add(mast);

        const radarPivot = new THREE.Group();
        radarPivot.position.set(lx + 0.06, 0.86, lz - 0.04);
        radarPivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.045, 0.26), palette.accentTrim));
        targetParent.add(radarPivot);
        radars.push(radarPivot);

        for (const side of [-0.34, 0.34]) {
          const boat = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.14, 4, 6), lifeboatMat);
          boat.rotation.z = Math.PI * 0.5;
          boat.position.set(lx, 0.26, lz + side);
          targetParent.add(boat);
        }
      } else if (neighborCount === 1 || idx === (bridgeCellIdx + 1) % ship.cells.length) {
        const restYaw = left ? 0 : right ? Math.PI : up ? -Math.PI * 0.5 : Math.PI * 0.5;
        const tRig = createTurretRig(
          0.74,
          shipClass === 'BB' || shipClass === 'CVN',
          palette.superstructure,
          palette.darkSteel,
          palette.muzzleFlash,
          restYaw
        );
        tRig.pivot.position.set(lx, 0.23, lz);
        targetParent.add(tRig.pivot);
        turrets.push(tRig);
      } else {
        const mount = new THREE.Mesh(
          new THREE.CylinderGeometry(0.14, 0.17, 0.09, 8),
          palette.darkSteel
        );
        mount.position.set(lx, 0.26, lz);
        targetParent.add(mount);
      }
    }

    if (isSunk) {
      if (splitAlongX) {
        halfAGroup.rotation.set(0.08, 0, -0.13);
        halfBGroup.rotation.set(-0.085, 0, 0.135);
      } else {
        halfAGroup.rotation.set(0.13, 0, 0.08);
        halfBGroup.rotation.set(-0.135, 0, -0.085);
      }
      const puffGeo = new THREE.SphereGeometry(0.085, 8, 6);
      palette.extraDisposables.push(puffGeo);
      for (let i = 0; i < 2; i += 1) {
        const puff = new THREE.Mesh(puffGeo, sunkSmokeMat);
        puff.position.set((i - 0.5) * 0.06, 0.18 + i * 0.12, 0);
        modelGroup.add(puff);
        sunkSmokePuffs.push(puff);
      }
    }
  } else if (glbTemplate) {
    usedGlb = true;
    modelGroup = glbTemplate.clone(true);
    modelGroup.position.set(0, 0, 0);
    modelGroup.rotation.set(0, 0, 0);
    modelGroup.scale.set(1, 1, 1);
    // Clone materials per instance so hit-flash / sunk charring never mutates the cached template
    modelGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.sharedGlbGeometry = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = mats.map((m) => {
        const c = m.clone();
        if (c instanceof THREE.MeshStandardMaterial) {
          const isBridgeGlass =
            c.name.toLowerCase().includes('glass') || c.name.toLowerCase().includes('window');
          if (!isBridgeGlass) {
            c.roughness = Math.max(c.roughness, 0.80);
            c.metalness = Math.min(c.metalness, 0.20);
          }
          c.envMapIntensity = 0.32;
          if (isSunk) {
            c.color.multiplyScalar(0.38);
            c.roughness = 0.94;
            c.metalness = 0.10;
          }
          glbClonedMaterials.push(c);
        }
        palette.extraDisposables.push(c);
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
    });
  } else if (shipClass === 'CVN') {
    modelGroup = buildCarrier(halfL, palette, turrets, radars);
  } else if (shipClass === 'BB') {
    modelGroup = buildBattleship(halfL, palette, turrets, radars);
  } else if (shipClass === 'SSN') {
    modelGroup = buildSubmarine(halfL, palette);
  } else if (shipClass === 'DDG') {
    modelGroup = buildDestroyer(halfL, palette, turrets, radars);
  } else {
    modelGroup = buildCruiser(halfL, palette, turrets, radars);
  }

  // Strictly guarantee only a single modelGroup ever sits inside bobGroup
  bobGroup.clear();
  bobGroup.add(modelGroup);

  // Subtle metallic deck railing strips on linear procedural fallback surface warships
  if (!isNonLinear2D && !glbTemplate && shipClass !== 'SSN') {
    const railLen = halfL * 1.48;
    const railZ = shipClass === 'CVN' ? 0.34 : 0.25;
    const railY = shipClass === 'CVN' ? 0.24 : 0.21;
    const railGeo = new THREE.BoxGeometry(railLen, 0.022, 0.014);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, palette.accentTrim);
      rail.position.set(-halfL * 0.08, railY, side * railZ);
      modelGroup.add(rail);
    }
  }

  // Strict exact-fit bounding-box & waterline normalization for linear ships:
  // Keel always down, deck always Y+, bow always +X, centered on cells & anchored at Y=0.
  if (!isNonLinear2D) {
    const spanLength = Math.max(spanX, spanY, 1);
    const spanWidth = Math.max(Math.min(spanX, spanY), 1);
    modelGroup.position.set(0, 0, 0);
    modelGroup.rotation.set(0, 0, 0);
    modelGroup.scale.set(1, 1, 1);
    modelGroup.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(modelGroup);
    const bSize = new THREE.Vector3();
    const bCenter = new THREE.Vector3();
    bbox.getSize(bSize);
    bbox.getCenter(bCenter);

    if (bSize.x > 0.001 && bSize.z > 0.001) {
      const targetLen = spanLength * 0.92;
      const maxBeam = spanWidth * 0.80;
      const scaleX = targetLen / bSize.x;
      const scaleZ = Math.min(scaleX, maxBeam / bSize.z);
      const scaleY = Math.min(1.08, Math.max(0.82, (scaleX + scaleZ) * 0.5));
      modelGroup.scale.set(scaleX, scaleY, scaleZ);
      const yOffset = bbox.min.y > 0.02 ? -(bbox.min.y * scaleY + 0.06) : 0;
      modelGroup.position.set(-bCenter.x * scaleX, yOffset, -bCenter.z * scaleZ);
    }

    // When sunk, split the exact original 3D ship cleanly down the middle into 2 tilted halves!
    if (isSunk && spanLength >= 2) {
      bobGroup.clear();
      const { brokenGroup, smokePuffs, brokenRig: rig } = buildBrokenLinearShip(
        modelGroup,
        spanLength,
        spanWidth,
        charMat,
        sunkSmokeMat,
        palette.extraDisposables,
        shouldAnimateSink
      );
      bobGroup.add(brokenGroup);
      sunkSmokePuffs = smokePuffs;
      brokenRig = rig;
    }
  }

  // Fine, narrow, semi-transparent waterline wake lines & soft stern trail (no foam blobs)
  let wakeGroup: THREE.Group | null = null;
  if (!isSunk) {
    wakeGroup = new THREE.Group();
    const hullFoamTex = getSharedHullFoamTexture();
    const wakeTrailTex = getSharedWakeTrailTexture();

    const wakeHalfX = isNonLinear2D ? spanX * 0.46 : Math.max(spanX, spanY) * 0.46;
    const wakeHalfZ = isNonLinear2D ? spanY * 0.44 : 0.34;

    if (hullFoamTex) {
      const hullFoamMat = new THREE.MeshBasicMaterial({
        map: hullFoamTex,
        transparent: true,
        opacity: 0.44,
        depthWrite: false
      });
      palette.extraDisposables.push(hullFoamMat);

      const foamPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(wakeHalfX * 2.12, wakeHalfZ * 1.95),
        hullFoamMat
      );
      foamPlane.rotation.x = -Math.PI / 2;
      foamPlane.position.y = 0.018;
      foamPlane.renderOrder = 2;
      wakeGroup.add(foamPlane);
    }

    // Delicate narrow stern wake lines trailing astern (-X) for linear warships
    if (!isNonLinear2D && wakeTrailTex) {
      const sternMat = new THREE.MeshBasicMaterial({
        map: wakeTrailTex,
        transparent: true,
        opacity: 0.42,
        depthWrite: false
      });
      palette.extraDisposables.push(sternMat);

      const wakeLen = Math.min(1.45, Math.max(0.75, Math.max(spanX, spanY) * 0.30));
      const wakeWidth = Math.max(0.46, wakeHalfZ * 1.45);
      const sternGeo = new THREE.PlaneGeometry(wakeLen, wakeWidth);
      sternGeo.rotateX(-Math.PI / 2);
      const sternWake = new THREE.Mesh(sternGeo, sternMat);
      sternWake.position.set(-wakeHalfX * 0.94 - wakeLen * 0.48, 0.016, 0);
      sternWake.renderOrder = 2;
      wakeGroup.add(sternWake);
    }

    root.add(wakeGroup);
  } else {
    // Subtle dark wreck outline + muted waterline foam hugging the exact occupied cells
    const wreckOutlineMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const wreckFoamMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    palette.extraDisposables.push(wreckOutlineMat, wreckFoamMat);

    if (isNonLinear2D) {
      const tileGeo = new THREE.PlaneGeometry(0.92, 0.92);
      tileGeo.rotateX(-Math.PI / 2);
      for (const c of ship.cells) {
        const lx = c.x + 0.5 - centerGridX;
        const lz = c.y + 0.5 - centerGridY;
        const patch = new THREE.Mesh(tileGeo, wreckOutlineMat);
        patch.position.set(lx, 0.022, lz);
        root.add(patch);
      }
    } else {
      const spanLen = Math.max(spanX, spanY, 1);
      const collarGeo = new THREE.RingGeometry(0.84, 1.0, 28);
      collarGeo.rotateX(-Math.PI / 2);
      const foam = new THREE.Mesh(collarGeo, wreckFoamMat);
      foam.scale.set(spanLen * 0.47, 1, 0.42);
      foam.position.y = 0.024;
      root.add(foam);
    }
  }

  // Optional Flagship shield dome & Aegis ECM jamming ring (toggled dynamically)
  let shieldMesh: THREE.Mesh | null = null;
  let ecmRing: THREE.Mesh | null = null;

  if (isFlagship) {
    const radiusX = isNonLinear2D ? spanX * 0.56 : halfL * 1.12;
    const radiusZ = isNonLinear2D ? spanY * 0.56 : 0.58;
    const shieldGeo = new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const shieldMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.16,
      wireframe: true,
      depthWrite: false
    });
    shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    shieldMesh.scale.set(radiusX, 0.72, radiusZ);
    shieldMesh.position.y = 0.04;
    shieldMesh.visible = false;
    bobGroup.add(shieldMesh);

    const ecmRadius = Math.max(radiusX, radiusZ);
    const ecmGeo = new THREE.RingGeometry(ecmRadius * 0.92, ecmRadius * 1.06, 36);
    ecmGeo.rotateX(-Math.PI / 2);
    const ecmMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    ecmRing = new THREE.Mesh(ecmGeo, ecmMat);
    ecmRing.position.y = 0.08;
    ecmRing.visible = false;
    bobGroup.add(ecmRing);
  }

  root.position.set(worldX, 0, worldZ);
  root.rotation.set(0, 0, 0);
  if (!isNonLinear2D) {
    // Local +X is bow, +Y is deck up, keel down; 0 -> +X, 90 -> +Z, 180 -> -X, 270 -> -Z
    const deg = normalizeRotation(ship.orientation);
    root.rotation.y = -(deg * Math.PI) / 180;
  }

  const cellsSignature = ship.cells.map((c) => `${c.x},${c.y}`).join(';');

  const seed = hashString(key);
  const hullMaterials =
    glbClonedMaterials.length > 0
      ? glbClonedMaterials
      : [palette.hull, palette.superstructure, palette.subHull];

  const dispose = () => {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.sharedGlbGeometry) {
        mesh.geometry?.dispose();
      }
    });
    palette.hull.dispose();
    palette.superstructure.dispose();
    palette.darkSteel.dispose();
    palette.subHull.dispose();
    palette.waterline.dispose();
    palette.accentTrim.dispose();
    palette.jetBody.dispose();
    palette.windowGlow.dispose();
    palette.muzzleFlash.dispose();
    for (const d of palette.extraDisposables) {
      d.dispose();
    }
    if (shieldMesh) {
      shieldMesh.geometry.dispose();
      (shieldMesh.material as THREE.Material).dispose();
    }
    if (ecmRing) {
      ecmRing.geometry.dispose();
      (ecmRing.material as THREE.Material).dispose();
    }
  };

  return {
    key,
    shipClass,
    length: ship.length,
    root,
    bobGroup,
    turrets,
    radars,
    hullMaterials,
    shieldMesh,
    ecmRing,
    wakeGroup,
    sunkSmokePuffs,
    brokenRig,
    phaseOffset: seed * Math.PI * 2,
    listDirection: seed > 0.5 ? 1 : -1,
    isSunk,
    sunkProgress: isSunk ? (shouldAnimateSink ? 0 : 1) : 0,
    sinkAnimActive: shouldAnimateSink,
    sinkAnimElapsed: 0,
    sinkAnimWasAfloat: Boolean(animateSinking?.wasAfloat),
    isFlagship,
    usedGlb,
    worldX,
    worldZ,
    orientation: ship.orientation,
    cellsSignature,
    dispose
  };
}

const SINK_ANIM_DURATION_SEC = 1.55;

/**
 * Animate ship buoyancy on 3D waves, sinking capsize, radar rotation,
 * and turret aiming/muzzle flash.
 */
export function updateShipInstance3D(
  inst: ShipInstance3D,
  timeSec: number,
  dtSec: number,
  flagshipShieldActive: boolean,
  jammingActive: boolean,
  turretFireState: { targetWorldX: number; targetWorldZ: number; aimWeight: number; muzzleFlash: number } | null
): void {
  const wave = sampleWaveHeight(inst.worldX, inst.worldZ, timeSec + inst.phaseOffset * 0.12);

  if (inst.isSunk) {
    if (inst.sinkAnimActive) {
      inst.sinkAnimElapsed += dtSec;
      const t = Math.min(1, inst.sinkAnimElapsed / SINK_ANIM_DURATION_SEC);
      inst.sunkProgress = t;

      // Animated mid-hull fracture & buckle (0.22s -> 1.48s) with heavy ease-out inertia
      const crackU = Math.max(0, Math.min(1, (inst.sinkAnimElapsed - 0.22) / 1.26));
      const crackEase = 1 - Math.pow(1 - crackU, 3);
      const snapJolt =
        Math.sin(Math.min(1, inst.sinkAnimElapsed / 0.34) * Math.PI) * 0.045;

      if (inst.brokenRig) {
        const rig = inst.brokenRig;
        rig.bowPivot.position.set(
          rig.targetGap * crackEase,
          rig.targetBowPosY * crackEase + snapJolt * 0.28,
          0
        );
        rig.bowPivot.rotation.set(
          rig.targetBowRot[0] * crackEase,
          rig.targetBowRot[1] * crackEase,
          rig.targetBowRot[2] * crackEase + snapJolt
        );
        rig.sternPivot.position.set(
          -rig.targetGap * crackEase,
          rig.targetSternPosY * crackEase + snapJolt * 0.28,
          0
        );
        rig.sternPivot.rotation.set(
          rig.targetSternRot[0] * crackEase,
          rig.targetSternRot[1] * crackEase,
          rig.targetSternRot[2] * crackEase - snapJolt
        );
      }

      const finalY = wave.y * 0.22 - 0.11;
      if (inst.sinkAnimWasAfloat) {
        // Own board: seamless transition from afloat -> blast jolt -> heavy sink into waterline
        if (inst.sinkAnimElapsed < 0.24) {
          const joltU = inst.sinkAnimElapsed / 0.24;
          inst.bobGroup.position.y = wave.y + Math.sin(joltU * Math.PI) * 0.055;
        } else {
          const sinkU = Math.min(1, (inst.sinkAnimElapsed - 0.24) / (SINK_ANIM_DURATION_SEC - 0.24));
          const sinkEase = 1 - Math.pow(1 - sinkU, 3);
          inst.bobGroup.position.y = wave.y * (1 - sinkEase) + finalY * sinkEase;
        }
      } else {
        // Enemy board: dramatic breach upward out of the water plumes (0..0.34s), then heavy crack & sink
        if (inst.sinkAnimElapsed < 0.34) {
          const breachU = inst.sinkAnimElapsed / 0.34;
          const breachEase = 1 - Math.pow(1 - breachU, 3);
          inst.bobGroup.position.y = -0.34 + (0.08 - -0.34) * breachEase;
        } else {
          const sinkU = Math.min(1, (inst.sinkAnimElapsed - 0.34) / (SINK_ANIM_DURATION_SEC - 0.34));
          const sinkEase = 1 - Math.pow(1 - sinkU, 2.6);
          inst.bobGroup.position.y = 0.08 + (finalY - 0.08) * sinkEase;
        }
      }

      const listEase = 1 - Math.pow(1 - t, 3);
      inst.bobGroup.rotation.x =
        inst.listDirection * listEase * 0.09 +
        Math.sin(timeSec * 0.75 + inst.phaseOffset) * 0.015 +
        snapJolt * inst.listDirection;
      inst.bobGroup.rotation.z = Math.cos(timeSec * 0.6 + inst.phaseOffset) * 0.012;

      if (t >= 1) {
        inst.sinkAnimActive = false;
        inst.sunkProgress = 1;
      }
    } else {
      inst.sunkProgress = Math.min(1, inst.sunkProgress + dtSec * 0.95);
      const ease = 1 - Math.pow(1 - inst.sunkProgress, 3);
      // Low-in-water broken wreck posture (individual halves already carry their V-fracture pitch/roll)
      inst.bobGroup.position.y = wave.y * 0.22 - ease * 0.11;
      inst.bobGroup.rotation.x = inst.listDirection * ease * 0.09 + Math.sin(timeSec * 0.75 + inst.phaseOffset) * 0.015;
      inst.bobGroup.rotation.z = Math.cos(timeSec * 0.6 + inst.phaseOffset) * 0.012;
    }

    if (inst.sunkSmokePuffs) {
      for (let i = 0; i < inst.sunkSmokePuffs.length; i += 1) {
        const puff = inst.sunkSmokePuffs[i]!;
        const cycle = (timeSec * 0.34 + inst.phaseOffset + i * 0.5) % 1;
        puff.position.y = 0.14 + cycle * 0.34;
        puff.position.x = Math.sin(timeSec * 1.4 + inst.phaseOffset + i) * 0.05;
        const sc = 0.55 + cycle * 0.85;
        puff.scale.setScalar(sc);
      }
    }
  } else {
    inst.bobGroup.position.y = wave.y + Math.sin(timeSec * 1.4 + inst.phaseOffset) * 0.010;
    // Project world wave slopes cleanly into local ship frame for all 4 orientations (0/90/180/270)
    // while keeping keel strictly down and deck strictly up (gentle clamped pitch & roll).
    const yaw = inst.root.rotation.y;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const fwdSlope = wave.slopeX * cosY - wave.slopeZ * sinY;
    const sideSlope = wave.slopeX * sinY + wave.slopeZ * cosY;
    const targetPitch = -fwdSlope * 0.55 + Math.sin(timeSec * 1.15 + inst.phaseOffset) * 0.010;
    const targetRoll = sideSlope * 0.65 + Math.cos(timeSec * 1.35 + inst.phaseOffset) * 0.016;
    inst.bobGroup.rotation.set(
      Math.max(-0.075, Math.min(0.075, targetRoll)),
      0,
      Math.max(-0.065, Math.min(0.065, targetPitch))
    );
  }

  // Animate permanent white bow-wave / hull-wake foam
  if (inst.wakeGroup) {
    inst.wakeGroup.visible = !inst.isSunk;
    if (!inst.isSunk) {
      inst.wakeGroup.position.y = wave.y * 0.72;
      const wakePulse = 1 + Math.sin(timeSec * 2.2 + inst.phaseOffset) * 0.035;
      inst.wakeGroup.scale.set(wakePulse, 1, 1 + Math.cos(timeSec * 1.9 + inst.phaseOffset) * 0.045);
    }
  }

  // Rotate radars when afloat
  if (!inst.isSunk) {
    for (let i = 0; i < inst.radars.length; i += 1) {
      inst.radars[i]!.rotation.y += dtSec * 1.8;
    }
  }

  // Flagship passive visual cues
  if (inst.shieldMesh) {
    inst.shieldMesh.visible = !inst.isSunk && inst.isFlagship && flagshipShieldActive;
    if (inst.shieldMesh.visible) {
      const mat = inst.shieldMesh.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.12 + Math.sin(timeSec * 3.0) * 0.05;
    }
  }
  if (inst.ecmRing) {
    inst.ecmRing.visible = !inst.isSunk && inst.isFlagship && jammingActive;
    if (inst.ecmRing.visible) {
      const pulse = 1 + Math.sin(timeSec * 2.4) * 0.06;
      inst.ecmRing.scale.set(pulse, 1, pulse);
      (inst.ecmRing.material as THREE.MeshBasicMaterial).opacity =
        0.24 + Math.sin(timeSec * 3.2) * 0.1;
    }
  }

  // Turret aiming & muzzle flash
  for (let i = 0; i < inst.turrets.length; i += 1) {
    const t = inst.turrets[i]!;
    if (!inst.isSunk && turretFireState && turretFireState.aimWeight > 0.01) {
      const dx = turretFireState.targetWorldX - inst.worldX;
      const dz = turretFireState.targetWorldZ - inst.worldZ;
      const worldYaw = Math.atan2(-dz, dx);
      const localYaw = worldYaw - inst.root.rotation.y;
      // Shortest angular blend from restYaw -> localYaw
      let diff = ((localYaw - t.restYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      t.pivot.rotation.y = t.restYaw + diff * turretFireState.aimWeight;

      const flashOn = turretFireState.muzzleFlash > 0.12;
      t.muzzleFlash.visible = flashOn;
      if (flashOn) {
        const s = 0.75 + turretFireState.muzzleFlash * 0.8;
        t.muzzleFlash.scale.set(s, s, s);
      }
    } else {
      t.pivot.rotation.y += (t.restYaw - t.pivot.rotation.y) * Math.min(1, dtSec * 5);
      t.muzzleFlash.visible = false;
    }
  }
}
