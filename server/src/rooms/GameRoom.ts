import crypto from 'node:crypto';
import {
  ARENA_THEME_IDS,
  BOT_ABILITY_EXTRA_MAX_MS,
  BOT_ABILITY_EXTRA_MIN_MS,
  BOT_POST_ABILITY_MAX_MS,
  BOT_POST_ABILITY_MIN_MS,
  BOT_THINK_MAX_MS,
  BOT_THINK_MIN_MS,
  BOT_TURN_SWITCH_MAX_MS,
  BOT_TURN_SWITCH_MIN_MS,
  CHAT_HISTORY_LIMIT,
  CHAT_MAX_LENGTH,
  CHAT_RATE_LIMIT_MS,
  COMMANDER_BY_ID,
  COMMANDER_CATALOG,
  DEFAULT_BATTLE_ROYALE_DENSITY,
  DEFAULT_COMMANDER_ID,
  GERMAN_BOT_NAMES,
  MAP_PING_COOLDOWN_MS,
  MAP_PING_TTL_MS,
  MAX_SPECTATORS_PER_ROOM,
  SHARED_ARENA_BOARD_ID,
  canPlaceDecoyBuoy,
  computeBattleRoyaleBoardSize,
  computeBattleRoyaleDeploymentZones,
  computeShipCells,
  generateRandomFleetPlacement,
  generateReadableLobbyPassword,
  getFleetForPlayer,
  isWithinBounds,
  type AbilityCastPayload,
  type AbilityOutcomeDto,
  type BattleRealtimeEvent,
  type ChatMessageDto,
  type ChatSendPayload,
  type CommanderId,
  type Coord,
  type DeploymentZoneDto,
  type ErrorCode,
  type GameModeConfig,
  type I18nParams,
  type LobbyConfigUpdatePayload,
  type MapPingDto,
  type MapPingKind,
  type ParticipantRole,
  type PublicRoomSummary,
  type RoomVisibility,
  type SanitizedRoomState,
  type ShipPlacementInput,
  type ShotOutcomeDto,
  type TeamId
} from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { HuntAndTargetBot } from '../engine/bot/HuntAndTargetBot.js';
import { getCommanderDefinition, hasCommanderDefinition } from '../engine/commanders/index.js';
import type {
  InternalCommanderRuntime,
  InternalPlayerBoard,
  InternalPlayerState,
  InternalRoomState,
  InternalSpectatorState
} from '../engine/InternalState.js';
import { getGameModeStrategy } from '../engine/modes/index.js';
import { collectBoardOccupiedKeys } from '../engine/modes/stormAndCrates.js';
import { generateSupplyCrates } from '../engine/modes/terrainGenerator.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import type { LeaderboardStore } from '../persistence/LeaderboardStore.js';

export type RoomOpResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: ErrorCode; message: string; i18nKey?: string; i18nParams?: I18nParams };

export interface GameRoomCallbacks {
  sendStateToSocket: (socketId: string, state: SanitizedRoomState) => void;
  sendEventToSocket?: (socketId: string, event: BattleRealtimeEvent) => void;
  sendPingToSocket?: (socketId: string, ping: MapPingDto) => void;
  sendChatMessageToSocket?: (socketId: string, message: ChatMessageDto) => void;
  broadcastEventToRoom: (roomCode: string, event: BattleRealtimeEvent) => void;
  broadcastNoticeToRoom: (
    roomCode: string,
    notice: { level: 'info' | 'warn'; message: string; i18nKey?: string; i18nParams?: I18nParams }
  ) => void;
  onParticipantDetached: (participantId: string) => void;
  onLobbyChanged: () => void;
  onRoomShouldClose: (roomCode: string) => void;
}

export interface GameRoomOptions {
  roomCode: string;
  visibility: RoomVisibility;
  password?: string;
  modeConfig: GameModeConfig;
  reconnectGraceMs: number;
  botTurnDelayMs: number;
  leaderboard?: LeaderboardStore;
  callbacks: GameRoomCallbacks;
}

function pickUniqueGermanBotName(usedNames: ReadonlySet<string>): string {
  const available = GERMAN_BOT_NAMES.filter((name) => !usedNames.has(name));
  if (available.length > 0) {
    const idx = Math.floor(Math.random() * available.length);
    return available[idx]!;
  }
  const fallbackIdx = Math.floor(Math.random() * GERMAN_BOT_NAMES.length);
  return GERMAN_BOT_NAMES[fallbackIdx]!;
}

function createDefaultCommanderRuntime(commanderId: CommanderId): InternalCommanderRuntime {
  const def = getCommanderDefinition(commanderId);
  return {
    commanderId: def.id,
    energy: def.startingEnergy,
    maxEnergy: def.maxEnergy,
    cooldownRemaining: 0,
    usedThisTurn: false,
    flagshipShieldActive: false,
    decoyPlaced: false,
    decoyTriggered: false,
    jammingActive: false,
    activeMinesCount: 0
  };
}

export class GameRoom {
  public readonly state: InternalRoomState;
  private readonly reconnectGraceMs: number;
  private readonly botTurnDelayMs: number;
  private readonly leaderboard?: LeaderboardStore;
  private readonly callbacks: GameRoomCallbacks;
  private readonly reconnectTimers = new Map<string, NodeJS.Timeout>();
  private readonly pingCooldowns = new Map<string, number>();
  private readonly chatCooldowns = new Map<string, number>();
  private botTimer: NodeJS.Timeout | null = null;
  private turnTimer: NodeJS.Timeout | null = null;
  private matchResultRecorded = false;
  private disposed = false;

  public constructor(opts: GameRoomOptions) {
    this.reconnectGraceMs = opts.reconnectGraceMs;
    this.botTurnDelayMs = opts.botTurnDelayMs;
    this.leaderboard = opts.leaderboard;
    this.callbacks = opts.callbacks;

    this.state = {
      roomCode: opts.roomCode,
      visibility: opts.visibility,
      password: opts.password && opts.password.trim().length > 0 ? opts.password.trim() : null,
      phase: 'LOBBY',
      modeConfig: opts.modeConfig,
      playerOrder: [],
      turnOrder: [],
      team2v2Pairings: [],
      flankUnlockedEmitted: false,
      players: new Map<string, InternalPlayerState>(),
      spectators: new Map<string, InternalSpectatorState>(),
      boards: new Map<string, InternalPlayerBoard>(),
      intelZones: [],
      activeTurnPlayerId: null,
      botThinking: false,
      turnNumber: 0,
      roundNumber: 0,
      shotsRemainingThisTurn: 0,
      shotsTotalThisTurn: 0,
      turnDeadlineMs: null,
      startingPlayerId: null,
      battleLog: [],
      chatHistory: [],
      winnerId: null,
      winnerTeamId: null,
      victoryReason: null,
      battleStartedAtMs: null,
      battleEndedAtMs: null,
      lastActivityAt: Date.now()
    };
  }

  public get roomCode(): string {
    return this.state.roomCode;
  }

  public touch(): void {
    this.state.lastActivityAt = Date.now();
  }

  public verifyPassword(password: string | undefined): boolean {
    if (this.state.visibility === 'public' || !this.state.password) {
      return true;
    }
    return (password ?? '').trim().toUpperCase() === this.state.password.trim().toUpperCase();
  }

  public hasParticipant(participantId: string): boolean {
    return this.state.players.has(participantId) || this.state.spectators.has(participantId);
  }

  public hasConnectedHumans(): boolean {
    for (const p of this.state.players.values()) {
      if (!p.isBot && p.connectionStatus === 'connected') {
        return true;
      }
    }
    for (const s of this.state.spectators.values()) {
      if (s.connectionStatus === 'connected') {
        return true;
      }
    }
    return false;
  }

  public hasAnyHumans(): boolean {
    for (const p of this.state.players.values()) {
      if (!p.isBot) {
        return true;
      }
    }
    return this.state.spectators.size > 0;
  }

  public toPublicSummary(): PublicRoomSummary {
    const host = Array.from(this.state.players.values()).find((p) => p.isHost);
    return {
      roomCode: this.state.roomCode,
      hostName: host?.name ?? 'Unbekannt',
      hasPassword: this.state.visibility === 'private' && Boolean(this.state.password),
      phase: this.state.phase,
      modeId: this.state.modeConfig.modeId,
      turnRule: this.state.modeConfig.turnRule,
      boardWidth: this.state.modeConfig.boardWidth,
      boardHeight: this.state.modeConfig.boardHeight,
      allowAdjacentShips: this.state.modeConfig.allowAdjacentShips,
      allowCommanders: this.state.modeConfig.allowCommanders,
      commanderAbilitiesEnabled: this.state.modeConfig.commanderAbilitiesEnabled,
      commanderShapesEnabled: this.state.modeConfig.commanderShapesEnabled,
      arenaTheme: this.state.modeConfig.arenaTheme,
      ...(this.state.modeConfig.brDensity ? { brDensity: this.state.modeConfig.brDensity } : {}),
      allowSpectators: this.state.modeConfig.allowSpectators,
      turnTimerSeconds: this.state.modeConfig.turnTimerSeconds,
      playerCount: this.state.playerOrder.length,
      maxPlayers: this.state.modeConfig.maxPlayers,
      spectatorCount: this.state.spectators.size
    };
  }

