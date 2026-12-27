import { MIRAGE_MAX_RELOCATE_DISTANCE } from '../constants.js';
import {
  computeShipCells,
  coordKey,
  getDistinctRotationsForTemplate,
  isValidOrientation,
  manhattanDistance,
  normalizeRotation,
  type CellMarkerState,
  type Coord,
  type DeploymentZoneDto,
  type I18nParams,
  type Orientation,
  type PlacedShipDto,
  type RelativeCell,
  type ShipPlacementInput,
  type ShipTemplate
} from '../types/common.js';
import type { GameModeConfig, TerrainState } from '../types/extensions.js';

export interface PlacementValidationResult {
  valid: boolean;
  reason?: string;
  reasonCode?: string;
  reasonParams?: I18nParams;
}

export interface PlacementExtraOptions {
  /** Optional deployment sector bounds (e.g. Battle Royale per-player sector). */
  deploymentZone?: DeploymentZoneDto | null;
  /** Additional forbidden cells (e.g. pre-existing mines, supply crates). */
  blockedCoords?: ReadonlyArray<Coord>;
}

export function isWithinBounds(coord: Coord, width: number, height: number): boolean {
  return coord.x >= 0 && coord.y >= 0 && coord.x < width && coord.y < height;
}

/**
 * Only two explicit cell states may ever be targeted again after a prior shot:
 * 1. 'shielded' (Ironclad flagship passive absorbed the first hit)
 * 2. 'repaired' (Ironclad emergency repair restored a previously damaged segment)
 * Every other revealed state ('miss', 'hit', 'sunk', 'mine_triggered', 'decoy_revealed',
 * 'crate_opened') is strictly locked against repeat shots.
 */
export function isCellStateRetargetable(state: CellMarkerState | undefined): boolean {
  return state === 'shielded' || state === 'repaired';
}

export interface CellTargetabilityResult {
  targetable: boolean;
  reason?: 'out_of_bounds' | 'island' | 'already_targeted' | 'own_ship';
}

export function checkCellTargetable(params: {
  coord: Coord;
  width: number;
  height: number;
  islands: ReadonlyArray<Coord>;
  existingState?: CellMarkerState;
  ownOrAllyShipCells?: ReadonlyArray<Coord>;
}): CellTargetabilityResult {
  if (!isWithinBounds(params.coord, params.width, params.height)) {
    return { targetable: false, reason: 'out_of_bounds' };
  }
  const key = coordKey(params.coord);
  if (params.islands.some((isl) => coordKey(isl) === key)) {
    return { targetable: false, reason: 'island' };
  }
  if (
    params.ownOrAllyShipCells &&
    params.ownOrAllyShipCells.some((c) => coordKey(c) === key)
  ) {
    return { targetable: false, reason: 'own_ship' };
  }
  if (params.existingState !== undefined && !isCellStateRetargetable(params.existingState)) {
    return { targetable: false, reason: 'already_targeted' };
  }
  return { targetable: true };
}

export function isInsideDeploymentZone(coord: Coord, zone: DeploymentZoneDto): boolean {
  return (
    coord.x >= zone.minX &&
    coord.x <= zone.maxX &&
    coord.y >= zone.minY &&
    coord.y <= zone.maxY
  );
}

/**
 * Splits a shared Battle Royale arena into symmetric, equal-sized non-overlapping
 * deployment sectors with generous open-ocean corridors between neighboring sectors.
 * Caps sector dimensions to a comfortable fleet footprint (~49-64 cells) so larger
 * and 'spacious' maps (up to 30x30) gain real open ocean between fleets rather than
 * overly huge touching sectors.
 * - Up to 4 players: 2x2 grid of symmetric quadrants (buffer >= 4 on 18-20, 6-8 on 22-26)
 * - 5 to 6 players: 3x2 grid of symmetric sectors (buffer >= 3-4 on 24x24, 5-8 on 30x30)
 */
