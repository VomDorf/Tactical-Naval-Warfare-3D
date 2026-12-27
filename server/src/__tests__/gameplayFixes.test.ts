import { describe, expect, it } from 'vitest';
import {
  COMMANDER_CATALOG,
  SHARED_ARENA_BOARD_ID,
  computeBattleRoyaleDeploymentZones,
  coordKey,
  generateRandomFleetPlacement,
  getFleetForPlayer,
  isInsideDeploymentZone,
  type Coord,
  type ShipPlacementInput
} from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { HuntAndTargetBot } from '../engine/bot/HuntAndTargetBot.js';
import { BattleRoyaleMode } from '../engine/modes/BattleRoyaleMode.js';
import { processStormAndCratesRoundTick } from '../engine/modes/stormAndCrates.js';
import { generateIslands } from '../engine/modes/terrainGenerator.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import { RoomManager } from '../rooms/RoomManager.js';

function standardLinearFleet(offsetY = 0): ShipPlacementInput[] {
  return [
    { templateId: 'carrier', origin: { x: 0, y: offsetY }, orientation: 'H' },
    { templateId: 'battleship', origin: { x: 0, y: offsetY + 2 }, orientation: 'H' },
    { templateId: 'cruiser', origin: { x: 0, y: offsetY + 4 }, orientation: 'H' },
    { templateId: 'submarine', origin: { x: 0, y: offsetY + 6 }, orientation: 'H' },
    { templateId: 'destroyer', origin: { x: 0, y: offsetY + 8 }, orientation: 'H' }
  ];
}

