import {
  DEFAULT_BATTLE_ROYALE_CONFIG,
  DEFAULT_BATTLE_ROYALE_DENSITY,
  SHARED_ARENA_BOARD_ID,
  computeBattleRoyaleBoardSize,
  validateFleetPlacement,
  type BattleRealtimeEvent,
  type BattleRoyaleDensity,
  type DeploymentZoneDto,
  type GameModeConfig,
  type PlacementExtraOptions,
  type PlacementValidationResult,
  type ShipPlacementInput,
  type ShipTemplate,
  type ShotOutcomeDto,
  type TerrainState
} from '@schiffe/shared';
import type { InternalRoomState } from '../InternalState.js';
import {
  normalizeCommanderAndThemeOverrides,
  type GameModeStrategy,
  type VictoryEvaluation
} from './GameModeStrategy.js';
import {
  createInitialStormState,
  isPlayerFleetEliminated,
  processStormAndCratesRoundTick
} from './stormAndCrates.js';
import { generateIslands } from './terrainGenerator.js';

export class BattleRoyaleMode implements GameModeStrategy {
  public readonly modeId = 'battle_royale' as const;

  public createConfig(overrides?: Partial<GameModeConfig>): GameModeConfig {
    const maxPlayers = Math.max(
      3,
      Math.min(6, overrides?.maxPlayers ?? DEFAULT_BATTLE_ROYALE_CONFIG.maxPlayers)
    );
    const brDensity: BattleRoyaleDensity =
      overrides?.brDensity === 'spacious'
        ? 'spacious'
        : overrides?.brDensity === 'compact'
          ? 'compact'
          : DEFAULT_BATTLE_ROYALE_DENSITY;
    const boardSize = computeBattleRoyaleBoardSize(maxPlayers, brDensity);
    const defaultIslandRatio = brDensity === 'spacious' ? 0.035 : 0.05;
    const islandRatio =
      typeof overrides?.islandRatio === 'number'
        ? Math.max(0, Math.min(0.18, overrides.islandRatio))
        : defaultIslandRatio;
    const cmdTheme = normalizeCommanderAndThemeOverrides(DEFAULT_BATTLE_ROYALE_CONFIG, overrides);

    return {
      ...DEFAULT_BATTLE_ROYALE_CONFIG,
      ...overrides,
      ...cmdTheme,
      modeId: 'battle_royale',
      brDensity,
      boardWidth: boardSize,
      boardHeight: boardSize,
      islandRatio,
      minPlayers: 3,
      maxPlayers,
      teamsEnabled: false,
      sharedBoard: true,
      storm: overrides?.storm
        ? { ...DEFAULT_BATTLE_ROYALE_CONFIG.storm, ...overrides.storm }
        : { ...DEFAULT_BATTLE_ROYALE_CONFIG.storm },
      fleet: overrides?.fleet ? [...overrides.fleet] : [...DEFAULT_BATTLE_ROYALE_CONFIG.fleet]
    };
  }

  public generateTerrain(
    config: GameModeConfig,
    rng: () => number = Math.random,
    deploymentZones?: ReadonlyArray<DeploymentZoneDto>
  ): TerrainState {
    const islands = generateIslands(
      config.boardWidth,
      config.boardHeight,
      config.islandRatio,
      rng,
      deploymentZones
    );
    return {
      islands,
      ...(config.storm.enabled
        ? {
            storm: createInitialStormState(config.boardWidth, config.boardHeight, config.storm, rng)
          }
        : {})
    };
  }

  public validatePlacement(
    placements: ReadonlyArray<ShipPlacementInput>,
    terrain: TerrainState,
    config: GameModeConfig,
    fleetOverride?: ReadonlyArray<ShipTemplate>,
    extra?: PlacementExtraOptions
  ): PlacementValidationResult {
    return validateFleetPlacement(placements, fleetOverride ?? config.fleet, terrain, config, extra);
  }

  public buildTurnOrder(state: InternalRoomState): string[] {
    return [...state.playerOrder];
  }

  public getValidTargets(state: InternalRoomState, attackerId: string): string[] {
    if (state.modeConfig.sharedBoard) {
      return state.boards.has(SHARED_ARENA_BOARD_ID) ? [SHARED_ARENA_BOARD_ID] : [];
    }
    return state.playerOrder.filter((pid) => {
      if (pid === attackerId) return false;
      const p = state.players.get(pid);
      return p && !p.eliminated && !isPlayerFleetEliminated(state, pid);
    });
  }

  public resolveNextTurn(
    state: InternalRoomState,
    lastShot: Pick<ShotOutcomeDto, 'attackerId' | 'result'>
  ): { nextPlayerId: string; bonusTurnGranted: boolean; roundAdvanced: boolean } {
    const order = state.turnOrder.length > 0 ? state.turnOrder : state.playerOrder;
    const aliveOrder = order.filter((pid) => {
      const p = state.players.get(pid);
      return p && !p.eliminated && !isPlayerFleetEliminated(state, pid);
    });

    if (aliveOrder.length === 0) {
      return {
        nextPlayerId: lastShot.attackerId,
        bonusTurnGranted: false,
        roundAdvanced: false
      };
    }

    const fullIdx = order.indexOf(lastShot.attackerId);
    let nextPlayerId = aliveOrder[0]!;
    if (fullIdx >= 0) {
      for (let offset = 1; offset <= order.length; offset += 1) {
        const candidate = order[(fullIdx + offset) % order.length]!;
        if (aliveOrder.includes(candidate)) {
          nextPlayerId = candidate;
          break;
        }
      }
    }

    const roundAdvanced = nextPlayerId === aliveOrder[0];
    return {
      nextPlayerId,
      bonusTurnGranted: false,
      roundAdvanced
    };
  }

  public onRoundCompleted(
    state: InternalRoomState,
    rng: () => number = Math.random
  ): BattleRealtimeEvent[] {
    return processStormAndCratesRoundTick(state, rng);
  }

  public evaluateVictory(state: InternalRoomState): VictoryEvaluation | null {
    const alivePlayers = state.playerOrder.filter((pid) => {
      const p = state.players.get(pid);
      return p && !p.eliminated && !isPlayerFleetEliminated(state, pid);
    });

    if (state.playerOrder.length >= 2 && alivePlayers.length === 1) {
      return {
        winnerId: alivePlayers[0]!,
        winnerTeamId: null,
        reason: 'last_standing'
      };
    }

    if (state.playerOrder.length >= 2 && alivePlayers.length === 0) {
      return {
        winnerId: null,
        winnerTeamId: null,
        reason: 'last_standing'
      };
    }

    return null;
  }
}