export function computeBattleRoyaleDeploymentZones(
  width: number,
  height: number,
  playerCount: number
): DeploymentZoneDto[] {
  const cols = playerCount <= 2 ? 2 : playerCount <= 4 ? 2 : 3;
  const rows = playerCount <= 2 ? 1 : 2;

  const splitAxis = (
    total: number,
    parts: number,
    maxPartSize: number
  ): Array<[number, number]> => {
    if (parts <= 1) return [[0, total - 1]];
    const minGap = total - (parts - 1) * 2 >= parts * 6 ? 2 : 1;
    const rawSize = Math.floor((total - minGap * (parts - 1)) / parts);
    const size = Math.min(rawSize, maxPartSize);
    const extraSpace = total - size * parts;
    const gapCount = parts - 1;

    // Reserve symmetric 1-cell outer margin on large boards (>= 24) when ample corridor space exists
    const outerMargin =
      total >= 24 && extraSpace >= gapCount * 4 + 2 && (extraSpace - 2) % gapCount === 0 ? 1 : 0;
    const innerTotal = extraSpace - outerMargin * 2;
    const baseGap = Math.floor(innerTotal / gapCount);
    const gapRem = innerTotal % gapCount;

    const segments: Array<[number, number]> = [];
    let cursor = outerMargin;
    for (let i = 0; i < parts; i += 1) {
      const start = cursor;
      const end = start + size - 1;
      segments.push([start, end]);
      const gapAfter = baseGap + (i < gapRem ? 1 : 0);
      cursor = end + 1 + gapAfter;
    }
    return segments;
  };

  const maxColSize = cols === 3 ? 6 : width >= 20 ? 8 : 7;
  const maxRowSize =
    cols === 3 ? (height >= 28 ? 10 : height >= 22 ? 9 : 8) : height >= 20 ? 8 : 7;

  const xRanges = splitAxis(width, cols, maxColSize);
  const yRanges = splitAxis(height, rows, maxRowSize);

  const zones: DeploymentZoneDto[] = [];
  for (const [minY, maxY] of yRanges) {
    for (const [minX, maxX] of xRanges) {
      zones.push({ minX, minY, maxX, maxY });
    }
  }
  return zones;
}

function getNeighborKeys8(coord: Coord): string[] {
  const keys: string[] = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      keys.push(`${coord.x + dx},${coord.y + dy}`);
    }
  }
  return keys;
}

/**
 * Returns all in-bounds coordinates within a square area of radius `radius` around `center`
 * (e.g. radius = 1 => 3x3 sector for Valkyrie Sonar Sweep).
 */
export function getAreaCells(
  center: Coord,
  radius: number,
  width: number,
  height: number
): Coord[] {
  const cells: Coord[] = [];
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const c: Coord = { x: center.x + dx, y: center.y + dy };
      if (isWithinBounds(c, width, height)) {
        cells.push(c);
      }
    }
  }
  return cells;
}

/**
 * Returns a clean in-bounds 2x2 square around `origin` (anchored top-left, shifted inward on far edges).
 */
export function get2x2Cells(origin: Coord, width: number, height: number): Coord[] {
  const startX = Math.max(0, Math.min(width - 2, origin.x));
  const startY = Math.max(0, Math.min(height - 2, origin.y));
  const cells: Coord[] = [];
  for (let dy = 0; dy <= 1; dy += 1) {
    for (let dx = 0; dx <= 1; dx += 1) {
      const c: Coord = { x: startX + dx, y: startY + dy };
      if (isWithinBounds(c, width, height)) {
        cells.push(c);
      }
    }
  }
  return cells;
}

/**
 * Returns 2 adjacent in-bounds cells starting at `origin` along `orientation` (horizontal or vertical).
 */
export function getLine2Cells(
  origin: Coord,
  orientation: Orientation = 0,
  width: number,
  height: number
): Coord[] {
  const rot = normalizeRotation(orientation);
  const isVertical = rot === 90 || rot === 270;
  const cells: Coord[] = [];
  if (isWithinBounds(origin, width, height)) {
    cells.push({ x: origin.x, y: origin.y });
  }
  const second: Coord = isVertical
    ? { x: origin.x, y: origin.y + 1 < height ? origin.y + 1 : origin.y - 1 }
    : { x: origin.x + 1 < width ? origin.x + 1 : origin.x - 1, y: origin.y };
  if (
    isWithinBounds(second, width, height) &&
    (second.x !== origin.x || second.y !== origin.y)
  ) {
    cells.push(second);
  }
  return cells;
}

