import {
  coordKey,
  type BattleRealtimeEvent,
  type Coord,
  type StormBounds,
  type StormDamageCellDto,
  type StormState,
  type StormZoneConfig,
  type SunkShipDto
} from '@schiffe/shared';
import type { InternalPlacedShip, InternalPlayerBoard, InternalRoomState } from '../InternalState.js';
import { generateSupplyCrates } from './terrainGenerator.js';

function toSunkShipDto(ship: InternalPlacedShip): SunkShipDto {
  return {
    templateId: ship.templateId,
    shipClass: ship.shipClass,
    name: ship.name,
    length: ship.length,
    isFlagship: ship.isFlagship,
    origin: { ...ship.origin },
    orientation: ship.orientation,
    cells: ship.cells.map((c) => ({ ...c })),
    ownerId: ship.ownerId
  };
}

export function isInsideStormSafeZone(x: number, y: number, storm: StormState): boolean {
  return x >= storm.minX && x <= storm.maxX && y >= storm.minY && y <= storm.maxY;
}

/**
 * Computes the next safe-zone bounds by contracting up to 2 cells per axis
 * toward `targetCenter`, stopping once an axis reaches 4 cells wide.
 * Because `targetCenter` is randomized in the inner arena, no corner is
 * systematically disadvantaged across matches.
 */
export function computeNextStormBounds(storm: StormState): StormBounds {
  const targetX = storm.targetCenter?.x ?? Math.floor((storm.minX + storm.maxX) / 2);
  const targetY = storm.targetCenter?.y ?? Math.floor((storm.minY + storm.maxY) / 2);

  const shrinkAxis = (minVal: number, maxVal: number, target: number): [number, number] => {
    let lo = minVal;
    let hi = maxVal;
    const span = hi - lo + 1;
    let steps = Math.min(2, Math.max(0, span - 4));
    while (steps > 0) {
      const distLo = target - lo;
      const distHi = hi - target;
      if (distLo > distHi) {
        lo += 1;
        steps -= 1;
      } else if (distHi > distLo) {
        hi -= 1;
        steps -= 1;
      } else if (steps >= 2) {
        lo += 1;
        hi -= 1;
        steps -= 2;
      } else {
        lo += 1;
        steps -= 1;
      }
    }
    return [lo, hi];
  };

  const [minX, maxX] = shrinkAxis(storm.minX, storm.maxX, targetX);
  const [minY, maxY] = shrinkAxis(storm.minY, storm.maxY, targetY);
  return { minX, minY, maxX, maxY };
}

/**
 * Creates the initial storm state with a fair grace period and a randomized
 * inner target center kept safely away from all outer edges.
 */
export function createInitialStormState(
  width: number,
  height: number,
  stormCfg: StormZoneConfig,
  rng: () => number = Math.random
): StormState {
  const marginX = Math.max(2, Math.floor(width * 0.25));
  const marginY = Math.max(2, Math.floor(height * 0.25));
  const innerMinX = Math.min(marginX, Math.floor(width / 2));
  const innerMaxX = Math.max(innerMinX, width - 1 - marginX);
  const innerMinY = Math.min(marginY, Math.floor(height / 2));
  const innerMaxY = Math.max(innerMinY, height - 1 - marginY);

  const targetCenter: Coord = {
    x: innerMinX + Math.floor(rng() * (innerMaxX - innerMinX + 1)),
    y: innerMinY + Math.floor(rng() * (innerMaxY - innerMinY + 1))
  };

  const graceRounds = Math.max(2, stormCfg.graceRounds ?? Math.max(3, stormCfg.shrinkEveryRounds || 3));
  const initial: StormState = {
    minX: 0,
    minY: 0,
    maxX: width - 1,
    maxY: height - 1,
    nextShrinkInRounds: graceRounds + 1,
    shrinkCount: 0,
    targetCenter
  };
  initial.nextBounds = computeNextStormBounds(initial);
  return initial;
}

export function isPlayerFleetEliminated(state: InternalRoomState, playerId: string): boolean {
  if (state.modeConfig.sharedBoard) {
    for (const board of state.boards.values()) {
      const playerShips = board.ships.filter((s) => s.ownerId === playerId);
      if (playerShips.length > 0 && playerShips.some((s) => !s.isSunk)) {
        return false;
      }
    }
    return true;
  }
  const board = state.boards.get(playerId);
  if (!board || board.ships.length === 0) {
    return true;
  }
  return board.ships.every((s) => s.isSunk);
}

/**
 * Applies one round tick of storm shrinking, storm damage, and periodic supply crate spawns
 * across all boards in the room.
 */
