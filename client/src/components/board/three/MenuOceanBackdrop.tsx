import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { PlacedShipDto } from '@schiffe/shared';
import { useArenaTheme, type ArenaThemeId } from '../../../themes/arenaThemes.js';
import { ArenaEnvironment3D } from './arenaEnvironment3D.js';
import {
  createShipInstance3D,
  updateShipInstance3D,
  type ShipInstance3D
} from './shipModels3D.js';
import { WaterSystem3D } from './waterShader3D.js';

export interface MenuOceanBackdropProps {
  /** True on the Home Title Screen (dramatic hero framing, low golden sun, mouse parallax). */
  heroMode?: boolean;
}

interface BackdropLighting {
  exposure: number;
  sunPos: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  rimColor: string;
  rimIntensity: number;
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  fogDensity: number;
}

// Dramatic cinema gold-vs-steel-blue lighting presets for the hero title screen
const BACKDROP_LIGHTING: Record<ArenaThemeId, BackdropLighting> = {
  ocean: {
    exposure: 1.14,
    sunPos: [20, 4.3, -30],
    sunColor: '#ffba6b',
    sunIntensity: 3.35,
    hemiSky: '#7ab8e8',
    hemiGround: '#082038',
    rimColor: '#38bdf8',
    rimIntensity: 0.95,
    skyTop: '#061428',
    skyHorizon: '#3c688c',
    fogColor: '#122c44',
    fogDensity: 0.0115
  },
  caribbean: {
    exposure: 1.16,
    sunPos: [21, 6.2, -28],
    sunColor: '#ffe09c',
    sunIntensity: 3.25,
    hemiSky: '#98ebe6',
    hemiGround: '#093c4f',
    rimColor: '#2dd4bf',
    rimIntensity: 0.8,
    skyTop: '#082c40',
    skyHorizon: '#3baab5',
    fogColor: '#124b60',
    fogDensity: 0.0105
  },
  arctic: {
    exposure: 1.08,
    sunPos: [-18, 4.8, -28],
    sunColor: '#e2efff',
    sunIntensity: 2.75,
    hemiSky: '#c6e2fc',
    hemiGround: '#13273d',
    rimColor: '#93c5fd',
    rimIntensity: 0.9,
    skyTop: '#0e1d2e',
    skyHorizon: '#6793b8',
    fogColor: '#1d364f',
    fogDensity: 0.013
  },
  sunset: {
    exposure: 1.18,
    sunPos: [18, 3.4, -30],
    sunColor: '#ff9640',
    sunIntensity: 3.55,
    hemiSky: '#f29564',
    hemiGround: '#16162e',
    rimColor: '#fb923c',
    rimIntensity: 1.1,
    skyTop: '#0f0e22',
    skyHorizon: '#c45838',
    fogColor: '#2a1c34',
    fogDensity: 0.012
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
  varying vec3 vDir;
  void main() {
    vec3 dir = normalize(vDir);
    vec3 sunDir = normalize(uSunDir);

    float h = clamp(dir.y * 1.4, 0.0, 1.0);
    vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.54));

    // Warm copper-gold atmospheric horizon band
    float horizonBand = exp(-abs(dir.y) * 8.5);
    col += mix(uHorizonColor, uSunColor, 0.58) * horizonBand * 0.34;

    // Dramatic low-sun disc + wide Mie glow (HDR for UnrealBloomPass)
    float sunAmt = max(dot(dir, sunDir), 0.0);
    float mieWide = pow(sunAmt, 5.0) * 0.28;
    float mieTight = pow(sunAmt, 34.0) * 0.68;
    float sunCorona = pow(sunAmt, 190.0) * 1.35;
    float sunDisc = smoothstep(0.9968, 0.9989, sunAmt) * 2.9;
    col += uSunColor * (mieWide + mieTight + sunCorona + sunDisc);

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Heroic 4-ship naval battle group in dramatic echelon formation
const SHOWCASE_FLEET: PlacedShipDto[] = [
  {
    // Imposing Battleship in the hero foreground/midground
    templateId: 'showcase-bb',
    name: 'Schlachtschiff',
    shipClass: 'BB',
    length: 4,
    origin: { x: 4, y: 5 },
    orientation: 0,
    cells: [
      { x: 4, y: 5 },
      { x: 5, y: 5 },
      { x: 6, y: 5 },
      { x: 7, y: 5 }
    ],
    hits: [],
    isSunk: false,
    isFlagship: true
  },
  {
    // Escort Carrier steaming off the port quarter
    templateId: 'showcase-cvn',
    name: 'Flugzeugträger',
    shipClass: 'CVN',
    length: 5,
    origin: { x: 2, y: 2 },
    orientation: 0,
    cells: [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 4, y: 2 },
      { x: 5, y: 2 },
      { x: 6, y: 2 }
    ],
    hits: [],
    isSunk: false
  },
  {
    // Guided Missile Cruiser screening the flank
    templateId: 'showcase-cg',
    name: 'Kreuzer',
    shipClass: 'CG',
    length: 3,
    origin: { x: 6, y: 8 },
    orientation: 0,
    cells: [
      { x: 6, y: 8 },
      { x: 7, y: 8 },
      { x: 8, y: 8 }
    ],
    hits: [],
    isSunk: false
  },
  {
    // Fast Destroyer leading the point screen
    templateId: 'showcase-ddg',
    name: 'Zerstörer',
    shipClass: 'DDG',
    length: 2,
    origin: { x: 8, y: 3 },
    orientation: 0,
    cells: [
      { x: 8, y: 3 },
      { x: 9, y: 3 }
    ],
    hits: [],
    isSunk: false
  }
];