/**
 * Returns all in-bounds coordinates for Kraken's 5-cell cross salvo (center + N/S/E/W).
 */
export function getCrossCells(center: Coord, width: number, height: number): Coord[] {
  const offsets: Coord[] = [
    { x: 0, y: 0 },
    { x: 0, y: -1 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 1, y: 0 }
  ];
  const cells: Coord[] = [];
  for (const offset of offsets) {
    const c: Coord = { x: center.x + offset.x, y: center.y + offset.y };
    if (isWithinBounds(c, width, height)) {
      cells.push(c);
    }
  }
  return cells;
}

function buildBlockedCellSet(
  terrain: TerrainState,
  extra?: PlacementExtraOptions
): { islandSet: Set<string>; blockedSet: Set<string> } {
  const islandSet = new Set(terrain.islands.map(coordKey));
  const blockedSet = new Set<string>();
  if (terrain.supplyCrates) {
    for (const crate of terrain.supplyCrates) {
      if (!crate.collected) {
        blockedSet.add(coordKey(crate.coord));
      }
    }
  }
  if (extra?.blockedCoords) {
    for (const c of extra.blockedCoords) {
      blockedSet.add(coordKey(c));
    }
  }
  return { islandSet, blockedSet };
}

/**
 * Checks whether a single candidate ship placement is valid against board bounds,
 * optional deployment sector, terrain islands, mines/crates, and already placed ships
 * (including diagonal spacing when `config.allowAdjacentShips === false`).
 *
 * Invariant: Ships can NEVER overlap, even when `allowAdjacentShips === true`.
 */
export function canPlaceSingleShip(
  candidate: ShipPlacementInput,
  shapeOrLength: number | Pick<ShipTemplate, 'length' | 'cells'> | ReadonlyArray<RelativeCell>,
  existingPlacements: ReadonlyArray<{ templateId: string; cells: Coord[] }>,
  terrain: TerrainState,
  config: Pick<GameModeConfig, 'boardWidth' | 'boardHeight' | 'allowAdjacentShips'>,
  extra?: PlacementExtraOptions
): PlacementValidationResult {
  if (!isValidOrientation(candidate.orientation)) {
    return { valid: false, reason: 'Ungültige Ausrichtung.', reasonCode: 'placement.invalidOrientation' };
  }

  const cells = computeShipCells(candidate.origin, shapeOrLength, candidate.orientation);
  const { islandSet, blockedSet } = buildBlockedCellSet(terrain, extra);
  const zone = extra?.deploymentZone ?? null;

  const occupiedByOthers = new Set<string>();
  const forbiddenAdjacent = new Set<string>();

  for (const existing of existingPlacements) {
    if (existing.templateId === candidate.templateId) {
      continue;
    }
    for (const c of existing.cells) {
      occupiedByOthers.add(coordKey(c));
      if (!config.allowAdjacentShips) {
        for (const nk of getNeighborKeys8(c)) {
          forbiddenAdjacent.add(nk);
        }
      }
    }
  }

  for (const cell of cells) {
    if (!isWithinBounds(cell, config.boardWidth, config.boardHeight)) {
      return { valid: false, reason: 'Schiff ragt über den Spielfeldrand hinaus.', reasonCode: 'placement.outOfBounds' };
    }
    if (zone && !isInsideDeploymentZone(cell, zone)) {
      return {
        valid: false,
        reason: 'Schiff muss vollständig innerhalb deines Aufstellungssektors liegen.',
        reasonCode: 'placement.outsideZone'
      };
    }
    const key = coordKey(cell);
    if (islandSet.has(key)) {
      return { valid: false, reason: 'Schiff kollidiert mit gesperrtem Terrain (Insel).', reasonCode: 'placement.islandCollision' };
    }
    if (blockedSet.has(key)) {
      return {
        valid: false,
        reason: 'Schiff darf nicht auf einer Seemine oder Versorgungskiste platziert werden.',
        reasonCode: 'placement.blockedCell'
      };
    }
    if (occupiedByOthers.has(key)) {
      return { valid: false, reason: 'Schiffe dürfen sich nicht überlappen.', reasonCode: 'placement.overlap' };
    }
    if (!config.allowAdjacentShips && forbiddenAdjacent.has(key)) {
      return {
        valid: false,
        reason: 'Schiffe müssen mindestens 1 Feld Abstand zueinander halten (auch diagonal).',
        reasonCode: 'placement.adjacentSpacing'
      };
    }
  }

  return { valid: true };
}

