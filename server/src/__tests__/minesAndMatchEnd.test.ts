import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SHARED_ARENA_BOARD_ID,
  commanderModeToFlags,
  coordKey,
  generateRandomFleetPlacement,
  type BattleRealtimeEvent,
  type Coord,
  type ShipPlacementInput
} from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import { LeaderboardStore } from '../persistence/LeaderboardStore.js';
import { RoomManager } from '../rooms/RoomManager.js';

function standardFleet(): ShipPlacementInput[] {
  return [
    { templateId: 'carrier', origin: { x: 0, y: 0 }, orientation: 'H' },
    { templateId: 'battleship', origin: { x: 0, y: 2 }, orientation: 'H' },
    { templateId: 'cruiser', origin: { x: 0, y: 4 }, orientation: 'H' },
    { templateId: 'submarine', origin: { x: 0, y: 6 }, orientation: 'H' },
    { templateId: 'destroyer', origin: { x: 0, y: 8 }, orientation: 'H' }
  ];
}

function makeTempLeaderboard(): LeaderboardStore {
  const tmpFile = path.join(
    os.tmpdir(),
    `schiffe-lb-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
  );
  return new LeaderboardStore({ filePath: tmpFile });
}

describe('Server-Authoritative Sea Mine Visibility (Fog of War)', () => {
  it('1v1: mines on a board are visible exclusively to the board owner and never sent to opponent or spectator', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-mine-1v1-p1', 'Alice');
    const p2 = manager.sessions.resolveOrCreate('tok-mine-1v1-p2', 'Bob');
    const spec = manager.sessions.resolveOrCreate('tok-mine-1v1-spec', 'Observer');

    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's-p1',
      options: {
        playerName: 'Alice',
        visibility: 'public',
        modeId: 'classic_1v1',
        minesEnabled: true,
        islandRatio: 0,
        ...commanderModeToFlags('abilities_only')
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    manager.joinRoom({
      participantId: p2.participantId,
      playerToken: p2.playerToken,
      socketId: 's-p2',
      options: { roomCode: room.roomCode, playerName: 'Bob' }
    });
    manager.joinRoom({
      participantId: spec.participantId,
      playerToken: spec.playerToken,
      socketId: 's-spec',
      options: { roomCode: room.roomCode, playerName: 'Observer', asSpectator: true }
    });

    room.selectCommander(p1.participantId, 'aegis');
    room.selectCommander(p2.participantId, 'valkyrie');
    room.setPlayerReady(p2.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    room.state.boards.get(p1.participantId)!.terrain.islands = [];
    room.state.boards.get(p2.participantId)!.terrain.islands = [];
    expect(BattleEngine.applyFleetPlacement(room.state, p1.participantId, standardFleet()).ok).toBe(true);
    expect(BattleEngine.applyFleetPlacement(room.state, p2.participantId, standardFleet()).ok).toBe(true);
    BattleEngine.beginBattle(room.state, () => 0);

    // P1's board has 2 neutral mines spawned by beginBattle; also place 1 Aegis ability mine at (9,9)
    const p1Board = room.state.boards.get(p1.participantId)!;
    const p2Board = room.state.boards.get(p2.participantId)!;
    expect(p1Board.mines.length).toBeGreaterThanOrEqual(2);
    expect(p2Board.mines.length).toBeGreaterThanOrEqual(2);

    // Pick a free open water cell on P1's board for Aegis's active sea_mine
    const occupiedP1 = new Set([
      ...p1Board.ships.flatMap((s) => s.cells).map(coordKey),
      ...p1Board.mines.map((m) => coordKey(m.coord))
    ]);
    let abilityMineCoord: Coord = { x: 9, y: 9 };
    for (let y = 9; y >= 0; y -= 1) {
      for (let x = 9; x >= 0; x -= 1) {
        if (!occupiedP1.has(coordKey({ x, y }))) {
          abilityMineCoord = { x, y };
          break;
        }
      }
      if (!occupiedP1.has(coordKey(abilityMineCoord))) break;
    }

    room.state.players.get(p1.participantId)!.commander.energy = 100;
    const placeMine = room.useAbility(p1.participantId, { coord: abilityMineCoord });
    expect(placeMine.ok).toBe(true);
    expect(p1Board.mines.length).toBeGreaterThanOrEqual(3);

    const viewP1 = sanitizeStateForPlayer(room.state, p1.participantId);
    const viewP2 = sanitizeStateForPlayer(room.state, p2.participantId);
    const viewSpec = sanitizeStateForPlayer(room.state, spec.participantId);

    // Owner sees ALL mines on their own board (neutral + ability), ZERO on opponent's board
    expect(viewP1.boards[p1.participantId]!.ownMines).toHaveLength(p1Board.mines.length);
    expect(viewP1.boards[p2.participantId]!.ownMines).toEqual([]);

    // Opponent P2 sees ALL mines on P2's own board, ZERO un-triggered mines on P1's board
    expect(viewP2.boards[p2.participantId]!.ownMines).toHaveLength(p2Board.mines.length);
    expect(viewP2.boards[p1.participantId]!.ownMines).toEqual([]);

    // Spectator sees ZERO un-triggered mines on either board
    expect(viewSpec.boards[p1.participantId]!.ownMines).toEqual([]);
    expect(viewSpec.boards[p2.participantId]!.ownMines).toEqual([]);

    // Pass turn to P2 and trigger Aegis's mine at abilityMineCoord
    const safeMissOnP2 = (() => {
      const occ = new Set([
        ...p2Board.ships.flatMap((s) => s.cells).map(coordKey),
        ...p2Board.mines.map((m) => coordKey(m.coord))
      ]);
      for (let x = 9; x >= 5; x -= 1) {
        for (let y = 9; y >= 0; y -= 1) {
          if (!occ.has(coordKey({ x, y }))) return { x, y };
        }
      }
      return { x: 9, y: 9 };
    })();
    expect(room.fireShot(p1.participantId, p2.participantId, safeMissOnP2).ok).toBe(true);
    expect(room.state.activeTurnPlayerId).toBe(p2.participantId);

    const detonate = room.fireShot(p2.participantId, p1.participantId, abilityMineCoord);
    expect(detonate.ok).toBe(true);
    if (detonate.ok) {
      expect(detonate.data.result).toBe('mine_triggered');
    }

    // After detonation, P2 sees ONLY the triggered mine marker and ZERO remaining un-triggered mines
    const viewP2After = sanitizeStateForPlayer(room.state, p2.participantId);
    const p1BoardForP2 = viewP2After.boards[p1.participantId]!;
    expect(p1BoardForP2.ownMines.filter((m) => !m.triggered)).toEqual([]);
    expect(
      p1BoardForP2.revealedCells.some(
        (c) =>
          c.coord.x === abilityMineCoord.x &&
          c.coord.y === abilityMineCoord.y &&
          c.state === 'mine_triggered'
      )
    ).toBe(true);

    manager.dispose();
  });

  it('2v2: mines on a board are visible strictly to the board owner (never to opponents or other players)', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const a1 = manager.sessions.resolveOrCreate('tok-mine-2v2-a1', 'A1');
    const a2 = manager.sessions.resolveOrCreate('tok-mine-2v2-a2', 'A2');
    const b1 = manager.sessions.resolveOrCreate('tok-mine-2v2-b1', 'B1');
    const b2 = manager.sessions.resolveOrCreate('tok-mine-2v2-b2', 'B2');

    const created = manager.createRoom({
      participantId: a1.participantId,
      playerToken: a1.playerToken,
      socketId: 's-a1',
      options: {
        playerName: 'A1',
        visibility: 'private',
        modeId: 'team_2v2',
        minesEnabled: true,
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

    room.setTeam(a1.participantId, 'alpha', a1.participantId);
    room.setTeam(a1.participantId, 'alpha', a2.participantId);
    room.setTeam(a1.participantId, 'bravo', b1.participantId);
    room.setTeam(a1.participantId, 'bravo', b2.participantId);

    room.selectCommander(a1.participantId, 'aegis');
    room.setPlayerReady(a2.participantId, true);
    room.setPlayerReady(b1.participantId, true);
    room.setPlayerReady(b2.participantId, true);
    expect(room.startMatchFromLobby(a1.participantId).ok).toBe(true);

    for (const pid of [a1.participantId, a2.participantId, b1.participantId, b2.participantId]) {
      room.state.boards.get(pid)!.terrain.islands = [];
      expect(BattleEngine.applyFleetPlacement(room.state, pid, standardFleet()).ok).toBe(true);
    }
    BattleEngine.beginBattle(room.state, () => 0);

    // Place an Aegis ability mine on A1's own board
    const a1Board = room.state.boards.get(a1.participantId)!;
    const occA1 = new Set([
      ...a1Board.ships.flatMap((s) => s.cells).map(coordKey),
      ...a1Board.mines.map((m) => coordKey(m.coord))
    ]);
    let a1MineCoord: Coord = { x: 9, y: 9 };
    for (let y = 9; y >= 0; y -= 1) {
      for (let x = 9; x >= 0; x -= 1) {
        if (!occA1.has(coordKey({ x, y }))) {
          a1MineCoord = { x, y };
          break;
        }
      }
      if (!occA1.has(coordKey(a1MineCoord))) break;
    }
    room.state.players.get(a1.participantId)!.commander.energy = 100;
    expect(room.useAbility(a1.participantId, { coord: a1MineCoord }).ok).toBe(true);

    const viewA1 = sanitizeStateForPlayer(room.state, a1.participantId);
    const viewA2 = sanitizeStateForPlayer(room.state, a2.participantId);
    const viewB1 = sanitizeStateForPlayer(room.state, b1.participantId);
    const viewB2 = sanitizeStateForPlayer(room.state, b2.participantId);

    // A1 sees all mines on A1's own board, ZERO on any other board
    expect(viewA1.boards[a1.participantId]!.ownMines).toHaveLength(a1Board.mines.length);
    expect(viewA1.boards[a2.participantId]!.ownMines).toEqual([]);
    expect(viewA1.boards[b1.participantId]!.ownMines).toEqual([]);
    expect(viewA1.boards[b2.participantId]!.ownMines).toEqual([]);

    // Neither teammate A2 nor opposing team B1/B2 receives un-triggered mines from A1's board!
    expect(viewA2.boards[a1.participantId]!.ownMines).toEqual([]);
    expect(viewB1.boards[a1.participantId]!.ownMines).toEqual([]);
    expect(viewB2.boards[a1.participantId]!.ownMines).toEqual([]);

    // Each player sees only their own board's mines
    expect(viewA2.boards[a2.participantId]!.ownMines.length).toBeGreaterThanOrEqual(2);
    expect(viewB1.boards[b1.participantId]!.ownMines.length).toBeGreaterThanOrEqual(2);
    expect(viewB2.boards[b2.participantId]!.ownMines.length).toBeGreaterThanOrEqual(2);

    manager.dispose();
  });

  it('Battle Royale: neutral mines are invisible to everyone; ability mines are visible ONLY to the player who placed them', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-mine-br-1', 'AegisHost');
    const p2 = manager.sessions.resolveOrCreate('tok-mine-br-2', 'RivalOne');
    const p3 = manager.sessions.resolveOrCreate('tok-mine-br-3', 'RivalTwo');
    const spec = manager.sessions.resolveOrCreate('tok-mine-br-spec', 'SpecBR');

    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's-br1',
      options: {
        playerName: 'AegisHost',
        visibility: 'public',
        modeId: 'battle_royale',
        maxPlayers: 3,
        minesEnabled: true,
        stormEnabled: false,
        ...commanderModeToFlags('abilities_only')
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    manager.joinRoom({
      participantId: p2.participantId,
      playerToken: p2.playerToken,
      socketId: 's-br2',
      options: { roomCode: room.roomCode, playerName: 'RivalOne' }
    });
    manager.joinRoom({
      participantId: p3.participantId,
      playerToken: p3.playerToken,
      socketId: 's-br3',
      options: { roomCode: room.roomCode, playerName: 'RivalTwo' }
    });
    manager.joinRoom({
      participantId: spec.participantId,
      playerToken: spec.playerToken,
      socketId: 's-br-spec',
      options: { roomCode: room.roomCode, playerName: 'SpecBR', asSpectator: true }
    });

    room.selectCommander(p1.participantId, 'aegis');
    room.selectCommander(p2.participantId, 'aegis');
    room.selectCommander(p3.participantId, 'valkyrie');
    room.setPlayerReady(p2.participantId, true);
    room.setPlayerReady(p3.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
    for (const pid of [p1.participantId, p2.participantId, p3.participantId]) {
      const zone = arena.deploymentZones.get(pid)!;
      const fleet = generateRandomFleetPlacement(
        room.state.modeConfig.fleet,
        arena.terrain,
        room.state.modeConfig,
        Math.random,
        {
          deploymentZone: zone,
          blockedCoords: arena.supplyCrates.map((c) => c.coord)
        }
      );
      expect(BattleEngine.applyFleetPlacement(room.state, pid, fleet).ok).toBe(true);
    }
    BattleEngine.beginBattle(room.state, () => 0);

    // Server spawned neutral map mines (ownerId === null)
    const neutralMines = arena.mines.filter((m) => m.ownerId === null && !m.triggered);
    expect(neutralMines.length).toBeGreaterThanOrEqual(2);

    // Before any ability mine is placed: NOBODY sees any un-triggered mines in Battle Royale!
    for (const viewerId of [p1.participantId, p2.participantId, p3.participantId, spec.participantId]) {
      const view = sanitizeStateForPlayer(room.state, viewerId);
      expect(view.boards[SHARED_ARENA_BOARD_ID]!.ownMines).toEqual([]);
    }

    // Now P1 (Aegis) places an ability sea mine on an open water cell
    const occupied = new Set([
      ...arena.terrain.islands.map(coordKey),
      ...arena.ships.flatMap((s) => s.cells).map(coordKey),
      ...arena.mines.map((m) => coordKey(m.coord)),
      ...arena.supplyCrates.map((c) => coordKey(c.coord))
    ]);
    let p1AbilityMine: Coord | null = null;
    for (let y = 0; y < arena.height && !p1AbilityMine; y += 1) {
      for (let x = 0; x < arena.width && !p1AbilityMine; x += 1) {
        if (!occupied.has(coordKey({ x, y }))) {
          p1AbilityMine = { x, y };
        }
      }
    }
    expect(p1AbilityMine).not.toBeNull();

    room.state.activeTurnPlayerId = p1.participantId;
    room.state.players.get(p1.participantId)!.commander.energy = 100;
    expect(room.useAbility(p1.participantId, { coord: p1AbilityMine! }).ok).toBe(true);

    // ONLY P1 sees P1's own ability mine (1 mine, NOT the neutral mines!)
    const viewP1 = sanitizeStateForPlayer(room.state, p1.participantId);
    const p1VisibleMines = viewP1.boards[SHARED_ARENA_BOARD_ID]!.ownMines;
    expect(p1VisibleMines).toHaveLength(1);
    expect(p1VisibleMines[0]!.ownerId).toBe(p1.participantId);
    expect(p1VisibleMines[0]!.coord).toEqual(p1AbilityMine);

    // P2, P3, and Spectator see ZERO mines (neither P1's ability mine nor any neutral map mines!)
    expect(sanitizeStateForPlayer(room.state, p2.participantId).boards[SHARED_ARENA_BOARD_ID]!.ownMines).toEqual([]);
    expect(sanitizeStateForPlayer(room.state, p3.participantId).boards[SHARED_ARENA_BOARD_ID]!.ownMines).toEqual([]);
    expect(sanitizeStateForPlayer(room.state, spec.participantId).boards[SHARED_ARENA_BOARD_ID]!.ownMines).toEqual([]);

    manager.dispose();
  });
});

describe('Guaranteed Match-End Lifecycle, Stats & Single Leaderboard Recording', () => {
  it('1v1 vs Bot: sinking last ship cleanly finishes match, tracks longestHitStreak & matchDurationMs, and records leaderboard strictly 1x', () => {
    const events: BattleRealtimeEvent[] = [];
    const leaderboard = makeTempLeaderboard();
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0,
      leaderboard,
      hooks: {
        sendEventToSocket: (_sid, evt) => events.push(evt)
      }
    });

    const human = manager.sessions.resolveOrCreate('tok-end-1v1-human', 'Kpt. Weber');
    const created = manager.createRoom({
      participantId: human.participantId,
      playerToken: human.playerToken,
      socketId: 's-h1',
      options: {
        playerName: 'Kpt. Weber',
        visibility: 'private',
        modeId: 'classic_1v1',
        turnRule: 'streak_on_hit',
        islandRatio: 0,
        minesEnabled: false
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;
    // Pick Valkyrie for the bot so no Ironclad flagship shield absorbs the first hit
    expect(room.addBot(human.participantId, { commanderId: 'valkyrie' }).ok).toBe(true);
    const botId = room.state.playerOrder.find((id) => id !== human.participantId)!;

    expect(room.startMatchFromLobby(human.participantId).ok).toBe(true);
    room.state.boards.get(human.participantId)!.terrain.islands = [];
    expect(BattleEngine.applyFleetPlacement(room.state, human.participantId, standardFleet()).ok).toBe(true);
    BattleEngine.beginBattle(room.state, () => 0);
    room.state.activeTurnPlayerId = human.participantId;

    // Sink every single ship of the bot sequentially in a streak
    const botBoard = room.state.boards.get(botId)!;
    const allBotShipCells = botBoard.ships.flatMap((s) => s.cells);
    expect(allBotShipCells).toHaveLength(17);

    let lastOutcomeFinished = false;
    for (let i = 0; i < allBotShipCells.length; i += 1) {
      const res = room.fireShot(human.participantId, botId, allBotShipCells[i]!);
      expect(res.ok).toBe(true);
      if (res.ok && i === allBotShipCells.length - 1) {
        lastOutcomeFinished = res.data.matchFinished;
        expect(res.data.winnerId).toBe(human.participantId);
      }
    }

    expect(lastOutcomeFinished).toBe(true);
    expect(room.state.phase).toBe('FINISHED');
    expect(room.state.winnerId).toBe(human.participantId);
    expect(room.state.victoryReason).toBe('fleet_destroyed');
    expect(room.state.activeTurnPlayerId).toBeNull();
    expect(
      events.some(
        (e) =>
          e.type === 'match_finished' &&
          e.winnerId === human.participantId &&
          e.reason === 'fleet_destroyed'
      )
    ).toBe(true);

    // Sanitized state exposes longestHitStreak, matchDurationMs, and full reveal
    const finalView = sanitizeStateForPlayer(room.state, human.participantId);
    expect(finalView.phase).toBe('FINISHED');
    expect(finalView.matchDurationMs).toBeGreaterThanOrEqual(0);
    const myStat = finalView.stats.find((s) => s.playerId === human.participantId)!;
    expect(myStat.shotsFired).toBe(17);
    expect(myStat.hits).toBe(17);
    expect(myStat.accuracyPercent).toBe(100);
    expect(myStat.shipsSunk).toBe(5);
    expect(myStat.longestHitStreak).toBe(17);

    // Leaderboard recorded strictly 1x (and firing again is rejected as INVALID_PHASE)
    const lateShot = room.fireShot(human.participantId, botId, { x: 9, y: 9 });
    expect(lateShot.ok).toBe(false);
    const lb = leaderboard.getLeaderboard('all', human.playerToken);
    expect(lb.entries).toHaveLength(1);
    expect(lb.entries[0]!.matchesPlayed).toBe(1);
    expect(lb.entries[0]!.wins).toBe(1);

    manager.dispose();
  });

  it('Battle Royale (3 players): eliminating the last opponent guarantees phase=FINISHED and match_finished event', () => {
    const events: BattleRealtimeEvent[] = [];
    const leaderboard = makeTempLeaderboard();
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0,
      leaderboard,
      hooks: {
        sendEventToSocket: (_sid, evt) => events.push(evt)
      }
    });

    const p1 = manager.sessions.resolveOrCreate('tok-end-br-1', 'Alpha');
    const p2 = manager.sessions.resolveOrCreate('tok-end-br-2', 'Bravo');
    const p3 = manager.sessions.resolveOrCreate('tok-end-br-3', 'Charlie');

    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's-1',
      options: {
        playerName: 'Alpha',
        visibility: 'public',
        modeId: 'battle_royale',
        maxPlayers: 3,
        turnRule: 'streak_on_hit',
        stormEnabled: false,
        minesEnabled: false
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    manager.joinRoom({
      participantId: p2.participantId,
      playerToken: p2.playerToken,
      socketId: 's-2',
      options: { roomCode: room.roomCode, playerName: 'Bravo' }
    });
    manager.joinRoom({
      participantId: p3.participantId,
      playerToken: p3.playerToken,
      socketId: 's-3',
      options: { roomCode: room.roomCode, playerName: 'Charlie' }
    });

    room.selectCommander(p1.participantId, 'valkyrie');
    room.selectCommander(p2.participantId, 'valkyrie');
    room.selectCommander(p3.participantId, 'valkyrie');
    room.setPlayerReady(p2.participantId, true);
    room.setPlayerReady(p3.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
    for (const pid of [p1.participantId, p2.participantId, p3.participantId]) {
      const zone = arena.deploymentZones.get(pid)!;
      const fleet = generateRandomFleetPlacement(
        room.state.modeConfig.fleet,
        arena.terrain,
        room.state.modeConfig,
        Math.random,
        {
          deploymentZone: zone,
          blockedCoords: arena.supplyCrates.map((c) => c.coord)
        }
      );
      expect(BattleEngine.applyFleetPlacement(room.state, pid, fleet).ok).toBe(true);
    }
    BattleEngine.beginBattle(room.state, () => 0);
    room.state.activeTurnPlayerId = p1.participantId;

    const enemyCells = arena.ships
      .filter((s) => s.ownerId !== p1.participantId)
      .flatMap((s) => s.cells);

    for (const cell of enemyCells) {
      const res = room.fireShot(p1.participantId, SHARED_ARENA_BOARD_ID, cell);
      expect(res.ok).toBe(true);
    }

    expect(room.state.phase).toBe('FINISHED');
    expect(room.state.winnerId).toBe(p1.participantId);
    expect(room.state.victoryReason).toBe('last_standing');
    expect(
      events.some(
        (e) =>
          e.type === 'match_finished' &&
          e.winnerId === p1.participantId &&
          e.reason === 'last_standing'
      )
    ).toBe(true);

    // Pure PvP Battle Royale recorded strictly 1x for all 3 players
    const lbPvp = leaderboard.getLeaderboard('pvp', p1.playerToken);
    expect(lbPvp.entries).toHaveLength(3);
    expect(lbPvp.selfEntry).not.toBeNull();
    expect(lbPvp.selfEntry!.matchesPlayed).toBe(1);
    expect(lbPvp.selfEntry!.wins).toBe(1);

    manager.dispose();
  });
});
