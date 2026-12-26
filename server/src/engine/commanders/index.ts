import { DEFAULT_COMMANDER_ID, type CommanderId } from '@schiffe/shared';
import type { ServerCommanderDefinition } from './CommanderTypes.js';
import {
  AegisCommander,
  IroncladCommander,
  KrakenCommander,
  MirageCommander,
  ValkyrieCommander
} from './Commanders.js';

const COMMANDERS = new Map<CommanderId, ServerCommanderDefinition>([
  [IroncladCommander.id, IroncladCommander],
  [ValkyrieCommander.id, ValkyrieCommander],
  [KrakenCommander.id, KrakenCommander],
  [MirageCommander.id, MirageCommander],
  [AegisCommander.id, AegisCommander]
]);

export function getCommanderDefinition(commanderId: string): ServerCommanderDefinition {
  return COMMANDERS.get(commanderId as CommanderId) ?? COMMANDERS.get(DEFAULT_COMMANDER_ID)!;
}

export function hasCommanderDefinition(commanderId: string): commanderId is CommanderId {
  return COMMANDERS.has(commanderId as CommanderId);
}

export {
  AegisCommander,
  IroncladCommander,
  KrakenCommander,
  MirageCommander,
  ValkyrieCommander
};
export type { ServerCommanderDefinition };