/**
 * Validates Mirage's passive decoy buoy placement: must be in bounds, not on an island,
 * not on blocked cells (mines/crates), and not overlapping any own ship cell.
 */
export function canPlaceDecoyBuoy(
  coord: Coord,
  ships: ReadonlyArray<{ cells: Coord[] }>,
  terrain: TerrainState,
  config: Pick<GameModeConfig, 'boardWidth' | 'boardHeight'>,
  extra?: PlacementExtraOptions
): PlacementValidationResult {
  if (!isWithinBounds(coord, config.boardWidth, config.boardHeight)) {
    return { valid: false, reason: 'Köderboje liegt außerhalb des Spielfelds.', reasonCode: 'placement.decoyOutOfBounds' };
  }
  const key = coordKey(coord);
  const { islandSet, blockedSet } = buildBlockedCellSet(terrain, extra);
  if (islandSet.has(key)) {
    return { valid: false, reason: 'Köderboje darf nicht auf einer Insel platziert werden.', reasonCode: 'placement.decoyIsland' };
  }
  if (blockedSet.has(key)) {
    return {
      valid: false,
      reason: 'Köderboje darf nicht auf einer Seemine oder Versorgungskiste liegen.',
      reasonCode: 'placement.decoyBlocked'
    };
  }
  for (const ship of ships) {
    for (const c of ship.cells) {
      if (coordKey(c) === key) {
        return { valid: false, reason: 'Köderboje darf nicht auf einem eigenen Schiff liegen.', reasonCode: 'placement.decoyShip' };
      }
    }
  }
  return { valid: true };
}

/**
 * Validates Mirage's active ability (evasive maneuver): moves an undamaged ship
 * by up to `maxDistance` (default 2) tiles without colliding with islands, mines, ships, or bounds.
 */
export function canRelocateShip(
  ship: Pick<
    PlacedShipDto,
    'templateId' | 'length' | 'origin' | 'orientation' | 'hits' | 'isSunk'
  > & { shapeTemplate?: Pick<ShipTemplate, 'length' | 'cells'> },
  newOrigin: Coord,
  newOrientation: Orientation,
  allShips: ReadonlyArray<{ templateId: string; cells: Coord[] }>,
  terrain: TerrainState,
  config: Pick<GameModeConfig, 'boardWidth' | 'boardHeight' | 'allowAdjacentShips'>,
  maxDistance: number = MIRAGE_MAX_RELOCATE_DISTANCE,
  extra?: PlacementExtraOptions
): PlacementValidationResult {
  if (ship.isSunk || ship.hits.length > 0) {
    return { valid: false, reason: 'Nur unbeschädigte Schiffe können verlegt werden.', reasonCode: 'placement.relocateDamaged' };
  }
  const dist = manhattanDistance(ship.origin, newOrigin);
  if (dist > maxDistance) {
    return {
      valid: false,
      reason: `Schiff darf maximal um ${maxDistance} Felder verschoben werden.`,
      reasonCode: 'placement.relocateTooFar',
      reasonParams: { maxDistance }
    };
  }
  if (dist === 0 && normalizeRotation(newOrientation) === normalizeRotation(ship.orientation)) {
    return { valid: false, reason: 'Neue Position entspricht der aktuellen Position.', reasonCode: 'placement.relocateSamePos' };
  }

  return canPlaceSingleShip(
    {
      templateId: ship.templateId,
      origin: newOrigin,
      orientation: newOrientation
    },
    ship.shapeTemplate ?? ship.length,
    allShips,
    terrain,
    config,
    extra
  );
}

/**
 * Validates Aegis's active hidden sea mine placement on an untargeted, empty water cell.
 */