export function processStormAndCratesRoundTick(
  state: InternalRoomState,
  rng: () => number = Math.random
): BattleRealtimeEvent[] {
  const events: BattleRealtimeEvent[] = [];
  const { storm: stormCfg, supplyCratesEnabled } = state.modeConfig;

  for (const board of state.boards.values()) {
    // 1. Storm shrink & damage (completely skipped when storm.enabled is false)
    if (stormCfg.enabled && board.terrain.storm) {
      const storm = board.terrain.storm;
      storm.nextShrinkInRounds = Math.max(0, storm.nextShrinkInRounds - 1);

      if (storm.nextShrinkInRounds === 0) {
        const next = storm.nextBounds ?? computeNextStormBounds(storm);
        storm.minX = next.minX;
        storm.minY = next.minY;
        storm.maxX = next.maxX;
        storm.maxY = next.maxY;
        storm.shrinkCount += 1;
        storm.nextShrinkInRounds = Math.max(1, stormCfg.shrinkEveryRounds || 3);
        storm.nextBounds = computeNextStormBounds(storm);
      } else if (!storm.nextBounds) {
        storm.nextBounds = computeNextStormBounds(storm);
      }

      const damagedCells: StormDamageCellDto[] = [];
      const dmgPerTick = Math.max(1, stormCfg.damagePerTick || 1);

      if (storm.shrinkCount > 0) {
        for (const ship of board.ships) {
          if (ship.isSunk) continue;
          const unhitOutside = ship.cells.filter(
            (c) => !ship.hitKeys.has(coordKey(c)) && !isInsideStormSafeZone(c.x, c.y, storm)
          );
          if (unhitOutside.length === 0) continue;

          const toDamage = unhitOutside.slice(0, dmgPerTick);
          for (const cell of toDamage) {
            const key = coordKey(cell);
            ship.hitKeys.add(key);

            const allHit = ship.cells.every((c) => ship.hitKeys.has(coordKey(c)));
            let sunkDto: SunkShipDto | undefined;
            if (allHit && !ship.isSunk) {
              ship.isSunk = true;
              sunkDto = toSunkShipDto(ship);
              // Update flagship jamming / shield if flagship sank
              const owner = state.players.get(ship.ownerId);
              if (owner && ship.isFlagship) {
                owner.commander.jammingActive = false;
                owner.commander.flagshipShieldActive = false;
              }
            }

            board.incomingShots.set(key, {
              coord: { ...cell },
              state: ship.isSunk ? 'sunk' : 'hit',
              shipTemplateId: ship.templateId,
              shipOwnerId: ship.ownerId
            });

            if (ship.isSunk) {
              for (const sc of ship.cells) {
                const sk = coordKey(sc);
                board.incomingShots.set(sk, {
                  coord: { ...sc },
                  state: 'sunk',
                  shipTemplateId: ship.templateId,
                  shipOwnerId: ship.ownerId
                });
              }
            }

            damagedCells.push({
              coord: { ...cell },
              ownerId: ship.ownerId,
              ...(sunkDto ? { sunkShip: sunkDto } : {})
            });
          }
        }
      }

      events.push({
        type: 'storm_updated',
        boardOwnerId: board.ownerId,
        storm: { ...storm },
        damagedCells
      });

      if (damagedCells.length > 0) {
        state.battleLog.push({
          id: `log-storm-${state.roundNumber}-${Date.now()}`,
          turn: state.turnNumber,
          timestamp: Date.now(),
          kind: 'storm',
          message: `Die Sturmzone verursacht ${damagedCells.length} Rumpfschaden außerhalb des sicheren Sektors!`
        });
      }

      // Check for storm-caused player eliminations
      for (const pid of state.playerOrder) {
        const p = state.players.get(pid);
        if (p && !p.eliminated && isPlayerFleetEliminated(state, pid)) {
          p.eliminated = true;
          events.push({
            type: 'player_eliminated',
            playerId: pid
          });
          state.battleLog.push({
            id: `log-elim-storm-${pid}-${Date.now()}`,
            turn: state.turnNumber,
            timestamp: Date.now(),
            kind: 'elimination',
            targetId: pid,
            message: `${p.name} wurde von der Sturmzone ausgeschaltet!`
          });
        }
      }
    }

    // 2. Periodic supply crate spawn
    if (supplyCratesEnabled) {
      const activeCrates = board.supplyCrates.filter((c) => !c.collected);
      const maxCrates = Math.max(2, Math.min(5, Math.floor((board.width * board.height) / 80)));
      if (activeCrates.length < maxCrates && state.roundNumber % 2 === 0) {
        const occupied = collectBoardOccupiedKeys(board);
        const spawned = generateSupplyCrates(
          board.width,
          board.height,
          occupied,
          1,
          board.terrain.storm,
          rng
        );
        for (const crate of spawned) {
          board.supplyCrates.push(crate);
          events.push({
            type: 'crate_spawned',
            boardOwnerId: board.ownerId,
            crate: { ...crate, coord: { ...crate.coord } }
          });
        }
      }
    }
  }

  return events;
}

export function collectBoardOccupiedKeys(board: InternalPlayerBoard): Set<string> {
  const occupied = new Set<string>();
  for (const isl of board.terrain.islands) {
    occupied.add(coordKey(isl));
  }
  for (const ship of board.ships) {
    for (const c of ship.cells) {
      occupied.add(coordKey(c));
    }
  }
  for (const shotKey of board.incomingShots.keys()) {
    occupied.add(shotKey);
  }
  for (const crate of board.supplyCrates) {
    if (!crate.collected) {
      occupied.add(coordKey(crate.coord));
    }
  }
  for (const mine of board.mines) {
    if (!mine.triggered) {
      occupied.add(coordKey(mine.coord));
    }
  }
  for (const decoy of board.decoys) {
    occupied.add(coordKey(decoy.coord));
  }
  return occupied;
}
