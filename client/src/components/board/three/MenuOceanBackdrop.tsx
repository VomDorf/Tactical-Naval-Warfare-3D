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

interface BackdropLighting {
  exposure: number;
  sunPos: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  skyTop: string;
  skyHorizon: string;
  fogColor: string;
  fogDensity: number;
}

const BACKDROP_LIGHTING: Record<ArenaThemeId, BackdropLighting> = {
  ocean: {
    exposure: 1.08,
    sunPos: [18, 9.5, -28],
    sunColor: '#fff2d4',
    sunIntensity: 2.75,
    hemiSky: '#8bc6f2',
    hemiGround: '#0a2b48',
    skyTop: '#081b33',
    skyHorizon: '#2a6696',
    fogColor: '#123654',
    fogDensity: 0.013
  },
  caribbean: {
    exposure: 1.12,
    sunPos: [20, 12.5, -26],
    sunColor: '#fff9e6',
    sunIntensity: 2.95,
    hemiSky: '#a2f0e8',
    hemiGround: '#0b4659',
    skyTop: '#0b344a',
    skyHorizon: '#3db5bd',
    fogColor: '#135268',
    fogDensity: 0.011
  },
  arctic: {
    exposure: 1.04,
    sunPos: [-16, 8.2, -26],
    sunColor: '#e6f3ff',
    sunIntensity: 2.45,
    hemiSky: '#c6e2fc',
    hemiGround: '#172e47',
    skyTop: '#122235',
    skyHorizon: '#6b9ac0',
    fogColor: '#223e59',
    fogDensity: 0.015
  },
  sunset: {
    exposure: 1.15,
    sunPos: [-18, 5.5, -28],
    sunColor: '#ffaa4c',
    sunIntensity: 3.15,
    hemiSky: '#f29b68',
    hemiGround: '#191a36',
    skyTop: '#121026',
    skyHorizon: '#c25b3d',
    fogColor: '#2b1e36',
    fogDensity: 0.014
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

    float h = clamp(dir.y * 1.45, 0.0, 1.0);
    vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.58));
    float horizonBand = exp(-abs(dir.y) * 9.5);
    col += mix(uHorizonColor, uSunColor, 0.45) * horizonBand * 0.22;

    // Visible sun disc + atmospheric Mie scattering (HDR for UnrealBloomPass)
    float sunAmt = max(dot(dir, sunDir), 0.0);
    float mieWide = pow(sunAmt, 6.0) * 0.22;
    float mieTight = pow(sunAmt, 40.0) * 0.55;
    float sunCorona = pow(sunAmt, 220.0) * 1.15;
    float sunDisc = smoothstep(0.997, 0.999, sunAmt) * 2.5;
    col += uSunColor * (mieWide + mieTight + sunCorona + sunDisc);

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Showcase naval task force cruising in formation on the menu ocean
const SHOWCASE_FLEET: PlacedShipDto[] = [
  {
    templateId: 'showcase-cvn',
    name: 'Flugzeugträger',
    shipClass: 'CVN',
    length: 5,
    origin: { x: 2, y: 4 },
    orientation: 0,
    cells: [
      { x: 2, y: 4 },
      { x: 3, y: 4 },
      { x: 4, y: 4 },
      { x: 5, y: 4 },
      { x: 6, y: 4 }
    ],
    hits: [],
    isSunk: false,
    isFlagship: true
  },
  {
    templateId: 'showcase-bb',
    name: 'Schlachtschiff',
    shipClass: 'BB',
    length: 4,
    origin: { x: 5, y: 1 },
    orientation: 0,
    cells: [
      { x: 5, y: 1 },
      { x: 6, y: 1 },
      { x: 7, y: 1 },
      { x: 8, y: 1 }
    ],
    hits: [],
    isSunk: false
  },
  {
    templateId: 'showcase-cg',
    name: 'Kreuzer',
    shipClass: 'CG',
    length: 3,
    origin: { x: 1, y: 7 },
    orientation: 0,
    cells: [
      { x: 1, y: 7 },
      { x: 2, y: 7 },
      { x: 3, y: 7 }
    ],
    hits: [],
    isSunk: false
  },
  {
    templateId: 'showcase-ddg',
    name: 'Zerstörer',
    shipClass: 'DDG',
    length: 2,
    origin: { x: 7, y: 6 },
    orientation: 0,
    cells: [
      { x: 7, y: 6 },
      { x: 8, y: 6 }
    ],
    hits: [],
    isSunk: false
  }
];

