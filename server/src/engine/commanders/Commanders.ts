import {
  AEGIS_JAMMING_RADIUS,
  AEGIS_MINE_ENERGY_DRAIN,
  COMMANDER_BY_ID,
  MIRAGE_MAX_RELOCATE_DISTANCE,
  SHARED_ARENA_BOARD_ID,
  VALKYRIE_SONAR_RADIUS,
  canPlaceSeaMine,
  canRelocateShip,
  checkCellTargetable,
  chebyshevDistance,
  computeShipCells,
  coordKey,
  formatCoord,
  getAreaCells,
  getCrossCells,
  isWithinBounds,
  type BattleRealtimeEvent,
  type CrossSalvoImpactDto,
  type IntelZoneDto,
  type SeaMineDto
} from '@schiffe/shared';
import type { InternalPlayerBoard, InternalPlayerState, InternalRoomState } from '../InternalState.js';
import { resolveCellImpact } from '../impactResolver.js';
import { getGameModeStrategy } from '../modes/index.js';
import type { ServerCommanderDefinition } from './CommanderTypes.js';

function getOwnBoard(room: InternalRoomState, player: InternalPlayerState): InternalPlayerBoard | undefined {
  if (room.modeConfig.sharedBoard) {
    return room.boards.get(SHARED_ARENA_BOARD_ID);
  }
  return room.boards.get(player.id);
}

function isAllied(
  room: InternalRoomState,
  playerA: InternalPlayerState,
  playerBId: string
): boolean {
  if (playerA.id === playerBId) return true;
  if (!room.modeConfig.teamsEnabled || !playerA.teamId) return false;
  return room.players.get(playerBId)?.teamId === playerA.teamId;
}

/**
 * 1. Admiral "Ironclad"
 * Passive: Flagship absorbs 1st hit (handled in impactResolver + onMatchStart).
 * Active: Emergency Repair — heal 1 damaged segment of an unsunk own ship,
 *         cleanly removing the hit marker so the cell is intact & targetable again.
 */
export const IroncladCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.ironclad,
  passiveHooks: {
    onMatchStart(ctx) {
      ctx.player.commander.flagshipShieldActive = true;
    },
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.ironclad.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input) {
    const { room, player } = ctx;
    const coord = input.coord;
    if (!coord) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Notfall-Reparatur benötigt die Koordinate eines beschädigten Segments.'
      };
    }

    const board = getOwnBoard(room, player);
    if (!board || !isWithinBounds(coord, board.width, board.height)) {
      return {
        ok: false,
        errorCode: 'OUT_OF_BOUNDS',
        errorMessage: 'Koordinate liegt außerhalb des Spielfelds.'
      };
    }

    const key = coordKey(coord);
    const ship = board.ships.find(
      (s) => s.ownerId === player.id && !s.isSunk && s.hitKeys.has(key)
    );
    if (!ship) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Kein beschädigtes Segment eines intakten eigenen Schiffs an dieser Koordinate.'
      };
    }

    // Remove hit from ship and explicitly mark the cell as 'repaired' (with wasRepaired: true).
    // NEVER convert a repaired cell into 'miss'; this keeps it clearly distinguishable for the
    // opponent and allows it to be targeted again exactly once.
    ship.hitKeys.delete(key);
    const prevShot = board.incomingShots.get(key);
    board.incomingShots.set(key, {
      coord: { ...coord },
      state: 'repaired',
      wasRepaired: true,
      shipTemplateId: ship.templateId,
      shipOwnerId: ship.ownerId,
      ...(prevShot?.revealedById ? { revealedById: prevShot.revealedById } : {})
    });

    const repairEvent: BattleRealtimeEvent = {
      type: 'ship_repaired',
      playerId: player.id,
      boardOwnerId: board.ownerId,
      coord: { ...coord },
      shipTemplateId: ship.templateId,
      shipName: ship.name
    };

    return {
      ok: true,
      repairedCoord: { ...coord },
      publicLogMessage: `${player.name} führt eine Notfall-Reparatur bei ${formatCoord(coord)} durch — Segment wieder intakt!`,
      publicLogKey: 'log.abilityRepair',
      publicLogParams: { player: player.name, coord: formatCoord(coord) },
      casterSummary: `Notfall-Reparatur abgeschlossen: ${ship.name} bei ${formatCoord(coord)} repariert.`,
      casterSummaryKey: 'summary.abilityRepair',
      casterSummaryParams: { ship: ship.templateId, coord: formatCoord(coord) },
      extraEvents: [repairEvent]
    };
  }
};

