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

export type AbilityTier = 1 | 2 | 3;

export type AbilityId =
  // Ironclad (Tiers 1, 2, 3)
  | 'armor_plate'
  | 'emergency_repair'
  | 'fortress_overdrive'
  // Valkyrie (Tiers 1, 2, 3)
  | 'recon_ping'
  | 'sonar_sweep'
  | 'orbital_recon'
  // Kraken (Tiers 1, 2, 3)
  | 'double_shot'
  | 'cross_salvo'
  | 'broadside_barrage'
  // Mirage (Tiers 1, 2, 3)
  | 'deploy_decoy'
  | 'evasive_maneuver'
  | 'phantom_shift'
  // Aegis (Tiers 1, 2, 3)
  | 'ecm_scramble'
  | 'sea_mine'
  | 'minefield_cluster';

export type AbilityTargetPattern =
  | 'single'
  | 'line_2'
  | 'area_2x2'
  | 'area_3x3'
  | 'area_3x3_strike'
  | 'area_5x5'
  | 'cross_5'
  | 'cross_mine_cluster'
  | 'own_intact_ship_cell'
  | 'own_damaged_cell'
  | 'relocate_ship'
  | 'relocate_ship_far'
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
  /** Explicit player ID of who placed this mine via an ability (null for neutral map mines). */
  placedByPlayerId?: string | null;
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
  tier: AbilityTier;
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
  /** All 3 tactical ability tiers ordered [Tier 1 (Low), Tier 2 (Medium), Tier 3 (Ultimate)]. */
  abilities: readonly [
    CommanderAbilityMetadata,
    CommanderAbilityMetadata,
    CommanderAbilityMetadata
  ];
  /** Default / Tier-2 signature ability alias for backward compatibility. */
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
