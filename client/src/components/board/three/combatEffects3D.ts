import * as THREE from 'three';
import {
  coordKey,
  type BattleRealtimeEvent,
  type Coord,
  type PlacedShipDto,
  type RevealedCellDto,
  type ShotResultKind,
  type SunkShipDto
} from '@schiffe/shared';

/** Shared flight durations so 3D visuals & SoundEngine stay locked in sync. */
export const SHOT_FLIGHT_DURATION_MS = 450;
export const SALVO_FLIGHT_DURATION_MS = 450;

const MAX_PARTICLES = 360;

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  size: number;
  endSize: number;
  age: number;
  maxAge: number;
  color: THREE.Color;
}

interface Projectile3D {
  mesh: THREE.Mesh;
  startX: number;
  startZ: number;
  targetX: number;
  targetZ: number;
  targetCoordKey: string;
  peakY: number;
  elapsedMs: number;
  durationMs: number;
  result: ShotResultKind;
  trailTimer: number;
}

interface RingWave3D {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  maxRadius: number;
}

interface SplashPlume3D {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

interface Fireball3D {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

interface ShieldPulse3D {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

interface RepairSequence3D {
  group: THREE.Group;
  outerBeam: THREE.Mesh;
  innerBeam: THREE.Mesh;
  x: number;
  z: number;
  age: number;
  maxAge: number;
  sparkTimer: number;
  ringStage: number;
}

interface SinkingSequence3D {
  foamMesh: THREE.Mesh;
  foamMat: THREE.MeshBasicMaterial;
  foamGeo: THREE.BufferGeometry;
  cellWorlds: Array<{ x: number; z: number }>;
  centerX: number;
  centerZ: number;
  spanLen: number;
  age: number;
  maxAge: number;
  blastStage: number;
  smokeTimer: number;
}

export interface TurretFirePulse {
  targetWorldX: number;
  targetWorldZ: number;
  elapsedMs: number;
  durationMs: number;
}

export class CombatEffects3D {
  public readonly root = new THREE.Group();
  public readonly impactLight: THREE.PointLight;

  private readonly boardWidth: number;
  private readonly boardHeight: number;
  private readonly processedEventIds = new Set<string>();

  private readonly particlesMesh: THREE.InstancedMesh;
  private readonly particleSlots: ParticleSlot[] = [];
  private particleCursor = 0;
  private readonly dummyObj = new THREE.Object3D();

  private readonly projectiles: Projectile3D[] = [];
  private readonly rings: RingWave3D[] = [];
  private readonly plumes: SplashPlume3D[] = [];
  private readonly fireballs: Fireball3D[] = [];
  private readonly shieldPulses: ShieldPulse3D[] = [];
  private readonly repairSequences: RepairSequence3D[] = [];
  private readonly sinkingSequences: SinkingSequence3D[] = [];

  private readonly shellGeo = new THREE.SphereGeometry(0.085, 8, 8);
  private readonly shellMat = new THREE.MeshBasicMaterial({ color: 0xffe58f });
  private readonly ringGeo = new THREE.RingGeometry(0.75, 1.0, 28);
  private readonly plumeGeo = new THREE.ConeGeometry(0.24, 1.05, 10);
  private readonly fireballGeo = new THREE.IcosahedronGeometry(0.42, 1);
  private readonly shieldDomeGeo = new THREE.SphereGeometry(0.62, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);

  private impactLightIntensity = 0;
  private shakeTimeLeft = 0;
  private shakeIntensity = 0;
  private turretPulse: TurretFirePulse | null = null;
  private bubbleSpawnTimer = 0;
  private wreckSmokeTimer = 0;

  /** Cells currently awaiting a mid-air projectile so their persistent marker pops on impact. */
  public readonly inFlightCellKeys = new Set<string>();
  private readonly inFlightAddedAt = new Map<string, number>();

