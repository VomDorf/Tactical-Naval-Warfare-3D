import * as THREE from 'three';
import type { ArenaThemeId } from '../../../themes/arenaThemes.js';
import { sampleWaveHeight } from './waterShader3D.js';

interface BobbingProp {
  obj: THREE.Object3D;
  wx: number;
  wz: number;
  baseY: number;
  phase: number;
  rollScale: number;
}

interface OrbitingGull {
  group: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  centerX: number;
  centerZ: number;
  radius: number;
  height: number;
  speed: number;
  phase: number;
}

interface SwayingPalm {
  crown: THREE.Group;
  phase: number;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function disposeGroup(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0]!;
    group.remove(child);
    child.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh || (obj as THREE.Points).isPoints || (obj as THREE.Line).isLine) {
        mesh.geometry?.dispose();
        const mat = mesh.material;
        if (Array.isArray(mat)) {
          for (const m of mat) m.dispose();
        } else if (mat) {
          const tex = (mat as THREE.MeshStandardMaterial).map;
          if (tex) tex.dispose();
          mat.dispose();
        }
      }
    });
  }
}

const AURORA_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const AURORA_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    float wave1 = sin(vUv.x * 16.0 + uTime * 0.45) * 0.5 + 0.5;
    float wave2 = sin(vUv.x * 29.0 - uTime * 0.65 + vUv.y * 4.0) * 0.5 + 0.5;
    float curtain = pow(wave1 * 0.6 + wave2 * 0.4, 1.8);
    float vertFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.15, vUv.y);
    float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    vec3 col = mix(vec3(0.18, 0.88, 0.72), vec3(0.32, 0.64, 0.98), vUv.y);
    float alpha = curtain * vertFade * edgeFade * 0.42;
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Rich, atmospheric 3D outer-ocean scenery around the tactical board frame.
 * Purely decorative (raycast-ignored) and tailored per synchronized arena theme.
 */
export class ArenaEnvironment3D {
  public readonly root = new THREE.Group();

  private currentThemeId: ArenaThemeId | null = null;
  private boardWidth: number;
  private boardHeight: number;

  private bobbingProps: BobbingProp[] = [];
  private gulls: OrbitingGull[] = [];
  private palms: SwayingPalm[] = [];
  private lighthouseBeamPivot: THREE.Group | null = null;
  private snowPoints: THREE.Points | null = null;
  private auroraMat: THREE.ShaderMaterial | null = null;

  constructor(boardWidth: number, boardHeight: number) {
    this.boardWidth = boardWidth;
    this.boardHeight = boardHeight;
  }

  public setTheme(themeId: ArenaThemeId): void {
    if (this.currentThemeId === themeId) return;
    this.currentThemeId = themeId;

    this.bobbingProps = [];
    this.gulls = [];
    this.palms = [];
    this.lighthouseBeamPivot = null;
    this.snowPoints = null;
    this.auroraMat = null;
    disposeGroup(this.root);

    switch (themeId) {
      case 'arctic':
        this.buildArcticDecor();
        break;
      case 'caribbean':
        this.buildCaribbeanDecor();
        break;
      case 'sunset':
        this.buildSunsetDecor();
        break;
      case 'ocean':
      default:
        this.buildOceanDecor();
        break;
    }
  }

  private getSafeRadius(): number {
    return Math.hypot(this.boardWidth * 0.5, this.boardHeight * 0.5) + 3.2;
  }

  private placeAtAngle(angle: number, extraDist: number): { x: number; z: number } {
    const r = this.getSafeRadius() + extraDist;
    return {
      x: Math.cos(angle) * r,
      z: Math.sin(angle) * r
    };
  }

