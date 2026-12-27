import * as THREE from 'three';
import type { Coord, PlacedShipDto, SunkShipDto } from '@schiffe/shared';
import type { ArenaTheme } from '../../../themes/arenaThemes.js';

export interface WaveSample {
  y: number;
  slopeX: number;
  slopeZ: number;
}

// 4 directional wave components shared between CPU buoyancy & GLSL vertex shader
const WAVE_COMPONENTS = [
  { dx: 0.86, dz: 0.51, amp: 0.064, freq: 0.66, speed: 1.28 },
  { dx: -0.42, dz: 0.91, amp: 0.044, freq: 1.02, speed: 1.66 },
  { dx: 0.31, dz: -0.95, amp: 0.028, freq: 1.58, speed: 2.12 },
  { dx: -0.92, dz: -0.39, amp: 0.018, freq: 2.28, speed: 2.58 }
] as const;

/**
 * Exact CPU counterpart to the GLSL vertex wave function so ships, crates,
 * buoys and markers bob & roll in sync with the 3D ocean mesh.
 */
export function sampleWaveHeight(x: number, z: number, timeSec: number): WaveSample {
  let y = 0;
  let slopeX = 0;
  let slopeZ = 0;

  for (let i = 0; i < WAVE_COMPONENTS.length; i += 1) {
    const w = WAVE_COMPONENTS[i]!;
    const phase = (x * w.dx + z * w.dz) * w.freq + timeSec * w.speed;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    y += s * w.amp;
    const d = c * w.amp * w.freq;
    slopeX += d * w.dx;
    slopeZ += d * w.dz;
  }

  return { y, slopeX, slopeZ };
}

