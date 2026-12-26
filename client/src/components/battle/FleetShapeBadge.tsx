import {
  coordKey,
  getFleetForPlayer,
  type CommanderId,
  type GameModeConfig,
  type PlacedShipDto,
  type RelativeCell,
  type RemainingShipSummary
} from '@schiffe/shared';
import { useI18n } from '../../i18n/LanguageContext.js';

export interface FleetShapeHudProps {
  label: string;
  fleetStatus: ReadonlyArray<RemainingShipSummary>;
  modeConfig: GameModeConfig;
  commanderId?: CommanderId | null;
  /** Provided for own/ally ships so individual damaged cells are shown accurately. */
  ownShips?: ReadonlyArray<PlacedShipDto>;
}

interface CellStatus {
  dx: number;
  dy: number;
  state: 'intact' | 'damaged' | 'sunk';
}

function getShipShapeCells(
  summary: RemainingShipSummary,
  templateCells: ReadonlyArray<RelativeCell> | undefined,
  placedShip: PlacedShipDto | undefined
): { cols: number; rows: number; cells: CellStatus[] } {
  // If we have the actual placed own ship, render its exact normalized shape & damaged cells
  if (placedShip && placedShip.cells.length > 0) {
    const minX = Math.min(...placedShip.cells.map((c) => c.x));
    const minY = Math.min(...placedShip.cells.map((c) => c.y));
    const hitSet = new Set(placedShip.hits.map((h) => coordKey(h)));

    // Normalize orientation visually to compact horizontal aspect if strictly vertical linear
    const rawCells = placedShip.cells.map((c) => ({
      dx: c.x - minX,
      dy: c.y - minY,
      hit: hitSet.has(coordKey(c))
    }));
    const rawCols = Math.max(...rawCells.map((c) => c.dx)) + 1;
    const rawRows = Math.max(...rawCells.map((c) => c.dy)) + 1;

    // If it's a vertical 1xN line, rotate 90° so it fits compactly in the HUD strip
    const rotateLine = rawCols === 1 && rawRows > 1;
    const cells: CellStatus[] = rawCells.map((c) => ({
      dx: rotateLine ? c.dy : c.dx,
      dy: rotateLine ? 0 : c.dy,
      state: summary.isSunk || placedShip.isSunk ? 'sunk' : c.hit ? 'damaged' : 'intact'
    }));
    return {
      cols: rotateLine ? rawRows : rawCols,
      rows: rotateLine ? 1 : rawRows,
      cells
    };
  }

  // Otherwise use the commander's 2D template shape (or classic horizontal line)
  const baseCells: ReadonlyArray<RelativeCell> =
    templateCells && templateCells.length > 0
      ? templateCells
      : Array.from({ length: summary.length }, (_, i) => ({ dx: i, dy: 0 }));

  const minX = Math.min(...baseCells.map((c) => c.dx));
  const minY = Math.min(...baseCells.map((c) => c.dy));
  const cells: CellStatus[] = baseCells.map((c) => ({
    dx: c.dx - minX,
    dy: c.dy - minY,
    state: summary.isSunk ? 'sunk' : 'intact'
  }));
  const cols = Math.max(...cells.map((c) => c.dx)) + 1;
  const rows = Math.max(...cells.map((c) => c.dy)) + 1;
  return { cols, rows, cells };
}

export function FleetShapeHud({
  label,
  fleetStatus,
  modeConfig,
  commanderId,
  ownShips
}: FleetShapeHudProps) {
  const { t, tShip } = useI18n();
  const fleetTemplates = getFleetForPlayer(modeConfig, commanderId);
  const templateById = new Map(fleetTemplates.map((t) => [t.id, t]));
  const placedById = new Map((ownShips ?? []).map((s) => [s.templateId, s]));
  const afloatCount = fleetStatus.filter((s) => !s.isSunk).length;

  return (
    <div className="fleet-hud-panel">
      <div className="fleet-hud-head">
        <span className="fleet-hud-label">{label}</span>
        <span className="fleet-hud-count">
          {afloatCount}/{fleetStatus.length}
        </span>
      </div>

      <div className="fleet-shape-list">
        {fleetStatus.map((ship) => {
          const tmpl = templateById.get(ship.templateId);
          const placed = placedById.get(ship.templateId);
          const { cols, rows, cells } = getShipShapeCells(ship, tmpl?.cells, placed);
          const dmgCount = placed ? placed.hits.length : 0;

          const localizedName = tShip(ship.templateId, ship.name);
          const tooltip = `${t('fleet.tooltipBase', { name: localizedName, length: ship.length })}${
            ship.isSunk
              ? t('fleet.tooltipSunk')
              : dmgCount > 0
                ? t('fleet.tooltipDamaged', { damaged: dmgCount, length: ship.length })
                : ''
          }`;

          return (
            <div
              key={ship.templateId}
              className={`fleet-shape-card ${ship.isSunk ? 'is-sunk' : dmgCount > 0 ? 'is-damaged' : 'is-intact'}`}
              title={tooltip}
            >
              <div
                className="fleet-shape-grid"
                style={{
                  gridTemplateColumns: `repeat(${cols}, 9px)`,
                  gridTemplateRows: `repeat(${rows}, 9px)`
                }}
              >
                {cells.map((cell, i) => (
                  <span
                    key={i}
                    className={`fleet-shape-cell state-${cell.state}`}
                    style={{
                      gridColumn: cell.dx + 1,
                      gridRow: cell.dy + 1
                    }}
                  />
                ))}
              </div>
              {ship.isSunk && <span className="fleet-shape-strike" aria-hidden="true" />}
              <span className="fleet-shape-name">{ship.shipClass}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
