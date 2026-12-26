import {
  COMMANDER_BY_ID,
  SHARED_ARENA_BOARD_ID,
  canPlaceSeaMine,
  coordKey,
  getAreaCells,
  getCrossCells,
  isCellStateRetargetable,
  isWithinBounds,
  type AbilityCastPayload,
  type Coord,
  type SanitizedBoardDto,
  type SanitizedRoomState
} from '@schiffe/shared';

/**
 * Fair, non-cheating Hunt & Target AI operating strictly on sanitized board knowledge!
 * Supports classic 1v1, team 2v2 (never shoots allies), Battle Royale shared arena
 * (never shoots own ships, targets supply crates & enemy fleets), and all 5 commanders.
 */
export class HuntAndTargetBot {
  public static chooseAbilityAction(
    sanitizedState: SanitizedRoomState,
    botId: string,
    rng: () => number = Math.random
  ): AbilityCastPayload | null {
    if (!sanitizedState.modeConfig.commanderAbilitiesEnabled) {
      return null;
    }
    const me = sanitizedState.players.find((p) => p.id === botId);
    if (!me || me.eliminated) {
      return null;
    }
    const meta = COMMANDER_BY_ID[me.commander.commanderId];
    if (
      !meta ||
      me.commander.usedThisTurn ||
      me.commander.cooldownRemaining > 0 ||
      me.commander.energy < meta.activeAbility.energyCost
    ) {
      return null;
    }

    const ownBoard = sanitizedState.modeConfig.sharedBoard
      ? sanitizedState.boards[SHARED_ARENA_BOARD_ID]
      : sanitizedState.boards[botId];

    // 1. Ironclad: Emergency Repair a damaged own ship segment
    if (me.commander.commanderId === 'ironclad') {
      if (!ownBoard) return null;
      for (const ship of ownBoard.ownShips) {
        if (ship.ownerId && ship.ownerId !== botId) continue;
        if (!ship.isSunk && ship.hits.length > 0) {
          return { coord: { ...ship.hits[0]! } };
        }
      }
      return null;
    }

    // 2. Aegis: Place hidden sea mine on an untargeted empty water cell on own board
    if (me.commander.commanderId === 'aegis') {
      if (!ownBoard) return null;
      const existingMines = ownBoard.ownMines.filter((m) => !m.triggered).map((m) => m.coord);
      const revealed = ownBoard.revealedCells.map((r) => r.coord);
      const candidates: Coord[] = [];
      for (let y = 0; y < ownBoard.height; y += 1) {
        for (let x = 0; x < ownBoard.width; x += 1) {
          const c = { x, y };
          if (
            canPlaceSeaMine(
              c,
              ownBoard.ownShips,
              existingMines,
              revealed,
              ownBoard.terrain,
              sanitizedState.modeConfig
            ).valid
          ) {
            candidates.push(c);
          }
        }
      }
      if (candidates.length === 0) return null;
      return { coord: candidates[Math.floor(rng() * candidates.length)]! };
    }

    // 3. Valkyrie (3x3 Sonar Sweep) & Kraken (5-cell Cross Salvo)
    if (me.commander.commanderId === 'valkyrie' || me.commander.commanderId === 'kraken') {
      const targetBoard = HuntAndTargetBot.pickTargetBoard(sanitizedState, botId, rng);
      if (!targetBoard) return null;

      const targeted = new Set(
        targetBoard.revealedCells
          .filter((c) => !isCellStateRetargetable(c.state))
          .map((c) => coordKey(c.coord))
      );
      const ownShipKeys = HuntAndTargetBot.getOwnAndAllyShipKeys(sanitizedState, botId, targetBoard);
      const islandKeys = new Set(targetBoard.terrain.islands.map(coordKey));

      const candidates: Array<{ coord: Coord; score: number }> = [];
      for (let y = 0; y < targetBoard.height; y += 1) {
        for (let x = 0; x < targetBoard.width; x += 1) {
          const center = { x, y };
          if (me.commander.commanderId === 'kraken' && islandKeys.has(coordKey(center))) {
            continue;
          }
          const cells =
            me.commander.commanderId === 'valkyrie'
              ? getAreaCells(center, 1, targetBoard.width, targetBoard.height)
              : getCrossCells(center, targetBoard.width, targetBoard.height);

          let score = 0;
          for (const cell of cells) {
            const k = coordKey(cell);
            if (!targeted.has(k) && !islandKeys.has(k) && !ownShipKeys.has(k)) {
              score += 1;
            }
          }
          const minRequired = me.commander.commanderId === 'valkyrie' ? 5 : 3;
          if (score >= minRequired) {
            candidates.push({ coord: center, score });
          }
        }
      }

      if (candidates.length === 0) return null;
      candidates.sort((a, b) => b.score - a.score);
      const bestScore = candidates[0]!.score;
      const top = candidates.filter((c) => c.score === bestScore);
      const picked = top[Math.floor(rng() * top.length)]!;

      return {
        targetPlayerId: targetBoard.ownerId,
        coord: picked.coord
      };
    }

    // 4. Mirage: Keep ship relocation conservative (only when untouched) — skip for bots unless desired
    return null;
  }

