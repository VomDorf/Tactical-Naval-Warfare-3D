import {
  DEFAULT_TEAM_2V2_CONFIG,
  validateFleetPlacement,
  type BattleRealtimeEvent,
  type DeploymentZoneDto,
  type GameModeConfig,
  type PlacementExtraOptions,
  type PlacementValidationResult,
  type ShipPlacementInput,
  type ShipTemplate,
  type ShotOutcomeDto,
  type Team2v2PairingDto,
  type Team2v2Phase,
  type Team2v2StateDto,
  type TeamId,
  type TerrainState
} from '@schiffe/shared';
import type { InternalRoomState } from '../InternalState.js';
import { appendBattleLog } from '../impactResolver.js';
import {
  normalizeCommanderAndThemeOverrides,
  type GameModeStrategy,
  type VictoryEvaluation
} from './GameModeStrategy.js';
import { isPlayerFleetEliminated, processStormAndCratesRoundTick } from './stormAndCrates.js';
import { generateIslands } from './terrainGenerator.js';

function isPlayerAliveInMatch(state: InternalRoomState, playerId: string): boolean {
  const p = state.players.get(playerId);
  if (!p || p.eliminated) return false;
  if (state.phase === 'BATTLE' || state.phase === 'FINISHED') {
    return !isPlayerFleetEliminated(state, playerId);
  }
  return true;
}

/**
 * Builds deterministic opposite duel pairings for 2v2:
 * - Lane 1: Alpha[0] <-> Bravo[0]
 * - Lane 2: Alpha[1] <-> Bravo[1]
 */
export function buildTeam2v2Pairings(state: InternalRoomState): Team2v2PairingDto[] {
  const alpha: string[] = [];
  const bravo: string[] = [];
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p) continue;
    if (p.teamId === 'alpha') alpha.push(pid);
    else if (p.teamId === 'bravo') bravo.push(pid);
  }
  const pairings: Team2v2PairingDto[] = [];
  const count = Math.min(2, alpha.length, bravo.length);
  for (let i = 0; i < count; i += 1) {
    pairings.push({
      alphaPlayerId: alpha[i]!,
      bravoPlayerId: bravo[i]!,
      lane: (i + 1) as 1 | 2
    });
  }
  return pairings;
}

/**
 * Computes the live 2v2 state machine snapshot:
 * - 'duels_1v1' (2v2): each player may strictly target only their paired opponent.
 * - 'flank_2v1' (2v1): both members of the full team target the lone survivor;
 *   the lone survivor may freely target either opposing player.
 * - 'final_1v1' (1v1): the remaining two players target each other.
 */
export function computeTeam2v2State(state: InternalRoomState): Team2v2StateDto {
  const pairings =
    state.team2v2Pairings.length > 0 ? state.team2v2Pairings : buildTeam2v2Pairings(state);

  const aliveAlpha: string[] = [];
  const aliveBravo: string[] = [];
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p || !isPlayerAliveInMatch(state, pid)) continue;
    if (p.teamId === 'alpha') aliveAlpha.push(pid);
    else if (p.teamId === 'bravo') aliveBravo.push(pid);
  }

  let phase: Team2v2Phase = 'duels_1v1';
  let loneSurvivorId: string | null = null;
  let flankingPlayerIds: string[] = [];

  if (aliveAlpha.length === 2 && aliveBravo.length === 2) {
    phase = 'duels_1v1';
  } else if (aliveAlpha.length === 2 && aliveBravo.length === 1) {
    phase = 'flank_2v1';
    loneSurvivorId = aliveBravo[0]!;
    flankingPlayerIds = [...aliveAlpha];
  } else if (aliveBravo.length === 2 && aliveAlpha.length === 1) {
    phase = 'flank_2v1';
    loneSurvivorId = aliveAlpha[0]!;
    flankingPlayerIds = [...aliveBravo];
  } else {
    phase = 'final_1v1';
  }

  const pairedOpponent = new Map<string, string>();
  for (const pair of pairings) {
    pairedOpponent.set(pair.alphaPlayerId, pair.bravoPlayerId);
    pairedOpponent.set(pair.bravoPlayerId, pair.alphaPlayerId);
  }

  const validTargetsByPlayer: Record<string, string[]> = {};
  for (const pid of state.playerOrder) {
    const p = state.players.get(pid);
    if (!p || !isPlayerAliveInMatch(state, pid)) {
      validTargetsByPlayer[pid] = [];
      continue;
    }

    const aliveEnemies = p.teamId === 'alpha' ? aliveBravo : aliveAlpha;
    if (phase === 'duels_1v1') {
      const direct = pairedOpponent.get(pid);
      validTargetsByPlayer[pid] =
        direct && aliveEnemies.includes(direct) ? [direct] : [...aliveEnemies];
    } else {
      // In 'flank_2v1' (both attackers -> [loneSurvivor], loneSurvivor -> [A1, A2])
      // and 'final_1v1' (each -> [other]), all alive enemies are valid targets.
      validTargetsByPlayer[pid] = [...aliveEnemies];
    }
  }

  return {
    phase,
    pairings: pairings.map((p) => ({ ...p })),
    validTargetsByPlayer,
    loneSurvivorId,
    flankingPlayerIds
  };
}

