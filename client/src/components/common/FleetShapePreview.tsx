import {
  COMMANDER_FLEETS,
  type CommanderId,
  type RelativeCell,
  type ShipTemplate
} from '@schiffe/shared';
import { useI18n } from '../../i18n/LanguageContext.js';
import { MarineTooltip } from './MarineTooltip.js';

export interface FleetShapePreviewProps {
  commanderId: CommanderId;
  accentColor: string;
  variant?: 'compact' | 'detailed';
}

interface NormalizedShipGrid {
  template: ShipTemplate;
  cells: RelativeCell[];
  cols: number;
  rows: number;
  isSpecial: boolean;
}

function normalizeShipTemplate(template: ShipTemplate): NormalizedShipGrid {
  const rawCells: readonly RelativeCell[] =
    template.cells && template.cells.length > 0
      ? template.cells
      : Array.from({ length: template.length }, (_, dx) => ({ dx, dy: 0 }));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const c of rawCells) {
    if (c.dx < minX) minX = c.dx;
    if (c.dy < minY) minY = c.dy;
    if (c.dx > maxX) maxX = c.dx;
    if (c.dy > maxY) maxY = c.dy;
  }

  const cells = rawCells.map((c) => ({ dx: c.dx - minX, dy: c.dy - minY }));
  const cols = Math.max(1, maxX - minX + 1);
  const rows = Math.max(1, maxY - minY + 1);
  const isSpecial = Boolean(template.cells && template.cells.length > 0 && cols > 1 && rows > 1);

  return { template, cells, cols, rows, isSpecial };
}

function MiniShipGridSvg({
  grid,
  accentColor,
  cellSize,
  gap
}: {
  grid: NormalizedShipGrid;
  accentColor: string;
  cellSize: number;
  gap: number;
}) {
  const width = grid.cols * cellSize + (grid.cols - 1) * gap;
  const height = grid.rows * cellSize + (grid.rows - 1) * gap;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="fleet-mini-svg"
      aria-hidden="true"
    >
      {grid.cells.map((c, idx) => {
        const x = c.dx * (cellSize + gap);
        const y = c.dy * (cellSize + gap);
        return (
          <rect
            key={idx}
            x={x + 0.5}
            y={y + 0.5}
            width={cellSize - 1}
            height={cellSize - 1}
            rx={1.5}
            fill={grid.isSpecial ? accentColor : '#64748b'}
            fillOpacity={grid.isSpecial ? 0.88 : 0.72}
            stroke={grid.isSpecial ? '#f8fafc' : '#94a3b8'}
            strokeOpacity={grid.isSpecial ? 0.65 : 0.45}
            strokeWidth={0.9}
          />
        );
      })}
    </svg>
  );
}

export function FleetShapePreview({
  commanderId,
  accentColor,
  variant = 'compact'
}: FleetShapePreviewProps) {
  const { t, tShip } = useI18n();
  const templates = COMMANDER_FLEETS[commanderId] ?? [];
  const grids = templates.map(normalizeShipTemplate);

  if (variant === 'detailed') {
    return (
      <div className="fleet-preview-detailed">
        {grids.map((g) => {
          const shipName = tShip(g.template.id, g.template.name);
          return (
            <div
              key={g.template.id}
              className={`fleet-preview-tile ${g.isSpecial ? 'is-special' : ''}`}
              style={g.isSpecial ? { borderColor: accentColor } : undefined}
            >
              <div className="fleet-preview-tile-canvas">
                <MiniShipGridSvg
                  grid={g}
                  accentColor={accentColor}
                  cellSize={12}
                  gap={2}
                />
              </div>
              <div className="fleet-preview-tile-meta">
                <span className="fleet-preview-tile-name">{shipName}</span>
                <span className="fleet-preview-tile-sub">
                  {t('fleetPreview.cellsCount', { count: g.cells.length })}
                  {g.isSpecial && (
                    <span
                      className="fleet-preview-special-pill"
                      style={{ borderColor: accentColor, color: accentColor }}
                    >
                      {t('fleetPreview.specialBadge')}
                    </span>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="fleet-preview-compact">
      {grids.map((g) => {
        const shipName = tShip(g.template.id, g.template.name);
        const tooltipText = g.isSpecial
          ? t('fleetPreview.tooltipSpecial', { name: shipName, count: g.cells.length })
          : t('fleetPreview.tooltipStandard', { name: shipName, count: g.cells.length });

        return (
          <MarineTooltip key={g.template.id} content={tooltipText}>
            <div
              className={`fleet-preview-chip ${g.isSpecial ? 'is-special' : ''}`}
              style={g.isSpecial ? { borderColor: accentColor } : undefined}
            >
              <MiniShipGridSvg
                grid={g}
                accentColor={accentColor}
                cellSize={8}
                gap={1.5}
              />
              <span className="fleet-preview-chip-len">{g.cells.length}</span>
            </div>
          </MarineTooltip>
        );
      })}
    </div>
  );
}
