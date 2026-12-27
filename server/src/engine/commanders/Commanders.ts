import {
  AEGIS_CLUSTER_EMP_DRAIN,
  AEGIS_EMP_ENERGY_DRAIN,
  AEGIS_JAMMING_RADIUS,
  AEGIS_MINE_ENERGY_DRAIN,
  COMMANDER_BY_ID,
  MIRAGE_MAX_ACTIVE_DECOYS,
  MIRAGE_MAX_RELOCATE_DISTANCE,
  MIRAGE_PHANTOM_RELOCATE_DISTANCE,
  SHARED_ARENA_BOARD_ID,
  VALKYRIE_ORBITAL_RADIUS,
  VALKYRIE_SONAR_RADIUS,
  canPlaceDecoyBuoy,
  canPlaceSeaMine,
  canRelocateShip,
  checkCellTargetable,
  chebyshevDistance,
  computeShipCells,
  coordKey,
  formatCoord,
  get2x2Cells,
  getAreaCells,
  getCrossCells,
  getLine2Cells,
  isWithinBounds,
  type BattleRealtimeEvent,
  type Coord,
  type CrossSalvoImpactDto,
  type IntelZoneDto,
  type SeaMineDto
} from '@schiffe/shared';
import type { InternalPlayerBoard, InternalPlayerState, InternalRoomState } from '../InternalState.js';
import { resolveCellImpact } from '../impactResolver.js';
import { getGameModeStrategy } from '../modes/index.js';
import type { AbilityExecutionResult, ServerCommanderDefinition } from './CommanderTypes.js';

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

function getOpposingPlayers(
  room: InternalRoomState,
  caster: InternalPlayerState
): InternalPlayerState[] {
  const validTargets = getGameModeStrategy(room.modeConfig.modeId).getValidTargets(room, caster.id);
  const result: InternalPlayerState[] = [];
  for (const pid of room.playerOrder) {
    if (isAllied(room, caster, pid)) continue;
    const p = room.players.get(pid);
    if (!p || p.eliminated) continue;
    if (!room.modeConfig.sharedBoard && validTargets.length > 0 && !validTargets.includes(pid)) {
      continue;
    }
    result.push(p);
  }
  return result;
}

