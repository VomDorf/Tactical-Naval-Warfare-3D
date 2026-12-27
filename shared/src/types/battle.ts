import type { Coord, I18nParams, Orientation, SunkShipDto } from './common.js';
import type {
  AbilityId,
  AbilityTier,
  IntelZoneDto,
  StormState,
  SupplyCrateDto,
  SupplyCrateReward,
  TeamId
} from './extensions.js';

export type ShotResultKind =
  | 'miss'
  | 'hit'
  | 'sunk'
  | 'shield_absorbed'
  | 'mine_triggered'
  | 'crate_collected';

export interface ShotOutcomeDto {
  attackerId: string;
  targetPlayerId: string;
  coord: Coord;
  result: ShotResultKind;
  /** Owner of the struck ship when firing on a shared arena board. */
  hitOwnerId?: string;
  sunkShip?: SunkShipDto;
  /** True if Ironclad's flagship passive absorbed the hit. */
  shieldAbsorbed?: boolean;
  /** True if a hidden sea mine was triggered on this cell. */
  mineTriggered?: boolean;
  energyDrained?: number;
  /** Present if a neutral supply crate was collected on this cell. */
  crateReward?: SupplyCrateReward;
  crateRewardAmount?: number;
  /** Extra auto-revealed water cells (e.g. Valkyrie passive on sunk ship). */
  revealedNeighbors?: Coord[];
  shotsRemainingThisTurn: number;
  nextTurnPlayerId: string | null;
  bonusTurnGranted: boolean;
  matchFinished: boolean;
  winnerId: string | null;
  winnerTeamId: TeamId | null;
}

export interface CrossSalvoImpactDto {
  coord: Coord;
  result: ShotResultKind;
  hitOwnerId?: string;
  shieldAbsorbed?: boolean;
  mineTriggered?: boolean;
  crateReward?: SupplyCrateReward;
  sunkShip?: SunkShipDto;
}

export interface AbilityOutcomeDto {
  casterId: string;
  abilityId: AbilityId;
  tier?: AbilityTier;
  abilityName: string;
  targetPlayerId?: string;
  coord?: Coord;
  remainingEnergy: number;
  cooldownTurns: number;
  summary: string;
  summaryKey?: string;
  summaryParams?: I18nParams;
  /** Valkyrie sonar sweep intel (Fog-of-War safe; null count if jammed by Aegis). */
  intelZone?: IntelZoneDto;
  /** Multi-cell salvo/barrage/precision strike impact list. */
  salvoImpacts?: CrossSalvoImpactDto[];
  /** Ironclad emergency repair target info. */
  repairedCoord?: Coord;
  repairedCoords?: Coord[];
  repairedShipName?: string;
  /** Ironclad reactive armor plate coordinates applied. */
  armoredCoords?: Coord[];
  /** Mirage ship relocation info (visible to caster/allies). */
  relocatedShipTemplateId?: string;
  /** Mirage decoy buoy deployed in battle. */
  decoyPlaced?: boolean;
  /** Aegis hidden mine placement confirmation. */
  minePlaced?: boolean;
  minesPlacedCount?: number;
  /** Aegis EMP energy drained from enemy(ies). */
  enemyEnergyDrained?: number;
  matchFinished?: boolean;
  winnerId?: string | null;
  winnerTeamId?: TeamId | null;
}

export type BattleLogKind =
  | 'system'
  | 'shot'
  | 'sunk'
  | 'ability'
  | 'mine'
  | 'storm'
  | 'crate'
  | 'elimination'
  | 'victory';

export interface BattleLogEntry {
  id: string;
  turn: number;
  timestamp: number;
  kind: BattleLogKind;
  actorId?: string;
  targetId?: string;
  coord?: Coord;
  result?: ShotResultKind;
  message: string;
  i18nKey?: string;
  i18nParams?: I18nParams;
}

export interface StormDamageCellDto {
  coord: Coord;
  ownerId?: string;
  sunkShip?: SunkShipDto;
}