const WATER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec2 uBoardSize;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vCrest;
  varying vec2 vBoardUv;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    float x = worldPosition.x;
    float z = worldPosition.z;

    // 4-layer Gerstner-inspired wave displacement (matches sampleWaveHeight in TS)
    float p1 = (x * 0.86 + z * 0.51) * 0.66 + uTime * 1.28;
    float p2 = (x * -0.42 + z * 0.91) * 1.02 + uTime * 1.66;
    float p3 = (x * 0.31 + z * -0.95) * 1.58 + uTime * 2.12;
    float p4 = (x * -0.92 + z * -0.39) * 2.28 + uTime * 2.58;

    float h =
      sin(p1) * 0.064 +
      sin(p2) * 0.044 +
      sin(p3) * 0.028 +
      sin(p4) * 0.018;

    // Gerstner horizontal crest pinching for sharper, more sculptural swells
    float gx = cos(p1) * 0.036 * 0.86 + cos(p2) * 0.022 * -0.42 + cos(p3) * 0.011 * 0.31;
    float gz = cos(p1) * 0.036 * 0.51 + cos(p2) * 0.022 * 0.91 + cos(p3) * 0.011 * -0.95;

    worldPosition.x += gx;
    worldPosition.z += gz;
    worldPosition.y += h;

    float d1 = cos(p1) * 0.064 * 0.66;
    float d2 = cos(p2) * 0.044 * 1.02;
    float d3 = cos(p3) * 0.028 * 1.58;
    float d4 = cos(p4) * 0.018 * 2.28;

    float dhdx = d1 * 0.86 + d2 * -0.42 + d3 * 0.31 + d4 * -0.92;
    float dhdz = d1 * 0.51 + d2 * 0.91 + d3 * -0.95 + d4 * -0.39;

    // Exaggerate macro wave normal slightly for richer lighting depth
    vWorldNormal = normalize(vec3(-dhdx * 1.35, 1.0, -dhdz * 1.35));
    vWorldPos = worldPosition.xyz;
    vCrest = clamp((h + 0.09) / 0.21, 0.0, 1.0);
    vBoardUv = vec2(
      (worldPosition.x + uBoardSize.x * 0.5) / uBoardSize.x,
      (worldPosition.z + uBoardSize.y * 0.5) / uBoardSize.y
    );

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec2 uBoardSize;
  uniform sampler2D uObstacleMap;
  uniform sampler2D uNormalMap;
  uniform float uShowGrid;

  uniform vec3 uWaterAbyss;
  uniform vec3 uWaterDeep;
  uniform vec3 uWaterMid;
  uniform vec3 uWaterShallow;
  uniform vec3 uFoamColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uSkyColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uGridColor;
  uniform float uGridOpacity;
  uniform float uCausticStrength;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vCrest;
  varying vec2 vBoardUv;

  vec3 unpackNormalXZ(vec4 s) {
    vec2 n = s.rg * 2.0 - 1.0;
    return vec3(n.x, s.b * 2.0 - 1.0, n.y);
  }

  void main() {
    vec2 p = vWorldPos.xz;
    float viewDist = length(cameraPosition - vWorldPos);
    float detailFade = clamp(1.0 - viewDist / 95.0, 0.22, 1.0);

    // 3 differently-drifting & rotated tileable normal-map layers for crisp North Atlantic capillary waves
    vec2 uv1 = p * 0.145 + vec2(uTime * 0.024, uTime * 0.016);
    mat2 rot2 = mat2(0.819, -0.574, 0.574, 0.819);
    vec2 uv2 = (rot2 * p) * 0.28 + vec2(-uTime * 0.036, uTime * 0.022);
    vec2 uv3 = p * 0.62 + vec2(uTime * 0.048, -uTime * 0.034);

    vec4 s1 = texture2D(uNormalMap, uv1);
    vec4 s2 = texture2D(uNormalMap, uv2);
    vec4 s3 = texture2D(uNormalMap, uv3);

    vec3 n1 = unpackNormalXZ(s1);
    vec3 n2 = unpackNormalXZ(s2);
    vec3 n3 = unpackNormalXZ(s3);

    vec2 pertXZ = (n1.xz * 0.52 + n2.xz * 0.46 + n3.xz * 0.28) * detailFade;
    vec3 N = normalize(vec3(
      vWorldNormal.x + pertXZ.x,
      vWorldNormal.y,
      vWorldNormal.z + pertXZ.y
    ));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Check if fragment is inside the tactical board bounds
    bool insideBoard =
      uShowGrid > 0.5 &&
      vBoardUv.x >= 0.0 && vBoardUv.x <= 1.0 &&
      vBoardUv.y >= 0.0 && vBoardUv.y <= 1.0;

    // Sample obstacle distance map (R = island shoal/coastline)
    vec2 obstacle = insideBoard ? texture2D(uObstacleMap, vBoardUv).rg : vec2(0.0);
    float islandProx = obstacle.r;

    // Fine capillary ripple energy derived purely from RGB normal slopes (safe for RGB WebP normal maps)
    float ripple1 = clamp(length(n1.xz) * 1.65, 0.0, 1.0);
    float ripple2 = clamp(length(n2.xz) * 1.65, 0.0, 1.0);
    float ripple3 = clamp(length(n3.xz) * 1.65, 0.0, 1.0);
    float microRipple = clamp(ripple1 * 0.45 + ripple2 * 0.35 + ripple3 * 0.20, 0.0, 1.0);

    // Deep, clean ocean blue shading with fine uniform wave depth modulation
    float radialDist = length(vBoardUv - vec2(0.5)) * 1.12;
    float depthFactor = clamp(radialDist * 0.44 - islandProx * 0.68 + (1.0 - vCrest) * 0.22 + (microRipple - 0.35) * 0.12, 0.0, 1.0);

    vec3 waterCol = mix(uWaterMid, uWaterDeep, smoothstep(0.14, 0.66, depthFactor));
    waterCol = mix(waterCol, uWaterAbyss, smoothstep(0.56, 1.02, depthFactor));
    waterCol = mix(waterCol, uWaterShallow, smoothstep(0.16, 0.76, islandProx * 0.80));

    // Restrained subsurface scatter through wave crests
    float sss = pow(clamp(dot(V, -L + N * 0.50), 0.0, 1.0), 3.4) * (0.20 + vCrest * 0.45);
    waterCol += uWaterShallow * sss * 0.12;

    // Subtle underwater caustic shimmer near shallow islands only
    float caustic = pow(clamp(ripple1 * ripple2 * 2.2, 0.0, 1.0), 2.6);
    waterCol += uWaterShallow * caustic * (uCausticStrength * 0.40 + islandProx * 0.14);

    // Natural daylight shading across fine wave facets
    float ndl = max(dot(N, L), 0.0);
    waterCol *= (0.76 + 0.34 * ndl);

    // Restrained, clear ocean Fresnel reflection (no milky white sky/cloud glare patches)
    float ndv = max(dot(N, V), 0.0);
    float fresnel = 0.018 + 0.34 * pow(1.0 - ndv, 4.6);
    vec3 R = reflect(-V, N);
    float reflElev = clamp(R.y * 1.45, 0.0, 1.0);
    vec3 skyReflect = mix(uHorizonColor, uSkyColor, pow(reflElev, 0.68)) * 0.60;
    vec3 color = mix(waterCol, skyReflect, clamp(fresnel * 0.65, 0.0, 0.28));

    // Crisp, fine wave-facet sun glints (no wide milky highlights)
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float glintMask = smoothstep(0.22, 0.72, ripple2 * 0.55 + ripple3 * 0.45);
    float specBroad = pow(ndh, 110.0) * 0.10;
    float specCrisp = pow(ndh, 300.0) * (0.24 + vCrest * 0.14) * (0.35 + 0.85 * glintMask);
    color += uSunColor * (specBroad + specCrisp);

    // Clean ocean surface: NO low-frequency whitecap blobs and NO blurry ship foam patches;
    // keep only a subtle, tight surf ring right at island shorelines.
    float surfWaveA = sin(islandProx * 16.0 - uTime * 2.1) * 0.5 + 0.5;
    float islandFoam =
      smoothstep(0.56, 0.90, islandProx + (microRipple - 0.45) * 0.24) * (0.28 + 0.24 * surfWaveA);
    color = mix(color, uFoamColor, clamp(islandFoam, 0.0, 0.42));

    // Clean, crisp semi-transparent white/light-grey tactical grid directly over the water
    if (insideBoard) {
      vec2 gridCoord = vBoardUv * uBoardSize;
      vec2 cellFract = abs(fract(gridCoord - 0.5) - 0.5) / fwidth(gridCoord);
      float lineDist = min(cellFract.x, cellFract.y);
      float minorLine = 1.0 - smoothstep(0.0, 1.15, lineDist);

      vec2 majorCoord = gridCoord / 5.0;
      vec2 majorFract = abs(fract(majorCoord - 0.5) - 0.5) / fwidth(majorCoord);
      float majorLineDist = min(majorFract.x, majorFract.y);
      float majorLine = 1.0 - smoothstep(0.0, 1.35, majorLineDist);

      float gridAlpha = clamp(minorLine * uGridOpacity + majorLine * (uGridOpacity * 0.45), 0.0, 0.50);
      color = mix(color, uGridColor, gridAlpha);
    }

    // Smooth exponential distance fog matching scene.fog (FogExp2)
    float fogFactor = 1.0 - exp(-pow(viewDist * uFogDensity, 2.0));
    color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
  }