function executeSonarScan(
  room: InternalRoomState,
  player: InternalPlayerState,
  targetPlayerId: string,
  center: Coord,
  scanCells: Coord[],
  radius: number,
  opts?: { revealOpenWaterCount?: number; precisionStrikeOneShip?: boolean }
): AbilityExecutionResult {
  const targetBoard = room.boards.get(targetPlayerId);
  if (!targetBoard) {
    return {
      ok: false,
      errorCode: 'INVALID_TARGET',
      errorMessage: 'Ungültiges Zielbrett.'
    };
  }

  const minX = Math.min(...scanCells.map((c) => c.x));
  const minY = Math.min(...scanCells.map((c) => c.y));
  const maxX = Math.max(...scanCells.map((c) => c.x));
  const maxY = Math.max(...scanCells.map((c) => c.y));

  // Check if an opposing Aegis flagship is jamming any cell in this sonar sweep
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
        radius,
        detectedSegments: null,
        jammed: true
      },
      {
        type: 'sonar_jammed',
        casterId: player.id,
        jammerPlayerId,
        targetPlayerId,
        center: { ...center },
        radius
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
  const unhitEnemyShipCells: Coord[] = [];

  for (const ship of targetBoard.ships) {
    if (ship.isSunk || isAllied(room, player, ship.ownerId)) continue;
    for (const cell of ship.cells) {
      const key = coordKey(cell);
      if (scanKeySet.has(key) && !ship.hitKeys.has(key)) {
        detectedSegments += 1;
        unhitEnemyShipCells.push({ ...cell });
      }
    }
  }

  // Tier 3 Orbital Recon extras: auto-reveal up to N empty water cells & 1 precision strike on a detected ship
  const salvoImpacts: CrossSalvoImpactDto[] = [];
  if (opts?.revealOpenWaterCount && opts.revealOpenWaterCount > 0) {
    const islandSet = new Set(targetBoard.terrain.islands.map(coordKey));
    const shipSet = new Set(targetBoard.ships.flatMap((s) => s.cells).map(coordKey));
    const hazardSet = new Set([
      ...targetBoard.mines.filter((m) => !m.triggered).map((m) => coordKey(m.coord)),
      ...targetBoard.supplyCrates.filter((c) => !c.collected).map((c) => coordKey(c.coord)),
      ...targetBoard.decoys.filter((d) => !d.triggered).map((d) => coordKey(d.coord))
    ]);

    const revealedWater: Coord[] = [];
    for (const c of scanCells) {
      if (revealedWater.length >= opts.revealOpenWaterCount) break;
      const k = coordKey(c);
      if (
        !islandSet.has(k) &&
        !shipSet.has(k) &&
        !hazardSet.has(k) &&
        !targetBoard.incomingShots.has(k)
      ) {
        targetBoard.incomingShots.set(k, {
          coord: { ...c },
          state: 'miss',
          revealedById: player.id
        });
        revealedWater.push({ ...c });
      }
    }
    if (revealedWater.length > 0) {
      extraEvents.push({
        type: 'neighbors_revealed',
        attackerId: player.id,
        boardOwnerId: targetBoard.ownerId,
        sunkShipTemplateId: 'orbital_recon',
        revealedCoords: revealedWater
      });
    }
  }

  if (opts?.precisionStrikeOneShip && unhitEnemyShipCells.length > 0) {
    // Pick a deterministic-friendly cell (first unhit cell closest to center)
    unhitEnemyShipCells.sort(
      (a, b) => chebyshevDistance(a, center) - chebyshevDistance(b, center)
    );
    const strikeCell = unhitEnemyShipCells[0]!;
    const strikeRes = resolveCellImpact(room, player, targetBoard, strikeCell, {
      emitShotFiredEvent: false,
      countAsStatShot: true
    });
    salvoImpacts.push({
      coord: strikeRes.coord,
      result: strikeRes.result,
      ...(strikeRes.hitOwnerId ? { hitOwnerId: strikeRes.hitOwnerId } : {}),
      ...(strikeRes.shieldAbsorbed ? { shieldAbsorbed: true } : {}),
      ...(strikeRes.mineTriggered ? { mineTriggered: true } : {}),
      ...(strikeRes.crateReward ? { crateReward: strikeRes.crateReward } : {}),
      ...(strikeRes.sunkShip ? { sunkShip: strikeRes.sunkShip } : {})
    });
    extraEvents.push(
      {
        type: 'cross_salvo',
        casterId: player.id,
        targetPlayerId,
        center: { ...strikeCell },
        impacts: salvoImpacts
      },
      ...strikeRes.events
    );
    if (strikeRes.result === 'hit' || strikeRes.result === 'sunk') {
      detectedSegments = Math.max(0, detectedSegments - 1);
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

  extraEvents.unshift({
    type: 'sonar_scan',
    casterId: player.id,
    targetPlayerId,
    center: { ...center },
    radius,
    detectedSegments,
    jammed: false
  });

  if (opts?.precisionStrikeOneShip) {
    const struck = salvoImpacts.length > 0;
    return {
      ok: true,
      intelZone,
      ...(salvoImpacts.length > 0 ? { salvoImpacts } : {}),
      publicLogMessage: struck
        ? `${player.name} führt einen 5×5-Tiefen-Satellitenscan über ${sectorLabel} durch und erzielt einen Präzisionsschlag!`
        : `${player.name} führt einen 5×5-Tiefen-Satellitenscan über ${sectorLabel} durch.`,
      publicLogKey: struck ? 'log.abilityOrbitalReconHit' : 'log.abilityOrbitalRecon',
      publicLogParams: { player: player.name, sector: sectorLabel },
      casterSummary: struck
        ? `Tiefen-Satellitenscan [${sectorLabel}]: Präzisionsschlag erzielt, ${detectedSegments} weitere(s) Segment(e) geortet.`
        : `Tiefen-Satellitenscan [${sectorLabel}]: ${detectedSegments} ungetroffene(s) Schiffssegment(e) geortet.`,
      casterSummaryKey: struck ? 'summary.abilityOrbitalReconHit' : 'summary.abilityOrbitalRecon',
      casterSummaryParams: { sector: sectorLabel, count: detectedSegments },
      extraEvents
    };
  }

  const sizeLabel = `${maxX - minX + 1}×${maxY - minY + 1}`;
  return {
    ok: true,
    intelZone,
    publicLogMessage: `${player.name} führt einen ${sizeLabel}-Sonar-Sweep über Sektor ${sectorLabel} durch.`,
    publicLogKey: 'log.abilitySonar',
    publicLogParams: { player: player.name, sector: sectorLabel },
    casterSummary: `${sizeLabel}-Sonar-Sweep [${sectorLabel}]: ${detectedSegments} ungetroffene(s) Schiffssegment(e) geortet.`,
    casterSummaryKey: 'summary.abilitySonar',
    casterSummaryParams: { sector: sectorLabel, count: detectedSegments },
    extraEvents
  };
}

function executeBarrage(
  room: InternalRoomState,
  player: InternalPlayerState,
  targetPlayerId: string,
  center: Coord,
  rawCells: Coord[],
  labelKey: 'double' | 'cross' | 'barrage'
): AbilityExecutionResult {
  const targetBoard = room.boards.get(targetPlayerId);
  if (!targetBoard) {
    return {
      ok: false,
      errorCode: 'INVALID_TARGET',
      errorMessage: 'Ungültiges Zielbrett.'
    };
  }

  const ownOrAllyShipCells = room.modeConfig.sharedBoard
    ? targetBoard.ships
        .filter((s) => isAllied(room, player, s.ownerId))
        .flatMap((s) => s.cells)
    : undefined;

  const validCells = rawCells.filter((c) => {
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

  if (validCells.length === 0) {
    return {
      ok: false,
      errorCode: 'INVALID_ABILITY_TARGET',
      errorMessage: 'Alle Zielfelder wurden bereits beschossen oder sind Inseln.'
    };
  }

  const impacts: CrossSalvoImpactDto[] = [];
  const extraEvents: BattleRealtimeEvent[] = [];

  for (const cell of validCells) {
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
  const logKey =
    labelKey === 'double'
      ? 'log.abilityDoubleShot'
      : labelKey === 'barrage'
        ? 'log.abilityBroadsideBarrage'
        : 'log.abilityCrossSalvo';
  const sumKey =
    labelKey === 'double'
      ? 'summary.abilityDoubleShot'
      : labelKey === 'barrage'
        ? 'summary.abilityBroadsideBarrage'
        : 'summary.abilityCrossSalvo';

  const labelText =
    labelKey === 'double'
      ? 'Doppelschuss-Salve'
      : labelKey === 'barrage'
        ? '3×3-Breitseiten-Sperrfeuer'
        : '5-Felder-Kreuz-Streusalve';

  return {
    ok: true,
    salvoImpacts: impacts,
    publicLogMessage: `${player.name} feuert ${labelText} auf ${formatCoord(center)} (${hitCount} Treffer)!`,
    publicLogKey: logKey,
    publicLogParams: { player: player.name, coord: formatCoord(center), hits: hitCount },
    casterSummary: `${labelText} bei ${formatCoord(center)}: ${hitCount}/${impacts.length} Treffer erzielt.`,
    casterSummaryKey: sumKey,
    casterSummaryParams: { coord: formatCoord(center), hits: hitCount, total: impacts.length },
    extraEvents
  };
}

/**
 * 1. Admiral "Ironclad"
 * Passive: Flagship absorbs 1st hit.
 * Tier 1 (`armor_plate`, 25): Shield 1 intact own ship cell with reactive armor plating.
 * Tier 2 (`emergency_repair`, 55): Heal 1 damaged segment of an unsunk own ship.
 * Tier 3 (`fortress_overdrive`, 90): Heal up to 2 damaged segments + activate flagship shield & reactive plating.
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
  executeActiveAbility(ctx, input, abilityMeta) {
    const { room, player } = ctx;
    const board = getOwnBoard(room, player);
    if (!board) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Eigenes Spielfeld nicht gefunden.'
      };
    }

    // Tier 1: Reactive Armor Plate on 1 undamaged own ship segment
    if (abilityMeta.id === 'armor_plate') {
      const coord = input.coord;
      if (!coord) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Reaktiv-Panzerung benötigt ein intaktes eigenes Schiffssegment.'
        };
      }
      if (!isWithinBounds(coord, board.width, board.height)) {
        return {
          ok: false,
          errorCode: 'OUT_OF_BOUNDS',
          errorMessage: 'Koordinate liegt außerhalb des Spielfelds.'
        };
      }
      const key = coordKey(coord);
      const ship = board.ships.find(
        (s) =>
          s.ownerId === player.id &&
          !s.isSunk &&
          !s.hitKeys.has(key) &&
          s.cells.some((c) => c.x === coord.x && c.y === coord.y)
      );
      if (!ship) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Kein unbeschädigtes eigenes Schiffssegment an dieser Koordinate.'
        };
      }
      const alreadyArmored = board.armorShields.some(
        (a) => !a.consumed && a.ownerId === player.id && a.coord.x === coord.x && a.coord.y === coord.y
      );
      if (alreadyArmored) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Dieses Segment trägt bereits eine aktive Reaktiv-Panzerung.'
        };
      }

      board.armorShields.push({
        ownerId: player.id,
        coord: { ...coord },
        consumed: false
      });

      return {
        ok: true,
        armoredCoords: [{ ...coord }],
        publicLogMessage: `${player.name} verstärkt die Rumpfpanzerung eines Schiffs mit Reaktiv-Platten!`,
        publicLogKey: 'log.abilityArmorPlate',
        publicLogParams: { player: player.name },
        casterSummary: `Reaktiv-Panzerung auf ${ship.name} bei ${formatCoord(coord)} montiert.`,
        casterSummaryKey: 'summary.abilityArmorPlate',
        casterSummaryParams: { ship: ship.templateId, coord: formatCoord(coord) }
      };
    }

    // Tier 3 Ultimate: Fortress Protocol (self-instant: repair up to 2 damaged cells + shield flagship & up to 2 intact cells)
    if (abilityMeta.id === 'fortress_overdrive') {
      const repairedCoords: Coord[] = [];
      const armoredCoords: Coord[] = [];
      const extraEvents: BattleRealtimeEvent[] = [];

      const ownUnsunkShips = board.ships.filter((s) => s.ownerId === player.id && !s.isSunk);
      if (ownUnsunkShips.length === 0) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Keine intakten eigenen Schiffe mehr vorhanden.'
        };
      }

      // 1. Repair up to 2 damaged segments across own unsunk ships
      for (const ship of ownUnsunkShips) {
        for (const c of ship.cells) {
          if (repairedCoords.length >= 2) break;
          const k = coordKey(c);
          if (!ship.hitKeys.has(k)) continue;
          ship.hitKeys.delete(k);
          const prevShot = board.incomingShots.get(k);
          board.incomingShots.set(k, {
            coord: { ...c },
            state: 'repaired',
            wasRepaired: true,
            shipTemplateId: ship.templateId,
            shipOwnerId: ship.ownerId,
            ...(prevShot?.revealedById ? { revealedById: prevShot.revealedById } : {})
          });
          repairedCoords.push({ ...c });
          extraEvents.push({
            type: 'ship_repaired',
            playerId: player.id,
            boardOwnerId: board.ownerId,
            coord: { ...c },
            shipTemplateId: ship.templateId,
            shipName: ship.name
          });
        }
        if (repairedCoords.length >= 2) break;
      }

      // 2. Reactivate flagship shield if flagship is afloat
      const flagshipAlive = ownUnsunkShips.some((s) => s.isFlagship);
      if (flagshipAlive) {
        player.commander.flagshipShieldActive = true;
      }

      // 3. Apply reactive armor plates to up to 2 unshielded intact segments
      for (const ship of ownUnsunkShips) {
        for (const c of ship.cells) {
          if (armoredCoords.length >= 2) break;
          const k = coordKey(c);
          if (ship.hitKeys.has(k)) continue;
          const alreadyShielded = board.armorShields.some(
            (a) => !a.consumed && a.ownerId === player.id && a.coord.x === c.x && a.coord.y === c.y
          );
          if (alreadyShielded) continue;
          board.armorShields.push({
            ownerId: player.id,
            coord: { ...c },
            consumed: false
          });
          armoredCoords.push({ ...c });
        }
        if (armoredCoords.length >= 2) break;
      }

      return {
        ok: true,
        ...(repairedCoords[0] ? { repairedCoord: repairedCoords[0] } : {}),
        ...(repairedCoords.length > 0 ? { repairedCoords } : {}),
        ...(armoredCoords.length > 0 ? { armoredCoords } : {}),
        publicLogMessage: `${player.name} aktiviert das Festungs-Protokoll (${repairedCoords.length} repariert, ${armoredCoords.length} gepanzert)!`,
        publicLogKey: 'log.abilityFortressOverdrive',
        publicLogParams: {
          player: player.name,
          repaired: repairedCoords.length,
          armored: armoredCoords.length
        },
        casterSummary: `Festungs-Protokoll aktiv: ${repairedCoords.length} Segment(e) repariert, ${armoredCoords.length} Panzerplatte(n) & Flaggschiff-Schild aktiv.`,
        casterSummaryKey: 'summary.abilityFortressOverdrive',
        casterSummaryParams: {
          repaired: repairedCoords.length,
          armored: armoredCoords.length
        },
        extraEvents
      };
    }

    // Tier 2 (Default): Emergency Repair — heal 1 damaged segment of an unsunk own ship
    const coord = input.coord;
    if (!coord) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Notfall-Reparatur benötigt die Koordinate eines beschädigten Segments.'
      };
    }

    if (!isWithinBounds(coord, board.width, board.height)) {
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
      repairedCoords: [{ ...coord }],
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
 * Passive: Sunk enemy ships auto-reveal 8-way neighbors.
 * Tier 1 (`recon_ping`, 25): 2x2 Recon Sonar Ping.
 * Tier 2 (`sonar_sweep`, 50): 3x3 Sonar Sweep.
 * Tier 3 (`orbital_recon`, 90): 5x5 Deep Satellite Sweep + auto-reveal 3 open water cells + 1 precision airstrike.
 */
export const ValkyrieCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.valkyrie,
  passiveHooks: {
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.valkyrie.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input, abilityMeta) {
    const { room, player } = ctx;
    const targetPlayerId = room.modeConfig.sharedBoard
      ? SHARED_ARENA_BOARD_ID
      : input.targetPlayerId;
    const center = input.coord;

    if (!targetPlayerId || !center) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Sonar-Aufklärung benötigt ein Zielfeld und eine Sektor-Koordinate.'
      };
    }

    if (!room.modeConfig.sharedBoard && isAllied(room, player, targetPlayerId)) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Sonar-Aufklärung kann nur auf gegnerische Gewässer gerichtet werden.'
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

    if (abilityMeta.id === 'recon_ping') {
      const cells = get2x2Cells(center, targetBoard.width, targetBoard.height);
      return executeSonarScan(room, player, targetPlayerId, center, cells, 1);
    }

    if (abilityMeta.id === 'orbital_recon') {
      const cells = getAreaCells(
        center,
        VALKYRIE_ORBITAL_RADIUS,
        targetBoard.width,
        targetBoard.height
      );
      return executeSonarScan(
        room,
        player,
        targetPlayerId,
        center,
        cells,
        VALKYRIE_ORBITAL_RADIUS,
        {
          revealOpenWaterCount: 3,
          precisionStrikeOneShip: true
        }
      );
    }

    // Tier 2 (Default): 3x3 Sonar Sweep
    const cells = getAreaCells(center, VALKYRIE_SONAR_RADIUS, targetBoard.width, targetBoard.height);
    return executeSonarScan(room, player, targetPlayerId, center, cells, VALKYRIE_SONAR_RADIUS);
  }
};

/**
 * 3. Korsar "Kraken"
 * Passive: +20% energy on hits.
 * Tier 1 (`double_shot`, 30): 2-cell twin broadside (horizontal or vertical).
 * Tier 2 (`cross_salvo`, 70): 5-cell cross salvo (center + N/S/E/W).
 * Tier 3 (`broadside_barrage`, 100): 3x3 heavy area barrage (up to 9 cells).
 */
export const KrakenCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.kraken,
  passiveHooks: {
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.kraken.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input, abilityMeta) {
    const { room, player } = ctx;
    const targetPlayerId = room.modeConfig.sharedBoard
      ? SHARED_ARENA_BOARD_ID
      : input.targetPlayerId;
    const center = input.coord;

    if (!targetPlayerId || !center) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Salven-Fähigkeit benötigt ein Zielfeld und ein Zentrum.'
      };
    }

    if (!room.modeConfig.sharedBoard && isAllied(room, player, targetPlayerId)) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Offensiv-Salven können nur auf gegnerische Felder abgefeuert werden.'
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

    if (abilityMeta.id === 'double_shot') {
      const cells = getLine2Cells(
        center,
        input.orientation ?? 0,
        targetBoard.width,
        targetBoard.height
      );
      return executeBarrage(room, player, targetPlayerId, center, cells, 'double');
    }

    if (abilityMeta.id === 'broadside_barrage') {
      const cells = getAreaCells(center, 1, targetBoard.width, targetBoard.height);
      return executeBarrage(room, player, targetPlayerId, center, cells, 'barrage');
    }

    // Tier 2 (Default): 5-cell Cross Salvo
    const cells = getCrossCells(center, targetBoard.width, targetBoard.height);
    return executeBarrage(room, player, targetPlayerId, center, cells, 'cross');
  }
};