  public getSanitizedStateFor(viewerId: string): SanitizedRoomState {
    return sanitizeStateForPlayer(this.state, viewerId);
  }

  public syncAllParticipants(): void {
    if (this.disposed) return;
    for (const p of this.state.players.values()) {
      if (!p.isBot && p.socketId && p.connectionStatus === 'connected') {
        this.callbacks.sendStateToSocket(p.socketId, sanitizeStateForPlayer(this.state, p.id));
      }
    }
    for (const s of this.state.spectators.values()) {
      if (s.socketId && s.connectionStatus === 'connected') {
        this.callbacks.sendStateToSocket(s.socketId, sanitizeStateForPlayer(this.state, s.id));
      }
    }
  }

  /**
   * Fog-of-War safe event dispatch: redacts private coordinates from repair/relocate/decoy/sonar
   * events for non-allied viewers and spectators!
   */
  private emitEventsToRoom(events: ReadonlyArray<BattleRealtimeEvent>): void {
    if (this.disposed || events.length === 0) return;

    if (!this.callbacks.sendEventToSocket) {
      for (const evt of events) {
        this.callbacks.broadcastEventToRoom(this.state.roomCode, evt);
      }
      return;
    }

    const recipients: Array<{
      id: string;
      socketId: string;
      role: ParticipantRole;
      teamId: TeamId | null;
    }> = [];

    for (const p of this.state.players.values()) {
      if (!p.isBot && p.socketId && p.connectionStatus === 'connected') {
        recipients.push({
          id: p.id,
          socketId: p.socketId,
          role: 'player',
          teamId: this.state.modeConfig.teamsEnabled ? p.teamId : null
        });
      }
    }
    for (const s of this.state.spectators.values()) {
      if (s.socketId && s.connectionStatus === 'connected') {
        recipients.push({
          id: s.id,
          socketId: s.socketId,
          role: 'spectator',
          teamId: null
        });
      }
    }

    const isOwnerOrAlly = (
      viewer: { id: string; role: ParticipantRole; teamId: TeamId | null },
      ownerId: string
    ): boolean => {
      if (this.state.phase === 'FINISHED') return true;
      if (viewer.role !== 'player') return false;
      if (viewer.id === ownerId) return true;
      if (this.state.modeConfig.teamsEnabled && viewer.teamId) {
        return this.state.players.get(ownerId)?.teamId === viewer.teamId;
      }
      return false;
    };

    for (const evt of events) {
      for (const viewer of recipients) {
        if (evt.type === 'decoy_triggered' && !evt.revealedAsDecoy) {
          // Only tell the decoy owner / allies; enemy already received shot_fired('hit')
          if (!isOwnerOrAlly(viewer, evt.decoyOwnerId)) {
            continue;
          }
          this.callbacks.sendEventToSocket(viewer.socketId, {
            ...evt,
            revealedAsDecoy: true
          });
          continue;
        }

        if (evt.type === 'ship_relocated' && !isOwnerOrAlly(viewer, evt.playerId)) {
          this.callbacks.sendEventToSocket(viewer.socketId, {
            type: 'ship_relocated',
            playerId: evt.playerId,
            boardOwnerId: evt.boardOwnerId
          });
          continue;
        }

        if (evt.type === 'sonar_scan' && !isOwnerOrAlly(viewer, evt.casterId)) {
          this.callbacks.sendEventToSocket(viewer.socketId, {
            ...evt,
            detectedSegments: null
          });
          continue;
        }

        this.callbacks.sendEventToSocket(viewer.socketId, evt);
      }
    }
  }

  private pickAutoTeam(): TeamId | null {
    if (!this.state.modeConfig.teamsEnabled) return null;
    let alphaCount = 0;
    let bravoCount = 0;
    for (const p of this.state.players.values()) {
      if (p.teamId === 'alpha') alphaCount += 1;
      else if (p.teamId === 'bravo') bravoCount += 1;
    }
    return alphaCount <= bravoCount ? 'alpha' : 'bravo';
  }

  public joinParticipant(params: {
    participantId: string;
    playerToken: string;
    name: string;
    socketId: string | null;
    asSpectator?: boolean;
  }): RoomOpResult<{ role: ParticipantRole }> {
    this.touch();

    if (this.hasParticipant(params.participantId)) {
      const role = this.reconnectParticipant(params.participantId, params.socketId, params.name);
      if (role) {
        return { ok: true, data: { role } };
      }
    }

    const wantsSpectator =
      Boolean(params.asSpectator) ||
      this.state.phase !== 'LOBBY' ||
      this.state.playerOrder.length >= this.state.modeConfig.maxPlayers;

    if (wantsSpectator) {
      if (!params.asSpectator && this.state.phase === 'LOBBY') {
        return { ok: false, code: 'ROOM_FULL', message: 'Dieser Raum ist bereits voll.' };
      }
      if (!params.asSpectator && this.state.phase !== 'LOBBY') {
        return {
          ok: false,
          code: 'INVALID_PHASE',
          message: 'Das Match läuft bereits. Beitritt nur noch als Zuschauer möglich.'
        };
      }
      if (!this.state.modeConfig.allowSpectators) {
        return {
          ok: false,
          code: 'SPECTATORS_DISABLED',
          message: 'Zuschauer sind in diesem Raum deaktiviert.'
        };
      }
      if (this.state.spectators.size >= MAX_SPECTATORS_PER_ROOM) {
        return { ok: false, code: 'ROOM_FULL', message: 'Maximale Zuschaueranzahl erreicht.' };
      }

      const spec: InternalSpectatorState = {
        id: params.participantId,
        playerToken: params.playerToken,
        socketId: params.socketId,
        name: params.name,
        connectionStatus: params.socketId ? 'connected' : 'disconnected'
      };
      this.state.spectators.set(spec.id, spec);
      this.syncAllParticipants();
      this.callbacks.onLobbyChanged();
      return { ok: true, data: { role: 'spectator' } };
    }

    const isFirstHuman = this.state.playerOrder.length === 0;
    const player: InternalPlayerState = {
      id: params.participantId,
      playerToken: params.playerToken,
      socketId: params.socketId,
      name: params.name,
      isHost: isFirstHuman,
      isBot: false,
      teamId: this.pickAutoTeam(),
      connectionStatus: params.socketId ? 'connected' : 'disconnected',
      reconnectDeadlineMs: null,
      ready: isFirstHuman,
      placementLocked: false,
      rematchAccepted: false,
      eliminated: false,
      commander: createDefaultCommanderRuntime(DEFAULT_COMMANDER_ID),
      stats: {
        shotsFired: 0,
        hits: 0,
        misses: 0,
        shipsSunk: 0,
        currentHitStreak: 0,
        longestHitStreak: 0,
        abilitiesUsed: 0,
        minesTriggered: 0,
        cratesCollected: 0
      }
    };

    this.state.players.set(player.id, player);
    this.state.playerOrder.push(player.id);
    this.ensureBoardExists(player.id);
    this.syncBattleRoyaleBoardSize();

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
    return { ok: true, data: { role: 'player' } };
  }

