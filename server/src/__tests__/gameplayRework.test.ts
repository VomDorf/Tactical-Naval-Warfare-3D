import { describe, expect, it } from 'vitest';
import {
  COMMANDER_CATALOG,
  SHARED_ARENA_BOARD_ID,
  STANDARD_FLEET,
  commanderModeToFlags,
  computeBattleRoyaleBoardSize,
  computeBattleRoyaleDeploymentZones,
  coordKey,
  formatCoord,
  generateRandomFleetPlacement,
  getFleetForPlayer,
  isInsideDeploymentZone,
  type BattleRealtimeEvent,
  type BattleRoyaleDensity,
  type Coord,
  type ShipPlacementInput
} from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { HuntAndTargetBot } from '../engine/bot/HuntAndTargetBot.js';
import { generateIslands } from '../engine/modes/terrainGenerator.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import { RoomManager } from '../rooms/RoomManager.js';

function linearFleet(): ShipPlacementInput[] {
  return [
    { templateId: 'carrier', origin: { x: 0, y: 0 }, orientation: 'H' },
    { templateId: 'battleship', origin: { x: 0, y: 2 }, orientation: 'H' },
    { templateId: 'cruiser', origin: { x: 0, y: 4 }, orientation: 'H' },
    { templateId: 'submarine', origin: { x: 0, y: 6 }, orientation: 'H' },
    { templateId: 'destroyer', origin: { x: 0, y: 8 }, orientation: 'H' }
  ];
}

