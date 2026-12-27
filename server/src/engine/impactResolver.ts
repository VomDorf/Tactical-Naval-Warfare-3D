import {
  COMMANDER_BY_ID,
  coordKey,
  formatCoord,
  isWithinBounds,
  type BattleRealtimeEvent,
  type Coord,
  type I18nParams,
  type ShotResultKind,
  type SunkShipDto,
  type SupplyCrateReward
} from '@schiffe/shared';
import type {
  InternalPlacedShip,
  InternalPlayerBoard,
  InternalPlayerState,
  InternalRoomState
} from './InternalState.js';
import { isPlayerFleetEliminated } from './modes/stormAndCrates.js';

export interface CellImpactResolution {
  coord: Coord;
  result: ShotResultKind;
  hitOwnerId?: string;
  sunkShip?: SunkShipDto;
  shieldAbsorbed?: boolean;
  mineTriggered?: boolean;
  energyDrained?: number;
  crateReward?: SupplyCrateReward;
  crateRewardAmount?: number;
  revealedNeighbors?: Coord[];
  events: BattleRealtimeEvent[];
}

function toSunkShipDto(ship: InternalPlacedShip): SunkShipDto {
  return {
    templateId: ship.templateId,
    shipClass: ship.shipClass,
    name: ship.name,
    length: ship.length,
    isFlagship: ship.isFlagship,
    origin: { ...ship.origin },
    orientation: ship.orientation,
    cells: ship.cells.map((c) => ({ ...c })),
    ownerId: ship.ownerId
  };
}

export function grantCommanderEnergy(
  state: InternalRoomState,
  player: InternalPlayerState,
  amount: number
): void {
  if (!state.modeConfig.commanderAbilitiesEnabled || amount <= 0) {
    return;
  }
  player.commander.energy = Math.min(
    player.commander.maxEnergy,
    Math.round(player.commander.energy + amount)
  );
}

export function appendBattleLog(
  state: InternalRoomState,
  partial: {
    kind: InternalRoomState['battleLog'][number]['kind'];
    actorId?: string;
    targetId?: string;
    coord?: Coord;
    result?: ShotResultKind;
    message: string;
    i18nKey?: string;
    i18nParams?: I18nParams;
  }
): void {
  state.battleLog.push({
    id: `log-${state.turnNumber}-${state.battleLog.length + 1}-${Date.now()}`,
    turn: state.turnNumber,
    timestamp: Date.now(),
    ...partial
  });
  if (state.battleLog.length > 250) {
    state.battleLog.splice(0, state.battleLog.length - 250);
  }
}

/**
 * Authoritative single-cell impact resolver shared by `fireShot` and Kraken's `cross_salvo`.
 * Handles supply crates, sea mines, Mirage decoys, Ironclad flagship shield, hits, sinks,
 * Valkyrie neighbor auto-reveal, Kraken +20% energy, Aegis flagship jamming deactivation,
 * and player elimination.
 */
