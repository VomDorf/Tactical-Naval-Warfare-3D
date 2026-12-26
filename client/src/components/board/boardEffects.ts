import type { BattleRealtimeEvent, Coord, ShotResultKind } from '@schiffe/shared';
import { WIND_DIR } from './proceduralTextures.js';

export const MAX_PARTICLES = 180;

export type ParticleKind = 'spark' | 'smoke' | 'splash';

export interface Particle {
  kind: ParticleKind;
  x: number; // grid cell units (e.g. 3.5 = center of cell 3)
  y: number;
  vx: number;
  vy: number;
  size: number;
  endSize: number;
  alpha: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface ProjectileEffect {
  kind: 'projectile';
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  createdAt: number;
  durationMs: number;
  result: ShotResultKind;
  impactTriggered: boolean;
}

export interface RingEffect {
  kind:
    | 'ripple'
    | 'explosion_ring'
    | 'sonar'
    | 'sonar_jammed'
    | 'repair'
    | 'shield'
    | 'crate'
    | 'mine'
    | 'decoy';
  cx: number;
  cy: number;
  maxRadius: number;
  createdAt: number;
  durationMs: number;
  color: string;
  label?: string;
}

export interface WaterGlowEffect {
  cx: number;
  cy: number;
  maxRadius: number;
  colorCore: string;
  colorEdge: string;
  createdAt: number;
  durationMs: number;
}

export interface SplashPlumeEffect {
  cx: number;
  cy: number;
  createdAt: number;
  durationMs: number;
}

export interface RelocateTrailEffect {
  kind: 'relocate';
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  createdAt: number;
  durationMs: number;
}

export interface TurretPulseState {
  startedAt: number;
  durationMs: number;
  targetAngleRad: number;
}

export interface CanvasEffectsState {
  projectiles: ProjectileEffect[];
  rings: RingEffect[];
  waterGlows: WaterGlowEffect[];
  splashes: SplashPlumeEffect[];
  trails: RelocateTrailEffect[];
  particles: Particle[];
  turretPulse: TurretPulseState | null;
  shakeUntil: number;
  shakeIntensity: number;
  processedEventIds: Set<string>;
}

export function createEffectsState(): CanvasEffectsState {
  return {
    projectiles: [],
    rings: [],
    waterGlows: [],
    splashes: [],
    trails: [],
    particles: [],
    turretPulse: null,
    shakeUntil: 0,
    shakeIntensity: 0,
    processedEventIds: new Set<string>()
  };
}

function pushParticle(state: CanvasEffectsState, p: Particle): void {
  if (state.particles.length >= MAX_PARTICLES) {
    state.particles.shift();
  }
  state.particles.push(p);
}

function spawnParticles(
  state: CanvasEffectsState,
  kind: ParticleKind,
  cx: number,
  cy: number,
  count: number,
  colors: string[],
  speedMin: number,
  speedMax: number,
  sizeMin: number,
  sizeMax: number,
  lifeMs: number
): void {
  for (let i = 0; i < count; i += 1) {
    const angle = Math.random() * Math.PI * 2;
    const speed = speedMin + Math.random() * (speedMax - speedMin);
    const color = colors[i % colors.length] ?? '#f59e0b';
    const startSize = sizeMin + Math.random() * (sizeMax - sizeMin);
    pushParticle(state, {
      kind,
      x: cx + (Math.random() - 0.5) * 0.16,
      y: cy + (Math.random() - 0.5) * 0.16,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: startSize,
      endSize: kind === 'smoke' ? startSize * 2.5 : startSize * 0.45,
      alpha: kind === 'smoke' ? 0.65 : 1,
      color,
      life: 0,
      maxLife: lifeMs * (0.7 + Math.random() * 0.45)
    });
  }
}

function triggerImpact(
  state: CanvasEffectsState,
  cx: number,
  cy: number,
  result: ShotResultKind,
  now: number
): void {
  if (result === 'miss') {
    state.splashes.push({
      cx,
      cy,
      createdAt: now,
      durationMs: 620
    });
    state.rings.push({
      kind: 'ripple',
      cx,
      cy,
      maxRadius: 1.25,
      createdAt: now,
      durationMs: 1050,
      color: 'rgba(235, 249, 255, 0.92)'
    });
    spawnParticles(
      state,
      'splash',
      cx,
      cy,
      12,
      ['#f0f9ff', '#bae6fd', '#7dd3fc'],
      0.7,
      2.3,
      1.6,
      3.2,
      620
    );
  } else if (result === 'shield_absorbed') {
    state.waterGlows.push({
      cx,
      cy,
      maxRadius: 1.9,
      colorCore: 'rgba(125, 211, 252, 0.72)',
      colorEdge: 'rgba(56, 189, 248, 0)',
      createdAt: now,
      durationMs: 680
    });
    state.rings.push({
      kind: 'shield',
      cx,
      cy,
      maxRadius: 1.35,
      createdAt: now,
      durationMs: 780,
      color: '#38bdf8'
    });
    spawnParticles(state, 'spark', cx, cy, 14, ['#38bdf8', '#e0f2fe', '#7dd3fc'], 1.2, 3.0, 1.5, 3.0, 560);
  } else if (result === 'crate_collected') {
    state.waterGlows.push({
      cx,
      cy,
      maxRadius: 1.7,
      colorCore: 'rgba(52, 211, 153, 0.55)',
      colorEdge: 'rgba(52, 211, 153, 0)',
      createdAt: now,
      durationMs: 750
    });
    state.rings.push({
      kind: 'crate',
      cx,
      cy,
      maxRadius: 1.35,
      createdAt: now,
      durationMs: 850,
      color: '#34d399'
    });
    spawnParticles(state, 'spark', cx, cy, 16, ['#34d399', '#fbbf24', '#a7f3d0'], 1.0, 2.8, 1.8, 3.4, 700);
  } else if (result === 'mine_triggered') {
    state.waterGlows.push({
      cx,
      cy,
      maxRadius: 2.6,
      colorCore: 'rgba(253, 224, 71, 0.85)',
      colorEdge: 'rgba(239, 68, 68, 0)',
      createdAt: now,
      durationMs: 850
    });
    state.rings.push({
      kind: 'mine',
      cx,
      cy,
      maxRadius: 1.85,
      createdAt: now,
      durationMs: 950,
      color: '#f59e0b'
    });
    spawnParticles(state, 'spark', cx, cy, 18, ['#fde047', '#f97316', '#ef4444'], 1.5, 4.4, 2.0, 4.0, 740);
    spawnParticles(state, 'smoke', cx, cy, 10, ['#334155', '#475569', '#1e293b'], 0.3, 1.1, 3.5, 6.2, 1300);
    state.shakeUntil = Math.max(state.shakeUntil, now + 340);
    state.shakeIntensity = Math.max(state.shakeIntensity, 5.5);
  } else {
    // hit or sunk
    const isSunk = result === 'sunk';
    state.waterGlows.push({
      cx,
      cy,
      maxRadius: isSunk ? 3.2 : 2.3,
      colorCore: isSunk ? 'rgba(255, 236, 179, 0.92)' : 'rgba(253, 186, 116, 0.82)',
      colorEdge: 'rgba(234, 88, 12, 0)',
      createdAt: now,
      durationMs: isSunk ? 980 : 720
    });
    state.rings.push({
      kind: 'explosion_ring',
      cx,
      cy,
      maxRadius: isSunk ? 2.25 : 1.45,
      createdAt: now,
      durationMs: isSunk ? 1050 : 760,
      color: isSunk ? '#f97316' : '#fb923c'
    });
    // Bright sparks & fireball core
    spawnParticles(
      state,
      'spark',
      cx,
      cy,
      isSunk ? 24 : 15,
      ['#fef08a', '#f97316', '#ef4444', '#fbbf24'],
      1.3,
      isSunk ? 4.8 : 3.5,
      1.8,
      isSunk ? 4.5 : 3.4,
      isSunk ? 820 : 620
    );
    // Drifting dark explosion smoke (follows WIND_DIR)
    spawnParticles(
      state,
      'smoke',
      cx,
      cy,
      isSunk ? 14 : 8,
      ['#1e293b', '#334155', '#475569'],
      0.25,
      0.95,
      3.5,
      isSunk ? 7.2 : 5.5,
      isSunk ? 1650 : 1200
    );
    state.shakeUntil = Math.max(state.shakeUntil, now + (isSunk ? 440 : 250));
    state.shakeIntensity = Math.max(state.shakeIntensity, isSunk ? 6.8 : 4.0);
  }
}

function addBallisticShot(
  state: CanvasEffectsState,
  coord: Coord,
  result: ShotResultKind,
  boardWidth: number,
  boardHeight: number,
  now: number,
  delayMs = 0
): void {
  const fromLeft = coord.x >= boardWidth / 2;
  state.projectiles.push({
    kind: 'projectile',
    startX: fromLeft ? -0.7 : boardWidth + 0.7,
    startY: Math.max(0, Math.min(boardHeight, coord.y - 2.0)),
    targetX: coord.x + 0.5,
    targetY: coord.y + 0.5,
    createdAt: now + delayMs,
    durationMs: 280,
    result,
    impactTriggered: false
  });
}

export function ingestBattleEventForBoard(
  state: CanvasEffectsState,
  eventId: string,
  event: BattleRealtimeEvent,
  boardOwnerId: string | undefined,
  boardWidth: number,
  boardHeight: number,
  now: number
): void {
  if (!boardOwnerId || state.processedEventIds.has(eventId)) {
    return;
  }
  state.processedEventIds.add(eventId);
  if (state.processedEventIds.size > 120) {
    const first = state.processedEventIds.values().next().value;
    if (first) state.processedEventIds.delete(first);
  }

  // Trigger turret swivel + muzzle flash on the attacker's own board when firing
  const firingInfo =
    event.type === 'shot_fired'
      ? { shooterId: event.attackerId, targetCoord: event.coord }
      : event.type === 'cross_salvo'
        ? { shooterId: event.casterId, targetCoord: event.center }
        : null;
  if (firingInfo && firingInfo.shooterId === boardOwnerId) {
    const { targetCoord } = firingInfo;
    const angle = Math.atan2(
      targetCoord.y - boardHeight * 0.5,
      targetCoord.x - boardWidth * 0.5 + boardWidth * 0.65
    );
    state.turretPulse = {
      startedAt: now,
      durationMs: 780,
      targetAngleRad: angle
    };
  }

  switch (event.type) {
    case 'shot_fired': {
      if (event.targetPlayerId !== boardOwnerId) return;
      addBallisticShot(state, event.coord, event.result, boardWidth, boardHeight, now);
      break;
    }
    case 'cross_salvo': {
      if (event.targetPlayerId !== boardOwnerId) return;
      event.impacts.forEach((imp, idx) => {
        addBallisticShot(state, imp.coord, imp.result, boardWidth, boardHeight, now, idx * 60);
      });
      break;
    }
    case 'sonar_scan': {
      if (event.targetPlayerId !== boardOwnerId) return;
      state.rings.push({
        kind: event.jammed ? 'sonar_jammed' : 'sonar',
        cx: event.center.x + 0.5,
        cy: event.center.y + 0.5,
        maxRadius: event.radius + 1.25,
        createdAt: now,
        durationMs: 1450,
        color: event.jammed ? '#f59e0b' : '#22d3ee',
        label: event.jammed
          ? 'ECM JAMMED'
          : event.detectedSegments !== null
            ? `${event.detectedSegments} KONTAKTE`
            : undefined
      });
      break;
    }
    case 'sonar_jammed': {
      if (event.targetPlayerId !== boardOwnerId) return;
      state.rings.push({
        kind: 'sonar_jammed',
        cx: event.center.x + 0.5,
        cy: event.center.y + 0.5,
        maxRadius: event.radius + 1.15,
        createdAt: now,
        durationMs: 1300,
        color: '#f59e0b',
        label: 'ECM STÖRUNG'
      });
      break;
    }
    case 'ship_repaired': {
      if (event.boardOwnerId !== boardOwnerId || !event.coord) return;
      state.rings.push({
        kind: 'repair',
        cx: event.coord.x + 0.5,
        cy: event.coord.y + 0.5,
        maxRadius: 1.4,
        createdAt: now,
        durationMs: 1100,
        color: '#22c55e'
      });
      spawnParticles(
        state,
        'spark',
        event.coord.x + 0.5,
        event.coord.y + 0.5,
        14,
        ['#22c55e', '#86efac', '#38bdf8'],
        0.7,
        2.0,
        1.8,
        3.2,
        850
      );
      break;
    }
    case 'shield_absorbed': {
      if (event.boardOwnerId !== boardOwnerId) return;
      triggerImpact(state, event.coord.x + 0.5, event.coord.y + 0.5, 'shield_absorbed', now);
      break;
    }
    case 'ship_relocated': {
      if (event.boardOwnerId !== boardOwnerId || !event.fromOrigin || !event.toOrigin) return;
      state.trails.push({
        kind: 'relocate',
        fromX: event.fromOrigin.x + 0.5,
        fromY: event.fromOrigin.y + 0.5,
        toX: event.toOrigin.x + 0.5,
        toY: event.toOrigin.y + 0.5,
        createdAt: now,
        durationMs: 1100
      });
      break;
    }
    case 'decoy_triggered': {
      if (event.boardOwnerId !== boardOwnerId) return;
      state.rings.push({
        kind: 'decoy',
        cx: event.coord.x + 0.5,
        cy: event.coord.y + 0.5,
        maxRadius: 1.5,
        createdAt: now,
        durationMs: 1100,
        color: '#c084fc',
        label: event.revealedAsDecoy ? 'KÖDERBOJE' : undefined
      });
      break;
    }
    case 'mine_triggered': {
      if (event.boardOwnerId !== boardOwnerId) return;
      triggerImpact(state, event.coord.x + 0.5, event.coord.y + 0.5, 'mine_triggered', now);
      break;
    }
    case 'crate_collected': {
      if (event.boardOwnerId !== boardOwnerId) return;
      triggerImpact(state, event.coord.x + 0.5, event.coord.y + 0.5, 'crate_collected', now);
      break;
    }
    case 'storm_updated': {
      if (event.boardOwnerId !== boardOwnerId) return;
      for (const dmg of event.damagedCells) {
        triggerImpact(
          state,
          dmg.coord.x + 0.5,
          dmg.coord.y + 0.5,
          dmg.sunkShip ? 'sunk' : 'hit',
          now
        );
      }
      break;
    }
    default:
      break;
  }
}

export function stepEffects(state: CanvasEffectsState, now: number, dtMs: number): void {
  const dtSec = Math.min(0.05, dtMs / 1000);

  // Turret pulse expiry
  if (state.turretPulse && now - state.turretPulse.startedAt >= state.turretPulse.durationMs) {
    state.turretPulse = null;
  }

  // Projectiles
  for (let i = state.projectiles.length - 1; i >= 0; i -= 1) {
    const p = state.projectiles[i]!;
    if (now < p.createdAt) continue;
    const t = (now - p.createdAt) / p.durationMs;
    if (t >= 1) {
      if (!p.impactTriggered) {
        p.impactTriggered = true;
        triggerImpact(state, p.targetX, p.targetY, p.result, now);
      }
      state.projectiles.splice(i, 1);
    }
  }

  // Rings
  for (let i = state.rings.length - 1; i >= 0; i -= 1) {
    const r = state.rings[i]!;
    if (now - r.createdAt >= r.durationMs) {
      state.rings.splice(i, 1);
    }
  }

  // Water glows
  for (let i = state.waterGlows.length - 1; i >= 0; i -= 1) {
    const g = state.waterGlows[i]!;
    if (now - g.createdAt >= g.durationMs) {
      state.waterGlows.splice(i, 1);
    }
  }

  // Splash plumes
  for (let i = state.splashes.length - 1; i >= 0; i -= 1) {
    const sp = state.splashes[i]!;
    if (now - sp.createdAt >= sp.durationMs) {
      state.splashes.splice(i, 1);
    }
  }

  // Trails
  for (let i = state.trails.length - 1; i >= 0; i -= 1) {
    const tr = state.trails[i]!;
    if (now - tr.createdAt >= tr.durationMs) {
      state.trails.splice(i, 1);
    }
  }

  // Particles (smoke drifts with global WIND_DIR)
  for (let i = state.particles.length - 1; i >= 0; i -= 1) {
    const pt = state.particles[i]!;
    pt.life += dtMs;
    if (pt.life >= pt.maxLife) {
      state.particles.splice(i, 1);
      continue;
    }
    const progress = pt.life / pt.maxLife;
    if (pt.kind === 'smoke') {
      pt.x += (pt.vx + WIND_DIR.x * 1.15) * dtSec;
      pt.y += (pt.vy + WIND_DIR.y * 1.15) * dtSec;
      pt.vx *= 0.96;
      pt.vy *= 0.96;
      pt.alpha = Math.max(0, 0.58 * (1 - progress));
    } else if (pt.kind === 'splash') {
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.vy += 3.2 * dtSec;
      pt.alpha = Math.max(0, 0.92 * (1 - progress));
    } else {
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.vx *= 0.93;
      pt.vy *= 0.93;
      pt.alpha = Math.max(0, 1 - progress);
    }
  }
}
