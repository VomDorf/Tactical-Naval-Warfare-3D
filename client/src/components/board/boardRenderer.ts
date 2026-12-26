import {
  coordKey,
  formatCoord,
  type Coord,
  type DecoyBuoyDto,
  type IntelZoneDto,
  type MapPingDto,
  type MapPingKind,
  type PlacedShipDto,
  type RevealedCellDto,
  type SeaMineDto,
  type SunkShipDto,
  type TerrainState
} from '@schiffe/shared';
import type { ArenaTheme } from '../../themes/arenaThemes.js';
import type { CanvasEffectsState } from './boardEffects.js';
import { getProceduralTextures, SHADOW_DIR, WIND_DIR } from './proceduralTextures.js';
import { drawRealisticShip, type TurretFiringState } from './shipRenderer.js';

export type GhostTone = 'valid' | 'invalid' | 'sonar' | 'ability' | 'repair';

export interface GhostCellOverlay {
  coord: Coord;
  tone: GhostTone;
}

export interface BoardRenderData {
  width: number;
  height: number;
  terrain: TerrainState;
  ships: ReadonlyArray<PlacedShipDto | SunkShipDto>;
  revealedCells: ReadonlyArray<RevealedCellDto>;
  ghostCells: ReadonlyArray<GhostCellOverlay>;
  intelZones: ReadonlyArray<IntelZoneDto>;
  decoys: ReadonlyArray<DecoyBuoyDto>;
  mines: ReadonlyArray<SeaMineDto>;
  mapPings: ReadonlyArray<MapPingDto>;
  highlightCoord: Coord | null;
  hoverCoord: Coord | null;
  flagshipShieldActive: boolean;
  jammingActive: boolean;
  viewerId?: string;
}

export interface CameraTransform {
  zoom: number;
  panX: number;
  panY: number;
}

export interface BoardLayoutMetrics {
  axisSize: number;
  cellSize: number;
  originX: number;
  originY: number;
  gridPixelW: number;
  gridPixelH: number;
}

export interface BoardTerrainCache {
  key: string;
  canvas: HTMLCanvasElement;
}

const PING_COLORS: Record<MapPingKind, string> = {
  attack: '#ef4444',
  defend: '#38bdf8',
  danger: '#f59e0b',
  intel: '#c084fc',
  assist: '#22c55e'
};

const PING_LABELS: Record<MapPingKind, string> = {
  attack: 'ANGRIFF',
  defend: 'SCHUTZ',
  danger: 'GEFAHR',
  intel: 'AUFKLÄRUNG',
  assist: 'HILFE'
};

export function createBoardTerrainCache(): BoardTerrainCache {
  return {
    key: '',
    canvas: document.createElement('canvas')
  };
}

export function computeBoardLayout(
  canvasCssWidth: number,
  canvasCssHeight: number,
  gridW: number,
  gridH: number,
  camera: CameraTransform
): BoardLayoutMetrics {
  const axisSize = Math.max(22, Math.min(30, Math.round(canvasCssWidth * 0.056)));
  const margin = 6;
  const availW = Math.max(40, canvasCssWidth - axisSize - margin * 2);
  const availH = Math.max(40, canvasCssHeight - axisSize - margin * 2);
  const baseCell = Math.min(availW / gridW, availH / gridH);
  const cellSize = baseCell * camera.zoom;
  const gridPixelW = cellSize * gridW;
  const gridPixelH = cellSize * gridH;
  const originX = axisSize + margin + (availW - gridPixelW) / 2 + camera.panX;
  const originY = axisSize + margin + (availH - gridPixelH) / 2 + camera.panY;

  return {
    axisSize,
    cellSize,
    originX,
    originY,
    gridPixelW,
    gridPixelH
  };
}

export function screenToGridCoord(
  localX: number,
  localY: number,
  metrics: BoardLayoutMetrics,
  gridW: number,
  gridH: number
): Coord | null {
  const gx = Math.floor((localX - metrics.originX) / metrics.cellSize);
  const gy = Math.floor((localY - metrics.originY) / metrics.cellSize);
  if (gx < 0 || gy < 0 || gx >= gridW || gy >= gridH) {
    return null;
  }
  return { x: gx, y: gy };
}

function colLabel(x: number): string {
  return x < 26
    ? String.fromCharCode(65 + x)
    : `${String.fromCharCode(65 + Math.floor(x / 26) - 1)}${String.fromCharCode(65 + (x % 26))}`;
}

