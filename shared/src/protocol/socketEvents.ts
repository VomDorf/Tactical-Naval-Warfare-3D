import type {
  AbilityOutcomeDto,
  BattleRealtimeEvent,
  ShotOutcomeDto
} from '../types/battle.js';
import type {
  Coord,
  ErrorCode,
  I18nParams,
  Orientation,
  ShipPlacementInput
} from '../types/common.js';
import type {
  ChatMessageDto,
  ChatSendPayload,
  MapPingDto,
  MapPingKind
} from '../types/comms.js';
import type {
  AbilityId,
  AbilityTier,
  ArenaThemeId,
  BattleRoyaleDensity,
  CommanderId,
  GameModeId,
  StormZoneConfig,
  TeamId,
  TurnRule
} from '../types/extensions.js';
import type {
  ParticipantRole,
  PublicRoomSummary,
  RoomVisibility,
  SanitizedRoomState
} from '../types/room.js';

export type AckResponse<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: ErrorCode; message: string; i18nKey?: string; i18nParams?: I18nParams };

export interface LobbyConfigUpdatePayload {
  visibility?: RoomVisibility;
  password?: string;
  modeId?: GameModeId;
  boardWidth?: number;
  boardHeight?: number;
  maxPlayers?: number;
  turnRule?: TurnRule;
  turnTimerSeconds?: number;
  allowAdjacentShips?: boolean;
  allowCommanders?: boolean;
  commanderAbilitiesEnabled?: boolean;
  commanderShapesEnabled?: boolean;
  arenaTheme?: ArenaThemeId;
  brDensity?: BattleRoyaleDensity;
  allowSpectators?: boolean;
  islandRatio?: number;
  minesEnabled?: boolean;
  supplyCratesEnabled?: boolean;
  /** Convenience toggle for enabling/disabling the storm zone (maps to storm.enabled). */
  stormEnabled?: boolean;
  storm?: Partial<StormZoneConfig>;
}

export interface RoomCreateOptions extends LobbyConfigUpdatePayload {
  playerName: string;
  visibility?: RoomVisibility;
  password?: string;
}

export interface RoomJoinOptions {
  roomCode: string;
  playerName: string;
  password?: string;
  asSpectator?: boolean;
}

export interface PlacementLockPayload {
  ships: ShipPlacementInput[];
  /** Optional decoy buoy coordinate for Mirage's passive ability. */
  decoyCoord?: Coord | null;
}

export interface AbilityCastPayload {
  /** Which ability tier (1 | 2 | 3) to activate. Defaults to Tier 2 if both tier & abilityId are omitted. */
  tier?: AbilityTier;
  /** Optional explicit ability ID (resolved against the caster's commander kit). */
  abilityId?: AbilityId;
  /** Target board/player ID (required for offensive/sonar abilities; 'arena' in shared-board mode). */
  targetPlayerId?: string;
  /** Target coordinate (center for sonar/salvos, cell for repair/mine/armor, new origin for relocate). */
  coord?: Coord;
  /** Required for Mirage's evasive maneuver / phantom shift (ship relocation). */
  shipTemplateId?: string;
  /** Optional orientation (for Mirage's relocation or Kraken's 2-cell twin broadside). */
  orientation?: Orientation;
}

export interface ClientToServerEvents {
  'lobby:list': (ack: (res: AckResponse<PublicRoomSummary[]>) => void) => void;
  'room:create': (
    payload: RoomCreateOptions,
    ack: (res: AckResponse<{ roomCode: string }>) => void
  ) => void;
  'room:join': (
    payload: RoomJoinOptions,
    ack: (res: AckResponse<{ roomCode: string; role: ParticipantRole }>) => void
  ) => void;
  'room:leave': (ack: (res: AckResponse) => void) => void;

  'lobby:updateConfig': (
    payload: LobbyConfigUpdatePayload,
    ack: (res: AckResponse) => void
  ) => void;
  'lobby:ready': (payload: { ready: boolean }, ack: (res: AckResponse) => void) => void;
  'lobby:selectCommander': (
    payload: { commanderId: CommanderId },
    ack: (res: AckResponse) => void
  ) => void;
  'lobby:setTeam': (
    payload: { teamId: TeamId; targetPlayerId?: string },
    ack: (res: AckResponse) => void
  ) => void;
  'lobby:switchRole': (
    payload: { role: ParticipantRole },
    ack: (res: AckResponse<{ role: ParticipantRole }>) => void
  ) => void;
  'lobby:addBot': (
    payload: { teamId?: TeamId } | undefined,
    ack: (res: AckResponse) => void
  ) => void;
  'lobby:removeBot': (payload: { botId: string }, ack: (res: AckResponse) => void) => void;
  'lobby:start': (ack: (res: AckResponse) => void) => void;

  'placement:lock': (
    payload: PlacementLockPayload,
    ack: (res: AckResponse) => void
  ) => void;
  'placement:unlock': (ack: (res: AckResponse) => void) => void;

  'battle:fire': (
    payload: { targetPlayerId: string; coord: Coord },
    ack: (res: AckResponse<ShotOutcomeDto>) => void
  ) => void;
  'battle:ability': (
    payload: AbilityCastPayload,
    ack: (res: AckResponse<AbilityOutcomeDto>) => void
  ) => void;

  'comms:ping': (
    payload: { boardOwnerId: string; coord: Coord; kind: MapPingKind },
    ack: (res: AckResponse<MapPingDto>) => void
  ) => void;
  'chat:send': (
    payload: ChatSendPayload,
    ack: (res: AckResponse<ChatMessageDto>) => void
  ) => void;

  'room:rematch': (ack: (res: AckResponse) => void) => void;
  'room:returnToLobby': (ack: (res: AckResponse) => void) => void;
}

export interface ServerToClientEvents {
  'session:welcome': (payload: {
    participantId: string;
    reconnectedRoomCode: string | null;
  }) => void;
  'room:state': (state: SanitizedRoomState) => void;
  'lobby:updated': (rooms: PublicRoomSummary[]) => void;
  'battle:event': (event: BattleRealtimeEvent) => void;
  'comms:ping': (ping: MapPingDto) => void;
  'chat:message': (message: ChatMessageDto) => void;
  'room:notice': (notice: {
    level: 'info' | 'warn';
    message: string;
    i18nKey?: string;
    i18nParams?: I18nParams;
  }) => void;
}

export interface InterServerEvents {}

export interface SocketData {
  playerToken: string;
  participantId: string;
  playerName: string;
}