export function resolveCellImpact(
  state: InternalRoomState,
  attacker: InternalPlayerState,
  targetBoard: InternalPlayerBoard,
  coord: Coord,
  opts: { emitShotFiredEvent: boolean; countAsStatShot: boolean }
): CellImpactResolution {
  const key = coordKey(coord);
  const events: BattleRealtimeEvent[] = [];

  if (opts.countAsStatShot) {
    attacker.stats.shotsFired += 1;
  }

  // 1. Neutral Supply Crate check
  const crate = targetBoard.supplyCrates.find(
    (c) => !c.collected && c.coord.x === coord.x && c.coord.y === coord.y
  );
  if (crate) {
    crate.collected = true;
    attacker.stats.cratesCollected += 1;
    targetBoard.incomingShots.set(key, {
      coord: { ...coord },
      state: 'crate_opened',
      revealedById: attacker.id
    });

    if (crate.reward === 'energy_boost') {
      grantCommanderEnergy(state, attacker, crate.amount);
    } else if (crate.reward === 'extra_shot') {
      state.shotsRemainingThisTurn += crate.amount;
      state.shotsTotalThisTurn += crate.amount;
    }

    appendBattleLog(state, {
      kind: 'crate',
      actorId: attacker.id,
      coord: { ...coord },
      result: 'crate_collected',
      message:
        crate.reward === 'energy_boost'
          ? `${attacker.name} birgt eine Versorgungskiste bei ${formatCoord(coord)} (+${crate.amount} Energie)!`
          : `${attacker.name} birgt eine Versorgungskiste bei ${formatCoord(coord)} (+${crate.amount} Extra-Schuss)!`,
      i18nKey: crate.reward === 'energy_boost' ? 'log.crateEnergy' : 'log.crateExtraShot',
      i18nParams: { player: attacker.name, coord: formatCoord(coord), amount: crate.amount }
    });

    events.push({
      type: 'crate_collected',
      collectorId: attacker.id,
      boardOwnerId: targetBoard.ownerId,
      coord: { ...coord },
      reward: crate.reward,
      amount: crate.amount
    });
    if (opts.emitShotFiredEvent) {
      events.push({
        type: 'shot_fired',
        attackerId: attacker.id,
        targetPlayerId: targetBoard.ownerId,
        coord: { ...coord },
        result: 'crate_collected',
        crateReward: crate.reward
      });
    }

    return {
      coord: { ...coord },
      result: 'crate_collected',
      crateReward: crate.reward,
      crateRewardAmount: crate.amount,
      events
    };
  }

  // 2. Hidden Sea Mine check (Aegis or neutral map mine; owners don't trigger own mines)
  const mine = targetBoard.mines.find(
    (m) =>
      !m.triggered &&
      m.ownerId !== attacker.id &&
      m.coord.x === coord.x &&
      m.coord.y === coord.y
  );
  if (mine) {
    mine.triggered = true;
    attacker.stats.minesTriggered += 1;
    attacker.stats.misses += 1;
    attacker.stats.currentHitStreak = 0;

    const drained = Math.min(attacker.commander.energy, mine.energyDrain);
    attacker.commander.energy = Math.max(0, attacker.commander.energy - mine.energyDrain);

    if (mine.ownerId) {
      const mineOwner = state.players.get(mine.ownerId);
      if (mineOwner && mineOwner.commander.activeMinesCount > 0) {
        mineOwner.commander.activeMinesCount -= 1;
      }
    }

    targetBoard.incomingShots.set(key, {
      coord: { ...coord },
      state: 'mine_triggered',
      revealedById: attacker.id
    });

    appendBattleLog(state, {
      kind: 'mine',
      actorId: attacker.id,
      targetId: targetBoard.ownerId,
      coord: { ...coord },
      result: 'mine_triggered',
      message: `${attacker.name} löst eine versteckte Seemine bei ${formatCoord(coord)} aus (−${drained} Energie)!`,
      i18nKey: 'log.mineTriggered',
      i18nParams: { player: attacker.name, coord: formatCoord(coord), drained }
    });

    events.push({
      type: 'mine_triggered',
      attackerId: attacker.id,
      boardOwnerId: targetBoard.ownerId,
      coord: { ...coord },
      energyDrained: drained,
      bonusTurnCancelled: true,
      ...(mine.ownerId ? { mineOwnerId: mine.ownerId } : {})
    });
    if (opts.emitShotFiredEvent) {
      events.push({
        type: 'shot_fired',
        attackerId: attacker.id,
        targetPlayerId: targetBoard.ownerId,
        coord: { ...coord },
        result: 'mine_triggered',
        mineTriggered: true
      });
    }

    return {
      coord: { ...coord },
      result: 'mine_triggered',
      mineTriggered: true,
      energyDrained: drained,
      events
    };
  }

  // 3. Mirage Decoy Buoy check (appears as 'hit' to enemy, does NOT count as a ship!)
  const decoy = targetBoard.decoys.find(
    (d) =>
      !d.triggered &&
      d.ownerId !== attacker.id &&
      d.coord.x === coord.x &&
      d.coord.y === coord.y
  );
  if (decoy) {
    decoy.triggered = true;
    const decoyOwner = state.players.get(decoy.ownerId);
    if (decoyOwner) {
      decoyOwner.commander.decoyTriggered = true;
    }

    attacker.stats.misses += 1;
    attacker.stats.currentHitStreak = 0;
    // Recorded as 'hit' so enemy board shows a decoy hit without revealing it's a decoy!
    targetBoard.incomingShots.set(key, {
      coord: { ...coord },
      state: 'hit',
      shipOwnerId: decoy.ownerId,
      revealedById: attacker.id,
      isDecoy: true
    });

    appendBattleLog(state, {
      kind: 'shot',
      actorId: attacker.id,
      targetId: targetBoard.ownerId,
      coord: { ...coord },
      result: 'hit',
      message: `${attacker.name} erzielt TREFFER auf ${formatCoord(coord)}!`,
      i18nKey: 'log.shotHit',
      i18nParams: { player: attacker.name, coord: formatCoord(coord) }
    });

    events.push({
      type: 'decoy_triggered',
      attackerId: attacker.id,
      boardOwnerId: targetBoard.ownerId,
      coord: { ...coord },
      decoyOwnerId: decoy.ownerId,
      revealedAsDecoy: false
    });
    if (opts.emitShotFiredEvent) {
      events.push({
        type: 'shot_fired',
        attackerId: attacker.id,
        targetPlayerId: targetBoard.ownerId,
        coord: { ...coord },
        result: 'hit'
      });
    }

    return {
      coord: { ...coord },
      result: 'hit',
      events
    };
  }

  // 4. Ship impact check (ignore own/allied ships in shared-board mode)
  const hitShip = targetBoard.ships.find((ship) => {
    if (ship.ownerId === attacker.id) return false;
    if (
      state.modeConfig.teamsEnabled &&
      attacker.teamId &&
      state.players.get(ship.ownerId)?.teamId === attacker.teamId
    ) {
      return false;
    }
    return ship.cells.some((c) => c.x === coord.x && c.y === coord.y);
  });

  if (!hitShip) {
    attacker.stats.misses += 1;
    attacker.stats.currentHitStreak = 0;
    targetBoard.incomingShots.set(key, {
      coord: { ...coord },
      state: 'miss',
      revealedById: attacker.id
    });

    appendBattleLog(state, {
      kind: 'shot',
      actorId: attacker.id,
      targetId: targetBoard.ownerId,
      coord: { ...coord },
      result: 'miss',
      message: `${attacker.name} feuert auf ${formatCoord(coord)} — Fehlschuss.`,
      i18nKey: 'log.shotMiss',
      i18nParams: { player: attacker.name, coord: formatCoord(coord) }
    });

    if (opts.emitShotFiredEvent) {
      events.push({
        type: 'shot_fired',
        attackerId: attacker.id,
        targetPlayerId: targetBoard.ownerId,
        coord: { ...coord },
        result: 'miss'
      });
    }

    return {
      coord: { ...coord },
      result: 'miss',
      events
    };
  }

  // 4a. Ironclad Reactive Armor Plate (Tier 1/3) OR Flagship Passive Shield absorbs the hit!
  const shipOwner = state.players.get(hitShip.ownerId);
  const reactiveShield = targetBoard.armorShields.find(
    (s) =>
      !s.consumed &&
      s.ownerId === hitShip.ownerId &&
      s.coord.x === coord.x &&
      s.coord.y === coord.y
  );
  const flagshipShieldTriggered = Boolean(
    !reactiveShield &&
      state.modeConfig.commanderAbilitiesEnabled &&
      shipOwner &&
      shipOwner.commander.commanderId === 'ironclad' &&
      shipOwner.commander.flagshipShieldActive &&
      hitShip.isFlagship
  );
  if (reactiveShield || flagshipShieldTriggered) {
    if (reactiveShield) {
      reactiveShield.consumed = true;
    } else if (shipOwner) {
      shipOwner.commander.flagshipShieldActive = false;
    }
    // Mark as 'shielded' (cell remains intact & re-targetable so enemy can damage ship next!)
    targetBoard.incomingShots.set(key, {
      coord: { ...coord },
      state: 'shielded',
      shipTemplateId: hitShip.templateId,
      shipOwnerId: hitShip.ownerId,
      revealedById: attacker.id
    });

    const ownerName = shipOwner?.name ?? hitShip.ownerId;
    appendBattleLog(state, {
      kind: 'shot',
      actorId: attacker.id,
      targetId: hitShip.ownerId,
      coord: { ...coord },
      result: 'shield_absorbed',
      message: `${ownerName}s Panzerung absorbiert den Treffer bei ${formatCoord(coord)}!`,
      i18nKey: 'log.shieldAbsorbed',
      i18nParams: { owner: ownerName, coord: formatCoord(coord) }
    });

    events.push({
      type: 'shield_absorbed',
      attackerId: attacker.id,
      targetPlayerId: hitShip.ownerId,
      boardOwnerId: targetBoard.ownerId,
      coord: { ...coord }
    });
    if (opts.emitShotFiredEvent) {
      events.push({
        type: 'shot_fired',
        attackerId: attacker.id,
        targetPlayerId: targetBoard.ownerId,
        coord: { ...coord },
        result: 'shield_absorbed',
        hitOwnerId: hitShip.ownerId,
        shieldAbsorbed: true
      });
    }

    return {
      coord: { ...coord },
      result: 'shield_absorbed',
      hitOwnerId: hitShip.ownerId,
      shieldAbsorbed: true,
      events
    };
  }

  // 4b. Confirmed Hit or Sunk
  const prevShotRecord = targetBoard.incomingShots.get(key);
  const wasRepairedBefore = Boolean(
    prevShotRecord?.wasRepaired || prevShotRecord?.state === 'repaired'
  );
  attacker.stats.hits += 1;
  attacker.stats.currentHitStreak += 1;
  if (attacker.stats.currentHitStreak > attacker.stats.longestHitStreak) {
    attacker.stats.longestHitStreak = attacker.stats.currentHitStreak;
  }
  hitShip.hitKeys.add(key);

  const allSegmentsHit = hitShip.cells.every((c) => hitShip.hitKeys.has(coordKey(c)));
  let result: ShotResultKind = 'hit';
  let sunkShipDto: SunkShipDto | undefined;
  let revealedNeighbors: Coord[] | undefined;

  if (allSegmentsHit && !hitShip.isSunk) {
    hitShip.isSunk = true;
    result = 'sunk';
    attacker.stats.shipsSunk += 1;
    sunkShipDto = toSunkShipDto(hitShip);

    // Mark all cells of this ship as 'sunk'
    for (const sc of hitShip.cells) {
      const scKey = coordKey(sc);
      const prevCell = targetBoard.incomingShots.get(scKey);
      targetBoard.incomingShots.set(scKey, {
        coord: { ...sc },
        state: 'sunk',
        shipTemplateId: hitShip.templateId,
        shipOwnerId: hitShip.ownerId,
        revealedById: attacker.id,
        ...(prevCell?.wasRepaired ? { wasRepaired: true } : {})
      });
    }

    // Deactivate Aegis jamming aura / Ironclad shield if flagship sank
    if (shipOwner && hitShip.isFlagship) {
      shipOwner.commander.jammingActive = false;
      shipOwner.commander.flagshipShieldActive = false;
    }

    const ownerName = shipOwner?.name ?? targetBoard.ownerId;
    appendBattleLog(state, {
      kind: 'sunk',
      actorId: attacker.id,
      targetId: hitShip.ownerId,
      coord: { ...coord },
      result: 'sunk',
      message: `${attacker.name} trifft ${formatCoord(coord)} und VERSENKT ${ownerName}s ${hitShip.name} (${hitShip.length})!`,
      i18nKey: 'log.shotSunk',
      i18nParams: {
        player: attacker.name,
        coord: formatCoord(coord),
        owner: ownerName,
        ship: hitShip.templateId,
        length: hitShip.length
      }
    });

    // Valkyrie Passive: sunk enemy ships auto-reveal all 8-way neighboring water cells!
    if (
      state.modeConfig.commanderAbilitiesEnabled &&
      attacker.commander.commanderId === 'valkyrie'
    ) {
      const islandSet = new Set(targetBoard.terrain.islands.map(coordKey));
      const shipCellSet = new Set(hitShip.cells.map(coordKey));
      const autoRevealed: Coord[] = [];
      const seen = new Set<string>();

      for (const sc of hitShip.cells) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nc: Coord = { x: sc.x + dx, y: sc.y + dy };
            const nk = coordKey(nc);
            if (
              seen.has(nk) ||
              shipCellSet.has(nk) ||
              islandSet.has(nk) ||
              !isWithinBounds(nc, targetBoard.width, targetBoard.height) ||
              targetBoard.incomingShots.has(nk)
            ) {
              continue;
            }
            // Don't accidentally auto-reveal another player's intact ship on a shared arena board
            const occupiedByOtherShip = targetBoard.ships.some(
              (other) =>
                other !== hitShip && other.cells.some((oc) => oc.x === nc.x && oc.y === nc.y)
            );
            if (occupiedByOtherShip) {
              continue;
            }
            seen.add(nk);
            targetBoard.incomingShots.set(nk, {
              coord: nc,
              state: 'miss',
              revealedById: attacker.id
            });
            autoRevealed.push(nc);
          }
        }
      }

      if (autoRevealed.length > 0) {
        revealedNeighbors = autoRevealed;
        events.push({
          type: 'neighbors_revealed',
          attackerId: attacker.id,
          boardOwnerId: targetBoard.ownerId,
          sunkShipTemplateId: hitShip.templateId,
          revealedCoords: autoRevealed
        });
      }
    }

    // Check if target ship's owner is now eliminated
    if (shipOwner && !shipOwner.eliminated && isPlayerFleetEliminated(state, shipOwner.id)) {
      shipOwner.eliminated = true;
      events.push({
        type: 'player_eliminated',
        playerId: shipOwner.id,
        eliminatedByPlayerId: attacker.id
      });
      appendBattleLog(state, {
        kind: 'elimination',
        actorId: attacker.id,
        targetId: shipOwner.id,
        message: `${shipOwner.name}s gesamte Flotte wurde vernichtet!`,
        i18nKey: 'log.playerEliminated',
        i18nParams: { player: shipOwner.name }
      });
    }
  } else {
    targetBoard.incomingShots.set(key, {
      coord: { ...coord },
      state: 'hit',
      shipTemplateId: hitShip.templateId,
      shipOwnerId: hitShip.ownerId,
      revealedById: attacker.id,
      ...(wasRepairedBefore ? { wasRepaired: true } : {})
    });

    appendBattleLog(state, {
      kind: 'shot',
      actorId: attacker.id,
      targetId: hitShip.ownerId,
      coord: { ...coord },
      result: 'hit',
      message: `${attacker.name} erzielt TREFFER auf ${formatCoord(coord)}!`,
      i18nKey: 'log.shotHit',
      i18nParams: { player: attacker.name, coord: formatCoord(coord) }
    });
  }

  // Commander energy gain on hit (Kraken receives +20% via hitEnergyMultiplier = 1.2)
  if (state.modeConfig.commanderAbilitiesEnabled) {
    const meta = COMMANDER_BY_ID[attacker.commander.commanderId];
    if (meta) {
      const energyGain = Math.round(meta.energyGainPerHit * meta.hitEnergyMultiplier);
      grantCommanderEnergy(state, attacker, energyGain);
    }
  }

  if (opts.emitShotFiredEvent) {
    events.unshift({
      type: 'shot_fired',
      attackerId: attacker.id,
      targetPlayerId: targetBoard.ownerId,
      coord: { ...coord },
      result,
      hitOwnerId: hitShip.ownerId,
      ...(sunkShipDto ? { sunkShip: sunkShipDto } : {})
    });
  }

  return {
    coord: { ...coord },
    result,
    hitOwnerId: hitShip.ownerId,
    ...(sunkShipDto ? { sunkShip: sunkShipDto } : {}),
    ...(revealedNeighbors ? { revealedNeighbors } : {}),
    events
  };
}