describe('1. Strict Shot Lock & Ironclad Repair / Shield State', () => {
  it('rejects repeat shots on miss & hit, keeps repaired cells as repaired (never miss), emits ship_repaired, and allows exactly one retarget', () => {
    const events: BattleRealtimeEvent[] = [];
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0,
      hooks: {
        sendEventToSocket: (_sid, evt) => events.push(evt)
      }
    });

    const p1 = manager.sessions.resolveOrCreate('tok-rep-1', 'Attacker');
    const p2 = manager.sessions.resolveOrCreate('tok-rep-2', 'Ironclad');
    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Attacker',
        visibility: 'private',
        ...commanderModeToFlags('abilities_only')
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;
    manager.joinRoom({
      participantId: p2.participantId,
      playerToken: p2.playerToken,
      socketId: 's2',
      options: {
        roomCode: room.roomCode,
        playerName: 'Ironclad',
        password: room.state.password ?? undefined
      }
    });

    room.selectCommander(p1.participantId, 'valkyrie');
    room.selectCommander(p2.participantId, 'ironclad');
    room.setPlayerReady(p2.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    expect(BattleEngine.applyFleetPlacement(room.state, p1.participantId, linearFleet()).ok).toBe(true);
    expect(BattleEngine.applyFleetPlacement(room.state, p2.participantId, linearFleet()).ok).toBe(true);
    BattleEngine.beginBattle(room.state, () => 0);

    const missCoord: Coord = { x: 9, y: 9 };
    const shipCoord: Coord = { x: 0, y: 2 }; // Battleship (non-flagship)
    const flagshipCoord: Coord = { x: 0, y: 0 }; // Carrier (flagship with shield)

    // (a1) Shoot miss, then try shooting same miss cell again -> must be strictly rejected
    const missShot = room.fireShot(p1.participantId, p2.participantId, missCoord);
    expect(missShot.ok).toBe(true);
    if (missShot.ok) expect(missShot.data.result).toBe('miss');
    room.fireShot(p2.participantId, p1.participantId, { x: 9, y: 9 });

    const repeatMiss = room.fireShot(p1.participantId, p2.participantId, missCoord);
    expect(repeatMiss.ok).toBe(false);
    if (!repeatMiss.ok) expect(repeatMiss.code).toBe('CELL_ALREADY_TARGETED');
    expect(room.state.activeTurnPlayerId).toBe(p1.participantId);

    // (a2) Shoot battleship (hit), then try shooting same hit cell again -> must be strictly rejected
    const hitShot = room.fireShot(p1.participantId, p2.participantId, shipCoord);
    expect(hitShot.ok).toBe(true);
    if (hitShot.ok) expect(hitShot.data.result).toBe('hit');
    room.fireShot(p2.participantId, p1.participantId, { x: 8, y: 9 });

    const repeatHit = room.fireShot(p1.participantId, p2.participantId, shipCoord);
    expect(repeatHit.ok).toBe(false);
    if (!repeatHit.ok) expect(repeatHit.code).toBe('CELL_ALREADY_TARGETED');

    // (b) Ironclad flagship shield_absorbed -> stays 'shielded' (never 'miss') and is retargetable once
    const shieldShot = room.fireShot(p1.participantId, p2.participantId, flagshipCoord);
    expect(shieldShot.ok).toBe(true);
    if (shieldShot.ok) expect(shieldShot.data.result).toBe('shield_absorbed');
    const viewAfterShield = sanitizeStateForPlayer(room.state, p1.participantId);
    const shieldCell = viewAfterShield.boards[p2.participantId]!.revealedCells.find(
      (c) => coordKey(c.coord) === coordKey(flagshipCoord)
    );
    expect(shieldCell?.state).toBe('shielded');
    expect(shieldCell?.state).not.toBe('miss');

    // (c) Ironclad repairs shipCoord -> MUST NOT be 'miss', MUST be 'repaired' with wasRepaired: true,
    //     MUST emit ship_repaired with exact coord, and MUST be shootable again exactly once!
    events.length = 0;
    room.state.players.get(p2.participantId)!.commander.energy = 100;
    const repairRes = room.useAbility(p2.participantId, { coord: shipCoord });
    expect(repairRes.ok).toBe(true);

    const enemyViewAfterRepair = sanitizeStateForPlayer(room.state, p1.participantId);
    const repairedCell = enemyViewAfterRepair.boards[p2.participantId]!.revealedCells.find(
      (c) => coordKey(c.coord) === coordKey(shipCoord)
    );
    expect(repairedCell).toBeDefined();
    expect(repairedCell?.state).toBe('repaired');
    expect(repairedCell?.state).not.toBe('miss');
    expect(repairedCell?.wasRepaired).toBe(true);

    expect(
      events.some(
        (e) =>
          e.type === 'ship_repaired' &&
          e.coord.x === shipCoord.x &&
          e.coord.y === shipCoord.y &&
          e.boardOwnerId === p2.participantId
      )
    ).toBe(true);

    // P2 finishes turn -> P1 shoots the repaired cell once -> succeeds as 'hit'
    room.fireShot(p2.participantId, p1.participantId, { x: 7, y: 9 });
    const retargetShot = room.fireShot(p1.participantId, p2.participantId, shipCoord);
    expect(retargetShot.ok).toBe(true);
    if (retargetShot.ok) expect(retargetShot.data.result).toBe('hit');

    // P2 finishes turn -> P1 tries shooting shipCoord a THIRD time (without another repair) -> REJECTED!
    room.fireShot(p2.participantId, p1.participantId, { x: 6, y: 9 });
    const thirdShot = room.fireShot(p1.participantId, p2.participantId, shipCoord);
    expect(thirdShot.ok).toBe(false);
    if (!thirdShot.ok) expect(thirdShot.code).toBe('CELL_ALREADY_TARGETED');

    manager.dispose();
  });

  it('prevents shooting own ships on shared Battle Royale arena (never turns own ship into miss)', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });
    const host = manager.sessions.resolveOrCreate('tok-br-own', 'Host');
    const created = manager.createRoom({
      participantId: host.participantId,
      playerToken: host.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Host',
        visibility: 'private',
        modeId: 'battle_royale',
        brDensity: 'compact',
        maxPlayers: 3
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;
    room.addBot(host.participantId);
    room.addBot(host.participantId);
    expect(room.startMatchFromLobby(host.participantId).ok).toBe(true);

    const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
    const hostZone = arena.deploymentZones.get(host.participantId)!;
    const hostFleet = generateRandomFleetPlacement(
      room.state.modeConfig.fleet,
      arena.terrain,
      room.state.modeConfig,
      Math.random,
      {
        deploymentZone: hostZone,
        blockedCoords: arena.supplyCrates.map((c) => c.coord)
      }
    );
    expect(BattleEngine.applyFleetPlacement(room.state, host.participantId, hostFleet).ok).toBe(true);
    BattleEngine.beginBattle(room.state, () => 0);
    room.state.activeTurnPlayerId = host.participantId;

    const myShipCell = arena.ships.find((s) => s.ownerId === host.participantId)!.cells[0]!;
    const selfShot = room.fireShot(host.participantId, SHARED_ARENA_BOARD_ID, myShipCell);
    expect(selfShot.ok).toBe(false);
    if (!selfShot.ok) expect(selfShot.code).toBe('INVALID_TARGET');
    expect(arena.incomingShots.has(coordKey(myShipCell))).toBe(false);

    manager.dispose();
  });
});

