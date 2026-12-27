import {
  SHARED_ARENA_BOARD_ID,
  canPlaceDecoyBuoy,
  canPlaceSingleShip,
  checkCellTargetable,
  computeShipCells,
  coordKey,
  formatCoord,
  getFleetForPlayer,
  resolveCommanderAbility,
  type AbilityCastPayload,
  type AbilityOutcomeDto,
  type BattleRealtimeEvent,
  type Coord,
  type ErrorCode,
  type I18nParams,
  type ShipPlacementInput,
  type ShotOutcomeDto
} from '@schiffe/shared';
import { getCommanderDefinition } from './commanders/index.js';
import type { CommanderHookContext } from './commanders/CommanderTypes.js';
import { appendBattleLog, grantCommanderEnergy, resolveCellImpact } from './impactResolver.js';
import type {
  InternalPlacedShip,
  InternalPlayerState,
  InternalRoomState
} from './InternalState.js';
import { getGameModeStrategy } from './modes/index.js';
import { collectBoardOccupiedKeys } from './modes/stormAndCrates.js';
import {
  buildTeam2v2Pairings,
  evaluateTeam2v2FlankTransition
} from './modes/Team2v2Mode.js';
import { generateNeutralMines } from './modes/terrainGenerator.js';

export type EngineResult<T> =
  | { ok: true; data: T; events: BattleRealtimeEvent[] }
  | { ok: false; code: ErrorCode; message: string; i18nKey?: string; i18nParams?: I18nParams };

function makeHookContext(room: InternalRoomState, player: InternalPlayerState): CommanderHookContext {
  return {
    room,
    player,
    grantEnergy(amount: number) {
      grantCommanderEnergy(room, player, amount);
    }
  };
}

function countAliveShipsForPlayer(state: InternalRoomState, playerId: string): number {
  if (state.modeConfig.sharedBoard) {
    const board = state.boards.get(SHARED_ARENA_BOARD_ID);
    if (!board) return 0;
    return board.ships.filter((s) => s.ownerId === playerId && !s.isSunk).length;
  }
  const board = state.boards.get(playerId);
  if (!board) return 0;
  return board.ships.filter((s) => !s.isSunk).length;
}