function drawRoundedRect(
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

function cellHash(x: number, y: number, salt = 1): number {
  let n = Math.imul(x + 17, 374761393) + Math.imul(y + 31, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function traceOrganicIslandBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  seedX: number,
  seedY: number,
  salt: number,
  facets = 10
): void {
  ctx.beginPath();
  for (let i = 0; i < facets; i += 1) {
    const a = (i / facets) * Math.PI * 2;
    const jitter = 0.78 + cellHash(seedX * 13 + i, seedY * 17 + salt, salt) * 0.34;
    const px = cx + Math.cos(a) * radius * jitter;
    const py = cy + Math.sin(a) * radius * jitter;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
}

function rebuildTerrainCache(
  cache: BoardTerrainCache,
  gridW: number,
  gridH: number,
  cellSize: number,
  islands: ReadonlyArray<Coord>,
  theme: ArenaTheme
): void {
  const pixelW = Math.max(1, Math.ceil(gridW * cellSize));
  const pixelH = Math.max(1, Math.ceil(gridH * cellSize));
  cache.canvas.width = pixelW;
  cache.canvas.height = pixelH;
  const octx = cache.canvas.getContext('2d');
  if (!octx) return;

  // 1. Multi-layered Ocean Depth Gradient (lit top-left to deep bottom-right)
  const depthGrad = octx.createRadialGradient(
    pixelW * 0.24,
    pixelH * 0.2,
    pixelW * 0.05,
    pixelW * 0.56,
    pixelH * 0.58,
    Math.hypot(pixelW, pixelH) * 0.85
  );
  depthGrad.addColorStop(0, theme.waterShallow);
  depthGrad.addColorStop(0.38, theme.waterMid);
  depthGrad.addColorStop(0.76, theme.waterDeep);
  depthGrad.addColorStop(1, theme.waterAbyss);
  octx.fillStyle = depthGrad;
  octx.fillRect(0, 0, pixelW, pixelH);

  // Subtle top-left sunlight sheen across water
  const sunGrad = octx.createLinearGradient(0, 0, pixelW * 0.75, pixelH * 0.75);
  sunGrad.addColorStop(0, theme.sunSpecularColor);
  sunGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
  sunGrad.addColorStop(1, 'rgba(2, 10, 22, 0.22)');
  octx.fillStyle = sunGrad;
  octx.fillRect(0, 0, pixelW, pixelH);

  // 2. Island Shallow Bathymetry Halos
  for (const isl of islands) {
    const cx = (isl.x + 0.5) * cellSize;
    const cy = (isl.y + 0.5) * cellSize;
    const shoalGrad = octx.createRadialGradient(cx, cy, cellSize * 0.25, cx, cy, cellSize * 0.95);
    shoalGrad.addColorStop(0, theme.islandShoal);
    shoalGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    octx.fillStyle = shoalGrad;
    octx.beginPath();
    octx.arc(cx, cy, cellSize * 0.95, 0, Math.PI * 2);
    octx.fill();
  }

  // 3. Hillshaded Multi-Layered Islands (unified top-left sun)
  const { rockNoiseCanvas } = getProceduralTextures();
  const rockPat = octx.createPattern(rockNoiseCanvas, 'repeat');

  for (const isl of islands) {
    const cx = (isl.x + 0.5) * cellSize;
    const cy = (isl.y + 0.5) * cellSize;
    const baseR = cellSize * 0.45;
    const facets = theme.islandStyle === 'arctic' ? 7 : 11;

    // Cast shadow into the water (bottom-right)
    octx.save();
    octx.translate(SHADOW_DIR.x * cellSize * 0.11, SHADOW_DIR.y * cellSize * 0.11);
    traceOrganicIslandBlob(octx, cx, cy, baseR, isl.x, isl.y, 1, facets);
    octx.fillStyle = 'rgba(2, 10, 22, 0.36)';
    octx.fill();
    octx.restore();

    // Beach / Shelf layer
    traceOrganicIslandBlob(octx, cx, cy, baseR, isl.x, isl.y, 1, facets);
    octx.fillStyle = theme.islandBeach;
    octx.fill();
    octx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    octx.lineWidth = 1;
    octx.stroke();

    // Rocky / Ice ridge layer with directional hillshading
    octx.save();
    traceOrganicIslandBlob(octx, cx, cy, baseR * 0.78, isl.x, isl.y, 2, facets);
    const rockGrad = octx.createLinearGradient(
      cx - baseR * 0.7,
      cy - baseR * 0.7,
      cx + baseR * 0.7,
      cy + baseR * 0.7
    );
    rockGrad.addColorStop(0, theme.islandRockLight);
    rockGrad.addColorStop(0.5, theme.islandRockBase);
    rockGrad.addColorStop(1, theme.islandRockDark);
    octx.fillStyle = rockGrad;
    octx.fill();

    // Procedural rock relief noise overlay
    if (rockPat) {
      octx.clip();
      octx.globalCompositeOperation = 'overlay';
      octx.globalAlpha = theme.islandStyle === 'arctic' ? 0.24 : 0.44;
      octx.fillStyle = rockPat;
      octx.fillRect(cx - baseR, cy - baseR, baseR * 2, baseR * 2);
    }
    octx.restore();

    // Biome crown: foliage clusters (temperate/tropical), crystalline facet (arctic), or ridge peak (volcanic)
    if (theme.islandStyle === 'arctic') {
      // Crisp sunlit glacier peak facet
      octx.beginPath();
      octx.moveTo(cx - baseR * 0.38, cy - baseR * 0.15);
      octx.lineTo(cx - baseR * 0.06, cy - baseR * 0.42);
      octx.lineTo(cx + baseR * 0.3, cy - baseR * 0.08);
      octx.lineTo(cx - baseR * 0.04, cy + baseR * 0.18);
      octx.closePath();
      octx.fillStyle = theme.islandFoliageLight;
      octx.fill();
    } else {
      const clusterCount = theme.islandStyle === 'volcanic' ? 2 : 4;
      for (let t = 0; t < clusterCount; t += 1) {
        const ang = cellHash(isl.x + t * 5, isl.y + t * 7, 9) * Math.PI * 2;
        const dist = cellSize * (0.04 + cellHash(isl.x, isl.y + t, 11) * 0.14);
        const tx = cx + Math.cos(ang) * dist;
        const ty = cy + Math.sin(ang) * dist;
        const tr = cellSize * (0.11 + cellHash(isl.x + t, isl.y, 13) * 0.06);

        // Tree / ridge shadow
        octx.fillStyle = 'rgba(2, 10, 18, 0.34)';
        octx.beginPath();
        octx.arc(tx + SHADOW_DIR.x * 2.2, ty + SHADOW_DIR.y * 2.2, tr, 0, Math.PI * 2);
        octx.fill();

        // Lit canopy
        const cGrad = octx.createRadialGradient(
          tx - tr * 0.35,
          ty - tr * 0.35,
          tr * 0.1,
          tx,
          ty,
          tr
        );
        cGrad.addColorStop(0, theme.islandFoliageLight);
        cGrad.addColorStop(0.6, theme.islandFoliageMid);
        cGrad.addColorStop(1, theme.islandFoliageDark);
        octx.fillStyle = cGrad;
        octx.beginPath();
        octx.arc(tx, ty, tr, 0, Math.PI * 2);
        octx.fill();
      }
    }
  }
}

function drawBurningCraterAndSmoke(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cellSize: number,
  seed: number,
  now: number,
  isSunk: boolean
): void {
  const pulse = 0.65 + 0.35 * Math.sin(now * 0.0075 + seed * 9);
  const r = cellSize * (isSunk ? 0.24 : 0.28);

  ctx.save();

  // Scorched crater outer ring
  ctx.fillStyle = 'rgba(15, 18, 24, 0.78)';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
  ctx.fill();

  // Glowing molten core (stronger on active hits, dim embers on sunk)
  const fireGrad = ctx.createRadialGradient(cx, cy, 0.8, cx, cy, r * 1.2);
  if (isSunk) {
    fireGrad.addColorStop(0, `rgba(248, 113, 113, ${0.48 * pulse})`);
    fireGrad.addColorStop(0.5, 'rgba(153, 27, 27, 0.42)');
    fireGrad.addColorStop(1, 'rgba(15, 18, 24, 0)');
  } else {
    fireGrad.addColorStop(0, `rgba(254, 240, 138, ${0.95 * pulse})`);
    fireGrad.addColorStop(0.35, `rgba(249, 115, 22, ${0.88 * pulse})`);
    fireGrad.addColorStop(0.75, 'rgba(185, 28, 28, 0.55)');
    fireGrad.addColorStop(1, 'rgba(185, 28, 28, 0)');
  }
  ctx.fillStyle = fireGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.25, 0, Math.PI * 2);
  ctx.fill();

  // Metallic tactical hit bezel ring (premium semi-metallic indicator)
  ctx.strokeStyle = isSunk ? 'rgba(248, 113, 113, 0.65)' : 'rgba(253, 186, 116, 0.88)';
  ctx.lineWidth = Math.max(1.2, cellSize * 0.045);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.92, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp inner crosshair ticks
  const tick = r * 0.52;
  ctx.strokeStyle = isSunk ? 'rgba(252, 165, 165, 0.7)' : '#fff7ed';
  ctx.lineWidth = Math.max(1.2, cellSize * 0.042);
  ctx.beginPath();
  ctx.moveTo(cx - tick, cy - tick);
  ctx.lineTo(cx + tick, cy + tick);
  ctx.moveTo(cx + tick, cy - tick);
  ctx.lineTo(cx - tick, cy + tick);
  ctx.stroke();

  // Continuous wind-drifting smoke puffs (zero particle allocation overhead!)
  const puffCount = isSunk ? 2 : 3;
  for (let i = 0; i < puffCount; i += 1) {
    const cycle = (now * 0.00055 + seed * 3.1 + i / puffCount) % 1;
    const drift = cycle * cellSize * (isSunk ? 0.55 : 0.95);
    const sx = cx + WIND_DIR.x * drift;
    const sy = cy + WIND_DIR.y * drift;
    const pr = cellSize * (0.1 + cycle * 0.22);
    const alpha = Math.sin(cycle * Math.PI) * (isSunk ? 0.22 : 0.38);

    ctx.fillStyle = isSunk
      ? `rgba(20, 26, 36, ${alpha})`
      : `rgba(30, 36, 46, ${alpha})`;
    ctx.beginPath();
    ctx.arc(sx, sy, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Occasional rising ember spark along wind on active hits
  if (!isSunk) {
    const sparkCycle = (now * 0.0014 + seed * 7.3) % 1;
    const ex = cx + WIND_DIR.x * sparkCycle * cellSize * 0.72;
    const ey = cy + WIND_DIR.y * sparkCycle * cellSize * 0.72;
    ctx.fillStyle = `rgba(253, 224, 71, ${(1 - sparkCycle) * 0.9})`;
    ctx.beginPath();
    ctx.arc(ex, ey, Math.max(1.1, cellSize * 0.045), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawTacticalMissBuoy(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cellSize: number,
  theme: ArenaTheme
): void {
  const r = Math.max(3.2, cellSize * 0.14);
  ctx.save();

  // Outer white foam ripple ring
  ctx.strokeStyle = theme.foamColor;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = Math.max(1, cellSize * 0.032);
  ctx.beginPath();
  ctx.arc(cx, cy, cellSize * 0.27, 0, Math.PI * 2);
  ctx.stroke();

  // Soft buoy shadow
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(2, 10, 22, 0.35)';
  ctx.beginPath();
  ctx.arc(cx + SHADOW_DIR.x * 2, cy + SHADOW_DIR.y * 2, r, 0, Math.PI * 2);
  ctx.fill();

  // Semi-metallic sonar buoy body
  const buoyGrad = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
  buoyGrad.addColorStop(0, '#f8fafc');
  buoyGrad.addColorStop(0.55, '#94a3b8');
  buoyGrad.addColorStop(1, '#334155');
  ctx.fillStyle = buoyGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(241, 245, 249, 0.7)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // Inner center pin
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderBoardCanvas(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  data: BoardRenderData,
  camera: CameraTransform,
  effects: CanvasEffectsState,
  now: number,
  theme: ArenaTheme,
  terrainCache: BoardTerrainCache
): BoardLayoutMetrics {
  const metrics = computeBoardLayout(cssWidth, cssHeight, data.width, data.height, camera);

  // Screen shake offset
  let shakeX = 0;
  let shakeY = 0;
  if (now < effects.shakeUntil) {
    const decay = (effects.shakeUntil - now) / 360;
    const mag = effects.shakeIntensity * Math.min(1, decay);
    shakeX = (Math.random() - 0.5) * 2 * mag;
    shakeY = (Math.random() - 0.5) * 2 * mag;
  }

  // Outer Frame Base (Beveled Naval Steel)
  ctx.fillStyle = theme.frameOuter;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const { cellSize, originX: rawOriginX, originY: rawOriginY, gridPixelW, gridPixelH, axisSize } =
    metrics;
  const originX = rawOriginX + shakeX;
  const originY = rawOriginY + shakeY;

  // Rebuild offscreen static ocean + hillshaded island cache only when needed
  const roundedCell = Math.round(cellSize * 2) / 2;
  const islandsKey = data.terrain.islands.map((c) => `${c.x},${c.y}`).join(';');
  const cacheKey = `${data.width}x${data.height}@${roundedCell}:${theme.id}:${islandsKey}`;
  if (terrainCache.key !== cacheKey) {
    rebuildTerrainCache(
      terrainCache,
      data.width,
      data.height,
      roundedCell,
      data.terrain.islands,
      theme
    );
    terrainCache.key = cacheKey;
  }

  const textures = getProceduralTextures();

  ctx.save();
  // Clip board interior (excluding axes)
  ctx.beginPath();
  ctx.rect(axisSize, axisSize, cssWidth - axisSize, cssHeight - axisSize);
  ctx.clip();

  // Deep water backdrop behind zoomed-out edges
  ctx.fillStyle = theme.waterAbyss;
  ctx.fillRect(axisSize, axisSize, cssWidth - axisSize, cssHeight - axisSize);

  // 1. Draw Cached Ocean Depth & Hillshaded Islands
  ctx.save();
  ctx.beginPath();
  ctx.rect(originX, originY, gridPixelW, gridPixelH);
  ctx.clip();

  ctx.drawImage(terrainCache.canvas, originX, originY, gridPixelW, gridPixelH);

  // 2. Animated Caustics / Water Light Reflections (2 slow drifting layers)
  const causticSize = textures.causticCanvas.width;
  const shift1X = ((now * 0.009) % causticSize);
  const shift1Y = ((now * 0.0055) % causticSize);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = theme.causticAlpha;
  const cPat = ctx.createPattern(textures.causticCanvas, 'repeat');
  if (cPat) {
    ctx.translate(originX + shift1X, originY + shift1Y);
    ctx.fillStyle = cPat;
    ctx.fillRect(-shift1X, -shift1Y, gridPixelW + causticSize, gridPixelH + causticSize);
  }
  ctx.restore();

  // Subtle animated wave crest highlights
  ctx.save();
  ctx.strokeStyle = theme.waveCrestColor;
  ctx.lineWidth = 1.1;
  const waveStep = Math.max(26, cellSize * 0.95);
  const waveDrift = (now * 0.012) % waveStep;
  for (let wy = originY - waveStep; wy < originY + gridPixelH + waveStep; wy += waveStep) {
    ctx.beginPath();
    for (let wx = originX; wx <= originX + gridPixelW; wx += 18) {
      const yOff =
        Math.sin((wx - originX) * 0.032 + now * 0.0014 + wy * 0.05) * 2.2 + waveDrift * 0.35;
      if (wx === originX) ctx.moveTo(wx, wy + yOff);
      else ctx.lineTo(wx, wy + yOff);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Animated shoreline surf pulse around islands
  const surfPulse = 0.5 + 0.5 * Math.sin(now * 0.0026);
  ctx.save();
  ctx.strokeStyle = theme.foamColor;
  ctx.lineWidth = Math.max(1.2, cellSize * 0.045);
  for (const isl of data.terrain.islands) {
    const cx = originX + (isl.x + 0.5) * cellSize;
    const cy = originY + (isl.y + 0.5) * cellSize;
    ctx.globalAlpha = 0.25 + surfPulse * 0.28;
    ctx.beginPath();
    ctx.arc(cx, cy, cellSize * (0.47 + surfPulse * 0.06), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // 3. Subtle Drifting Cloud Shadows over the ocean (along global WIND_DIR)
  const cloudSize = textures.cloudCanvas.width * 1.45;
  const cloudShiftX = ((now * 0.007 * WIND_DIR.x) % cloudSize + cloudSize) % cloudSize;
  const cloudShiftY = ((now * 0.007 * WIND_DIR.y) % cloudSize + cloudSize) % cloudSize;
  ctx.save();
  ctx.globalAlpha = theme.cloudShadowAlpha;
  const cloudPat = ctx.createPattern(textures.cloudCanvas, 'repeat');
  if (cloudPat) {
    ctx.translate(originX + cloudShiftX, originY + cloudShiftY);
    ctx.scale(1.45, 1.45);
    ctx.fillStyle = cloudPat;
    ctx.fillRect(
      -cloudShiftX / 1.45 - 256,
      -cloudShiftY / 1.45 - 256,
      gridPixelW / 1.45 + 512,
      gridPixelH / 1.45 + 512
    );
  }
  ctx.restore();

  // 4. Dynamic Explosion / Shield Water Light Glows (cast onto water surface!)
  for (const glow of effects.waterGlows) {
    const t = Math.min(1, Math.max(0, (now - glow.createdAt) / glow.durationMs));
    const intensity = Math.pow(1 - t, 1.5) * theme.explosionGlowStrength;
    const gx = originX + glow.cx * cellSize;
    const gy = originY + glow.cy * cellSize;
    const gr = glow.maxRadius * cellSize * (0.55 + t * 0.45);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, intensity);
    const rad = ctx.createRadialGradient(gx, gy, 2, gx, gy, gr);
    rad.addColorStop(0, glow.colorCore);
    rad.addColorStop(1, glow.colorEdge);
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 5. Crisp, Unobtrusive Tactical Grid Lines
  ctx.strokeStyle = theme.gridLine;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 1; x < data.width; x += 1) {
    const px = Math.round(originX + x * cellSize) + 0.5;
    ctx.moveTo(px, originY);
    ctx.lineTo(px, originY + gridPixelH);
  }
  for (let y = 1; y < data.height; y += 1) {
    const py = Math.round(originY + y * cellSize) + 0.5;
    ctx.moveTo(originX, py);
    ctx.lineTo(originX + gridPixelW, py);
  }
  ctx.stroke();

  // 6. Storm Zone (Dramatic darkened thunderstorm front + wind-angled rain + lightning accents)
  if (data.terrain.storm) {
    const st = data.terrain.storm;
    const safeX = originX + st.minX * cellSize;
    const safeY = originY + st.minY * cellSize;
    const safeW = (st.maxX - st.minX + 1) * cellSize;
    const safeH = (st.maxY - st.minY + 1) * cellSize;

    ctx.save();
    // Clip to outside safe zone
    ctx.beginPath();
    ctx.rect(originX, originY, gridPixelW, gridPixelH);
    ctx.rect(safeX, safeY, safeW, safeH);
    ctx.clip('evenodd');

    // Dark thundercloud wash
    ctx.fillStyle = 'rgba(6, 12, 24, 0.56)';
    ctx.fillRect(originX, originY, gridPixelW, gridPixelH);

    // Subtle crimson-indigo danger tint
    const stormPulse = 0.14 + 0.06 * Math.sin(now * 0.0038);
    ctx.fillStyle = `rgba(185, 28, 28, ${stormPulse})`;
    ctx.fillRect(originX, originY, gridPixelW, gridPixelH);

    // Wind-angled rain streaks (following WIND_DIR)
    ctx.strokeStyle = 'rgba(186, 220, 255, 0.24)';
    ctx.lineWidth = 1;
    const rainOffset = (now * 0.16) % 44;
    ctx.beginPath();
    for (let rx = originX - 44; rx < originX + gridPixelW + 44; rx += 22) {
      for (let ry = originY - 44; ry < originY + gridPixelH + 44; ry += 44) {
        const sx = rx + WIND_DIR.x * rainOffset;
        const sy = ry - WIND_DIR.y * rainOffset;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + WIND_DIR.x * 11, sy - WIND_DIR.y * 11);
      }
    }
    ctx.stroke();

    // Occasional brief lightning glint along storm edge
    const boltPhase = Math.sin(now * 0.011) * Math.sin(now * 0.029);
    if (boltPhase > 0.88) {
      ctx.fillStyle = `rgba(214, 236, 255, ${(boltPhase - 0.88) * 2.2})`;
      ctx.fillRect(originX, originY, gridPixelW, gridPixelH);
    }
    ctx.restore();

    // Storm perimeter border + next shrink preview
    ctx.save();
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.9)';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(safeX, safeY, safeW, safeH);

    if (st.maxX - st.minX >= 4 && st.maxY - st.minY >= 4) {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(
        safeX + cellSize,
        safeY + cellSize,
        safeW - cellSize * 2,
        safeH - cellSize * 2
      );
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // 7. Supply Crates (Floating wooden crate + parachute remnant + blinking beacon)
  if (data.terrain.supplyCrates) {
    const cratePulse = 0.5 + 0.5 * Math.sin(now * 0.005);
    for (const crate of data.terrain.supplyCrates) {
      if (crate.collected) continue;
      const bob = Math.sin(now * 0.003 + crate.coord.x * 2) * 1.4;
      const cx = originX + (crate.coord.x + 0.5) * cellSize;
      const cy = originY + (crate.coord.y + 0.5) * cellSize + bob;
      const box = cellSize * 0.46;

      ctx.save();
      // Expanding beacon ripple
      ctx.strokeStyle =
        crate.reward === 'extra_shot'
          ? `rgba(251, 191, 36, ${0.32 + cratePulse * 0.42})`
          : `rgba(52, 211, 153, ${0.32 + cratePulse * 0.42})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * (0.34 + cratePulse * 0.09), 0, Math.PI * 2);
      ctx.stroke();

      // Floating parachute silk arc behind crate
      ctx.fillStyle = 'rgba(241, 245, 249, 0.42)';
      ctx.beginPath();
      ctx.arc(cx - box * 0.35, cy - box * 0.25, box * 0.38, Math.PI * 0.8, Math.PI * 1.9);
      ctx.fill();

      // Water shadow
      ctx.fillStyle = 'rgba(2, 10, 22, 0.38)';
      drawRoundedRect(ctx, cx - box / 2 + 2.5, cy - box / 2 + 2.5, box, box, 3);
      ctx.fill();

      // Wooden naval crate with metal straps
      const woodGrad = ctx.createLinearGradient(cx - box / 2, cy - box / 2, cx + box / 2, cy + box / 2);
      woodGrad.addColorStop(0, '#c08b4d');
      woodGrad.addColorStop(1, '#754d26');
      ctx.fillStyle = woodGrad;
      drawRoundedRect(ctx, cx - box / 2, cy - box / 2, box, box, 3);
      ctx.fill();
      ctx.strokeStyle = crate.reward === 'extra_shot' ? '#fbbf24' : '#34d399';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Reward symbol
      ctx.fillStyle = '#fffbeb';
      ctx.font = `700 ${Math.max(9, Math.round(cellSize * 0.32))}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(crate.reward === 'extra_shot' ? '+1' : '⚡', cx, cy + 0.5);

      // Blinking buoy LED on corner
      if (cratePulse > 0.45) {
        ctx.fillStyle = crate.reward === 'extra_shot' ? '#fde047' : '#6ee7b7';
        ctx.beginPath();
        ctx.arc(cx + box * 0.36, cy - box * 0.36, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 8. Determine Flagship & Turret Firing State
  let flagshipTemplateId: string | null = null;
  let maxLen = 0;
  for (const s of data.ships) {
    const isSunk = 'isSunk' in s ? s.isSunk : true;
    const isOwn = !data.viewerId || !s.ownerId || s.ownerId === data.viewerId;
    if (!isSunk && isOwn && s.length > maxLen) {
      maxLen = s.length;
      flagshipTemplateId = s.templateId;
    }
  }

  let turretState: TurretFiringState | undefined;
  if (effects.turretPulse) {
    const t = Math.min(1, (now - effects.turretPulse.startedAt) / effects.turretPulse.durationMs);
    const muzzleFlash = t < 0.24 ? 1 - t / 0.24 : 0;
    const aimWeight = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
    turretState = {
      targetAngleRad: effects.turretPulse.targetAngleRad,
      muzzleFlash,
      aimWeight
    };
  }

  // 9. Draw Realistic 2.5D Ships
  for (const ship of data.ships) {
    const isOwn = !data.viewerId || !ship.ownerId || ship.ownerId === data.viewerId;
    const isFlagship = ship.templateId === flagshipTemplateId && isOwn;
    drawRealisticShip(
      ctx,
      ship,
      originX,
      originY,
      cellSize,
      theme,
      isFlagship && data.flagshipShieldActive,
      isFlagship && data.jammingActive,
      now,
      isOwn ? turretState : undefined
    );
  }

  // 10. Mirage Decoy Buoys
  for (const buoy of data.decoys) {
    const cx = originX + (buoy.coord.x + 0.5) * cellSize;
    const cy = originY + (buoy.coord.y + 0.5) * cellSize;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);
    ctx.save();
    ctx.strokeStyle = buoy.triggered
      ? 'rgba(192, 132, 252, 0.45)'
      : `rgba(192, 132, 252, ${0.42 + pulse * 0.45})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, cellSize * (0.28 + pulse * 0.08), 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = buoy.triggered ? '#4c1d95' : '#9333ea';
    ctx.beginPath();
    ctx.moveTo(cx, cy - cellSize * 0.22);
    ctx.lineTo(cx + cellSize * 0.2, cy);
    ctx.lineTo(cx, cy + cellSize * 0.22);
    ctx.lineTo(cx - cellSize * 0.2, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#f3e8ff';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();
  }

  // 11. Aegis Sea Mines
  for (const mine of data.mines) {
    const cx = originX + (mine.coord.x + 0.5) * cellSize;
    const cy = originY + (mine.coord.y + 0.5) * cellSize;
    const r = cellSize * 0.2;
    ctx.save();
    // Shadow
    ctx.fillStyle = 'rgba(2, 10, 22, 0.36)';
    ctx.beginPath();
    ctx.arc(cx + 2, cy + 2, r * 1.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = mine.triggered ? '#ef4444' : '#34d399';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 6; i += 1) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7);
      ctx.lineTo(cx + Math.cos(a) * r * 1.55, cy + Math.sin(a) * r * 1.55);
      ctx.stroke();
    }
    const mineGrad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, 1, cx, cy, r);
    mineGrad.addColorStop(0, mine.triggered ? '#991b1b' : '#475569');
    mineGrad.addColorStop(1, mine.triggered ? '#450a0a' : '#0f172a');
    ctx.fillStyle = mineGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (!mine.triggered && Math.sin(now * 0.008) > 0) {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1.8, r * 0.34), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 12. Revealed Cell Markers (Realistic Buoys, Glowing Craters & Wind-Drifting Smoke)
  for (const item of data.revealedCells) {
    const rx = originX + item.coord.x * cellSize;
    const ry = originY + item.coord.y * cellSize;
    const cx = rx + cellSize / 2;
    const cy = ry + cellSize / 2;
    const seed = cellHash(item.coord.x, item.coord.y, 5);

    if (item.state === 'miss') {
      drawTacticalMissBuoy(ctx, cx, cy, cellSize, theme);
    } else if (item.state === 'hit') {
      drawBurningCraterAndSmoke(ctx, cx, cy, cellSize, seed, now, false);
    } else if (item.state === 'sunk') {
      drawBurningCraterAndSmoke(ctx, cx, cy, cellSize, seed, now, true);
    } else if (item.state === 'shielded') {
      const pulse = 0.65 + 0.35 * Math.sin(now * 0.007 + seed * 6);
      ctx.save();
      ctx.fillStyle = `rgba(56, 189, 248, ${0.22 * pulse})`;
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // Shield chevron emblem
      const sr = cellSize * 0.16;
      ctx.fillStyle = 'rgba(224, 242, 254, 0.92)';
      ctx.beginPath();
      ctx.moveTo(cx, cy - sr);
      ctx.lineTo(cx + sr * 0.85, cy - sr * 0.35);
      ctx.lineTo(cx + sr * 0.65, cy + sr * 0.55);
      ctx.lineTo(cx, cy + sr);
      ctx.lineTo(cx - sr * 0.65, cy + sr * 0.55);
      ctx.lineTo(cx - sr * 0.85, cy - sr * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (item.state === 'repaired') {
      const pulse = 0.65 + 0.35 * Math.sin(now * 0.0065 + seed * 6);
      ctx.save();
      ctx.fillStyle = `rgba(34, 197, 94, ${0.2 * pulse})`;
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.32, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // Crisp repair cross
      const arm = cellSize * 0.14;
      const thick = Math.max(2, cellSize * 0.075);
      ctx.fillStyle = '#dcfce7';
      ctx.fillRect(cx - arm, cy - thick / 2, arm * 2, thick);
      ctx.fillRect(cx - thick / 2, cy - arm, thick, arm * 2);
      ctx.restore();
    } else if (item.state === 'mine_triggered') {
      ctx.save();
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();
    } else if (item.state === 'decoy_revealed') {
      ctx.save();
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 2]);
      ctx.strokeRect(rx + cellSize * 0.2, ry + cellSize * 0.2, cellSize * 0.6, cellSize * 0.6);
      ctx.setLineDash([]);
      ctx.restore();
    } else if (item.state === 'crate_opened') {
      ctx.save();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 13. Intel Zones (Valkyrie 3x3 Sonar Results)
  for (const z of data.intelZones) {
    const zx = originX + z.origin.x * cellSize;
    const zy = originY + z.origin.y * cellSize;
    const zw = z.width * cellSize;
    const zh = z.height * cellSize;

    ctx.save();
    ctx.fillStyle = z.jammed ? 'rgba(245, 158, 11, 0.14)' : 'rgba(34, 211, 238, 0.14)';
    ctx.fillRect(zx, zy, zw, zh);
    ctx.strokeStyle = z.jammed ? 'rgba(251, 191, 36, 0.92)' : 'rgba(34, 211, 238, 0.92)';
    ctx.lineWidth = 1.7;
    ctx.setLineDash([6, 3]);
    ctx.strokeRect(zx + 1, zy + 1, zw - 2, zh - 2);
    ctx.setLineDash([]);

    const badgeText = z.jammed ? 'ECM!' : `${z.detectedSegments ?? 0}⚡`;
    ctx.font = `700 ${Math.max(10, Math.round(cellSize * 0.34))}px monospace`;
    const bw = ctx.measureText(badgeText).width + 10;
    const bh = Math.max(16, cellSize * 0.45);
    ctx.fillStyle = 'rgba(8, 16, 28, 0.92)';
    drawRoundedRect(ctx, zx + 3, zy + 3, bw, bh, 3);
    ctx.fill();
    ctx.strokeStyle = z.jammed ? '#fbbf24' : '#22d3ee';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = z.jammed ? '#fde68a' : '#a5f3fc';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, zx + 8, zy + 3 + bh / 2);
    ctx.restore();
  }

  // 14. Ghost Overlays (Placement / Targeting / Commander Ability Area Preview)
  const ghostPulse = 0.72 + 0.28 * Math.sin(now * 0.008);
  for (const g of data.ghostCells) {
    const gx = originX + g.coord.x * cellSize;
    const gy = originY + g.coord.y * cellSize;
    let fill = `rgba(34, 197, 94, ${0.26 * ghostPulse})`;
    let stroke = '#4ade80';
    if (g.tone === 'invalid') {
      fill = `rgba(239, 68, 68, ${0.32 * ghostPulse})`;
      stroke = '#f87171';
    } else if (g.tone === 'sonar') {
      fill = `rgba(249, 115, 22, ${0.28 * ghostPulse})`;
      stroke = '#fb923c';
    } else if (g.tone === 'ability') {
      fill = `rgba(192, 132, 252, ${0.28 * ghostPulse})`;
      stroke = '#d8b4fe';
    } else if (g.tone === 'repair') {
      fill = `rgba(56, 189, 248, ${0.28 * ghostPulse})`;
      stroke = '#7dd3fc';
    }
    ctx.fillStyle = fill;
    ctx.fillRect(gx + 1.5, gy + 1.5, cellSize - 3, cellSize - 3);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.8;
    ctx.strokeRect(gx + 1.5, gy + 1.5, cellSize - 3, cellSize - 3);
  }

  // 15. Last Shot Highlight
  if (data.highlightCoord) {
    const hx = originX + data.highlightCoord.x * cellSize;
    const hy = originY + data.highlightCoord.y * cellSize;
    ctx.strokeStyle = theme.frameTrim;
    ctx.lineWidth = 2.2;
    ctx.strokeRect(hx + 1.5, hy + 1.5, cellSize - 3, cellSize - 3);
  }

  // 16. Crisp Animated Targeting Reticle + Coordinate Badge on Hover
  if (data.hoverCoord) {
    const hx = originX + data.hoverCoord.x * cellSize;
    const hy = originY + data.hoverCoord.y * cellSize;
    const cx = hx + cellSize / 2;
    const cy = hy + cellSize / 2;
    const br = cellSize * 0.26;
    const reticlePulse = 1 + Math.sin(now * 0.009) * 0.07;

    ctx.save();
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 2;
    const pad = 2.5 * reticlePulse;
    // 4 tactical corner brackets
    ctx.beginPath();
    ctx.moveTo(hx + pad, hy + pad + br);
    ctx.lineTo(hx + pad, hy + pad);
    ctx.lineTo(hx + pad + br, hy + pad);

    ctx.moveTo(hx + cellSize - pad - br, hy + pad);
    ctx.lineTo(hx + cellSize - pad, hy + pad);
    ctx.lineTo(hx + cellSize - pad, hy + pad + br);

    ctx.moveTo(hx + cellSize - pad, hy + cellSize - pad - br);
    ctx.lineTo(hx + cellSize - pad, hy + cellSize - pad);
    ctx.lineTo(hx + cellSize - pad - br, hy + cellSize - pad);

    ctx.moveTo(hx + pad + br, hy + cellSize - pad);
    ctx.lineTo(hx + pad, hy + cellSize - pad);
    ctx.lineTo(hx + pad, hy + cellSize - pad - br);
    ctx.stroke();

    // Subtle center dot
    ctx.fillStyle = 'rgba(254, 240, 138, 0.85)';
    ctx.beginPath();
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fill();

    // Floating coordinate badge (keeps inside board bounds)
    const coordText = formatCoord(data.hoverCoord);
    ctx.font = '700 10px monospace';
    const bw = ctx.measureText(coordText).width + 10;
    const bh = 16;
    const bx = Math.min(originX + gridPixelW - bw - 2, Math.max(originX + 2, cx - bw / 2));
    const by = hy - bh - 4 < originY + 2 ? hy + cellSize + 4 : hy - bh - 4;
    ctx.fillStyle = 'rgba(9, 17, 29, 0.9)';
    drawRoundedRect(ctx, bx, by, bw, bh, 3);
    ctx.fill();
    ctx.strokeStyle = theme.frameTrim;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fef9c3';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(coordText, bx + bw / 2, by + bh / 2 + 0.5);
    ctx.restore();
  }

  // 17. Transient Effects: Relocation Trails
  for (const tr of effects.trails) {
    const t = Math.min(1, (now - tr.createdAt) / tr.durationMs);
    const alpha = 1 - t;
    const fx = originX + tr.fromX * cellSize;
    const fy = originY + tr.fromY * cellSize;
    const tx = originX + tr.toX * cellSize;
    const ty = originY + tr.toY * cellSize;
    ctx.save();
    ctx.strokeStyle = `rgba(192, 132, 252, ${alpha * 0.92})`;
    ctx.lineWidth = 2.6;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 18. Transient Effects: Water Splash Plumes (Miss)
  for (const sp of effects.splashes) {
    const t = Math.min(1, Math.max(0, (now - sp.createdAt) / sp.durationMs));
    const sx = originX + sp.cx * cellSize;
    const sy = originY + sp.cy * cellSize;
    const h = Math.sin(t * Math.PI) * cellSize * 0.85;
    const w = cellSize * (0.14 + t * 0.22);
    const alpha = Math.sin(t * Math.PI) * 0.88;

    ctx.save();
    ctx.globalAlpha = alpha;
    const plumeGrad = ctx.createLinearGradient(sx, sy - h, sx, sy + 2);
    plumeGrad.addColorStop(0, '#ffffff');
    plumeGrad.addColorStop(0.6, '#e0f2fe');
    plumeGrad.addColorStop(1, 'rgba(186, 230, 253, 0.2)');
    ctx.fillStyle = plumeGrad;
    ctx.beginPath();
    ctx.moveTo(sx - w, sy);
    ctx.quadraticCurveTo(sx - w * 0.35, sy - h, sx, sy - h);
    ctx.quadraticCurveTo(sx + w * 0.35, sy - h, sx + w, sy);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 19. Transient Effects: Rings (Ripple, Explosion Shockwave, Sonar, Jammed, etc.)
  for (const r of effects.rings) {
    const t = Math.min(1, Math.max(0, (now - r.createdAt) / r.durationMs));
    const alpha = 1 - t;
    const cx = originX + r.cx * cellSize;
    const cy = originY + r.cy * cellSize;
    const rad = r.maxRadius * cellSize * t;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = r.color;
    ctx.lineWidth = r.kind === 'sonar' || r.kind === 'explosion_ring' ? 2.8 : 2;

    if (r.kind === 'sonar_jammed') {
      const box = r.maxRadius * cellSize * 0.85;
      for (let i = 0; i < 6; i += 1) {
        const ly = cy - box + ((i * 29 + now * 0.15) % (box * 2));
        ctx.beginPath();
        ctx.moveTo(cx - box, ly);
        ctx.lineTo(cx + box, ly);
        ctx.stroke();
      }
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2, rad), 0, Math.PI * 2);
      ctx.stroke();

      if (r.kind === 'ripple' || r.kind === 'sonar') {
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(1, rad * 0.56), 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (r.label) {
      ctx.font = '700 11px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = r.color;
      ctx.fillText(r.label, cx, cy - cellSize * 0.55 - t * 14);
    }
    ctx.restore();
  }

  // 20. Transient Effects: Ballistic Projectiles (with water ground shadow & smoke trail!)
  for (const p of effects.projectiles) {
    if (now < p.createdAt) continue;
    const t = Math.min(1, (now - p.createdAt) / p.durationMs);
    const sx = originX + p.startX * cellSize;
    const sy = originY + p.startY * cellSize;
    const tx = originX + p.targetX * cellSize;
    const ty = originY + p.targetY * cellSize;
    const arcHeight = Math.min(95, Math.hypot(tx - sx, ty - sy) * 0.28);

    const groundX = sx + (tx - sx) * t;
    const groundY = sy + (ty - sy) * t;
    const x = groundX;
    const y = groundY - Math.sin(t * Math.PI) * arcHeight;
    const prevT = Math.max(0, t - 0.18);
    const px = sx + (tx - sx) * prevT;
    const py = sy + (ty - sy) * prevT - Math.sin(prevT * Math.PI) * arcHeight;

    ctx.save();
    // Water surface shadow beneath projectile
    ctx.fillStyle = 'rgba(2, 10, 22, 0.34)';
    ctx.beginPath();
    ctx.ellipse(groundX + 4, groundY + 4, 5.5, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Smoke contrail
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(x, y);
    ctx.stroke();

    // Fiery tracer core
    const grad = ctx.createLinearGradient(px, py, x, y);
    grad.addColorStop(0, 'rgba(249, 115, 22, 0)');
    grad.addColorStop(0.65, '#fb923c');
    grad.addColorStop(1, '#fef9c3');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(x, y);
    ctx.stroke();

    // Glowing warhead tip
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 21. Transient Effects: Particles (Sparks, Splashes & Wind-Drifting Smoke)
  for (const pt of effects.particles) {
    const progress = pt.life / pt.maxLife;
    const curSize = pt.size + (pt.endSize - pt.size) * progress;
    ctx.save();
    ctx.globalAlpha = pt.alpha;
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(
      originX + pt.x * cellSize,
      originY + pt.y * cellSize,
      Math.max(0.8, curSize),
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();
  }

  // 22. Map Pings (Tactical Comms)
  for (const ping of data.mapPings) {
    const cx = originX + (ping.coord.x + 0.5) * cellSize;
    const cy = originY + (ping.coord.y + 0.5) * cellSize;
    const color = PING_COLORS[ping.kind] ?? '#38bdf8';
    const cycle = (now * 0.0022) % 1;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 1 - cycle;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(cx, cy, cellSize * (0.25 + cycle * 1.1), 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = 0.96;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(3.2, cellSize * 0.14), 0, Math.PI * 2);
    ctx.fill();

    const tag = `${PING_LABELS[ping.kind]} · ${ping.senderName}`;
    ctx.font = '700 10px monospace';
    const tw = ctx.measureText(tag).width + 10;
    ctx.fillStyle = 'rgba(7, 14, 24, 0.92)';
    drawRoundedRect(ctx, cx - tw / 2, cy - cellSize * 0.85 - 15, tw, 16, 3);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, cx, cy - cellSize * 0.85 - 7);
    ctx.restore();
  }

  ctx.restore(); // end grid clip

  // Tactile Beveled Marine-Steel & Brass Border around Grid
  ctx.save();
  ctx.strokeStyle = theme.frameBevelDark;
  ctx.lineWidth = 3.5;
  ctx.strokeRect(originX - 1.5, originY - 1.5, gridPixelW + 3, gridPixelH + 3);

  ctx.strokeStyle = theme.frameTrim;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(originX - 0.5, originY - 0.5, gridPixelW + 1, gridPixelH + 1);
  ctx.restore();

  ctx.restore(); // end interior clip

  // Coordinate Axes (Beveled Naval Steel Strips)
  ctx.fillStyle = theme.axisBg;
  ctx.fillRect(0, 0, cssWidth, axisSize);
  ctx.fillRect(0, 0, axisSize, cssHeight);

  // Subtle metallic bevel edges on axis bars
  ctx.strokeStyle = theme.frameBevelLight;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 0.5);
  ctx.lineTo(cssWidth, 0.5);
  ctx.moveTo(0.5, 0);
  ctx.lineTo(0.5, cssHeight);
  ctx.stroke();

  ctx.strokeStyle = theme.frameTrim;
  ctx.globalAlpha = 0.45;
  ctx.beginPath();
  ctx.moveTo(0, axisSize + 0.5);
  ctx.lineTo(cssWidth, axisSize + 0.5);
  ctx.moveTo(axisSize + 0.5, 0);
  ctx.lineTo(axisSize + 0.5, cssHeight);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const axisFont = Math.max(9, Math.min(12, Math.round(cellSize * 0.36)));
  ctx.font = `700 ${axisFont}px Inter, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Column letters
  ctx.save();
  ctx.beginPath();
  ctx.rect(axisSize, 0, cssWidth - axisSize, axisSize);
  ctx.clip();
  for (let x = 0; x < data.width; x += 1) {
    const cx = originX + (x + 0.5) * cellSize;
    if (cx < axisSize - 10 || cx > cssWidth + 10) continue;
    const isHoverCol = data.hoverCoord?.x === x;
    ctx.fillStyle = isHoverCol ? theme.axisHoverText : theme.axisText;
    ctx.fillText(colLabel(x), cx, axisSize / 2 + 0.5);
  }
  ctx.restore();

  // Row numbers
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, axisSize, axisSize, cssHeight - axisSize);
  ctx.clip();
  for (let y = 0; y < data.height; y += 1) {
    const cy = originY + (y + 0.5) * cellSize;
    if (cy < axisSize - 10 || cy > cssHeight + 10) continue;
    const isHoverRow = data.hoverCoord?.y === y;
    ctx.fillStyle = isHoverRow ? theme.axisHoverText : theme.axisText;
    ctx.fillText(String(y + 1), axisSize / 2, cy + 0.5);
  }
  ctx.restore();

  // Corner compass diamond
  ctx.fillStyle = theme.frameTrim;
  ctx.beginPath();
  const cMid = axisSize / 2;
  ctx.moveTo(cMid, cMid - 4.5);
  ctx.lineTo(cMid + 4.5, cMid);
  ctx.lineTo(cMid, cMid + 4.5);
  ctx.lineTo(cMid - 4.5, cMid);
  ctx.closePath();
  ctx.fill();

  return metrics;
}

export function hasCoordInList(list: ReadonlyArray<Coord>, c: Coord): boolean {
  const k = coordKey(c);
  return list.some((item) => coordKey(item) === k);
}