/**
 * 4. Ingenieurin "Mirage"
 * Passive: 1 placeable decoy buoy in placement phase.
 * Tier 1 (`deploy_decoy`, 25): Deploy an additional hidden holo-decoy buoy mid-battle (max 2 active).
 * Tier 2 (`evasive_maneuver`, 55): Relocate an undamaged own ship by up to 2 tiles.
 * Tier 3 (`phantom_shift`, 85): Relocate an undamaged own ship by up to 5 tiles & leave a decoy at old origin.
 */
export const MirageCommander: ServerCommanderDefinition = {
  ...COMMANDER_BY_ID.mirage,
  passiveHooks: {
    onTurnStart(ctx) {
      ctx.grantEnergy(COMMANDER_BY_ID.mirage.energyGainPerTurn);
    }
  },
  executeActiveAbility(ctx, input, abilityMeta) {
    const { room, player } = ctx;
    const board = getOwnBoard(room, player);
    if (!board) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Eigenes Spielfeld nicht gefunden.'
      };
    }

    // Tier 1: Holo-Decoy Buoy mid-battle
    if (abilityMeta.id === 'deploy_decoy') {
      const coord = input.coord;
      if (!coord) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Holo-Köderboje benötigt ein freies eigenes Wasserfeld.'
        };
      }

      const activeOwnDecoys = board.decoys.filter((d) => d.ownerId === player.id && !d.triggered);
      if (activeOwnDecoys.length >= MIRAGE_MAX_ACTIVE_DECOYS) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: `Maximal ${MIRAGE_MAX_ACTIVE_DECOYS} aktive Köderbojen gleichzeitig erlaubt.`
        };
      }

      if (board.incomingShots.has(coordKey(coord))) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Köderboje kann nicht auf einem bereits beschossenen Feld platziert werden.'
        };
      }

      const blockedCoords = [
        ...board.mines.filter((m) => !m.triggered).map((m) => m.coord),
        ...board.supplyCrates.filter((c) => !c.collected).map((c) => c.coord),
        ...board.decoys.filter((d) => !d.triggered).map((d) => d.coord)
      ];

      const check = canPlaceDecoyBuoy(coord, board.ships, board.terrain, room.modeConfig, {
        blockedCoords
      });
      if (!check.valid) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: check.reason ?? 'Köderboje kann hier nicht platziert werden.',
          ...(check.reasonCode ? { errorKey: check.reasonCode } : {}),
          ...(check.reasonParams ? { errorParams: check.reasonParams } : {})
        };
      }

      board.decoys.push({
        ownerId: player.id,
        coord: { ...coord },
        triggered: false
      });
      player.commander.decoyPlaced = true;
      player.commander.decoyTriggered = false;

      return {
        ok: true,
        decoyPlaced: true,
        publicLogMessage: `${player.name} setzt ein schwer ortbares Holo-Signal im eigenen Sektor ab!`,
        publicLogKey: 'log.abilityDeployDecoy',
        publicLogParams: { player: player.name },
        casterSummary: `Holo-Köderboje bei ${formatCoord(coord)} aktiviert.`,
        casterSummaryKey: 'summary.abilityDeployDecoy',
        casterSummaryParams: { coord: formatCoord(coord) }
      };
    }

    // Tier 2 (`evasive_maneuver`, dist 2) & Tier 3 (`phantom_shift`, dist 5 + leave decoy)
    const isPhantom = abilityMeta.id === 'phantom_shift';
    const maxDist = isPhantom ? MIRAGE_PHANTOM_RELOCATE_DISTANCE : MIRAGE_MAX_RELOCATE_DISTANCE;
    const { shipTemplateId, coord: newOrigin } = input;

    if (!shipTemplateId || !newOrigin) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Ausweichmanöver benötigt Schiffstyp und neue Ziel-Koordinate.'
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
      maxDist,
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

    // Tier 3 Phantom Veil: drop a live decoy buoy at the vacated origin cell if unoccupied
    let droppedDecoy = false;
    if (isPhantom) {
      const newCellKeys = new Set(newCells.map(coordKey));
      const existingHazard =
        board.incomingShots.has(coordKey(fromOrigin)) ||
        board.decoys.some((d) => !d.triggered && coordKey(d.coord) === coordKey(fromOrigin)) ||
        board.mines.some((m) => !m.triggered && coordKey(m.coord) === coordKey(fromOrigin));
      if (!newCellKeys.has(coordKey(fromOrigin)) && !existingHazard) {
        board.decoys.push({
          ownerId: player.id,
          coord: fromOrigin,
          triggered: false
        });
        player.commander.decoyPlaced = true;
        player.commander.decoyTriggered = false;
        droppedDecoy = true;
      }
    }

    const relocateEvent: BattleRealtimeEvent = {
      type: 'ship_relocated',
      playerId: player.id,
      boardOwnerId: board.ownerId,
      shipTemplateId: ship.templateId,
      fromOrigin,
      toOrigin: { ...newOrigin },
      orientation: newOrientation
    };

    if (isPhantom) {
      return {
        ok: true,
        relocatedShipTemplateId: ship.templateId,
        ...(droppedDecoy ? { decoyPlaced: true } : {}),
        publicLogMessage: `${player.name} führt ein Phantom-Tarnmanöver durch — Radar-Echos zerstreut!`,
        publicLogKey: 'log.abilityPhantomShift',
        publicLogParams: { player: player.name },
        casterSummary: droppedDecoy
          ? `Phantom-Tarnmanöver: ${ship.name} nach ${formatCoord(newOrigin)} verlegt & Köderboje bei ${formatCoord(fromOrigin)} gesetzt.`
          : `Phantom-Tarnmanöver: ${ship.name} nach ${formatCoord(newOrigin)} verlegt.`,
        casterSummaryKey: droppedDecoy
          ? 'summary.abilityPhantomShiftDecoy'
          : 'summary.abilityPhantomShift',
        casterSummaryParams: {
          ship: ship.templateId,
          coord: formatCoord(newOrigin),
          decoyCoord: formatCoord(fromOrigin)
        },
        extraEvents: [relocateEvent]
      };
    }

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
 * Tier 1 (`ecm_scramble`, 25): Drain 20 energy from active enemy(ies) & purge latest enemy sonar intel on own board.
 * Tier 2 (`sea_mine`, 45): Place 1 hidden sea mine (`placedByPlayerId = player.id`).
 * Tier 3 (`minefield_cluster`, 90): Deploy up to 3 hidden sea mines in a cross cluster (`placedByPlayerId = player.id`) + drain 25 enemy energy.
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
  executeActiveAbility(ctx, input, abilityMeta) {
    const { room, player } = ctx;
    const board = getOwnBoard(room, player);
    if (!board) {
      return {
        ok: false,
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Spielfeld nicht gefunden.'
      };
    }

    // Tier 1: EMP Disruptor Pulse (instant self-cast)
    if (abilityMeta.id === 'ecm_scramble') {
      const enemies = getOpposingPlayers(room, player);
      let totalDrained = 0;
      for (const enemy of enemies) {
        const drained = Math.min(enemy.commander.energy, AEGIS_EMP_ENERGY_DRAIN);
        enemy.commander.energy = Math.max(0, enemy.commander.energy - AEGIS_EMP_ENERGY_DRAIN);
        totalDrained = Math.max(totalDrained, drained);
      }

      // Purge the latest enemy intel zone targeting our board
      let purgedIntel = false;
      for (let i = room.intelZones.length - 1; i >= 0; i -= 1) {
        const z = room.intelZones[i]!;
        if (z.targetPlayerId === board.ownerId && !isAllied(room, player, z.ownerId)) {
          room.intelZones.splice(i, 1);
          purgedIntel = true;
          break;
        }
      }

      return {
        ok: true,
        enemyEnergyDrained: totalDrained,
        publicLogMessage: purgedIntel
          ? `${player.name} zündet einen EMP-Störimpuls (−${AEGIS_EMP_ENERGY_DRAIN} gegnerische Energie & Sonar gelöscht)!`
          : `${player.name} zündet einen EMP-Störimpuls (−${AEGIS_EMP_ENERGY_DRAIN} gegnerische Energie)!`,
        publicLogKey: purgedIntel ? 'log.abilityEcmScramblePurge' : 'log.abilityEcmScramble',
        publicLogParams: { player: player.name, drained: AEGIS_EMP_ENERGY_DRAIN },
        casterSummary: purgedIntel
          ? `EMP-Störimpuls: Gegner verliert ${totalDrained} Energie & gegnerisches Sonar-Feld neutralisiert.`
          : `EMP-Störimpuls: Gegner verliert ${totalDrained} Energie.`,
        casterSummaryKey: purgedIntel
          ? 'summary.abilityEcmScramblePurge'
          : 'summary.abilityEcmScramble',
        casterSummaryParams: { drained: totalDrained }
      };
    }

    // Tier 3 Ultimate: Minefield Cluster (up to 3 hidden mines in cross around coord + 25 EMP energy drain)
    if (abilityMeta.id === 'minefield_cluster') {
      const coord = input.coord;
      if (!coord) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Minenfeld-Cluster benötigt eine Zielkoordinate auf deinem Gewässer.'
        };
      }
      if (!isWithinBounds(coord, board.width, board.height)) {
        return {
          ok: false,
          errorCode: 'OUT_OF_BOUNDS',
          errorMessage: 'Koordinate liegt außerhalb des Spielfelds.'
        };
      }

      const candidates = getCrossCells(coord, board.width, board.height);
      const revealedCoords = Array.from(board.incomingShots.values()).map((r) => r.coord);
      const terrainWithCrates = {
        ...board.terrain,
        supplyCrates: board.supplyCrates
      };

      const placedMines: SeaMineDto[] = [];
      for (const cell of candidates) {
        if (placedMines.length >= 3) break;
        const activeMineCoords = [
          ...board.mines.filter((m) => !m.triggered).map((m) => m.coord),
          ...placedMines.map((m) => m.coord)
        ];
        const check = canPlaceSeaMine(
          cell,
          board.ships,
          activeMineCoords,
          revealedCoords,
          terrainWithCrates,
          room.modeConfig
        );
        if (!check.valid) continue;
        placedMines.push({
          id: `mine-${player.id}-${room.turnNumber}-${Date.now()}-${placedMines.length}`,
          ownerId: player.id,
          placedByPlayerId: player.id,
          coord: { ...cell },
          triggered: false,
          energyDrain: AEGIS_MINE_ENERGY_DRAIN
        });
      }

      if (placedMines.length === 0) {
        return {
          ok: false,
          errorCode: 'INVALID_ABILITY_TARGET',
          errorMessage: 'Im gewählten Sektor gibt es kein freies Wasserfeld für Seeminen.'
        };
      }

      board.mines.push(...placedMines);
      player.commander.activeMinesCount += placedMines.length;

      // Secondary tactical shock: drain 25 energy from active opposing commander(s)
      const enemies = getOpposingPlayers(room, player);
      let maxDrained = 0;
      for (const enemy of enemies) {
        const drained = Math.min(enemy.commander.energy, AEGIS_CLUSTER_EMP_DRAIN);
        enemy.commander.energy = Math.max(0, enemy.commander.energy - AEGIS_CLUSTER_EMP_DRAIN);
        maxDrained = Math.max(maxDrained, drained);
      }

      return {
        ok: true,
        minePlaced: true,
        minesPlacedCount: placedMines.length,
        enemyEnergyDrained: maxDrained,
        publicLogMessage: `${player.name} verlegt ein verstecktes Minenfeld-Cluster & zündet einen ECM-Schock!`,
        publicLogKey: 'log.abilityMinefieldCluster',
        publicLogParams: { player: player.name, count: placedMines.length },
        casterSummary: `Minenfeld-Cluster: ${placedMines.length} versteckte Seemine(n) gelegt & Gegner −${maxDrained} Energie.`,
        casterSummaryKey: 'summary.abilityMinefieldCluster',
        casterSummaryParams: { count: placedMines.length, drained: maxDrained }
      };
    }

    // Tier 2 (Default): Single Hidden Sea Mine (`placedByPlayerId = player.id`)
    const coord = input.coord;
    if (!coord) {
      return {
        ok: false,
        errorCode: 'INVALID_ABILITY_TARGET',
        errorMessage: 'Versteckte Seemine benötigt eine Zielkoordinate auf deinem Gewässer.'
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
      placedByPlayerId: player.id,
      coord: { ...coord },
      triggered: false,
      energyDrain: AEGIS_MINE_ENERGY_DRAIN
    };
    board.mines.push(mine);
    player.commander.activeMinesCount += 1;

    return {
      ok: true,
      minePlaced: true,
      minesPlacedCount: 1,
      publicLogMessage: `${player.name} hat eine versteckte Seemine scharf geschaltet!`,
      publicLogKey: 'log.abilityMine',
      publicLogParams: { player: player.name },
      casterSummary: `Versteckte Seemine bei ${formatCoord(coord)} scharf geschaltet.`,
      casterSummaryKey: 'summary.abilityMine',
      casterSummaryParams: { coord: formatCoord(coord) }
    };
  }
};