function attachNavigationLights(
  inst: ShipInstance3D,
  geo: THREE.SphereGeometry,
  portMat: THREE.MeshBasicMaterial,
  starboardMat: THREE.MeshBasicMaterial,
  mastheadMat: THREE.MeshBasicMaterial
): void {
  const halfLen = inst.length * 0.44;
  // Port (left, -Z) red nav light
  const portLight = new THREE.Mesh(geo, portMat);
  portLight.position.set(halfLen * 0.18, 0.34, -0.26);
  inst.bobGroup.add(portLight);

  // Starboard (right, +Z) green nav light
  const starboardLight = new THREE.Mesh(geo, starboardMat);
  starboardLight.position.set(halfLen * 0.18, 0.34, 0.26);
  inst.bobGroup.add(starboardLight);

  // Warm-white masthead & stern position lights (shimmer softly in UnrealBloomPass)
  const mastLight = new THREE.Mesh(geo, mastheadMat);
  mastLight.position.set(0.05, 0.72, 0);
  inst.bobGroup.add(mastLight);

  const sternLight = new THREE.Mesh(geo, mastheadMat);
  sternLight.position.set(-halfLen * 0.88, 0.28, 0);
  inst.bobGroup.add(sternLight);
}

/**
 * Full-bleed live 3D AAA ocean & naval task-force backdrop for the Title Screen & Lobby.
 * Features dramatic low golden-copper sun, 4-ship echelon diorama with nav lights,
 * drifting sea-spray mist, slow hero camera sweep, and smooth mouse parallax.
 */