  constructor(boardWidth: number, boardHeight: number) {
    this.boardWidth = boardWidth;
    this.boardHeight = boardHeight;

    this.ringGeo.rotateX(-Math.PI / 2);

    // Dynamic impact flash PointLight over the water
    this.impactLight = new THREE.PointLight(0xff7a1a, 0, 12, 1.6);
    this.impactLight.position.set(0, 1.2, 0);
    this.root.add(this.impactLight);

    // Single InstancedMesh for all combat particles (zero GC, 1 draw call)
    const pGeo = new THREE.DodecahedronGeometry(0.11, 0);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9
    });
    this.particlesMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particlesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particlesMesh.frustumCulled = false;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      this.particlesMesh.setMatrixAt(i, zeroMat);
      this.particlesMesh.setColorAt(i, white);
      this.particleSlots.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        size: 1,
        endSize: 0.2,
        age: 0,
        maxAge: 1,
        color: new THREE.Color(0xffffff)
      });
    }
    this.particlesMesh.instanceMatrix.needsUpdate = true;
    if (this.particlesMesh.instanceColor) {
      this.particlesMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.particlesMesh);
  }

  private gridToWorld(coord: Coord): { x: number; z: number } {
    return {
      x: coord.x + 0.5 - this.boardWidth * 0.5,
      z: coord.y + 0.5 - this.boardHeight * 0.5
    };
  }

  public ingestEvent(
    eventId: string,
    event: BattleRealtimeEvent,
    boardOwnerId: string
  ): void {
    if (this.processedEventIds.has(eventId)) return;
    this.processedEventIds.add(eventId);
    if (this.processedEventIds.size > 160) {
      const first = this.processedEventIds.values().next().value;
      if (first) this.processedEventIds.delete(first);
    }

    if (event.type === 'shot_fired') {
      const targetWorld = this.gridToWorld(event.coord);

      // If this board is the attacker's own board, aim turrets & flash muzzle immediately!
      if (event.attackerId === boardOwnerId) {
        this.turretPulse = {
          targetWorldX: targetWorld.x,
          targetWorldZ: -this.boardHeight * 0.85,
          elapsedMs: 0,
          durationMs: 460
        };
      }

      if (event.targetPlayerId === boardOwnerId) {
        this.spawnProjectile(event.coord, event.result, SHOT_FLIGHT_DURATION_MS);
      }
      return;
    }

    if (event.type === 'cross_salvo') {
      if (event.casterId === boardOwnerId) {
        const cWorld = this.gridToWorld(event.center);
        this.turretPulse = {
          targetWorldX: cWorld.x,
          targetWorldZ: -this.boardHeight * 0.85,
          elapsedMs: 0,
          durationMs: 560
        };
      }
      if (event.targetPlayerId === boardOwnerId) {
        event.impacts.forEach((imp, idx) => {
          this.spawnProjectile(imp.coord, imp.result, SALVO_FLIGHT_DURATION_MS + idx * 35);
        });
      }
      return;
    }

    if (event.type === 'sonar_scan' && event.targetPlayerId === boardOwnerId) {
      const { x, z } = this.gridToWorld(event.center);
      this.spawnRing(x, z, event.jammed ? 0xf59e0b : 0x22d3ee, event.radius + 1.2, 0.95);
      return;
    }

    if (event.type === 'sonar_jammed' && event.targetPlayerId === boardOwnerId) {
      const { x, z } = this.gridToWorld(event.center);
      this.spawnRing(x, z, 0xf59e0b, event.radius + 1.2, 0.9);
      return;
    }

    if (event.type === 'ship_repaired' && event.boardOwnerId === boardOwnerId && event.coord) {
      const { x, z } = this.gridToWorld(event.coord);
      this.triggerRepairEffect(x, z);
      return;
    }

    if (event.type === 'shield_absorbed' && event.boardOwnerId === boardOwnerId) {
      const { x, z } = this.gridToWorld(event.coord);
      this.triggerShieldDeflect(x, z);
      return;
    }

    if (event.type === 'mine_triggered' && event.boardOwnerId === boardOwnerId) {
      const { x, z } = this.gridToWorld(event.coord);
      this.triggerImpact(x, z, 'mine_triggered');
      return;
    }

    if (event.type === 'crate_collected' && event.boardOwnerId === boardOwnerId) {
      const { x, z } = this.gridToWorld(event.coord);
      this.spawnRing(x, z, 0xfbbf24, 1.25, 0.7);
      return;
    }

    if (event.type === 'storm_updated' && event.boardOwnerId === boardOwnerId) {
      for (const dmg of event.damagedCells) {
        const { x, z } = this.gridToWorld(dmg.coord);
        this.triggerImpact(x, z, dmg.sunkShip ? 'sunk' : 'hit');
      }
    }
  }

  private spawnProjectile(coord: Coord, result: ShotResultKind, durationMs: number): void {
    const target = this.gridToWorld(coord);
    const key = coordKey(coord);
    this.inFlightCellKeys.add(key);
    this.inFlightAddedAt.set(key, performance.now());

    // Launch from off-edge friendly horizon with slight randomized lateral angle
    const startX = target.x * 0.35 + (Math.random() - 0.5) * 3.0;
    const startZ = this.boardHeight * 0.65 + 2.5;
    const mesh = new THREE.Mesh(this.shellGeo, this.shellMat);
    mesh.position.set(startX, 0.5, startZ);
    this.root.add(mesh);

    this.projectiles.push({
      mesh,
      startX,
      startZ,
      targetX: target.x,
      targetZ: target.z,
      targetCoordKey: key,
      peakY: 2.3 + Math.min(1.6, Math.hypot(target.x - startX, target.z - startZ) * 0.14),
      elapsedMs: 0,
      durationMs,
      result,
      trailTimer: 0
    });
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    gravity: number,
    size: number,
    endSize: number,
    maxAge: number,
    hexColor: number
  ): void {
    const slot = this.particleSlots[this.particleCursor]!;
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;

    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.gravity = gravity;
    slot.size = size;
    slot.endSize = endSize;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.color.setHex(hexColor);
  }

  private spawnRing(x: number, z: number, colorHex: number, maxRadius: number, maxAge: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(x, 0.09, z);
    mesh.scale.set(0.1, 1, 0.1);
    this.root.add(mesh);
    this.rings.push({ mesh, age: 0, maxAge, maxRadius });
  }

  private triggerImpact(x: number, z: number, result: ShotResultKind): void {
    if (result === 'miss') {
      // Shooting 3D water plume + expanding foam ring + water droplets
      const plumeMat = new THREE.MeshStandardMaterial({
        color: 0xe6f6ff,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.25,
        transparent: true,
        opacity: 0.88,
        roughness: 0.3
      });
      const plume = new THREE.Mesh(this.plumeGeo, plumeMat);
      plume.position.set(x, 0.0, z);
      this.root.add(plume);
      this.plumes.push({ mesh: plume, age: 0, maxAge: 0.62 });

      this.spawnRing(x, z, 0xe0f2fe, 1.15, 0.72);

      for (let i = 0; i < 16; i += 1) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.6 + Math.random() * 1.4;
        this.spawnParticle(
          x,
          0.12,
          z,
          Math.cos(ang) * spd,
          2.2 + Math.random() * 2.1,
          Math.sin(ang) * spd,
          7.8,
          0.65,
          0.15,
          0.55 + Math.random() * 0.25,
          i % 2 === 0 ? 0xe0f2fe : 0x7dd3fc
        );
      }
      return;
    }

    if (result === 'shield_absorbed') {
      this.triggerShieldDeflect(x, z);
      return;
    }

    // HIT / SUNK / MINE — dramatic PointLight flash + 3D fireball + sparks + smoke + camera shake
    const isSunk = result === 'sunk';
    this.impactLight.color.setHex(0xff6b1a);
    this.impactLight.position.set(x, 1.25, z);
    this.impactLightIntensity = isSunk ? 18 : 13;

    this.shakeTimeLeft = isSunk ? 0.36 : 0.22;
    this.shakeIntensity = isSunk ? 0.16 : 0.09;

    const fbMat = new THREE.MeshBasicMaterial({
      color: 0xff8c1a,
      transparent: true,
      opacity: 0.95
    });
    const fb = new THREE.Mesh(this.fireballGeo, fbMat);
    fb.position.set(x, 0.28, z);
    fb.scale.setScalar(0.25);
    this.root.add(fb);
    this.fireballs.push({ mesh: fb, age: 0, maxAge: isSunk ? 0.58 : 0.44 });

    this.spawnRing(x, z, 0xff5a1f, isSunk ? 2.1 : 1.35, 0.65);

    // Sparks
    const sparkCount = isSunk ? 28 : 18;
    for (let i = 0; i < sparkCount; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.0 + Math.random() * (isSunk ? 2.8 : 2.0);
      this.spawnParticle(
        x,
        0.24,
        z,
        Math.cos(ang) * spd,
        2.0 + Math.random() * 2.8,
        Math.sin(ang) * spd,
        7.5,
        0.75,
        0.1,
        0.48 + Math.random() * 0.32,
        i % 3 === 0 ? 0xfef08a : i % 3 === 1 ? 0xf97316 : 0xef4444
      );
    }

    // Rising dark smoke puffs
    const smokeCount = isSunk ? 14 : 8;
    for (let i = 0; i < smokeCount; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.2 + Math.random() * 0.55;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.2,
        0.28,
        z + (Math.random() - 0.5) * 0.2,
        Math.cos(ang) * spd,
        0.95 + Math.random() * 0.8,
        Math.sin(ang) * spd,
        -0.35,
        0.85,
        2.2,
        0.95 + Math.random() * 0.55,
        i % 2 === 0 ? 0x334155 : 0x1e293b
      );
    }
  }

  public getTurretState(): {
    targetWorldX: number;
    targetWorldZ: number;
    aimWeight: number;
    muzzleFlash: number;
  } | null {
    if (!this.turretPulse) return null;
    const t = this.turretPulse.elapsedMs / this.turretPulse.durationMs;
    if (t >= 1) return null;
    const aimWeight = t < 0.2 ? t / 0.2 : t > 0.72 ? (1 - t) / 0.28 : 1;
    const muzzleFlash = t < 0.24 ? 1 - t / 0.24 : 0;
    return {
      targetWorldX: this.turretPulse.targetWorldX,
      targetWorldZ: this.turretPulse.targetWorldZ,
      aimWeight: Math.max(0, Math.min(1, aimWeight)),
      muzzleFlash: Math.max(0, Math.min(1, muzzleFlash))
    };
  }

  /**
   * Dedicated cinematic ship-sinking sequence (~1.6–2.0s), completely independent
   * of the player's OPTIK hit-marker setting:
   * 1. Detonation flash + dynamic PointLight (~320ms) + crisp white shockwave ring + damped camera shake (~360ms)
   * 2. Multi-stage water fountains/spray columns + dark hull debris & embers with gravity
   * 3. Expanding & fading white foam carpet along the hull line + dissipating dark smoke (~2.0s)
   */
  public triggerShipSinkingSequence(cells: ReadonlyArray<Coord>, wasAfloat: boolean): void {
    if (cells.length === 0) return;

    const cellWorlds = cells.map((c) => this.gridToWorld(c));
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const w of cellWorlds) {
      if (w.x < minX) minX = w.x;
      if (w.x > maxX) maxX = w.x;
      if (w.z < minZ) minZ = w.z;
      if (w.z > maxZ) maxZ = w.z;
    }

    const centerX = (minX + maxX) * 0.5;
    const centerZ = (minZ + maxZ) * 0.5;
    const spanX = Math.max(1, maxX - minX + 1);
    const spanZ = Math.max(1, maxZ - minZ + 1);
    const spanLen = Math.max(spanX, spanZ);

    // 1. Bright central flash PointLight (~320ms decay) + weighty damped camera shake (~360ms)
    this.impactLight.color.setHex(0xfff1c1);
    this.impactLight.position.set(centerX, 1.55, centerZ);
    this.impactLightIntensity = Math.max(this.impactLightIntensity, 26);

    this.shakeTimeLeft = Math.max(this.shakeTimeLeft, 0.36);
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);

    // 2. Crisp white surface shockwave ring + fiery inner pressure ring
    this.spawnRing(centerX, centerZ, 0xf8fafc, Math.max(2.5, spanLen * 0.92), 0.56);
    this.spawnRing(centerX, centerZ, 0xff7a1a, Math.max(1.8, spanLen * 0.65), 0.48);

    // 3. Primary central fireball
    const fbMat = new THREE.MeshBasicMaterial({
      color: 0xfff3b0,
      transparent: true,
      opacity: 0.96
    });
    const fb = new THREE.Mesh(this.fireballGeo, fbMat);
    fb.position.set(centerX, 0.32, centerZ);
    fb.scale.setScalar(0.42);
    this.root.add(fb);
    this.fireballs.push({ mesh: fb, age: 0, maxAge: 0.52 });

    // 4. Multi-stage water fountains / spray columns along the hull
    const plumeIndices =
      cellWorlds.length <= 2
        ? cellWorlds.map((_, idx) => idx)
        : [0, Math.floor(cellWorlds.length / 2), cellWorlds.length - 1];
    for (const idx of plumeIndices) {
      const cw = cellWorlds[idx]!;
      const plumeMat = new THREE.MeshStandardMaterial({
        color: 0xf0f9ff,
        emissive: 0x7dd3fc,
        emissiveIntensity: 0.22,
        transparent: true,
        opacity: 0.9,
        roughness: 0.28
      });
      const plume = new THREE.Mesh(this.plumeGeo, plumeMat);
      plume.position.set(cw.x, 0.0, cw.z);
      this.root.add(plume);
      this.plumes.push({ mesh: plume, age: 0, maxAge: 0.78 });
    }

    // 5. High-velocity water spray droplets arcing up & falling back with gravity
    const sprayCount = wasAfloat ? 34 : 44;
    for (let i = 0; i < sprayCount; i += 1) {
      const origin = cellWorlds[i % cellWorlds.length]!;
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.7 + Math.random() * 2.1;
      this.spawnParticle(
        origin.x + (Math.random() - 0.5) * 0.45,
        0.1,
        origin.z + (Math.random() - 0.5) * 0.45,
        Math.cos(ang) * spd,
        3.0 + Math.random() * 2.6,
        Math.sin(ang) * spd,
        8.6,
        0.78,
        0.16,
        0.65 + Math.random() * 0.35,
        i % 3 === 0 ? 0xf8fafc : i % 3 === 1 ? 0xe0f2fe : 0xbae6fd
      );
    }

    // 6. Dark hull debris chunks & bright sparks launching upward with gravity
    const debrisCount = 26;
    for (let i = 0; i < debrisCount; i += 1) {
      const origin = cellWorlds[i % cellWorlds.length]!;
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.9 + Math.random() * 2.6;
      const isSpark = i % 2 === 0;
      this.spawnParticle(
        origin.x + (Math.random() - 0.5) * 0.3,
        0.26,
        origin.z + (Math.random() - 0.5) * 0.3,
        Math.cos(ang) * spd,
        2.6 + Math.random() * 2.9,
        Math.sin(ang) * spd,
        8.0,
        isSpark ? 0.65 : 0.72,
        isSpark ? 0.08 : 0.32,
        0.6 + Math.random() * 0.45,
        isSpark ? (i % 4 === 0 ? 0xfef08a : 0xf97316) : i % 3 === 0 ? 0x1e293b : 0x334155
      );
    }

    // 7. White foam/spray carpet along the hull line that swells as the ship breaks & sinks, then fades
    const foamGeo = new THREE.PlaneGeometry(spanX * 1.12, spanZ * 1.12);
    foamGeo.rotateX(-Math.PI / 2);
    const foamMat = new THREE.MeshBasicMaterial({
      color: 0xf1f5f9,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const foamMesh = new THREE.Mesh(foamGeo, foamMat);
    foamMesh.position.set(centerX, 0.036, centerZ);
    foamMesh.scale.set(0.65, 1, 0.65);
    this.root.add(foamMesh);

    this.sinkingSequences.push({
      foamMesh,
      foamMat,
      foamGeo,
      cellWorlds,
      centerX,
      centerZ,
      spanLen,
      age: 0,
      maxAge: 2.05,
      blastStage: 0,
      smokeTimer: 0
    });
  }

  public getCameraShakeOffset(): { x: number; y: number } {
    if (this.shakeTimeLeft <= 0) return { x: 0, y: 0 };
    const norm = Math.min(1, this.shakeTimeLeft / 0.36);
    const amp = this.shakeIntensity * Math.pow(norm, 1.4);
    return {
      x: (Math.random() - 0.5) * 2 * amp,
      y: (Math.random() - 0.5) * 2 * amp
    };
  }

  private triggerShieldDeflect(x: number, z: number): void {
    // Blue/metallic Ironclad armor deflection dome + ricochet sparks
    this.spawnRing(x, z, 0x38bdf8, 1.65, 0.78);
    this.spawnRing(x, z, 0xe2e8f0, 1.15, 0.52);

    const domeMat = new THREE.MeshBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.65,
      wireframe: false,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const dome = new THREE.Mesh(this.shieldDomeGeo, domeMat);
    dome.position.set(x, 0.14, z);
    this.root.add(dome);
    this.shieldPulses.push({ mesh: dome, age: 0, maxAge: 0.62 });

    this.impactLight.color.setHex(0x60a5fa);
    this.impactLight.position.set(x, 1.15, z);
    this.impactLightIntensity = 12;

    // Metallic ricochet sparks bouncing off the armor plating
    for (let i = 0; i < 20; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.4 + Math.random() * 2.2;
      this.spawnParticle(
        x,
        0.34,
        z,
        Math.cos(ang) * spd,
        1.8 + Math.random() * 2.4,
        Math.sin(ang) * spd,
        6.8,
        0.62,
        0.08,
        0.42 + Math.random() * 0.25,
        i % 3 === 0 ? 0xf8fafc : i % 3 === 1 ? 0x7dd3fc : 0x38bdf8
      );
    }
  }

  private triggerRepairEffect(x: number, z: number): void {
    // Dramatic 2.5s Ironclad repair sequence:
    // Emerald/gold vertical light beam + rising welding sparks fountain + 3 energy rings
    this.spawnRing(x, z, 0x34d399, 1.95, 1.05);
    this.spawnRing(x, z, 0xfbbf24, 1.35, 0.78);

    const group = new THREE.Group();
    group.position.set(x, 0.06, z);

    const outerGeo = new THREE.CylinderGeometry(0.18, 0.44, 4.4, 20, 1, true);
    const outerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x34d399).multiplyScalar(1.8),
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const outerBeam = new THREE.Mesh(outerGeo, outerMat);
    outerBeam.position.y = 2.2;
    group.add(outerBeam);

    const innerGeo = new THREE.CylinderGeometry(0.08, 0.16, 4.8, 16, 1, true);
    const innerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xfde047).multiplyScalar(2.2),
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const innerBeam = new THREE.Mesh(innerGeo, innerMat);
    innerBeam.position.y = 2.4;
    group.add(innerBeam);

    this.root.add(group);
    this.repairSequences.push({
      group,
      outerBeam,
      innerBeam,
      x,
      z,
      age: 0,
      maxAge: 2.55,
      sparkTimer: 0,
      ringStage: 0
    });

    this.impactLight.color.setHex(0x34d399);
    this.impactLight.position.set(x, 1.5, z);
    this.impactLightIntensity = 18;

    // Initial intense welding burst
    for (let i = 0; i < 32; i += 1) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 0.65 + Math.random() * 1.85;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 0.3,
        0.24,
        z + (Math.random() - 0.5) * 0.3,
        Math.cos(ang) * spd,
        2.1 + Math.random() * 2.8,
        Math.sin(ang) * spd,
        4.6,
        0.72,
        0.08,
        0.65 + Math.random() * 0.45,
        i % 3 === 0 ? 0xfef08a : i % 3 === 1 ? 0x34d399 : 0xf59e0b
      );
    }
  }

  public update(
    dtSec: number,
    ships: ReadonlyArray<PlacedShipDto | SunkShipDto>,
    revealedCells: ReadonlyArray<RevealedCellDto> = []
  ): boolean {
    let impactOccurred = false;
    const dtMs = dtSec * 1000;

    // Update turret pulse
    if (this.turretPulse) {
      this.turretPulse.elapsedMs += dtMs;
      if (this.turretPulse.elapsedMs >= this.turretPulse.durationMs) {
        this.turretPulse = null;
      }
    }

    // Decay impact PointLight & camera shake
    if (this.impactLightIntensity > 0) {
      this.impactLightIntensity = Math.max(0, this.impactLightIntensity - dtSec * 48);
      this.impactLight.intensity = this.impactLightIntensity;
    }

    // Step dedicated cinematic ship-sinking sequences (secondary hull blasts, foam carpet & clearing smoke)
    for (let i = this.sinkingSequences.length - 1; i >= 0; i -= 1) {
      const seq = this.sinkingSequences[i]!;
      seq.age += dtSec;
      const t = Math.min(1, seq.age / seq.maxAge);

      // Staggered secondary explosions along the hull at 0.14s and 0.30s
      if (seq.blastStage === 0 && seq.age >= 0.14) {
        seq.blastStage = 1;
        const c = seq.cellWorlds[0]!;
        const fbMat = new THREE.MeshBasicMaterial({
          color: 0xff8c1a,
          transparent: true,
          opacity: 0.92
        });
        const fb = new THREE.Mesh(this.fireballGeo, fbMat);
        fb.position.set(c.x, 0.28, c.z);
        fb.scale.setScalar(0.32);
        this.root.add(fb);
        this.fireballs.push({ mesh: fb, age: 0, maxAge: 0.44 });
        this.spawnRing(seq.centerX, seq.centerZ, 0xe0f2fe, Math.max(2.1, seq.spanLen * 0.78), 0.7);
      } else if (seq.blastStage === 1 && seq.age >= 0.3) {
        seq.blastStage = 2;
        const c = seq.cellWorlds[seq.cellWorlds.length - 1]!;
        const fbMat = new THREE.MeshBasicMaterial({
          color: 0xf97316,
          transparent: true,
          opacity: 0.88
        });
        const fb = new THREE.Mesh(this.fireballGeo, fbMat);
        fb.position.set(c.x, 0.24, c.z);
        fb.scale.setScalar(0.3);
        this.root.add(fb);
        this.fireballs.push({ mesh: fb, age: 0, maxAge: 0.42 });

        // Secondary splash plume as broken hull slams into the water
        const plumeMat = new THREE.MeshStandardMaterial({
          color: 0xe6f6ff,
          emissive: 0x38bdf8,
          emissiveIntensity: 0.18,
          transparent: true,
          opacity: 0.82,
          roughness: 0.32
        });
        const plume = new THREE.Mesh(this.plumeGeo, plumeMat);
        plume.position.set(seq.centerX, 0, seq.centerZ);
        this.root.add(plume);
        this.plumes.push({ mesh: plume, age: 0, maxAge: 0.68 });
      }

      // White foam/spray carpet swells during 0..0.55s, then smoothly fades out by 2.05s
      const foamRise = Math.min(1, seq.age / 0.42);
      const foamFade = seq.age < 0.65 ? 1 : Math.max(0, 1 - (seq.age - 0.65) / (seq.maxAge - 0.65));
      const foamScale = 0.68 + Math.min(1, seq.age / 0.85) * 0.42;
      seq.foamMesh.scale.set(foamScale, 1, foamScale);
      seq.foamMat.opacity = 0.56 * foamRise * foamFade;

      // Billowing dark smoke during the first 1.05s, dissipating cleanly so the wreck stays crisp
      if (seq.age < 1.05) {
        seq.smokeTimer += dtSec;
        if (seq.smokeTimer >= 0.065) {
          seq.smokeTimer = 0;
          const origin = seq.cellWorlds[Math.floor(Math.random() * seq.cellWorlds.length)]!;
          const ang = Math.random() * Math.PI * 2;
          const spd = 0.18 + Math.random() * 0.45;
          this.spawnParticle(
            origin.x + (Math.random() - 0.5) * 0.35,
            0.22,
            origin.z + (Math.random() - 0.5) * 0.35,
            Math.cos(ang) * spd,
            0.85 + Math.random() * 0.75,
            Math.sin(ang) * spd,
            -0.25,
            0.95,
            2.15,
            0.85 + Math.random() * 0.35,
            Math.random() < 0.5 ? 0x1e293b : 0x334155
          );
        }
      }

      if (t >= 1) {
        this.root.remove(seq.foamMesh);
        seq.foamGeo.dispose();
        seq.foamMat.dispose();
        this.sinkingSequences.splice(i, 1);
      }
    }

    // Step active 2.5s Ironclad repair sequences (beam pulse, staggered rings & continuous sparks)
    for (let i = this.repairSequences.length - 1; i >= 0; i -= 1) {
      const r = this.repairSequences[i]!;
      r.age += dtSec;
      const t = Math.min(1, r.age / r.maxAge);

      // Keep glowing emerald/gold light alive during the sequence
      if (t < 0.88) {
        this.impactLight.color.setHex(t % 0.3 < 0.15 ? 0x34d399 : 0xfbbf24);
        this.impactLight.position.set(r.x, 1.45, r.z);
        this.impactLightIntensity = Math.max(this.impactLightIntensity, (1 - t) * 16);
        this.impactLight.intensity = this.impactLightIntensity;
      }

      // Envelope: quick rise (0..0.12), vibrant hold (0.12..0.72), graceful fade (0.72..1.0)
      const env = t < 0.12 ? t / 0.12 : t > 0.72 ? (1 - t) / 0.28 : 1;
      const pulse = 0.92 + Math.sin(r.age * 16) * 0.12;
      r.outerBeam.scale.set(pulse * (0.85 + t * 0.35), env, pulse * (0.85 + t * 0.35));
      r.innerBeam.scale.set(0.85 + Math.cos(r.age * 22) * 0.2, env * 1.05, 0.85 + Math.cos(r.age * 22) * 0.2);
      r.outerBeam.rotation.y += dtSec * 1.8;
      (r.outerBeam.material as THREE.MeshBasicMaterial).opacity = 0.58 * env;
      (r.innerBeam.material as THREE.MeshBasicMaterial).opacity = 0.82 * env;

      // Staggered expanding energy rings at 0.7s and 1.45s
      if (r.ringStage === 0 && r.age >= 0.7) {
        r.ringStage = 1;
        this.spawnRing(r.x, r.z, 0xfbbf24, 1.85, 0.95);
        this.spawnRing(r.x, r.z, 0x34d399, 1.35, 0.7);
      } else if (r.ringStage === 1 && r.age >= 1.45) {
        r.ringStage = 2;
        this.spawnRing(r.x, r.z, 0x34d399, 2.15, 1.05);
      }

      // Continuous rising welding-sparks fountain during the first 2.15s
      if (r.age < 2.15) {
        r.sparkTimer += dtSec;
        if (r.sparkTimer >= 0.036) {
          r.sparkTimer = 0;
          for (let s = 0; s < 3; s += 1) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 0.35 + Math.random() * 1.25;
            this.spawnParticle(
              r.x + (Math.random() - 0.5) * 0.32,
              0.2 + Math.random() * 0.35,
              r.z + (Math.random() - 0.5) * 0.32,
              Math.cos(ang) * spd,
              2.0 + Math.random() * 2.5,
              Math.sin(ang) * spd,
              3.4,
              0.62,
              0.08,
              0.55 + Math.random() * 0.35,
              s === 0 ? 0xfef08a : s === 1 ? 0x34d399 : 0xf59e0b
            );
          }
        }
      }

      if (t >= 1) {
        this.root.remove(r.group);
        r.outerBeam.geometry.dispose();
        (r.outerBeam.material as THREE.Material).dispose();
        r.innerBeam.geometry.dispose();
        (r.innerBeam.material as THREE.Material).dispose();
        this.repairSequences.splice(i, 1);
      }
    }
    if (this.shakeTimeLeft > 0) {
      this.shakeTimeLeft = Math.max(0, this.shakeTimeLeft - dtSec);
    }

    // Update projectiles along parabolic arc
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i]!;
      p.elapsedMs += dtMs;
      const t = Math.min(1, p.elapsedMs / p.durationMs);

      const x = p.startX + (p.targetX - p.startX) * t;
      const z = p.startZ + (p.targetZ - p.startZ) * t;
      const y = 0.2 + Math.sin(t * Math.PI) * p.peakY;
      p.mesh.position.set(x, y, z);

      // Luminous contrail particles along trajectory
      p.trailTimer += dtSec;
      if (p.trailTimer >= 0.018) {
        p.trailTimer = 0;
        this.spawnParticle(
          x,
          y,
          z,
          (Math.random() - 0.5) * 0.15,
          0.12,
          (Math.random() - 0.5) * 0.15,
          0,
          0.52,
          0.08,
          0.26,
          t > 0.7 ? 0xfbbf24 : 0xe2e8f0
        );
      }

      if (t >= 1) {
        this.root.remove(p.mesh);
        this.inFlightCellKeys.delete(p.targetCoordKey);
        this.inFlightAddedAt.delete(p.targetCoordKey);
        this.triggerImpact(p.targetX, p.targetZ, p.result);
        this.projectiles.splice(i, 1);
        impactOccurred = true;
      }
    }

    // Safety guard: never allow any cell key to stay suppressed longer than 900ms
    if (this.inFlightCellKeys.size > 0) {
      const nowMs = performance.now();
      for (const [k, ts] of this.inFlightAddedAt.entries()) {
        if (nowMs - ts > 900) {
          this.inFlightCellKeys.delete(k);
          this.inFlightAddedAt.delete(k);
        }
      }
    }

    // Update expanding water rings
    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i]!;
      r.age += dtSec;
      const t = r.age / r.maxAge;
      if (t >= 1) {
        this.root.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 2);
      const scale = 0.15 + ease * r.maxRadius;
      r.mesh.scale.set(scale, 1, scale);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.82;
    }

    // Update 3D water splash plumes
    for (let i = this.plumes.length - 1; i >= 0; i -= 1) {
      const pl = this.plumes[i]!;
      pl.age += dtSec;
      const t = pl.age / pl.maxAge;
      if (t >= 1) {
        this.root.remove(pl.mesh);
        (pl.mesh.material as THREE.Material).dispose();
        this.plumes.splice(i, 1);
        continue;
      }
      const rise = Math.sin(t * Math.PI);
      pl.mesh.scale.set(0.65 + t * 0.75, 0.25 + rise * 1.35, 0.65 + t * 0.75);
      pl.mesh.position.y = rise * 0.52;
      (pl.mesh.material as THREE.MeshStandardMaterial).opacity = (1 - t) * 0.88;
    }

    // Update 3D fireballs
    for (let i = this.fireballs.length - 1; i >= 0; i -= 1) {
      const fb = this.fireballs[i]!;
      fb.age += dtSec;
      const t = fb.age / fb.maxAge;
      if (t >= 1) {
        this.root.remove(fb.mesh);
        (fb.mesh.material as THREE.Material).dispose();
        this.fireballs.splice(i, 1);
        continue;
      }
      const s = 0.35 + Math.sin(t * Math.PI * 0.7) * 1.45;
      fb.mesh.scale.setScalar(s);
      fb.mesh.position.y = 0.25 + t * 0.55;
      const mat = fb.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 1 - t * 1.15);
      mat.color.setHex(t < 0.35 ? 0xfef08a : t < 0.7 ? 0xf97316 : 0x7f1d1d);
    }

    // Update Ironclad shield deflection pulses
    for (let i = this.shieldPulses.length - 1; i >= 0; i -= 1) {
      const sp = this.shieldPulses[i]!;
      sp.age += dtSec;
      const t = sp.age / sp.maxAge;
      if (t >= 1) {
        this.root.remove(sp.mesh);
        (sp.mesh.material as THREE.Material).dispose();
        this.shieldPulses.splice(i, 1);
        continue;
      }
      const s = 0.65 + t * 0.9;
      sp.mesh.scale.set(s, s * 0.85, s);
      (sp.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.62;
    }

    // Continuous rising smoke & orange embers from burning wreck/hit cells
    this.wreckSmokeTimer += dtSec;
    if (this.wreckSmokeTimer >= 0.16) {
      this.wreckSmokeTimer = 0;
      const burningCoords: Coord[] = [];
      for (let i = 0; i < revealedCells.length; i += 1) {
        const rc = revealedCells[i]!;
        if (
          (rc.state === 'hit' || rc.state === 'sunk' || rc.state === 'mine_triggered') &&
          !this.inFlightCellKeys.has(coordKey(rc.coord))
        ) {
          burningCoords.push(rc.coord);
        }
      }
      if (burningCoords.length > 0) {
        const sampleCount = Math.min(3, burningCoords.length);
        for (let k = 0; k < sampleCount; k += 1) {
          const c = burningCoords[Math.floor(Math.random() * burningCoords.length)]!;
          const { x, z } = this.gridToWorld(c);
          const isEmber = Math.random() < 0.38;
          this.spawnParticle(
            x + (Math.random() - 0.5) * 0.24,
            0.28,
            z + (Math.random() - 0.5) * 0.24,
            (Math.random() - 0.5) * 0.28,
            isEmber ? 1.15 + Math.random() * 0.75 : 0.75 + Math.random() * 0.45,
            (Math.random() - 0.5) * 0.28,
            isEmber ? 0.8 : -0.18,
            isEmber ? 0.34 : 0.65,
            isEmber ? 0.08 : 1.25,
            isEmber ? 0.65 : 1.05,
            isEmber ? 0xfb923c : 0x1f2937
          );
        }
      }
    }

    // Gentle ambient rising air bubbles above sunk ships
    this.bubbleSpawnTimer += dtSec;
    if (this.bubbleSpawnTimer >= 0.22) {
      this.bubbleSpawnTimer = 0;
      for (let i = 0; i < ships.length; i += 1) {
        const s = ships[i]!;
        const isSunk = 'isSunk' in s ? s.isSunk : true;
        if (!isSunk || s.cells.length === 0) continue;
        const c = s.cells[Math.floor(Math.random() * s.cells.length)]!;
        const { x, z } = this.gridToWorld(c);
        this.spawnParticle(
          x + (Math.random() - 0.5) * 0.45,
          0.02,
          z + (Math.random() - 0.5) * 0.45,
          (Math.random() - 0.5) * 0.08,
          0.45 + Math.random() * 0.35,
          (Math.random() - 0.5) * 0.08,
          -0.15,
          0.42,
          0.12,
          0.85,
          0xdbeafe
        );
      }
    }

    // Update InstancedMesh particle ring-buffer
    let dirtyParticles = false;
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      const p = this.particleSlots[i]!;
      if (!p.active) continue;
      dirtyParticles = true;
      p.age += dtSec;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dummyObj.position.set(0, -100, 0);
        this.dummyObj.scale.setScalar(0);
        this.dummyObj.updateMatrix();
        this.particlesMesh.setMatrixAt(i, this.dummyObj.matrix);
        continue;
      }

      p.vy -= p.gravity * dtSec;
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.z += p.vz * dtSec;

      const t = p.age / p.maxAge;
      const scale = p.size + (p.endSize - p.size) * t;
      this.dummyObj.position.set(p.x, p.y, p.z);
      this.dummyObj.scale.setScalar(Math.max(0.001, scale));
      this.dummyObj.updateMatrix();
      this.particlesMesh.setMatrixAt(i, this.dummyObj.matrix);
      this.particlesMesh.setColorAt(i, p.color);
    }

    if (dirtyParticles) {
      this.particlesMesh.instanceMatrix.needsUpdate = true;
      if (this.particlesMesh.instanceColor) {
        this.particlesMesh.instanceColor.needsUpdate = true;
      }
    }

    return impactOccurred;
  }

  public clearInFlight(): void {
    this.inFlightCellKeys.clear();
    this.inFlightAddedAt.clear();
  }

  public dispose(): void {
    this.particlesMesh.geometry.dispose();
    (this.particlesMesh.material as THREE.Material).dispose();
    this.shellGeo.dispose();
    this.shellMat.dispose();
    this.ringGeo.dispose();
    this.plumeGeo.dispose();
    this.fireballGeo.dispose();
    this.shieldDomeGeo.dispose();

    for (const r of this.rings) {
      (r.mesh.material as THREE.Material).dispose();
    }
    for (const pl of this.plumes) {
      (pl.mesh.material as THREE.Material).dispose();
    }
    for (const fb of this.fireballs) {
      (fb.mesh.material as THREE.Material).dispose();
    }
    for (const sp of this.shieldPulses) {
      (sp.mesh.material as THREE.Material).dispose();
    }
    for (const rs of this.repairSequences) {
      rs.outerBeam.geometry.dispose();
      (rs.outerBeam.material as THREE.Material).dispose();
      rs.innerBeam.geometry.dispose();
      (rs.innerBeam.material as THREE.Material).dispose();
    }
    for (const seq of this.sinkingSequences) {
      this.root.remove(seq.foamMesh);
      seq.foamGeo.dispose();
      seq.foamMat.dispose();
    }
    this.sinkingSequences.length = 0;
  }
}
