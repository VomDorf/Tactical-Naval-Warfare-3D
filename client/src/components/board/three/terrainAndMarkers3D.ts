import * as THREE from 'three';
import {
  coordKey,
  formatCoord,
  type Coord,
  type DecoyBuoyDto,
  type DeploymentZoneDto,
  type IntelZoneDto,
  type MapPingDto,
  type MapPingKind,
  type PlacedShipDto,
  type RevealedCellDto,
  type SeaMineDto,
  type StormState,
  type SunkShipDto,
  type SupplyCrateDto
} from '@schiffe/shared';
import type { ArenaTheme } from '../../../themes/arenaThemes.js';
import {
  DEFAULT_VISUAL_EFFECTS,
  type VisualEffectSettings
} from '../../../themes/visualEffects.js';
import type { GhostCellOverlay, GhostTone } from '../boardRenderer.js';
import { sampleWaveHeight } from './waterShader3D.js';

const GHOST_COLORS: Record<GhostTone, number> = {
  valid: 0x22c55e,
  invalid: 0xef4444,
  sonar: 0x38bdf8,
  ability: 0xc084fc,
  repair: 0x34d399
};

const PING_COLORS: Record<MapPingKind, number> = {
  attack: 0xef4444,
  defend: 0x38bdf8,
  danger: 0xf59e0b,
  intel: 0xc084fc,
  assist: 0x22c55e
};

function cellHash(x: number, y: number, salt = 1): number {
  let n =
    Math.imul(x + 17, 374761393) +
    Math.imul(y + 31, 668265263) +
    Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function gridToWorld(
  coord: Coord,
  boardWidth: number,
  boardHeight: number
): { x: number; z: number } {
  return {
    x: coord.x + 0.5 - boardWidth * 0.5,
    z: coord.y + 0.5 - boardHeight * 0.5
  };
}

function createBadgeSprite(text: string, bgHex: string, borderHex: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 72;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(6, 6, 148, 60, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 80, 38);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.1, 0.5, 1);
  sprite.renderOrder = 25;
  return sprite;
}

function disposeGroupChildren(group: THREE.Group): void {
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
          const maybeMap = (mat as THREE.MeshStandardMaterial).map;
          if (maybeMap) maybeMap.dispose();
          mat.dispose();
        }
      }
      const sprite = obj as THREE.Sprite;
      if (sprite.isSprite) {
        sprite.material.map?.dispose();
        sprite.material.dispose();
      }
    });
  }
}

interface FloatingItem {
  obj: THREE.Object3D;
  wx: number;
  wz: number;
  baseY: number;
  phase: number;
  blinkMesh?: THREE.Mesh;
}

interface HitMarkerAnim {
  style: VisualEffectSettings['hitStyle'];
  flameA?: THREE.Mesh;
  flameB?: THREE.Mesh;
  pinHead?: THREE.Mesh;
  halo?: THREE.Mesh;
  emberCore?: THREE.Mesh;
  smokePuffs?: THREE.Mesh[];
  sparks?: THREE.Mesh[];
  phase: number;
}

interface RepairedMarkerAnim {
  group: THREE.Group;
  outerRing: THREE.Mesh;
  innerReticle: THREE.Group;
  phase: number;
}

export class TerrainAndMarkers3D {
  public readonly root = new THREE.Group();

  private readonly islandsGroup = new THREE.Group();
  private readonly stormGroup = new THREE.Group();
  private readonly deploymentZoneGroup = new THREE.Group();
  private readonly cratesGroup = new THREE.Group();
  private readonly minesDecoysGroup = new THREE.Group();
  private readonly markersGroup = new THREE.Group();
  private readonly ghostGroup = new THREE.Group();
  private readonly intelGroup = new THREE.Group();
  private readonly pingsGroup = new THREE.Group();
  private readonly hoverReticle = new THREE.Group();
  private readonly hoverRowStrip: THREE.Mesh;
  private readonly hoverColStrip: THREE.Mesh;

  private readonly boardWidth: number;
  private readonly boardHeight: number;

  private lastIslandsHash = '';
  private lastStormHash = '';
  private lastDeploymentZoneHash = '';
  private lastCratesHash = '';
  private lastMinesDecoysHash = '';
  private lastMarkersHash = '';
  private lastGhostHash = '';
  private lastIntelHash = '';
  private lastPingsHash = '';

  private floatingItems: FloatingItem[] = [];
  private hitAnims: HitMarkerAnim[] = [];
  private repairAnims: RepairedMarkerAnim[] = [];
  private stormRainPoints: THREE.Points | null = null;
  private stormWallMaterials: THREE.MeshStandardMaterial[] = [];
  private stormWarningMaterial: THREE.MeshBasicMaterial | null = null;
  private nextLightningAt = 2.5;
  private lightningIntensity = 0;