export type BattleRealtimeEvent =
  | {
      type: 'shot_fired';
      attackerId: string;
      targetPlayerId: string;
      coord: Coord;
      result: ShotResultKind;
      hitOwnerId?: string;
      sunkShip?: SunkShipDto;
      shieldAbsorbed?: boolean;
      mineTriggered?: boolean;
      crateReward?: SupplyCrateReward;
    }
  | {
      type: 'ability_triggered';
      casterId: string;
      abilityId: AbilityId;
      abilityName: string;
      targetPlayerId?: string;
      coord?: Coord;
    }
  | {
      /** Valkyrie 3x3 sonar sweep ring animation (or jammed static when jammed === true). */
      type: 'sonar_scan';
      casterId: string;
      targetPlayerId: string;
      center: Coord;
      radius: number;
      detectedSegments: number | null;
      jammed: boolean;
    }
  | {
      /** Aegis passive jamming interference animation. */
      type: 'sonar_jammed';
      casterId: string;
      jammerPlayerId: string;
      targetPlayerId: string;
      center: Coord;
      radius: number;
    }
  | {
      /** Kraken 5-cell cross salvo volley animation. */
      type: 'cross_salvo';
      casterId: string;
      targetPlayerId: string;
      center: Coord;
      impacts: CrossSalvoImpactDto[];
    }
  | {
      /**
       * Ironclad emergency repair animation.
       * Repaired cell was already a revealed hit, so coord is visible to all participants
       * while ship details give clear visual/log repair feedback.
       */
      type: 'ship_repaired';
      playerId: string;
      boardOwnerId: string;
      coord: Coord;
      shipTemplateId?: string;
      shipName?: string;
    }
  | {
      /** Ironclad flagship shield deflection animation. */
      type: 'shield_absorbed';
      attackerId: string;
      targetPlayerId: string;
      boardOwnerId: string;
      coord: Coord;
    }
  | {
      /** Mirage evasive maneuver animation. Coords omitted for enemies (Fog-of-War safe). */
      type: 'ship_relocated';
      playerId: string;
      boardOwnerId: string;
      shipTemplateId?: string;
      fromOrigin?: Coord;
      toOrigin?: Coord;
      orientation?: Orientation;
    }
  | {
      /** Mirage decoy buoy hit event (only reveals decoy status to owner/allies or on reveal). */
      type: 'decoy_triggered';
      attackerId: string;
      boardOwnerId: string;
      coord: Coord;
      decoyOwnerId: string;
      revealedAsDecoy: boolean;
    }
  | {
      /** Aegis or map sea mine detonation animation. */
      type: 'mine_triggered';
      attackerId: string;
      boardOwnerId: string;
      coord: Coord;
      energyDrained: number;
      bonusTurnCancelled: boolean;
      mineOwnerId?: string;
    }
  | {
      /** Valkyrie passive auto-reveal around a newly sunk ship. */
      type: 'neighbors_revealed';
      attackerId: string;
      boardOwnerId: string;
      sunkShipTemplateId: string;
      revealedCoords: Coord[];
    }
  | {
      /** Battle Royale / Custom storm zone shrink and round damage animation. */
      type: 'storm_updated';
      boardOwnerId: string;
      storm: StormState;
      damagedCells: StormDamageCellDto[];
    }
  | {
      /** Supply crate spawned on board. */
      type: 'crate_spawned';
      boardOwnerId: string;
      crate: SupplyCrateDto;
    }
  | {
      /** Supply crate collected animation. */
      type: 'crate_collected';
      collectorId: string;
      boardOwnerId: string;
      coord: Coord;
      reward: SupplyCrateReward;
      amount: number;
    }
  | {
      /** Optional turn timer expired. */
      type: 'turn_timeout';
      playerId: string;
      nextTurnPlayerId: string | null;
    }
  | {
      /** Player fleet fully destroyed in multi-player / Battle Royale / 2v2 mode. */
      type: 'player_eliminated';
      playerId: string;
      eliminatedByPlayerId?: string;
    }
  | {
      /** 2v2 transition: a player eliminated their duel opponent and now flanks the last surviving enemy. */
      type: 'flank_attack_unlocked';
      flankingPlayerId: string;
      teammateId: string;
      targetPlayerId: string;
      flankingTeamId: TeamId;
    }
  | {
      type: 'match_finished';
      winnerId: string | null;
      winnerTeamId: TeamId | null;
      reason: VictoryReason;
    };

export type VictoryReason =
  | 'fleet_destroyed'
  | 'opponent_forfeit'
  | 'last_standing'
  | 'team_victory';

export interface PlayerMatchStatsDto {
  playerId: string;
  playerName: string;
  isBot?: boolean;
  teamId: TeamId | null;
  shotsFired: number;
  hits: number;
  misses: number;
  accuracyPercent: number;
  shipsLost: number;
  shipsSunk: number;
  longestHitStreak: number;
  abilitiesUsed: number;
  minesTriggered: number;
  cratesCollected: number;
}