export function MenuOceanBackdrop({ heroMode = true }: MenuOceanBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { theme } = useArenaTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const heroModeRef = useRef(heroMode);
  heroModeRef.current = heroMode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.4, 200);
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    let envRenderTarget: THREE.WebGLRenderTarget | null = null;

    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color('#061428') },
        uHorizonColor: { value: new THREE.Color('#3c688c') },
        uSunColor: { value: new THREE.Color('#ffba6b') },
        uSunDir: { value: new THREE.Vector3(20, 4.3, -30).normalize() }
      }
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(140, 32, 18), skyMat);
    scene.add(skyDome);

    const sunLight = new THREE.DirectionalLight(0xffba6b, 3.35);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.left = -14;
    sunLight.shadow.camera.right = 14;
    sunLight.shadow.camera.top = 14;
    sunLight.shadow.camera.bottom = -14;
    scene.add(sunLight);

    const hemiLight = new THREE.HemisphereLight(0x7ab8e8, 0x082038, 1.08);
    scene.add(hemiLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.95);
    rimLight.position.set(-16, 7, 14);
    scene.add(rimLight);

    const water = new WaterSystem3D({
      boardWidth: 10,
      boardHeight: 10,
      highDetail: true,
      showGrid: false
    });
    water.updateObstacleMask([], SHOWCASE_FLEET);
    scene.add(water.mesh);

    const envDecor = new ArenaEnvironment3D(10, 10);
    scene.add(envDecor.root);

    // Subtle HDR navigation lights shared across all 4 hero ships
    const navLightGeo = new THREE.SphereGeometry(0.036, 8, 6);
    const portLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.25, 0.22) });
    const starboardLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.22, 2.2, 0.55) });
    const mastheadLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.2, 1.35) });

    // Spawn live 3D naval battle group
    const fleetGroup = new THREE.Group();
    const shipInstances: ShipInstance3D[] = SHOWCASE_FLEET.map((s) => {
      const inst = createShipInstance3D(s, 10, 10, Boolean(s.isFlagship));
      attachNavigationLights(inst, navLightGeo, portLightMat, starboardLightMat, mastheadLightMat);
      return inst;
    });
    for (const inst of shipInstances) {
      fleetGroup.add(inst.root);
    }
    scene.add(fleetGroup);

    // Atmospheric sea-spray / mist particles drifting gently over the ocean
    const mistCount = 140;
    const mistPositions = new Float32Array(mistCount * 3);
    for (let i = 0; i < mistCount; i += 1) {
      mistPositions[i * 3] = (Math.random() - 0.5) * 28;
      mistPositions[i * 3 + 1] = 0.15 + Math.random() * 2.4;
      mistPositions[i * 3 + 2] = (Math.random() - 0.5) * 26;
    }
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPositions, 3));
    const mistMat = new THREE.PointsMaterial({
      color: 0xfde6c4,
      size: 0.085,
      transparent: true,
      opacity: 0.34,
      depthWrite: false
    });
    const mistPoints = new THREE.Points(mistGeo, mistMat);
    scene.add(mistPoints);

    // Post-processing: RenderPass + UnrealBloomPass + OutputPass
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.46,
      0.42,
      0.84
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    let appliedThemeId: ArenaThemeId | null = null;
    const applyCurrentTheme = () => {
      const t = themeRef.current;
      if (t.id === appliedThemeId) return;
      appliedThemeId = t.id;

      const p = BACKDROP_LIGHTING[t.id];
      renderer.toneMappingExposure = p.exposure;
      sunLight.position.set(p.sunPos[0], p.sunPos[1], p.sunPos[2]);
      sunLight.color.set(p.sunColor);
      sunLight.intensity = p.sunIntensity;
      hemiLight.color.set(p.hemiSky);
      hemiLight.groundColor.set(p.hemiGround);
      rimLight.color.set(p.rimColor);
      rimLight.intensity = p.rimIntensity;

      const skyTop = new THREE.Color(p.skyTop);
      const skyHorizon = new THREE.Color(p.skyHorizon);
      const fogColor = new THREE.Color(p.fogColor);

      (skyMat.uniforms.uTopColor!.value as THREE.Color).copy(skyTop);
      (skyMat.uniforms.uHorizonColor!.value as THREE.Color).copy(skyHorizon);
      (skyMat.uniforms.uSunColor!.value as THREE.Color).set(p.sunColor);
      (skyMat.uniforms.uSunDir!.value as THREE.Vector3).copy(sunLight.position).normalize();
      scene.fog = new THREE.FogExp2(fogColor, p.fogDensity);

      mistMat.color.set(t.id === 'arctic' ? '#dbeafe' : '#fde6c4');

      water.updateTheme(
        t,
        sunLight.position.clone().normalize(),
        new THREE.Color(p.sunColor),
        skyTop,
        skyHorizon,
        fogColor,
        p.fogDensity
      );
      envDecor.setTheme(t.id);

      const envScene = new THREE.Scene();
      const envSky = new THREE.Mesh(new THREE.SphereGeometry(10, 12, 8), skyMat);
      envScene.add(envSky);
      const prev = envRenderTarget;
      envRenderTarget = pmremGenerator.fromScene(envScene, 0.04);
      scene.environment = envRenderTarget.texture;
      envSky.geometry.dispose();
      if (prev) prev.dispose();
    };

    // Smooth mouse parallax tracking
    const mouseTarget = { x: 0, y: 0 };
    const mouseSmooth = { x: 0, y: 0 };
    const handlePointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      mouseTarget.x = Math.max(-1, Math.min(1, nx));
      mouseTarget.y = Math.max(-1, Math.min(1, ny));
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const syncSize = () => {
      const w = Math.max(320, window.innerWidth);
      const h = Math.max(240, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      composer.setSize(w, h);
      bloomPass.setSize(w, h);
    };

    applyCurrentTheme();
    syncSize();
    window.addEventListener('resize', syncSize);

    let rafId = 0;
    let lastTs = performance.now();

    const frame = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTs) * 0.001));
      lastTs = now;
      const t = now * 0.001;

      applyCurrentTheme();
      water.update(t);
      envDecor.update(t, dtSec);

      for (const inst of shipInstances) {
        updateShipInstance3D(inst, t, dtSec, false, false, null);
      }

      // Gently drift sea-spray mist particles across the water
      const posAttr = mistGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < mistCount; i += 1) {
        const ix = i * 3;
        arr[ix] = arr[ix]! - dtSec * 0.55;
        arr[ix + 1] = arr[ix + 1]! + Math.sin(t * 0.9 + i) * dtSec * 0.08;
        if (arr[ix]! < -14) arr[ix] = 14;
      }
      posAttr.needsUpdate = true;

      // Smooth damped mouse parallax
      const lerpFactor = 1 - Math.exp(-dtSec * 3.8);
      mouseSmooth.x += (mouseTarget.x - mouseSmooth.x) * lerpFactor;
      mouseSmooth.y += (mouseTarget.y - mouseSmooth.y) * lerpFactor;

      if (heroModeRef.current) {
        // Dramatic low hero angle over the waves, gently sweeping around the battle group
        // Framed slightly left-offset so the 3D fleet & golden sun shine on the right 60%+
        const sweepAngle = -0.34 + Math.sin(t * 0.085) * 0.24 + mouseSmooth.x * 0.14;
        const radius = 10.6;
        const camY = 2.75 + Math.sin(t * 0.22) * 0.24 - mouseSmooth.y * 0.42;
        camera.position.set(
          Math.sin(sweepAngle) * radius - 1.2,
          Math.max(1.5, camY),
          Math.cos(sweepAngle) * radius + 0.6
        );
        camera.lookAt(-0.7 + mouseSmooth.x * 0.35, 0.58 - mouseSmooth.y * 0.15, -0.5);
      } else {
        // Calm higher vantage point in Room Staging
        const angle = 0.55 + t * 0.045 + mouseSmooth.x * 0.08;
        const radius = 12.8;
        camera.position.set(
          Math.sin(angle) * radius,
          5.0 + Math.sin(t * 0.24) * 0.32 - mouseSmooth.y * 0.25,
          Math.cos(angle) * radius
        );
        camera.lookAt(0.4, 0.45, -0.3);
      }

      composer.render();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSize);
      window.removeEventListener('pointermove', handlePointerMove);
      composer.dispose();
      bloomPass.dispose();
      water.dispose();
      envDecor.dispose();
      for (const inst of shipInstances) {
        inst.dispose();
      }
      navLightGeo.dispose();
      portLightMat.dispose();
      starboardLightMat.dispose();
      mastheadLightMat.dispose();
      mistGeo.dispose();
      mistMat.dispose();
      skyDome.geometry.dispose();
      skyMat.dispose();
      if (envRenderTarget) envRenderTarget.dispose();
      pmremGenerator.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className={`menu-ocean-backdrop ${heroMode ? 'is-hero-mode' : ''}`} aria-hidden="true">
      <canvas ref={canvasRef} className="menu-ocean-canvas" />
      <div className="menu-ocean-vignette" />
    </div>
  );
}