/**
 * 2. Kapitänin "Valkyrie"
 * Passive: Sunk enemy ships auto-reveal 8-way neighbors (handled in impactResolver).
 * Active: 3x3 Sonar Sweep — returns only the count of intact enemy ship segments (FoW-safe).
 *         Can be jammed by Aegis's passive flagship aura!
 */
export const ValkyrieCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.valkyrie,
  passiveHooks: {
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.valkyrie.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input) {
    const { room, player } = ctx;
    const targetPlayerId = room.modeConfig.sharedBoard
      ? SHARED_ARENA_BOARD_ID
      : input.targetPlayerId;
    const center = input.coord;

    if (!targetPlayerId || !center) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: '3×3-Sonar-Sweep benötigt ein Zielfeld und eine Sektor-Koordinate.'
      };
    }

    if (!room.modeConfig.sharedBoard && isAllied(room, player, targetPlayerId)) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Sonar-Sweep kann nur auf gegnerische Gewässer gerichtet werden.'
      };
    }

    const validTargets = getGameModeStrategy(room.modeConfig.modeId).getValidTargets(
      room,
      player.id
    );
    if (!validTargets.includes(targetPlayerId)) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Dieses Ziel darf in der aktuellen Gefechtsphase nicht gescannt werden.'
      };
    }

    const targetBoard = room.boards.get(targetPlayerId);
    if (!targetBoard) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Ungültiges Zielbrett.'
      };
    }

    if (!isWithinBounds(center, targetBoard.width, targetBoard.height)) {
      return {
        ok: false,
        errorCode: 'OUT_OF_BOUNDS',
        errorMessage: 'Sonar-Koordinate liegt außerhalb des Spielfelds.'
      };
    }

    const scanCells = getAreaCells(center, VALKYRIE_SONAR_RADIUS, targetBoard.width, targetBoard.height);
    const minX = Math.min(...scanCells.map((c) => c.x));
    const minY = Math.min(...scanCells.map((c) => c.y));
    const maxX = Math.max(...scanCells.map((c) => c.x));
    const maxY = Math.max(...scanCells.map((c) => c.y));

    // Check if an opposing Aegis flagship is jamming any cell in this sonar sweep!
    let jammerPlayerId: string | null = null;
    for (const ship of targetBoard.ships) {
      if (ship.isSunk || !ship.isFlagship) continue;
      if (isAllied(room, player, ship.ownerId)) continue;
      const shipOwner = room.players.get(ship.ownerId);
      if (
        !shipOwner ||
        shipOwner.commander.commanderId !== 'aegis' ||
        !shipOwner.commander.jammingActive
      ) {
        continue;
      }
      const inJamRange = ship.cells.some((sc) =>
        scanCells.some((cell) => chebyshevDistance(sc, cell) <= AEGIS_JAMMING_RADIUS)
      );
      if (inJamRange) {
        jammerPlayerId = shipOwner.id;
        break;
      }
    }

    const topLeft = { x: minX, y: minY };
    const bottomRight = { x: maxX, y: maxY };
    const sectorLabel = `${formatCoord(topLeft)}–${formatCoord(bottomRight)}`;
    const extraEvents: BattleRealtimeEvent[] = [];

    if (jammerPlayerId) {
      const intelZone: IntelZoneDto = {
        id: `intel-${room.turnNumber}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ownerId: player.id,
        teamId: room.modeConfig.teamsEnabled ? player.teamId : null,
        targetPlayerId,
        origin: topLeft,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
        detectedSegments: null,
        jammed: true,
        createdTurn: room.turnNumber
      };

      extraEvents.push(
        {
          type: 'sonar_scan',
          casterId: player.id,
          targetPlayerId,
          center: { ...center },
          radius: VALKYRIE_SONAR_RADIUS,
          detectedSegments: null,
          jammed: true
        },
        {
          type: 'sonar_jammed',
          casterId: player.id,
          jammerPlayerId,
          targetPlayerId,
          center: { ...center },
          radius: VALKYRIE_SONAR_RADIUS
        }
      );

      return {
        ok: true,
        intelZone,
        publicLogMessage: `${player.name}s Sonar-Sweep über ${sectorLabel} wurde durch ein ECM-Störfeld blockiert!`,
        publicLogKey: 'log.abilitySonarJammed',
        publicLogParams: { player: player.name, sector: sectorLabel },
        casterSummary: `Sonar-Sweep [${sectorLabel}] GESTÖRT — ECM-Interferenz verhindert Auswertung.`,
        casterSummaryKey: 'summary.abilitySonarJammed',
        casterSummaryParams: { sector: sectorLabel },
        extraEvents
      };
    }

    const scanKeySet = new Set(scanCells.map(coordKey));
    let detectedSegments = 0;
    for (const ship of targetBoard.ships) {
      if (ship.isSunk || isAllied(room, player, ship.ownerId)) continue;
      for (const cell of ship.cells) {
        const key = coordKey(cell);
        if (scanKeySet.has(key) && !ship.hitKeys.has(key)) {
          detectedSegments += 1;
        }
      }
    }

    const intelZone: IntelZoneDto = {
      id: `intel-${room.turnNumber}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ownerId: player.id,
      teamId: room.modeConfig.teamsEnabled ? player.teamId : null,
      targetPlayerId,
      origin: topLeft,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
      detectedSegments,
      jammed: false,
      createdTurn: room.turnNumber
    };

    extraEvents.push({
      type: 'sonar_scan',
      casterId: player.id,
      targetPlayerId,
      center: { ...center },
      radius: VALKYRIE_SONAR_RADIUS,
      detectedSegments,
      jammed: false
    });

    return {
      ok: true,
      intelZone,
      publicLogMessage: `${player.name} führt einen 3×3-Sonar-Sweep über Sektor ${sectorLabel} durch.`,
      publicLogKey: 'log.abilitySonar',
      publicLogParams: { player: player.name, sector: sectorLabel },
      casterSummary: `3×3-Sonar-Sweep [${sectorLabel}]: ${detectedSegments} ungetroffene(s) Schiffssegment(e) geortet.`,
      casterSummaryKey: 'summary.abilitySonar',
      casterSummaryParams: { sector: sectorLabel, count: detectedSegments },
      extraEvents
    };
  }
};