describe('2. Battle Royale Dynamic Size (Compact vs. Spacious) & 30x30 Sectors', () => {
  const matrix: Array<{ players: number; density: BattleRoyaleDensity; expectedSize: number; minGap: number }> = [
    { players: 3, density: 'compact', expectedSize: 18, minGap: 3 },
    { players: 3, density: 'spacious', expectedSize: 22, minGap: 5 },
    { players: 4, density: 'compact', expectedSize: 20, minGap: 3 },
    { players: 4, density: 'spacious', expectedSize: 26, minGap: 7 },
    { players: 5, density: 'compact', expectedSize: 24, minGap: 3 },
    { players: 6, density: 'compact', expectedSize: 24, minGap: 3 },
    { players: 5, density: 'spacious', expectedSize: 30, minGap: 5 },
    { players: 6, density: 'spacious', expectedSize: 30, minGap: 5 }
  ];

  it.each(matrix)(
    'scales $players players ($density) to $expectedSize×$expectedSize with symmetric sectors, >=$minGap gap & 2D fleet fit',
    ({ players, density, expectedSize, minGap }) => {
      expect(computeBattleRoyaleBoardSize(players, density)).toBe(expectedSize);

      const manager = new RoomManager({
        reconnectGraceMs: 60_000,
        roomIdleTtlMs: 60_000,
        botTurnDelayMs: 0,
        cleanupIntervalMs: 0
      });
      const host = manager.sessions.resolveOrCreate(`tok-br-sz-${players}-${density}`, 'Host');
      const created = manager.createRoom({
        participantId: host.participantId,
        playerToken: host.playerToken,
        socketId: 's1',
        options: {
          playerName: 'Host',
          visibility: 'private',
          modeId: 'battle_royale',
          brDensity: density,
          maxPlayers: 6
        }
      });
      if (!created.ok) throw new Error('create failed');
      const room = manager.getRoom(created.data.roomCode)!;

      for (let i = 1; i < players; i += 1) {
        expect(room.addBot(host.participantId).ok).toBe(true);
      }
      expect(room.startMatchFromLobby(host.participantId).ok).toBe(true);

      const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
      expect(arena.width).toBe(expectedSize);
      expect(arena.height).toBe(expectedSize);

      const zones = computeBattleRoyaleDeploymentZones(expectedSize, expectedSize, players);
      expect(zones.length).toBeGreaterThanOrEqual(players);

      // All sectors have identical area
      const areas = zones.map((z) => (z.maxX - z.minX + 1) * (z.maxY - z.minY + 1));
      expect(Math.max(...areas) - Math.min(...areas)).toBe(0);

      // Verify generous open-ocean buffer between distinct sectors
      for (let i = 0; i < zones.length; i += 1) {
        for (let j = i + 1; j < zones.length; j += 1) {
          const a = zones[i]!;
          const b = zones[j]!;
          const gapX = Math.max(0, b.minX - a.maxX - 1, a.minX - b.maxX - 1);
          const gapY = Math.max(0, b.minY - a.maxY - 1, a.minY - b.maxY - 1);
          expect(Math.max(gapX, gapY)).toBeGreaterThanOrEqual(minGap);
        }
      }

      // Islands stay balanced across sectors & all 5 commanders' 2D shapes fit cleanly
      const islands = generateIslands(expectedSize, expectedSize, room.state.modeConfig.islandRatio, Math.random, zones);
      const waterCounts = zones.map((z) => {
        const area = (z.maxX - z.minX + 1) * (z.maxY - z.minY + 1);
        const islInZone = islands.filter((c) => isInsideDeploymentZone(c, z)).length;
        return area - islInZone;
      });
      expect(Math.max(...waterCounts) - Math.min(...waterCounts)).toBeLessThanOrEqual(1);

      for (const cmd of COMMANDER_CATALOG) {
        const fleet = getFleetForPlayer({ fleet: STANDARD_FLEET, commanderShapesEnabled: true }, cmd.id);
        const placed = generateRandomFleetPlacement(
          fleet,
          { islands },
          { boardWidth: expectedSize, boardHeight: expectedSize, allowAdjacentShips: false },
          Math.random,
          { deploymentZone: zones[0]! }
        );
        expect(placed).toHaveLength(fleet.length);
      }

      manager.dispose();
    }
  );

  it('formats 30x30 corner coordinates cleanly (A1 .. AD30)', () => {
    expect(formatCoord({ x: 0, y: 0 })).toBe('A1');
    expect(formatCoord({ x: 25, y: 0 })).toBe('Z1');
    expect(formatCoord({ x: 26, y: 0 })).toBe('AA1');
    expect(formatCoord({ x: 29, y: 29 })).toBe('AD30');
  });
});

