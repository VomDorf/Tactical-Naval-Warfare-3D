export interface Coord {
  x: number;
  y: number;
}

export interface RelativeCell {
  dx: number;
  dy: number;
}

export type ShipRotation = 0 | 90 | 180 | 270;

/**
 * Supports 4-way 90-degree rotations (`0 | 90 | 180 | 270`) as well as
 * legacy `'H'` (0°) and `'V'` (90°) shorthands for linear ships.
 */
export type Orientation = ShipRotation | 'H' | 'V';

export interface DeploymentZoneDto {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type CellMarkerState =
  | 'hit'
  | 'miss'
  | 'sunk'
  | 'shielded'
  | 'repaired'
  | 'mine_triggered'
  | 'decoy_revealed'
  | 'crate_opened';

export interface ShipTemplate {
  id: string;
  shipClass: string;
  name: string;
  /** Total hit points / number of cells occupied by this ship. */
  length: number;
  /**
   * Optional relative 2D cell offsets for non-linear ships (0° orientation).
   * When omitted, defaults to a horizontal line `[{ dx: 0, dy: 0 }, ..., { dx: length - 1, dy: 0 }]`.
   */
  cells?: ReadonlyArray<RelativeCell>;
  /** Marks the commander's flagship (for Ironclad's shield & Aegis's ECM aura). */
  isFlagship?: boolean;
}

export interface ShipPlacementInput {
  templateId: string;
  origin: Coord;
  orientation: Orientation;
}

export interface PlacedShipDto {
  templateId: string;
  shipClass: string;
  name: string;
  length: number;
  origin: Coord;
  orientation: Orientation;
  cells: Coord[];
  hits: Coord[];
  isSunk: boolean;
  isFlagship?: boolean;
  /** Optional owner ID for shared-arena modes (e.g. Battle Royale). */
  ownerId?: string;
}

export interface SunkShipDto {
  templateId: string;
  shipClass: string;
  name: string;
  length: number;
  origin: Coord;
  orientation: Orientation;
  cells: Coord[];
  isFlagship?: boolean;
  /** Optional owner ID for shared-arena modes (e.g. Battle Royale). */
  ownerId?: string;
}

export interface RemainingShipSummary {
  templateId: string;
  shipClass: string;
  name: string;
  length: number;
  isSunk: boolean;
  isFlagship?: boolean;
}

export type I18nParams = Record<string, string | number | undefined>;

export type ErrorCode =
  | 'INVALID_PAYLOAD'
  | 'INVALID_PHASE'
  | 'INVALID_CONFIG'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'TEAM_FULL'
  | 'WRONG_PASSWORD'
  | 'UNAUTHORIZED'
  | 'NOT_READY'
  | 'INVALID_PLACEMENT'
  | 'NOT_YOUR_TURN'
  | 'PLAYER_ELIMINATED'
  | 'CELL_ALREADY_TARGETED'
  | 'OUT_OF_BOUNDS'
  | 'INVALID_TARGET'
  | 'INVALID_ABILITY_TARGET'
  | 'INSUFFICIENT_ENERGY'
  | 'ABILITY_ON_COOLDOWN'
  | 'ABILITY_USED_THIS_TURN'
  | 'COMMANDERS_DISABLED'
  | 'SPECTATORS_DISABLED'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export function coordKey(c: Coord): string {
  return `${c.x},${c.y}`;
}

export function coordsEqual(a: Coord, b: Coord): boolean {
  return a.x === b.x && a.y === b.y;
}

export function manhattanDistance(a: Coord, b: Coord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function chebyshevDistance(a: Coord, b: Coord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function formatCoord(c: Coord): string {
  const col =
    c.x < 26
      ? String.fromCharCode(65 + c.x)
      : `${String.fromCharCode(65 + Math.floor(c.x / 26) - 1)}${String.fromCharCode(65 + (c.x % 26))}`;
  return `${col}${c.y + 1}`;
}

export function isValidOrientation(value: unknown): value is Orientation {
  return (
    value === 'H' ||
    value === 'V' ||
    value === 0 ||
    value === 90 ||
    value === 180 ||
    value === 270
  );
}

export function normalizeRotation(orientation: Orientation): ShipRotation {
  if (orientation === 'H' || orientation === 0) return 0;
  if (orientation === 'V' || orientation === 90) return 90;
  if (orientation === 180) return 180;
  return 270;
}

export function rotateOrientationClockwise(orientation: Orientation): ShipRotation {
  const deg = normalizeRotation(orientation);
  return (((deg + 90) % 360) as ShipRotation);
}

export function getTemplateRelativeCells(
  shapeOrLength: number | Pick<ShipTemplate, 'length' | 'cells'> | ReadonlyArray<RelativeCell>
): RelativeCell[] {
  if (typeof shapeOrLength === 'number') {
    const cells: RelativeCell[] = [];
    for (let i = 0; i < shapeOrLength; i += 1) {
      cells.push({ dx: i, dy: 0 });
    }
    return cells;
  }
  if (Array.isArray(shapeOrLength)) {
    return shapeOrLength.map((c) => ({ dx: c.dx, dy: c.dy }));
  }
  const tmpl = shapeOrLength as Pick<ShipTemplate, 'length' | 'cells'>;
  if (tmpl.cells && tmpl.cells.length > 0) {
    return tmpl.cells.map((c) => ({ dx: c.dx, dy: c.dy }));
  }
  const cells: RelativeCell[] = [];
  for (let i = 0; i < tmpl.length; i += 1) {
    cells.push({ dx: i, dy: 0 });
  }
  return cells;
}

/**
 * Rotates relative 2D cell offsets clockwise by 0°, 90°, 180°, or 270°
 * and normalizes the bounding box so `minDx === 0` and `minDy === 0`.
 */
export function rotateRelativeCells(
  cells: ReadonlyArray<RelativeCell>,
  orientation: Orientation
): RelativeCell[] {
  const rot = normalizeRotation(orientation);
  const rotated = cells.map(({ dx, dy }) => {
    switch (rot) {
      case 0:
        return { dx, dy };
      case 90:
        return { dx: -dy, dy: dx };
      case 180:
        return { dx: -dx, dy: -dy };
      case 270:
        return { dx: dy, dy: -dx };
    }
  });

  if (rotated.length === 0) return [];
  let minDx = rotated[0]!.dx;
  let minDy = rotated[0]!.dy;
  for (let i = 1; i < rotated.length; i += 1) {
    if (rotated[i]!.dx < minDx) minDx = rotated[i]!.dx;
    if (rotated[i]!.dy < minDy) minDy = rotated[i]!.dy;
  }

  return rotated.map((c) => ({ dx: c.dx - minDx, dy: c.dy - minDy }));
}

export function isLinearTemplate(
  template: Pick<ShipTemplate, 'length' | 'cells'>
): boolean {
  const cells = getTemplateRelativeCells(template);
  if (cells.length <= 1) return true;
  const allSameY = cells.every((c) => c.dy === cells[0]!.dy);
  const allSameX = cells.every((c) => c.dx === cells[0]!.dx);
  return allSameY || allSameX;
}

export function getDistinctRotationsForTemplate(
  template: Pick<ShipTemplate, 'length' | 'cells'>
): ShipRotation[] {
  const base = getTemplateRelativeCells(template);
  const allRotations: ShipRotation[] = [0, 90, 180, 270];
  const seen = new Set<string>();
  const distinct: ShipRotation[] = [];

  for (const rot of allRotations) {
    const norm = rotateRelativeCells(base, rot)
      .map((c) => `${c.dx},${c.dy}`)
      .sort()
      .join('|');
    if (!seen.has(norm)) {
      seen.add(norm);
      distinct.push(rot);
    }
  }
  return distinct;
}

export function computeShipCells(
  origin: Coord,
  shapeOrLength: number | Pick<ShipTemplate, 'length' | 'cells'> | ReadonlyArray<RelativeCell>,
  orientation: Orientation
): Coord[] {
  const base = getTemplateRelativeCells(shapeOrLength);
  const rotated = rotateRelativeCells(base, orientation);
  return rotated.map((c) => ({
    x: origin.x + c.dx,
    y: origin.y + c.dy
  }));
}