/**
 * 3. Korsar "Kraken"
 * Passive: +20% energy on hits (handled via hitEnergyMultiplier = 1.2 in impactResolver).
 * Active: 5-cell Cross Salvo (center + N/S/E/W).
 */
export const KrakenCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.kraken,
  passiveHooks: {
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.kraken.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input) {
    const { room, player } = ctx;
    const targetPlayerId = room.modeConfig.sharedBoard
      ? SHARED_ARENA_BOARD_ID
      : input.targetPlayerId;
    const center = input.coord;

    if (!targetPlayerId || !center) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Kreuz-Streusalve benötigt ein Zielfeld und ein Zentrum.'
      };
    }

    if (!room.modeConfig.sharedBoard && isAllied(room, player, targetPlayerId)) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Kreuz-Streusalve kann nur auf gegnerische Felder abgefeuert werden.'
      };
    }

    const validTargets = getGameModeStrategy(room.modeConfig.modeId).getValidTargets(
      room,
      player.id
    );
    if (!validTargets.includes(targetPlayerId)) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Dieses Ziel darf in der aktuellen Gefechtsphase nicht beschossen werden.'
      };
    }

    const targetBoard = room.boards.get(targetPlayerId);
    if (!targetBoard) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Ungültiges Zielbrett.'
      };
    }

    if (!isWithinBounds(center, targetBoard.width, targetBoard.height)) {
      return {
        ok: false,
        errorCode: 'OUT_OF_BOUNDS',
        errorMessage: 'Zielkoordinate liegt außerhalb des Spielfelds.'
      };
    }

    const ownOrAllyShipCells = room.modeConfig.sharedBoard
      ? targetBoard.ships
          .filter((s) => isAllied(room, player, s.ownerId))
          .flatMap((s) => s.cells)
      : undefined;

    const crossCells = getCrossCells(center, targetBoard.width, targetBoard.height).filter((c) => {
      const k = coordKey(c);
      const prev = targetBoard.incomingShots.get(k);
      return checkCellTargetable({
        coord: c,
        width: targetBoard.width,
        height: targetBoard.height,
        islands: targetBoard.terrain.islands,
        existingState: prev?.state,
        ownOrAllyShipCells
      }).targetable;
    });

    if (crossCells.length === 0) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Alle Felder der Kreuz-Streusalve wurden bereits beschossen oder sind Inseln.'
      };
    }

    const impacts: CrossSalvoImpactDto[] = [];
    const extraEvents: BattleRealtimeEvent[] = [];

    for (const cell of crossCells) {
      const res = resolveCellImpact(room, player, targetBoard, cell, {
        emitShotFiredEvent: false,
        countAsStatShot: true
      });
      impacts.push({
        coord: res.coord,
        result: res.result,
        ...(res.hitOwnerId ? { hitOwnerId: res.hitOwnerId } : {}),
        ...(res.shieldAbsorbed ? { shieldAbsorbed: true } : {}),
        ...(res.mineTriggered ? { mineTriggered: true } : {}),
        ...(res.crateReward ? { crateReward: res.crateReward } : {}),
        ...(res.sunkShip ? { sunkShip: res.sunkShip } : {})
      });
      extraEvents.push(...res.events);
    }

    extraEvents.unshift({
      type: 'cross_salvo',
      casterId: player.id,
      targetPlayerId,
      center: { ...center },
      impacts
    });

    const hitCount = impacts.filter((i) => i.result === 'hit' || i.result === 'sunk').length;
    return {
      ok: true,
      salvoImpacts: impacts,
      publicLogMessage: `${player.name} feuert eine 5-Felder-Kreuz-Streusalve auf ${formatCoord(center)} (${hitCount} Treffer)!`,
      publicLogKey: 'log.abilityCrossSalvo',
      publicLogParams: { player: player.name, coord: formatCoord(center), hits: hitCount },
      casterSummary: `Kreuz-Streusalve bei ${formatCoord(center)}: ${hitCount}/${impacts.length} Treffer erzielt.`,
      casterSummaryKey: 'summary.abilityCrossSalvo',
      casterSummaryParams: { coord: formatCoord(center), hits: hitCount, total: impacts.length },
      extraEvents
    };
  }
};