describe('3. 2v2 Pairing State Machine (1v1 Duels -> 2v1 Flank Attack -> Victory)', () => {
  it('enforces 1v1 duel lock in phase 1, unlocks 2v1 flank on elimination with shared board view, and lets lone survivor choose targets', () => {
    const events: BattleRealtimeEvent[] = [];
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0,
      hooks: {
        sendEventToSocket: (_sid, evt) => events.push(evt)
      }
    });

    const a1 = manager.sessions.resolveOrCreate('tok-2v2-a1', 'A1');
    const a2 = manager.sessions.resolveOrCreate('tok-2v2-a2', 'A2');
    const b1 = manager.sessions.resolveOrCreate('tok-2v2-b1', 'B1');
    const b2 = manager.sessions.resolveOrCreate('tok-2v2-b2', 'B2');

    const created = manager.createRoom({
      participantId: a1.participantId,
      playerToken: a1.playerToken,
      socketId: 's-a1',
      options: {
        playerName: 'A1',
        visibility: 'private',
        modeId: 'team_2v2',
        turnRule: 'alternating',
        islandRatio: 0,
        ...commanderModeToFlags('abilities_only')
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    for (const [sess, sock, name] of [
      [b1, 's-b1', 'B1'],
      [a2, 's-a2', 'A2'],
      [b2, 's-b2', 'B2']
    ] as const) {
      manager.joinRoom({
        participantId: sess.participantId,
        playerToken: sess.playerToken,
        socketId: sock,
        options: {
          roomCode: room.roomCode,
          playerName: name,
          password: room.state.password ?? undefined
        }
      });
    }

    // Explicitly assign teams so Alpha = [A1, A2] and Bravo = [B1, B2]
    room.setTeam(a1.participantId, 'alpha', a1.participantId);
    room.setTeam(a1.participantId, 'alpha', a2.participantId);
    room.setTeam(a1.participantId, 'bravo', b1.participantId);
    room.setTeam(a1.participantId, 'bravo', b2.participantId);

    room.selectCommander(a1.participantId, 'valkyrie');
    room.selectCommander(a2.participantId, 'valkyrie');
    room.selectCommander(b1.participantId, 'kraken');
    room.selectCommander(b2.participantId, 'kraken');

    room.setPlayerReady(a2.participantId, true);
    room.setPlayerReady(b1.participantId, true);
    room.setPlayerReady(b2.participantId, true);
    expect(room.startMatchFromLobby(a1.participantId).ok).toBe(true);

    for (const pid of [a1.participantId, a2.participantId, b1.participantId, b2.participantId]) {
      room.state.boards.get(pid)!.terrain.islands = [];
      expect(BattleEngine.applyFleetPlacement(room.state, pid, linearFleet()).ok).toBe(true);
    }
    BattleEngine.beginBattle(room.state, () => 0);

    // Phase 1: duels_1v1 -> A1<->B1, A2<->B2
    const phase1ViewA1 = sanitizeStateForPlayer(room.state, a1.participantId);
    expect(phase1ViewA1.team2v2?.phase).toBe('duels_1v1');
    expect(phase1ViewA1.team2v2?.validTargetsByPlayer[a1.participantId]).toEqual([b1.participantId]);
    expect(phase1ViewA1.team2v2?.validTargetsByPlayer[b1.participantId]).toEqual([a1.participantId]);
    expect(phase1ViewA1.team2v2?.validTargetsByPlayer[a2.participantId]).toEqual([b2.participantId]);
    expect(phase1ViewA1.team2v2?.validTargetsByPlayer[b2.participantId]).toEqual([a2.participantId]);
    expect(room.state.activeTurnPlayerId).toBe(a1.participantId);

    // Bot targeting helper also strictly obeys Phase 1 pairing
    const botPickA1 = HuntAndTargetBot.chooseShot(phase1ViewA1, a1.participantId, () => 0.5);
    expect(botPickA1?.targetPlayerId).toBe(b1.participantId);

    // Phase 1 lock: A1 cannot shoot B2 or sonar-scan B2!
    const illegalShot = room.fireShot(a1.participantId, b2.participantId, { x: 0, y: 0 });
    expect(illegalShot.ok).toBe(false);
    if (!illegalShot.ok) expect(illegalShot.code).toBe('INVALID_TARGET');

    room.state.players.get(a1.participantId)!.commander.energy = 100;
    const illegalSonar = room.useAbility(a1.participantId, {
      targetPlayerId: b2.participantId,
      coord: { x: 1, y: 1 }
    });
    expect(illegalSonar.ok).toBe(false);
    if (!illegalSonar.ok) expect(illegalSonar.code).toBe('INVALID_ABILITY_TARGET');

    // A1 shoots B1 (valid), B1 shoots A1 (valid), A2 casts sonar & shoots B2 (valid), B2 shoots A2 (valid)
    expect(room.fireShot(a1.participantId, b1.participantId, { x: 9, y: 9 }).ok).toBe(true);
    expect(room.state.activeTurnPlayerId).toBe(b1.participantId);

    // B1 cannot shoot A2 in Phase 1
    expect(room.fireShot(b1.participantId, a2.participantId, { x: 9, y: 9 }).ok).toBe(false);
    expect(room.fireShot(b1.participantId, a1.participantId, { x: 9, y: 9 }).ok).toBe(true);
    expect(room.state.activeTurnPlayerId).toBe(a2.participantId);

    // A2 gathers sonar intel & scores a hit on B2 during Phase 1
    room.state.players.get(a2.participantId)!.commander.energy = 100;
    expect(
      room.useAbility(a2.participantId, { targetPlayerId: b2.participantId, coord: { x: 1, y: 0 } }).ok
    ).toBe(true);
    expect(room.fireShot(a2.participantId, b2.participantId, { x: 0, y: 0 }).ok).toBe(true);
    expect(room.state.activeTurnPlayerId).toBe(b2.participantId);

    // B2 cannot shoot A1 in Phase 1
    expect(room.fireShot(b2.participantId, a1.participantId, { x: 8, y: 9 }).ok).toBe(false);
    expect(room.fireShot(b2.participantId, a2.participantId, { x: 9, y: 9 }).ok).toBe(true);

    // Fast-forward B1's fleet to 1 remaining cell, then A1 sinks B1's last ship!
    const b1Board = room.state.boards.get(b1.participantId)!;
    const allB1Cells = b1Board.ships.flatMap((s) => s.cells);
    const lastB1Cell = allB1Cells[allB1Cells.length - 1]!;
    for (const ship of b1Board.ships) {
      for (const c of ship.cells) {
        if (c.x === lastB1Cell.x && c.y === lastB1Cell.y) continue;
        ship.hitKeys.add(coordKey(c));
        b1Board.incomingShots.set(coordKey(c), {
          coord: c,
          state: 'hit',
          shipTemplateId: ship.templateId,
          shipOwnerId: b1.participantId
        });
      }
      if (ship.cells.every((c) => ship.hitKeys.has(coordKey(c)))) {
        ship.isSunk = true;
      }
    }

    events.length = 0;
    expect(room.state.activeTurnPlayerId).toBe(a1.participantId);
    const killB1 = room.fireShot(a1.participantId, b1.participantId, lastB1Cell);
    expect(killB1.ok).toBe(true);
    expect(room.state.players.get(b1.participantId)!.eliminated).toBe(true);

    // Transition to 2v1 flank_2v1!
    expect(
      events.some(
        (e) =>
          e.type === 'flank_attack_unlocked' &&
          e.flankingPlayerId === a1.participantId &&
          e.teammateId === a2.participantId &&
          e.targetPlayerId === b2.participantId &&
          e.flankingTeamId === 'alpha'
      )
    ).toBe(true);

    // A1 now sees B2 as sole valid target AND immediately sees A2's prior hit & sonar intel on B2!
    const flankViewA1 = sanitizeStateForPlayer(room.state, a1.participantId);
    expect(flankViewA1.team2v2?.phase).toBe('flank_2v1');
    expect(flankViewA1.team2v2?.loneSurvivorId).toBe(b2.participantId);
    expect(flankViewA1.team2v2?.validTargetsByPlayer[a1.participantId]).toEqual([b2.participantId]);
    expect(flankViewA1.team2v2?.validTargetsByPlayer[a2.participantId]).toEqual([b2.participantId]);
    expect(flankViewA1.team2v2?.validTargetsByPlayer[b2.participantId]).toEqual([
      a1.participantId,
      a2.participantId
    ]);

    // Shared board visibility: A1 sees A2's earlier hit at (0,0) and sonar zone on B2
    expect(
      flankViewA1.boards[b2.participantId]!.revealedCells.some(
        (c) => c.coord.x === 0 && c.coord.y === 0 && c.state === 'hit'
      )
    ).toBe(true);
    expect(
      flankViewA1.intelZones.some((z) => z.targetPlayerId === b2.participantId)
    ).toBe(true);

    // Clean turn rotation skips eliminated B1: A1 -> A2 -> B2 -> A1
    expect(room.state.activeTurnPlayerId).toBe(a2.participantId);
    expect(room.fireShot(a2.participantId, b2.participantId, { x: 1, y: 0 }).ok).toBe(true);

    // B2 (lone survivor) can now freely fire at A1!
    expect(room.state.activeTurnPlayerId).toBe(b2.participantId);
    expect(room.fireShot(b2.participantId, a1.participantId, { x: 8, y: 8 }).ok).toBe(true);

    // Next turn is A1, who can now directly shoot B2!
    expect(room.state.activeTurnPlayerId).toBe(a1.participantId);
    expect(room.fireShot(a1.participantId, b2.participantId, { x: 2, y: 0 }).ok).toBe(true);

    // A2's turn -> B2's turn -> B2 can also freely switch back to shooting A2!
    expect(room.state.activeTurnPlayerId).toBe(a2.participantId);
    expect(room.fireShot(a2.participantId, b2.participantId, { x: 3, y: 0 }).ok).toBe(true);
    expect(room.state.activeTurnPlayerId).toBe(b2.participantId);
    expect(room.fireShot(b2.participantId, a2.participantId, { x: 8, y: 8 }).ok).toBe(true);

    // Finish off B2's remaining ships -> Team Alpha wins!
    const b2Board = room.state.boards.get(b2.participantId)!;
    const allB2Cells = b2Board.ships.flatMap((s) => s.cells);
    const lastB2Cell = allB2Cells[allB2Cells.length - 1]!;
    for (const ship of b2Board.ships) {
      for (const c of ship.cells) {
        if (c.x === lastB2Cell.x && c.y === lastB2Cell.y) continue;
        ship.hitKeys.add(coordKey(c));
      }
      if (ship.cells.every((c) => ship.hitKeys.has(coordKey(c)))) {
        ship.isSunk = true;
      }
    }

    expect(room.state.activeTurnPlayerId).toBe(a1.participantId);
    const finishRes = room.fireShot(a1.participantId, b2.participantId, lastB2Cell);
    expect(finishRes.ok).toBe(true);
    if (finishRes.ok) {
      expect(finishRes.data.matchFinished).toBe(true);
      expect(finishRes.data.winnerTeamId).toBe('alpha');
    }

    manager.dispose();
  });
});