export function canPlaceSeaMine(
  coord: Coord,
  ships: ReadonlyArray<{ cells: Coord[] }>,
  existingMineCoords: ReadonlyArray<Coord>,
  revealedCoords: ReadonlyArray<Coord>,
  terrain: TerrainState,
  config: Pick<GameModeConfig, 'boardWidth' | 'boardHeight'>
): PlacementValidationResult {
  if (!isWithinBounds(coord, config.boardWidth, config.boardHeight)) {
    return { valid: false, reason: 'Seemine liegt außerhalb des Spielfelds.', reasonCode: 'placement.mineOutOfBounds' };
  }
  const key = coordKey(coord);
  const islandSet = new Set(terrain.islands.map(coordKey));
  if (islandSet.has(key)) {
    return { valid: false, reason: 'Seemine darf nicht auf einer Insel platziert werden.', reasonCode: 'placement.mineIsland' };
  }
  if (terrain.supplyCrates) {
    for (const crate of terrain.supplyCrates) {
      if (!crate.collected && coordKey(crate.coord) === key) {
        return {
          valid: false,
          reason: 'Seemine darf nicht auf einer Versorgungskiste platziert werden.',
          reasonCode: 'placement.mineCrate'
        };
      }
    }
  }
  for (const ship of ships) {
    for (const c of ship.cells) {
      if (coordKey(c) === key) {
        return { valid: false, reason: 'Seemine darf nicht auf einem Schiff liegen.', reasonCode: 'placement.mineShip' };
      }
    }
  }
  for (const m of existingMineCoords) {
    if (coordKey(m) === key) {
      return { valid: false, reason: 'Auf diesem Feld liegt bereits eine Seemine.', reasonCode: 'placement.mineDuplicate' };
    }
  }
  for (const r of revealedCoords) {
    if (coordKey(r) === key) {
      return { valid: false, reason: 'Seemine kann nicht auf einem bereits beschossenen Feld liegen.', reasonCode: 'placement.mineTargeted' };
    }
  }
  return { valid: true };
}

/**
 * Authoritative validation of a complete fleet submission.
 */
export function validateFleetPlacement(
  placements: ReadonlyArray<ShipPlacementInput>,
  fleet: ReadonlyArray<ShipTemplate>,
  terrain: TerrainState,
  config: Pick<GameModeConfig, 'boardWidth' | 'boardHeight' | 'allowAdjacentShips'>,
  extra?: PlacementExtraOptions
): PlacementValidationResult {
  if (!Array.isArray(placements) || placements.length !== fleet.length) {
    return {
      valid: false,
      reason: `Unvollständige Flotte: ${placements?.length ?? 0}/${fleet.length} Schiffe platziert.`,
      reasonCode: 'placement.incompleteFleet',
      reasonParams: { placed: placements?.length ?? 0, total: fleet.length }
    };
  }

  const templateMap = new Map<string, ShipTemplate>();
  for (const tmpl of fleet) {
    templateMap.set(tmpl.id, tmpl);
  }

  const seenTemplates = new Set<string>();
  const resolved: Array<{ templateId: string; cells: Coord[] }> = [];

  for (const p of placements) {
    if (!p || typeof p.templateId !== 'string') {
      return { valid: false, reason: 'Ungültige Schiffsdaten.', reasonCode: 'placement.invalidShipData' };
    }
    if (!isValidOrientation(p.orientation)) {
      return { valid: false, reason: 'Ungültige Ausrichtung.', reasonCode: 'placement.invalidOrientation' };
    }
    if (
      typeof p.origin?.x !== 'number' ||
      typeof p.origin?.y !== 'number' ||
      !Number.isInteger(p.origin.x) ||
      !Number.isInteger(p.origin.y)
    ) {
      return { valid: false, reason: 'Ungültige Koordinaten.', reasonCode: 'placement.invalidCoords' };
    }
    if (seenTemplates.has(p.templateId)) {
      return {
        valid: false,
        reason: `Schiff "${p.templateId}" wurde doppelt übermittelt.`,
        reasonCode: 'placement.duplicateShip',
        reasonParams: { ship: p.templateId }
      };
    }

    const tmpl = templateMap.get(p.templateId);
    if (!tmpl) {
      return {
        valid: false,
        reason: `Unbekannter Schiffstyp "${p.templateId}".`,
        reasonCode: 'placement.unknownShip',
        reasonParams: { ship: p.templateId }
      };
    }

    const check = canPlaceSingleShip(p, tmpl, resolved, terrain, config, extra);
    if (!check.valid) {
      return check;
    }

    seenTemplates.add(p.templateId);
    resolved.push({
      templateId: p.templateId,
      cells: computeShipCells(p.origin, tmpl, p.orientation)
    });
  }

  return { valid: true };
}

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
}