  // Shared reusable geometries/materials for markers & reticle
  private readonly pinStemGeo = new THREE.CylinderGeometry(0.025, 0.032, 0.42, 8);
  private readonly pinHeadGeo = new THREE.OctahedronGeometry(0.115, 1);
  private readonly haloRingGeo = new THREE.RingGeometry(0.22, 0.32, 24);
  private readonly flameGeo = new THREE.ConeGeometry(0.14, 0.34, 7);
  private readonly emberBaseGeo = new THREE.CylinderGeometry(0.2, 0.28, 0.08, 12);
  private readonly missBuoyBaseGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.1, 14);
  private readonly missBuoyCapGeo = new THREE.SphereGeometry(0.11, 12, 10);
  private readonly missRingGeo = new THREE.RingGeometry(0.22, 0.29, 20);
  private readonly cleanOuterRingGeo = new THREE.RingGeometry(0.26, 0.37, 28);
  private readonly cleanInnerDiscGeo = new THREE.CircleGeometry(0.16, 20);
  private readonly missRippleInnerGeo = new THREE.RingGeometry(0.11, 0.16, 20);
  private readonly missCrossBarGeo = new THREE.BoxGeometry(0.56, 0.025, 0.085);
  private readonly missFoamPlaneGeo = new THREE.PlaneGeometry(0.68, 0.68);
  private readonly smokePuffGeo = new THREE.SphereGeometry(0.11, 8, 6);
  private readonly sparkGeo = new THREE.OctahedronGeometry(0.032, 0);
  private readonly ghostTileGeo = new THREE.PlaneGeometry(0.92, 0.92);

  private readonly sharedGeos = new Set<THREE.BufferGeometry>();
  private readonly sharedMats = new Set<THREE.Material>();
  private readonly foamTexture: THREE.CanvasTexture;

  private readonly cleanRingMat = new THREE.MeshBasicMaterial({
    color: 0xd9383a,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  private readonly cleanEmberMat = new THREE.MeshStandardMaterial({
    color: 0x451214,
    emissive: 0xd97706,
    emissiveIntensity: 0.9,
    roughness: 0.65,
    metalness: 0.2
  });
  private readonly smokeDarkMat = new THREE.MeshBasicMaterial({
    color: 0x1e242c,
    transparent: true,
    opacity: 0.48,
    depthWrite: false
  });
  private readonly sparkMat = new THREE.MeshBasicMaterial({
    color: 0xfde047,
    transparent: true,
    opacity: 0.95
  });
  private readonly missCrossMat = new THREE.MeshBasicMaterial({
    color: 0xcbd5e1,
    transparent: true,
    opacity: 0.78
  });
  private readonly missFoamMat: THREE.MeshBasicMaterial;

  private readonly hitRedMat = new THREE.MeshStandardMaterial({
    color: 0xff2e2e,
    emissive: 0xdc2626,
    emissiveIntensity: 1.5,
    roughness: 0.25,
    metalness: 0.3
  });
  private readonly hitFlameMat = new THREE.MeshBasicMaterial({
    color: 0xff8c1a,
    transparent: true,
    opacity: 0.92
  });
  private readonly hitCoreFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0.95
  });
  private readonly hitEmberMat = new THREE.MeshStandardMaterial({
    color: 0x2b120e,
    emissive: 0xea580c,
    emissiveIntensity: 1.35,
    roughness: 0.85,
    metalness: 0.1
  });
  private readonly hitHaloMat = new THREE.MeshBasicMaterial({
    color: 0xff3b30,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  private readonly missSilverMat = new THREE.MeshStandardMaterial({
    color: 0xe2ecf7,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.18,
    roughness: 0.22,
    metalness: 0.78
  });
  private readonly missCollarMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.35,
    metalness: 0.85
  });
  private readonly missRingMat = new THREE.MeshBasicMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  constructor(boardWidth: number, boardHeight: number) {
    this.boardWidth = boardWidth;
    this.boardHeight = boardHeight;

    this.haloRingGeo.rotateX(-Math.PI / 2);
    this.missRingGeo.rotateX(-Math.PI / 2);
    this.cleanOuterRingGeo.rotateX(-Math.PI / 2);
    this.cleanInnerDiscGeo.rotateX(-Math.PI / 2);
    this.missRippleInnerGeo.rotateX(-Math.PI / 2);
    this.missFoamPlaneGeo.rotateX(-Math.PI / 2);
    this.ghostTileGeo.rotateX(-Math.PI / 2);

    // Procedural soft seafoam radial texture for the 'foam' miss marker style
    const foamCanvas = document.createElement('canvas');
    foamCanvas.width = 128;
    foamCanvas.height = 128;
    const fCtx = foamCanvas.getContext('2d')!;
    const grad = fCtx.createRadialGradient(64, 64, 8, 64, 64, 60);
    grad.addColorStop(0, 'rgba(241, 248, 255, 0.68)');
    grad.addColorStop(0.45, 'rgba(219, 234, 254, 0.42)');
    grad.addColorStop(0.78, 'rgba(186, 230, 253, 0.16)');
    grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
    fCtx.fillStyle = grad;
    fCtx.fillRect(0, 0, 128, 128);
    // Add a few delicate foam bubbles
    fCtx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    for (let i = 0; i < 14; i += 1) {
      const ang = (i / 14) * Math.PI * 2;
      const rad = 14 + (i % 4) * 9;
      fCtx.beginPath();
      fCtx.arc(64 + Math.cos(ang) * rad, 64 + Math.sin(ang) * rad, 2.2 + (i % 3), 0, Math.PI * 2);
      fCtx.fill();
    }
    this.foamTexture = new THREE.CanvasTexture(foamCanvas);
    this.foamTexture.colorSpace = THREE.SRGBColorSpace;
    this.missFoamMat = new THREE.MeshBasicMaterial({
      map: this.foamTexture,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    for (const g of [
      this.pinStemGeo,
      this.pinHeadGeo,
      this.haloRingGeo,
      this.flameGeo,
      this.emberBaseGeo,
      this.missBuoyBaseGeo,
      this.missBuoyCapGeo,
      this.missRingGeo,
      this.cleanOuterRingGeo,
      this.cleanInnerDiscGeo,
      this.missRippleInnerGeo,
      this.missCrossBarGeo,
      this.missFoamPlaneGeo,
      this.smokePuffGeo,
      this.sparkGeo,
      this.ghostTileGeo
    ]) {
      this.sharedGeos.add(g);
    }
    for (const m of [
      this.hitRedMat,
      this.hitFlameMat,
      this.hitCoreFlameMat,
      this.hitEmberMat,
      this.hitHaloMat,
      this.missSilverMat,
      this.missCollarMat,
      this.missRingMat,
      this.cleanRingMat,
      this.cleanEmberMat,
      this.smokeDarkMat,
      this.sparkMat,
      this.missCrossMat,
      this.missFoamMat
    ]) {
      this.sharedMats.add(m);
    }

    // Tactical row & column hover highlight strips across the water surface
    const stripMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const rowGeo = new THREE.PlaneGeometry(boardWidth, 0.96);
    rowGeo.rotateX(-Math.PI / 2);
    this.hoverRowStrip = new THREE.Mesh(rowGeo, stripMat);
    this.hoverRowStrip.position.y = 0.095;
    this.hoverRowStrip.visible = false;
    this.hoverRowStrip.renderOrder = 4;

    const colGeo = new THREE.PlaneGeometry(0.96, boardHeight);
    colGeo.rotateX(-Math.PI / 2);
    this.hoverColStrip = new THREE.Mesh(colGeo, stripMat);
    this.hoverColStrip.position.y = 0.095;
    this.hoverColStrip.visible = false;
    this.hoverColStrip.renderOrder = 4;

    this.root.add(
      this.islandsGroup,
      this.stormGroup,
      this.deploymentZoneGroup,
      this.cratesGroup,
      this.minesDecoysGroup,
      this.markersGroup,
      this.ghostGroup,
      this.intelGroup,
      this.pingsGroup,
      this.hoverRowStrip,
      this.hoverColStrip,
      this.hoverReticle
    );

    this.buildHoverReticle();
  }

  private buildHoverReticle(): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf5c45e,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    // Outer tactical ring
    const ringGeo = new THREE.RingGeometry(0.36, 0.44, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, mat);
    this.hoverReticle.add(ring);

    // 4 corner ticks
    const tickGeo = new THREE.BoxGeometry(0.16, 0.02, 0.045);
    const offsets: Array<[number, number, number]> = [
      [0.44, 0, 0],
      [-0.44, 0, 0],
      [0, 0.44, Math.PI / 2],
      [0, -0.44, Math.PI / 2]
    ];
    for (const [ox, oz, rot] of offsets) {
      const tick = new THREE.Mesh(tickGeo, mat);
      tick.position.set(ox, 0.01, oz);
      tick.rotation.y = rot;
      this.hoverReticle.add(tick);
    }

    this.hoverReticle.position.y = 0.12;
    this.hoverReticle.visible = false;
  }

  public syncIslands(islands: ReadonlyArray<Coord>, theme: ArenaTheme): void {
    const hash = `${theme.id}|${islands.map((c) => `${c.x},${c.y}`).join(';')}`;
    if (hash === this.lastIslandsHash) return;
    this.lastIslandsHash = hash;

    disposeGroupChildren(this.islandsGroup);
    if (islands.length === 0) return;

    const beachMat = new THREE.MeshStandardMaterial({
      color: theme.islandBeach,
      roughness: 0.9,
      metalness: 0.05
    });
    const rockMat = new THREE.MeshStandardMaterial({
      color: theme.islandRockBase,
      roughness: theme.islandStyle === 'arctic' ? 0.28 : 0.85,
      metalness: theme.islandStyle === 'arctic' ? 0.15 : 0.08,
      flatShading: true
    });
    const rockTopMat = new THREE.MeshStandardMaterial({
      color: theme.islandRockLight,
      roughness: theme.islandStyle === 'arctic' ? 0.22 : 0.82,
      metalness: 0.08,
      flatShading: true
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: theme.islandFoliageMid,
      roughness: 0.85,
      metalness: 0.02,
      flatShading: true
    });

    for (let i = 0; i < islands.length; i += 1) {
      const c = islands[i]!;
      const { x, z } = gridToWorld(c, this.boardWidth, this.boardHeight);
      const h1 = cellHash(c.x, c.y, 1);
      const h2 = cellHash(c.x, c.y, 2);
      const h3 = cellHash(c.x, c.y, 3);

      const islGroup = new THREE.Group();
      islGroup.position.set(x, 0, z);
      islGroup.rotation.y = h1 * Math.PI * 2;

      if (theme.islandStyle === 'arctic') {
        // Sharp faceted iceberg
        const base = new THREE.Mesh(
          new THREE.CylinderGeometry(0.38, 0.48, 0.22, 6),
          beachMat.clone()
        );
        base.position.y = 0.04;
        base.castShadow = true;
        base.receiveShadow = true;
        islGroup.add(base);

        const spire = new THREE.Mesh(
          new THREE.ConeGeometry(0.3 + h2 * 0.1, 0.58 + h3 * 0.35, 5),
          rockTopMat.clone()
        );
        spire.position.set((h1 - 0.5) * 0.12, 0.38, (h2 - 0.5) * 0.12);
        spire.castShadow = true;
        spire.receiveShadow = true;
        islGroup.add(spire);
      } else {
        // Tiered sandbank / volcanic / temperate island
        const beach = new THREE.Mesh(
          new THREE.CylinderGeometry(0.4, 0.5, 0.14, 7),
          beachMat.clone()
        );
        beach.position.y = 0.02;
        beach.castShadow = true;
        beach.receiveShadow = true;
        islGroup.add(beach);

        const rock = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.28 + h2 * 0.08, 0),
          rockMat.clone()
        );
        rock.scale.set(1.15, 0.72 + h3 * 0.45, 0.95);
        rock.position.set((h1 - 0.5) * 0.14, 0.18, (h2 - 0.5) * 0.14);
        rock.castShadow = true;
        rock.receiveShadow = true;
        islGroup.add(rock);

        if (theme.islandStyle !== 'volcanic') {
          const foliageCount = theme.islandStyle === 'tropical' ? 3 : 2;
          for (let f = 0; f < foliageCount; f += 1) {
            const fh = cellHash(c.x, c.y, 10 + f);
            const tree = new THREE.Mesh(
              new THREE.ConeGeometry(0.11 + fh * 0.05, 0.26 + fh * 0.12, 6),
              foliageMat.clone()
            );
            const ang = (f / foliageCount) * Math.PI * 2 + h1 * 2;
            tree.position.set(Math.cos(ang) * 0.16, 0.28 + fh * 0.06, Math.sin(ang) * 0.16);
            tree.castShadow = true;
            islGroup.add(tree);
          }
        }
      }

      this.islandsGroup.add(islGroup);
    }

    beachMat.dispose();
    rockMat.dispose();
    rockTopMat.dispose();
    foliageMat.dispose();
  }

  public syncStorm(storm: StormState | undefined): void {
    const nb = storm?.nextBounds;
    const hash = storm
      ? `${storm.minX},${storm.minY},${storm.maxX},${storm.maxY},${storm.shrinkCount},${storm.nextShrinkInRounds},${nb ? `${nb.minX},${nb.minY},${nb.maxX},${nb.maxY}` : ''}`
      : 'none';
    if (hash === this.lastStormHash) return;
    this.lastStormHash = hash;

    disposeGroupChildren(this.stormGroup);
    this.stormRainPoints = null;
    this.stormWallMaterials = [];
    this.stormWarningMaterial = null;

    if (!storm) return;

    const safeMinX = storm.minX - this.boardWidth * 0.5;
    const safeMaxX = storm.maxX + 1 - this.boardWidth * 0.5;
    const safeMinZ = storm.minY - this.boardHeight * 0.5;
    const safeMaxZ = storm.maxY + 1 - this.boardHeight * 0.5;

    const safeW = Math.max(0.1, safeMaxX - safeMinX);
    const safeH = Math.max(0.1, safeMaxZ - safeMinZ);
    const safeCx = (safeMinX + safeMaxX) * 0.5;
    const safeCz = (safeMinZ + safeMaxZ) * 0.5;

    // 1-round-ahead pulsing warning highlight for cells that will be swallowed next shrink
    if (storm.nextShrinkInRounds === 1 && nb) {
      const warnCells: Coord[] = [];
      for (let y = storm.minY; y <= storm.maxY; y += 1) {
        for (let x = storm.minX; x <= storm.maxX; x += 1) {
          const staysSafe = x >= nb.minX && x <= nb.maxX && y >= nb.minY && y <= nb.maxY;
          if (!staysSafe) {
            warnCells.push({ x, y });
          }
        }
      }

      if (warnCells.length > 0) {
        const warnGeo = new THREE.PlaneGeometry(0.92, 0.92);
        warnGeo.rotateX(-Math.PI / 2);
        const warnMat = new THREE.MeshBasicMaterial({
          color: 0xf97316,
          transparent: true,
          opacity: 0.38,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        this.stormWarningMaterial = warnMat;

        const instMesh = new THREE.InstancedMesh(warnGeo, warnMat, warnCells.length);
        instMesh.renderOrder = 6;
        const dummy = new THREE.Object3D();
        for (let i = 0; i < warnCells.length; i += 1) {
          const c = warnCells[i]!;
          const { x, z } = gridToWorld(c, this.boardWidth, this.boardHeight);
          dummy.position.set(x, 0.115, z);
          dummy.updateMatrix();
          instMesh.setMatrixAt(i, dummy.matrix);
        }
        instMesh.instanceMatrix.needsUpdate = true;
        this.stormGroup.add(instMesh);

        // Next safe-zone perimeter preview line (bright warning orange)
        const nMinX = nb.minX - this.boardWidth * 0.5;
        const nMaxX = nb.maxX + 1 - this.boardWidth * 0.5;
        const nMinZ = nb.minY - this.boardHeight * 0.5;
        const nMaxZ = nb.maxY + 1 - this.boardHeight * 0.5;
        const nextBorderPts = [
          new THREE.Vector3(nMinX, 0.16, nMinZ),
          new THREE.Vector3(nMaxX, 0.16, nMinZ),
          new THREE.Vector3(nMaxX, 0.16, nMaxZ),
          new THREE.Vector3(nMinX, 0.16, nMaxZ),
          new THREE.Vector3(nMinX, 0.16, nMinZ)
        ];
        const nextBorderLine = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(nextBorderPts),
          new THREE.LineBasicMaterial({ color: 0xfb923c })
        );
        this.stormGroup.add(nextBorderLine);
      }
    }

    // Only render active storm walls & rain once the storm has shrunk into the arena
    if (storm.shrinkCount <= 0) {
      return;
    }

    // 4 dark semi-transparent 3D thundercloud walls around safe zone perimeter
    const wallHeight = 2.6;
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x1e1330,
      emissive: 0x4c1d95,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.9,
      depthWrite: false
    });
    this.stormWallMaterials.push(wallMat);

    const walls: Array<{ w: number; h: number; x: number; z: number; ry: number }> = [
      { w: safeW, h: wallHeight, x: safeCx, z: safeMinZ, ry: 0 },
      { w: safeW, h: wallHeight, x: safeCx, z: safeMaxZ, ry: 0 },
      { w: safeH, h: wallHeight, x: safeMinX, z: safeCz, ry: Math.PI / 2 },
      { w: safeH, h: wallHeight, x: safeMaxX, z: safeCz, ry: Math.PI / 2 }
    ];

    for (const w of walls) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w.w, w.h), wallMat);
      m.position.set(w.x, wallHeight * 0.48, w.z);
      m.rotation.y = w.ry;
      this.stormGroup.add(m);
    }

    // Glowing danger border line on water
    const borderPts = [
      new THREE.Vector3(safeMinX, 0.14, safeMinZ),
      new THREE.Vector3(safeMaxX, 0.14, safeMinZ),
      new THREE.Vector3(safeMaxX, 0.14, safeMaxZ),
      new THREE.Vector3(safeMinX, 0.14, safeMaxZ),
      new THREE.Vector3(safeMinX, 0.14, safeMinZ)
    ];
    const borderLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(borderPts),
      new THREE.LineBasicMaterial({ color: 0xc084fc })
    );
    this.stormGroup.add(borderLine);

    // Rain particle curtain outside the safe zone (capped at 360 drops for 60 FPS)
    const rainCount = 360;
    const positions = new Float32Array(rainCount * 3);
    const halfW = this.boardWidth * 0.5;
    const halfH = this.boardHeight * 0.5;

    for (let i = 0; i < rainCount; i += 1) {
      let rx = (Math.random() - 0.5) * this.boardWidth;
      let rz = (Math.random() - 0.5) * this.boardHeight;
      // Push inside storm zone if randomly placed in safe zone
      if (rx > safeMinX && rx < safeMaxX && rz > safeMinZ && rz < safeMaxZ) {
        const edge = i % 4;
        if (edge === 0) rx = -halfW + Math.random() * Math.max(0.2, safeMinX + halfW);
        else if (edge === 1) rx = safeMaxX + Math.random() * Math.max(0.2, halfW - safeMaxX);
        else if (edge === 2) rz = -halfH + Math.random() * Math.max(0.2, safeMinZ + halfH);
        else rz = safeMaxZ + Math.random() * Math.max(0.2, halfH - safeMaxZ);
      }
      positions[i * 3] = rx;
      positions[i * 3 + 1] = Math.random() * 3.0;
      positions[i * 3 + 2] = rz;
    }

    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const rainMat = new THREE.PointsMaterial({
      color: 0xc4b5fd,
      size: 0.08,
      transparent: true,
      opacity: 0.65,
      depthWrite: false
    });
    this.stormRainPoints = new THREE.Points(rainGeo, rainMat);
    this.stormGroup.add(this.stormRainPoints);
  }

  public syncDeploymentZone(zone: DeploymentZoneDto | null): void {
    const hash = zone ? `${zone.minX},${zone.minY},${zone.maxX},${zone.maxY}` : 'none';
    if (hash === this.lastDeploymentZoneHash) return;
    this.lastDeploymentZoneHash = hash;

    disposeGroupChildren(this.deploymentZoneGroup);
    if (!zone) return;

    const halfW = this.boardWidth * 0.5;
    const halfH = this.boardHeight * 0.5;
    const minX = zone.minX - halfW;
    const maxX = zone.maxX + 1 - halfW;
    const minZ = zone.minY - halfH;
    const maxZ = zone.maxY + 1 - halfH;
    const w = maxX - minX;
    const h = maxZ - minZ;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;

    // 1. Darken/desaturate everything OUTSIDE the allowed deployment sector (instant readability)
    const outsideMat = new THREE.MeshBasicMaterial({
      color: 0x020617,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const addDarkMask = (mw: number, mh: number, mx: number, mz: number) => {
      if (mw <= 0.01 || mh <= 0.01) return;
      const geo = new THREE.PlaneGeometry(mw, mh);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, outsideMat.clone());
      mesh.position.set(mx, 0.095, mz);
      mesh.renderOrder = 3;
      this.deploymentZoneGroup.add(mesh);
    };
    // North band
    addDarkMask(this.boardWidth, minZ - -halfH, 0, (-halfH + minZ) * 0.5);
    // South band
    addDarkMask(this.boardWidth, halfH - maxZ, 0, (maxZ + halfH) * 0.5);
    // West band (between minZ and maxZ)
    addDarkMask(minX - -halfW, h, (-halfW + minX) * 0.5, cz);
    // East band (between minZ and maxZ)
    addDarkMask(halfW - maxX, h, (maxX + halfW) * 0.5, cz);
    outsideMat.dispose();

    // 2. Crisp bright highlight fill over the player's own deployment sector
    const fillGeo = new THREE.PlaneGeometry(w, h);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const fill = new THREE.Mesh(fillGeo, fillMat);
    fill.position.set(cx, 0.085, cz);
    fill.renderOrder = 4;
    this.deploymentZoneGroup.add(fill);

    // 3. Sharp, high-contrast 3D grid directly over the water inside the deployment sector
    const gridPts: number[] = [];
    const gridY = 0.135;
    for (let gx = zone.minX; gx <= zone.maxX + 1; gx += 1) {
      const wx = gx - halfW;
      gridPts.push(wx, gridY, minZ, wx, gridY, maxZ);
    }
    for (let gy = zone.minY; gy <= zone.maxY + 1; gy += 1) {
      const wz = gy - halfH;
      gridPts.push(minX, gridY, wz, maxX, gridY, wz);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
    const gridLines = new THREE.LineSegments(
      gridGeo,
      new THREE.LineBasicMaterial({
        color: 0xe0f7ff,
        transparent: true,
        opacity: 0.78
      })
    );
    gridLines.renderOrder = 5;
    this.deploymentZoneGroup.add(gridLines);

    // 4. Unmissable glowing 3D perimeter frame rails around the allowed sector
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.45,
      roughness: 0.25,
      metalness: 0.4
    });
    const railThick = 0.1;
    const railH = 0.075;
    const addRail = (rw: number, rd: number, rx: number, rz: number) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(rw, railH, rd), railMat.clone());
      bar.position.set(rx, 0.145, rz);
      this.deploymentZoneGroup.add(bar);
    };
    addRail(w + railThick, railThick, cx, minZ);
    addRail(w + railThick, railThick, cx, maxZ);
    addRail(railThick, h + railThick, minX, cz);
    addRail(railThick, h + railThick, maxX, cz);
    railMat.dispose();

    // 5. Four glowing 3D corner buoys directly on the water surface
    const corners: Array<[number, number]> = [
      [minX, minZ],
      [maxX, minZ],
      [maxX, maxZ],
      [minX, maxZ]
    ];
    for (const [bx, bz] of corners) {
      const buoy = new THREE.Group();
      buoy.position.set(bx, 0.08, bz);

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.2, 0.18, 12),
        new THREE.MeshStandardMaterial({
          color: 0x0f172a,
          roughness: 0.4,
          metalness: 0.7
        })
      );
      base.position.y = 0.06;
      buoy.add(base);

      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.045, 0.26, 8),
        new THREE.MeshStandardMaterial({
          color: 0x94a3b8,
          roughness: 0.3,
          metalness: 0.8
        })
      );
      mast.position.y = 0.24;
      buoy.add(mast);

      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 12, 10),
        new THREE.MeshStandardMaterial({
          color: 0x67e8f9,
          emissive: 0x22d3ee,
          emissiveIntensity: 2.2,
          roughness: 0.15
        })
      );
      beacon.position.y = 0.41;
      buoy.add(beacon);

      this.deploymentZoneGroup.add(buoy);
    }

    // 6. Clear sector coordinate badge
    const sectorLabel = `${formatCoord({ x: zone.minX, y: zone.minY })}–${formatCoord({
      x: zone.maxX,
      y: zone.maxY
    })}`;
    const badge = createBadgeSprite(sectorLabel, 'rgba(8, 47, 73, 0.92)', '#38bdf8');
    badge.scale.set(1.65, 0.62, 1);
    badge.position.set(cx, 0.65, minZ - 0.35);
    this.deploymentZoneGroup.add(badge);
  }

  public syncSupplyCrates(crates: ReadonlyArray<SupplyCrateDto> | undefined): void {
    const active = (crates ?? []).filter((c) => !c.collected);
    const hash = active.map((c) => `${c.id}:${c.coord.x},${c.coord.y}`).join('|');
    if (hash === this.lastCratesHash) return;
    this.lastCratesHash = hash;

    disposeGroupChildren(this.cratesGroup);
    this.rebuildFloatingList();

    for (const crate of active) {
      const { x, z } = gridToWorld(crate.coord, this.boardWidth, this.boardHeight);
      const group = new THREE.Group();
      group.position.set(x, 0.08, z);

      const boxMat = new THREE.MeshStandardMaterial({
        color: 0x475569,
        roughness: 0.5,
        metalness: 0.55
      });
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.36), boxMat);
      box.castShadow = true;
      group.add(box);

      const beaconColor = crate.reward === 'extra_shot' ? 0xf59e0b : 0x38bdf8;
      const beaconMat = new THREE.MeshStandardMaterial({
        color: beaconColor,
        emissive: beaconColor,
        emissiveIntensity: 1.6,
        roughness: 0.2
      });
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), beaconMat);
      beacon.position.y = 0.19;
      group.add(beacon);

      group.userData = { wx: x, wz: z, baseY: 0.06, phase: cellHash(crate.coord.x, crate.coord.y, 4) * 6, blinkMesh: beacon };
      this.cratesGroup.add(group);
    }

    this.rebuildFloatingList();
  }

  public syncMinesAndDecoys(
    mines: ReadonlyArray<SeaMineDto>,
    decoys: ReadonlyArray<DecoyBuoyDto>
  ): void {
    const activeMines = mines.filter((m) => !m.triggered);
    const activeDecoys = decoys.filter((d) => !d.triggered);
    const hash =
      activeMines.map((m) => `${m.id}:${m.coord.x},${m.coord.y}`).join('|') +
      '#' +
      activeDecoys.map((d) => `${d.ownerId}:${d.coord.x},${d.coord.y}`).join('|');
    if (hash === this.lastMinesDecoysHash) return;
    this.lastMinesDecoysHash = hash;

    disposeGroupChildren(this.minesDecoysGroup);

    for (const mine of activeMines) {
      const { x, z } = gridToWorld(mine.coord, this.boardWidth, this.boardHeight);
      const g = new THREE.Group();
      g.position.set(x, 0.06, z);

      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.8 })
      );
      body.castShadow = true;
      g.add(body);

      const led = new THREE.Mesh(
        new THREE.SphereGeometry(0.05, 8, 6),
        new THREE.MeshStandardMaterial({
          color: 0xef4444,
          emissive: 0xef4444,
          emissiveIntensity: 1.8
        })
      );
      led.position.y = 0.17;
      g.add(led);

      g.userData = { wx: x, wz: z, baseY: 0.04, phase: cellHash(mine.coord.x, mine.coord.y, 7) * 6, blinkMesh: led };
      this.minesDecoysGroup.add(g);
    }

    for (const decoy of activeDecoys) {
      const { x, z } = gridToWorld(decoy.coord, this.boardWidth, this.boardHeight);
      const g = new THREE.Group();
      g.position.set(x, 0.06, z);

      const body = new THREE.Mesh(
        new THREE.ConeGeometry(0.15, 0.32, 10),
        new THREE.MeshStandardMaterial({ color: 0x6b21a8, roughness: 0.35, metalness: 0.6 })
      );
      body.position.y = 0.12;
      body.castShadow = true;
      g.add(body);

      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 8, 8),
        new THREE.MeshStandardMaterial({
          color: 0xc084fc,
          emissive: 0xc084fc,
          emissiveIntensity: 1.5
        })
      );
      cap.position.y = 0.31;
      g.add(cap);

      g.userData = { wx: x, wz: z, baseY: 0.03, phase: cellHash(decoy.coord.x, decoy.coord.y, 9) * 6, blinkMesh: cap };
      this.minesDecoysGroup.add(g);
    }

    this.rebuildFloatingList();
  }

  /**
   * Synchronize permanent 3D markers for all revealed cells & ship hits.
   * - Cells belonging to any fully sunk ship are kept completely free of hit flames/pins
   *   so the exact-fit 3D sunken ship wreck stands out cleanly.
   * - Live-switchable hitStyle & missStyle with leak-free disposal of per-marker geometries/materials.
   */
  public syncRevealedMarkers(
    revealedCells: ReadonlyArray<RevealedCellDto>,
    ships: ReadonlyArray<PlacedShipDto | SunkShipDto>,
    suppressedKeys: ReadonlySet<string>,
    repairedCoords: ReadonlyArray<Coord> = [],
    visualEffects: VisualEffectSettings = DEFAULT_VISUAL_EFFECTS
  ): void {
    const merged = new Map<string, { coord: Coord; state: RevealedCellDto['state']; onShip: boolean }>();

    const shipCellSet = new Set<string>();
    const sunkShipCellSet = new Set<string>();
    for (const s of ships) {
      const shipIsSunk = 'isSunk' in s ? s.isSunk : true;
      for (const c of s.cells) {
        const k = coordKey(c);
        shipCellSet.add(k);
        if (shipIsSunk) {
          sunkShipCellSet.add(k);
        }
      }
      if ('hits' in s && !s.isSunk) {
        for (const h of s.hits) {
          const k = coordKey(h);
          if (!suppressedKeys.has(k) && !sunkShipCellSet.has(k)) {
            merged.set(k, { coord: h, state: 'hit', onShip: true });
          }
        }
      }
    }

    for (const cell of revealedCells) {
      const k = coordKey(cell.coord);
      if (suppressedKeys.has(k)) continue;
      // Never place hit flames or markers on cells of an already-sunk ship
      if (cell.state === 'sunk' || sunkShipCellSet.has(k)) {
        continue;
      }
      merged.set(k, {
        coord: cell.coord,
        state: cell.state,
        onShip: shipCellSet.has(k)
      });
    }

    // Add persistent golden/emerald repaired target markers for cells that were repaired and not yet re-hit
    for (const rc of repairedCoords) {
      const k = coordKey(rc);
      if (suppressedKeys.has(k) || sunkShipCellSet.has(k)) continue;
      const existing = merged.get(k);
      if (!existing || (existing.state !== 'hit' && existing.state !== 'sunk' && existing.state !== 'mine_triggered')) {
        merged.set(k, {
          coord: rc,
          state: 'repaired',
          onShip: shipCellSet.has(k)
        });
      }
    }

    const hashParts: string[] = [`${visualEffects.hitStyle}:${visualEffects.missStyle}`];
    merged.forEach((v, k) => hashParts.push(`${k}:${v.state}:${v.onShip ? 1 : 0}`));
    hashParts.sort();
    const hash = hashParts.join('|');
    if (hash === this.lastMarkersHash) return;
    this.lastMarkersHash = hash;

    // Cleanly dispose any non-shared per-marker geometries & materials before rebuilding
    while (this.markersGroup.children.length > 0) {
      const child = this.markersGroup.children[0]!;
      this.markersGroup.remove(child);
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          if (mesh.geometry && !this.sharedGeos.has(mesh.geometry)) {
            mesh.geometry.dispose();
          }
          const mat = mesh.material;
          if (Array.isArray(mat)) {
            for (const m of mat) {
              if (!this.sharedMats.has(m)) m.dispose();
            }
          } else if (mat && !this.sharedMats.has(mat)) {
            mat.dispose();
          }
        }
      });
    }
    this.hitAnims = [];
    this.repairAnims = [];

    const { hitStyle, missStyle } = visualEffects;

    merged.forEach(({ coord, state, onShip }) => {
      const { x, z } = gridToWorld(coord, this.boardWidth, this.boardHeight);
      const phase = cellHash(coord.x, coord.y, 13) * Math.PI * 2;
      const baseY = onShip ? 0.24 : 0.05;

      if (state === 'mine_triggered') {
        // Distinct amber-crimson sea-mine detonation crater / warning ring on water
        const g = new THREE.Group();
        g.position.set(x, 0.055, z);

        const outerMat = new THREE.MeshBasicMaterial({
          color: 0xf97316,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        const outerRing = new THREE.Mesh(this.cleanOuterRingGeo, outerMat);
        outerRing.position.y = 0.05;
        g.add(outerRing);

        const innerMat = new THREE.MeshStandardMaterial({
          color: 0x2b160c,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.25,
          roughness: 0.7,
          metalness: 0.25
        });
        const coreDisc = new THREE.Mesh(this.cleanInnerDiscGeo, innerMat);
        coreDisc.position.y = 0.046;
        g.add(coreDisc);

        const barMat = new THREE.MeshBasicMaterial({
          color: 0xfef08a,
          transparent: true,
          opacity: 0.9
        });
        const crossA = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.025, 0.065), barMat);
        crossA.position.y = 0.065;
        crossA.rotation.y = Math.PI / 4;
        g.add(crossA);
        const crossB = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.025, 0.065), barMat);
        crossB.position.y = 0.065;
        crossB.rotation.y = -Math.PI / 4;
        g.add(crossB);

        const smoke = new THREE.Mesh(this.smokePuffGeo, this.smokeDarkMat);
        smoke.scale.setScalar(0.55);
        smoke.position.set(0, 0.14, 0);
        g.add(smoke);

        this.hitAnims.push({ style: 'clean', halo: outerRing, emberCore: coreDisc, smokePuffs: [smoke], phase });
        this.markersGroup.add(g);
      } else if (state === 'hit') {
        const g = new THREE.Group();
        g.position.set(x, baseY, z);

        if (hitStyle === 'clean') {
          // 1. Clean & Tactical (Default): crisp dark-red/amber tactical ring + subtle low ember disc
          const halo = new THREE.Mesh(this.cleanOuterRingGeo, this.cleanRingMat);
          halo.position.y = 0.06;
          g.add(halo);

          const emberCore = new THREE.Mesh(this.cleanInnerDiscGeo, this.cleanEmberMat);
          emberCore.position.y = 0.055;
          g.add(emberCore);

          const smoke = new THREE.Mesh(this.smokePuffGeo, this.smokeDarkMat);
          smoke.scale.setScalar(0.52);
          smoke.position.set(0, 0.14, 0);
          g.add(smoke);

          this.hitAnims.push({ style: 'clean', halo, emberCore, smokePuffs: [smoke], phase });
        } else if (hitStyle === 'beacon') {
          // 2. Minimal Pin (Boardgame): clean 3D red tactical pin + subtle halo, zero flames
          const stem = new THREE.Mesh(this.pinStemGeo, this.hitRedMat);
          stem.scale.set(1, 0.88, 1);
          stem.position.y = 0.2;
          g.add(stem);

          const pinHead = new THREE.Mesh(this.pinHeadGeo, this.hitRedMat);
          pinHead.position.y = 0.44;
          pinHead.castShadow = true;
          g.add(pinHead);

          const halo = new THREE.Mesh(this.haloRingGeo, this.hitHaloMat);
          halo.position.y = 0.055;
          g.add(halo);

          this.hitAnims.push({ style: 'beacon', pinHead, halo, phase });
        } else if (hitStyle === 'classic_fire') {
          // 3. Classic Fire: medium flickering 3D flame + ember base + rising dark smoke puffs
          const ember = new THREE.Mesh(this.emberBaseGeo, this.hitEmberMat);
          ember.position.y = 0.03;
          g.add(ember);

          const flameA = new THREE.Mesh(this.flameGeo, this.hitFlameMat);
          flameA.position.y = 0.2;
          g.add(flameA);

          const flameB = new THREE.Mesh(this.flameGeo, this.hitCoreFlameMat);
          flameB.scale.set(0.6, 0.72, 0.6);
          flameB.position.set(0.02, 0.17, -0.02);
          g.add(flameB);

          const halo = new THREE.Mesh(this.haloRingGeo, this.hitHaloMat);
          halo.position.y = 0.06;
          g.add(halo);

          const smokePuffs: THREE.Mesh[] = [];
          for (let s = 0; s < 2; s += 1) {
            const puff = new THREE.Mesh(this.smokePuffGeo, this.smokeDarkMat);
            puff.position.set((s - 0.5) * 0.05, 0.38 + s * 0.18, 0);
            g.add(puff);
            smokePuffs.push(puff);
          }

          this.hitAnims.push({ style: 'classic_fire', flameA, flameB, halo, smokePuffs, phase });
        } else {
          // 4. Cinema Inferno: large dramatic flames, rising sparks & heavy smoke column
          const ember = new THREE.Mesh(this.emberBaseGeo, this.hitEmberMat);
          ember.scale.set(1.22, 1.15, 1.22);
          ember.position.y = 0.035;
          g.add(ember);

          const flameA = new THREE.Mesh(this.flameGeo, this.hitFlameMat);
          flameA.scale.set(1.38, 1.55, 1.38);
          flameA.position.y = 0.28;
          g.add(flameA);

          const flameB = new THREE.Mesh(this.flameGeo, this.hitCoreFlameMat);
          flameB.scale.set(0.88, 1.15, 0.88);
          flameB.position.set(0.03, 0.24, -0.02);
          g.add(flameB);

          const halo = new THREE.Mesh(this.haloRingGeo, this.hitHaloMat);
          halo.scale.setScalar(1.18);
          halo.position.y = 0.065;
          g.add(halo);

          const smokePuffs: THREE.Mesh[] = [];
          for (let s = 0; s < 3; s += 1) {
            const puff = new THREE.Mesh(this.smokePuffGeo, this.smokeDarkMat);
            puff.position.set(0, 0.48 + s * 0.22, 0);
            g.add(puff);
            smokePuffs.push(puff);
          }

          const sparks: THREE.Mesh[] = [];
          for (let sp = 0; sp < 3; sp += 1) {
            const spark = new THREE.Mesh(this.sparkGeo, this.sparkMat);
            spark.position.set(0, 0.35 + sp * 0.18, 0);
            g.add(spark);
            sparks.push(spark);
          }

          this.hitAnims.push({ style: 'inferno', flameA, flameB, halo, smokePuffs, sparks, phase });
        }

        this.markersGroup.add(g);
      } else if (state === 'miss') {
        const g = new THREE.Group();

        if (missStyle === 'ripple') {
          // 1. Clean Ring (Default): fine, flat white-silver water ring on surface
          g.position.set(x, 0.045, z);
          const outer = new THREE.Mesh(this.missRingGeo, this.missRingMat);
          outer.position.y = 0.015;
          g.add(outer);

          const inner = new THREE.Mesh(this.missRippleInnerGeo, this.missRingMat);
          inner.position.y = 0.016;
          g.add(inner);

          g.userData = { wx: x, wz: z, baseY: 0.04, phase };
        } else if (missStyle === 'cross') {
          // 2. Tactical Cross (X): subtle flat naval X on water surface
          g.position.set(x, 0.048, z);
          const barA = new THREE.Mesh(this.missCrossBarGeo, this.missCrossMat);
          barA.rotation.y = Math.PI / 4;
          g.add(barA);

          const barB = new THREE.Mesh(this.missCrossBarGeo, this.missCrossMat);
          barB.rotation.y = -Math.PI / 4;
          g.add(barB);

          g.userData = { wx: x, wz: z, baseY: 0.045, phase };
        } else if (missStyle === 'buoy') {
          // 3. Classic Buoy: small matte white-gray 3D marker buoy
          g.position.set(x, 0.03, z);
          const base = new THREE.Mesh(this.missBuoyBaseGeo, this.missCollarMat);
          base.position.y = 0.04;
          base.castShadow = true;
          g.add(base);

          const cap = new THREE.Mesh(this.missBuoyCapGeo, this.missSilverMat);
          cap.position.y = 0.13;
          cap.castShadow = true;
          g.add(cap);

          const ring = new THREE.Mesh(this.missRingGeo, this.missRingMat);
          ring.position.y = 0.02;
          g.add(ring);

          g.userData = { wx: x, wz: z, baseY: 0.02, phase };
        } else {
          // 4. Seafoam Trace: soft subtle seafoam patch floating on water
          g.position.set(x, 0.042, z);
          const foam = new THREE.Mesh(this.missFoamPlaneGeo, this.missFoamMat);
          foam.rotation.y = phase;
          g.add(foam);

          g.userData = { wx: x, wz: z, baseY: 0.038, phase };
        }

        this.markersGroup.add(g);
      } else if (state === 'repaired') {
        // Persistent unmistakable golden/emerald "REPARIERT – BESCHIESSBAR" target marker (never white!)
        const g = new THREE.Group();
        g.position.set(x, baseY + 0.09, z);

        const outerMat = new THREE.MeshBasicMaterial({
          color: 0x34d399,
          transparent: true,
          opacity: 0.88,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        const outerRing = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.42, 28), outerMat);
        outerRing.rotation.x = -Math.PI / 2;
        g.add(outerRing);

        const innerReticle = new THREE.Group();
        const goldMat = new THREE.MeshStandardMaterial({
          color: 0xfbbf24,
          emissive: 0xd97706,
          emissiveIntensity: 1.45,
          roughness: 0.25,
          metalness: 0.8
        });

        // Inner golden target ring
        const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.024, 8, 24), goldMat);
        innerRing.rotation.x = Math.PI / 2;
        innerRing.position.y = 0.05;
        innerReticle.add(innerRing);

        // 4 crosshair ticks pointing inward
        const tickGeo = new THREE.BoxGeometry(0.14, 0.028, 0.036);
        for (let i = 0; i < 4; i += 1) {
          const tick = new THREE.Mesh(tickGeo, goldMat);
          const ang = (i * Math.PI) / 2;
          tick.position.set(Math.cos(ang) * 0.28, 0.055, Math.sin(ang) * 0.28);
          tick.rotation.y = -ang;
          innerReticle.add(tick);
        }

        // Stylized golden wrench / repair cross emblem floating in center
        const barA = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.032, 0.052), goldMat);
        barA.position.y = 0.08;
        barA.rotation.y = Math.PI / 4;
        innerReticle.add(barA);

        const barB = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.032, 0.046), goldMat);
        barB.position.y = 0.08;
        barB.rotation.y = -Math.PI / 4;
        innerReticle.add(barB);

        g.add(innerReticle);
        this.repairAnims.push({ group: g, outerRing, innerReticle, phase });
        this.markersGroup.add(g);
      } else if (
        state === 'shielded' ||
        state === 'decoy_revealed' ||
        state === 'crate_opened'
      ) {
        const color =
          state === 'shielded'
            ? 0x60a5fa
            : state === 'decoy_revealed'
              ? 0xc084fc
              : 0xfbbf24;
        const ringMat = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        const ring = new THREE.Mesh(this.haloRingGeo, ringMat);
        ring.position.set(x, baseY + 0.08, z);
        this.markersGroup.add(ring);
      }
    });

    this.rebuildFloatingList();
  }

  public syncGhostAndHover(
    ghostCells: ReadonlyArray<GhostCellOverlay>,
    hoverCoord: Coord | null,
    highlightCoord: Coord | null,
    suppressHoverReticle = false
  ): void {
    const activeHover = suppressHoverReticle ? null : hoverCoord ?? highlightCoord;
    if (activeHover) {
      const { x, z } = gridToWorld(activeHover, this.boardWidth, this.boardHeight);
      this.hoverReticle.position.set(x, 0.14, z);
      this.hoverReticle.visible = true;
    } else {
      this.hoverReticle.visible = false;
    }

    // Highlight current row & column along the water when hovering a valid cell
    if (hoverCoord && !suppressHoverReticle) {
      const { x, z } = gridToWorld(hoverCoord, this.boardWidth, this.boardHeight);
      this.hoverRowStrip.position.z = z;
      this.hoverRowStrip.visible = true;
      this.hoverColStrip.position.x = x;
      this.hoverColStrip.visible = true;
    } else {
      this.hoverRowStrip.visible = false;
      this.hoverColStrip.visible = false;
    }

    const hash = ghostCells.map((g) => `${g.coord.x},${g.coord.y}:${g.tone}`).join('|');
    if (hash === this.lastGhostHash) return;
    this.lastGhostHash = hash;

    // Clear old ghost meshes (preserve shared tile geometry)
    while (this.ghostGroup.children.length > 0) {
      const child = this.ghostGroup.children[0]!;
      this.ghostGroup.remove(child);
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          if (mesh.geometry !== this.ghostTileGeo) {
            mesh.geometry.dispose();
          }
          (mesh.material as THREE.Material).dispose();
        }
      });
    }

    for (const ghost of ghostCells) {
      const { x, z } = gridToWorld(ghost.coord, this.boardWidth, this.boardHeight);
      const col = GHOST_COLORS[ghost.tone];

      const tileMat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: ghost.tone === 'sonar' ? 0.34 : 0.42,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const tile = new THREE.Mesh(this.ghostTileGeo, tileMat);
      tile.position.set(x, 0.11, z);
      tile.renderOrder = 8;
      this.ghostGroup.add(tile);

      // Crisp 3D holographic border frame
      const frameGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.94, 0.12, 0.94));
      const frameMat = new THREE.LineBasicMaterial({ color: col });
      const frame = new THREE.LineSegments(frameGeo, frameMat);
      frame.position.set(x, 0.17, z);
      this.ghostGroup.add(frame);
    }
  }

  public syncIntelAndPings(
    intelZones: ReadonlyArray<IntelZoneDto>,
    mapPings: ReadonlyArray<MapPingDto>
  ): void {
    const intelHash = intelZones
      .map((z) => `${z.id}:${z.origin.x},${z.origin.y}:${z.detectedSegments}:${z.jammed}`)
      .join('|');
    if (intelHash !== this.lastIntelHash) {
      this.lastIntelHash = intelHash;
      disposeGroupChildren(this.intelGroup);

      for (const zone of intelZones) {
        const cx = zone.origin.x + zone.width * 0.5 - this.boardWidth * 0.5;
        const cz = zone.origin.y + zone.height * 0.5 - this.boardHeight * 0.5;
        const color = zone.jammed ? 0xf59e0b : 0x22d3ee;

        const boxGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(zone.width, 0.16, zone.height));
        const border = new THREE.LineSegments(boxGeo, new THREE.LineBasicMaterial({ color }));
        border.position.set(cx, 0.18, cz);
        this.intelGroup.add(border);

        const label = zone.jammed ? 'ECM' : `${zone.detectedSegments ?? 0}`;
        const badge = createBadgeSprite(
          label,
          zone.jammed ? 'rgba(120, 53, 15, 0.92)' : 'rgba(8, 47, 73, 0.92)',
          zone.jammed ? '#f59e0b' : '#22d3ee'
        );
        badge.position.set(cx, 0.65, cz);
        this.intelGroup.add(badge);
      }
    }

    const pingsHash = mapPings.map((p) => `${p.id}:${p.coord.x},${p.coord.y}:${p.kind}`).join('|');
    if (pingsHash !== this.lastPingsHash) {
      this.lastPingsHash = pingsHash;
      disposeGroupChildren(this.pingsGroup);

      for (const ping of mapPings) {
        const { x, z } = gridToWorld(ping.coord, this.boardWidth, this.boardHeight);
        const col = PING_COLORS[ping.kind] ?? 0x38bdf8;

        const beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.05, 0.22, 1.8, 12, 1, true),
          new THREE.MeshBasicMaterial({
            color: col,
            transparent: true,
            opacity: 0.45,
            side: THREE.DoubleSide,
            depthWrite: false
          })
        );
        beam.position.set(x, 0.95, z);
        this.pingsGroup.add(beam);
      }
    }
  }

  private rebuildFloatingList(): void {
    this.floatingItems = [];
    const collect = (group: THREE.Group) => {
      for (const child of group.children) {
        const ud = child.userData as {
          wx?: number;
          wz?: number;
          baseY?: number;
          phase?: number;
          blinkMesh?: THREE.Mesh;
        };
        if (typeof ud.wx === 'number' && typeof ud.wz === 'number') {
          this.floatingItems.push({
            obj: child,
            wx: ud.wx,
            wz: ud.wz,
            baseY: ud.baseY ?? 0.04,
            phase: ud.phase ?? 0,
            blinkMesh: ud.blinkMesh
          });
        }
      }
    };
    collect(this.cratesGroup);
    collect(this.minesDecoysGroup);
    collect(this.markersGroup);
  }

  public update(timeSec: number, dtSec: number): void {
    // Animate hover reticle gentle rotation & pulse
    if (this.hoverReticle.visible) {
      this.hoverReticle.rotation.y = timeSec * 0.9;
      const s = 1 + Math.sin(timeSec * 5.2) * 0.05;
      this.hoverReticle.scale.set(s, 1, s);
    }

    // Bob floating buoys, crates & mines on the 3D waves
    for (let i = 0; i < this.floatingItems.length; i += 1) {
      const item = this.floatingItems[i]!;
      const wave = sampleWaveHeight(item.wx, item.wz, timeSec);
      item.obj.position.y = item.baseY + wave.y;
      item.obj.rotation.z = -wave.slopeX * 0.9;
      item.obj.rotation.x = wave.slopeZ * 0.9;

      if (item.blinkMesh) {
        const mat = item.blinkMesh.material as THREE.MeshStandardMaterial;
        mat.emissiveIntensity = 0.9 + (Math.sin(timeSec * 5.5 + item.phase) * 0.5 + 0.5) * 1.6;
      }
    }

    // Animate permanent 3D hit markers according to active visual style
    for (let i = 0; i < this.hitAnims.length; i += 1) {
      const h = this.hitAnims[i]!;
      if (h.flameA) {
        const baseScale = h.style === 'inferno' ? 1.4 : 0.95;
        const heightMult = h.style === 'inferno' ? 1.55 : 1.0;
        const flickerA = (0.82 + Math.sin(timeSec * 14 + h.phase) * 0.24) * heightMult;
        h.flameA.scale.set(baseScale, flickerA, baseScale);
      }
      if (h.flameB) {
        const baseScale = h.style === 'inferno' ? 0.88 : 0.6;
        const heightMult = h.style === 'inferno' ? 1.2 : 0.78;
        const flickerB = (0.78 + Math.cos(timeSec * 19 + h.phase * 1.7) * 0.28) * heightMult;
        h.flameB.scale.set(baseScale, flickerB, baseScale);
      }
      if (h.pinHead) {
        h.pinHead.position.y = 0.44 + Math.sin(timeSec * 3.4 + h.phase) * 0.03;
        h.pinHead.rotation.y = timeSec * 1.4 + h.phase;
      }
      if (h.halo) {
        const baseHalo = h.style === 'inferno' ? 1.18 : 1.0;
        const haloScale = baseHalo * (0.95 + Math.sin(timeSec * 3.6 + h.phase) * 0.07);
        h.halo.scale.set(haloScale, 1, haloScale);
      }
      if (h.smokePuffs) {
        for (let s = 0; s < h.smokePuffs.length; s += 1) {
          const puff = h.smokePuffs[s]!;
          const cycle = (timeSec * (h.style === 'clean' ? 0.35 : 0.65) + h.phase + s * 0.37) % 1;
          const maxRise = h.style === 'clean' ? 0.16 : h.style === 'inferno' ? 0.82 : 0.52;
          const startY = h.style === 'clean' ? 0.09 : 0.32;
          puff.position.y = startY + cycle * maxRise;
          puff.position.x = Math.sin(timeSec * 2 + h.phase + s) * 0.06 * cycle;
          const sc = (h.style === 'clean' ? 0.35 : h.style === 'inferno' ? 0.95 : 0.65) * (0.65 + cycle * 0.85);
          puff.scale.setScalar(sc);
        }
      }
      if (h.sparks) {
        for (let sp = 0; sp < h.sparks.length; sp += 1) {
          const spark = h.sparks[sp]!;
          const cycle = (timeSec * 1.35 + h.phase * 1.3 + sp * 0.33) % 1;
          const ang = h.phase + sp * 2.1 + timeSec * 3.2;
          const rad = 0.06 + cycle * 0.22;
          spark.position.set(Math.cos(ang) * rad, 0.22 + cycle * 0.72, Math.sin(ang) * rad);
          spark.scale.setScalar(1 - cycle * 0.75);
        }
      }
    }

    // Animate persistent golden/emerald "REPARIERT – BESCHIESSBAR" target markers
    for (let i = 0; i < this.repairAnims.length; i += 1) {
      const r = this.repairAnims[i]!;
      const pulse = 0.92 + Math.sin(timeSec * 3.6 + r.phase) * 0.12;
      r.outerRing.scale.set(pulse, pulse, 1);
      (r.outerRing.material as THREE.MeshBasicMaterial).opacity =
        0.58 + Math.sin(timeSec * 3.6 + r.phase) * 0.28;
      r.innerReticle.rotation.y = timeSec * 0.85 + r.phase;
      r.innerReticle.position.y = Math.sin(timeSec * 2.8 + r.phase) * 0.03;
    }

    // Pulse 1-round-ahead storm warning cells on the water
    if (this.stormWarningMaterial) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.2);
      this.stormWarningMaterial.opacity = 0.22 + pulse * 0.32;
    }

    // Animate Battle Royale storm rain & periodic lightning flashes
    if (this.stormRainPoints) {
      const posAttr = this.stormRainPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] = arr[i + 1]! - dtSec * 4.6;
        arr[i] = arr[i]! + dtSec * 0.65;
        if (arr[i + 1]! < 0) {
          arr[i + 1] = 2.8 + Math.random() * 0.4;
          arr[i] = arr[i]! - 0.4;
        }
      }
      posAttr.needsUpdate = true;

      if (timeSec >= this.nextLightningAt) {
        this.lightningIntensity = 1.0;
        this.nextLightningAt = timeSec + 2.4 + Math.random() * 3.8;
      }
      if (this.lightningIntensity > 0) {
        this.lightningIntensity = Math.max(0, this.lightningIntensity - dtSec * 4.5);
        for (const m of this.stormWallMaterials) {
          m.emissiveIntensity = 0.45 + this.lightningIntensity * 2.8;
          m.opacity = 0.42 + this.lightningIntensity * 0.28;
        }
      }
    }
  }

  public dispose(): void {
    disposeGroupChildren(this.islandsGroup);
    disposeGroupChildren(this.stormGroup);
    disposeGroupChildren(this.deploymentZoneGroup);
    disposeGroupChildren(this.cratesGroup);
    disposeGroupChildren(this.minesDecoysGroup);
    disposeGroupChildren(this.intelGroup);
    disposeGroupChildren(this.pingsGroup);
    disposeGroupChildren(this.hoverReticle);
    this.hoverRowStrip.geometry.dispose();
    this.hoverColStrip.geometry.dispose();
    (this.hoverRowStrip.material as THREE.Material).dispose();

    while (this.ghostGroup.children.length > 0) {
      const child = this.ghostGroup.children[0]!;
      this.ghostGroup.remove(child);
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          if (mesh.geometry !== this.ghostTileGeo) mesh.geometry.dispose();
          (mesh.material as THREE.Material).dispose();
        }
      });
    }

    this.sharedGeos.forEach((g) => g.dispose());
    this.sharedMats.forEach((m) => m.dispose());
    this.foamTexture.dispose();
  }
}