  // -------------------------------------------------------------------------
  // 1. ARCTIC SEA: Icebergs, drifting ice floes, snow particles, polar aurora
  // -------------------------------------------------------------------------
  private buildArcticDecor(): void {
    const rand = seededRand(4091);

    const iceTopMat = new THREE.MeshStandardMaterial({
      color: 0xeaf6ff,
      roughness: 0.42,
      metalness: 0.08,
      flatShading: true
    });
    const iceWallMat = new THREE.MeshStandardMaterial({
      color: 0x93c5e6,
      roughness: 0.34,
      metalness: 0.14,
      flatShading: true
    });
    const iceSubMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.18,
      roughness: 0.5,
      transparent: true,
      opacity: 0.42
    });

    // 7 dramatic multi-tiered faceted icebergs ringing the board
    const bergAngles = [-2.55, -1.9, -1.18, -0.42, 0.38, 2.15, 2.75];
    for (let i = 0; i < bergAngles.length; i += 1) {
      const ang = bergAngles[i]! + (rand() - 0.5) * 0.18;
      const dist = 2.8 + rand() * 7.5;
      const pos = this.placeAtAngle(ang, dist);
      const scale = 1.3 + rand() * 1.5;

      const berg = new THREE.Group();
      berg.position.set(pos.x, -0.08, pos.z);
      berg.rotation.y = rand() * Math.PI * 2;

      // Submerged turquoise glacier shelf
      const shelf = new THREE.Mesh(
        new THREE.CylinderGeometry(scale * 1.45, scale * 1.8, 0.25, 7),
        iceSubMat
      );
      shelf.position.y = -0.02;
      berg.add(shelf);

      // Main stepped glacier slab
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(scale * 0.95, scale * 1.35, scale * 0.9, 6),
        iceWallMat
      );
      base.position.y = scale * 0.36;
      base.castShadow = true;
      base.receiveShadow = true;
      berg.add(base);

      // Tall jagged glacial spires
      const spireCount = 2 + Math.floor(rand() * 2);
      for (let s = 0; s < spireCount; s += 1) {
        const h = scale * (1.1 + rand() * 1.15);
        const r = scale * (0.42 + rand() * 0.34);
        const spire = new THREE.Mesh(new THREE.ConeGeometry(r, h, 5), s === 0 ? iceTopMat : iceWallMat);
        spire.position.set(
          (rand() - 0.5) * scale * 0.8,
          scale * 0.55 + h * 0.45,
          (rand() - 0.5) * scale * 0.8
        );
        spire.rotation.set((rand() - 0.5) * 0.16, rand() * Math.PI, (rand() - 0.5) * 0.16);
        spire.castShadow = true;
        spire.receiveShadow = true;
        berg.add(spire);
      }

      this.root.add(berg);
    }

    // 18 drifting flat ice floes bobbing around the perimeter
    const floeMat = new THREE.MeshStandardMaterial({
      color: 0xdff1ff,
      roughness: 0.52,
      metalness: 0.05,
      flatShading: true
    });
    for (let i = 0; i < 18; i += 1) {
      const ang = (i / 18) * Math.PI * 2 + (rand() - 0.5) * 0.24;
      const dist = 0.6 + rand() * 6.5;
      const pos = this.placeAtAngle(ang, dist);
      const rad = 0.55 + rand() * 0.85;

      const floe = new THREE.Mesh(
        new THREE.CylinderGeometry(rad, rad * 1.12, 0.16, 6),
        floeMat
      );
      floe.scale.set(1, 1, 0.72 + rand() * 0.45);
      floe.rotation.y = rand() * Math.PI * 2;
      floe.position.set(pos.x, 0.03, pos.z);
      floe.receiveShadow = true;
      this.root.add(floe);

      this.bobbingProps.push({
        obj: floe,
        wx: pos.x,
        wz: pos.z,
        baseY: 0.03,
        phase: rand() * Math.PI * 2,
        rollScale: 0.85
      });
    }

    // Light atmospheric snow / ice-mist particles
    const snowCount = 260;
    const positions = new Float32Array(snowCount * 3);
    const span = this.getSafeRadius() * 2.4;
    for (let i = 0; i < snowCount; i += 1) {
      positions[i * 3] = (rand() - 0.5) * span;
      positions[i * 3 + 1] = rand() * 14;
      positions[i * 3 + 2] = (rand() - 0.5) * span;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const snowMat = new THREE.PointsMaterial({
      color: 0xeef8ff,
      size: 0.16,
      transparent: true,
      opacity: 0.65,
      depthWrite: false
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.root.add(this.snowPoints);

    // Shimmering polar aurora ribbon on the far northern horizon
    const auroraRadius = Math.max(54, this.getSafeRadius() + 26);
    const auroraGeo = new THREE.CylinderGeometry(
      auroraRadius,
      auroraRadius,
      15,
      48,
      1,
      true,
      Math.PI * 0.65,
      Math.PI * 0.7
    );
    this.auroraMat = new THREE.ShaderMaterial({
      vertexShader: AURORA_VERT,
      fragmentShader: AURORA_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } }
    });
    const aurora = new THREE.Mesh(auroraGeo, this.auroraMat);
    aurora.position.y = 14;
    this.root.add(aurora);
  }

  // -------------------------------------------------------------------------
  // 2. CARIBBEAN ATOLL: Sand islands, turquoise shoals, curved 3D palms, pier
  // -------------------------------------------------------------------------
  private buildCaribbeanDecor(): void {
    const rand = seededRand(7712);

    const shoalMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      roughness: 0.6,
      transparent: true,
      opacity: 0.36
    });
    const sandMat = new THREE.MeshStandardMaterial({
      color: 0xf1dfb2,
      roughness: 0.9,
      flatShading: true
    });
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x8a7e6e,
      roughness: 0.92,
      flatShading: true
    });
    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x7c5738,
      roughness: 0.9
    });
    const frondMat = new THREE.MeshStandardMaterial({
      color: 0x2f8545,
      roughness: 0.75,
      side: THREE.DoubleSide
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x8b6240,
      roughness: 0.88
    });

    const islandSpecs = [
      { angle: -2.35, dist: 3.6, rad: 3.1, hasPier: true },
      { angle: -1.15, dist: 5.4, rad: 2.6, hasPier: false },
      { angle: -0.32, dist: 4.1, rad: 2.8, hasPier: false },
      { angle: 2.35, dist: 5.0, rad: 2.3, hasPier: false },
      { angle: 0.58, dist: 6.2, rad: 2.4, hasPier: false }
    ];

    for (const spec of islandSpecs) {
      const pos = this.placeAtAngle(spec.angle, spec.dist);
      const isl = new THREE.Group();
      isl.position.set(pos.x, 0, pos.z);

      // Turquoise shallow lagoon ring
      const shoal = new THREE.Mesh(
        new THREE.CylinderGeometry(spec.rad * 1.42, spec.rad * 1.65, 0.08, 18),
        shoalMat
      );
      shoal.position.y = -0.04;
      isl.add(shoal);

      // Bright sand bank
      const beach = new THREE.Mesh(
        new THREE.CylinderGeometry(spec.rad * 0.88, spec.rad * 1.15, 0.36, 12),
        sandMat
      );
      beach.position.y = 0.08;
      beach.scale.set(1.05, 1, 0.84);
      beach.rotation.y = rand() * Math.PI;
      beach.receiveShadow = true;
      isl.add(beach);

      // Soft grassy/rocky center mound
      const mound = new THREE.Mesh(
        new THREE.DodecahedronGeometry(spec.rad * 0.48, 1),
        rockMat
      );
      mound.scale.set(1.2, 0.55, 0.95);
      mound.position.set(0.15, 0.34, -0.1);
      mound.castShadow = true;
      mound.receiveShadow = true;
      isl.add(mound);

      // 3-4 curved 3D palm trees with fronds
      const palmCount = 3 + Math.floor(rand() * 2);
      for (let p = 0; p < palmCount; p += 1) {
        const pAng = (p / palmCount) * Math.PI * 2 + rand() * 0.7;
        const pDist = spec.rad * (0.28 + rand() * 0.34);
        const palm = this.createPalmTree(trunkMat, frondMat, 1.35 + rand() * 0.75, rand);
        palm.position.set(Math.cos(pAng) * pDist, 0.24, Math.sin(pAng) * pDist);
        palm.rotation.y = rand() * Math.PI * 2;
        isl.add(palm);
      }

      // Optional rustic wooden jetty jutting into the lagoon
      if (spec.hasPier) {
        const pier = new THREE.Group();
        const dirToCenter = Math.atan2(-pos.z, -pos.x);
        pier.rotation.y = -dirToCenter + Math.PI * 0.5;
        const deck = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 1.85), woodMat);
        deck.position.set(0, 0.22, spec.rad * 0.92);
        deck.castShadow = true;
        pier.add(deck);

        for (let z = 0; z < 4; z += 1) {
          for (const sx of [-0.19, 0.19]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.5, 6), woodMat);
            post.position.set(sx, 0.05, spec.rad * 0.55 + z * 0.46);
            pier.add(post);
          }
        }
        isl.add(pier);
      }

      this.root.add(isl);
    }

    // Floating maritime buoys
    this.addNavBuoys(6, 0xeab308, 0x14b8a6, rand);
  }

  private createPalmTree(
    trunkMat: THREE.Material,
    frondMat: THREE.Material,
    height: number,
    rand: () => number
  ): THREE.Group {
    const group = new THREE.Group();
    const segs = 5;
    const segH = height / segs;
    let curX = 0;
    let curY = 0;
    const lean = 0.22 + rand() * 0.2;

    for (let i = 0; i < segs; i += 1) {
      const rBot = 0.095 - i * 0.011;
      const rTop = 0.084 - i * 0.011;
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, segH * 1.08, 6), trunkMat);
      const tilt = (i + 0.5) * lean * 0.28;
      seg.position.set(curX + Math.sin(tilt) * segH * 0.5, curY + segH * 0.5, 0);
      seg.rotation.z = -tilt;
      seg.castShadow = true;
      group.add(seg);
      curX += Math.sin(tilt) * segH;
      curY += Math.cos(tilt) * segH * 0.96;
    }

    const crown = new THREE.Group();
    crown.position.set(curX, curY, 0);
    const frondCount = 7;
    for (let f = 0; f < frondCount; f += 1) {
      const fAng = (f / frondCount) * Math.PI * 2 + rand() * 0.25;
      const frondPivot = new THREE.Group();
      frondPivot.rotation.y = fAng;

      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.18, 1.05, 4), frondMat);
      blade.scale.set(1.0, 1.0, 0.22);
      blade.rotation.z = -1.18 - rand() * 0.25;
      blade.position.set(0.45, -0.04, 0);
      blade.castShadow = true;
      frondPivot.add(blade);
      crown.add(frondPivot);
    }

    group.add(crown);
    this.palms.push({ crown, phase: rand() * Math.PI * 2 });
    return group;
  }

  // -------------------------------------------------------------------------
  // 3. CLASSIC OCEAN: Rocky islets, 3D lighthouse with rotating beam, gulls, buoys
  // -------------------------------------------------------------------------
  private buildOceanDecor(): void {
    const rand = seededRand(1337);

    const rockDarkMat = new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      roughness: 0.9,
      flatShading: true
    });
    const rockLightMat = new THREE.MeshStandardMaterial({
      color: 0x6b7280,
      roughness: 0.85,
      flatShading: true
    });
    const pineMat = new THREE.MeshStandardMaterial({
      color: 0x26533a,
      roughness: 0.85,
      flatShading: true
    });

    // Lighthouse outer island (back-left horizon for great silhouette)
    const lhPos = this.placeAtAngle(-2.22, 3.8);
    const lhIsland = new THREE.Group();
    lhIsland.position.set(lhPos.x, 0, lhPos.z);

    const lhRock = new THREE.Mesh(new THREE.DodecahedronGeometry(2.3, 1), rockDarkMat);
    lhRock.scale.set(1.3, 0.45, 1.15);
    lhRock.position.y = 0.22;
    lhRock.castShadow = true;
    lhRock.receiveShadow = true;
    lhIsland.add(lhRock);

    const lhSubRock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4, 0), rockLightMat);
    lhSubRock.scale.set(1.1, 0.52, 0.9);
    lhSubRock.position.set(1.4, 0.18, 0.8);
    lhIsland.add(lhSubRock);

    // Detailed striped 3D lighthouse tower
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.55 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.5 });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.4,
      metalness: 0.7
    });

    const tower = new THREE.Group();
    tower.position.set(-0.2, 0.65, -0.1);
    const bandHeights = [0.65, 0.6, 0.55, 0.5];
    let ty = 0;
    for (let b = 0; b < bandHeights.length; b += 1) {
      const bh = bandHeights[b]!;
      const rBot = 0.42 - b * 0.055;
      const rTop = 0.42 - (b + 1) * 0.055;
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(rTop, rBot, bh, 12),
        b % 2 === 0 ? whiteMat : redMat
      );
      seg.position.y = ty + bh * 0.5;
      seg.castShadow = true;
      tower.add(seg);
      ty += bh;
    }

    // Gallery deck & lantern room
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.1, 12), darkMetalMat);
    gallery.position.y = ty + 0.05;
    tower.add(gallery);

    const lantern = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.19, 0.34, 10),
      new THREE.MeshBasicMaterial({ color: 0xfff3c4 })
    );
    lantern.position.y = ty + 0.25;
    tower.add(lantern);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.32, 10), redMat);
    roof.position.y = ty + 0.56;
    tower.add(roof);

    // Rotating volumetric light beam cone
    const beamPivot = new THREE.Group();
    beamPivot.position.y = ty + 0.26;
    const beamGeo = new THREE.ConeGeometry(1.5, 11.5, 16, 1, true);
    beamGeo.translate(0, -5.75, 0);
    beamGeo.rotateX(Math.PI * 0.5);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xfff4c2,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    const beamA = new THREE.Mesh(beamGeo, beamMat);
    const beamB = new THREE.Mesh(beamGeo, beamMat);
    beamB.rotation.y = Math.PI;
    beamPivot.add(beamA, beamB);
    tower.add(beamPivot);
    this.lighthouseBeamPivot = beamPivot;

    lhIsland.add(tower);
    this.root.add(lhIsland);

    // 4 additional craggy outer rock islets with windswept pines
    const rockAngles = [-0.95, -0.25, 0.55, 2.55];
    for (const ang of rockAngles) {
      const pos = this.placeAtAngle(ang, 3.5 + rand() * 5.5);
      const grp = new THREE.Group();
      grp.position.set(pos.x, 0, pos.z);
      const r = 1.5 + rand() * 1.4;

      const main = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), rockDarkMat);
      main.scale.set(1.25, 0.42 + rand() * 0.28, 0.95);
      main.position.y = 0.15;
      main.castShadow = true;
      main.receiveShadow = true;
      grp.add(main);

      const peak = new THREE.Mesh(new THREE.ConeGeometry(r * 0.55, r * 0.95, 6), rockLightMat);
      peak.position.set(0.2, r * 0.48, -0.15);
      peak.castShadow = true;
      grp.add(peak);

      // Small coastal pines
      for (let t = 0; t < 3; t += 1) {
        const tree = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.85, 6), pineMat);
        tree.position.set((rand() - 0.5) * r, 0.65, (rand() - 0.5) * r * 0.8);
        tree.castShadow = true;
        grp.add(tree);
      }
      this.root.add(grp);
    }

    // Circling seagull silhouettes
    const gullMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, side: THREE.DoubleSide });
    const wingGeo = new THREE.PlaneGeometry(0.32, 0.1);
    for (let g = 0; g < 6; g += 1) {
      const gull = new THREE.Group();
      const leftWing = new THREE.Mesh(wingGeo, gullMat);
      leftWing.position.x = -0.15;
      leftWing.rotation.x = Math.PI * 0.5;
      const rightWing = new THREE.Mesh(wingGeo, gullMat);
      rightWing.position.x = 0.15;
      rightWing.rotation.x = Math.PI * 0.5;
      gull.add(leftWing, rightWing);
      this.root.add(gull);

      const center = g < 3 ? lhPos : { x: 0, z: -this.boardHeight * 0.5 - 4 };
      this.gulls.push({
        group: gull,
        leftWing,
        rightWing,
        centerX: center.x,
        centerZ: center.z,
        radius: 3.4 + rand() * 3.8,
        height: 4.2 + rand() * 2.4,
        speed: 0.35 + rand() * 0.25,
        phase: rand() * Math.PI * 2
      });
    }

    // Distant navigation buoys
    this.addNavBuoys(5, 0xdc2626, 0x16a34a, rand);
  }

  // -------------------------------------------------------------------------
  // 4. SUNSET FLEET: Volcanic basalt stacks, glowing low sun, warm clouds, distant ships
  // -------------------------------------------------------------------------
  private buildSunsetDecor(): void {
    const rand = seededRand(9021);

    const basaltMat = new THREE.MeshStandardMaterial({
      color: 0x2b242c,
      roughness: 0.88,
      metalness: 0.12,
      flatShading: true
    });
    const basaltRimMat = new THREE.MeshStandardMaterial({
      color: 0x4a3538,
      roughness: 0.82,
      flatShading: true
    });

    // Dramatic jagged volcanic basalt sea stacks around perimeter
    const stackAngles = [-2.5, -1.75, -0.82, -0.18, 0.55, 2.35];
    for (const ang of stackAngles) {
      const pos = this.placeAtAngle(ang, 3.2 + rand() * 6.5);
      const grp = new THREE.Group();
      grp.position.set(pos.x, 0, pos.z);
      const scale = 1.2 + rand() * 1.4;

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(scale * 0.72, scale * 1.32, scale * 1.15, 6),
        basaltMat
      );
      base.position.y = scale * 0.42;
      base.castShadow = true;
      base.receiveShadow = true;
      grp.add(base);

      // Basalt spire pillars
      for (let p = 0; p < 3; p += 1) {
        const h = scale * (1.2 + rand() * 1.35);
        const pillar = new THREE.Mesh(
          new THREE.CylinderGeometry(scale * 0.14, scale * 0.34, h, 5),
          p === 0 ? basaltRimMat : basaltMat
        );
        pillar.position.set(
          (rand() - 0.5) * scale * 0.9,
          h * 0.48,
          (rand() - 0.5) * scale * 0.9
        );
        pillar.rotation.z = (rand() - 0.5) * 0.18;
        pillar.castShadow = true;
        grp.add(pillar);
      }
      this.root.add(grp);
    }

    // Glowing low-hanging evening sun & soft atmospheric halo on the horizon
    const horizonDist = Math.max(46, this.getSafeRadius() + 22);
    const sunGroup = new THREE.Group();
    sunGroup.position.set(-horizonDist * 0.62, 7.5, -horizonDist * 0.78);
    const sunDisc = new THREE.Mesh(
      new THREE.CircleGeometry(4.6, 32),
      new THREE.MeshBasicMaterial({ color: 0xffd27d, fog: false })
    );
    sunDisc.lookAt(0, 2, 0);
    sunGroup.add(sunDisc);

    const sunHalo = new THREE.Mesh(
      new THREE.CircleGeometry(9.2, 32),
      new THREE.MeshBasicMaterial({
        color: 0xff8c3a,
        transparent: true,
        opacity: 0.28,
        fog: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    sunHalo.lookAt(0, 2, 0);
    sunHalo.position.z = -0.2;
    sunGroup.add(sunHalo);
    this.root.add(sunGroup);

    // Warm layered dusk cloud ribbons
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xe68a5c,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    for (let c = 0; c < 7; c += 1) {
      const cloud = new THREE.Mesh(new THREE.PlaneGeometry(14 + rand() * 12, 1.8 + rand() * 1.4), cloudMat);
      const ang = -2.6 + (c / 6) * 2.2;
      const cloudRadius = Math.max(44, this.getSafeRadius() + 20);
      cloud.position.set(Math.cos(ang) * cloudRadius, 9 + rand() * 7, Math.sin(ang) * cloudRadius);
      cloud.lookAt(0, 6, 0);
      this.root.add(cloud);
    }

    // Distant patrolling warship silhouettes on the horizon
    const silMat = new THREE.MeshBasicMaterial({ color: 0x161322 });
    const shipAngles = [-2.15, -1.35, -0.52];
    for (const ang of shipAngles) {
      const ship = new THREE.Group();
      const dist = this.getSafeRadius() + 14 + rand() * 5;
      ship.position.set(Math.cos(ang) * dist, 0.15, Math.sin(ang) * dist);
      ship.rotation.y = ang + Math.PI * 0.5;

      const hull = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.35, 0.52), silMat);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.68, 0.42), silMat);
      bridge.position.set(-0.2, 0.45, 0);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 1.0, 5), silMat);
      mast.position.set(0.15, 0.9, 0);
      ship.add(hull, bridge, mast);
      this.root.add(ship);
    }
  }

  private addNavBuoys(count: number, colorA: number, colorB: number, rand: () => number): void {
    const matA = new THREE.MeshStandardMaterial({ color: colorA, roughness: 0.45, metalness: 0.3 });
    const matB = new THREE.MeshStandardMaterial({ color: colorB, roughness: 0.45, metalness: 0.3 });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4 });

    for (let i = 0; i < count; i += 1) {
      const ang = (i / count) * Math.PI * 2 + 0.35;
      const pos = this.placeAtAngle(ang, 1.5 + rand() * 3.8);
      const buoy = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.22, 0.28, 8),
        i % 2 === 0 ? matA : matB
      );
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.45, 6), i % 2 === 0 ? matA : matB);
      mast.position.y = 0.34;
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), lampMat);
      lamp.position.y = 0.58;
      buoy.add(body, mast, lamp);
      buoy.position.set(pos.x, 0.06, pos.z);
      this.root.add(buoy);

      this.bobbingProps.push({
        obj: buoy,
        wx: pos.x,
        wz: pos.z,
        baseY: 0.06,
        phase: rand() * Math.PI * 2,
        rollScale: 1.4
      });
    }
  }

  public update(timeSec: number, dtSec: number): void {
    // Bob drifting ice floes & navigation buoys on the waves
    for (let i = 0; i < this.bobbingProps.length; i += 1) {
      const p = this.bobbingProps[i]!;
      const wave = sampleWaveHeight(p.wx, p.wz, timeSec);
      p.obj.position.y = p.baseY + wave.y;
      p.obj.rotation.x = wave.slopeZ * p.rollScale;
      p.obj.rotation.z = -wave.slopeX * p.rollScale;
    }

    // Rotate lighthouse beam
    if (this.lighthouseBeamPivot) {
      this.lighthouseBeamPivot.rotation.y = timeSec * 0.72;
    }

    // Animate circling seagulls
    for (let i = 0; i < this.gulls.length; i += 1) {
      const g = this.gulls[i]!;
      const ang = timeSec * g.speed + g.phase;
      const nx = g.centerX + Math.cos(ang) * g.radius;
      const nz = g.centerZ + Math.sin(ang) * g.radius;
      g.group.position.set(nx, g.height + Math.sin(timeSec * 1.4 + g.phase) * 0.35, nz);
      g.group.rotation.y = -ang;
      const flap = Math.sin(timeSec * 6.5 + g.phase * 3) * 0.36;
      g.leftWing.rotation.z = flap;
      g.rightWing.rotation.z = -flap;
    }

    // Gentle Caribbean palm frond sway
    for (let i = 0; i < this.palms.length; i += 1) {
      const p = this.palms[i]!;
      p.crown.rotation.z = Math.sin(timeSec * 1.35 + p.phase) * 0.07;
      p.crown.rotation.x = Math.cos(timeSec * 1.05 + p.phase) * 0.05;
    }

    // Arctic snowfall drift
    if (this.snowPoints) {
      const attr = this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] = arr[i]! + Math.sin(timeSec * 0.6 + i) * dtSec * 0.35;
        arr[i + 1] = arr[i + 1]! - dtSec * 1.35;
        if (arr[i + 1]! < 0) {
          arr[i + 1] = 14;
        }
      }
      attr.needsUpdate = true;
    }

    // Arctic aurora shimmer
    if (this.auroraMat) {
      this.auroraMat.uniforms.uTime!.value = timeSec;
    }
  }

  public dispose(): void {
    disposeGroup(this.root);
    this.bobbingProps = [];
    this.gulls = [];
    this.palms = [];
    this.lighthouseBeamPivot = null;
    this.snowPoints = null;
    this.auroraMat = null;
  }
}