`;

export interface WaterSystemOptions {
  boardWidth: number;
  boardHeight: number;
  highDetail: boolean;
  showGrid?: boolean;
}

const OBSTACLE_TEX_SIZE = 128;
const NORMAL_MAP_SIZE = 512;

let cachedWaterNormalMap: THREE.DataTexture | null = null;
let cachedExternalWaterNormalMap: THREE.Texture | null = null;
let externalWaterNormalPromise: Promise<THREE.Texture | null> | null = null;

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

function loadExternalWaterNormalMap(): Promise<THREE.Texture | null> {
  if (cachedExternalWaterNormalMap) return Promise.resolve(cachedExternalWaterNormalMap);
  if (externalWaterNormalPromise) return externalWaterNormalPromise;
  if (typeof window === 'undefined') return Promise.resolve(null);

  externalWaterNormalPromise = new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      resolveAssetUrl('assets/textures/water_normal.webp'),
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        cachedExternalWaterNormalMap = tex;
        resolve(tex);
      },
      undefined,
      () => resolve(null)
    );
  });
  return externalWaterNormalPromise;
}

/**
 * Generates a seamless, tileable 512x512 procedural ocean normal map using
 * periodic multi-frequency wave harmonics + periodic value-noise wavelets.
 * Encodes (nx, nz, ny, height) into RGBA for crisp dual-layer shader sampling.
 */
function getSharedWaterNormalMap(): THREE.DataTexture {
  if (cachedWaterNormalMap) return cachedWaterNormalMap;

  const size = NORMAL_MAP_SIZE;
  const heights = new Float32Array(size * size);

  // Periodic wave harmonics with integer cycles (kx, ky) for guaranteed seamless tiling
  const harmonics: Array<[number, number, number, number]> = [
    [2, 1, 0.34, 0.4],
    [-1, 3, 0.28, 1.7],
    [4, -2, 0.2, 2.9],
    [-3, -4, 0.16, 0.8],
    [6, 3, 0.13, 4.1],
    [-5, 6, 0.11, 2.2],
    [9, -5, 0.085, 5.0],
    [-8, -7, 0.075, 1.1],
    [13, 6, 0.055, 3.6],
    [-11, 12, 0.048, 0.3],
    [17, -11, 0.036, 2.5],
    [-19, -13, 0.03, 4.8],
    [24, 15, 0.022, 1.9],
    [-27, 21, 0.018, 3.3],
    [33, -24, 0.014, 0.9]
  ];

  const TWO_PI = Math.PI * 2;
  let minH = Infinity;
  let maxH = -Infinity;

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      let h = 0;
      for (let i = 0; i < harmonics.length; i += 1) {
        const [kx, ky, amp, phase] = harmonics[i]!;
        const a = TWO_PI * (kx * u + ky * v) + phase;
        // Slightly sharpened wave crests (sin + 0.22 * sin(2a)) for natural water facets
        h += (Math.sin(a) + 0.22 * Math.sin(2 * a + 0.4)) * amp;
      }
      heights[y * size + x] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }

  const invRange = maxH > minH ? 1 / (maxH - minH) : 1;
  const data = new Uint8Array(size * size * 4);
  const slopeStrength = 1.95;

  for (let y = 0; y < size; y += 1) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x += 1) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = heights[y * size + xm]!;
      const hR = heights[y * size + xp]!;
      const hD = heights[ym * size + x]!;
      const hU = heights[yp * size + x]!;

      const dx = (hR - hL) * slopeStrength;
      const dz = (hU - hD) * slopeStrength;
      let nx = -dx;
      let ny = 1.0;
      let nz = -dz;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const hNorm = (heights[y * size + x]! - minH) * invRange;
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(hNorm * 255)));
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  cachedWaterNormalMap = tex;
  return tex;
}

export class WaterSystem3D {
  public readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly obstacleTexture: THREE.DataTexture;
  private readonly obstacleData: Uint8Array;
  private lastObstacleHash = '';
  private boardWidth: number;
  private boardHeight: number;

  constructor(opts: WaterSystemOptions) {
    this.boardWidth = opts.boardWidth;
    this.boardHeight = opts.boardHeight;

    const maxDim = Math.max(opts.boardWidth, opts.boardHeight);
    const oceanSpan = Math.max(88, maxDim * 6.4);
    // Single-board GPU budget: high-res 160x160 water mesh (>= 128x128)
    const segs = opts.highDetail ? 176 : 144;

    this.geometry = new THREE.PlaneGeometry(oceanSpan, oceanSpan, segs, segs);
    this.geometry.rotateX(-Math.PI / 2);

    this.obstacleData = new Uint8Array(OBSTACLE_TEX_SIZE * OBSTACLE_TEX_SIZE * 4);
    this.obstacleTexture = new THREE.DataTexture(
      this.obstacleData,
      OBSTACLE_TEX_SIZE,
      OBSTACLE_TEX_SIZE,
      THREE.RGBAFormat
    );
    this.obstacleTexture.magFilter = THREE.LinearFilter;
    this.obstacleTexture.minFilter = THREE.LinearFilter;
    this.obstacleTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.obstacleTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.obstacleTexture.needsUpdate = true;

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uBoardSize: { value: new THREE.Vector2(opts.boardWidth, opts.boardHeight) },
        uObstacleMap: { value: this.obstacleTexture },
        uNormalMap: { value: getSharedWaterNormalMap() },
        uShowGrid: { value: opts.showGrid === false ? 0.0 : 1.0 },
        uWaterAbyss: { value: new THREE.Color('#062547') },
        uWaterDeep: { value: new THREE.Color('#0a3f70') },
        uWaterMid: { value: new THREE.Color('#12649e') },
        uWaterShallow: { value: new THREE.Color('#2597cf') },
        uFoamColor: { value: new THREE.Color('#ecf9ff') },
        uSunColor: { value: new THREE.Color('#fff5e0') },
        uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
        uSkyColor: { value: new THREE.Color('#2a689c') },
        uHorizonColor: { value: new THREE.Color('#6db4dc') },
        uFogColor: { value: new THREE.Color('#0d2238') },
        uFogDensity: { value: 0.014 },
        uGridColor: { value: new THREE.Color('#d4eeff') },
        uGridOpacity: { value: 0.1 },
        uCausticStrength: { value: 0.15 }
      }
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 0;

    // Upgrade seamlessly to the high-detail baked water normal map once loaded
    void loadExternalWaterNormalMap().then((tex) => {
      if (tex && this.material.uniforms.uNormalMap) {
        this.material.uniforms.uNormalMap.value = tex;
      }
    });
  }

  public updateTheme(
    theme: ArenaTheme,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    skyColor: THREE.Color,
    horizonColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number
  ): void {
    const u = this.material.uniforms;
    (u.uWaterAbyss!.value as THREE.Color).set(theme.waterAbyss);
    (u.uWaterDeep!.value as THREE.Color).set(theme.waterDeep);
    (u.uWaterMid!.value as THREE.Color).set(theme.waterMid);
    (u.uWaterShallow!.value as THREE.Color).set(theme.waterShallow);
    (u.uFoamColor!.value as THREE.Color).set(theme.id === 'sunset' ? '#ffe0c2' : '#eefaff');
    (u.uSunColor!.value as THREE.Color).copy(sunColor);
    (u.uSunDir!.value as THREE.Vector3).copy(sunDir).normalize();
    (u.uSkyColor!.value as THREE.Color).copy(skyColor);
    (u.uHorizonColor!.value as THREE.Color).copy(horizonColor);
    (u.uFogColor!.value as THREE.Color).copy(fogColor);
    u.uFogDensity!.value = fogDensity;
    (u.uGridColor!.value as THREE.Color).set(
      theme.id === 'sunset' ? '#f2d9bf' : '#dbe9f2'
    );
    u.uGridOpacity!.value = theme.id === 'arctic' ? 0.36 : 0.34;
    u.uCausticStrength!.value = theme.causticAlpha;
  }

  public updateObstacleMask(
    islands: ReadonlyArray<Coord>,
    ships: ReadonlyArray<PlacedShipDto | SunkShipDto>
  ): void {
    const hashParts: string[] = [`${this.boardWidth}x${this.boardHeight}`];
    for (let i = 0; i < islands.length; i += 1) {
      const c = islands[i]!;
      hashParts.push(`I${c.x},${c.y}`);
    }
    for (let i = 0; i < ships.length; i += 1) {
      const s = ships[i]!;
      const sunk = 'isSunk' in s ? s.isSunk : true;
      hashParts.push(`S${s.templateId}:${s.origin.x},${s.origin.y}:${s.orientation}:${sunk ? 1 : 0}`);
    }
    const nextHash = hashParts.join('|');
    if (nextHash === this.lastObstacleHash) return;
    this.lastObstacleHash = nextHash;

    const data = this.obstacleData;
    data.fill(0);

    const splat = (gx: number, gy: number, radiusCells: number, channel: 0 | 1, peak: number) => {
      const cx = (gx / this.boardWidth) * OBSTACLE_TEX_SIZE;
      const cy = (gy / this.boardHeight) * OBSTACLE_TEX_SIZE;
      const rx = (radiusCells / this.boardWidth) * OBSTACLE_TEX_SIZE;
      const ry = (radiusCells / this.boardHeight) * OBSTACLE_TEX_SIZE;

      const minX = Math.max(0, Math.floor(cx - rx - 1));
      const maxX = Math.min(OBSTACLE_TEX_SIZE - 1, Math.ceil(cx + rx + 1));
      const minY = Math.max(0, Math.floor(cy - ry - 1));
      const maxY = Math.min(OBSTACLE_TEX_SIZE - 1, Math.ceil(cy + ry + 1));

      for (let py = minY; py <= maxY; py += 1) {
        for (let px = minX; px <= maxX; px += 1) {
          const dx = (px + 0.5 - cx) / rx;
          const dy = (py + 0.5 - cy) / ry;
          const dist = Math.hypot(dx, dy);
          if (dist >= 1) continue;
          const falloff = (1 - dist) * (1 - dist) * peak;
          const idx = (py * OBSTACLE_TEX_SIZE + px) * 4 + channel;
          const val = Math.min(255, Math.round(falloff * 255));
          if (val > data[idx]!) {
            data[idx] = val;
          }
        }
      }
    };

    for (let i = 0; i < islands.length; i += 1) {
      const isl = islands[i]!;
      splat(isl.x + 0.5, isl.y + 0.5, 1.12, 0, 1.0);
    }

    for (let i = 0; i < ships.length; i += 1) {
      const ship = ships[i]!;
      for (let c = 0; c < ship.cells.length; c += 1) {
        const cell = ship.cells[c]!;
        splat(cell.x + 0.5, cell.y + 0.5, 0.78, 1, 0.96);
      }
    }

    this.obstacleTexture.needsUpdate = true;
  }

  public setGridAccent(hexColor: string | null, fallbackHex?: string): void {
    const target = hexColor ?? fallbackHex;
    if (target) {
      (this.material.uniforms.uGridColor!.value as THREE.Color).set(target);
      this.material.uniforms.uGridOpacity!.value = hexColor ? 0.3 : 0.24;
    }
  }

  public update(timeSec: number): void {
    this.material.uniforms.uTime!.value = timeSec;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.obstacleTexture.dispose();
  }
}
