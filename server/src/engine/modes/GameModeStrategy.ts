import {
  ARENA_THEME_IDS,
  DEFAULT_ARENA_THEME,
  type ArenaThemeId,
  type BattleRealtimeEvent,
  type DeploymentZoneDto,
  type GameModeConfig,
  type GameModeId,
  type PlacementExtraOptions,
  type PlacementValidationResult,
  type ShipPlacementInput,
  type ShipTemplate,
  type ShotOutcomeDto,
  type TeamId,
  type TerrainState,
  type VictoryReason
} from '@schiffe/shared';
import type { InternalRoomState } from '../InternalState.js';

export interface VictoryEvaluation {
  winnerId: string | null;
  winnerTeamId: TeamId | null;
  reason: VictoryReason;
}

export function normalizeCommanderAndThemeOverrides(
  defaults: GameModeConfig,
  overrides?: Partial<GameModeConfig>
): Pick<
  GameModeConfig,
  'allowCommanders' | 'commanderAbilitiesEnabled' | 'commanderShapesEnabled' | 'arenaTheme'
> {
  const hasExplicitAbilities = typeof overrides?.commanderAbilitiesEnabled === 'boolean';
  const hasExplicitShapes = typeof overrides?.commanderShapesEnabled === 'boolean';

  let commanderAbilitiesEnabled = defaults.commanderAbilitiesEnabled;
  let commanderShapesEnabled = defaults.commanderShapesEnabled;

  if (hasExplicitAbilities || hasExplicitShapes) {
    commanderAbilitiesEnabled = hasExplicitAbilities
      ? Boolean(overrides!.commanderAbilitiesEnabled)
      : defaults.commanderAbilitiesEnabled;
    commanderShapesEnabled = hasExplicitShapes
      ? Boolean(overrides!.commanderShapesEnabled)
      : defaults.commanderShapesEnabled;
  } else if (typeof overrides?.allowCommanders === 'boolean') {
    commanderAbilitiesEnabled = overrides.allowCommanders;
    commanderShapesEnabled = overrides.allowCommanders ? defaults.commanderShapesEnabled : false;
  }

  const allowCommanders = commanderAbilitiesEnabled || commanderShapesEnabled;

  const rawTheme = overrides?.arenaTheme ?? defaults.arenaTheme;
  const arenaTheme: ArenaThemeId = ARENA_THEME_IDS.includes(rawTheme)
    ? rawTheme
    : DEFAULT_ARENA_THEME;

  return {
    allowCommanders,
    commanderAbilitiesEnabled,
    commanderShapesEnabled,
    arenaTheme
  };
}

export interface GameModeStrategy {
  readonly modeId: GameModeId;
  createConfig(overrides?: Partial<GameModeConfig>): GameModeConfig;
  generateTerrain(
    config: GameModeConfig,
    rng?: () => number,
    deploymentZones?: ReadonlyArray<DeploymentZoneDto>
  ): TerrainState;
  validatePlacement(
    placements: ReadonlyArray<ShipPlacementInput>,
    terrain: TerrainState,
    config: GameModeConfig,
    fleetOverride?: ReadonlyArray<ShipTemplate>,
    extra?: PlacementExtraOptions
  ): PlacementValidationResult;
  buildTurnOrder(state: InternalRoomState): string[];
  getValidTargets(state: InternalRoomState, attackerId: string): string[];
  resolveNextTurn(
    state: InternalRoomState,
    lastShot: Pick<ShotOutcomeDto, 'attackerId' | 'result'>
  ): { nextPlayerId: string; bonusTurnGranted: boolean; roundAdvanced: boolean };
  onRoundCompleted(state: InternalRoomState, rng?: () => number): BattleRealtimeEvent[];
  evaluateVictory(state: InternalRoomState): VictoryEvaluation | null;
}
