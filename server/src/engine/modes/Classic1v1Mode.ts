import {
  DEFAULT_CLASSIC_CONFIG,
  validateFleetPlacement,
  type BattleRealtimeEvent,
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
import { isPlayerFleetEliminated, processStormAndCratesRoundTick } from './stormAndCrates.js';
import { generateIslands } from './terrainGenerator.js';

export class Classic1v1Mode implements GameModeStrategy {
  public readonly modeId = 'classic_1v1' as const;

  public createConfig(overrides?: Partial<GameModeConfig>): GameModeConfig {
    const cmdTheme = normalizeCommanderAndThemeOverrides(DEFAULT_CLASSIC_CONFIG, overrides);
    return {
      ...DEFAULT_CLASSIC_CONFIG,
      ...overrides,
      ...cmdTheme,
      modeId: 'classic_1v1',
      minPlayers: 2,
      maxPlayers: 2,
      teamsEnabled: false,
      sharedBoard: false,
      storm: overrides?.storm
        ? { ...DEFAULT_CLASSIC_CONFIG.storm, ...overrides.storm }
        : { ...DEFAULT_CLASSIC_CONFIG.storm },
      fleet: overrides?.fleet ? [...overrides.fleet] : [...DEFAULT_CLASSIC_CONFIG.fleet]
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
            storm: {
              minX: 0,
              minY: 0,
              maxX: config.boardWidth - 1,
              maxY: config.boardHeight - 1,
              nextShrinkInRounds: Math.max(1, config.storm.shrinkEveryRounds || 3),
              shrinkCount: 0
            }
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
    return state.playerOrder.filter((pid) => {
      if (pid === attackerId) {
        return false;
      }
      const p = state.players.get(pid);
      if (!p || p.eliminated) {
        return false;
      }
      return !isPlayerFleetEliminated(state, pid);
    });
  }

  public resolveNextTurn(
    state: InternalRoomState,
    lastShot: Pick<ShotOutcomeDto, 'attackerId' | 'result'>
  ): { nextPlayerId: string; bonusTurnGranted: boolean; roundAdvanced: boolean } {
    const order = state.turnOrder.length > 0 ? state.turnOrder : state.playerOrder;
    const alivePlayers = order.filter((pid) => {
      const p = state.players.get(pid);
      return p && !p.eliminated && !isPlayerFleetEliminated(state, pid);
    });

    if (alivePlayers.length === 0) {
      return {
        nextPlayerId: lastShot.attackerId,
        bonusTurnGranted: false,
        roundAdvanced: false
      };
    }

    const currentIdx = alivePlayers.indexOf(lastShot.attackerId);
    const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % alivePlayers.length : 0;
    const nextPlayerId = alivePlayers[nextIdx]!;
    const roundAdvanced = nextPlayerId === alivePlayers[0];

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
    if (state.modeConfig.storm.enabled || state.modeConfig.supplyCratesEnabled) {
      return processStormAndCratesRoundTick(state, rng);
    }
    return [];
  }

  public evaluateVictory(state: InternalRoomState): VictoryEvaluation | null {
    const playersAlive = state.playerOrder.filter((pid) => {
      const p = state.players.get(pid);
      return p && !p.eliminated && !isPlayerFleetEliminated(state, pid);
    });

    if (state.playerOrder.length >= 2 && playersAlive.length === 1) {
      return {
        winnerId: playersAlive[0]!,
        winnerTeamId: null,
        reason: 'fleet_destroyed'
      };
    }

    return null;
  }
}
