import {
  DEFAULT_CUSTOM_CONFIG,
  MAX_BOARD_SIZE,
  MIN_BOARD_SIZE,
  SHARED_ARENA_BOARD_ID,
  validateFleetPlacement,
  type BattleRealtimeEvent,
  type DeploymentZoneDto,
  type GameModeConfig,
  type PlacementExtraOptions,
  type PlacementValidationResult,
  type ShipPlacementInput,
  type ShipTemplate,
  type ShotOutcomeDto,
  type TeamId,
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

export class CustomMode implements GameModeStrategy {
  public readonly modeId = 'custom' as const;

  public createConfig(overrides?: Partial<GameModeConfig>): GameModeConfig {
    const boardWidth = Math.max(
      MIN_BOARD_SIZE,
      Math.min(MAX_BOARD_SIZE, Math.round(overrides?.boardWidth ?? DEFAULT_CUSTOM_CONFIG.boardWidth))
    );
    const boardHeight = Math.max(
      MIN_BOARD_SIZE,
      Math.min(
        MAX_BOARD_SIZE,
        Math.round(overrides?.boardHeight ?? overrides?.boardWidth ?? DEFAULT_CUSTOM_CONFIG.boardHeight)
      )
    );
    const maxPlayers = Math.max(
      2,
      Math.min(6, Math.round(overrides?.maxPlayers ?? DEFAULT_CUSTOM_CONFIG.maxPlayers))
    );
    const teamsEnabled = Boolean(overrides?.teamsEnabled && maxPlayers === 4);
    const sharedBoard = Boolean(
      overrides?.sharedBoard ?? (maxPlayers > 2 && !teamsEnabled && boardWidth >= 16)
    );
    const islandRatio = Math.max(
      0,
      Math.min(0.18, overrides?.islandRatio ?? DEFAULT_CUSTOM_CONFIG.islandRatio)
    );
    const turnTimerSeconds = Math.max(
      0,
      Math.min(180, Math.round(overrides?.turnTimerSeconds ?? DEFAULT_CUSTOM_CONFIG.turnTimerSeconds))
    );
    const cmdTheme = normalizeCommanderAndThemeOverrides(DEFAULT_CUSTOM_CONFIG, overrides);

    const storm = {
      ...DEFAULT_CUSTOM_CONFIG.storm,
      ...(overrides?.storm ?? {})
    };
    if (storm.enabled && storm.shrinkEveryRounds <= 0) {
      storm.shrinkEveryRounds = 3;
    }
    if (storm.enabled && storm.damagePerTick <= 0) {
      storm.damagePerTick = 1;
    }

    return {
      ...DEFAULT_CUSTOM_CONFIG,
      ...overrides,
      ...cmdTheme,
      modeId: 'custom',
      boardWidth,
      boardHeight,
      minPlayers: teamsEnabled ? 4 : 2,
      maxPlayers,
      teamsEnabled,
      sharedBoard,
      islandRatio,
      turnTimerSeconds,
      storm,
      fleet: overrides?.fleet ? [...overrides.fleet] : [...DEFAULT_CUSTOM_CONFIG.fleet]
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
    if (!state.modeConfig.teamsEnabled) {
      return [...state.playerOrder];
    }
    const alpha = state.playerOrder.filter((id) => state.players.get(id)?.teamId === 'alpha');
    const bravo = state.playerOrder.filter((id) => state.players.get(id)?.teamId === 'bravo');
    const order: string[] = [];
    const maxLen = Math.max(alpha.length, bravo.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (alpha[i]) order.push(alpha[i]!);
      if (bravo[i]) order.push(bravo[i]!);
    }
    for (const id of state.playerOrder) {
      if (!order.includes(id)) order.push(id);
    }
    return order;
  }

  public getValidTargets(state: InternalRoomState, attackerId: string): string[] {
    if (state.modeConfig.sharedBoard) {
      return state.boards.has(SHARED_ARENA_BOARD_ID) ? [SHARED_ARENA_BOARD_ID] : [];
    }
    const attacker = state.players.get(attackerId);
    return state.playerOrder.filter((pid) => {
      if (pid === attackerId) return false;
      const target = state.players.get(pid);
      if (!target || target.eliminated) return false;
      if (state.modeConfig.teamsEnabled && attacker?.teamId && target.teamId === attacker.teamId) {
        return false;
      }
      return !isPlayerFleetEliminated(state, pid);
    });
  }

  public resolveNextTurn(
    state: InternalRoomState,
    lastShot: Pick<ShotOutcomeDto, 'attackerId' | 'result'>
  ): { nextPlayerId: string; bonusTurnGranted: boolean; roundAdvanced: boolean } {
    const order = state.turnOrder.length > 0 ? state.turnOrder : this.buildTurnOrder(state);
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
    if (state.modeConfig.storm.enabled || state.modeConfig.supplyCratesEnabled) {
      return processStormAndCratesRoundTick(state, rng);
    }
    return [];
  }

  public evaluateVictory(state: InternalRoomState): VictoryEvaluation | null {
    if (state.modeConfig.teamsEnabled) {
      const aliveTeams = new Map<TeamId, string[]>();
      for (const pid of state.playerOrder) {
        const p = state.players.get(pid);
        if (!p || !p.teamId || p.eliminated || isPlayerFleetEliminated(state, pid)) continue;
        const list = aliveTeams.get(p.teamId) ?? [];
        list.push(pid);
        aliveTeams.set(p.teamId, list);
      }
      if (aliveTeams.size === 1) {
        const [winnerTeamId, members] = Array.from(aliveTeams.entries())[0]!;
        return {
          winnerId: members[0] ?? null,
          winnerTeamId,
          reason: 'team_victory'
        };
      }
      return null;
    }

    const alivePlayers = state.playerOrder.filter((pid) => {
      const p = state.players.get(pid);
      return p && !p.eliminated && !isPlayerFleetEliminated(state, pid);
    });

    if (state.playerOrder.length >= 2 && alivePlayers.length === 1) {
      return {
        winnerId: alivePlayers[0]!,
        winnerTeamId: null,
        reason: state.playerOrder.length > 2 ? 'last_standing' : 'fleet_destroyed'
      };
    }

    return null;
  }
}