describe('Gameplay & UX Fixes Verification', () => {
  it('1. rejects shots on island cells without consuming turn/ammo and skips islands in Kraken cross_salvo', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-isl-1', 'Alpha');
    const p2 = manager.sessions.resolveOrCreate('tok-isl-2', 'Bravo');

    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Alpha',
        visibility: 'private',
        modeId: 'custom',
        boardWidth: 10,
        boardHeight: 10,
        commanderAbilitiesEnabled: true,
        turnRule: 'salvo'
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
        playerName: 'Bravo',
        password: room.state.password ?? undefined
      }
    });

    room.selectCommander(p1.participantId, 'kraken');
    room.selectCommander(p2.participantId, 'ironclad');
    room.setPlayerReady(p2.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    const p1Board = room.state.boards.get(p1.participantId)!;
    const p2Board = room.state.boards.get(p2.participantId)!;
    p1Board.terrain.islands = [];
    // Place islands at (6, 5) and (7, 5) on p2's board
    const islandA: Coord = { x: 6, y: 5 };
    const islandB: Coord = { x: 7, y: 5 };
    p2Board.terrain.islands = [islandA, islandB];

    expect(BattleEngine.applyFleetPlacement(room.state, p1.participantId, standardLinearFleet()).ok).toBe(true);
    expect(BattleEngine.applyFleetPlacement(room.state, p2.participantId, standardLinearFleet()).ok).toBe(true);
    BattleEngine.beginBattle(room.state, () => 0);

    expect(room.state.activeTurnPlayerId).toBe(p1.participantId);
    const shotsBefore = room.state.shotsRemainingThisTurn;
    const turnBefore = room.state.turnNumber;

    // Direct shot onto island must be strictly rejected without consuming turn or ammo
    const islandShot = room.fireShot(p1.participantId, p2.participantId, islandA);
    expect(islandShot.ok).toBe(false);
    if (!islandShot.ok) {
      expect(islandShot.code).toBe('INVALID_TARGET');
    }
    expect(room.state.activeTurnPlayerId).toBe(p1.participantId);
    expect(room.state.shotsRemainingThisTurn).toBe(shotsBefore);
    expect(room.state.turnNumber).toBe(turnBefore);
    expect(p2Board.incomingShots.has(coordKey(islandA))).toBe(false);

    // Kraken 5-cell cross centered at (6, 4) includes (6, 5) which is an island -> must skip (6, 5)
    room.state.players.get(p1.participantId)!.commander.energy = 100;
    const salvo = room.useAbility(p1.participantId, {
      targetPlayerId: p2.participantId,
      coord: { x: 6, y: 4 }
    });
    expect(salvo.ok).toBe(true);
    if (salvo.ok) {
      const impactedKeys = (salvo.data.salvoImpacts ?? []).map((i) => coordKey(i.coord));
      expect(impactedKeys).not.toContain(coordKey(islandA));
      expect(impactedKeys).toHaveLength(4);
    }
    expect(p2Board.incomingShots.has(coordKey(islandA))).toBe(false);

    manager.dispose();
  });

  it('2. bots never select island coordinates in Hunt, Target, or Ability modes', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-bot-isl', 'Human');
    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Human',
        visibility: 'private',
        modeId: 'custom',
        boardWidth: 8,
        boardHeight: 8,
        commanderAbilitiesEnabled: true
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;
    expect(room.addBot(p1.participantId, { commanderId: 'kraken' }).ok).toBe(true);
    const botId = room.state.playerOrder.find((id) => id !== p1.participantId)!;

    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);
    const humanBoard = room.state.boards.get(p1.participantId)!;

    // Surround a hit at (4,4) with 3 islands and leave only 1 water neighbor, plus scatter islands
    const islands: Coord[] = [
      { x: 4, y: 3 },
      { x: 4, y: 5 },
      { x: 3, y: 4 },
      { x: 6, y: 6 },
      { x: 7, y: 7 },
      { x: 5, y: 1 },
      { x: 6, y: 2 }
    ];
    const islandSet = new Set(islands.map(coordKey));
    humanBoard.terrain.islands = islands;

    // Place human fleet safely away from those islands
    const safeFleet = generateRandomFleetPlacement(
      room.state.modeConfig.fleet,
      humanBoard.terrain,
      room.state.modeConfig
    );
    expect(BattleEngine.applyFleetPlacement(room.state, p1.participantId, safeFleet).ok).toBe(true);
    BattleEngine.beginBattle(room.state, () => 0);

    // Seed an active hit at (5,4) adjacent to islands and test Target mode + Hunt mode across 40 picks
    humanBoard.incomingShots.set(coordKey({ x: 4, y: 4 }), {
      coord: { x: 4, y: 4 },
      state: 'hit',
      revealedById: botId
    });
    const botPlayer = room.state.players.get(botId)!;
    botPlayer.commander.energy = 100;

    for (let i = 0; i < 40; i += 1) {
      const botView = sanitizeStateForPlayer(room.state, botId);

      // Ability target check
      const abilityChoice = HuntAndTargetBot.chooseAbilityAction(botView, botId);
      if (abilityChoice?.coord) {
        expect(islandSet.has(coordKey(abilityChoice.coord))).toBe(false);
      }

      // Shot target check
      const shotChoice = HuntAndTargetBot.chooseShot(botView, botId);
      if (!shotChoice) break;
      expect(islandSet.has(coordKey(shotChoice.coord))).toBe(false);

      // Mark as targeted so the bot explores the entire board (Target -> Hunt -> Fallback)
      humanBoard.incomingShots.set(coordKey(shotChoice.coord), {
        coord: shotChoice.coord,
        state: 'miss',
        revealedById: botId
      });
    }

    manager.dispose();
  });

  it('3. Battle Royale sectors have fair buildable water distribution (max ±1 diff) and fit all 2D commander fleets', () => {
    const configs: Array<{ size: number; players: number }> = [
      { size: 18, players: 3 },
      { size: 18, players: 4 },
      { size: 18, players: 5 },
      { size: 18, players: 6 },
      { size: 22, players: 4 },
      { size: 22, players: 6 }
    ];

    for (const { size, players } of configs) {
      const zones = computeBattleRoyaleDeploymentZones(size, size, players);
      expect(zones.length).toBeGreaterThanOrEqual(players);

      const areas = zones.map((z) => (z.maxX - z.minX + 1) * (z.maxY - z.minY + 1));
      expect(Math.max(...areas) - Math.min(...areas)).toBe(0);

      const islands = generateIslands(size, size, 0.06, Math.random, zones);
      const waterCounts = zones.map((z) => {
        const area = (z.maxX - z.minX + 1) * (z.maxY - z.minY + 1);
        const islInZone = islands.filter((c) => isInsideDeploymentZone(c, z)).length;
        return area - islInZone;
      });
      expect(Math.max(...waterCounts) - Math.min(...waterCounts)).toBeLessThanOrEqual(1);

      // Verify every commander's 2D shape fleet fits inside the first sector
      for (const cmd of COMMANDER_CATALOG) {
        const fleet = getFleetForPlayer(
          { fleet: [], commanderShapesEnabled: true },
          cmd.id
        );
        const placed = generateRandomFleetPlacement(
          fleet,
          { islands },
          { boardWidth: size, boardHeight: size, allowAdjacentShips: false },
          Math.random,
          { deploymentZone: zones[0]! }
        );
        expect(placed).toHaveLength(fleet.length);
      }
    }
  });

  it('4. stormEnabled: false completely disables storm; stormEnabled: true uses random inner center, grace period & 1-round warning', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-br-nostorm-1', 'Host');
    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Host',
        visibility: 'private',
        modeId: 'battle_royale',
        boardWidth: 18,
        boardHeight: 18,
        stormEnabled: false
      }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    expect(room.state.modeConfig.storm.enabled).toBe(false);

    // Add 2 bots and start match
    expect(room.addBot(p1.participantId).ok).toBe(true);
    expect(room.addBot(p1.participantId).ok).toBe(true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
    expect(arena.terrain.storm).toBeUndefined();

    // Lock host fleet inside their deployment zone
    const hostZone = arena.deploymentZones.get(p1.participantId)!;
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
    expect(BattleEngine.applyFleetPlacement(room.state, p1.participantId, hostFleet).ok).toBe(true);
    BattleEngine.beginBattle(room.state, () => 0);

    // Run 15 round ticks -> storm must NEVER trigger or deal damage
    for (let r = 1; r <= 15; r += 1) {
      room.state.roundNumber = r;
      const evts = processStormAndCratesRoundTick(room.state);
      expect(evts.some((e) => e.type === 'storm_updated')).toBe(false);
    }
    expect(arena.terrain.storm).toBeUndefined();

    // Now verify stormEnabled: true creates fair inner targetCenter, grace period & nextBounds warning
    const brMode = new BattleRoyaleMode();
    const enabledCfg = brMode.createConfig({
      maxPlayers: 3,
      brDensity: 'compact',
      storm: { enabled: true, shrinkEveryRounds: 3, damagePerTick: 1, graceRounds: 3 }
    });
    const terrainA = brMode.generateTerrain(enabledCfg, () => 0.0);
    const terrainB = brMode.generateTerrain(enabledCfg, () => 0.99);

    expect(terrainA.storm).toBeDefined();
    expect(terrainB.storm).toBeDefined();
    expect(terrainA.storm!.targetCenter).toBeDefined();
    expect(terrainB.storm!.targetCenter).toBeDefined();
    // Different RNG seeds yield different inner target centers, both away from outer edges
    expect(terrainA.storm!.targetCenter).not.toEqual(terrainB.storm!.targetCenter);
    for (const s of [terrainA.storm!, terrainB.storm!]) {
      expect(s.targetCenter!.x).toBeGreaterThanOrEqual(4);
      expect(s.targetCenter!.x).toBeLessThanOrEqual(13);
      expect(s.targetCenter!.y).toBeGreaterThanOrEqual(4);
      expect(s.targetCenter!.y).toBeLessThanOrEqual(13);
      expect(s.nextShrinkInRounds).toBeGreaterThanOrEqual(4); // grace period
      expect(s.nextBounds).toBeDefined();
    }

    manager.dispose();
  });
});