/**
 * 4. Ingenieurin "Mirage"
 * Passive: 1 placeable decoy buoy in placement phase (shows 'hit' to enemy, doesn't count as ship).
 * Active: Evasive Maneuver — relocate an undamaged own ship by up to 2 tiles.
 */
export const MirageCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.mirage,
  passiveHooks: {
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.mirage.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input) {
    const { room, player } = ctx;
    const { shipTemplateId, coord: newOrigin } = input;

    if (!shipTemplateId || !newOrigin) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Ausweichmanöver benötigt Schiffstyp und neue Ziel-Koordinate.'
      };
    }

    const board = getOwnBoard(room, player);
    if (!board) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Eigenes Spielfeld nicht gefunden.'
      };
    }

    const ship = board.ships.find(
      (s) => s.ownerId === player.id && s.templateId === shipTemplateId
    );
    if (!ship) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Schiff nicht auf deinem Spielfeld gefunden.'
      };
    }

    const newOrientation = input.orientation ?? ship.orientation;
    const allShipsForValidation = board.ships.map((s) => ({
      templateId: s.ownerId === player.id ? s.templateId : `${s.ownerId}:${s.templateId}`,
      cells: s.cells
    }));
    const blockedCoords = [
      ...board.mines.filter((m) => !m.triggered).map((m) => m.coord),
      ...board.supplyCrates.filter((c) => !c.collected).map((c) => c.coord)
    ];

    const shapeTemplate = {
      length: ship.length,
      ...(ship.shapeCells ? { cells: ship.shapeCells } : {})
    };

    const check = canRelocateShip(
      {
        templateId: ship.templateId,
        length: ship.length,
        origin: ship.origin,
        orientation: ship.orientation,
        hits: Array.from(ship.hitKeys).map(() => ({ x: 0, y: 0 })),
        isSunk: ship.isSunk,
        shapeTemplate
      },
      newOrigin,
      newOrientation,
      allShipsForValidation,
      board.terrain,
      room.modeConfig,
      MIRAGE_MAX_RELOCATE_DISTANCE,
      { blockedCoords }
    );

    if (!check.valid) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: check.reason ?? 'Schiff kann nicht dorthin verlegt werden.'
      };
    }

    const newCells = computeShipCells(newOrigin, shapeTemplate, newOrientation);
    // Do not allow relocating onto already-targeted cells
    for (const c of newCells) {
      const k = coordKey(c);
      if (board.incomingShots.has(k)) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Schiff kann nicht auf bereits beschossene Felder verlegt werden.'
        };
      }
    }

    const fromOrigin = { ...ship.origin };
    ship.origin = { ...newOrigin };
    ship.orientation = newOrientation;
    ship.cells = newCells;

    const relocateEvent: BattleRealtimeEvent = {
      type: 'ship_relocated',
      playerId: player.id,
      boardOwnerId: board.ownerId,
      shipTemplateId: ship.templateId,
      fromOrigin,
      toOrigin: { ...newOrigin },
      orientation: newOrientation
    };

    return {
      ok: true,
      relocatedShipTemplateId: ship.templateId,
      publicLogMessage: `${player.name} führt ein Ausweichmanöver durch — unbekannte Schiffsbewegung geortet!`,
      publicLogKey: 'log.abilityRelocate',
      publicLogParams: { player: player.name },
      casterSummary: `Ausweichmanöver: ${ship.name} nach ${formatCoord(newOrigin)} verlegt.`,
      casterSummaryKey: 'summary.abilityRelocate',
      casterSummaryParams: { ship: ship.templateId, coord: formatCoord(newOrigin) },
      extraEvents: [relocateEvent]
    };
  }
};