/**
 * Checks whether a 2v2 match has just transitioned from 2v2 ('duels_1v1') into
 * 2v1 ('flank_2v1') and emits the authoritative flank event & battle log banner once.
 */
export function evaluateTeam2v2FlankTransition(
  state: InternalRoomState,
  events: BattleRealtimeEvent[]
): void {
  if (state.modeConfig.modeId !== 'team_2v2' || state.flankUnlockedEmitted) {
    return;
  }
  const t2 = computeTeam2v2State(state);
  if (t2.phase !== 'flank_2v1' || !t2.loneSurvivorId || t2.flankingPlayerIds.length !== 2) {
    return;
  }

  const targetPlayer = state.players.get(t2.loneSurvivorId);
  if (!targetPlayer) return;

  // Identify which of the two surviving teammates just eliminated their direct opponent
  const pairOfTarget = t2.pairings.find(
    (pair) =>
      pair.alphaPlayerId === t2.loneSurvivorId || pair.bravoPlayerId === t2.loneSurvivorId
  );
  const originalDuelistId = pairOfTarget
    ? pairOfTarget.alphaPlayerId === t2.loneSurvivorId
      ? pairOfTarget.bravoPlayerId
      : pairOfTarget.alphaPlayerId
    : t2.flankingPlayerIds[0]!;

  const flankingPlayerId =
    t2.flankingPlayerIds.find((id) => id !== originalDuelistId) ?? t2.flankingPlayerIds[0]!;
  const teammateId =
    t2.flankingPlayerIds.find((id) => id !== flankingPlayerId) ?? t2.flankingPlayerIds[1]!;

  const flankingPlayer = state.players.get(flankingPlayerId);
  const flankingTeamId = flankingPlayer?.teamId ?? 'alpha';

  state.flankUnlockedEmitted = true;

  events.push({
    type: 'flank_attack_unlocked',
    flankingPlayerId,
    teammateId,
    targetPlayerId: targetPlayer.id,
    flankingTeamId
  });

  appendBattleLog(state, {
    kind: 'system',
    actorId: flankingPlayerId,
    targetId: targetPlayer.id,
    message: `Flankenangriff! ${flankingPlayer?.name ?? flankingPlayerId} unterstützt jetzt gegen ${targetPlayer.name}!`
  });
}

export class Team2v2Mode implements GameModeStrategy {
  public readonly modeId = 'team_2v2' as const;

  public createConfig(overrides?: Partial<GameModeConfig>): GameModeConfig {
    const cmdTheme = normalizeCommanderAndThemeOverrides(DEFAULT_TEAM_2V2_CONFIG, overrides);
    return {
      ...DEFAULT_TEAM_2V2_CONFIG,
      ...overrides,
      ...cmdTheme,
      modeId: 'team_2v2',
      minPlayers: 4,
      maxPlayers: 4,
      teamsEnabled: true,
      sharedBoard: false,
      storm: overrides?.storm
        ? { ...DEFAULT_TEAM_2V2_CONFIG.storm, ...overrides.storm }
        : { ...DEFAULT_TEAM_2V2_CONFIG.storm },
      fleet: overrides?.fleet ? [...overrides.fleet] : [...DEFAULT_TEAM_2V2_CONFIG.fleet]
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

  /**
   * Interleaves teams cleanly: alpha[0] -> bravo[0] -> alpha[1] -> bravo[1].
   */
  public buildTurnOrder(state: InternalRoomState): string[] {
    const alpha: string[] = [];
    const bravo: string[] = [];
    const unassigned: string[] = [];

    for (const pid of state.playerOrder) {
      const p = state.players.get(pid);
      if (!p) continue;
      if (p.teamId === 'alpha') alpha.push(pid);
      else if (p.teamId === 'bravo') bravo.push(pid);
      else unassigned.push(pid);
    }

    const order: string[] = [];
    const maxLen = Math.max(alpha.length, bravo.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (alpha[i]) order.push(alpha[i]!);
      if (bravo[i]) order.push(bravo[i]!);
    }
    order.push(...unassigned);
    return order;
  }

  public getValidTargets(state: InternalRoomState, attackerId: string): string[] {
    const t2 = computeTeam2v2State(state);
    return t2.validTargetsByPlayer[attackerId] ?? [];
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
    const aliveTeams = new Map<TeamId, string[]>();
    for (const pid of state.playerOrder) {
      const p = state.players.get(pid);
      if (!p || !p.teamId || p.eliminated || isPlayerFleetEliminated(state, pid)) {
        continue;
      }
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
}