/**
 * Full-bleed live 3D ocean & naval task-force backdrop for Main Menu & Room Staging.
 * Slowly orbits around a 3D fleet sailing through the active arena theme with bloom & sun path.
 */
export function MenuOceanBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { theme } = useArenaTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;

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
    const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.5, 180);
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    let envRenderTarget: THREE.WebGLRenderTarget | null = null;

    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color('#081b33') },
        uHorizonColor: { value: new THREE.Color('#2a6696') },
        uSunColor: { value: new THREE.Color('#fff2d4') },
        uSunDir: { value: new THREE.Vector3(18, 9.5, -28).normalize() }
      }
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(130, 28, 16), skyMat);
    scene.add(skyDome);

    const sunLight = new THREE.DirectionalLight(0xfff2d4, 2.75);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.left = -14;
    sunLight.shadow.camera.right = 14;
    sunLight.shadow.camera.top = 14;
    sunLight.shadow.camera.bottom = -14;
    scene.add(sunLight);

    const hemiLight = new THREE.HemisphereLight(0x8bc6f2, 0x0a2b48, 1.08);
    scene.add(hemiLight);

    const water = new WaterSystem3D({
      boardWidth: 10,
      boardHeight: 10,
      highDetail: false,
      showGrid: false
    });
    water.updateObstacleMask([], SHOWCASE_FLEET);
    scene.add(water.mesh);

    const envDecor = new ArenaEnvironment3D(10, 10);
    scene.add(envDecor.root);

    // Spawn live 3D naval showcase fleet in the center of the ocean
    const fleetGroup = new THREE.Group();
    const shipInstances: ShipInstance3D[] = SHOWCASE_FLEET.map((s) =>
      createShipInstance3D(s, 10, 10, Boolean(s.isFlagship))
    );
    for (const inst of shipInstances) {
      fleetGroup.add(inst.root);
    }
    scene.add(fleetGroup);

    // Post-processing: RenderPass + UnrealBloomPass + OutputPass
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.42,
      0.38,
      0.86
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

      const skyTop = new THREE.Color(p.skyTop);
      const skyHorizon = new THREE.Color(p.skyHorizon);
      const fogColor = new THREE.Color(p.fogColor);

      (skyMat.uniforms.uTopColor!.value as THREE.Color).copy(skyTop);
      (skyMat.uniforms.uHorizonColor!.value as THREE.Color).copy(skyHorizon);
      (skyMat.uniforms.uSunColor!.value as THREE.Color).set(p.sunColor);
      (skyMat.uniforms.uSunDir!.value as THREE.Vector3).copy(sunLight.position).normalize();
      scene.fog = new THREE.FogExp2(fogColor, p.fogDensity);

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

      // Update PMREM environment reflections for metallic ship hulls
      const envScene = new THREE.Scene();
      const envSky = new THREE.Mesh(new THREE.SphereGeometry(10, 12, 8), skyMat);
      envScene.add(envSky);
      const prev = envRenderTarget;
      envRenderTarget = pmremGenerator.fromScene(envScene, 0.04);
      scene.environment = envRenderTarget.texture;
      envSky.geometry.dispose();
      if (prev) prev.dispose();
    };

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

      // Majestic slow orbit around the naval task force with sun & horizon in frame
      const angle = 0.55 + t * 0.055;
      const radius = 12.8;
      camera.position.set(
        Math.sin(angle) * radius,
        5.1 + Math.sin(t * 0.24) * 0.35,
        Math.cos(angle) * radius
      );
      camera.lookAt(0.4, 0.45, -0.3);

      composer.render();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSize);
      composer.dispose();
      bloomPass.dispose();
      water.dispose();
      envDecor.dispose();
      for (const inst of shipInstances) {
        inst.dispose();
      }
      skyDome.geometry.dispose();
      skyMat.dispose();
      if (envRenderTarget) envRenderTarget.dispose();
      pmremGenerator.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="menu-ocean-backdrop" aria-hidden="true">
      <canvas ref={canvasRef} className="menu-ocean-canvas" />
      <div className="menu-ocean-vignette" />
    </div>
  );
}
