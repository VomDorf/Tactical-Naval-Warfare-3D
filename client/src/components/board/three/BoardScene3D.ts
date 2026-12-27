import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  coordKey,
  type BattleRealtimeEvent,
  type Coord,
  type DecoyBuoyDto,
  type DeploymentZoneDto,
  type IntelZoneDto,
  type MapPingDto,
  type PlacedShipDto,
  type RevealedCellDto,
  type SeaMineDto,
  type SunkShipDto,
  type TerrainState
} from '@schiffe/shared';
import type { ArenaTheme, ArenaThemeId } from '../../../themes/arenaThemes.js';
import type { BoardColorPalette } from '../../../themes/boardColors.js';
import {
  DEFAULT_VISUAL_EFFECTS,
  type VisualEffectSettings
} from '../../../themes/visualEffects.js';
import type { GhostCellOverlay } from '../boardRenderer.js';
import { ArenaEnvironment3D } from './arenaEnvironment3D.js';
import { CombatEffects3D } from './combatEffects3D.js';
import {
  createShipInstance3D,
  getShipModelCacheVersion,
  hasShipGlbLoaded,
  updateShipInstance3D,
  type ShipInstance3D
} from './shipModels3D.js';
import { TerrainAndMarkers3D } from './terrainAndMarkers3D.js';
import { WaterSystem3D } from './waterShader3D.js';

export interface BoardSceneRenderState {
  terrain: TerrainState;
  ships: ReadonlyArray<PlacedShipDto | SunkShipDto>;
  revealedCells: ReadonlyArray<RevealedCellDto>;
  ghostCells: ReadonlyArray<GhostCellOverlay>;
  intelZones: ReadonlyArray<IntelZoneDto>;
  decoys: ReadonlyArray<DecoyBuoyDto>;
  mines: ReadonlyArray<SeaMineDto>;
  deploymentZone?: DeploymentZoneDto | null;
  mapPings: ReadonlyArray<MapPingDto>;
  repairedCoords?: ReadonlyArray<Coord>;
  highlightCoord: Coord | null;
  hoverCoord: Coord | null;
  flagshipShieldActive: boolean;
  jammingActive: boolean;
  suppressHoverReticle?: boolean;
  boardOwnerId?: string;
  viewerId?: string;
  boardPalette?: BoardColorPalette | null;
  visualEffects?: VisualEffectSettings;
  celebrationOrbit?: boolean;
}

export interface CameraViewSnapshot {
  zoomPercent: number;
  isModified: boolean;
}

interface ThemeLightingPreset {
  exposure: number;
  sunPos: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  rimColor: string;
  rimIntensity: number;
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  fogDensity: number;
}

const THEME_LIGHTING: Record<ArenaThemeId, ThemeLightingPreset> = {
  ocean: {
    exposure: 0.96,
    sunPos: [16, 19, 12],
    sunColor: '#edf3f8',
    sunIntensity: 1.75,
    hemiSky: '#b7cbe0',
    hemiGround: '#132634',
    hemiIntensity: 1.15,
    rimColor: '#7c9eb8',
    rimIntensity: 0.28,
    skyTop: '#2a3e52',
    skyHorizon: '#687f94',
    fogColor: '#324a5c',
    fogDensity: 0.0085
  },
  caribbean: {
    exposure: 1.0,
    sunPos: [16, 20, 10],
    sunColor: '#fff8ea',
    sunIntensity: 1.95,
    hemiSky: '#b6dde6',
    hemiGround: '#153a48',
    hemiIntensity: 1.15,
    rimColor: '#5da6b0',
    rimIntensity: 0.26,
    skyTop: '#244b5e',
    skyHorizon: '#6da6b0',
    fogColor: '#2d5c6c',
    fogDensity: 0.008
  },
  arctic: {
    exposure: 0.94,
    sunPos: [-15, 16, 12],
    sunColor: '#e4effa',
    sunIntensity: 1.65,
    hemiSky: '#c4d8eb',
    hemiGround: '#1c3044',
    hemiIntensity: 1.18,
    rimColor: '#8aaec9',
    rimIntensity: 0.32,
    skyTop: '#263648',
    skyHorizon: '#7691a8',
    fogColor: '#364d63',
    fogDensity: 0.0105
  },
  sunset: {
    exposure: 1.02,
    sunPos: [-16, 9.5, -24],
    sunColor: '#f5b076',
    sunIntensity: 2.05,
    hemiSky: '#c78c76',
    hemiGround: '#1b1d33',
    hemiIntensity: 0.98,
    rimColor: '#d98a5f',
    rimIntensity: 0.42,
    skyTop: '#1b1b2e',
    skyHorizon: '#945749',
    fogColor: '#332838',
    fogDensity: 0.010
  }
};

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform sampler2D uSkyboxMap;
  uniform float uHasSkybox;
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    vec3 sunDir = normalize(uSunDir);

    // Rich atmospheric gradient with soft horizon scatter band
    float h = clamp(dir.y * 1.45, 0.0, 1.0);
    vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.58));
    float horizonBand = exp(-abs(dir.y) * 9.5);
    col += mix(uHorizonColor, uSunColor, 0.45) * horizonBand * 0.22;

    // Blend 360-degree equirectangular storm skybox for dramatic cloud depth
    if (uHasSkybox > 0.5) {
      vec2 eqUv = vec2(
        atan(dir.z, dir.x) / (2.0 * 3.14159265) + 0.5,
        asin(clamp(dir.y, -1.0, 1.0)) / 3.14159265 + 0.5
      );
      vec3 skyTex = texture2D(uSkyboxMap, eqUv).rgb;
      col = mix(col, skyTex * mix(uHorizonColor, vec3(1.0), 0.55), 0.62);
    }

    // Soft atmospheric scatter + restrained sun glow (prevents blown-out white glare)
    float sunAmt = max(dot(dir, sunDir), 0.0);
    float mieWide = pow(sunAmt, 6.0) * 0.12;
    float mieTight = pow(sunAmt, 42.0) * 0.22;
    float sunCorona = pow(sunAmt, 180.0) * 0.35;
    float sunDisc = smoothstep(0.9972, 0.9991, sunAmt) * 0.65;
    col += uSunColor * (mieWide + mieTight + sunCorona + sunDisc);

    gl_FragColor = vec4(col, 1.0);
  }