export class BattleEngine {
  public static applyFleetPlacement(
    state: InternalRoomState,
    playerId: string,
    placements: ReadonlyArray<ShipPlacementInput>,
    decoyCoord?: Coord | null
  ): EngineResult<undefined> {
    if (state.phase !== 'PLACEMENT') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Schiffe können nur in der Platzierungsphase positioniert werden.'
      };
    }

    const player = state.players.get(playerId);
    const boardKey = state.modeConfig.sharedBoard ? SHARED_ARENA_BOARD_ID : playerId;
    const board = state.boards.get(boardKey);
    if (!player || !board) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Spieler nicht im Raum gefunden.' };
    }

    const playerFleet = getFleetForPlayer(state.modeConfig, player.commander.commanderId);
    const deploymentZone = state.modeConfig.sharedBoard
      ? (board.deploymentZones.get(playerId) ?? null)
      : null;

    // Collect all currently blocked cells: pre-existing active mines & uncollected supply crates
    const blockedCoords: Coord[] = [
      ...board.mines.filter((m) => !m.triggered).map((m) => m.coord),
      ...board.supplyCrates.filter((c) => !c.collected).map((c) => c.coord)
    ];

    const strategy = getGameModeStrategy(state.modeConfig.modeId);
    const check = strategy.validatePlacement(
      placements,
      board.terrain,
      state.modeConfig,
      playerFleet,
      { deploymentZone, blockedCoords }
    );
    if (!check.valid) {
      return {
        ok: false,
        code: 'INVALID_PLACEMENT',
        message: check.reason ?? 'Ungültige Flottenaufstellung.',
        ...(check.reasonCode ? { i18nKey: check.reasonCode } : {}),
        ...(check.reasonParams ? { i18nParams: check.reasonParams } : {})
      };
    }

    const templateById = new Map(playerFleet.map((t) => [t.id, t]));
    const internalShips: InternalPlacedShip[] = placements.map((p) => {
      const tmpl = templateById.get(p.templateId)!;
      return {
        templateId: tmpl.id,
        shipClass: tmpl.shipClass,
        name: tmpl.name,
        length: tmpl.length,
        isFlagship: Boolean(tmpl.isFlagship),
        ...(tmpl.cells ? { shapeCells: tmpl.cells.map((c) => ({ ...c })) } : {}),
        origin: { ...p.origin },
        orientation: p.orientation,
        cells: computeShipCells(p.origin, tmpl, p.orientation),
        hitKeys: new Set<string>(),
        isSunk: false,
        ownerId: playerId
      };
    });

    // In shared-board mode, double-check zero overlap & spacing against all other players' ships
    if (state.modeConfig.sharedBoard) {
      const otherShips = board.ships
        .filter((s) => s.ownerId !== playerId)
        .map((s) => ({ templateId: `${s.ownerId}:${s.templateId}`, cells: s.cells }));

      for (const ship of internalShips) {
        const tmpl = templateById.get(ship.templateId)!;
        const collisionCheck = canPlaceSingleShip(
          { templateId: `${playerId}:${ship.templateId}`, origin: ship.origin, orientation: ship.orientation },
          tmpl,
          otherShips,
          board.terrain,
          state.modeConfig,
          { deploymentZone, blockedCoords }
        );
        if (!collisionCheck.valid) {
          return {
            ok: false,
            code: 'INVALID_PLACEMENT',
            message: collisionCheck.reason ?? 'Kollision mit einer anderen Flotte in der Arena.',
            ...(collisionCheck.reasonCode ? { i18nKey: collisionCheck.reasonCode } : {}),
            ...(collisionCheck.reasonParams ? { i18nParams: collisionCheck.reasonParams } : {})
          };
        }
      }
    }

    // Validate Mirage passive decoy buoy if provided (only when commander abilities are enabled)
    let validatedDecoy: Coord | null = null;
    if (
      state.modeConfig.commanderAbilitiesEnabled &&
      player.commander.commanderId === 'mirage' &&
      decoyCoord
    ) {
      const allShipsForDecoy = state.modeConfig.sharedBoard
        ? [...board.ships.filter((s) => s.ownerId !== playerId), ...internalShips]
        : internalShips;
      const decoyCheck = canPlaceDecoyBuoy(
        decoyCoord,
        allShipsForDecoy,
        board.terrain,
        state.modeConfig,
        { blockedCoords }
      );
      if (!decoyCheck.valid) {
        return {
          ok: false,
          code: 'INVALID_PLACEMENT',
          message: decoyCheck.reason ?? 'Ungültige Position für die Köderboje.',
          ...(decoyCheck.reasonCode ? { i18nKey: decoyCheck.reasonCode } : {}),
          ...(decoyCheck.reasonParams ? { i18nParams: decoyCheck.reasonParams } : {})
        };
      }
      validatedDecoy = { ...decoyCoord };
    }

    // Commit ships & optional decoy
    if (state.modeConfig.sharedBoard) {
      board.ships = [...board.ships.filter((s) => s.ownerId !== playerId), ...internalShips];
      board.decoys = board.decoys.filter((d) => d.ownerId !== playerId);
    } else {
      board.ships = internalShips;
      board.incomingShots.clear();
      board.decoys = [];
    }

    if (validatedDecoy) {
      board.decoys.push({
        ownerId: playerId,
        coord: validatedDecoy,
        triggered: false
      });
      player.commander.decoyPlaced = true;
      player.commander.decoyTriggered = false;
    } else {
      player.commander.decoyPlaced = false;
      player.commander.decoyTriggered = false;
    }

    player.placementLocked = true;
    return { ok: true, data: undefined, events: [] };
  }

  public static beginBattle(
    state: InternalRoomState,
    rng: () => number = Math.random
  ): BattleRealtimeEvent[] {
    const strategy = getGameModeStrategy(state.modeConfig.modeId);
    state.phase = 'BATTLE';
    state.turnNumber = 1;
    state.roundNumber = 1;
    state.botThinking = false;
    state.winnerId = null;
    state.winnerTeamId = null;
    state.victoryReason = null;
    state.battleStartedAtMs = Date.now();
    state.battleEndedAtMs = null;
    state.intelZones = [];
    state.battleLog = [];
    state.turnOrder = strategy.buildTurnOrder(state);
    state.team2v2Pairings =
      state.modeConfig.modeId === 'team_2v2' ? buildTeam2v2Pairings(state) : [];
    state.flankUnlockedEmitted = false;

    // Spawn hidden neutral map mines AFTER all ships & decoys are placed,
    // strictly excluding every ship cell, island, supply crate, decoy, and existing mine!
    if (state.modeConfig.minesEnabled) {
      for (const board of state.boards.values()) {
        const existingNeutral = board.mines.filter((m) => m.ownerId === null && !m.triggered).length;
        const targetCount = state.modeConfig.sharedBoard
          ? Math.max(2, Math.floor(state.playerOrder.length))
          : 2;
        const toSpawn = Math.max(0, targetCount - existingNeutral);
        if (toSpawn > 0) {
          const occupied = collectBoardOccupiedKeys(board);
          const spawned = generateNeutralMines(board.width, board.height, occupied, toSpawn, rng);
          board.mines.push(...spawned);
        }
      }
    }

    const startIdx = Math.floor(rng() * state.turnOrder.length);
    const startingPlayerId = state.turnOrder[startIdx]!;
    state.startingPlayerId = startingPlayerId;
    state.activeTurnPlayerId = startingPlayerId;

    for (const pid of state.playerOrder) {
      const p = state.players.get(pid);
      if (!p) continue;
      p.eliminated = false;
      const def = getCommanderDefinition(p.commander.commanderId);
      p.commander.maxEnergy = def.maxEnergy;
      p.commander.energy = state.modeConfig.commanderAbilitiesEnabled ? def.startingEnergy : 0;
      p.commander.cooldownRemaining = 0;
      p.commander.usedThisTurn = false;
      p.commander.flagshipShieldActive = false;
      p.commander.jammingActive = false;
      p.commander.activeMinesCount = 0;
      p.stats = {
        shotsFired: 0,
        hits: 0,
        misses: 0,
        shipsSunk: 0,
        currentHitStreak: 0,
        longestHitStreak: 0,
        abilitiesUsed: 0,
        minesTriggered: 0,
        cratesCollected: 0
      };
      if (state.modeConfig.commanderAbilitiesEnabled) {
        def.passiveHooks.onMatchStart?.(makeHookContext(state, p));
      }
    }

    const firstPlayer = state.players.get(startingPlayerId);
    if (firstPlayer) {
      BattleEngine.startTurnForPlayer(state, firstPlayer);
      appendBattleLog(state, {
        kind: 'system',
        actorId: firstPlayer.id,
        message: `Gefecht eröffnet. ${firstPlayer.name} hat die Initiative.`,
        i18nKey: 'log.battleStarted',
        i18nParams: { player: firstPlayer.name }
      });
    }

    return [];
  }

  public static startTurnForPlayer(state: InternalRoomState, player: InternalPlayerState): void {
    player.commander.usedThisTurn = false;
    if (player.commander.cooldownRemaining > 0) {
      player.commander.cooldownRemaining -= 1;
    }
    if (state.modeConfig.commanderAbilitiesEnabled) {
      const def = getCommanderDefinition(player.commander.commanderId);
      def.passiveHooks.onTurnStart?.(makeHookContext(state, player));
    }

    const shotsTotal =
      state.modeConfig.turnRule === 'salvo'
        ? Math.max(1, countAliveShipsForPlayer(state, player.id))
        : 1;
    state.shotsTotalThisTurn = shotsTotal;
    state.shotsRemainingThisTurn = shotsTotal;
    state.turnDeadlineMs =
      state.modeConfig.turnTimerSeconds > 0
        ? Date.now() + state.modeConfig.turnTimerSeconds * 1000
        : null;
  }

  public static handleTurnTimeout(
    state: InternalRoomState,
    expectedPlayerId: string
  ): EngineResult<{ nextTurnPlayerId: string | null }> {
    if (state.phase !== 'BATTLE' || state.activeTurnPlayerId !== expectedPlayerId) {
      return { ok: false, code: 'INVALID_PHASE', message: 'Kein aktiver Zug für Timeout.' };
    }

    const timedOutPlayer = state.players.get(expectedPlayerId);
    const strategy = getGameModeStrategy(state.modeConfig.modeId);
    const turnAdvance = strategy.resolveNextTurn(state, {
      attackerId: expectedPlayerId,
      result: 'miss'
    });

    const events: BattleRealtimeEvent[] = [];
    if (timedOutPlayer) {
      appendBattleLog(state, {
        kind: 'system',
        actorId: timedOutPlayer.id,
        message: `${timedOutPlayer.name} hat das Zeitlimit überschritten — Zug verfällt.`,
        i18nKey: 'log.turnTimeout',
        i18nParams: { player: timedOutPlayer.name }
      });
    }

    state.activeTurnPlayerId = turnAdvance.nextPlayerId;
    state.turnNumber += 1;

    events.push({
      type: 'turn_timeout',
      playerId: expectedPlayerId,
      nextTurnPlayerId: state.activeTurnPlayerId
    });

    if (turnAdvance.roundAdvanced) {
      state.roundNumber += 1;
      events.push(...strategy.onRoundCompleted(state));
      evaluateTeam2v2FlankTransition(state, events);
      const victory = BattleEngine.checkAndApplyVictory(state, events);
      if (victory) {
        return { ok: true, data: { nextTurnPlayerId: null }, events };
      }
    }

    const nextPlayer = state.players.get(turnAdvance.nextPlayerId);
    if (nextPlayer) {
      BattleEngine.startTurnForPlayer(state, nextPlayer);
    }

    return { ok: true, data: { nextTurnPlayerId: state.activeTurnPlayerId }, events };
  }

  private static checkAndApplyVictory(
    state: InternalRoomState,
    events: BattleRealtimeEvent[]
  ): { winnerId: string | null; winnerTeamId: InternalRoomState['winnerTeamId'] } | null {
    const strategy = getGameModeStrategy(state.modeConfig.modeId);
    const victory = strategy.evaluateVictory(state);
    if (!victory) {
      return null;
    }

    state.phase = 'FINISHED';
    state.botThinking = false;
    state.winnerId = victory.winnerId;
    state.winnerTeamId = victory.winnerTeamId;
    state.victoryReason = victory.reason;
    state.battleEndedAtMs = Date.now();
    state.activeTurnPlayerId = null;
    state.turnDeadlineMs = null;
    state.shotsRemainingThisTurn = 0;

    const winner = victory.winnerId ? state.players.get(victory.winnerId) : undefined;
    appendBattleLog(state, {
      kind: 'victory',
      ...(winner ? { actorId: winner.id } : {}),
      message: victory.winnerTeamId
        ? `Gefecht beendet — Team ${victory.winnerTeamId.toUpperCase()} erringt den Sieg!`
        : winner
          ? `Gefecht beendet — ${winner.name} erringt den Sieg!`
          : 'Gefecht beendet.',
      i18nKey: victory.winnerTeamId
        ? 'log.victoryTeam'
        : winner
          ? 'log.victoryPlayer'
          : 'log.victoryGeneric',
      i18nParams: victory.winnerTeamId
        ? { team: victory.winnerTeamId.toUpperCase() }
        : winner
          ? { player: winner.name }
          : undefined
    });

    events.push({
      type: 'match_finished',
      winnerId: victory.winnerId,
      winnerTeamId: victory.winnerTeamId,
      reason: victory.reason
    });

    return { winnerId: victory.winnerId, winnerTeamId: victory.winnerTeamId };
  }

  public static executeAbility(
    state: InternalRoomState,
    casterId: string,
    input: AbilityCastPayload
  ): EngineResult<AbilityOutcomeDto> {
    if (state.phase !== 'BATTLE') {
      return { ok: false, code: 'INVALID_PHASE', message: 'Kein aktives Gefecht.' };
    }
    if (!state.modeConfig.commanderAbilitiesEnabled) {
      return {
        ok: false,
        code: 'COMMANDERS_DISABLED',
        message: 'Kommandanten-Fähigkeiten sind in diesem Raum deaktiviert.'
      };
    }
    if (state.activeTurnPlayerId !== casterId) {
      return { ok: false, code: 'NOT_YOUR_TURN', message: 'Du bist aktuell nicht am Zug.' };
    }

    const caster = state.players.get(casterId);
    if (!caster || caster.eliminated) {
      return { ok: false, code: 'PLAYER_ELIMINATED', message: 'Spieler nicht mehr aktiv.' };
    }

    if (caster.commander.usedThisTurn) {
      return {
        ok: false,
        code: 'ABILITY_USED_THIS_TURN',
        message: 'Pro Zug kann nur eine Kommandanten-Fähigkeit aktiviert werden.'
      };
    }
    if (caster.commander.cooldownRemaining > 0) {
      return {
        ok: false,
        code: 'ABILITY_ON_COOLDOWN',
        message: `Fähigkeit regeneriert noch (${caster.commander.cooldownRemaining} Zug/Züge).`,
        i18nKey: 'error.abilityCooldown',
        i18nParams: { turns: caster.commander.cooldownRemaining }
      };
    }

    const def = getCommanderDefinition(caster.commander.commanderId);
    const abilityMeta = resolveCommanderAbility(caster.commander.commanderId, {
      tier: input.tier,
      abilityId: input.abilityId
    });
    if (!abilityMeta) {
      return {
        ok: false,
        code: 'INVALID_ABILITY_TARGET',
        message: 'Unbekannte oder ungültige Kommandanten-Fähigkeit.'
      };
    }

    if (caster.commander.energy < abilityMeta.energyCost) {
      return {
        ok: false,
        code: 'INSUFFICIENT_ENERGY',
        message: `Nicht genug Energie (${caster.commander.energy}/${abilityMeta.energyCost}).`,
        i18nKey: 'error.insufficientEnergy',
        i18nParams: { current: caster.commander.energy, cost: abilityMeta.energyCost }
      };
    }

    const exec = def.executeActiveAbility(makeHookContext(state, caster), input, abilityMeta);
    if (!exec.ok) {
      return {
        ok: false,
        code: exec.errorCode ?? 'INVALID_ABILITY_TARGET',
        message: exec.errorMessage ?? 'Fähigkeit konnte nicht ausgeführt werden.',
        ...(exec.errorKey ? { i18nKey: exec.errorKey } : {}),
        ...(exec.errorParams ? { i18nParams: exec.errorParams } : {})
      };
    }

    caster.commander.energy = Math.max(0, caster.commander.energy - abilityMeta.energyCost);
    caster.commander.cooldownRemaining = abilityMeta.cooldownTurns;
    caster.commander.usedThisTurn = true;
    caster.stats.abilitiesUsed += 1;

    if (exec.intelZone) {
      state.intelZones.push(exec.intelZone);
    }

    if (exec.publicLogMessage) {
      appendBattleLog(state, {
        kind: 'ability',
        actorId: caster.id,
        ...(input.targetPlayerId ? { targetId: input.targetPlayerId } : {}),
        ...(input.coord ? { coord: { ...input.coord } } : {}),
        message: exec.publicLogMessage,
        ...(exec.publicLogKey ? { i18nKey: exec.publicLogKey } : {}),
        ...(exec.publicLogParams ? { i18nParams: exec.publicLogParams } : {})
      });
    }

    const events: BattleRealtimeEvent[] = [
      {
        type: 'ability_triggered',
        casterId: caster.id,
        abilityId: abilityMeta.id,
        abilityName: abilityMeta.name,
        ...(input.targetPlayerId ? { targetPlayerId: input.targetPlayerId } : {}),
        ...(input.coord ? { coord: { ...input.coord } } : {})
      },
      ...(exec.extraEvents ?? [])
    ];

    // Check 2v2 flank transition and victory after offensive abilities (e.g. Kraken cross_salvo)
    evaluateTeam2v2FlankTransition(state, events);
    const victory = BattleEngine.checkAndApplyVictory(state, events);

    return {
      ok: true,
      data: {
        casterId: caster.id,
        abilityId: abilityMeta.id,
        tier: abilityMeta.tier,
        abilityName: abilityMeta.name,
        ...(input.targetPlayerId ? { targetPlayerId: input.targetPlayerId } : {}),
        ...(input.coord ? { coord: { ...input.coord } } : {}),
        remainingEnergy: caster.commander.energy,
        cooldownTurns: caster.commander.cooldownRemaining,
        summary: exec.casterSummary ?? `${abilityMeta.name} ausgeführt.`,
        ...(exec.casterSummaryKey ? { summaryKey: exec.casterSummaryKey } : {}),
        ...(exec.casterSummaryParams ? { summaryParams: exec.casterSummaryParams } : {}),
        ...(exec.intelZone ? { intelZone: exec.intelZone } : {}),
        ...(exec.salvoImpacts ? { salvoImpacts: exec.salvoImpacts } : {}),
        ...(exec.repairedCoord ? { repairedCoord: exec.repairedCoord } : {}),
        ...(exec.repairedCoords ? { repairedCoords: exec.repairedCoords } : {}),
        ...(exec.armoredCoords ? { armoredCoords: exec.armoredCoords } : {}),
        ...(exec.relocatedShipTemplateId
          ? { relocatedShipTemplateId: exec.relocatedShipTemplateId }
          : {}),
        ...(exec.decoyPlaced ? { decoyPlaced: true } : {}),
        ...(exec.minePlaced ? { minePlaced: true } : {}),
        ...(exec.minesPlacedCount !== undefined ? { minesPlacedCount: exec.minesPlacedCount } : {}),
        ...(exec.enemyEnergyDrained !== undefined
          ? { enemyEnergyDrained: exec.enemyEnergyDrained }
          : {}),
        matchFinished: Boolean(victory),
        winnerId: victory ? victory.winnerId : null,
        winnerTeamId: victory ? victory.winnerTeamId : null
      },
      events
    };
  }

  public static fireShot(
    state: InternalRoomState,
    attackerId: string,
    targetPlayerId: string,
    coord: Coord
  ): EngineResult<ShotOutcomeDto> {
    if (state.phase !== 'BATTLE') {
      return { ok: false, code: 'INVALID_PHASE', message: 'Gefecht läuft nicht.' };
    }
    if (state.activeTurnPlayerId !== attackerId) {
      return { ok: false, code: 'NOT_YOUR_TURN', message: 'Du bist nicht am Zug.' };
    }
    if (
      !coord ||
      typeof coord.x !== 'number' ||
      typeof coord.y !== 'number' ||
      !Number.isInteger(coord.x) ||
      !Number.isInteger(coord.y)
    ) {
      return { ok: false, code: 'INVALID_PAYLOAD', message: 'Ungültige Zielkoordinate.' };
    }

    const attacker = state.players.get(attackerId);
    if (!attacker || attacker.eliminated) {
      return { ok: false, code: 'PLAYER_ELIMINATED', message: 'Spieler ist ausgeschieden.' };
    }

    const effectiveTargetId = state.modeConfig.sharedBoard
      ? SHARED_ARENA_BOARD_ID
      : targetPlayerId;
    const targetBoard = state.boards.get(effectiveTargetId);
    if (!targetBoard) {
      return { ok: false, code: 'INVALID_TARGET', message: 'Ungültiges Ziel.' };
    }

    const strategy = getGameModeStrategy(state.modeConfig.modeId);
    const validTargets = strategy.getValidTargets(state, attackerId);
    if (!validTargets.includes(effectiveTargetId)) {
      return {
        ok: false,
        code: 'INVALID_TARGET',
        message: 'Dieses Ziel kann nicht beschossen werden.'
      };
    }

    const key = coordKey(coord);
    const existingShot = targetBoard.incomingShots.get(key);
    const ownOrAllyShipCells = state.modeConfig.sharedBoard
      ? targetBoard.ships
          .filter(
            (ship) =>
              ship.ownerId === attacker.id ||
              Boolean(
                state.modeConfig.teamsEnabled &&
                  attacker.teamId &&
                  state.players.get(ship.ownerId)?.teamId === attacker.teamId
              )
          )
          .flatMap((ship) => ship.cells)
      : undefined;

    const targetCheck = checkCellTargetable({
      coord,
      width: targetBoard.width,
      height: targetBoard.height,
      islands: targetBoard.terrain.islands,
      existingState: existingShot?.state,
      ownOrAllyShipCells
    });

    if (!targetCheck.targetable) {
      if (targetCheck.reason === 'out_of_bounds') {
        return {
          ok: false,
          code: 'OUT_OF_BOUNDS',
          message: 'Koordinate außerhalb des Spielfelds.',
          i18nKey: 'error.OUT_OF_BOUNDS'
        };
      }
      if (targetCheck.reason === 'island') {
        return {
          ok: false,
          code: 'INVALID_TARGET',
          message: `Koordinate ${formatCoord(coord)} ist eine Insel und kann nicht beschossen werden.`,
          i18nKey: 'error.islandTarget',
          i18nParams: { coord: formatCoord(coord) }
        };
      }
      if (targetCheck.reason === 'own_ship') {
        return {
          ok: false,
          code: 'INVALID_TARGET',
          message: `Koordinate ${formatCoord(coord)} gehört zu deiner eigenen Flotte.`,
          i18nKey: 'error.ownShipTarget',
          i18nParams: { coord: formatCoord(coord) }
        };
      }
      return {
        ok: false,
        code: 'CELL_ALREADY_TARGETED',
        message: `Koordinate ${formatCoord(coord)} wurde bereits beschossen.`,
        i18nKey: 'error.cellAlreadyTargeted',
        i18nParams: { coord: formatCoord(coord) }
      };
    }

    // Consume 1 shot before impact (so an extra_shot crate cleanly adds +1!)
    state.shotsRemainingThisTurn = Math.max(0, state.shotsRemainingThisTurn - 1);

    const impact = resolveCellImpact(state, attacker, targetBoard, coord, {
      emitShotFiredEvent: true,
      countAsStatShot: true
    });

    const events: BattleRealtimeEvent[] = [...impact.events];
    evaluateTeam2v2FlankTransition(state, events);

    const victory = BattleEngine.checkAndApplyVictory(state, events);
    if (victory) {
      return {
        ok: true,
        data: {
          attackerId,
          targetPlayerId: effectiveTargetId,
          coord: { ...coord },
          result: impact.result,
          ...(impact.hitOwnerId ? { hitOwnerId: impact.hitOwnerId } : {}),
          ...(impact.sunkShip ? { sunkShip: impact.sunkShip } : {}),
          ...(impact.shieldAbsorbed ? { shieldAbsorbed: true } : {}),
          ...(impact.mineTriggered ? { mineTriggered: true } : {}),
          ...(impact.energyDrained !== undefined ? { energyDrained: impact.energyDrained } : {}),
          ...(impact.crateReward ? { crateReward: impact.crateReward } : {}),
          ...(impact.crateRewardAmount !== undefined
            ? { crateRewardAmount: impact.crateRewardAmount }
            : {}),
          ...(impact.revealedNeighbors ? { revealedNeighbors: impact.revealedNeighbors } : {}),
          shotsRemainingThisTurn: 0,
          nextTurnPlayerId: null,
          bonusTurnGranted: false,
          matchFinished: true,
          winnerId: victory.winnerId,
          winnerTeamId: victory.winnerTeamId
        },
        events
      };
    }

    // Streak-on-hit bonus shot (cancelled if a sea mine was triggered)
    let bonusTurnGranted = false;
    if (
      state.modeConfig.turnRule === 'streak_on_hit' &&
      !impact.mineTriggered &&
      (impact.result === 'hit' || impact.result === 'sunk')
    ) {
      state.shotsRemainingThisTurn += 1;
      state.shotsTotalThisTurn += 1;
      bonusTurnGranted = true;
    }

    if (impact.crateReward === 'extra_shot') {
      bonusTurnGranted = true;
    }

    if (state.shotsRemainingThisTurn > 0) {
      // Same player continues firing (Salvo / Streak / Extra-Shot crate)
      return {
        ok: true,
        data: {
          attackerId,
          targetPlayerId: effectiveTargetId,
          coord: { ...coord },
          result: impact.result,
          ...(impact.hitOwnerId ? { hitOwnerId: impact.hitOwnerId } : {}),
          ...(impact.sunkShip ? { sunkShip: impact.sunkShip } : {}),
          ...(impact.shieldAbsorbed ? { shieldAbsorbed: true } : {}),
          ...(impact.mineTriggered ? { mineTriggered: true } : {}),
          ...(impact.energyDrained !== undefined ? { energyDrained: impact.energyDrained } : {}),
          ...(impact.crateReward ? { crateReward: impact.crateReward } : {}),
          ...(impact.crateRewardAmount !== undefined
            ? { crateRewardAmount: impact.crateRewardAmount }
            : {}),
          ...(impact.revealedNeighbors ? { revealedNeighbors: impact.revealedNeighbors } : {}),
          shotsRemainingThisTurn: state.shotsRemainingThisTurn,
          nextTurnPlayerId: attackerId,
          bonusTurnGranted,
          matchFinished: false,
          winnerId: null,
          winnerTeamId: null
        },
        events
      };
    }

    // Advance turn to next alive player
    const turnAdvance = strategy.resolveNextTurn(state, {
      attackerId,
      result: impact.result
    });
    state.activeTurnPlayerId = turnAdvance.nextPlayerId;
    state.turnNumber += 1;

    if (turnAdvance.roundAdvanced) {
      state.roundNumber += 1;
      events.push(...strategy.onRoundCompleted(state));
      evaluateTeam2v2FlankTransition(state, events);
      const postRoundVictory = BattleEngine.checkAndApplyVictory(state, events);
      if (postRoundVictory) {
        return {
          ok: true,
          data: {
            attackerId,
            targetPlayerId: effectiveTargetId,
            coord: { ...coord },
            result: impact.result,
            ...(impact.hitOwnerId ? { hitOwnerId: impact.hitOwnerId } : {}),
            ...(impact.sunkShip ? { sunkShip: impact.sunkShip } : {}),
            ...(impact.shieldAbsorbed ? { shieldAbsorbed: true } : {}),
            ...(impact.mineTriggered ? { mineTriggered: true } : {}),
            ...(impact.energyDrained !== undefined ? { energyDrained: impact.energyDrained } : {}),
            ...(impact.crateReward ? { crateReward: impact.crateReward } : {}),
            ...(impact.crateRewardAmount !== undefined
              ? { crateRewardAmount: impact.crateRewardAmount }
              : {}),
            ...(impact.revealedNeighbors ? { revealedNeighbors: impact.revealedNeighbors } : {}),
            shotsRemainingThisTurn: 0,
            nextTurnPlayerId: null,
            bonusTurnGranted: false,
            matchFinished: true,
            winnerId: postRoundVictory.winnerId,
            winnerTeamId: postRoundVictory.winnerTeamId
          },
          events
        };
      }
    }

    const nextPlayer = state.players.get(turnAdvance.nextPlayerId);
    if (nextPlayer) {
      BattleEngine.startTurnForPlayer(state, nextPlayer);
    }

    return {
      ok: true,
      data: {
        attackerId,
        targetPlayerId: effectiveTargetId,
        coord: { ...coord },
        result: impact.result,
        ...(impact.hitOwnerId ? { hitOwnerId: impact.hitOwnerId } : {}),
        ...(impact.sunkShip ? { sunkShip: impact.sunkShip } : {}),
        ...(impact.shieldAbsorbed ? { shieldAbsorbed: true } : {}),
        ...(impact.mineTriggered ? { mineTriggered: true } : {}),
        ...(impact.energyDrained !== undefined ? { energyDrained: impact.energyDrained } : {}),
        ...(impact.crateReward ? { crateReward: impact.crateReward } : {}),
        ...(impact.crateRewardAmount !== undefined
          ? { crateRewardAmount: impact.crateRewardAmount }
          : {}),
        ...(impact.revealedNeighbors ? { revealedNeighbors: impact.revealedNeighbors } : {}),
        shotsRemainingThisTurn: 0,
        nextTurnPlayerId: state.activeTurnPlayerId,
        bonusTurnGranted: false,
        matchFinished: false,
        winnerId: null,
        winnerTeamId: null
      },
      events
    };
  }
}