/**
 * 5. Taktiker "Aegis"
 * Passive: ECM jamming around intact flagship blocks opposing sonar sweeps.
 * Active: Hidden Sea Mine — drains enemy energy & cancels bonus turn on trigger.
 */
export const AegisCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.aegis,
  passiveHooks: {
    onMatchStart(ctx) {
      ctx.player.commander.jammingActive = true;
    },
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.aegis.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input) {
    const { room, player } = ctx;
    const coord = input.coord;
    if (!coord) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Versteckte Seemine benötigt eine Zielkoordinate auf deinem Gewässer.'
      };
    }

    const board = getOwnBoard(room, player);
    if (!board) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Spielfeld nicht gefunden.'
      };
    }

    const activeMineCoords = board.mines.filter((m) => !m.triggered).map((m) => m.coord);
    const revealedCoords = Array.from(board.incomingShots.values()).map((r) => r.coord);

    const check = canPlaceSeaMine(
      coord,
      board.ships,
      activeMineCoords,
      revealedCoords,
      {
        ...board.terrain,
        supplyCrates: board.supplyCrates
      },
      room.modeConfig
    );
    if (!check.valid) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: check.reason ?? 'Seemine kann hier nicht platziert werden.'
      };
    }

    const mine: SeaMineDto = {
      id: `mine-${player.id}-${room.turnNumber}-${Date.now()}`,
      ownerId: player.id,
      coord: { ...coord },
      triggered: false,
      energyDrain: AEGIS_MINE_ENERGY_DRAIN
    };
    board.mines.push(mine);
    player.commander.activeMinesCount += 1;

    return {
      ok: true,
      minePlaced: true,
      publicLogMessage: `${player.name} hat eine versteckte Seemine scharf geschaltet!`,
      publicLogKey: 'log.abilityMine',
      publicLogParams: { player: player.name },
      casterSummary: `Versteckte Seemine bei ${formatCoord(coord)} scharf geschaltet.`,
      casterSummaryKey: 'summary.abilityMine',
      casterSummaryParams: { coord: formatCoord(coord) }
    };
  }
};