/**
 * Generates a valid random fleet placement respecting bounds, optional deployment sector,
 * islands, mines/crates, 2D ship shapes (4 rotations), existing ships, and `allowAdjacentShips`.
 * Uses randomized backtracking so even dense boards, sectors, and 2D shapes reliably succeed.
 */
export function generateRandomFleetPlacement(
  fleet: ReadonlyArray<ShipTemplate>,
  terrain: TerrainState,
  config: Pick<GameModeConfig, 'boardWidth' | 'boardHeight' | 'allowAdjacentShips'>,
  rng: () => number = Math.random,
  extra?: PlacementExtraOptions & {
    existingPlacements?: ReadonlyArray<{ templateId: string; cells: Coord[] }>;
  }
): ShipPlacementInput[] {
  // Place larger and wider (2D) ships first for best backtracking pruning
  const sortedFleet = [...fleet].sort((a, b) => {
    const aSpan = (a.cells?.length ?? a.length) + (a.cells ? 1 : 0);
    const bSpan = (b.cells?.length ?? b.length) + (b.cells ? 1 : 0);
    return bSpan - aSpan;
  });

  const zone = extra?.deploymentZone ?? null;
  const minX = zone ? zone.minX : 0;
  const minY = zone ? zone.minY : 0;
  const maxX = zone ? zone.maxX : config.boardWidth - 1;
  const maxY = zone ? zone.maxY : config.boardHeight - 1;

  const baseExisting = extra?.existingPlacements ? [...extra.existingPlacements] : [];

  // Precompute all static valid candidates per ship (bounds, sector, islands, mines, baseExisting)
  const staticCandidatesByShip: ShipPlacementInput[][] = sortedFleet.map((ship) => {
    const rotations = getDistinctRotationsForTemplate(ship);
    const list: ShipPlacementInput[] = [];
    for (const rot of rotations) {
      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          const cand: ShipPlacementInput = {
            templateId: ship.id,
            origin: { x, y },
            orientation: rot
          };
          if (canPlaceSingleShip(cand, ship, baseExisting, terrain, config, extra).valid) {
            list.push(cand);
          }
        }
      }
    }
    return list;
  });

  if (staticCandidatesByShip.some((list) => list.length === 0)) {
    throw new Error(
      'Konnte keine gültige Zufallsaufstellung für die aktuelle Kartenkonfiguration erzeugen.'
    );
  }

  const maxRestarts = 24;
  const maxNodesPerRestart = 1200;

  for (let restart = 0; restart < maxRestarts; restart += 1) {
    const chosenPlacements: ShipPlacementInput[] = [];
    const resolved: Array<{ templateId: string; cells: Coord[] }> = [...baseExisting];
    let nodesVisited = 0;

    const solve = (idx: number): boolean => {
      if (idx >= sortedFleet.length) {
        return true;
      }
      if (nodesVisited >= maxNodesPerRestart) {
        return false;
      }

      const ship = sortedFleet[idx]!;
      const pool = staticCandidatesByShip[idx]!.filter(
        (cand) => canPlaceSingleShip(cand, ship, resolved, terrain, config, extra).valid
      );
      if (pool.length === 0) {
        return false;
      }

      shuffleInPlace(pool, rng);
      for (const cand of pool) {
        nodesVisited += 1;
        if (nodesVisited > maxNodesPerRestart) {
          return false;
        }
        chosenPlacements.push(cand);
        resolved.push({
          templateId: ship.id,
          cells: computeShipCells(cand.origin, ship, cand.orientation)
        });

        if (solve(idx + 1)) {
          return true;
        }

        chosenPlacements.pop();
        resolved.pop();
      }
      return false;
    };

    if (solve(0) && chosenPlacements.length === fleet.length) {
      const byId = new Map(chosenPlacements.map((p) => [p.templateId, p]));
      return fleet.map((t) => byId.get(t.id)!);
    }
  }

  throw new Error(
    'Konnte keine gültige Zufallsaufstellung für die aktuelle Kartenkonfiguration erzeugen.'
  );
}