`;

function resolveEnvAssetUrl(relativePath: string): string {
  try {
    const base =
      (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    return `${normalizedBase}${relativePath}`;
  } catch {
    return `/${relativePath}`;
  }
}

function colLabel(x: number): string {
  return x < 26
    ? String.fromCharCode(65 + x)
    : `${String.fromCharCode(65 + Math.floor(x / 26) - 1)}${String.fromCharCode(65 + (x % 26))}`;
}

export class BoardScene3D {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private skyboxTexture: THREE.Texture | null = null;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly skyDome: THREE.Mesh;
  private readonly skyMaterial: THREE.ShaderMaterial;

  private readonly boardWidth: number;
  private readonly boardHeight: number;
  private readonly water: WaterSystem3D;
  private readonly environmentDecor: ArenaEnvironment3D;
  private readonly terrainAndMarkers: TerrainAndMarkers3D;
  private readonly combatEffects: CombatEffects3D;
  private readonly shipsGroup = new THREE.Group();
  private readonly frameGroup = new THREE.Group();

  private readonly shipInstances = new Map<string, ShipInstance3D>();
  private lastShipsHash = '';
  private lastBoardOwnerId: string | undefined = undefined;
  private hasCompletedInitialSync = false;

  // Frame materials & dynamic coordinate canvases
  private frameOuterMat!: THREE.MeshStandardMaterial;
  private frameTrimMat!: THREE.MeshStandardMaterial;
  private topAxisCanvas!: HTMLCanvasElement;
  private topAxisTex!: THREE.CanvasTexture;
  private leftAxisCanvas!: HTMLCanvasElement;
  private leftAxisTex!: THREE.CanvasTexture;
  private lastAxisHoverKey = '';
  private currentTheme: ArenaTheme;
  private lastBoardPaletteId = '';
  private currentBoardPalette: BoardColorPalette | null = null;

  // Raycasting
  private readonly raycaster = new THREE.Raycaster();
  private readonly waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly rayNdc = new THREE.Vector2();
  private readonly rayHit = new THREE.Vector3();

  // Tactical 3D perspective camera rig (damped spherical orbit + pan)
  private readonly defaultDistance: number;
  private readonly defaultElevation = 0.89; // ~51 deg tilt
  private readonly defaultAzimuth = 0.0;
  private readonly minDistance: number;
  private readonly maxDistance: number;

  private camDist: number;
  private camElev: number;
  private camAzim: number;
  private camPanX = 0;
  private camPanZ = 0;

  private targetDist: number;
  private targetElev: number;
  private targetAzim: number;
  private targetPanX = 0;
  private targetPanZ = 0;

  // Cinematic 4-phase "Through the Clouds" camera choreography (ascent -> cloud_hold -> descent -> settle)
  private sweepPhase: 'idle' | 'ascent' | 'cloud_hold' | 'descent' = 'idle';
  private sweepElapsed = 0;
  private sweepDuration = 0.65;
  private sweepDirSign = 1;
  private sweepStartDist = 0;
  private sweepStartElev = 0;
  private sweepStartAzim = 0;
  private sweepStartPanX = 0;
  private sweepStartPanZ = 0;
  private celebrationOrbitAngle = 0;
  private celebrationOrbitActive = false;

  private disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    boardWidth: number,
    boardHeight: number,
    highDetail: boolean,
    initialTheme: ArenaTheme
  ) {
    this.canvas = canvas;
    this.boardWidth = boardWidth;
    this.boardHeight = boardHeight;
    this.currentTheme = initialTheme;

    const maxDim = Math.max(boardWidth, boardHeight);
    this.defaultDistance = maxDim * 1.28 + 3.4;
    this.minDistance = Math.max(5.2, maxDim * 0.45);
    this.maxDistance = maxDim * 2.15 + 5.5;

    this.camDist = this.targetDist = this.defaultDistance;
    this.camElev = this.targetElev = this.defaultElevation;
    this.camAzim = this.targetAzim = this.defaultAzimuth;

    // Cinematic WebGLRenderer pipeline: ACESFilmic + sRGB + Soft Shadows
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#123859', 0.014);

    const cameraFar = Math.max(220, maxDim * 9);
    const skyRadius = Math.max(140, maxDim * 6);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.2, cameraFar);
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);

    // Procedural Sky-Dome enhanced with 360-degree equirectangular storm skybox
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color('#0b223d') },
        uHorizonColor: { value: new THREE.Color('#2a6b9e') },
        uSunColor: { value: new THREE.Color('#fff6e3') },
        uSunDir: { value: new THREE.Vector3(14, 22, 11).normalize() },
        uSkyboxMap: { value: null },
        uHasSkybox: { value: 0.0 }
      }
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(skyRadius, 32, 20), this.skyMaterial);
    this.scene.add(this.skyDome);

    // Load 360° equirectangular skybox & bake realistic PMREM reflections
    new THREE.TextureLoader().load(
      resolveEnvAssetUrl('assets/env/skybox_storm.webp'),
      (tex) => {
        if (this.disposed) {
          tex.dispose();
          return;
        }
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        this.skyboxTexture = tex;
        this.skyMaterial.uniforms.uSkyboxMap!.value = tex;
        this.skyMaterial.uniforms.uHasSkybox!.value = 1.0;

        this.envRenderTarget?.dispose();
        this.envRenderTarget = this.pmremGenerator.fromEquirectangular(tex);
        this.scene.environment = this.envRenderTarget.texture;
        this.scene.environmentIntensity = 0.28;
      }
    );

    // Cinema 3-point naval lighting with 2048x2048 PCFSoftShadowMap
    this.sunLight = new THREE.DirectionalLight(0xfff6e3, 2.6);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    const frustum = maxDim * 0.85 + 4;
    this.sunLight.shadow.camera.left = -frustum;
    this.sunLight.shadow.camera.right = frustum;
    this.sunLight.shadow.camera.top = frustum;
    this.sunLight.shadow.camera.bottom = -frustum;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = Math.max(95, maxDim * 4);
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);

    this.hemiLight = new THREE.HemisphereLight(0x8cc9f5, 0x0a2d4d, 1.05);
    this.scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
    this.rimLight.position.set(-14, 9, -12);
    this.scene.add(this.rimLight);

    // Ocean, Outer Environment Decor, Frame, Ships, Terrain/Markers, Combat VFX
    this.water = new WaterSystem3D({ boardWidth, boardHeight, highDetail });
    this.scene.add(this.water.mesh);

    this.environmentDecor = new ArenaEnvironment3D(boardWidth, boardHeight);
    this.scene.add(this.environmentDecor.root);

    this.buildBoardFrame();
    this.scene.add(this.frameGroup);

    this.scene.add(this.shipsGroup);

    this.terrainAndMarkers = new TerrainAndMarkers3D(boardWidth, boardHeight);
    this.scene.add(this.terrainAndMarkers.root);

    this.combatEffects = new CombatEffects3D(boardWidth, boardHeight);
    this.scene.add(this.combatEffects.root);

    // Post-processing pipeline: RenderPass + restrained UnrealBloomPass (no white blowout) + OutputPass
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(800, 600), 0.12, 0.30, 1.18);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.applyTheme(initialTheme);
    this.updateCameraTransform(1);
  }

  private buildBoardFrame(): void {
    const w = this.boardWidth;
    const h = this.boardHeight;
    const headerDepth = 0.56;
    const overlayY = 0.055;

    // Kept lightweight for boardPalette theme syncing (no chunky 3D rails)
    this.frameOuterMat = new THREE.MeshStandardMaterial({
      color: this.currentTheme.frameOuter,
      roughness: 0.82,
      metalness: 0.15,
      transparent: true,
      opacity: 0.0
    });
    this.frameTrimMat = new THREE.MeshStandardMaterial({
      color: this.currentTheme.frameTrim,
      roughness: 0.75,
      metalness: 0.15,
      transparent: true,
      opacity: 0.42
    });

    // Clean, flat hairline tactical border directly hovering above the ocean
    const borderPts = [
      new THREE.Vector3(-w * 0.5, overlayY, -h * 0.5),
      new THREE.Vector3(w * 0.5, overlayY, -h * 0.5),
      new THREE.Vector3(w * 0.5, overlayY, h * 0.5),
      new THREE.Vector3(-w * 0.5, overlayY, h * 0.5)
    ];
    const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
    const borderMat = new THREE.LineBasicMaterial({
      color: 0xe2eef6,
      transparent: true,
      opacity: 0.42,
      depthWrite: false
    });
    const borderLoop = new THREE.LineLoop(borderGeo, borderMat);
    borderLoop.renderOrder = 3;
    this.frameGroup.add(borderLoop);

    // Top semi-transparent flat coordinate strip (A..J / A..AD) hovering cleanly above the water
    this.topAxisCanvas = document.createElement('canvas');
    this.topAxisCanvas.width = Math.max(512, w * 64);
    this.topAxisCanvas.height = 64;
    this.topAxisTex = new THREE.CanvasTexture(this.topAxisCanvas);
    this.topAxisTex.colorSpace = THREE.SRGBColorSpace;
    this.topAxisTex.anisotropy = 4;

    const topStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(w, headerDepth),
      new THREE.MeshBasicMaterial({
        map: this.topAxisTex,
        transparent: true,
        depthWrite: false
      })
    );
    topStrip.rotation.x = -Math.PI / 2;
    topStrip.position.set(0, overlayY + 0.004, -h * 0.5 - headerDepth * 0.5);
    topStrip.renderOrder = 3;
    this.frameGroup.add(topStrip);

    // Left semi-transparent flat coordinate strip (1..10 / 1..30)
    this.leftAxisCanvas = document.createElement('canvas');
    this.leftAxisCanvas.width = 64;
    this.leftAxisCanvas.height = Math.max(512, h * 64);
    this.leftAxisTex = new THREE.CanvasTexture(this.leftAxisCanvas);
    this.leftAxisTex.colorSpace = THREE.SRGBColorSpace;
    this.leftAxisTex.anisotropy = 4;

    const leftStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(headerDepth, h),
      new THREE.MeshBasicMaterial({
        map: this.leftAxisTex,
        transparent: true,
        depthWrite: false
      })
    );
    leftStrip.rotation.x = -Math.PI / 2;
    leftStrip.position.set(-w * 0.5 - headerDepth * 0.5, overlayY + 0.004, 0);
    leftStrip.renderOrder = 3;
    this.frameGroup.add(leftStrip);

    // Subtle corner cap joining the top & left flat header strips
    const cornerCap = new THREE.Mesh(
      new THREE.PlaneGeometry(headerDepth, headerDepth),
      new THREE.MeshBasicMaterial({
        color: 0x16232e,
        transparent: true,
        opacity: 0.56,
        depthWrite: false
      })
    );
    cornerCap.rotation.x = -Math.PI / 2;
    cornerCap.position.set(-w * 0.5 - headerDepth * 0.5, overlayY + 0.003, -h * 0.5 - headerDepth * 0.5);
    cornerCap.renderOrder = 3;
    this.frameGroup.add(cornerCap);

    this.redrawAxisLabels(null);
  }

  private redrawAxisLabels(hoverCoord: Coord | null): void {
    const paletteId = this.currentBoardPalette?.id ?? 'theme';
    const key = `${this.currentTheme.id}|${paletteId}|${hoverCoord ? `${hoverCoord.x},${hoverCoord.y}` : 'none'}`;
    if (key === this.lastAxisHoverKey) return;
    this.lastAxisHoverKey = key;

    const hoverTextColor = this.currentBoardPalette?.gridTint ?? this.currentTheme.axisHoverText;

    // Top A..AD flat translucent dark-slate bar with crisp cell dividers (matches tactical overlay)
    const tCtx = this.topAxisCanvas.getContext('2d')!;
    const tw = this.topAxisCanvas.width;
    const th = this.topAxisCanvas.height;
    tCtx.clearRect(0, 0, tw, th);
    tCtx.fillStyle = 'rgba(20, 33, 44, 0.58)';
    tCtx.fillRect(0, 0, tw, th);
    tCtx.strokeStyle = 'rgba(228, 240, 248, 0.34)';
    tCtx.lineWidth = 2;
    tCtx.strokeRect(1, 1, tw - 2, th - 2);

    const cellW = tw / this.boardWidth;
    tCtx.textAlign = 'center';
    tCtx.textBaseline = 'middle';
    const baseTopFont = Math.round(Math.min(34, cellW * 0.54));

    for (let x = 0; x < this.boardWidth; x += 1) {
      if (x > 0) {
        const dx = Math.round(x * cellW);
        tCtx.beginPath();
        tCtx.moveTo(dx, 2);
        tCtx.lineTo(dx, th - 2);
        tCtx.stroke();
      }
      const isHover = hoverCoord?.x === x;
      if (isHover) {
        tCtx.fillStyle = 'rgba(220, 238, 250, 0.16)';
        tCtx.fillRect(x * cellW + 1, 2, cellW - 2, th - 4);
      }
      const label = colLabel(x);
      const fontPx = label.length > 1 ? Math.round(baseTopFont * 0.8) : baseTopFont;
      tCtx.font = `700 ${fontPx}px "JetBrains Mono", monospace`;
      tCtx.fillStyle = isHover ? hoverTextColor : this.currentTheme.axisText;
      tCtx.fillText(label, (x + 0.5) * cellW, th * 0.53);
    }
    this.topAxisTex.needsUpdate = true;

    // Left 1..30 flat translucent dark-slate bar with crisp dividers
    const lCtx = this.leftAxisCanvas.getContext('2d')!;
    const lw = this.leftAxisCanvas.width;
    const lh = this.leftAxisCanvas.height;
    lCtx.clearRect(0, 0, lw, lh);
    lCtx.fillStyle = 'rgba(20, 33, 44, 0.58)';
    lCtx.fillRect(0, 0, lw, lh);
    lCtx.strokeStyle = 'rgba(228, 240, 248, 0.34)';
    lCtx.lineWidth = 2;
    lCtx.strokeRect(1, 1, lw - 2, lh - 2);

    const cellH = lh / this.boardHeight;
    lCtx.textAlign = 'center';
    lCtx.textBaseline = 'middle';
    lCtx.font = `700 ${Math.round(Math.min(34, cellH * 0.54))}px "JetBrains Mono", monospace`;

    for (let y = 0; y < this.boardHeight; y += 1) {
      if (y > 0) {
        const dy = Math.round(y * cellH);
        lCtx.beginPath();
        lCtx.moveTo(2, dy);
        lCtx.lineTo(lw - 2, dy);
        lCtx.stroke();
      }
      const isHover = hoverCoord?.y === y;
      if (isHover) {
        lCtx.fillStyle = 'rgba(220, 238, 250, 0.16)';
        lCtx.fillRect(2, y * cellH + 1, lw - 4, cellH - 2);
      }
      lCtx.fillStyle = isHover ? hoverTextColor : this.currentTheme.axisText;
      lCtx.fillText(String(y + 1), lw * 0.5, (y + 0.5) * cellH);
    }
    this.leftAxisTex.needsUpdate = true;
  }

  private applyBoardPalette(palette: BoardColorPalette | null): void {
    const nextId = palette?.id ?? 'theme';
    if (nextId === this.lastBoardPaletteId) return;
    this.lastBoardPaletteId = nextId;
    this.currentBoardPalette = palette;

    const defaultGridHex = this.currentTheme.id === 'sunset' ? '#ffd9ad' : '#e0f4ff';
    if (palette) {
      this.frameOuterMat.color.set(palette.frameOuter);
      this.frameTrimMat.color.set(palette.frameTrim);
      this.water.setGridAccent(palette.gridTint, defaultGridHex);
    } else {
      this.frameOuterMat.color.set(this.currentTheme.frameOuter);
      this.frameTrimMat.color.set(this.currentTheme.frameTrim);
      this.water.setGridAccent(null, defaultGridHex);
    }
    this.lastAxisHoverKey = '';
  }

  public applyTheme(theme: ArenaTheme): void {
    this.currentTheme = theme;
    const preset = THEME_LIGHTING[theme.id];

    this.renderer.toneMappingExposure = preset.exposure;
    this.sunLight.position.set(preset.sunPos[0], preset.sunPos[1], preset.sunPos[2]);
    this.sunLight.color.set(preset.sunColor);
    this.sunLight.intensity = preset.sunIntensity;

    this.hemiLight.color.set(preset.hemiSky);
    this.hemiLight.groundColor.set(preset.hemiGround);
    this.hemiLight.intensity = preset.hemiIntensity;

    this.rimLight.color.set(preset.rimColor);
    this.rimLight.intensity = preset.rimIntensity;

    const skyTop = new THREE.Color(preset.skyTop);
    const skyHorizon = new THREE.Color(preset.skyHorizon);
    const fogColor = new THREE.Color(preset.fogColor);

    (this.skyMaterial.uniforms.uTopColor!.value as THREE.Color).copy(skyTop);
    (this.skyMaterial.uniforms.uHorizonColor!.value as THREE.Color).copy(skyHorizon);
    (this.skyMaterial.uniforms.uSunColor!.value as THREE.Color).set(preset.sunColor);
    (this.skyMaterial.uniforms.uSunDir!.value as THREE.Vector3)
      .copy(this.sunLight.position)
      .normalize();
    // Scale fog density inversely for large boards (24x24..30x30) so far edges remain crystal clear
    const maxDim = Math.max(this.boardWidth, this.boardHeight);
    const fogScale = Math.min(1, 16 / Math.max(16, maxDim * 0.85));
    const effectiveFogDensity = preset.fogDensity * fogScale;
    this.scene.fog = new THREE.FogExp2(fogColor, effectiveFogDensity);

    // Rebuild outer-ocean environment decor for this arena theme
    this.environmentDecor.setTheme(theme.id);

    // Update frame steel & brass trim (board palette overrides when active)
    this.frameOuterMat.color.set(this.currentBoardPalette?.frameOuter ?? theme.frameOuter);
    this.frameTrimMat.color.set(this.currentBoardPalette?.frameTrim ?? theme.frameTrim);

    // Update water shader uniforms
    this.water.updateTheme(
      theme,
      this.sunLight.position.clone().normalize(),
      new THREE.Color(preset.sunColor),
      skyTop,
      skyHorizon,
      fogColor,
      effectiveFogDensity
    );
    if (this.currentBoardPalette) {
      this.water.setGridAccent(
        this.currentBoardPalette.gridTint,
        theme.id === 'sunset' ? '#ffd9ad' : '#e0f4ff'
      );
    }

    // Generate restrained procedural PMREM environment map only if storm skybox isn't loaded yet
    if (!this.skyboxTexture) {
      const envScene = new THREE.Scene();
      const envSky = new THREE.Mesh(
        new THREE.SphereGeometry(10, 12, 8),
        this.skyMaterial
      );
      envScene.add(envSky);
      const prevTarget = this.envRenderTarget;
      this.envRenderTarget = this.pmremGenerator.fromScene(envScene, 0.04);
      this.scene.environment = this.envRenderTarget.texture;
      envSky.geometry.dispose();
      prevTarget?.dispose();
    }
    this.scene.environmentIntensity = 0.28;

    this.lastAxisHoverKey = '';
    this.redrawAxisLabels(null);
  }

  public resize(cssWidth: number, cssHeight: number): void {
    const w = Math.max(120, Math.floor(cssWidth));
    const h = Math.max(120, Math.floor(cssHeight));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  public ingestBattleEvent(eventId: string, event: BattleRealtimeEvent, boardOwnerId: string): void {
    this.combatEffects.ingestEvent(eventId, event, boardOwnerId);
  }

  // -------------------------------------------------------------------------
  // Camera interaction API (zoom, orbit with underwater clamp, pan, reset)
  // -------------------------------------------------------------------------
  public zoomByFactor(factor: number): CameraViewSnapshot {
    this.targetDist = Math.max(
      this.minDistance,
      Math.min(this.maxDistance, this.targetDist * factor)
    );
    return this.getCameraSnapshot();
  }

  public orbitByPixels(dx: number, dy: number): CameraViewSnapshot {
    this.targetAzim = Math.max(-0.74, Math.min(0.74, this.targetAzim - dx * 0.0055));
    // Strict elevation clamp [28 deg .. 78 deg] so camera never clips underwater
    this.targetElev = Math.max(0.49, Math.min(1.36, this.targetElev + dy * 0.0055));
    return this.getCameraSnapshot();
  }

  public panByPixels(dx: number, dy: number): CameraViewSnapshot {
    const scale = this.camDist * 0.00145;
    const cosA = Math.cos(this.camAzim);
    const sinA = Math.sin(this.camAzim);
    const worldDx = (-dx * cosA - dy * sinA) * scale;
    const worldDz = (dx * sinA - dy * cosA) * scale;

    const maxPanX = this.boardWidth * 0.48;
    const maxPanZ = this.boardHeight * 0.48;
    this.targetPanX = Math.max(-maxPanX, Math.min(maxPanX, this.targetPanX + worldDx));
    this.targetPanZ = Math.max(-maxPanZ, Math.min(maxPanZ, this.targetPanZ + worldDz));
    return this.getCameraSnapshot();
  }

  public resetCamera(): CameraViewSnapshot {
    this.targetDist = this.defaultDistance;
    this.targetElev = this.defaultElevation;
    this.targetAzim = this.defaultAzimuth;
    this.targetPanX = 0;
    this.targetPanZ = 0;
    return this.getCameraSnapshot();
  }

  /**
   * Phase 1 of the "Through the Clouds" transition (~650ms, easeInCubic):
   * Camera lifts softly from the current board and climbs upward into the clouds.
   */
  public beginCloudAscent(direction: 'target' | 'own', durationMs = 650): void {
    this.sweepPhase = 'ascent';
    this.sweepElapsed = 0;
    this.sweepDuration = Math.max(0.2, durationMs / 1000);
    this.sweepDirSign = direction === 'target' ? 1 : -1;
    this.sweepStartDist = this.camDist;
    this.sweepStartElev = this.camElev;
    this.sweepStartAzim = this.camAzim;
    this.sweepStartPanX = this.camPanX;
    this.sweepStartPanZ = this.camPanZ;
  }

  /**
   * Phase 2 of the "Through the Clouds" transition (~550ms):
   * Behind full cloud cover, clears in-flight VFX and positions camera high above the new board.
   */
  public beginCloudHold(direction: 'target' | 'own'): void {
    this.combatEffects.clearInFlight();
    this.sweepPhase = 'cloud_hold';
    this.sweepElapsed = 0;
    this.sweepDirSign = direction === 'target' ? 1 : -1;

    this.camDist = this.defaultDistance * 2.24;
    this.camElev = 1.24;
    this.camAzim = -this.sweepDirSign * 0.08;
    this.camPanX = 0;
    this.camPanZ = 0;

    this.targetDist = this.defaultDistance;
    this.targetElev = this.defaultElevation;
    this.targetAzim = this.defaultAzimuth;
    this.targetPanX = 0;
    this.targetPanZ = 0;
  }

  /**
   * Phase 3 of the "Through the Clouds" transition (~1050ms, easeOutCubic):
   * Camera descends calmly through the opening cloud hole onto the new tactical board.
   */
  public beginCloudDescent(direction: 'target' | 'own', durationMs = 1050): void {
    this.sweepPhase = 'descent';
    this.sweepElapsed = 0;
    this.sweepDuration = Math.max(0.25, durationMs / 1000);
    this.sweepDirSign = direction === 'target' ? 1 : -1;

    this.sweepStartDist = this.camDist;
    this.sweepStartElev = this.camElev;
    this.sweepStartAzim = this.camAzim;
    this.sweepStartPanX = this.camPanX;
    this.sweepStartPanZ = this.camPanZ;

    this.targetDist = this.defaultDistance;
    this.targetElev = this.defaultElevation;
    this.targetAzim = this.defaultAzimuth;
    this.targetPanX = 0;
    this.targetPanZ = 0;
  }

  /**
   * Direct fallback sweep for manual Tab peeks without full cloud sequence.
   */
  public playPerspectiveTransition(direction: 'target' | 'own'): void {
    this.combatEffects.clearInFlight();
    this.sweepDirSign = direction === 'target' ? 1 : -1;
    this.camDist = this.defaultDistance * 1.28;
    this.camElev = Math.min(1.12, this.defaultElevation + 0.14);
    this.camAzim = -this.sweepDirSign * 0.12;
    this.camPanX = 0;
    this.camPanZ = 0;
    this.beginCloudDescent(direction, 480);
  }

  public getCameraSnapshot(): CameraViewSnapshot {
    const zoomPercent = Math.round((this.defaultDistance / this.targetDist) * 100);
    const isModified =
      Math.abs(this.targetDist - this.defaultDistance) > 0.25 ||
      Math.abs(this.targetElev - this.defaultElevation) > 0.02 ||
      Math.abs(this.targetAzim - this.defaultAzimuth) > 0.02 ||
      Math.abs(this.targetPanX) > 0.08 ||
      Math.abs(this.targetPanZ) > 0.08;
    return { zoomPercent, isModified };
  }

  // -------------------------------------------------------------------------
  // Exact 3D Raycasting onto the Y = 0 water plane
  // -------------------------------------------------------------------------
  public raycastClientPoint(clientX: number, clientY: number): Coord | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.rayNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.rayNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.rayNdc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.waterPlane, this.rayHit);
    if (!hit) return null;

    const gx = Math.floor(hit.x + this.boardWidth * 0.5);
    const gy = Math.floor(hit.z + this.boardHeight * 0.5);
    if (gx < 0 || gy < 0 || gx >= this.boardWidth || gy >= this.boardHeight) {
      return null;
    }
    return { x: gx, y: gy };
  }

  private syncShips(
    ships: ReadonlyArray<PlacedShipDto | SunkShipDto>,
    boardOwnerId?: string
  ): void {
    const boardChanged =
      this.hasCompletedInitialSync && boardOwnerId !== this.lastBoardOwnerId;
    const allowSinkAnimation = this.hasCompletedInitialSync && !boardChanged;

    const hash = `${boardOwnerId ?? ''}|v${getShipModelCacheVersion()}|${ships
      .map((s) => {
        const isSunk = 'isSunk' in s ? s.isSunk : true;
        const cellsSig = s.cells.map((c) => `${c.x},${c.y}`).join(';');
        return `${s.ownerId ?? 'own'}:${s.templateId}:${s.origin.x},${s.origin.y}:${s.orientation}:${isSunk ? 1 : 0}:${cellsSig}`;
      })
      .join('|')}`;
    if (hash === this.lastShipsHash) return;

    // Identify flagship (prefer explicit isFlagship flag, fallback to largest intact ship)
    let flagshipKey: string | null = null;
    for (const s of ships) {
      const isSunk = 'isSunk' in s ? s.isSunk : true;
      if (!isSunk && s.isFlagship) {
        flagshipKey = `${s.ownerId ?? 'own'}:${s.templateId}`;
        break;
      }
    }
    if (!flagshipKey) {
      let maxLen = -1;
      for (const s of ships) {
        const isSunk = 'isSunk' in s ? s.isSunk : true;
        if (!isSunk && s.length > maxLen) {
          maxLen = s.length;
          flagshipKey = `${s.ownerId ?? 'own'}:${s.templateId}`;
        }
      }
    }

    let deferredAnySink = false;
    const activeKeys = new Set<string>();
    for (const s of ships) {
      const key = `${s.ownerId ?? 'own'}:${s.templateId}`;
      activeKeys.add(key);
      const isSunk = 'isSunk' in s ? s.isSunk : true;
      const isFlagship = key === flagshipKey;
      const cellsSig = s.cells.map((c) => `${c.x},${c.y}`).join(';');

      const existing = this.shipInstances.get(key);
      const isNewlySunk = isSunk && (!existing || !existing.isSunk);

      // Hold the newly-sunk ship transition while its fatal shell is still in mid-air
      // so the hull snaps & explodes on exact impact (t = 0.0s), never prematurely!
      if (
        allowSinkAnimation &&
        isNewlySunk &&
        s.cells.some((c) => this.combatEffects.inFlightCellKeys.has(coordKey(c)))
      ) {
        deferredAnySink = true;
        continue;
      }

      const glbReadyUpgrade = Boolean(existing && !existing.usedGlb && hasShipGlbLoaded(s.shipClass));
      const needsRebuild =
        !existing ||
        glbReadyUpgrade ||
        existing.orientation !== s.orientation ||
        existing.cellsSignature !== cellsSig ||
        existing.isFlagship !== isFlagship ||
        existing.isSunk !== isSunk;

      if (needsRebuild) {
        const wasAfloat = Boolean(existing && !existing.isSunk);
        if (existing) {
          this.shipsGroup.remove(existing.root);
          existing.bobGroup.clear();
          existing.root.clear();
          existing.dispose();
          this.shipInstances.delete(key);
        }
        const shouldPlaySink = allowSinkAnimation && isNewlySunk;
        const created = createShipInstance3D(
          s,
          this.boardWidth,
          this.boardHeight,
          isFlagship,
          shouldPlaySink ? { wasAfloat } : undefined
        );
        this.shipInstances.set(key, created);
        this.shipsGroup.add(created.root);

        if (shouldPlaySink) {
          this.combatEffects.triggerShipSinkingSequence(s.cells, wasAfloat);
        }
      }
    }

    // Remove ships no longer present & strictly purge any orphaned child in shipsGroup
    this.shipInstances.forEach((inst, key) => {
      if (!activeKeys.has(key)) {
        this.shipsGroup.remove(inst.root);
        inst.bobGroup.clear();
        inst.root.clear();
        inst.dispose();
        this.shipInstances.delete(key);
      }
    });
    const validRoots = new Set<THREE.Object3D>();
    this.shipInstances.forEach((inst) => validRoots.add(inst.root));
    for (let i = this.shipsGroup.children.length - 1; i >= 0; i -= 1) {
      const child = this.shipsGroup.children[i]!;
      if (!validRoots.has(child)) {
        this.shipsGroup.remove(child);
      }
    }

    this.lastBoardOwnerId = boardOwnerId;
    this.hasCompletedInitialSync = true;
    this.lastShipsHash = deferredAnySink ? '' : hash;
  }

  private updateCameraTransform(alpha: number, dtSec = 0.016): void {
    if (this.sweepPhase === 'ascent') {
      this.sweepElapsed += dtSec;
      const u = Math.min(1, this.sweepElapsed / this.sweepDuration);
      // Phase 1: easeInCubic lift-off into the clouds
      const ease = u * u * u;
      const endDist = this.defaultDistance * 2.18;
      const endElev = 1.22;
      const endAzim = this.sweepDirSign * 0.09;

      this.camDist = this.sweepStartDist + (endDist - this.sweepStartDist) * ease;
      this.camElev = this.sweepStartElev + (endElev - this.sweepStartElev) * ease;
      this.camAzim = this.sweepStartAzim + (endAzim - this.sweepStartAzim) * ease;
      this.camPanX = this.sweepStartPanX * (1 - ease);
      this.camPanZ = this.sweepStartPanZ * (1 - ease);
    } else if (this.sweepPhase === 'cloud_hold') {
      // Phase 2: camera waits high above the newly swapped board behind the cloud deck
      this.sweepElapsed += dtSec;
    } else if (this.sweepPhase === 'descent') {
      this.sweepElapsed += dtSec;
      const u = Math.min(1, this.sweepElapsed / this.sweepDuration);
      // Phase 3: easeOutCubic descent through the opening cloud hole
      const ease = 1 - Math.pow(1 - u, 3);
      this.camDist = this.sweepStartDist + (this.targetDist - this.sweepStartDist) * ease;
      this.camElev = this.sweepStartElev + (this.targetElev - this.sweepStartElev) * ease;
      this.camAzim = this.sweepStartAzim + (this.targetAzim - this.sweepStartAzim) * ease;
      this.camPanX = this.sweepStartPanX + (this.targetPanX - this.sweepStartPanX) * ease;
      this.camPanZ = this.sweepStartPanZ + (this.targetPanZ - this.sweepStartPanZ) * ease;
      if (u >= 1) {
        this.sweepPhase = 'idle';
      }
    } else if (this.celebrationOrbitActive) {
      // Gentle cinematic slow orbit over the battlefield behind the Victory/Defeat overlay
      this.celebrationOrbitAngle += dtSec * 0.14;
      const orbitDist = this.defaultDistance * 1.14;
      const orbitElev = Math.max(0.62, this.defaultElevation * 0.9);
      const orbitAzim = Math.sin(this.celebrationOrbitAngle) * 0.62;
      const orbitLerp = 1 - Math.exp(-dtSec * 2.4);

      this.camDist += (orbitDist - this.camDist) * orbitLerp;
      this.camElev += (orbitElev - this.camElev) * orbitLerp;
      this.camAzim += (orbitAzim - this.camAzim) * orbitLerp;
      this.camPanX += (0 - this.camPanX) * orbitLerp;
      this.camPanZ += (0 - this.camPanZ) * orbitLerp;
    } else {
      this.camDist += (this.targetDist - this.camDist) * alpha;
      this.camElev += (this.targetElev - this.camElev) * alpha;
      this.camAzim += (this.targetAzim - this.camAzim) * alpha;
      this.camPanX += (this.targetPanX - this.camPanX) * alpha;
      this.camPanZ += (this.targetPanZ - this.camPanZ) * alpha;
    }

    const shake = this.combatEffects.getCameraShakeOffset();
    const horiz = Math.cos(this.camElev) * this.camDist;
    const camX = this.camPanX + Math.sin(this.camAzim) * horiz + shake.x;
    const camY = Math.sin(this.camElev) * this.camDist + shake.y;
    const camZ = this.camPanZ + Math.cos(this.camAzim) * horiz;

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this.camPanX, 0, this.camPanZ);
  }

  public renderFrame(
    nowMs: number,
    dtMs: number,
    state: BoardSceneRenderState,
    theme: ArenaTheme
  ): void {
    if (this.disposed) return;

    if (theme.id !== this.currentTheme.id) {
      this.applyTheme(theme);
    }
    this.applyBoardPalette(state.boardPalette ?? null);

    const timeSec = nowMs * 0.001;
    const dtSec = Math.min(0.05, Math.max(0.001, dtMs * 0.001));

    // Sync scene state cleanly (diff-cached so steady frames do zero allocations)
    this.water.updateObstacleMask(state.terrain.islands, state.ships);
    this.water.update(timeSec);
    this.environmentDecor.update(timeSec, dtSec);

    // Step combat VFX first so impacts immediately release held markers & trigger ship sinking at t = 0.0s
    this.combatEffects.update(dtSec, state.ships, state.revealedCells);

    this.syncShips(state.ships, state.boardOwnerId);
    this.terrainAndMarkers.syncIslands(state.terrain.islands, theme);
    this.terrainAndMarkers.syncStorm(state.terrain.storm);
    this.terrainAndMarkers.syncDeploymentZone(state.deploymentZone ?? null);
    this.terrainAndMarkers.syncSupplyCrates(state.terrain.supplyCrates);
    this.terrainAndMarkers.syncMinesAndDecoys(state.mines, state.decoys);

    this.terrainAndMarkers.syncRevealedMarkers(
      state.revealedCells,
      state.ships,
      this.combatEffects.inFlightCellKeys,
      state.repairedCoords,
      state.visualEffects ?? DEFAULT_VISUAL_EFFECTS
    );
    this.terrainAndMarkers.syncGhostAndHover(
      state.ghostCells,
      state.hoverCoord,
      state.highlightCoord,
      Boolean(state.suppressHoverReticle)
    );
    this.terrainAndMarkers.syncIntelAndPings(state.intelZones, state.mapPings);
    this.terrainAndMarkers.update(timeSec, dtSec);

    this.redrawAxisLabels(state.suppressHoverReticle ? null : state.hoverCoord);

    // Animate ships (wave buoyancy, capsize, rotating radars & firing turrets)
    const turretState = this.combatEffects.getTurretState();
    this.shipInstances.forEach((inst) => {
      updateShipInstance3D(
        inst,
        timeSec,
        dtSec,
        state.flagshipShieldActive,
        state.jammingActive,
        turretState
      );
    });

    // Smooth camera damping + shake (or cinematic celebration orbit on match end)
    const nextOrbit = Boolean(state.celebrationOrbit);
    if (nextOrbit && !this.celebrationOrbitActive) {
      this.celebrationOrbitAngle = Math.asin(Math.max(-1, Math.min(1, this.camAzim / 0.62)));
      this.sweepPhase = 'idle';
    }
    this.celebrationOrbitActive = nextOrbit;
    const camLerp = 1 - Math.exp(-dtSec * 12);
    this.updateCameraTransform(camLerp, dtSec);

    this.composer.render();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.composer.dispose();
    this.bloomPass.dispose();

    this.water.dispose();
    this.environmentDecor.dispose();
    this.terrainAndMarkers.dispose();
    this.combatEffects.dispose();

    this.shipInstances.forEach((inst) => inst.dispose());
    this.shipInstances.clear();

    this.frameGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        const m = mesh.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m?.dispose();
      }
    });
    this.topAxisTex?.dispose();
    this.leftAxisTex?.dispose();

    this.skyDome.geometry.dispose();
    this.skyMaterial.dispose();

    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    this.pmremGenerator.dispose();
    this.renderer.dispose();
  }
}