  public switchRole(
    participantId: string,
    targetRole: ParticipantRole
  ): RoomOpResult<{ role: ParticipantRole }> {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Rollenwechsel ist nur in der Lobby möglich.'
      };
    }

    const existingPlayer = this.state.players.get(participantId);
    const existingSpectator = this.state.spectators.get(participantId);

    if (targetRole === 'spectator') {
      if (existingSpectator) {
        return { ok: true, data: { role: 'spectator' } };
      }
      if (!existingPlayer) {
        return { ok: false, code: 'UNAUTHORIZED', message: 'Teilnehmer nicht gefunden.' };
      }
      if (!this.state.modeConfig.allowSpectators) {
        return {
          ok: false,
          code: 'SPECTATORS_DISABLED',
          message: 'Zuschauer sind in diesem Raum deaktiviert.'
        };
      }
      if (this.state.spectators.size >= MAX_SPECTATORS_PER_ROOM) {
        return { ok: false, code: 'ROOM_FULL', message: 'Maximale Zuschaueranzahl erreicht.' };
      }

      const wasHost = existingPlayer.isHost;
      this.state.players.delete(participantId);
      this.state.playerOrder = this.state.playerOrder.filter((id) => id !== participantId);
      this.state.boards.delete(participantId);
      this.syncBattleRoyaleBoardSize();

      this.state.spectators.set(participantId, {
        id: existingPlayer.id,
        playerToken: existingPlayer.playerToken,
        socketId: existingPlayer.socketId,
        name: existingPlayer.name,
        connectionStatus: existingPlayer.connectionStatus
      });

      if (wasHost) {
        const nextHumanId = this.state.playerOrder.find((id) => {
          const p = this.state.players.get(id);
          return p && !p.isBot;
        });
        if (nextHumanId) {
          const nextHost = this.state.players.get(nextHumanId)!;
          nextHost.isHost = true;
          nextHost.ready = true;
        }
      }

      this.syncAllParticipants();
      this.callbacks.onLobbyChanged();
      return { ok: true, data: { role: 'spectator' } };
    }

    // Switching to 'player'
    if (existingPlayer) {
      return { ok: true, data: { role: 'player' } };
    }
    if (!existingSpectator) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Teilnehmer nicht gefunden.' };
    }
    if (this.state.playerOrder.length >= this.state.modeConfig.maxPlayers) {
      return { ok: false, code: 'ROOM_FULL', message: 'Alle Spieler-Slots sind bereits belegt.' };
    }

    const hasHumanHost = Array.from(this.state.players.values()).some((p) => p.isHost && !p.isBot);
    this.state.spectators.delete(participantId);

    const player: InternalPlayerState = {
      id: existingSpectator.id,
      playerToken: existingSpectator.playerToken,
      socketId: existingSpectator.socketId,
      name: existingSpectator.name,
      isHost: !hasHumanHost,
      isBot: false,
      teamId: this.pickAutoTeam(),
      connectionStatus: existingSpectator.connectionStatus,
      reconnectDeadlineMs: null,
      ready: !hasHumanHost,
      placementLocked: false,
      rematchAccepted: false,
      eliminated: false,
      commander: createDefaultCommanderRuntime(DEFAULT_COMMANDER_ID),
      stats: {
        shotsFired: 0,
        hits: 0,
        misses: 0,
        shipsSunk: 0,
        currentHitStreak: 0,
        longestHitStreak: 0,
        abilitiesUsed: 0,
        minesTriggered: 0,
        cratesCollected: 0
      }
    };

    this.state.players.set(player.id, player);
    this.state.playerOrder.push(player.id);
    this.ensureBoardExists(player.id);
    this.syncBattleRoyaleBoardSize();

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
    return { ok: true, data: { role: 'player' } };
  }

  private syncBattleRoyaleBoardSize(useActualCount = false): void {
    if (this.state.modeConfig.modeId !== 'battle_royale') return;
    const density = this.state.modeConfig.brDensity ?? DEFAULT_BATTLE_ROYALE_DENSITY;
    const effectivePlayers = useActualCount
      ? Math.max(3, this.state.playerOrder.length)
      : this.state.playerOrder.length >= 3
        ? this.state.playerOrder.length
        : this.state.modeConfig.maxPlayers;
    const nextSize = computeBattleRoyaleBoardSize(effectivePlayers, density);
    this.state.modeConfig.boardWidth = nextSize;
    this.state.modeConfig.boardHeight = nextSize;
  }

  public setTeam(
    requesterId: string,
    teamId: TeamId,
    targetPlayerId?: string
  ): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return { ok: false, code: 'INVALID_PHASE', message: 'Teams nur in der Lobby änderbar.' };
    }
    if (!this.state.modeConfig.teamsEnabled) {
      return { ok: false, code: 'INVALID_CONFIG', message: 'Teams sind in diesem Modus nicht aktiv.' };
    }
    if (teamId !== 'alpha' && teamId !== 'bravo') {
      return { ok: false, code: 'INVALID_PAYLOAD', message: 'Ungültiges Team.' };
    }

    const requester = this.state.players.get(requesterId);
    if (!requester) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Spieler nicht gefunden.' };
    }

    const targetId = targetPlayerId ?? requesterId;
    if (targetId !== requesterId && !requester.isHost) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Nur der Host kann andere Spieler einem Team zuweisen.'
      };
    }

    const target = this.state.players.get(targetId);
    if (!target) {
      return { ok: false, code: 'INVALID_PAYLOAD', message: 'Zielspieler nicht gefunden.' };
    }

    if (target.teamId === teamId) {
      return { ok: true, data: undefined };
    }

    const maxPerTeam = Math.max(1, Math.floor(this.state.modeConfig.maxPlayers / 2));
    const currentTeamCount = Array.from(this.state.players.values()).filter(
      (p) => p.teamId === teamId
    ).length;
    if (currentTeamCount >= maxPerTeam) {
      return { ok: false, code: 'TEAM_FULL', message: `Team ${teamId.toUpperCase()} ist bereits voll.` };
    }

    target.teamId = teamId;
    this.syncAllParticipants();
    return { ok: true, data: undefined };
  }

  public reconnectParticipant(
    participantId: string,
    socketId: string | null,
    updatedName?: string
  ): ParticipantRole | null {
    this.touch();
    this.clearReconnectTimer(participantId);

    const player = this.state.players.get(participantId);
    if (player) {
      const wasDisconnected = player.connectionStatus === 'disconnected';
      player.socketId = socketId;
      player.connectionStatus = socketId ? 'connected' : 'disconnected';
      player.reconnectDeadlineMs = null;
      if (updatedName && updatedName.trim().length >= 2) {
        player.name = updatedName.trim().slice(0, 20);
      }
      if (wasDisconnected && socketId) {
        this.callbacks.broadcastNoticeToRoom(this.state.roomCode, {
          level: 'info',
          message: `${player.name} hat die Verbindung wiederhergestellt.`,
          i18nKey: 'notice.playerReconnected',
          i18nParams: { player: player.name }
        });
      }
      this.syncAllParticipants();
      if (!this.botTimer) {
        this.scheduleBotTurnIfNeeded({ isTurnSwitch: false });
      }
      return 'player';
    }

    const spectator = this.state.spectators.get(participantId);
    if (spectator) {
      spectator.socketId = socketId;
      spectator.connectionStatus = socketId ? 'connected' : 'disconnected';
      if (updatedName && updatedName.trim().length >= 2) {
        spectator.name = updatedName.trim().slice(0, 20);
      }
      this.syncAllParticipants();
      return 'spectator';
    }

    return null;
  }

  public handleSocketDisconnect(participantId: string, socketId: string): void {
    if (this.disposed) return;
    this.touch();

    const player = this.state.players.get(participantId);
    if (player) {
      if (player.socketId !== socketId) {
        return;
      }
      player.socketId = null;
      player.connectionStatus = 'disconnected';
      player.reconnectDeadlineMs = Date.now() + this.reconnectGraceMs;

      this.callbacks.broadcastNoticeToRoom(this.state.roomCode, {
        level: 'warn',
        message: `${player.name} hat die Verbindung verloren (${Math.round(this.reconnectGraceMs / 1000)}s Reconnect-Fenster).`,
        i18nKey: 'notice.playerDisconnected',
        i18nParams: { player: player.name, seconds: Math.round(this.reconnectGraceMs / 1000) }
      });

      this.clearReconnectTimer(participantId);
      const timer = setTimeout(() => {
        this.handleReconnectExpired(participantId);
      }, this.reconnectGraceMs);
      this.reconnectTimers.set(participantId, timer);

      this.syncAllParticipants();
      return;
    }

    const spectator = this.state.spectators.get(participantId);
    if (spectator && spectator.socketId === socketId) {
      this.state.spectators.delete(participantId);
      this.callbacks.onParticipantDetached(participantId);
      this.syncAllParticipants();
      this.callbacks.onLobbyChanged();
      this.checkIfRoomShouldClose();
    }
  }

  private handleReconnectExpired(participantId: string): void {
    this.reconnectTimers.delete(participantId);
    if (this.disposed) return;

    const player = this.state.players.get(participantId);
    if (!player || player.connectionStatus === 'connected') {
      return;
    }

    if (this.state.phase === 'LOBBY' || this.state.phase === 'FINISHED') {
      this.removePlayerFromRoom(participantId);
      return;
    }

    const wasBattle = this.state.phase === 'BATTLE';
    const remainingOpponent = this.state.playerOrder.find((id) => id !== participantId) ?? null;
    const winnerTeamId =
      this.state.modeConfig.teamsEnabled && remainingOpponent
        ? (this.state.players.get(remainingOpponent)?.teamId ?? null)
        : null;

    this.state.phase = 'FINISHED';
    this.state.winnerId = remainingOpponent;
    this.state.winnerTeamId = winnerTeamId;
    this.state.victoryReason = 'opponent_forfeit';
    this.state.battleEndedAtMs = Date.now();
    this.state.activeTurnPlayerId = null;
    this.state.turnDeadlineMs = null;
    this.clearBotTimer();
    this.clearTurnTimer();
    if (wasBattle) {
      this.recordMatchResultIfFinished();
    }

    const winner = remainingOpponent ? this.state.players.get(remainingOpponent) : undefined;
    this.state.battleLog.push({
      id: `log-forfeit-${Date.now()}`,
      turn: this.state.turnNumber,
      timestamp: Date.now(),
      kind: 'victory',
      ...(winner ? { actorId: winner.id } : {}),
      message: `${player.name} konnte die Verbindung nicht rechtzeitig wiederherstellen. ${winner ? `${winner.name} gewinnt!` : ''}`
    });

    this.emitEventsToRoom([
      {
        type: 'match_finished',
        winnerId: remainingOpponent,
        winnerTeamId,
        reason: 'opponent_forfeit'
      }
    ]);

    this.removePlayerAfterForfeitIfNoHumans(participantId);
    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
  }

  public leaveRoom(participantId: string): RoomOpResult {
    this.touch();
    this.clearReconnectTimer(participantId);

    if (this.state.spectators.has(participantId)) {
      this.state.spectators.delete(participantId);
      this.callbacks.onParticipantDetached(participantId);
      this.syncAllParticipants();
      this.callbacks.onLobbyChanged();
      this.checkIfRoomShouldClose();
      return { ok: true, data: undefined };
    }

    const player = this.state.players.get(participantId);
    if (!player) {
      return { ok: true, data: undefined };
    }

    if (this.state.phase === 'PLACEMENT' || this.state.phase === 'BATTLE') {
      const wasBattle = this.state.phase === 'BATTLE';
      const remainingOpponent = this.state.playerOrder.find((id) => id !== participantId) ?? null;
      const winnerTeamId =
        this.state.modeConfig.teamsEnabled && remainingOpponent
          ? (this.state.players.get(remainingOpponent)?.teamId ?? null)
          : null;
      this.state.phase = 'FINISHED';
      this.state.winnerId = remainingOpponent;
      this.state.winnerTeamId = winnerTeamId;
      this.state.victoryReason = 'opponent_forfeit';
      this.state.battleEndedAtMs = Date.now();
      this.state.activeTurnPlayerId = null;
      this.state.turnDeadlineMs = null;
      this.clearBotTimer();
      this.clearTurnTimer();
      if (wasBattle) {
        this.recordMatchResultIfFinished();
      }

      const winner = remainingOpponent ? this.state.players.get(remainingOpponent) : undefined;
      this.state.battleLog.push({
        id: `log-leave-${Date.now()}`,
        turn: this.state.turnNumber,
        timestamp: Date.now(),
        kind: 'victory',
        ...(winner ? { actorId: winner.id } : {}),
        message: `${player.name} hat das Gefecht aufgegeben. ${winner ? `${winner.name} gewinnt!` : ''}`
      });

      this.emitEventsToRoom([
        {
          type: 'match_finished',
          winnerId: remainingOpponent,
          winnerTeamId,
          reason: 'opponent_forfeit'
        }
      ]);
    }

    this.removePlayerFromRoom(participantId);
    return { ok: true, data: undefined };
  }

  private removePlayerFromRoom(participantId: string): void {
    const removed = this.state.players.get(participantId);
    if (!removed) return;

    this.clearReconnectTimer(participantId);
    this.state.players.delete(participantId);
    this.state.playerOrder = this.state.playerOrder.filter((id) => id !== participantId);
    if (this.state.phase === 'LOBBY') {
      this.state.boards.delete(participantId);
      this.syncBattleRoyaleBoardSize();
    }
    this.callbacks.onParticipantDetached(participantId);

    if (!this.hasAnyHumans()) {
      this.callbacks.onRoomShouldClose(this.state.roomCode);
      return;
    }

    if (removed.isHost) {
      const nextHumanId = this.state.playerOrder.find((id) => {
        const p = this.state.players.get(id);
        return p && !p.isBot;
      });
      if (nextHumanId) {
        const nextHost = this.state.players.get(nextHumanId)!;
        nextHost.isHost = true;
        nextHost.ready = true;
      } else {
        this.callbacks.onRoomShouldClose(this.state.roomCode);
        return;
      }
    }

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
  }

  private removePlayerAfterForfeitIfNoHumans(forfeitedPlayerId: string): void {
    this.state.players.delete(forfeitedPlayerId);
    this.state.playerOrder = this.state.playerOrder.filter((id) => id !== forfeitedPlayerId);
    this.callbacks.onParticipantDetached(forfeitedPlayerId);
    if (!this.hasAnyHumans()) {
      this.callbacks.onRoomShouldClose(this.state.roomCode);
    }
  }

  private checkIfRoomShouldClose(): void {
    if (!this.hasAnyHumans()) {
      this.callbacks.onRoomShouldClose(this.state.roomCode);
    }
  }

  public updateLobbyConfig(
    requesterId: string,
    updates: LobbyConfigUpdatePayload
  ): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Regeln können nur in der Lobby geändert werden.'
      };
    }

    const requester = this.state.players.get(requesterId);
    if (!requester || !requester.isHost) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Nur der Raum-Host kann die Gefechtsregeln anpassen.'
      };
    }

    if (updates.visibility === 'public' || updates.visibility === 'private') {
      this.state.visibility = updates.visibility;
    }
    if (typeof updates.password === 'string') {
      const trimmedPw = updates.password.trim().slice(0, 32);
      this.state.password = trimmedPw.length > 0 ? trimmedPw : null;
    }
    if (this.state.visibility === 'private' && !this.state.password) {
      this.state.password = generateReadableLobbyPassword();
    }

    const targetModeId = updates.modeId ?? this.state.modeConfig.modeId;
    const modeChanged = targetModeId !== this.state.modeConfig.modeId;
    const strategy = getGameModeStrategy(targetModeId);

    const baseOverrides: Partial<GameModeConfig> = modeChanged
      ? {
          arenaTheme: this.state.modeConfig.arenaTheme,
          commanderAbilitiesEnabled: this.state.modeConfig.commanderAbilitiesEnabled,
          commanderShapesEnabled: this.state.modeConfig.commanderShapesEnabled
        }
      : {
          boardWidth: this.state.modeConfig.boardWidth,
          boardHeight: this.state.modeConfig.boardHeight,
          maxPlayers: this.state.modeConfig.maxPlayers,
          turnRule: this.state.modeConfig.turnRule,
          turnTimerSeconds: this.state.modeConfig.turnTimerSeconds,
          allowAdjacentShips: this.state.modeConfig.allowAdjacentShips,
          allowCommanders: this.state.modeConfig.allowCommanders,
          commanderAbilitiesEnabled: this.state.modeConfig.commanderAbilitiesEnabled,
          commanderShapesEnabled: this.state.modeConfig.commanderShapesEnabled,
          arenaTheme: this.state.modeConfig.arenaTheme,
          ...(this.state.modeConfig.brDensity ? { brDensity: this.state.modeConfig.brDensity } : {}),
          allowSpectators: this.state.modeConfig.allowSpectators,
          islandRatio: this.state.modeConfig.islandRatio,
          minesEnabled: this.state.modeConfig.minesEnabled,
          supplyCratesEnabled: this.state.modeConfig.supplyCratesEnabled,
          storm: { ...this.state.modeConfig.storm }
        };

    const mergedOverrides: Partial<GameModeConfig> = {
      ...baseOverrides,
      ...(typeof updates.boardWidth === 'number' ? { boardWidth: updates.boardWidth } : {}),
      ...(typeof updates.boardHeight === 'number' ? { boardHeight: updates.boardHeight } : {}),
      ...(typeof updates.maxPlayers === 'number' ? { maxPlayers: updates.maxPlayers } : {}),
      ...(updates.turnRule === 'alternating' ||
      updates.turnRule === 'streak_on_hit' ||
      updates.turnRule === 'salvo'
        ? { turnRule: updates.turnRule }
        : {}),
      ...(typeof updates.turnTimerSeconds === 'number'
        ? { turnTimerSeconds: Math.max(0, Math.min(180, Math.round(updates.turnTimerSeconds))) }
        : {}),
      ...(typeof updates.allowAdjacentShips === 'boolean'
        ? { allowAdjacentShips: updates.allowAdjacentShips }
        : {}),
      ...(typeof updates.allowCommanders === 'boolean'
        ? { allowCommanders: updates.allowCommanders }
        : {}),
      ...(typeof updates.commanderAbilitiesEnabled === 'boolean'
        ? { commanderAbilitiesEnabled: updates.commanderAbilitiesEnabled }
        : {}),
      ...(typeof updates.commanderShapesEnabled === 'boolean'
        ? { commanderShapesEnabled: updates.commanderShapesEnabled }
        : {}),
      ...(updates.arenaTheme && ARENA_THEME_IDS.includes(updates.arenaTheme)
        ? { arenaTheme: updates.arenaTheme }
        : {}),
      ...(updates.brDensity === 'compact' || updates.brDensity === 'spacious'
        ? { brDensity: updates.brDensity }
        : {}),
      ...(typeof updates.allowSpectators === 'boolean'
        ? { allowSpectators: updates.allowSpectators }
        : {}),
      ...(typeof updates.islandRatio === 'number'
        ? { islandRatio: Math.max(0, Math.min(0.18, updates.islandRatio)) }
        : {}),
      ...(typeof updates.minesEnabled === 'boolean'
        ? { minesEnabled: updates.minesEnabled }
        : {}),
      ...(typeof updates.supplyCratesEnabled === 'boolean'
        ? { supplyCratesEnabled: updates.supplyCratesEnabled }
        : {}),
      ...(typeof updates.stormEnabled === 'boolean' || updates.storm
        ? {
            storm: {
              ...(baseOverrides.storm ?? this.state.modeConfig.storm),
              ...(updates.storm ?? {}),
              ...(typeof updates.stormEnabled === 'boolean'
                ? {
                    enabled: updates.stormEnabled,
                    shrinkEveryRounds: updates.stormEnabled
                      ? (updates.storm?.shrinkEveryRounds ?? 3)
                      : 0,
                    damagePerTick: updates.stormEnabled ? (updates.storm?.damagePerTick ?? 1) : 0
                  }
                : {})
            }
          }
        : {})
    };

    const nextConfig = strategy.createConfig(mergedOverrides);
    if (this.state.playerOrder.length > nextConfig.maxPlayers) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        message: `Aktuell sind ${this.state.playerOrder.length} Spieler im Raum — dieser Modus erlaubt maximal ${nextConfig.maxPlayers}.`
      };
    }

    this.state.modeConfig = nextConfig;
    this.syncBattleRoyaleBoardSize();

    // Assign or clear team slots based on teamsEnabled
    if (nextConfig.teamsEnabled) {
      let alphaCount = 0;
      let bravoCount = 0;
      for (const pid of this.state.playerOrder) {
        const p = this.state.players.get(pid);
        if (!p) continue;
        if (p.teamId === 'alpha' && alphaCount < 2) {
          alphaCount += 1;
        } else if (p.teamId === 'bravo' && bravoCount < 2) {
          bravoCount += 1;
        } else if (alphaCount <= bravoCount) {
          p.teamId = 'alpha';
          alphaCount += 1;
        } else {
          p.teamId = 'bravo';
          bravoCount += 1;
        }
      }
    } else {
      for (const p of this.state.players.values()) {
        p.teamId = null;
      }
    }

    for (const p of this.state.players.values()) {
      if (!p.isBot && !p.isHost) {
        p.ready = false;
      }
    }

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
    return { ok: true, data: undefined };
  }

  public setPlayerReady(playerId: string, ready: boolean): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Bereit-Status nur in der Lobby änderbar.'
      };
    }
    const player = this.state.players.get(playerId);
    if (!player) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Nur aktive Spieler können sich bereit melden.'
      };
    }
    player.ready = Boolean(ready);
    this.syncAllParticipants();
    return { ok: true, data: undefined };
  }

  public selectCommander(playerId: string, commanderId: string): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return { ok: false, code: 'INVALID_PHASE', message: 'Kommandant nur in der Lobby wählbar.' };
    }
    const player = this.state.players.get(playerId);
    if (!player) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Spieler nicht gefunden.' };
    }
    if (!hasCommanderDefinition(commanderId)) {
      return { ok: false, code: 'INVALID_PAYLOAD', message: 'Unbekannter Kommandant.' };
    }
    player.commander = createDefaultCommanderRuntime(commanderId);
    this.syncAllParticipants();
    return { ok: true, data: undefined };
  }

  public addBot(
    requesterId: string,
    options?: { teamId?: TeamId; commanderId?: CommanderId }
  ): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Bots können nur in der Lobby hinzugefügt werden.'
      };
    }
    const requester = this.state.players.get(requesterId);
    if (!requester || !requester.isHost) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Nur der Host kann KI-Bots hinzufügen.' };
    }
    if (this.state.playerOrder.length >= this.state.modeConfig.maxPlayers) {
      return { ok: false, code: 'ROOM_FULL', message: 'Alle Spieler-Slots sind bereits belegt.' };
    }

    const botCount = Array.from(this.state.players.values()).filter((p) => p.isBot).length;
    const botId = `bot_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
    const usedNames = new Set(Array.from(this.state.players.values()).map((p) => p.name));
    const callsign = pickUniqueGermanBotName(usedNames);
    const pickedCommander: CommanderId =
      options?.commanderId && hasCommanderDefinition(options.commanderId)
        ? options.commanderId
        : COMMANDER_CATALOG[botCount % COMMANDER_CATALOG.length]!.id;

    let assignedTeam: TeamId | null = null;
    if (this.state.modeConfig.teamsEnabled) {
      if (options?.teamId === 'alpha' || options?.teamId === 'bravo') {
        const count = Array.from(this.state.players.values()).filter(
          (p) => p.teamId === options.teamId
        ).length;
        assignedTeam = count < 2 ? options.teamId : this.pickAutoTeam();
      } else {
        assignedTeam = this.pickAutoTeam();
      }
    }

    const botPlayer: InternalPlayerState = {
      id: botId,
      playerToken: `bot_token_${botId}`,
      socketId: null,
      name: callsign,
      isHost: false,
      isBot: true,
      teamId: assignedTeam,
      connectionStatus: 'connected',
      reconnectDeadlineMs: null,
      ready: true,
      placementLocked: false,
      rematchAccepted: true,
      eliminated: false,
      commander: createDefaultCommanderRuntime(pickedCommander),
      stats: {
        shotsFired: 0,
        hits: 0,
        misses: 0,
        shipsSunk: 0,
        currentHitStreak: 0,
        longestHitStreak: 0,
        abilitiesUsed: 0,
        minesTriggered: 0,
        cratesCollected: 0
      }
    };

    this.state.players.set(botId, botPlayer);
    this.state.playerOrder.push(botId);
    this.ensureBoardExists(botId);
    this.syncBattleRoyaleBoardSize();

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
    return { ok: true, data: undefined };
  }

  public removeBot(requesterId: string, botId: string): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Bots können nur in der Lobby entfernt werden.'
      };
    }
    const requester = this.state.players.get(requesterId);
    if (!requester || !requester.isHost) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Nur der Host kann Bots entfernen.' };
    }
    const bot = this.state.players.get(botId);
    if (!bot || !bot.isBot) {
      return { ok: false, code: 'INVALID_PAYLOAD', message: 'Kein gültiger KI-Bot ausgewählt.' };
    }

    this.state.players.delete(botId);
    this.state.playerOrder = this.state.playerOrder.filter((id) => id !== botId);
    this.state.boards.delete(botId);
    this.syncBattleRoyaleBoardSize();

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
    return { ok: true, data: undefined };
  }

  public startMatchFromLobby(requesterId: string): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'LOBBY') {
      return { ok: false, code: 'INVALID_PHASE', message: 'Match befindet sich nicht in der Lobby.' };
    }
    const requester = this.state.players.get(requesterId);
    if (!requester || !requester.isHost) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Nur der Raum-Host kann das Match starten.' };
    }

    const minPlayers = this.state.modeConfig.minPlayers;
    if (this.state.playerOrder.length < minPlayers) {
      return {
        ok: false,
        code: 'NOT_READY',
        message: `Es werden mindestens ${minPlayers} Spieler (oder KI-Bots) zum Starten benötigt.`
      };
    }

    if (this.state.modeConfig.teamsEnabled) {
      const alphaCount = Array.from(this.state.players.values()).filter(
        (p) => p.teamId === 'alpha'
      ).length;
      const bravoCount = Array.from(this.state.players.values()).filter(
        (p) => p.teamId === 'bravo'
      ).length;
      if (alphaCount < 1 || bravoCount < 1 || alphaCount !== bravoCount) {
        return {
          ok: false,
          code: 'NOT_READY',
          message: 'Beide Teams müssen für 2v2 gleichmäßig besetzt sein.'
        };
      }
    }

    requester.ready = true;
    const unready = Array.from(this.state.players.values()).find((p) => !p.ready);
    if (unready) {
      return {
        ok: false,
        code: 'NOT_READY',
        message: `${unready.name} ist noch nicht bereit.`
      };
    }

    this.enterPlacementPhase();
    return { ok: true, data: undefined };
  }

  private enterPlacementPhase(): void {
    this.clearBotTimer();
    this.clearTurnTimer();
    this.matchResultRecorded = false;
    this.state.phase = 'PLACEMENT';
    this.state.winnerId = null;
    this.state.winnerTeamId = null;
    this.state.victoryReason = null;
    this.state.battleStartedAtMs = null;
    this.state.battleEndedAtMs = null;
    this.state.activeTurnPlayerId = null;
    this.state.turnDeadlineMs = null;
    this.state.turnNumber = 0;
    this.state.roundNumber = 0;
    this.state.shotsRemainingThisTurn = 0;
    this.state.shotsTotalThisTurn = 0;
    this.state.intelZones = [];
    this.state.battleLog = [];
    this.state.team2v2Pairings = [];
    this.state.flankUnlockedEmitted = false;
    this.state.boards.clear();
    this.syncBattleRoyaleBoardSize(true);

    const strategy = getGameModeStrategy(this.state.modeConfig.modeId);

    if (this.state.modeConfig.sharedBoard) {
      // Assign non-overlapping deployment sectors with >= 1 buffer cell between neighbors,
      // shuffled randomly so opponents cannot infer who spawned in which sector.
      const rawZones = computeBattleRoyaleDeploymentZones(
        this.state.modeConfig.boardWidth,
        this.state.modeConfig.boardHeight,
        this.state.playerOrder.length
      );
      const shuffledZones = [...rawZones];
      for (let i = shuffledZones.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = shuffledZones[i]!;
        shuffledZones[i] = shuffledZones[j]!;
        shuffledZones[j] = tmp;
      }

      const deploymentZones = new Map<string, DeploymentZoneDto>();
      this.state.playerOrder.forEach((pid, idx) => {
        const zone = shuffledZones[idx % shuffledZones.length]!;
        deploymentZones.set(pid, { ...zone });
      });

      const terrain = strategy.generateTerrain(
        this.state.modeConfig,
        Math.random,
        Array.from(deploymentZones.values())
      );
      const arenaBoard: InternalPlayerBoard = {
        ownerId: SHARED_ARENA_BOARD_ID,
        width: this.state.modeConfig.boardWidth,
        height: this.state.modeConfig.boardHeight,
        terrain,
        ships: [],
        incomingShots: new Map(),
        decoys: [],
        armorShields: [],
        mines: [],
        supplyCrates: [],
        deploymentZones
      };

      // Spawn initial neutral supply crates in open corridors / outside tight sectors if possible
      // Note: hidden neutral map mines are generated strictly AFTER placement in BattleEngine.beginBattle()
      // so no mine can ever overlap any ship!
      if (this.state.modeConfig.supplyCratesEnabled) {
        const occupied = collectBoardOccupiedKeys(arenaBoard);
        const crateCount = Math.max(3, Math.min(6, this.state.playerOrder.length));
        arenaBoard.supplyCrates = generateSupplyCrates(
          arenaBoard.width,
          arenaBoard.height,
          occupied,
          crateCount,
          arenaBoard.terrain.storm
        );
      }

      this.state.boards.set(SHARED_ARENA_BOARD_ID, arenaBoard);

      for (const pid of this.state.playerOrder) {
        const player = this.state.players.get(pid);
        if (!player) continue;
        player.placementLocked = false;
        player.rematchAccepted = player.isBot;
        player.eliminated = false;

        if (player.isBot) {
          const botFleet = this.generateSharedArenaBotFleet(arenaBoard, player);
          const decoy =
            this.state.modeConfig.commanderAbilitiesEnabled &&
            player.commander.commanderId === 'mirage'
              ? this.pickRandomDecoy(arenaBoard, player, botFleet)
              : null;
          BattleEngine.applyFleetPlacement(this.state, pid, botFleet, decoy);
        }
      }
    } else {
      for (const pid of this.state.playerOrder) {
        const player = this.state.players.get(pid);
        if (!player) continue;
        player.placementLocked = false;
        player.rematchAccepted = player.isBot;
        player.eliminated = false;

        const terrain = strategy.generateTerrain(this.state.modeConfig);
        const board: InternalPlayerBoard = {
          ownerId: pid,
          width: this.state.modeConfig.boardWidth,
          height: this.state.modeConfig.boardHeight,
          terrain,
          ships: [],
          incomingShots: new Map(),
          decoys: [],
          armorShields: [],
          mines: [],
          supplyCrates: [],
          deploymentZones: new Map()
        };

        if (this.state.modeConfig.supplyCratesEnabled) {
          const occupied = collectBoardOccupiedKeys(board);
          board.supplyCrates = generateSupplyCrates(
            board.width,
            board.height,
            occupied,
            2,
            board.terrain.storm
          );
        }
        // Hidden neutral mines are generated in BattleEngine.beginBattle() after all fleets lock.

        this.state.boards.set(pid, board);

        if (player.isBot) {
          const playerFleet = getFleetForPlayer(
            this.state.modeConfig,
            player.commander.commanderId
          );
          const blockedCoords = [
            ...board.mines.filter((m) => !m.triggered).map((m) => m.coord),
            ...board.supplyCrates.filter((c) => !c.collected).map((c) => c.coord)
          ];
          const randomFleet = generateRandomFleetPlacement(
            playerFleet,
            terrain,
            this.state.modeConfig,
            Math.random,
            { blockedCoords }
          );
          const decoy =
            this.state.modeConfig.commanderAbilitiesEnabled &&
            player.commander.commanderId === 'mirage'
              ? this.pickRandomDecoy(board, player, randomFleet)
              : null;
          BattleEngine.applyFleetPlacement(this.state, pid, randomFleet, decoy);
        }
      }
    }

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
  }

  private generateSharedArenaBotFleet(
    arenaBoard: InternalPlayerBoard,
    bot: InternalPlayerState
  ): ShipPlacementInput[] {
    const playerFleet = getFleetForPlayer(this.state.modeConfig, bot.commander.commanderId);
    const deploymentZone = arenaBoard.deploymentZones.get(bot.id) ?? null;
    const existingPlacements = arenaBoard.ships
      .filter((s) => s.ownerId !== bot.id)
      .map((s) => ({
        templateId: `${s.ownerId}:${s.templateId}`,
        cells: s.cells
      }));
    const blockedCoords = [
      ...arenaBoard.mines.filter((m) => !m.triggered).map((m) => m.coord),
      ...arenaBoard.supplyCrates.filter((c) => !c.collected).map((c) => c.coord)
    ];

    return generateRandomFleetPlacement(
      playerFleet,
      arenaBoard.terrain,
      this.state.modeConfig,
      Math.random,
      {
        deploymentZone,
        blockedCoords,
        existingPlacements
      }
    );
  }

  private pickRandomDecoy(
    board: InternalPlayerBoard,
    player: InternalPlayerState,
    fleet: ReadonlyArray<ShipPlacementInput>
  ): Coord | null {
    const playerFleet = getFleetForPlayer(this.state.modeConfig, player.commander.commanderId);
    const tmplMap = new Map(playerFleet.map((t) => [t.id, t]));
    const shipsCells = [
      ...board.ships.map((s) => ({ cells: s.cells })),
      ...fleet.map((p) => {
        const tmpl = tmplMap.get(p.templateId);
        return {
          cells: computeShipCells(p.origin, tmpl ?? 2, p.orientation)
        };
      })
    ];
    const blockedCoords = [
      ...board.mines.filter((m) => !m.triggered).map((m) => m.coord),
      ...board.supplyCrates.filter((c) => !c.collected).map((c) => c.coord)
    ];
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const c: Coord = {
        x: Math.floor(Math.random() * board.width),
        y: Math.floor(Math.random() * board.height)
      };
      if (
        canPlaceDecoyBuoy(c, shipsCells, board.terrain, this.state.modeConfig, {
          blockedCoords
        }).valid
      ) {
        return c;
      }
    }
    return null;
  }

  public lockPlacement(
    playerId: string,
    placements: ReadonlyArray<ShipPlacementInput>,
    decoyCoord?: Coord | null
  ): RoomOpResult {
    this.touch();
    const res = BattleEngine.applyFleetPlacement(this.state, playerId, placements, decoyCoord);
    if (!res.ok) {
      return res;
    }

    const allLocked = this.state.playerOrder.every(
      (pid) => this.state.players.get(pid)?.placementLocked === true
    );

    if (allLocked) {
      BattleEngine.beginBattle(this.state);
      this.callbacks.onLobbyChanged();
      this.syncAllParticipants();
      this.scheduleTurnTimerIfNeeded();
      this.scheduleBotTurnIfNeeded({ isTurnSwitch: false });
    } else {
      this.syncAllParticipants();
    }

    return { ok: true, data: undefined };
  }

  public unlockPlacement(playerId: string): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'PLACEMENT') {
      return { ok: false, code: 'INVALID_PHASE', message: 'Platzierungsphase ist bereits beendet.' };
    }
    const player = this.state.players.get(playerId);
    if (!player) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Spieler nicht gefunden.' };
    }
    player.placementLocked = false;
    this.syncAllParticipants();
    return { ok: true, data: undefined };
  }

  public fireShot(
    attackerId: string,
    targetPlayerId: string,
    coord: Coord
  ): RoomOpResult<ShotOutcomeDto> {
    this.touch();
    const res = BattleEngine.fireShot(this.state, attackerId, targetPlayerId, coord);
    if (!res.ok) {
      return res;
    }

    this.emitEventsToRoom(res.events);
    this.syncAllParticipants();

    if (res.data.matchFinished) {
      this.clearTurnTimer();
      this.clearBotTimer();
      this.recordMatchResultIfFinished();
      this.callbacks.onLobbyChanged();
    } else {
      this.scheduleTurnTimerIfNeeded();
      const isTurnSwitch = this.state.activeTurnPlayerId !== attackerId;
      this.scheduleBotTurnIfNeeded({ isTurnSwitch });
    }

    return { ok: true, data: res.data };
  }

  public useAbility(
    casterId: string,
    input: AbilityCastPayload
  ): RoomOpResult<AbilityOutcomeDto> {
    this.touch();
    const res = BattleEngine.executeAbility(this.state, casterId, input);
    if (!res.ok) {
      return res;
    }

    this.emitEventsToRoom(res.events);
    this.syncAllParticipants();

    if (res.data.matchFinished) {
      this.clearTurnTimer();
      this.clearBotTimer();
      this.recordMatchResultIfFinished();
      this.callbacks.onLobbyChanged();
    }

    return { ok: true, data: res.data };
  }

  public sendMapPing(
    senderId: string,
    payload: { boardOwnerId: string; coord: Coord; kind: MapPingKind }
  ): RoomOpResult<MapPingDto> {
    this.touch();
    const sender = this.state.players.get(senderId);
    if (!sender) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Nur aktive Spieler können taktische Map-Pings senden.'
      };
    }

    const now = Date.now();
    const lastPing = this.pingCooldowns.get(senderId) ?? 0;
    if (now - lastPing < MAP_PING_COOLDOWN_MS) {
      return {
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Bitte kurz warten vor dem nächsten Ping.'
      };
    }

    const board = this.state.boards.get(payload.boardOwnerId);
    if (!board || !payload.coord || !isWithinBounds(payload.coord, board.width, board.height)) {
      return { ok: false, code: 'OUT_OF_BOUNDS', message: 'Ungültige Ping-Koordinate.' };
    }

    const validKinds: MapPingKind[] = ['attack', 'defend', 'danger', 'intel', 'assist'];
    const kind: MapPingKind = validKinds.includes(payload.kind) ? payload.kind : 'attack';

    this.pingCooldowns.set(senderId, now);
    const ping: MapPingDto = {
      id: `ping-${now}-${Math.random().toString(36).slice(2, 6)}`,
      senderId: sender.id,
      senderName: sender.name,
      teamId: this.state.modeConfig.teamsEnabled ? sender.teamId : null,
      boardOwnerId: payload.boardOwnerId,
      coord: { x: payload.coord.x, y: payload.coord.y },
      kind,
      createdAtMs: now,
      expiresAtMs: now + MAP_PING_TTL_MS
    };

    // Deliver strictly to teammates in 2v2 (and sender); spectators never get private team pings
    if (this.callbacks.sendPingToSocket) {
      for (const p of this.state.players.values()) {
        if (p.isBot || !p.socketId || p.connectionStatus !== 'connected') continue;
        const canReceive =
          p.id === sender.id ||
          (this.state.modeConfig.teamsEnabled && sender.teamId && p.teamId === sender.teamId);
        if (canReceive) {
          this.callbacks.sendPingToSocket(p.socketId, ping);
        }
      }
    }

    return { ok: true, data: ping };
  }

  public sendChatMessage(
    senderId: string,
    payload: ChatSendPayload
  ): RoomOpResult<ChatMessageDto> {
    this.touch();
    const player = this.state.players.get(senderId);
    const spectator = this.state.spectators.get(senderId);
    if (!player && !spectator) {
      return { ok: false, code: 'UNAUTHORIZED', message: 'Teilnehmer nicht im Raum.' };
    }

    const now = Date.now();
    const lastChat = this.chatCooldowns.get(senderId) ?? 0;
    if (now - lastChat < CHAT_RATE_LIMIT_MS) {
      return {
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Bitte kurz warten vor der nächsten Nachricht.'
      };
    }

    const rawText = typeof payload?.text === 'string' ? payload.text : '';
    // Strip ASCII control characters (except spaces) and normalize whitespace
    const sanitized = rawText
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (sanitized.length === 0) {
      return {
        ok: false,
        code: 'INVALID_PAYLOAD',
        message: 'Nachricht darf nicht leer sein.'
      };
    }

    const text = sanitized.slice(0, CHAT_MAX_LENGTH);
    const effectiveScope: 'all' | 'team' =
      player && this.state.modeConfig.teamsEnabled && payload?.scope === 'team' ? 'team' : 'all';

    const commanderId =
      player && this.state.modeConfig.allowCommanders ? player.commander.commanderId : null;
    const accentColor = commanderId
      ? (COMMANDER_BY_ID[commanderId]?.accentColor ?? '#38bdf8')
      : spectator
        ? '#94a3b8'
        : '#38bdf8';

    this.chatCooldowns.set(senderId, now);
    const message: ChatMessageDto = {
      id: `chat-${now}-${Math.random().toString(36).slice(2, 6)}`,
      senderId,
      senderName: player ? player.name : spectator!.name,
      senderRole: player ? 'player' : 'spectator',
      senderIsBot: Boolean(player?.isBot),
      commanderId,
      accentColor,
      teamId: player && this.state.modeConfig.teamsEnabled ? player.teamId : null,
      scope: effectiveScope,
      text,
      timestamp: now
    };

    this.state.chatHistory.push(message);
    if (this.state.chatHistory.length > CHAT_HISTORY_LIMIT) {
      this.state.chatHistory.splice(0, this.state.chatHistory.length - CHAT_HISTORY_LIMIT);
    }

    if (this.callbacks.sendChatMessageToSocket) {
      for (const p of this.state.players.values()) {
        if (p.isBot || !p.socketId || p.connectionStatus !== 'connected') continue;
        if (effectiveScope === 'team' && p.teamId !== player?.teamId) continue;
        this.callbacks.sendChatMessageToSocket(p.socketId, message);
      }
      if (effectiveScope === 'all') {
        for (const s of this.state.spectators.values()) {
          if (!s.socketId || s.connectionStatus !== 'connected') continue;
          this.callbacks.sendChatMessageToSocket(s.socketId, message);
        }
      }
    }

    return { ok: true, data: message };
  }

  public voteRematch(playerId: string): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'FINISHED') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Rematch ist erst nach Spielende verfügbar.'
      };
    }
    const player = this.state.players.get(playerId);
    if (!player) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Nur aktive Spieler können ein Rematch starten.'
      };
    }

    if (this.state.playerOrder.length < this.state.modeConfig.minPlayers) {
      return {
        ok: false,
        code: 'NOT_READY',
        message: 'Zu wenige Spieler im Raum. Bitte kehre zur Raum-Lobby zurück.'
      };
    }

    player.rematchAccepted = true;
    const allReadyForRematch = this.state.playerOrder.every(
      (pid) => this.state.players.get(pid)?.rematchAccepted === true
    );

    if (allReadyForRematch) {
      this.enterPlacementPhase();
    } else {
      this.syncAllParticipants();
    }

    return { ok: true, data: undefined };
  }

  public returnToLobby(requesterId: string): RoomOpResult {
    this.touch();
    if (this.state.phase !== 'FINISHED') {
      return {
        ok: false,
        code: 'INVALID_PHASE',
        message: 'Rückkehr zur Lobby erst nach Spielende.'
      };
    }
    const player = this.state.players.get(requesterId);
    if (!player) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Nur Spieler können zur Raum-Lobby wechseln.'
      };
    }

    this.clearBotTimer();
    this.clearTurnTimer();
    this.state.phase = 'LOBBY';
    this.state.activeTurnPlayerId = null;
    this.state.turnDeadlineMs = null;
    this.state.winnerId = null;
    this.state.winnerTeamId = null;
    this.state.victoryReason = null;
    this.state.battleStartedAtMs = null;
    this.state.battleEndedAtMs = null;
    this.state.intelZones = [];
    this.state.battleLog = [];

    for (const p of this.state.players.values()) {
      p.ready = p.isBot || p.isHost;
      p.placementLocked = false;
      p.rematchAccepted = p.isBot;
      p.eliminated = false;
    }

    this.syncAllParticipants();
    this.callbacks.onLobbyChanged();
    return { ok: true, data: undefined };
  }

  private scheduleTurnTimerIfNeeded(): void {
    this.clearTurnTimer();
    if (
      this.disposed ||
      this.state.phase !== 'BATTLE' ||
      !this.state.activeTurnPlayerId ||
      this.state.modeConfig.turnTimerSeconds <= 0 ||
      !this.state.turnDeadlineMs
    ) {
      return;
    }

    const expectedPlayerId = this.state.activeTurnPlayerId;
    const delayMs = Math.max(50, this.state.turnDeadlineMs - Date.now());
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null;
      if (this.disposed || this.state.phase !== 'BATTLE') return;
      const res = BattleEngine.handleTurnTimeout(this.state, expectedPlayerId);
      if (res.ok) {
        this.emitEventsToRoom(res.events);
        this.syncAllParticipants();
        if (res.data.nextTurnPlayerId === null) {
          this.clearBotTimer();
          this.recordMatchResultIfFinished();
          this.callbacks.onLobbyChanged();
        } else {
          this.scheduleTurnTimerIfNeeded();
          this.scheduleBotTurnIfNeeded({ isTurnSwitch: true });
        }
      }
    }, delayMs);
    this.turnTimer.unref();
  }

  private randomDelayMs(minMs: number, maxMs: number): number {
    return Math.round(minMs + Math.random() * Math.max(0, maxMs - minMs));
  }

  private scheduleBotTurnIfNeeded(opts?: { isTurnSwitch?: boolean }): void {
    this.clearBotTimer();
    if (this.disposed || this.state.phase !== 'BATTLE' || !this.state.activeTurnPlayerId) {
      return;
    }

    const activePlayer = this.state.players.get(this.state.activeTurnPlayerId);
    if (!activePlayer || !activePlayer.isBot) {
      return;
    }

    const executeShotStep = (botId: string): void => {
      if (this.disposed || this.state.phase !== 'BATTLE' || this.state.activeTurnPlayerId !== botId) {
        return;
      }
      this.state.botThinking = false;
      const refreshedView = sanitizeStateForPlayer(this.state, botId);
      const shotChoice = HuntAndTargetBot.chooseShot(refreshedView, botId);
      if (shotChoice) {
        this.fireShot(botId, shotChoice.targetPlayerId, shotChoice.coord);
      }
    };

    // Fast synchronous path strictly for deterministic unit tests (botTurnDelayMs === 0)
    if (this.botTurnDelayMs === 0) {
      const botId = activePlayer.id;
      const botView = sanitizeStateForPlayer(this.state, botId);
      const abilityChoice = HuntAndTargetBot.chooseAbilityAction(botView, botId);
      if (abilityChoice) {
        this.useAbility(botId, abilityChoice);
        if (this.state.phase !== 'BATTLE') return;
      }
      executeShotStep(botId);
      return;
    }

    // Strict 1v1 / 2v2 camera-aware bot timing:
    // - Turn switch (non-shared board): ~5.80–6.40s total so player sees own shot (~2.05s) +
    //   4-phase "Through the Clouds" transition & settle (~2.60s) + calm ~1.15–1.75s thinking pause ON own board.
    // - Follow-up shot in same streak/salvo (or shared board / battle start): 1.8–2.5s.
    const botId = activePlayer.id;
    const previewState = sanitizeStateForPlayer(this.state, botId);
    const plannedAbility = HuntAndTargetBot.chooseAbilityAction(previewState, botId);

    const isCameraSwitchTurn = Boolean(opts?.isTurnSwitch) && !this.state.modeConfig.sharedBoard;
    const minDelay = isCameraSwitchTurn
      ? Math.max(BOT_TURN_SWITCH_MIN_MS, this.botTurnDelayMs)
      : Math.max(BOT_THINK_MIN_MS, this.botTurnDelayMs);
    const maxDelay = isCameraSwitchTurn
      ? Math.max(BOT_TURN_SWITCH_MAX_MS, minDelay + 550)
      : Math.max(BOT_THINK_MAX_MS, minDelay + 700);
    let initialDelay = this.randomDelayMs(minDelay, maxDelay);
    if (plannedAbility && !isCameraSwitchTurn) {
      initialDelay += this.randomDelayMs(BOT_ABILITY_EXTRA_MIN_MS, BOT_ABILITY_EXTRA_MAX_MS);
    }

    this.state.botThinking = true;
    this.syncAllParticipants();

    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (this.disposed || this.state.phase !== 'BATTLE' || this.state.activeTurnPlayerId !== botId) {
        this.state.botThinking = false;
        return;
      }

      const freshView = sanitizeStateForPlayer(this.state, botId);
      const abilityChoice = HuntAndTargetBot.chooseAbilityAction(freshView, botId);
      if (abilityChoice) {
        this.useAbility(botId, abilityChoice);
        if (this.state.phase !== 'BATTLE' || this.disposed) {
          this.state.botThinking = false;
          return;
        }
        // Brief follow-up pause between ability activation and cannon shot
        this.state.botThinking = true;
        this.syncAllParticipants();
        const followUpDelay = this.randomDelayMs(BOT_POST_ABILITY_MIN_MS, BOT_POST_ABILITY_MAX_MS);
        this.botTimer = setTimeout(() => {
          this.botTimer = null;
          executeShotStep(botId);
        }, followUpDelay);
        this.botTimer.unref();
        return;
      }

      executeShotStep(botId);
    }, initialDelay);
    this.botTimer.unref();
  }

  private recordMatchResultIfFinished(): void {
    if (!this.leaderboard || this.matchResultRecorded || this.state.phase !== 'FINISHED') {
      return;
    }
    this.matchResultRecorded = true;

    const allPlayers = this.state.playerOrder
      .map((pid) => this.state.players.get(pid))
      .filter((p): p is InternalPlayerState => Boolean(p));

    if (allPlayers.length < 2) {
      return;
    }

    const isPvp = allPlayers.every((p) => !p.isBot);
    const humanParticipants = allPlayers
      .filter((p) => !p.isBot && p.playerToken && !p.playerToken.startsWith('bot_token_'))
      .map((p) => {
        const won = this.state.winnerTeamId
          ? p.teamId === this.state.winnerTeamId
          : p.id === this.state.winnerId;
        return {
          playerId: p.playerToken,
          name: p.name,
          won,
          shipsSunk: p.stats.shipsSunk,
          shotsFired: p.stats.shotsFired,
          hits: p.stats.hits
        };
      });

    if (humanParticipants.length === 0) {
      return;
    }

    this.leaderboard.recordMatch({
      isPvp,
      participants: humanParticipants
    });
  }

  private ensureBoardExists(playerId: string): void {
    if (!this.state.boards.has(playerId)) {
      this.state.boards.set(playerId, {
        ownerId: playerId,
        width: this.state.modeConfig.boardWidth,
        height: this.state.modeConfig.boardHeight,
        terrain: { islands: [] },
        ships: [],
        incomingShots: new Map(),
        decoys: [],
        armorShields: [],
        mines: [],
        supplyCrates: [],
        deploymentZones: new Map()
      });
    }
  }

  private clearReconnectTimer(participantId: string): void {
    const existing = this.reconnectTimers.get(participantId);
    if (existing) {
      clearTimeout(existing);
      this.reconnectTimers.delete(participantId);
    }
  }

  private clearBotTimer(): void {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    this.state.botThinking = false;
  }

  private clearTurnTimer(): void {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearBotTimer();
    this.clearTurnTimer();
    for (const timer of this.reconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
  }
}
