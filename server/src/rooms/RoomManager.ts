import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  generateReadableLobbyPassword,
  type BattleRealtimeEvent,
  type ChatMessageDto,
  type GameModeConfig,
  type I18nParams,
  type MapPingDto,
  type ParticipantRole,
  type PublicRoomSummary,
  type RoomCreateOptions,
  type RoomJoinOptions,
  type RoomVisibility,
  type SanitizedRoomState
} from '@schiffe/shared';
import { getGameModeStrategy } from '../engine/modes/index.js';
import type { LeaderboardStore } from '../persistence/LeaderboardStore.js';
import { GameRoom, type RoomOpResult } from './GameRoom.js';
import { SessionRegistry } from './SessionRegistry.js';

export interface RoomManagerHooks {
  sendStateToSocket?: (socketId: string, state: SanitizedRoomState) => void;
  sendEventToSocket?: (socketId: string, event: BattleRealtimeEvent) => void;
  sendPingToSocket?: (socketId: string, ping: MapPingDto) => void;
  sendChatMessageToSocket?: (socketId: string, message: ChatMessageDto) => void;
  broadcastEventToRoom?: (roomCode: string, event: BattleRealtimeEvent) => void;
  broadcastNoticeToRoom?: (
    roomCode: string,
    notice: { level: 'info' | 'warn'; message: string; i18nKey?: string; i18nParams?: I18nParams }
  ) => void;
  broadcastLobbyList?: (rooms: PublicRoomSummary[]) => void;
}

export interface RoomManagerOptions {
  reconnectGraceMs: number;
  roomIdleTtlMs: number;
  botTurnDelayMs: number;
  cleanupIntervalMs?: number;
  leaderboard?: LeaderboardStore;
  hooks?: RoomManagerHooks;
}

export class RoomManager {
  public readonly sessions = new SessionRegistry();
  public readonly leaderboard?: LeaderboardStore;
  private readonly rooms = new Map<string, GameRoom>();
  private readonly reconnectGraceMs: number;
  private readonly roomIdleTtlMs: number;
  private readonly botTurnDelayMs: number;
  private hooks: RoomManagerHooks;
  private cleanupTimer: NodeJS.Timeout | null = null;

  public constructor(opts: RoomManagerOptions) {
    this.reconnectGraceMs = opts.reconnectGraceMs;
    this.roomIdleTtlMs = opts.roomIdleTtlMs;
    this.botTurnDelayMs = opts.botTurnDelayMs;
    this.leaderboard = opts.leaderboard;
    this.hooks = opts.hooks ?? {};

    const intervalMs = opts.cleanupIntervalMs ?? 60_000;
    if (intervalMs > 0) {
      this.cleanupTimer = setInterval(() => {
        this.sweepInactiveRooms();
      }, intervalMs);
      this.cleanupTimer.unref();
    }
  }

  public setHooks(hooks: RoomManagerHooks): void {
    this.hooks = hooks;
  }

  public get activeRoomCount(): number {
    return this.rooms.size;
  }

  public getRoom(roomCode: string): GameRoom | undefined {
    return this.rooms.get(roomCode.trim().toUpperCase());
  }

  public getRoomForParticipant(participantId: string): GameRoom | undefined {
    const session = this.sessions.getByParticipantId(participantId);
    if (!session?.roomCode) {
      return undefined;
    }
    const room = this.rooms.get(session.roomCode);
    if (!room || !room.hasParticipant(participantId)) {
      this.sessions.bindRoom(participantId, null);
      return undefined;
    }
    return room;
  }

