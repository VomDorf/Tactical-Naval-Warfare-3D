import {
  coordKey,
  type ChatMessageDto,
  type DecoyBuoyDto,
  type ParticipantRole,
  type PlacedShipDto,
  type PlayerMatchStatsDto,
  type PlayerSummaryDto,
  type RemainingShipSummary,
  type RevealedCellDto,
  type SanitizedBoardDto,
  type SanitizedRoomState,
  type SeaMineDto,
  type SpectatorDto,
  type SunkShipDto,
  type TeamId
} from '@schiffe/shared';
import type { InternalPlacedShip, InternalPlayerBoard, InternalRoomState } from './InternalState.js';
import { computeTeam2v2State } from './modes/Team2v2Mode.js';

function toPlacedShipDto(ship: InternalPlacedShip): PlacedShipDto {
  return {
    templateId: ship.templateId,
    shipClass: ship.shipClass,
    name: ship.name,
    length: ship.length,
    isFlagship: ship.isFlagship,
    origin: { ...ship.origin },
    orientation: ship.orientation,
    cells: ship.cells.map((c) => ({ ...c })),
    hits: ship.cells.filter((c) => ship.hitKeys.has(coordKey(c))).map((c) => ({ ...c })),
    isSunk: ship.isSunk,
    ownerId: ship.ownerId
  };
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

function canViewOwnerSecrets(
  state: InternalRoomState,
  ownerId: string | null,
  viewerId: string,
  viewerRole: ParticipantRole,
  viewerTeamId: TeamId | null,
  revealAllBoards: boolean
): boolean {
  if (revealAllBoards) return true;
  if (viewerRole !== 'player' || !ownerId) return false;
  if (ownerId === viewerId) return true;
  if (state.modeConfig.teamsEnabled && viewerTeamId) {
    return state.players.get(ownerId)?.teamId === viewerTeamId;
  }
  return false;
}

/**
 * Strict server-authoritative sea mine Fog-of-War projection:
 * - Triggered mines (already detonated) and FINISHED phase reveal mines to everyone.
 * - Spectators never receive un-triggered mines during active play.
 * - Battle Royale / shared arena: nobody sees neutral map mines (`ownerId === null`);
 *   ability-placed mines are visible EXCLUSIVELY to the player who placed them (`mine.ownerId === viewerId`).
 * - 1v1, 2v2 & non-shared boards: mines on a board are visible EXCLUSIVELY to the owner
 *   of that board (`board.ownerId === viewerId`) — never to opponents or other players.
 */
function canViewMine(
  state: InternalRoomState,
  board: InternalPlayerBoard,
  mine: SeaMineDto,
  viewerId: string,
  viewerRole: ParticipantRole,
  revealAllBoards: boolean
): boolean {
  if (mine.triggered || revealAllBoards) {
    return true;
  }
  if (viewerRole !== 'player') {
    return false;
  }
  if (state.modeConfig.sharedBoard || state.modeConfig.modeId === 'battle_royale') {
    const placerId = mine.placedByPlayerId ?? mine.ownerId;
    return placerId !== null && placerId === viewerId;
  }
  return board.ownerId === viewerId;
}

function sanitizeBoardForViewer(
  state: InternalRoomState,
  board: InternalPlayerBoard,
  viewerId: string,
  viewerRole: ParticipantRole,
  viewerTeamId: TeamId | null,
  revealAllBoards: boolean
): SanitizedBoardDto {
  const sunkShips: SunkShipDto[] = [];
  for (const ship of board.ships) {
    if (ship.isSunk) {
      sunkShips.push(toSunkShipDto(ship));
    }
  }

  const revealedCells: RevealedCellDto[] = [];
  for (const shot of board.incomingShots.values()) {
    let cellState = shot.state;
    if (
      shot.isDecoy &&
      canViewOwnerSecrets(
        state,
        shot.shipOwnerId ?? board.ownerId,
        viewerId,
        viewerRole,
        viewerTeamId,
        revealAllBoards
      )
    ) {
      cellState = 'decoy_revealed';
    }
    revealedCells.push({
      coord: { ...shot.coord },
      state: cellState,
      ...(shot.revealedById ? { revealedById: shot.revealedById } : {}),
      ...(shot.wasRepaired ? { wasRepaired: true } : {})
    });
  }

  const fleetStatus: RemainingShipSummary[] = board.ships.map((ship) => ({
    templateId: ship.templateId,
    shipClass: ship.shipClass,
    name: ship.name,
    length: ship.length,
    isSunk: ship.isSunk,
    isFlagship: ship.isFlagship
  }));

  const ownShips: PlacedShipDto[] = board.ships
    .filter((ship) =>
      canViewOwnerSecrets(
        state,
        ship.ownerId,
        viewerId,
        viewerRole,
        viewerTeamId,
        revealAllBoards
      )
    )
    .map(toPlacedShipDto);

  const ownDecoys: DecoyBuoyDto[] = board.decoys
    .filter((decoy) =>
      canViewOwnerSecrets(
        state,
        decoy.ownerId,
        viewerId,
        viewerRole,
        viewerTeamId,
        revealAllBoards
      )
    )
    .map((d) => ({ ...d, coord: { ...d.coord } }));

  const ownMines: SeaMineDto[] = board.mines
    .filter((mine) =>
      canViewMine(state, board, mine, viewerId, viewerRole, revealAllBoards)
    )
    .map((m) => ({ ...m, coord: { ...m.coord } }));

  const ownArmorShields = board.armorShields
    .filter(
      (shield) =>
        !shield.consumed &&
        canViewOwnerSecrets(
          state,
          shield.ownerId,
          viewerId,
          viewerRole,
          viewerTeamId,
          revealAllBoards
        )
    )
    .map((s) => ({ ...s.coord }));

  const ownDeploymentZone =
    state.phase === 'PLACEMENT' && viewerRole === 'player'
      ? board.deploymentZones.get(viewerId)
      : undefined;

  return {
    ownerId: board.ownerId,
    width: board.width,
    height: board.height,
    terrain: {
      islands: board.terrain.islands.map((c) => ({ ...c })),
      ...(board.terrain.storm
        ? {
            storm: {
              ...board.terrain.storm,
              ...(board.terrain.storm.targetCenter
                ? { targetCenter: { ...board.terrain.storm.targetCenter } }
                : {}),
              ...(board.terrain.storm.nextBounds
                ? { nextBounds: { ...board.terrain.storm.nextBounds } }
                : {})
            }
          }
        : {}),
      ...(board.supplyCrates.length > 0
        ? {
            supplyCrates: board.supplyCrates.map((cr) => ({
              ...cr,
              coord: { ...cr.coord }
            }))
          }
        : {})
    },
    ownShips,
    sunkShips,
    revealedCells,
    fleetStatus,
    ownDecoys,
    ownMines,
    ...(ownArmorShields.length > 0 ? { ownArmorShields } : {}),
    ...(ownDeploymentZone ? { ownDeploymentZone: { ...ownDeploymentZone } } : {})
  };
}

/**
 * Central Anti-Cheat / Fog-of-War projection.
 * - Never leaks intact or partially hit opponent ship coordinates, hidden mines/decoys,
 *   other players' deployment zones, private intel, team chat, or session tokens.
 * - Shares allied ships, mines, decoys, and sonar intel strictly within the same team in team_2v2.
 * - Keeps spectators strictly Fog-of-War safe until phase === 'FINISHED'.
 */
export function sanitizeStateForPlayer(
  state: InternalRoomState,
  viewerId: string
): SanitizedRoomState {
  const viewerPlayer = state.players.get(viewerId);
  const viewerRole: ParticipantRole = viewerPlayer ? 'player' : 'spectator';
  const viewerTeamId: TeamId | null =
    state.modeConfig.teamsEnabled && viewerPlayer ? viewerPlayer.teamId : null;
  const revealAllBoards = state.phase === 'FINISHED';

  const players: PlayerSummaryDto[] = state.playerOrder
    .map((pid) => state.players.get(pid))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      isBot: p.isBot,
      teamId: p.teamId,
      connectionStatus: p.connectionStatus,
      reconnectDeadlineMs: p.reconnectDeadlineMs,
      ready: p.ready,
      placementLocked: p.placementLocked,
      rematchAccepted: p.rematchAccepted,
      eliminated: p.eliminated,
      commander: {
        commanderId: p.commander.commanderId,
        energy: p.commander.energy,
        maxEnergy: p.commander.maxEnergy,
        cooldownRemaining: p.commander.cooldownRemaining,
        usedThisTurn: p.commander.usedThisTurn,
        flagshipShieldActive: p.commander.flagshipShieldActive,
        decoyPlaced: p.commander.decoyPlaced,
        decoyTriggered: p.commander.decoyTriggered,
        jammingActive: p.commander.jammingActive,
        activeMinesCount: p.commander.activeMinesCount
      }
    }));

  const spectators: SpectatorDto[] = Array.from(state.spectators.values()).map((s) => ({
    id: s.id,
    name: s.name,
    connectionStatus: s.connectionStatus
  }));

  const boards: Record<string, SanitizedBoardDto> = {};
  for (const [ownerId, board] of state.boards.entries()) {
    boards[ownerId] = sanitizeBoardForViewer(
      state,
      board,
      viewerId,
      viewerRole,
      viewerTeamId,
      revealAllBoards
    );
  }

  const intelZones = state.intelZones
    .filter((zone) => {
      if (revealAllBoards) return true;
      if (viewerRole !== 'player') return false;
      if (zone.ownerId === viewerId) return true;
      if (state.modeConfig.teamsEnabled && viewerTeamId && zone.teamId === viewerTeamId) {
        return true;
      }
      return false;
    })
    .map((dto) => ({
      ...dto,
      origin: { ...dto.origin }
    }));

  const chatHistory: ChatMessageDto[] = state.chatHistory
    .filter((msg) => {
      if (msg.scope === 'all') return true;
      if (viewerRole !== 'player' || !state.modeConfig.teamsEnabled || !viewerTeamId) {
        return false;
      }
      return msg.teamId === viewerTeamId;
    })
    .map((msg) => ({ ...msg }));

  const stats: PlayerMatchStatsDto[] = state.playerOrder
    .map((pid) => state.players.get(pid))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => {
      let shipsLost = 0;
      if (state.modeConfig.sharedBoard) {
        for (const b of state.boards.values()) {
          shipsLost += b.ships.filter((s) => s.ownerId === p.id && s.isSunk).length;
        }
      } else {
        const ownBoard = state.boards.get(p.id);
        shipsLost = ownBoard ? ownBoard.ships.filter((s) => s.isSunk).length : 0;
      }
      const accuracyPercent =
        p.stats.shotsFired > 0
          ? Math.round((p.stats.hits / p.stats.shotsFired) * 100)
          : 0;
      return {
        playerId: p.id,
        playerName: p.name,
        isBot: p.isBot,
        teamId: p.teamId,
        shotsFired: p.stats.shotsFired,
        hits: p.stats.hits,
        misses: p.stats.misses,
        accuracyPercent,
        shipsLost,
        shipsSunk: p.stats.shipsSunk,
        longestHitStreak: p.stats.longestHitStreak,
        abilitiesUsed: p.stats.abilitiesUsed,
        minesTriggered: p.stats.minesTriggered,
        cratesCollected: p.stats.cratesCollected
      };
    });

  const team2v2 =
    state.modeConfig.modeId === 'team_2v2' ? computeTeam2v2State(state) : undefined;
  const isHostViewer = Boolean(viewerPlayer?.isHost);

  return {
    roomCode: state.roomCode,
    visibility: state.visibility,
    hasPassword: state.visibility === 'private' && Boolean(state.password),
    ...(isHostViewer ? { lobbyPassword: state.password } : {}),
    phase: state.phase,
    modeConfig: {
      ...state.modeConfig,
      storm: { ...state.modeConfig.storm },
      fleet: state.modeConfig.fleet.map((f) => ({
        ...f,
        ...(f.cells ? { cells: f.cells.map((c) => ({ ...c })) } : {})
      }))
    },
    viewerId,
    viewerRole,
    players,
    spectators,
    boards,
    intelZones,
    turnOrder: [...state.turnOrder],
    ...(team2v2 ? { team2v2 } : {}),
    activeTurnPlayerId: state.activeTurnPlayerId,
    botThinking: state.botThinking,
    turnNumber: state.turnNumber,
    shotsRemainingThisTurn: state.shotsRemainingThisTurn,
    shotsTotalThisTurn: state.shotsTotalThisTurn,
    turnDeadlineMs: state.turnDeadlineMs,
    serverTimeMs: Date.now(),
    battleLog: state.battleLog.map((entry) => ({
      ...entry,
      ...(entry.coord ? { coord: { ...entry.coord } } : {})
    })),
    chatHistory,
    winnerId: state.winnerId,
    winnerTeamId: state.winnerTeamId,
    victoryReason: state.victoryReason,
    ...(state.battleStartedAtMs !== null
      ? {
          matchDurationMs: Math.max(
            0,
            (state.battleEndedAtMs ?? Date.now()) - state.battleStartedAtMs
          )
        }
      : {}),
    stats
  };
}
