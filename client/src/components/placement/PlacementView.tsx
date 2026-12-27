import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SHARED_ARENA_BOARD_ID,
  canPlaceDecoyBuoy,
  canPlaceSingleShip,
  computeShipCells,
  formatCoord,
  generateRandomFleetPlacement,
  getFleetForPlayer,
  normalizeRotation,
  rotateOrientationClockwise,
  type Coord,
  type DecoyBuoyDto,
  type Orientation,
  type PlacedShipDto,
  type SanitizedRoomState,
  type ShipPlacementInput
} from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';
import { useI18n } from '../../i18n/LanguageContext.js';
import { OWN_BOARD_PALETTE } from '../../themes/boardColors.js';
import { BoardViewport, type GhostCellOverlay } from '../board/BoardViewport.js';
import { ShipSilhouetteIcon } from '../portraits/ShipSilhouetteIcon.js';

export interface PlacementViewProps {
  room: SanitizedRoomState;
  busy: boolean;
  onLockPlacement: (ships: ShipPlacementInput[], decoyCoord?: Coord | null) => Promise<boolean>;
  onUnlockPlacement: () => void;
}

export function PlacementView({
  room,
  busy,
  onLockPlacement,
  onUnlockPlacement
}: PlacementViewProps) {
  const { t, tShip } = useI18n();
  const me = room.players.find((p) => p.id === room.viewerId) ?? null;
  const boardKey = room.modeConfig.sharedBoard ? SHARED_ARENA_BOARD_ID : room.viewerId;
  const ownBoard = room.boards[boardKey] ?? room.boards[room.viewerId];
  const fleet = useMemo(
    () => getFleetForPlayer(room.modeConfig, me?.commander.commanderId),
    [me?.commander.commanderId, room.modeConfig]
  );
  const deploymentZone = ownBoard?.ownDeploymentZone ?? null;
  const blockedCoords = useMemo(() => {
    const list: Coord[] = [];
    if (ownBoard?.ownMines) {
      for (const m of ownBoard.ownMines) {
        if (!m.triggered) list.push(m.coord);
      }
    }
    if (ownBoard?.terrain.supplyCrates) {
      for (const c of ownBoard.terrain.supplyCrates) {
        if (!c.collected) list.push(c.coord);
      }
    }
    return list;
  }, [ownBoard?.ownMines, ownBoard?.terrain.supplyCrates]);

  const isLocked = Boolean(me?.placementLocked);
  const isSpectator = room.viewerRole === 'spectator';
  const isMirage = Boolean(
    room.modeConfig.commanderAbilitiesEnabled && me?.commander.commanderId === 'mirage'
  );

  const [placedMap, setPlacedMap] = useState<Map<string, ShipPlacementInput>>(() => {
    const initial = new Map<string, ShipPlacementInput>();
    if (ownBoard?.ownShips.length) {
      for (const s of ownBoard.ownShips) {
        if (!s.ownerId || s.ownerId === room.viewerId) {
          initial.set(s.templateId, {
            templateId: s.templateId,
            origin: s.origin,
            orientation: s.orientation
          });
        }
      }
    }
    return initial;
  });

  const [decoyCoord, setDecoyCoord] = useState<Coord | null>(() => {
    const existing = ownBoard?.ownDecoys.find((d) => d.ownerId === room.viewerId);
    return existing ? existing.coord : null;
  });
  const [placingDecoy, setPlacingDecoy] = useState<boolean>(false);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(() => {
    const firstUnplaced = fleet.find((f) => !placedMap.has(f.id));
    return firstUnplaced ? firstUnplaced.id : null;
  });
  const [draggingTemplateId, setDraggingTemplateId] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<Orientation>(0);
  const [hoverCoord, setHoverCoord] = useState<Coord | null>(null);

  const toggleOrientation = useCallback(() => {
    if (isLocked || isSpectator) return;
    soundEngine.uiClick();
    setOrientation((prev) => rotateOrientationClockwise(prev));
  }, [isLocked, isSpectator]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        toggleOrientation();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleOrientation]);

  const resolvedPlacedShips: PlacedShipDto[] = useMemo(() => {
    if (isLocked && ownBoard?.ownShips.length) {
      return ownBoard.ownShips.filter((s) => !s.ownerId || s.ownerId === room.viewerId);
    }
    const list: PlacedShipDto[] = [];
    for (const tmpl of fleet) {
      const p = placedMap.get(tmpl.id);
      if (!p) continue;
      list.push({
        templateId: tmpl.id,
        shipClass: tmpl.shipClass,
        name: tmpl.name,
        length: tmpl.length,
        isFlagship: Boolean(tmpl.isFlagship),
        origin: p.origin,
        orientation: p.orientation,
        cells: computeShipCells(p.origin, tmpl, p.orientation),
        hits: [],
        isSunk: false
      });
    }
    return list;
  }, [fleet, isLocked, ownBoard?.ownShips, placedMap, room.viewerId]);

  const activeTemplateId = draggingTemplateId ?? selectedTemplateId;

  const ghostCells: GhostCellOverlay[] = useMemo(() => {
    if (isLocked || isSpectator || !hoverCoord || !ownBoard) {
      return [];
    }

    if (placingDecoy && isMirage) {
      const valid = canPlaceDecoyBuoy(
        hoverCoord,
        resolvedPlacedShips,
        ownBoard.terrain,
        room.modeConfig,
        { blockedCoords }
      ).valid;
      return [{ coord: hoverCoord, tone: valid ? 'ability' : 'invalid' }];
    }

    if (!activeTemplateId) return [];
    const tmpl = fleet.find((f) => f.id === activeTemplateId);
    if (!tmpl) return [];

    const candidate: ShipPlacementInput = {
      templateId: tmpl.id,
      origin: hoverCoord,
      orientation
    };
    const valid = canPlaceSingleShip(
      candidate,
      tmpl,
      resolvedPlacedShips,
      ownBoard.terrain,
      room.modeConfig,
      { deploymentZone, blockedCoords }
    ).valid;

    return computeShipCells(hoverCoord, tmpl, orientation)
      .filter(
        (c) =>
          c.x >= 0 &&
          c.y >= 0 &&
          c.x < room.modeConfig.boardWidth &&
          c.y < room.modeConfig.boardHeight
      )
      .map((coord) => ({
        coord,
        tone: valid ? 'valid' : 'invalid'
      }));
  }, [
    activeTemplateId,
    blockedCoords,
    deploymentZone,
    fleet,
    hoverCoord,
    isLocked,
    isMirage,
    isSpectator,
    orientation,
    ownBoard,
    placingDecoy,
    resolvedPlacedShips,
    room.modeConfig
  ]);

  const tryPlaceShip = useCallback(
    (templateId: string, coord: Coord): boolean => {
      if (isLocked || isSpectator || !ownBoard) return false;
      const tmpl = fleet.find((f) => f.id === templateId);
      if (!tmpl) return false;

      const candidate: ShipPlacementInput = {
        templateId: tmpl.id,
        origin: coord,
        orientation
      };
      const check = canPlaceSingleShip(
        candidate,
        tmpl,
        resolvedPlacedShips,
        ownBoard.terrain,
        room.modeConfig,
        { deploymentZone, blockedCoords }
      );
      if (!check.valid) return false;

      soundEngine.uiClick();
      const nextMap = new Map(placedMap);
      nextMap.set(tmpl.id, candidate);
      setPlacedMap(nextMap);

      // Clear decoy if new ship overlaps it
      if (decoyCoord) {
        const newCells = computeShipCells(coord, tmpl, orientation);
        if (newCells.some((c) => c.x === decoyCoord.x && c.y === decoyCoord.y)) {
          setDecoyCoord(null);
        }
      }

      const nextUnplaced = fleet.find((f) => !nextMap.has(f.id));
      setSelectedTemplateId(nextUnplaced ? nextUnplaced.id : null);
      return true;
    },
    [
      blockedCoords,
      decoyCoord,
      deploymentZone,
      fleet,
      isLocked,
      isSpectator,
      orientation,
      ownBoard,
      placedMap,
      resolvedPlacedShips,
      room.modeConfig
    ]
  );

  const pickUpPlacedShip = useCallback(
    (ship: PlacedShipDto) => {
      soundEngine.uiClick();
      setPlacingDecoy(false);
      setPlacedMap((prev) => {
        const next = new Map(prev);
        next.delete(ship.templateId);
        return next;
      });
      setOrientation(ship.orientation);
      setSelectedTemplateId(ship.templateId);
    },
    []
  );

  const handleBoardClick = (coord: Coord) => {
    if (isLocked || isSpectator || !ownBoard) return;

    if (placingDecoy && isMirage) {
      const check = canPlaceDecoyBuoy(
        coord,
        resolvedPlacedShips,
        ownBoard.terrain,
        room.modeConfig
      );
      if (check.valid) {
        soundEngine.abilityTrigger();
        setDecoyCoord(coord);
        setPlacingDecoy(false);
      }
      return;
    }

    const clickedExisting = resolvedPlacedShips.find((s) =>
      s.cells.some((c) => c.x === coord.x && c.y === coord.y)
    );

    if (!selectedTemplateId) {
      if (clickedExisting) {
        pickUpPlacedShip(clickedExisting);
      }
      return;
    }

    // Try placing the currently selected ship first
    const placed = tryPlaceShip(selectedTemplateId, coord);
    if (!placed && clickedExisting) {
      // Clicking an already placed ship picks it up so it can be repositioned
      pickUpPlacedShip(clickedExisting);
    }
  };

  const handleShipDragStart = (coord: Coord): boolean => {
    if (isLocked || isSpectator || placingDecoy) return false;
    const ship = resolvedPlacedShips.find((s) =>
      s.cells.some((c) => c.x === coord.x && c.y === coord.y)
    );
    if (!ship) return false;
    setOrientation(ship.orientation);
    setDraggingTemplateId(ship.templateId);
    setSelectedTemplateId(ship.templateId);
    return true;
  };

  const handleShipDragDrop = (coord: Coord) => {
    if (draggingTemplateId) {
      tryPlaceShip(draggingTemplateId, coord);
      setDraggingTemplateId(null);
    }
  };

  const handleShipDragCancel = () => {
    setDraggingTemplateId(null);
  };

  const handleExternalDrop = (coord: Coord, templateId: string) => {
    setDraggingTemplateId(null);
    if (templateId === '__decoy__' && isMirage && ownBoard) {
      if (canPlaceDecoyBuoy(coord, resolvedPlacedShips, ownBoard.terrain, room.modeConfig).valid) {
        soundEngine.abilityTrigger();
        setDecoyCoord(coord);
        setPlacingDecoy(false);
      }
      return;
    }
    tryPlaceShip(templateId, coord);
  };

  const handleRandomize = () => {
    if (isLocked || isSpectator || !ownBoard) return;
    soundEngine.uiClick();
    const generated = generateRandomFleetPlacement(
      fleet,
      ownBoard.terrain,
      room.modeConfig,
      Math.random,
      { deploymentZone, blockedCoords }
    );
    const nextMap = new Map<string, ShipPlacementInput>();
    for (const p of generated) {
      nextMap.set(p.templateId, p);
    }
    setPlacedMap(nextMap);
    setSelectedTemplateId(null);
    setPlacingDecoy(false);

    if (isMirage) {
      const shipsForCheck = generated.map((p) => {
        const tmpl = fleet.find((f) => f.id === p.templateId)!;
        return { cells: computeShipCells(p.origin, tmpl, p.orientation) };
      });
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const c: Coord = {
          x: Math.floor(Math.random() * room.modeConfig.boardWidth),
          y: Math.floor(Math.random() * room.modeConfig.boardHeight)
        };
        if (
          canPlaceDecoyBuoy(c, shipsForCheck, ownBoard.terrain, room.modeConfig, {
            blockedCoords
          }).valid
        ) {
          setDecoyCoord(c);
          break;
        }
      }
    }
  };

  const handleClear = () => {
    if (isLocked || isSpectator) return;
    soundEngine.uiClick();
    setPlacedMap(new Map());
    setDecoyCoord(null);
    setPlacingDecoy(false);
    setSelectedTemplateId(fleet[0]?.id ?? null);
  };

  const handleLock = async () => {
    const allShips = fleet
      .map((f) => placedMap.get(f.id))
      .filter((p): p is ShipPlacementInput => Boolean(p));
    if (allShips.length !== fleet.length) return;
    await onLockPlacement(allShips, isMirage ? decoyCoord : undefined);
  };

  const decoysForCanvas: DecoyBuoyDto[] = useMemo(() => {
    if (!decoyCoord || !me) return [];
    return [{ ownerId: me.id, coord: decoyCoord, triggered: false }];
  }, [decoyCoord, me]);

  if (isSpectator) {
    return (
      <section className="cic-panel">
        <div className="spectator-banner">{t('placement.spectatorBanner')}</div>
        <h2 style={{ marginTop: 12 }}>{t('placement.inProgress')}</h2>
        <div className="placement-player-pills" style={{ marginTop: 10 }}>
          {room.players.map((p) => (
            <span key={p.id} className={`ready-badge ${p.placementLocked ? 'is-ready' : ''}`}>
              {p.name}: {p.placementLocked ? t('placement.locked') : t('placement.placing')}
            </span>
          ))}
        </div>
      </section>
    );
  }

  const allPlaced = placedMap.size === fleet.length;
  const dimsLabel = `${room.modeConfig.boardWidth}×${room.modeConfig.boardHeight}`;

  return (
    <div className="placement-layout">
      <div className="placement-board-col">
        <BoardViewport
          width={room.modeConfig.boardWidth}
          height={room.modeConfig.boardHeight}
          boardOwnerId={boardKey}
          viewerId={room.viewerId}
          boardPalette={OWN_BOARD_PALETTE}
          title={
            room.modeConfig.sharedBoard
              ? t('placement.sharedTitle')
              : t('placement.ownTitle')
          }
          subtitle={
            hoverCoord
              ? t('placement.hoverSubtitle', { coord: formatCoord(hoverCoord) })
              : room.modeConfig.allowAdjacentShips
                ? t('placement.adjacentSubtitle', { dims: dimsLabel })
                : t('placement.spacingSubtitle', { dims: dimsLabel })
          }
          terrain={ownBoard?.terrain ?? { islands: [] }}
          ships={resolvedPlacedShips}
          decoys={decoysForCanvas}
          mines={ownBoard?.ownMines ?? []}
          deploymentZone={deploymentZone}
          ghostCells={ghostCells}
          interactive={!isLocked}
          largeBoard={room.modeConfig.boardWidth > 12}
          cursorStyle={draggingTemplateId ? 'grab' : 'pointer'}
          onCellClick={handleBoardClick}
          onCellRightClick={() => toggleOrientation()}
          onCellHover={setHoverCoord}
          onShipDragStart={handleShipDragStart}
          onShipDragDrop={handleShipDragDrop}
          onShipDragCancel={handleShipDragCancel}
          onExternalDrop={handleExternalDrop}
        />
      </div>

      <section className="cic-panel placement-dock">
        <div className="panel-header">
          <h2>{t('placement.dockTitle', { placed: placedMap.size, total: fleet.length })}</h2>
          <span className="panel-tag">{t('placement.rotateTag')}</span>
        </div>

        <div className="placement-controls">
          <button
            type="button"
            className="cic-btn cic-btn-secondary"
            disabled={isLocked}
            onClick={toggleOrientation}
          >
            {t('placement.orientationBtn', { deg: normalizeRotation(orientation) })}
          </button>

          <div className="placement-btn-row">
            <button
              type="button"
              className="cic-btn cic-btn-secondary"
              disabled={isLocked}
              onClick={handleRandomize}
            >
              {t('placement.randomize')}
            </button>
            <button
              type="button"
              className="cic-btn cic-btn-ghost"
              disabled={isLocked || (placedMap.size === 0 && !decoyCoord)}
              onClick={handleClear}
            >
              {t('placement.reset')}
            </button>
          </div>
        </div>

        <div className="fleet-dock-list">
          {fleet.map((ship) => {
            const isPlaced = placedMap.has(ship.id);
            const isSelected = !placingDecoy && selectedTemplateId === ship.id;

            return (
              <button
                key={ship.id}
                type="button"
                disabled={isLocked}
                draggable={!isLocked}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/plain', ship.id);
                  setPlacingDecoy(false);
                  setDraggingTemplateId(ship.id);
                  setSelectedTemplateId(ship.id);
                }}
                onDragEnd={() => setDraggingTemplateId(null)}
                className={`dock-ship-item ${isSelected ? 'is-selected' : ''} ${isPlaced ? 'is-placed' : ''}`}
                onClick={() => {
                  soundEngine.uiClick();
                  setPlacingDecoy(false);
                  setSelectedTemplateId(ship.id);
                }}
              >
                <div className="dock-ship-main">
                  <div className="dock-ship-title">
                    <span className="ship-class-code">{ship.shipClass}</span>
                    <strong>{tShip(ship.id, ship.name)}</strong>
                  </div>
                  <div className="dock-ship-visual">
                    <ShipSilhouetteIcon shipClass={ship.shipClass} length={ship.length} />
                    <div className="dock-ship-blocks">
                      {Array.from({ length: ship.length }, (_, idx) => (
                        <span key={idx} className="ship-block-pip" />
                      ))}
                    </div>
                  </div>
                </div>
                <span className="dock-ship-state">
                  {isPlaced ? t('placement.shipReady') : t('placement.shipCells', { length: ship.length })}
                </span>
              </button>
            );
          })}

          {isMirage && (
            <button
              type="button"
              disabled={isLocked}
              draggable={!isLocked}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', '__decoy__');
                setPlacingDecoy(true);
              }}
              className={`dock-ship-item is-decoy ${placingDecoy ? 'is-selected' : ''} ${decoyCoord ? 'is-placed' : ''}`}
              onClick={() => {
                soundEngine.uiClick();
                setPlacingDecoy((p) => !p);
              }}
            >
              <div>
                <div className="dock-ship-title">
                  <span className="ship-class-code" style={{ color: '#c084fc' }}>
                    MIRAGE
                  </span>
                  <strong>{t('placement.decoyTitle')}</strong>
                </div>
                <div className="cic-hint" style={{ fontSize: 11 }}>
                  {t('placement.decoyHint')}
                </div>
              </div>
              <span className="dock-ship-state">
                {decoyCoord ? formatCoord(decoyCoord) : t('placement.optional')}
              </span>
            </button>
          )}
        </div>

        <div className="placement-status-box">
          <div className="cic-label">{t('placement.readinessTitle')}</div>
          <div className="placement-player-pills">
            {room.players.map((p) => (
              <span key={p.id} className={`ready-badge ${p.placementLocked ? 'is-ready' : ''}`}>
                {p.name}: {p.placementLocked ? t('staging.readyBadge') : t('placement.placing')}
              </span>
            ))}
          </div>

          {!isLocked ? (
            <button
              type="button"
              className="cic-btn cic-btn-primary cic-btn-block cic-btn-launch"
              disabled={!allPlaced || busy}
              onClick={handleLock}
            >
              {t('placement.launchBtn')}
            </button>
          ) : (
            <button
              type="button"
              className="cic-btn cic-btn-ghost cic-btn-block"
              onClick={onUnlockPlacement}
            >
              {t('placement.unlockBtn')}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
