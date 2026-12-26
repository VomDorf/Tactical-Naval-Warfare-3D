import type { Coord, ShipTemplate } from './common.js';

export type GameModeId = 'classic_1v1' | 'team_2v2' | 'battle_royale' | 'custom';

export type TeamId = 'alpha' | 'bravo';

export type TurnRule = 'alternating' | 'streak_on_hit' | 'salvo';

export type CommanderId = 'ironclad' | 'valkyrie' | 'kraken' | 'mirage' | 'aegis';

export type CommanderModeId = 'none' | 'shapes_only' | 'abilities_only' | 'full';

export type ArenaThemeId = 'ocean' | 'caribbean' | 'arctic' | 'sunset';

export type BattleRoyaleDensity = 'compact' | 'spacious';

export type Team2v2Phase = 'duels_1v1' | 'flank_2v1' | 'final_1v1';

export interface Team2v2PairingDto {
  alphaPlayerId: string;
  bravoPlayerId: string;
  lane: 1 | 2;
}

export interface Team2v2StateDto {
  phase: Team2v2Phase;
  pairings: Team2v2PairingDto[];
  /** Allowed enemy target player IDs for each currently alive player. */
  validTargetsByPlayer: Record<string, string[]>;
  /** Sole surviving player ID during 'flank_2v1', otherwise null. */
  loneSurvivorId: string | null;
  /** Players currently flanking the lone survivor in 'flank_2v1'. */
  flankingPlayerIds: string[];
}

export type AbilityId =
  | 'emergency_repair'
  | 'sonar_sweep'
  | 'cross_salvo'
  | 'evasive_maneuver'
  | 'sea_mine';

export type AbilityTargetPattern =
  | 'single'
  | 'area_2x2'
  | 'area_3x3'
  | 'cross_5'
  | 'own_damaged_cell'
  | 'relocate_ship'
  | 'own_empty_cell'
  | 'row'
  | 'col'
  | 'self';

export interface StormZoneConfig {
  enabled: boolean;
  shrinkEveryRounds: number;
  damagePerTick: number;
  /** Number of initial safe rounds before the first storm shrink occurs. */
  graceRounds?: number;
}

export interface StormBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface StormState {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  nextShrinkInRounds: number;
  shrinkCount: number;
  /** Randomized fair inner target center the safe zone contracts toward. */
  targetCenter?: Coord;
  /** Preview of the safe-zone bounds after the next shrink (used for 1-round advance warning). */
  nextBounds?: StormBounds;
}

export type SupplyCrateReward = 'energy_boost' | 'extra_shot';

export interface SupplyCrateDto {
  id: string;
  coord: Coord;
  reward: SupplyCrateReward;
  amount: number;
  collected: boolean;
}

export interface DecoyBuoyDto {
  ownerId: string;
  coord: Coord;
  triggered: boolean;
}

export interface SeaMineDto {
  id: string;
  ownerId: string | null;
  coord: Coord;
  triggered: boolean;
  energyDrain: number;
}

export interface TerrainState {
  islands: Coord[];
  storm?: StormState;
  /** Visible neutral supply crates (e.g. Battle Royale / Custom). */
  supplyCrates?: SupplyCrateDto[];
}

export interface GameModeConfig {
  modeId: GameModeId;
  boardWidth: number;
  boardHeight: number;
  minPlayers: number;
  maxPlayers: number;
  teamsEnabled: boolean;
  /** When true (e.g. Battle Royale), all players share one large arena board. */
  sharedBoard: boolean;
  /**
   * True when any commander modifier (`commanderAbilitiesEnabled` or `commanderShapesEnabled`)
   * is active, allowing players to pick a commander in the lobby.
   */
  allowCommanders: boolean;
  /** Enables active & passive commander abilities, energy, and cooldowns. */
  commanderAbilitiesEnabled: boolean;
  /** Enables commander-specific 2D ship shapes instead of the classic linear fleet. */
  commanderShapesEnabled: boolean;
  /** Synchronized sea arena theme chosen by the room host for all players & spectators. */
  arenaTheme: ArenaThemeId;
  /** Battle Royale map density ('compact' | 'spacious') controlling dynamic player-scaled board size. */
  brDensity?: BattleRoyaleDensity;
  allowSpectators: boolean;
  allowAdjacentShips: boolean;
  turnRule: TurnRule;
  /** 0 = disabled; otherwise seconds per turn. */
  turnTimerSeconds: number;
  islandRatio: number;
  minesEnabled: boolean;
  supplyCratesEnabled: boolean;
  storm: StormZoneConfig;
  fleet: ShipTemplate[];
}

export interface CommanderAbilityMetadata {
  id: AbilityId;
  name: string;
  description: string;
  energyCost: number;
  cooldownTurns: number;
  targetPattern: AbilityTargetPattern;
  requiresTargetBoard: boolean;
}

export interface CommanderMetadata {
  id: CommanderId;
  name: string;
  roleTitle: string;
  codename: string;
  accentColor: string;
  maxEnergy: number;
  startingEnergy: number;
  energyGainPerTurn: number;
  energyGainPerHit: number;
  /** Multiplier applied to hit energy gain (e.g. 1.2 for Kraken's +20% passive). */
  hitEnergyMultiplier: number;
  passiveName: string;
  passiveDescription: string;
  activeAbility: CommanderAbilityMetadata;
  /** Short description of the commander's characteristic 2D ship fleet. */
  fleetSummary: string;
}

export interface IntelZoneDto {
  id: string;
  ownerId: string;
  teamId?: TeamId | null;
  targetPlayerId: string;
  /** Top-left origin of the scanned zone. */
  origin: Coord;
  width: number;
  height: number;
  /** Number of detected intact ship segments, or null if jammed by Aegis. */
  detectedSegments: number | null;
  jammed: boolean;
  createdTurn: number;
}
