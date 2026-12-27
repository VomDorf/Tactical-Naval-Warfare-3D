import type {
  AbilityCastPayload,
  BattleRealtimeEvent,
  CommanderAbilityMetadata,
  CommanderMetadata,
  Coord,
  CrossSalvoImpactDto,
  ErrorCode,
  I18nParams,
  IntelZoneDto,
  ShotResultKind
} from '@schiffe/shared';
import type { InternalPlayerState, InternalRoomState } from '../InternalState.js';

export interface CommanderHookContext {
  room: InternalRoomState;
  player: InternalPlayerState;
  grantEnergy: (amount: number) => void;
}

export interface CommanderShotHookContext extends CommanderHookContext {
  targetPlayerId: string;
  coord: Coord;
  result: ShotResultKind;
}

export interface CommanderSinkHookContext extends CommanderHookContext {
  targetPlayerId: string;
  shipTemplateId: string;
}

export interface AbilityExecutionResult {
  ok: boolean;
  errorCode?: ErrorCode;
  errorMessage?: string;
  errorKey?: string;
  errorParams?: I18nParams;
  publicLogMessage?: string;
  publicLogKey?: string;
  publicLogParams?: I18nParams;
  casterSummary?: string;
  casterSummaryKey?: string;
  casterSummaryParams?: I18nParams;
  intelZone?: IntelZoneDto;
  salvoImpacts?: CrossSalvoImpactDto[];
  repairedCoord?: Coord;
  repairedCoords?: Coord[];
  armoredCoords?: Coord[];
  relocatedShipTemplateId?: string;
  decoyPlaced?: boolean;
  minePlaced?: boolean;
  minesPlacedCount?: number;
  enemyEnergyDrained?: number;
  extraEvents?: BattleRealtimeEvent[];
}

export interface ServerCommanderDefinition extends CommanderMetadata {
  passiveHooks: {
    onMatchStart?: (ctx: CommanderHookContext) => void;
    onTurnStart?: (ctx: CommanderHookContext) => void;
    onShotResolved?: (ctx: CommanderShotHookContext) => void;
    onShipSunk?: (ctx: CommanderSinkHookContext) => void;
  };
  executeActiveAbility: (
    ctx: CommanderHookContext,
    input: AbilityCastPayload,
    abilityMeta: CommanderAbilityMetadata
  ) => AbilityExecutionResult;
}
