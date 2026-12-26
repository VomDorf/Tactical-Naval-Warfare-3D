import type { GameModeId } from '@schiffe/shared';
import { BattleRoyaleMode } from './BattleRoyaleMode.js';
import { Classic1v1Mode } from './Classic1v1Mode.js';
import { CustomMode } from './CustomMode.js';
import type { GameModeStrategy } from './GameModeStrategy.js';
import { Team2v2Mode } from './Team2v2Mode.js';

const classic1v1 = new Classic1v1Mode();
const team2v2 = new Team2v2Mode();
const battleRoyale = new BattleRoyaleMode();
const custom = new CustomMode();

const MODE_STRATEGIES = new Map<GameModeId, GameModeStrategy>([
  ['classic_1v1', classic1v1],
  ['team_2v2', team2v2],
  ['battle_royale', battleRoyale],
  ['custom', custom]
]);

export function getGameModeStrategy(modeId: GameModeId): GameModeStrategy {
  return MODE_STRATEGIES.get(modeId) ?? classic1v1;
}

export { BattleRoyaleMode, Classic1v1Mode, CustomMode, Team2v2Mode };
export type { GameModeStrategy };
