import type {
  BattleLogEntry,
  CellMarkerState,
  ChatMessageDto,
  CommanderId,
  ConnectionStatus,
  Coord,
  DecoyBuoyDto,
  DeploymentZoneDto,
  GameModeConfig,
  IntelZoneDto,
  Orientation,
  RelativeCell,
  RoomPhase,
  RoomVisibility,
  SeaMineDto,
  SupplyCrateDto,
  Team2v2PairingDto,
  TeamId,
  TerrainState,
  VictoryReason
} from '@schiffe/shared';

export interface InternalPlacedShip {
  templateId: string;
  shipClass: string;
  name: string;
  length: number;
  isFlagship: boolean;
  shapeCells?: RelativeCell[];
  origin: Coord;
  orientation: Orientation;
  cells: Coord[];
  hitKeys: Set<string>;
  isSunk: boolean;
  ownerId: string;
}

export interface InternalShotRecord {
  coord: Coord;
  state: CellMarkerState;
  shipTemplateId?: string;
  shipOwnerId?: string;
  revealedById?: string;
  isDecoy?: boolean;
  wasRepaired?: boolean;
}

export interface InternalArmorShield {
  ownerId: string;
  coord: Coord;
  consumed: boolean;
}

export interface InternalPlayerBoard {
  ownerId: string;
  width: number;
  height: number;
  terrain: TerrainState;
  ships: InternalPlacedShip[];
  /** Keyed by coordKey(coord) -> incoming shot / revealed cell outcome on this board. */
  incomingShots: Map<string, InternalShotRecord>;
  /** Mirage decoy buoys placed on this board. */
  decoys: DecoyBuoyDto[];
  /** Ironclad reactive armor plates placed on specific intact ship cells. */
  armorShields: InternalArmorShield[];
  /** Hidden sea mines (Aegis active ability or neutral map mines). */
  mines: SeaMineDto[];
  /** Neutral supply crates on this board (Battle Royale / Custom). */
  supplyCrates: SupplyCrateDto[];
  /** Per-player non-overlapping deployment sectors (shared-board / Battle Royale). */
  deploymentZones: Map<string, DeploymentZoneDto>;
}

export interface InternalCommanderRuntime {
  commanderId: CommanderId;
  energy: number;
  maxEnergy: number;
  cooldownRemaining: number;
  usedThisTurn: boolean;
  flagshipShieldActive: boolean;
  decoyPlaced: boolean;
  decoyTriggered: boolean;
  jammingActive: boolean;
  activeMinesCount: number;
}

export interface InternalPlayerStats {
  shotsFired: number;
  hits: number;
  misses: number;
  shipsSunk: number;
  currentHitStreak: number;
  longestHitStreak: number;
  abilitiesUsed: number;
  minesTriggered: number;
  cratesCollected: number;
}

export interface InternalPlayerState {
  id: string;
  playerToken: string;
  socketId: string | null;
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
  commander: InternalCommanderRuntime;
  stats: InternalPlayerStats;
}

export interface InternalSpectatorState {
  id: string;
  playerToken: string;
  socketId: string | null;
  name: string;
  connectionStatus: ConnectionStatus;
}

export interface InternalRoomState {
  roomCode: string;
  visibility: RoomVisibility;
  password: string | null;
  phase: RoomPhase;
  modeConfig: GameModeConfig;
  /** Insertion-ordered active players. */
  playerOrder: string[];
  /** Turn rotation order (interleaved by team in 2v2). */
  turnOrder: string[];
  /** Fixed 1v1 duel pairings for team_2v2 (A1<->B1, A2<->B2). */
  team2v2Pairings: Team2v2PairingDto[];
  /** Tracks whether the 2v1 flank transition event has already been emitted. */
  flankUnlockedEmitted: boolean;
  players: Map<string, InternalPlayerState>;
  spectators: Map<string, InternalSpectatorState>;
  boards: Map<string, InternalPlayerBoard>;
  intelZones: IntelZoneDto[];
  activeTurnPlayerId: string | null;
  botThinking: boolean;
  turnNumber: number;
  roundNumber: number;
  shotsRemainingThisTurn: number;
  shotsTotalThisTurn: number;
  turnDeadlineMs: number | null;
  startingPlayerId: string | null;
  battleLog: BattleLogEntry[];
  chatHistory: ChatMessageDto[];
  winnerId: string | null;
  winnerTeamId: TeamId | null;
  victoryReason: VictoryReason | null;
  battleStartedAtMs: number | null;
  battleEndedAtMs: number | null;
  lastActivityAt: number;
}
