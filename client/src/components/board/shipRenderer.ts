import type { PlacedShipDto, SunkShipDto } from '@schiffe/shared';
import type { ArenaTheme } from '../../themes/arenaThemes.js';
import { getProceduralTextures, SHADOW_DIR } from './proceduralTextures.js';

export interface TurretFiringState {
  /** World-space angle in radians toward target */
  targetAngleRad: number;
  /** 0..1 intensity of muzzle flash */
  muzzleFlash: number;
  /** 0..1 blend toward targetAngleRad */
  aimWeight: number;
}

let steelPatternCache: { ctx: CanvasRenderingContext2D; pattern: CanvasPattern | null } | null =
  null;

function getSteelPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (steelPatternCache && steelPatternCache.ctx === ctx) {
    return steelPatternCache.pattern;
  }
  const { steelCanvas } = getProceduralTextures();
  const pattern = ctx.createPattern(steelCanvas, 'repeat');
  steelPatternCache = { ctx, pattern };
  return pattern;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function traceHullPath(
  ctx: CanvasRenderingContext2D,
  shipClass: string,
  halfL: number,
  halfB: number
): void {
  ctx.beginPath();
  if (shipClass === 'CVN') {
    // Angled modern supercarrier flight deck
    ctx.moveTo(-halfL, -halfB * 0.72);
    ctx.lineTo(-halfL * 0.76, -halfB * 0.96);
    ctx.lineTo(halfL * 0.68, -halfB * 0.96);
    ctx.lineTo(halfL * 0.94, -halfB * 0.52);
    ctx.lineTo(halfL, -halfB * 0.34);
    ctx.lineTo(halfL, halfB * 0.38);
    ctx.lineTo(halfL * 0.84, halfB * 0.86);
    ctx.lineTo(-halfL * 0.78, halfB * 0.88);
    ctx.lineTo(-halfL, halfB * 0.66);
    ctx.closePath();
  } else if (shipClass === 'SSN') {
    // Sleek teardrop submarine hull
    ctx.moveTo(-halfL, 0);
    ctx.bezierCurveTo(
      -halfL * 0.96,
      -halfB * 0.66,
      halfL * 0.45,
      -halfB * 0.72,
      halfL,
      0
    );
    ctx.bezierCurveTo(
      halfL * 0.45,
      halfB * 0.72,
      -halfL * 0.96,
      halfB * 0.66,
      -halfL,
      0
    );
    ctx.closePath();
  } else if (shipClass === 'BB') {
    // Broad armored battleship hull
    ctx.moveTo(-halfL * 0.92, -halfB * 0.68);
    ctx.lineTo(-halfL * 0.4, -halfB * 0.86);
    ctx.lineTo(halfL * 0.35, -halfB * 0.86);
    ctx.quadraticCurveTo(halfL * 0.82, -halfB * 0.64, halfL, 0);
    ctx.quadraticCurveTo(halfL * 0.82, halfB * 0.64, halfL * 0.35, halfB * 0.86);
    ctx.lineTo(-halfL * 0.4, halfB * 0.86);
    ctx.lineTo(-halfL * 0.92, halfB * 0.68);
    ctx.quadraticCurveTo(-halfL * 1.02, 0, -halfL * 0.92, -halfB * 0.68);
    ctx.closePath();
  } else if (shipClass === 'DDG') {
    // Sharp stealth destroyer bow
    ctx.moveTo(-halfL * 0.94, -halfB * 0.62);
    ctx.lineTo(halfL * 0.28, -halfB * 0.74);
    ctx.lineTo(halfL, 0);
    ctx.lineTo(halfL * 0.28, halfB * 0.74);
    ctx.lineTo(-halfL * 0.94, halfB * 0.62);
    ctx.lineTo(-halfL, halfB * 0.36);
    ctx.lineTo(-halfL, -halfB * 0.36);
    ctx.closePath();
  } else {
    // Cruiser (CG) balanced warship hull
    ctx.moveTo(-halfL * 0.94, -halfB * 0.64);
    ctx.lineTo(halfL * 0.34, -halfB * 0.78);
    ctx.quadraticCurveTo(halfL * 0.82, -halfB * 0.5, halfL, 0);
    ctx.quadraticCurveTo(halfL * 0.82, halfB * 0.5, halfL * 0.34, halfB * 0.78);
    ctx.lineTo(-halfL * 0.94, halfB * 0.64);
    ctx.quadraticCurveTo(-halfL * 1.02, 0, -halfL * 0.94, -halfB * 0.64);
    ctx.closePath();
  }
}