  public listPublicRooms(): PublicRoomSummary[] {
    const summaries: PublicRoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.state.visibility === 'public') {
        summaries.push(room.toPublicSummary());
      }
    }
    summaries.sort((a, b) => {
      if (a.phase === 'LOBBY' && b.phase !== 'LOBBY') return -1;
      if (a.phase !== 'LOBBY' && b.phase === 'LOBBY') return 1;
      return a.roomCode.localeCompare(b.roomCode);
    });
    return summaries;
  }

  public createRoom(params: {
    participantId: string;
    playerToken: string;
    socketId: string | null;
    options: RoomCreateOptions;
  }): RoomOpResult<{ roomCode: string }> {
    const existingRoom = this.getRoomForParticipant(params.participantId);
    if (existingRoom) {
      existingRoom.leaveRoom(params.participantId);
    }

    const cleanName = this.sessions.updateName(params.participantId, params.options.playerName);
    const roomCode = this.generateUniqueRoomCode();
    const strategy = getGameModeStrategy(params.options.modeId ?? 'classic_1v1');

    const overrides: Partial<GameModeConfig> = {
      ...(typeof params.options.boardWidth === 'number'
        ? { boardWidth: params.options.boardWidth }
        : {}),
      ...(typeof params.options.boardHeight === 'number'
        ? { boardHeight: params.options.boardHeight }
        : {}),
      ...(typeof params.options.maxPlayers === 'number'
        ? { maxPlayers: params.options.maxPlayers }
        : {}),
      ...(params.options.turnRule ? { turnRule: params.options.turnRule } : {}),
      ...(typeof params.options.turnTimerSeconds === 'number'
        ? { turnTimerSeconds: params.options.turnTimerSeconds }
        : {}),
      ...(typeof params.options.allowAdjacentShips === 'boolean'
        ? { allowAdjacentShips: params.options.allowAdjacentShips }
        : {}),
      ...(typeof params.options.allowCommanders === 'boolean'
        ? { allowCommanders: params.options.allowCommanders }
        : {}),
      ...(typeof params.options.commanderAbilitiesEnabled === 'boolean'
        ? { commanderAbilitiesEnabled: params.options.commanderAbilitiesEnabled }
        : {}),
      ...(typeof params.options.commanderShapesEnabled === 'boolean'
        ? { commanderShapesEnabled: params.options.commanderShapesEnabled }
        : {}),
      ...(params.options.arenaTheme ? { arenaTheme: params.options.arenaTheme } : {}),
      ...(params.options.brDensity === 'compact' || params.options.brDensity === 'spacious'
        ? { brDensity: params.options.brDensity }
        : {}),
      ...(typeof params.options.allowSpectators === 'boolean'
        ? { allowSpectators: params.options.allowSpectators }
        : {}),
      ...(typeof params.options.islandRatio === 'number'
        ? { islandRatio: params.options.islandRatio }
        : {}),
      ...(typeof params.options.minesEnabled === 'boolean'
        ? { minesEnabled: params.options.minesEnabled }
        : {}),
      ...(typeof params.options.supplyCratesEnabled === 'boolean'
        ? { supplyCratesEnabled: params.options.supplyCratesEnabled }
        : {}),
      ...(typeof params.options.stormEnabled === 'boolean' || params.options.storm
        ? {
            storm: {
              enabled:
                typeof params.options.stormEnabled === 'boolean'
                  ? params.options.stormEnabled
                  : Boolean(params.options.storm?.enabled),
              shrinkEveryRounds:
                (typeof params.options.stormEnabled === 'boolean'
                  ? params.options.stormEnabled
                  : Boolean(params.options.storm?.enabled))
                  ? (params.options.storm?.shrinkEveryRounds ?? 3)
                  : 0,
              damagePerTick:
                (typeof params.options.stormEnabled === 'boolean'
                  ? params.options.stormEnabled
                  : Boolean(params.options.storm?.enabled))
                  ? (params.options.storm?.damagePerTick ?? 1)
                  : 0
            }
          }
        : {})
    };

    const modeConfig = strategy.createConfig(overrides);
    const visibility: RoomVisibility =
      params.options.visibility === 'public' ? 'public' : 'private';
    const rawPassword =
      typeof params.options.password === 'string' ? params.options.password.trim() : '';
    const password =
      visibility === 'private'
        ? rawPassword.length > 0
          ? rawPassword.slice(0, 32)
          : generateReadableLobbyPassword()
        : undefined;

    const room = new GameRoom({
      roomCode,
      visibility,
      password,
      modeConfig,
      reconnectGraceMs: this.reconnectGraceMs,
      botTurnDelayMs: this.botTurnDelayMs,
      leaderboard: this.leaderboard,
      callbacks: {
        sendStateToSocket: (sid, state) => this.hooks.sendStateToSocket?.(sid, state),
        sendEventToSocket: this.hooks.sendEventToSocket
          ? (sid, evt) => this.hooks.sendEventToSocket?.(sid, evt)
          : undefined,
        sendPingToSocket: this.hooks.sendPingToSocket
          ? (sid, ping) => this.hooks.sendPingToSocket?.(sid, ping)
          : undefined,
        sendChatMessageToSocket: this.hooks.sendChatMessageToSocket
          ? (sid, msg) => this.hooks.sendChatMessageToSocket?.(sid, msg)
          : undefined,
        broadcastEventToRoom: (code, evt) => this.hooks.broadcastEventToRoom?.(code, evt),
        broadcastNoticeToRoom: (code, notice) =>
          this.hooks.broadcastNoticeToRoom?.(code, notice),
        onParticipantDetached: (pid) => this.sessions.bindRoom(pid, null),
        onLobbyChanged: () => this.notifyLobbyUpdated(),
        onRoomShouldClose: (code) => this.destroyRoom(code)
      }
    });

    this.rooms.set(roomCode, room);
    const joinRes = room.joinParticipant({
      participantId: params.participantId,
      playerToken: params.playerToken,
      name: cleanName,
      socketId: params.socketId,
      asSpectator: false
    });

    if (!joinRes.ok) {
      this.destroyRoom(roomCode);
      return joinRes;
    }

    this.sessions.bindRoom(params.participantId, roomCode);
    this.notifyLobbyUpdated();
    return { ok: true, data: { roomCode } };
  }

  public joinRoom(params: {
    participantId: string;
    playerToken: string;
    socketId: string | null;
    options: RoomJoinOptions;
  }): RoomOpResult<{ roomCode: string; role: ParticipantRole }> {
    const code = (params.options.roomCode ?? '').trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return {
        ok: false,
        code: 'ROOM_NOT_FOUND',
        message: `Raum "${code || '?'}" existiert nicht oder wurde geschlossen.`
      };
    }

    if (!room.hasParticipant(params.participantId) && !room.verifyPassword(params.options.password)) {
      return {
        ok: false,
        code: 'WRONG_PASSWORD',
        message: 'Falsches Raumpasswort.'
      };
    }

    const previousRoom = this.getRoomForParticipant(params.participantId);
    if (previousRoom && previousRoom.roomCode !== code) {
      previousRoom.leaveRoom(params.participantId);
    }

    const cleanName = this.sessions.updateName(params.participantId, params.options.playerName);
    const joinRes = room.joinParticipant({
      participantId: params.participantId,
      playerToken: params.playerToken,
      name: cleanName,
      socketId: params.socketId,
      asSpectator: params.options.asSpectator
    });

    if (!joinRes.ok) {
      return joinRes;
    }

    this.sessions.bindRoom(params.participantId, code);
    this.notifyLobbyUpdated();
    return {
      ok: true,
      data: {
        roomCode: code,
        role: joinRes.data.role
      }
    };
  }

  public tryReconnectSession(
    playerToken: string,
    playerName: string | undefined,
    socketId: string | null
  ): { participantId: string; playerName: string; reconnectedRoom: GameRoom | null } {
    const session = this.sessions.resolveOrCreate(playerToken, playerName);
    if (session.roomCode) {
      const room = this.rooms.get(session.roomCode);
      if (room && room.hasParticipant(session.participantId)) {
        room.reconnectParticipant(session.participantId, socketId, session.playerName);
        return {
          participantId: session.participantId,
          playerName: session.playerName,
          reconnectedRoom: room
        };
      }
      this.sessions.bindRoom(session.participantId, null);
    }

    return {
      participantId: session.participantId,
      playerName: session.playerName,
      reconnectedRoom: null
    };
  }

  public sweepInactiveRooms(now: number = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms.entries()) {
      const idleMs = now - room.state.lastActivityAt;
      const shouldDestroy =
        !room.hasAnyHumans() || (!room.hasConnectedHumans() && idleMs >= this.roomIdleTtlMs);
      if (shouldDestroy) {
        this.destroyRoom(code);
        removed += 1;
      }
    }
    return removed;
  }

  public destroyRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;

    for (const pid of room.state.players.keys()) {
      this.sessions.bindRoom(pid, null);
    }
    for (const sid of room.state.spectators.keys()) {
      this.sessions.bindRoom(sid, null);
    }

    room.dispose();
    this.rooms.delete(roomCode);
    this.notifyLobbyUpdated();
  }

  public dispose(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.rooms.clear();
  }

  private notifyLobbyUpdated(): void {
    this.hooks.broadcastLobbyList?.(this.listPublicRooms());
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
        const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
        code += ROOM_CODE_ALPHABET[idx];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Keine freien Raumcodes verfügbar.');
  }
}