  public static chooseShot(
    sanitizedState: SanitizedRoomState,
    botId: string,
    rng: () => number = Math.random
  ): { targetPlayerId: string; coord: Coord } | null {
    const targetBoard = HuntAndTargetBot.pickTargetBoard(sanitizedState, botId, rng);
    if (!targetBoard) {
      return null;
    }

    const islandKeys = new Set(targetBoard.terrain.islands.map(coordKey));
    const targetedKeys = new Set(
      targetBoard.revealedCells
        .filter((c) => !isCellStateRetargetable(c.state))
        .map((c) => coordKey(c.coord))
    );
    const ownAndAllyKeys = HuntAndTargetBot.getOwnAndAllyShipKeys(
      sanitizedState,
      botId,
      targetBoard
    );

    const excludedKeys = new Set<string>([...islandKeys, ...targetedKeys, ...ownAndAllyKeys]);
    if (!sanitizedState.modeConfig.allowAdjacentShips && !sanitizedState.modeConfig.sharedBoard) {
      for (const sunk of targetBoard.sunkShips) {
        for (const cell of sunk.cells) {
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              excludedKeys.add(`${cell.x + dx},${cell.y + dy}`);
            }
          }
        }
      }
    }

    const isAvailable = (c: Coord): boolean =>
      isWithinBounds(c, targetBoard.width, targetBoard.height) && !excludedKeys.has(coordKey(c));

    // 0. Priority: Re-shoot any 'shielded' or 'repaired' cell (known enemy ship segment!)
    const retargetCell = targetBoard.revealedCells.find(
      (c) =>
        (c.state === 'shielded' || c.state === 'repaired') &&
        !islandKeys.has(coordKey(c.coord)) &&
        !ownAndAllyKeys.has(coordKey(c.coord))
    );
    if (retargetCell) {
      return { targetPlayerId: targetBoard.ownerId, coord: { ...retargetCell.coord } };
    }

    // 1. TARGET MODE: Follow up on hits that are NOT yet marked 'sunk'
    const activeHits = targetBoard.revealedCells
      .filter((c) => c.state === 'hit' && !ownAndAllyKeys.has(coordKey(c.coord)))
      .map((c) => c.coord);

    if (activeHits.length > 0) {
      const targetCoord = HuntAndTargetBot.selectTargetModeCell(activeHits, isAvailable, rng);
      if (targetCoord) {
        return { targetPlayerId: targetBoard.ownerId, coord: targetCoord };
      }
    }

    // 1b. Grab visible uncollected supply crates in Battle Royale / Custom
    const activeCrates = (targetBoard.terrain.supplyCrates ?? []).filter(
      (cr) => !cr.collected && isAvailable(cr.coord)
    );
    if (activeCrates.length > 0 && rng() < 0.5) {
      const pickedCrate = activeCrates[Math.floor(rng() * activeCrates.length)]!;
      return { targetPlayerId: targetBoard.ownerId, coord: { ...pickedCrate.coord } };
    }

    // 2. INTEL BOOST: Prefer cells inside positive, unjammed sonar zones
    const positiveZones = sanitizedState.intelZones.filter(
      (z) =>
        z.targetPlayerId === targetBoard.ownerId &&
        !z.jammed &&
        z.detectedSegments !== null &&
        z.detectedSegments > 0
    );
    for (let i = positiveZones.length - 1; i >= 0; i -= 1) {
      const zone = positiveZones[i]!;
      const zoneCells: Coord[] = [];
      for (let dy = 0; dy < zone.height; dy += 1) {
        for (let dx = 0; dx < zone.width; dx += 1) {
          const c = { x: zone.origin.x + dx, y: zone.origin.y + dy };
          if (isAvailable(c)) {
            zoneCells.push(c);
          }
        }
      }
      if (zoneCells.length > 0) {
        return {
          targetPlayerId: targetBoard.ownerId,
          coord: zoneCells[Math.floor(rng() * zoneCells.length)]!
        };
      }
    }

    // 3. HUNT MODE: Parity checkerboard search based on smallest remaining ship
    const remainingLengths = targetBoard.fleetStatus
      .filter((s) => !s.isSunk)
      .map((s) => s.length);
    const minLength = remainingLengths.length > 0 ? Math.min(...remainingLengths) : 2;
    const stride = Math.max(2, Math.min(minLength, 3));

    const parityCandidates: Array<{ coord: Coord; score: number }> = [];
    const fallbackCandidates: Coord[] = [];

    for (let y = 0; y < targetBoard.height; y += 1) {
      for (let x = 0; x < targetBoard.width; x += 1) {
        const c = { x, y };
        if (!isAvailable(c)) {
          continue;
        }
        fallbackCandidates.push(c);
        if ((x + y) % stride === 0) {
          let openNeighbors = 0;
          const dirs = [
            { x: 1, y: 0 },
            { x: -1, y: 0 },
            { x: 0, y: 1 },
            { x: 0, y: -1 }
          ];
          for (const d of dirs) {
            if (isAvailable({ x: x + d.x, y: y + d.y })) {
              openNeighbors += 1;
            }
          }
          parityCandidates.push({ coord: c, score: openNeighbors });
        }
      }
    }

    if (parityCandidates.length > 0) {
      parityCandidates.sort((a, b) => b.score - a.score);
      const topScore = parityCandidates[0]!.score;
      const topPool = parityCandidates.filter((p) => p.score >= topScore - 1);
      const chosen = topPool[Math.floor(rng() * topPool.length)]!;
      return { targetPlayerId: targetBoard.ownerId, coord: chosen.coord };
    }

    if (fallbackCandidates.length > 0) {
      return {
        targetPlayerId: targetBoard.ownerId,
        coord: fallbackCandidates[Math.floor(rng() * fallbackCandidates.length)]!
      };
    }

    // Ultimate fallback
    for (let y = 0; y < targetBoard.height; y += 1) {
      for (let x = 0; x < targetBoard.width; x += 1) {
        const c = { x, y };
        const k = coordKey(c);
        if (!targetedKeys.has(k) && !islandKeys.has(k) && !ownAndAllyKeys.has(k)) {
          return { targetPlayerId: targetBoard.ownerId, coord: c };
        }
      }
    }

    return null;
  }

  private static getOwnAndAllyShipKeys(
    sanitizedState: SanitizedRoomState,
    botId: string,
    board: SanitizedBoardDto
  ): Set<string> {
    const keys = new Set<string>();
    if (!sanitizedState.modeConfig.sharedBoard) {
      return keys;
    }
    const me = sanitizedState.players.find((p) => p.id === botId);
    for (const ship of board.ownShips) {
      const owner = ship.ownerId ? sanitizedState.players.find((p) => p.id === ship.ownerId) : null;
      const isMineOrAlly =
        ship.ownerId === botId ||
        (sanitizedState.modeConfig.teamsEnabled && me?.teamId && owner?.teamId === me.teamId);
      if (isMineOrAlly) {
        for (const c of ship.cells) {
          keys.add(coordKey(c));
        }
      }
    }
    return keys;
  }

  private static pickTargetBoard(
    sanitizedState: SanitizedRoomState,
    botId: string,
    rng: () => number
  ): SanitizedBoardDto | null {
    if (sanitizedState.modeConfig.sharedBoard) {
      return sanitizedState.boards[SHARED_ARENA_BOARD_ID] ?? null;
    }

    const me = sanitizedState.players.find((p) => p.id === botId);
    const allowedTargetIds = sanitizedState.team2v2?.validTargetsByPlayer[botId];
    const enemyBoards: SanitizedBoardDto[] = [];

    for (const player of sanitizedState.players) {
      if (player.id === botId || player.eliminated) continue;
      if (sanitizedState.modeConfig.teamsEnabled && me?.teamId && player.teamId === me.teamId) {
        continue;
      }
      if (allowedTargetIds && !allowedTargetIds.includes(player.id)) {
        continue;
      }
      const board = sanitizedState.boards[player.id];
      if (board && board.fleetStatus.some((s) => !s.isSunk)) {
        enemyBoards.push(board);
      }
    }

    if (enemyBoards.length === 0) return null;

    // Prefer an enemy board that already has active unsunk hits
    const withActiveHits = enemyBoards.filter((b) =>
      b.revealedCells.some(
        (c) => c.state === 'hit' || c.state === 'shielded' || c.state === 'repaired'
      )
    );
    if (withActiveHits.length > 0) {
      return withActiveHits[Math.floor(rng() * withActiveHits.length)]!;
    }

    return enemyBoards[Math.floor(rng() * enemyBoards.length)]!;
  }

  private static selectTargetModeCell(
    activeHits: Coord[],
    isAvailable: (c: Coord) => boolean,
    rng: () => number
  ): Coord | null {
    const hitSet = new Set(activeHits.map(coordKey));

    const axisEndpoints: Coord[] = [];
    for (const h of activeHits) {
      const hasHorizontalNeighbor =
        hitSet.has(`${h.x - 1},${h.y}`) || hitSet.has(`${h.x + 1},${h.y}`);
      const hasVerticalNeighbor =
        hitSet.has(`${h.x},${h.y - 1}`) || hitSet.has(`${h.x},${h.y + 1}`);

      if (hasHorizontalNeighbor) {
        const left = { x: h.x - 1, y: h.y };
        const right = { x: h.x + 1, y: h.y };
        if (isAvailable(left)) axisEndpoints.push(left);
        if (isAvailable(right)) axisEndpoints.push(right);
      }
      if (hasVerticalNeighbor) {
        const up = { x: h.x, y: h.y - 1 };
        const down = { x: h.x, y: h.y + 1 };
        if (isAvailable(up)) axisEndpoints.push(up);
        if (isAvailable(down)) axisEndpoints.push(down);
      }
    }

    if (axisEndpoints.length > 0) {
      return axisEndpoints[Math.floor(rng() * axisEndpoints.length)]!;
    }

    const orthogonal: Coord[] = [];
    const seen = new Set<string>();
    const dirs = [
      { x: 0, y: -1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -1, y: 0 }
    ];

    for (const h of activeHits) {
      for (const d of dirs) {
        const candidate = { x: h.x + d.x, y: h.y + d.y };
        const k = coordKey(candidate);
        if (!seen.has(k) && isAvailable(candidate)) {
          seen.add(k);
          orthogonal.push(candidate);
        }
      }
    }

    if (orthogonal.length > 0) {
      return orthogonal[Math.floor(rng() * orthogonal.length)]!;
    }

    return null;
  }
}