function drawTurret(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  barrelCount: 1 | 2 | 3,
  localAngle: number,
  muzzleFlash: number,
  isSunk: boolean,
  shadowLocalX: number,
  shadowLocalY: number
): void {
  ctx.save();
  ctx.translate(x, y);

  // Cast shadow
  ctx.fillStyle = 'rgba(4, 12, 24, 0.45)';
  ctx.beginPath();
  ctx.arc(shadowLocalX * 0.7, shadowLocalY * 0.7, radius * 1.08, 0, Math.PI * 2);
  ctx.fill();

  ctx.rotate(localAngle);

  const barrelLen = radius * (barrelCount === 3 ? 2.15 : 1.9);
  const spread = radius * 0.34;
  const offsets =
    barrelCount === 1 ? [0] : barrelCount === 2 ? [-spread, spread] : [-spread * 1.25, 0, spread * 1.25];

  // Gun barrels
  ctx.strokeStyle = isSunk ? '#3a424c' : '#2a3747';
  ctx.lineWidth = Math.max(1.3, radius * 0.28);
  ctx.lineCap = 'round';
  for (const oy of offsets) {
    ctx.beginPath();
    ctx.moveTo(radius * 0.35, oy);
    ctx.lineTo(barrelLen, oy);
    ctx.stroke();

    // Barrel top specular highlight
    if (!isSunk) {
      ctx.strokeStyle = 'rgba(218, 232, 245, 0.45)';
      ctx.lineWidth = Math.max(0.6, radius * 0.1);
      ctx.beginPath();
      ctx.moveTo(radius * 0.4, oy - 0.5);
      ctx.lineTo(barrelLen * 0.92, oy - 0.5);
      ctx.stroke();
      ctx.strokeStyle = '#2a3747';
      ctx.lineWidth = Math.max(1.3, radius * 0.28);
    }
  }

  // Muzzle flash
  if (muzzleFlash > 0.04 && !isSunk) {
    ctx.save();
    ctx.globalAlpha = muzzleFlash;
    const fx = barrelLen + radius * 0.5;
    const flashGrad = ctx.createRadialGradient(fx, 0, 0, fx, 0, radius * 2.2);
    flashGrad.addColorStop(0, '#ffffff');
    flashGrad.addColorStop(0.32, '#fde047');
    flashGrad.addColorStop(0.7, 'rgba(249, 115, 22, 0.65)');
    flashGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = flashGrad;
    ctx.beginPath();
    ctx.arc(fx, 0, radius * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Armored turret housing
  const tGrad = ctx.createLinearGradient(-radius, -radius, radius, radius);
  tGrad.addColorStop(0, isSunk ? '#4b5563' : '#9aa9b8');
  tGrad.addColorStop(0.55, isSunk ? '#313842' : '#5e6f82');
  tGrad.addColorStop(1, isSunk ? '#1f252e' : '#354354');
  ctx.fillStyle = tGrad;
  drawRoundedRectPath(ctx, -radius * 1.05, -radius * 0.88, radius * 1.95, radius * 1.76, radius * 0.45);
  ctx.fill();
  ctx.strokeStyle = isSunk ? '#1e242c' : 'rgba(226, 238, 248, 0.42)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.restore();
}

function drawRotatingRadar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  now: number,
  phase: number,
  isSunk: boolean
): void {
  if (isSunk) return;
  const angle = now * 0.0024 + phase * Math.PI * 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.strokeStyle = 'rgba(226, 240, 252, 0.85)';
  ctx.lineWidth = Math.max(1.1, radius * 0.28);
  ctx.beginPath();
  ctx.moveTo(-radius, 0);
  ctx.lineTo(radius, 0);
  ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.2, radius * 0.28), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHelipad(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  isSunk: boolean
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = isSunk ? 'rgba(20, 24, 30, 0.5)' : 'rgba(28, 38, 50, 0.65)';
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = isSunk ? 'rgba(148, 163, 184, 0.25)' : 'rgba(250, 204, 21, 0.72)';
  ctx.lineWidth = Math.max(0.8, radius * 0.14);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.84, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp 'H' marking
  const h = radius * 0.44;
  const w = radius * 0.34;
  ctx.strokeStyle = isSunk ? 'rgba(203, 213, 225, 0.25)' : 'rgba(241, 245, 249, 0.85)';
  ctx.lineWidth = Math.max(0.9, radius * 0.16);
  ctx.beginPath();
  ctx.moveTo(-w, -h);
  ctx.lineTo(-w, h);
  ctx.moveTo(w, -h);
  ctx.lineTo(w, h);
  ctx.moveTo(-w, 0);
  ctx.lineTo(w, 0);
  ctx.stroke();
  ctx.restore();
}

export function drawRealisticShip(
  ctx: CanvasRenderingContext2D,
  ship: PlacedShipDto | SunkShipDto,
  originX: number,
  originY: number,
  cellSize: number,
  theme: ArenaTheme,
  isFlagshipShielded: boolean,
  isJamming: boolean,
  now: number,
  turretState?: TurretFiringState
): void {
  const isSunk = 'isSunk' in ship ? ship.isSunk : true;
  const horiz = ship.orientation === 'H';
  const px = originX + ship.origin.x * cellSize;
  const py = originY + ship.origin.y * cellSize;
  const spanX = (horiz ? ship.length : 1) * cellSize;
  const spanY = (horiz ? 1 : ship.length) * cellSize;

  const seed = hashString(`${ship.templateId}_${ship.origin.x}_${ship.origin.y}`);
  const bobPhase = now * 0.0018 + seed * Math.PI * 2;
  const bobOffset = isSunk ? 0 : Math.sin(bobPhase) * Math.min(1.35, cellSize * 0.032);
  const rollAngle = isSunk
    ? (seed > 0.5 ? 1 : -1) * 0.045
    : Math.sin(bobPhase * 0.75 + 1.1) * 0.011;

  const cx = px + spanX / 2 + (horiz ? 0 : bobOffset * 0.6);
  const cy = py + spanY / 2 + (horiz ? bobOffset : 0);

  const len = ship.length * cellSize;
  const beam = cellSize * (ship.shipClass === 'CVN' ? 0.78 : ship.shipClass === 'BB' ? 0.72 : 0.64);
  const halfL = len / 2 - cellSize * 0.06;
  const halfB = beam / 2;

  // Compute shadow direction in ship-local coordinates (keeping global top-left sun consistent)
  const shipRot = horiz ? 0 : Math.PI / 2;
  const cosR = Math.cos(-shipRot);
  const sinR = Math.sin(-shipRot);
  const shadowMag = Math.max(3, cellSize * (isSunk ? 0.06 : 0.14));
  const shadowLocalX = (SHADOW_DIR.x * cosR - SHADOW_DIR.y * sinR) * shadowMag;
  const shadowLocalY = (SHADOW_DIR.x * sinR + SHADOW_DIR.y * cosR) * shadowMag;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(shipRot + rollAngle);

  // 1. Sunk Oil Slick & Underwater Bubbles
  if (isSunk) {
    ctx.save();
    const oilGrad = ctx.createRadialGradient(0, 0, halfB * 0.4, 0, 0, halfL * 1.18);
    oilGrad.addColorStop(0, 'rgba(12, 16, 26, 0.58)');
    oilGrad.addColorStop(0.55, 'rgba(30, 26, 46, 0.34)');
    oilGrad.addColorStop(0.82, 'rgba(20, 62, 72, 0.16)');
    oilGrad.addColorStop(1, 'rgba(10, 18, 28, 0)');
    ctx.fillStyle = oilGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, halfL * 1.2, halfB * 1.65, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // 2. Subtle Waterline Foam & Bow/Stern Wake Lines
    const foamPulse = 0.55 + 0.3 * Math.sin(now * 0.0028 + seed * 6);
    ctx.save();
    ctx.strokeStyle = theme.foamColor;
    ctx.globalAlpha = 0.28 * foamPulse;
    ctx.lineWidth = Math.max(1.5, cellSize * 0.065);
    traceHullPath(ctx, ship.shipClass, halfL + cellSize * 0.05, halfB + cellSize * 0.05);
    ctx.stroke();

    // Subtle stern wake ribbons
    ctx.globalAlpha = 0.22 * foamPulse;
    ctx.lineWidth = Math.max(1, cellSize * 0.035);
    const wakeLen = cellSize * 0.36;
    ctx.beginPath();
    ctx.moveTo(-halfL, -halfB * 0.35);
    ctx.lineTo(-halfL - wakeLen, -halfB * 0.55);
    ctx.moveTo(-halfL, halfB * 0.35);
    ctx.lineTo(-halfL - wakeLen, halfB * 0.55);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Aegis ECM Jamming Aura
  if (isJamming && !isSunk) {
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.004);
    ctx.save();
    ctx.strokeStyle = `rgba(52, 211, 153, ${0.22 + pulse * 0.22})`;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, cellSize * 2.15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 4. Ironclad Flagship Shield Aura
  if (isFlagshipShielded && !isSunk) {
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.005);
    ctx.save();
    ctx.strokeStyle = `rgba(56, 189, 248, ${0.58 + pulse * 0.32})`;
    ctx.fillStyle = `rgba(56, 189, 248, ${0.08 + pulse * 0.06})`;
    ctx.lineWidth = 2;
    drawRoundedRectPath(
      ctx,
      -halfL - 5,
      -halfB - 5,
      halfL * 2 + 10,
      halfB * 2 + 10,
      halfB + 5
    );
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 5. Soft Cast Shadow + Hard Contact Shadow (unified top-left sun)
  ctx.save();
  ctx.translate(shadowLocalX, shadowLocalY);
  traceHullPath(ctx, ship.shipClass, halfL, halfB);
  ctx.fillStyle = isSunk ? 'rgba(2, 8, 16, 0.25)' : 'rgba(2, 10, 22, 0.38)';
  ctx.fill();
  ctx.restore();

  if (!isSunk) {
    ctx.save();
    ctx.translate(shadowLocalX * 0.32, shadowLocalY * 0.32);
    traceHullPath(ctx, ship.shipClass, halfL, halfB);
    ctx.fillStyle = 'rgba(2, 8, 18, 0.48)';
    ctx.fill();
    ctx.restore();
  }

  // 6. Main Hull Body + Directional Naval Steel Shading + Brushed Steel Texture
  ctx.save();
  if (isSunk) {
    ctx.globalAlpha = 0.72;
  }
  traceHullPath(ctx, ship.shipClass, halfL, halfB);

  const hullGrad = ctx.createLinearGradient(
    -shadowLocalX * 2.2,
    -shadowLocalY * 2.2,
    shadowLocalX * 2.2,
    shadowLocalY * 2.2
  );
  if (isSunk) {
    hullGrad.addColorStop(0, '#363c46');
    hullGrad.addColorStop(0.55, '#222730');
    hullGrad.addColorStop(1, '#12161d');
  } else if (ship.shipClass === 'SSN') {
    hullGrad.addColorStop(0, '#4f5d6b');
    hullGrad.addColorStop(0.45, '#2b3440');
    hullGrad.addColorStop(1, '#151b24');
  } else {
    hullGrad.addColorStop(0, '#93a4b6');
    hullGrad.addColorStop(0.42, '#627386');
    hullGrad.addColorStop(0.82, '#3d4c5d');
    hullGrad.addColorStop(1, '#283443');
  }
  ctx.fillStyle = hullGrad;
  ctx.fill();

  // Clip brushed steel texture + ambient theme tint inside hull
  ctx.save();
  ctx.clip();
  const steelPat = getSteelPattern(ctx);
  if (steelPat) {
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = isSunk ? 0.14 : 0.28;
    ctx.fillStyle = steelPat;
    ctx.fillRect(-halfL - 4, -halfB - 4, halfL * 2 + 8, halfB * 2 + 8);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  // Ambient sunlight rim from top-left
  const rimGrad = ctx.createLinearGradient(-halfL, -halfB, halfL * 0.4, halfB);
  rimGrad.addColorStop(0, theme.shipTintLight);
  rimGrad.addColorStop(0.5, 'rgba(0,0,0,0)');
  rimGrad.addColorStop(1, theme.shipTintDark);
  ctx.fillStyle = rimGrad;
  ctx.fillRect(-halfL - 2, -halfB - 2, halfL * 2 + 4, halfB * 2 + 4);
  ctx.restore();

  // Crisp hull gunwale bevel
  traceHullPath(ctx, ship.shipClass, halfL, halfB);
  ctx.lineWidth = Math.max(1.1, cellSize * 0.04);
  ctx.strokeStyle = isSunk ? 'rgba(148, 163, 184, 0.25)' : 'rgba(218, 232, 245, 0.42)';
  ctx.stroke();

  // 7. Class-Specific Deck Details, Superstructures, Helipads, Radars & Turrets
  const turretLocalAngle =
    turretState && turretState.aimWeight > 0.01
      ? (turretState.targetAngleRad - shipRot) * turretState.aimWeight
      : 0;
  const flash = turretState?.muzzleFlash ?? 0;

  if (ship.shipClass === 'CVN') {
    // Dark non-skid flight deck inset
    ctx.fillStyle = isSunk ? '#1d2128' : '#3a4450';
    traceHullPath(ctx, 'CVN', halfL * 0.94, halfB * 0.88);
    ctx.fill();

    // Angled landing strip & catapult lines
    ctx.strokeStyle = isSunk ? 'rgba(203, 213, 225, 0.2)' : 'rgba(241, 245, 249, 0.65)';
    ctx.lineWidth = Math.max(0.9, cellSize * 0.032);
    ctx.setLineDash([cellSize * 0.14, cellSize * 0.1]);
    ctx.beginPath();
    ctx.moveTo(-halfL * 0.82, halfB * 0.16);
    ctx.lineTo(halfL * 0.64, -halfB * 0.42);
    ctx.stroke();
    ctx.setLineDash([]);

    // Yellow runway edge / safety stripe
    ctx.strokeStyle = isSunk ? 'rgba(180, 150, 90, 0.2)' : 'rgba(250, 204, 21, 0.65)';
    ctx.lineWidth = Math.max(0.8, cellSize * 0.024);
    ctx.beginPath();
    ctx.moveTo(-halfL * 0.74, -halfB * 0.56);
    ctx.lineTo(halfL * 0.82, -halfB * 0.56);
    ctx.stroke();

    // Arresting wires near stern
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.lineWidth = 0.8;
    for (let w = 0; w < 3; w += 1) {
      const wx = -halfL * (0.64 - w * 0.09);
      ctx.beginPath();
      ctx.moveTo(wx, -halfB * 0.35);
      ctx.lineTo(wx, halfB * 0.45);
      ctx.stroke();
    }

    // Starboard control island with shadow
    const ix = -halfL * 0.08;
    const iy = halfB * 0.26;
    const iw = cellSize * 0.68;
    const ih = halfB * 0.52;
    ctx.fillStyle = 'rgba(4, 10, 20, 0.45)';
    drawRoundedRectPath(ctx, ix + shadowLocalX * 0.6, iy + shadowLocalY * 0.6, iw, ih, 2.5);
    ctx.fill();

    const islGrad = ctx.createLinearGradient(ix, iy, ix + iw, iy + ih);
    islGrad.addColorStop(0, isSunk ? '#3e4652' : '#96a8ba');
    islGrad.addColorStop(1, isSunk ? '#222832' : '#4a5a6c');
    ctx.fillStyle = islGrad;
    drawRoundedRectPath(ctx, ix, iy, iw, ih, 2.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 238, 248, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    drawRotatingRadar(ctx, ix + iw * 0.55, iy + ih * 0.45, cellSize * 0.12, now, seed, isSunk);

    // Muzzle flash / CIWS flash if firing
    if (flash > 0.05 && !isSunk) {
      drawTurret(ctx, halfL * 0.72, halfB * 0.2, cellSize * 0.1, 1, turretLocalAngle, flash, isSunk, shadowLocalX, shadowLocalY);
    }
  } else if (ship.shipClass === 'SSN') {
    // Cylindrical specular highlight ridge along submarine spine
    const spineGrad = ctx.createLinearGradient(0, -halfB * 0.55, 0, halfB * 0.55);
    spineGrad.addColorStop(0, 'rgba(200, 224, 245, 0.24)');
    spineGrad.addColorStop(0.4, 'rgba(200, 224, 245, 0.05)');
    spineGrad.addColorStop(1, 'rgba(5, 10, 18, 0.35)');
    ctx.fillStyle = spineGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, halfL * 0.84, halfB * 0.48, 0, 0, Math.PI * 2);
    ctx.fill();

    // Conning tower (sail) with dive planes & shadow
    const sx = halfL * 0.08;
    const sw = cellSize * 0.54;
    const sh = halfB * 0.46;
    ctx.fillStyle = 'rgba(2, 8, 16, 0.5)';
    drawRoundedRectPath(ctx, sx - sw / 2 + shadowLocalX * 0.6, -sh / 2 + shadowLocalY * 0.6, sw, sh, sh * 0.45);
    ctx.fill();

    // Fairwater dive planes
    ctx.fillStyle = isSunk ? '#252b34' : '#3a4654';
    ctx.fillRect(sx - sw * 0.05, -halfB * 0.72, sw * 0.24, halfB * 1.44);

    ctx.fillStyle = isSunk ? '#343c47' : '#586778';
    drawRoundedRectPath(ctx, sx - sw / 2, -sh / 2, sw, sh, sh * 0.45);
    ctx.fill();
    ctx.strokeStyle = 'rgba(210, 228, 245, 0.35)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Stern rudder fin
    ctx.fillStyle = isSunk ? '#1c222b' : '#2d3744';
    ctx.fillRect(-halfL * 0.92, -halfB * 0.58, cellSize * 0.12, halfB * 1.16);
  } else {
    // BB, CG, DDG Surface Warships
    // Inner main deck plate
    ctx.fillStyle = isSunk ? '#232933' : '#4a5a6c';
    traceHullPath(ctx, ship.shipClass, halfL * 0.88, halfB * 0.76);
    ctx.fill();

    // Superstructure block (two tiers with cast shadow)
    const supX = -halfL * 0.24;
    const supW = len * (ship.shipClass === 'BB' ? 0.34 : 0.3);
    const supH = halfB * 0.92;

    ctx.fillStyle = 'rgba(4, 10, 20, 0.45)';
    drawRoundedRectPath(
      ctx,
      supX + shadowLocalX * 0.7,
      -supH / 2 + shadowLocalY * 0.7,
      supW,
      supH,
      3
    );
    ctx.fill();

    const supGrad = ctx.createLinearGradient(supX, -supH / 2, supX + supW, supH / 2);
    supGrad.addColorStop(0, isSunk ? '#454e5a' : '#a4b5c6');
    supGrad.addColorStop(1, isSunk ? '#232933' : '#4f6073');
    ctx.fillStyle = supGrad;
    drawRoundedRectPath(ctx, supX, -supH / 2, supW, supH, 3);
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 238, 248, 0.38)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Upper bridge tier
    const bridgeW = supW * 0.52;
    const bridgeH = supH * 0.62;
    ctx.fillStyle = isSunk ? '#2e3540' : '#bccbd9';
    drawRoundedRectPath(ctx, supX + supW * 0.34, -bridgeH / 2, bridgeW, bridgeH, 2);
    ctx.fill();

    // Rotating mini radar mast
    drawRotatingRadar(
      ctx,
      supX + supW * 0.58,
      0,
      cellSize * 0.13,
      now,
      seed,
      isSunk
    );

    // Aft helipad on BB, CG, DDG
    const heliX = -halfL * (ship.shipClass === 'BB' ? 0.74 : 0.68);
    drawHelipad(ctx, heliX, 0, Math.min(halfB * 0.52, cellSize * 0.22), isSunk);

    // Gun turrets (rotate toward target on fire!)
    const turretR = Math.max(2.6, cellSize * (ship.shipClass === 'BB' ? 0.15 : 0.125));
    if (ship.shipClass === 'BB') {
      drawTurret(ctx, halfL * 0.54, 0, turretR, 3, turretLocalAngle, flash, isSunk, shadowLocalX, shadowLocalY);
      drawTurret(ctx, halfL * 0.26, 0, turretR * 0.92, 2, turretLocalAngle, flash * 0.85, isSunk, shadowLocalX, shadowLocalY);
      drawTurret(ctx, -halfL * 0.44, 0, turretR * 0.95, 2, Math.PI + turretLocalAngle, flash * 0.7, isSunk, shadowLocalX, shadowLocalY);
    } else if (ship.shipClass === 'CG') {
      drawTurret(ctx, halfL * 0.48, 0, turretR, 2, turretLocalAngle, flash, isSunk, shadowLocalX, shadowLocalY);
      drawTurret(ctx, -halfL * 0.4, 0, turretR * 0.88, 1, Math.PI + turretLocalAngle, flash * 0.7, isSunk, shadowLocalX, shadowLocalY);
    } else {
      drawTurret(ctx, halfL * 0.44, 0, turretR, 1, turretLocalAngle, flash, isSunk, shadowLocalX, shadowLocalY);
    }
  }

  // 8. Sunk Underwater Tint + Rising Bubbles
  if (isSunk) {
    ctx.save();
    traceHullPath(ctx, ship.shipClass, halfL, halfB);
    ctx.fillStyle = 'rgba(8, 36, 62, 0.34)';
    ctx.fill();

    // Subtle animated rising air bubbles
    for (let b = 0; b < 4; b += 1) {
      const cycle = (now * 0.00055 + seed + b * 0.27) % 1;
      const bx = (b - 1.5) * halfL * 0.42;
      const by = (0.3 - cycle * 0.75) * halfB;
      ctx.strokeStyle = `rgba(218, 242, 255, ${(1 - cycle) * 0.55})`;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(bx, by, 1.5 + cycle * 2.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore(); // end hull alpha
  ctx.restore(); // end ship transform
}
