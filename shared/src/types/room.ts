import type {
  BattleLogEntry,
  PlayerMatchStatsDto,
  VictoryReason
} from './battle.js';
import type {
  CellMarkerState,
  Coord,
  DeploymentZoneDto,
  PlacedShipDto,
  RemainingShipSummary,
  SunkShipDto
} from './common.js';
import type { ChatMessageDto } from './comms.js';
import type {
  ArenaThemeId,
  BattleRoyaleDensity,
  CommanderId,
  DecoyBuoyDto,
  GameModeConfig,
  IntelZoneDto,
  SeaMineDto,
  Team2v2StateDto,
  TeamId,
  TerrainState
} from './extensions.js';

export type RoomPhase = 'LOBBY' | 'PLACEMENT' | 'BATTLE' | 'FINISHED';

export type RoomVisibility = 'public' | 'private';

export type ParticipantRole = 'player' | 'spectator';

export type ConnectionStatus = 'connected' | 'disconnected';

export interface PlayerCommanderStateDto {
  commanderId: CommanderId;
  energy: number;
  maxEnergy: number;
  cooldownRemaining: number;
  usedThisTurn: boolean;
  /** Ironclad passive: whether the flagship 1st-hit shield is still intact. */
  flagshipShieldActive: boolean;
  /** Mirage passive: whether the decoy buoy has been placed and whether it has been hit. */
  decoyPlaced: boolean;
  decoyTriggered: boolean;
  /** Aegis passive: whether the flagship sonar jamming aura is active. */
  jammingActive: boolean;
  /** Number of active hidden sea mines currently armed by this player. */
  activeMinesCount: number;
}

export interface PlayerSummaryDto {
  id: string;
  name: string;
  isHost: boolean;
  isBot: boolean;
  teamId: TeamId | null;
  connectionStatus: ConnectionStatus;
  reconnectDeadlineMs: number | null;
  ready: boolean;
  placementLocked: boolean;
  rematchAccepted: boolean;
  eliminated: boolean;
  commander: PlayerCommanderStateDto;
}

export interface SpectatorDto {
  id: string;
  name: string;
  connectionStatus: ConnectionStatus;
}

export interface RevealedCellDto {
  coord: Coord;
  state: CellMarkerState;
  /** Optional actor who revealed/targeted this cell (useful for 2v2 / Battle Royale). */
  revealedById?: string;
  /** True if this cell was previously hit and repaired by Ironclad (never converted to 'miss'). */
  wasRepaired?: boolean;
}

export interface SanitizedBoardDto {
  /** Player ID of board owner, or SHARED_ARENA_BOARD_ID ('arena') in shared-board modes. */
  ownerId: string;
  width: number;
  height: number;
  terrain: TerrainState;
  /**
   * Fog-of-War safe ship visibility:
   * - Populated for the viewer's own ships (and allied teammates in team_2v2).
   * - Always empty (`[]`) for spectators and enemies while phase !== 'FINISHED'.
   * - Populated with all ships once phase === 'FINISHED'.
   */
  ownShips: PlacedShipDto[];
  /** Fully sunk ships visible to all participants (including spectators). */
  sunkShips: SunkShipDto[];
  /** All cells that have been targeted or auto-revealed so far. */
  revealedCells: RevealedCellDto[];
  /** Fleet class checklist without leaking coordinates of intact ships. */
  fleetStatus: RemainingShipSummary[];
  /** Mirage decoy buoys visible only to owner/allies (or everyone once FINISHED / revealed). */
  ownDecoys: DecoyBuoyDto[];
  /** Hidden sea mines visible only to owner/allies (or everyone once triggered / FINISHED). */
  ownMines: SeaMineDto[];
  /** Active Ironclad reactive armor plates visible only to owner/allies (or on FINISHED). */
  ownArmorShields?: Coord[];
  /**
   * Viewer's dedicated deployment sector during shared-board (Battle Royale) placement.
   * Never exposes other players' sectors to preserve Fog of War.
   */
  ownDeploymentZone?: DeploymentZoneDto;
}

export interface SanitizedRoomState {
  roomCode: string;
  visibility: RoomVisibility;
  hasPassword: boolean;
  /** Current lobby password — populated strictly for the room host. */
  lobbyPassword?: string | null;
  phase: RoomPhase;
  modeConfig: GameModeConfig;
  viewerId: string;
  viewerRole: ParticipantRole;
  players: PlayerSummaryDto[];
  spectators: SpectatorDto[];
  boards: Record<string, SanitizedBoardDto>;
  /**
   * Tactical intel markers visible strictly to the viewing player (and allied teammates in team_2v2).
   * Spectators receive an empty array during active matches to preserve Fog of War.
   */
  intelZones: IntelZoneDto[];
  /** Ordered player IDs representing the active turn rotation. */
  turnOrder: string[];
  /** Structured 2v2 duel pairing & flank transition state (present in team_2v2 mode). */
  team2v2?: Team2v2StateDto;
  activeTurnPlayerId: string | null;
  /** True while an AI bot is taking a natural thinking pause before executing its move. */
  botThinking: boolean;
  turnNumber: number;
  /** Remaining shots for the active player this turn (Salvo / Extra Shot support). */
  shotsRemainingThisTurn: number;
  shotsTotalThisTurn: number;
  /** UTC epoch ms when the current turn expires, or null if turn timer is disabled. */
  turnDeadlineMs: number | null;
  /** Server timestamp (UTC epoch ms) at snapshot creation for accurate client countdowns. */
  serverTimeMs: number;
  battleLog: BattleLogEntry[];
  /** Recent room chat history (filtered by viewer team/spectator visibility). */
  chatHistory: ChatMessageDto[];
  winnerId: string | null;
  winnerTeamId: TeamId | null;
  victoryReason: VictoryReason | null;
  /** Elapsed battle duration in milliseconds (frozen when phase === 'FINISHED'). */
  matchDurationMs?: number;
  stats: PlayerMatchStatsDto[];
}

export interface PublicRoomSummary {
  roomCode: string;
  hostName: string;
  hasPassword: boolean;
  phase: RoomPhase;
  modeId: GameModeConfig['modeId'];
  turnRule: GameModeConfig['turnRule'];
  boardWidth: number;
  boardHeight: number;
  allowAdjacentShips: boolean;
  allowCommanders: boolean;
  commanderAbilitiesEnabled: boolean;
  commanderShapesEnabled: boolean;
  arenaTheme: ArenaThemeId;
  brDensity?: BattleRoyaleDensity;
  allowSpectators: boolean;
  turnTimerSeconds: number;
  playerCount: number;
  maxPlayers: number;
  spectatorCount: number;
}
