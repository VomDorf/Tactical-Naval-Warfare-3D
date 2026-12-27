import { describe, expect, it } from 'vitest';
import {
  COMMANDER_BY_ID,
  COMMANDER_CATALOG,
  SHARED_ARENA_BOARD_ID,
  commanderModeToFlags,
  coordKey,
  generateRandomFleetPlacement,
  type CommanderId,
  type Coord,
  type ShipPlacementInput
} from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { HuntAndTargetBot } from '../engine/bot/HuntAndTargetBot.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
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

function setup1v1(c1: CommanderId, c2: CommanderId) {
  const manager = new RoomManager({
    reconnectGraceMs: 60_000,
    roomIdleTtlMs: 60_000,
    botTurnDelayMs: 0,
    cleanupIntervalMs: 0
  });
  const p1 = manager.sessions.resolveOrCreate(`tok-3t-${c1}-1`, 'CmdOne');
  const p2 = manager.sessions.resolveOrCreate(`tok-3t-${c2}-2`, 'CmdTwo');
  const created = manager.createRoom({
    participantId: p1.participantId,
    playerToken: p1.playerToken,
    socketId: 's1',
    options: {
      playerName: 'CmdOne',
      visibility: 'private',
      modeId: 'classic_1v1',
      turnRule: 'alternating',
      islandRatio: 0,
      minesEnabled: false,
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
      playerName: 'CmdTwo',
      password: room.state.password ?? undefined
    }
  });

  room.selectCommander(p1.participantId, c1);
  room.selectCommander(p2.participantId, c2);
  room.setPlayerReady(p2.participantId, true);
  expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

  room.state.boards.get(p1.participantId)!.terrain.islands = [];
  room.state.boards.get(p2.participantId)!.terrain.islands = [];
  expect(BattleEngine.applyFleetPlacement(room.state, p1.participantId, standardFleet()).ok).toBe(true);
  expect(BattleEngine.applyFleetPlacement(room.state, p2.participantId, standardFleet()).ok).toBe(true);
  BattleEngine.beginBattle(room.state, () => 0);

  return { manager, room, p1: p1.participantId, p2: p2.participantId };
}

describe('3-Tier Commander Ability System (Low / Medium / Ultimate)', () => {
  it('defines strictly 3 distinct ordered tiers (1, 2, 3) with ascending costs for all 5 commanders', () => {
    expect(COMMANDER_CATALOG).toHaveLength(5);
    const seenIds = new Set<string>();

    for (const cmd of COMMANDER_CATALOG) {
      expect(cmd.abilities).toHaveLength(3);
      expect(cmd.maxEnergy).toBe(120);
      const [t1, t2, t3] = cmd.abilities;
      expect(t1.tier).toBe(1);
      expect(t2.tier).toBe(2);
      expect(t3.tier).toBe(3);
      expect(t1.energyCost).toBeLessThan(t2.energyCost);
      expect(t2.energyCost).toBeLessThan(t3.energyCost);
      expect(t3.energyCost).toBeLessThanOrEqual(cmd.maxEnergy);
      // Backward compatibility alias points to Tier 2
      expect(cmd.activeAbility.id).toBe(t2.id);

      for (const ab of cmd.abilities) {
        expect(seenIds.has(ab.id)).toBe(false);
        seenIds.add(ab.id);
      }
    }
    expect(seenIds.size).toBe(15);
  });

  it('rejects abilities cleanly when energy is insufficient and deducts exact tier energy on cast', () => {
    const { manager, room, p1, p2 } = setup1v1('valkyrie', 'ironclad');
    const player = room.state.players.get(p1)!;

    // Below Tier 1 cost (25) -> rejected
    player.commander.energy = 20;
    const tooLow = room.useAbility(p1, { tier: 1, targetPlayerId: p2, coord: { x: 0, y: 0 } });
    expect(tooLow.ok).toBe(false);
    if (!tooLow.ok) expect(tooLow.code).toBe('INSUFFICIENT_ENERGY');

    // Enough for Tier 1 (25) but NOT Tier 2 (50) or Tier 3 (90)
    player.commander.energy = 40;
    const t2Fail = room.useAbility(p1, { tier: 2, targetPlayerId: p2, coord: { x: 1, y: 1 } });
    expect(t2Fail.ok).toBe(false);
    if (!t2Fail.ok) expect(t2Fail.code).toBe('INSUFFICIENT_ENERGY');

    const t3Fail = room.useAbility(p1, { tier: 3, targetPlayerId: p2, coord: { x: 2, y: 2 } });
    expect(t3Fail.ok).toBe(false);
    if (!t3Fail.ok) expect(t3Fail.code).toBe('INSUFFICIENT_ENERGY');

    // Tier 1 succeeds and deducts exactly 25 -> 15 remaining
    const t1Ok = room.useAbility(p1, { tier: 1, targetPlayerId: p2, coord: { x: 0, y: 0 } });
    expect(t1Ok.ok).toBe(true);
    if (t1Ok.ok) {
      expect(t1Ok.data.tier).toBe(1);
      expect(t1Ok.data.abilityId).toBe('recon_ping');
      expect(t1Ok.data.remainingEnergy).toBe(15);
      expect(t1Ok.data.intelZone?.width).toBe(2);
      expect(t1Ok.data.intelZone?.height).toBe(2);
      expect(t1Ok.data.intelZone?.detectedSegments).toBe(2); // Carrier at (0,0) & (1,0)
    }

    manager.dispose();
  });

  it('Ironclad: Tier 1 reactive armor absorbs a hit; Tier 3 Fortress Protocol repairs 2 hits & adds armor', () => {
    const { manager, room, p1, p2 } = setup1v1('ironclad', 'valkyrie');
    const p1State = room.state.players.get(p1)!;

    // Tier 1: Reactive Plating on battleship cell (0, 2)
    p1State.commander.energy = 30;
    const t1 = room.useAbility(p1, { tier: 1, coord: { x: 0, y: 2 } });
    expect(t1.ok).toBe(true);
    if (t1.ok) {
      expect(t1.data.abilityId).toBe('armor_plate');
      expect(t1.data.remainingEnergy).toBe(5);
    }

    // P1 misses, P2 fires at armored (0, 2) -> absorbed!
    room.fireShot(p1, p2, { x: 9, y: 9 });
    const absorbed = room.fireShot(p2, p1, { x: 0, y: 2 });
    expect(absorbed.ok).toBe(true);
    if (absorbed.ok) {
      expect(absorbed.data.result).toBe('shield_absorbed');
      expect(absorbed.data.shieldAbsorbed).toBe(true);
    }

    // Damage 2 cells on P1's cruiser (0,4) and (1,4) and turn off flagship shield
    const p1Board = room.state.boards.get(p1)!;
    const cruiser = p1Board.ships.find((s) => s.templateId === 'cruiser')!;
    cruiser.hitKeys.add(coordKey({ x: 0, y: 4 }));
    cruiser.hitKeys.add(coordKey({ x: 1, y: 4 }));
    p1State.commander.flagshipShieldActive = false;
    p1State.commander.cooldownRemaining = 0;
    p1State.commander.usedThisTurn = false;
    p1State.commander.energy = 100;

    // Tier 3: Fortress Protocol repairs both segments & restores flagship shield + adds armor
    const t3 = room.useAbility(p1, { tier: 3 });
    expect(t3.ok).toBe(true);
    if (t3.ok) {
      expect(t3.data.abilityId).toBe('fortress_overdrive');
      expect(t3.data.remainingEnergy).toBe(10);
      expect(t3.data.repairedCoords).toHaveLength(2);
      expect(t3.data.armoredCoords?.length).toBeGreaterThanOrEqual(1);
    }
    expect(cruiser.hitKeys.size).toBe(0);
    expect(p1State.commander.flagshipShieldActive).toBe(true);

    manager.dispose();
  });

  it('Valkyrie: Tier 3 Deep Satellite Sweep scans 5x5, clears open water & lands 1 precision airstrike', () => {
    const { manager, room, p1, p2 } = setup1v1('valkyrie', 'kraken');
    const p1State = room.state.players.get(p1)!;
    p1State.commander.energy = 100;

    const t3 = room.useAbility(p1, { tier: 3, targetPlayerId: p2, coord: { x: 2, y: 2 } });
    expect(t3.ok).toBe(true);
    if (t3.ok) {
      expect(t3.data.abilityId).toBe('orbital_recon');
      // 100 starting + 20 from precision airstrike hit - 90 cost = 30
      expect(t3.data.remainingEnergy).toBe(30);
      expect(t3.data.intelZone?.width).toBe(5);
      expect(t3.data.intelZone?.height).toBe(5);
      expect(t3.data.salvoImpacts).toHaveLength(1);
      expect(['hit', 'sunk']).toContain(t3.data.salvoImpacts![0]!.result);
    }

    const p2Board = room.state.boards.get(p2)!;
    const revealedMisses = Array.from(p2Board.incomingShots.values()).filter(
      (s) => s.state === 'miss'
    );
    expect(revealedMisses.length).toBeGreaterThanOrEqual(1);

    manager.dispose();
  });

  it('Kraken: Tier 1 Twin Broadside fires 2 cells; Tier 3 3x3 Barrage fires up to 9 cells skipping islands', () => {
    const { manager, room, p1, p2 } = setup1v1('kraken', 'valkyrie');
    const p1State = room.state.players.get(p1)!;
    const p2Board = room.state.boards.get(p2)!;
    p2Board.terrain.islands = [{ x: 7, y: 7 }];

    // Tier 1: Double Shot at (0, 8) horizontal hits both cells of P2's Destroyer -> sinks it!
    p1State.commander.energy = 35;
    const t1 = room.useAbility(p1, {
      tier: 1,
      targetPlayerId: p2,
      coord: { x: 0, y: 8 },
      orientation: 0
    });
    expect(t1.ok).toBe(true);
    if (t1.ok) {
      expect(t1.data.abilityId).toBe('double_shot');
      expect(t1.data.salvoImpacts).toHaveLength(2);
      expect(t1.data.salvoImpacts!.some((i) => i.result === 'sunk')).toBe(true);
    }

    // Tier 3: 3x3 Fleet Barrage centered at (6, 7) skips island (7, 7) -> 8 cells impacted
    p1State.commander.usedThisTurn = false;
    p1State.commander.cooldownRemaining = 0;
    p1State.commander.energy = 110;
    const t3 = room.useAbility(p1, {
      tier: 3,
      targetPlayerId: p2,
      coord: { x: 6, y: 7 }
    });
    expect(t3.ok).toBe(true);
    if (t3.ok) {
      expect(t3.data.abilityId).toBe('broadside_barrage');
      expect(t3.data.remainingEnergy).toBe(10);
      expect(t3.data.salvoImpacts).toHaveLength(8);
      expect(t3.data.salvoImpacts!.some((i) => i.coord.x === 7 && i.coord.y === 7)).toBe(false);
    }

    manager.dispose();
  });

  it('Mirage: Tier 1 deploys extra holo-decoy; Tier 3 Phantom Veil relocates up to 5 tiles & leaves decoy behind', () => {
    const { manager, room, p1 } = setup1v1('mirage', 'valkyrie');
    const p1State = room.state.players.get(p1)!;
    const p1Board = room.state.boards.get(p1)!;

    // Tier 1: Deploy Holo-Decoy at (9, 9)
    p1State.commander.energy = 30;
    const t1 = room.useAbility(p1, { tier: 1, coord: { x: 9, y: 9 } });
    expect(t1.ok).toBe(true);
    if (t1.ok) {
      expect(t1.data.abilityId).toBe('deploy_decoy');
      expect(t1.data.decoyPlaced).toBe(true);
      expect(t1.data.remainingEnergy).toBe(5);
    }
    expect(p1Board.decoys).toHaveLength(1);

    // Tier 3: Phantom Shift moves destroyer from (0, 8) to (5, 8) (distance 5!) & drops decoy at (0, 8)
    p1State.commander.usedThisTurn = false;
    p1State.commander.cooldownRemaining = 0;
    p1State.commander.energy = 90;
    const t3 = room.useAbility(p1, {
      tier: 3,
      shipTemplateId: 'destroyer',
      coord: { x: 5, y: 8 },
      orientation: 0
    });
    expect(t3.ok).toBe(true);
    if (t3.ok) {
      expect(t3.data.abilityId).toBe('phantom_shift');
      expect(t3.data.remainingEnergy).toBe(5);
      expect(t3.data.decoyPlaced).toBe(true);
    }
    expect(p1Board.decoys.some((d) => d.coord.x === 0 && d.coord.y === 8)).toBe(true);

    manager.dispose();
  });

  it('Aegis: Tier 1 EMP drains enemy energy & purges sonar; Tier 3 Minefield Cluster sets placedByPlayerId with strict Battle Royale Fog of War', () => {
    // 1. Test Tier 1 EMP Scramble in 1v1
    const duel = setup1v1('aegis', 'valkyrie');
    const aegis = duel.room.state.players.get(duel.p1)!;
    const valk = duel.room.state.players.get(duel.p2)!;
    valk.commander.energy = 60;
    duel.room.state.intelZones.push({
      id: 'intel-enemy-1',
      ownerId: duel.p2,
      targetPlayerId: duel.p1,
      origin: { x: 0, y: 0 },
      width: 3,
      height: 3,
      detectedSegments: 2,
      jammed: false,
      createdTurn: 1
    });

    aegis.commander.energy = 30;
    const t1 = duel.room.useAbility(duel.p1, { tier: 1 });
    expect(t1.ok).toBe(true);
    if (t1.ok) {
      expect(t1.data.abilityId).toBe('ecm_scramble');
      expect(t1.data.remainingEnergy).toBe(5);
      expect(t1.data.enemyEnergyDrained).toBe(20);
    }
    expect(valk.commander.energy).toBe(40);
    expect(duel.room.state.intelZones).toHaveLength(0);
    duel.manager.dispose();

    // 2. Test Tier 3 Minefield Cluster in Battle Royale (strict placedByPlayerId Fog of War!)
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });
    const b1 = manager.sessions.resolveOrCreate('tok-br-mc-1', 'AegisBR');
    const b2 = manager.sessions.resolveOrCreate('tok-br-mc-2', 'RivalBR1');
    const b3 = manager.sessions.resolveOrCreate('tok-br-mc-3', 'RivalBR2');

    const created = manager.createRoom({
      participantId: b1.participantId,
      playerToken: b1.playerToken,
      socketId: 's1',
      options: {
        playerName: 'AegisBR',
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
      participantId: b2.participantId,
      playerToken: b2.playerToken,
      socketId: 's2',
      options: { roomCode: room.roomCode, playerName: 'RivalBR1' }
    });
    manager.joinRoom({
      participantId: b3.participantId,
      playerToken: b3.playerToken,
      socketId: 's3',
      options: { roomCode: room.roomCode, playerName: 'RivalBR2' }
    });
    room.selectCommander(b1.participantId, 'aegis');
    room.setPlayerReady(b2.participantId, true);
    room.setPlayerReady(b3.participantId, true);
    expect(room.startMatchFromLobby(b1.participantId).ok).toBe(true);

    const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
    for (const pid of [b1.participantId, b2.participantId, b3.participantId]) {
      const fleet = generateRandomFleetPlacement(
        room.state.modeConfig.fleet,
        arena.terrain,
        room.state.modeConfig,
        Math.random,
        {
          deploymentZone: arena.deploymentZones.get(pid)!,
          blockedCoords: arena.supplyCrates.map((c) => c.coord)
        }
      );
      expect(BattleEngine.applyFleetPlacement(room.state, pid, fleet).ok).toBe(true);
    }
    BattleEngine.beginBattle(room.state, () => 0);

    // Find an open 3x3 clear water area for the cluster
    const occ = new Set([
      ...arena.terrain.islands.map(coordKey),
      ...arena.ships.flatMap((s) => s.cells).map(coordKey),
      ...arena.mines.map((m) => coordKey(m.coord)),
      ...arena.supplyCrates.map((c) => coordKey(c.coord))
    ]);
    let clusterCenter: Coord | null = null;
    for (let y = 1; y < arena.height - 1 && !clusterCenter; y += 1) {
      for (let x = 1; x < arena.width - 1 && !clusterCenter; x += 1) {
        if (
          !occ.has(coordKey({ x, y })) &&
          !occ.has(coordKey({ x, y: y - 1 })) &&
          !occ.has(coordKey({ x, y: y + 1 }))
        ) {
          clusterCenter = { x, y };
        }
      }
    }
    expect(clusterCenter).not.toBeNull();

    room.state.activeTurnPlayerId = b1.participantId;
    room.state.players.get(b1.participantId)!.commander.energy = 100;
    const t3 = room.useAbility(b1.participantId, { tier: 3, coord: clusterCenter! });
    expect(t3.ok).toBe(true);
    if (t3.ok) {
      expect(t3.data.abilityId).toBe('minefield_cluster');
      expect(t3.data.minesPlacedCount).toBe(3);
      expect(t3.data.remainingEnergy).toBe(10);
    }

    // All 3 placed mines carry placedByPlayerId === b1.participantId
    const b1Mines = arena.mines.filter((m) => m.placedByPlayerId === b1.participantId);
    expect(b1Mines).toHaveLength(3);

    // Strict Battle Royale Fog of War: ONLY b1 sees their 3 cluster mines; b2 & b3 see ZERO mines!
    expect(
      sanitizeStateForPlayer(room.state, b1.participantId).boards[SHARED_ARENA_BOARD_ID]!.ownMines
    ).toHaveLength(3);
    expect(
      sanitizeStateForPlayer(room.state, b2.participantId).boards[SHARED_ARENA_BOARD_ID]!.ownMines
    ).toEqual([]);
    expect(
      sanitizeStateForPlayer(room.state, b3.participantId).boards[SHARED_ARENA_BOARD_ID]!.ownMines
    ).toEqual([]);

    manager.dispose();
  });

  it('AI Bot chooses valid 3-tier abilities across commanders without throwing', () => {
    for (const cmd of COMMANDER_CATALOG) {
      const { manager, room, p1 } = setup1v1(cmd.id, 'valkyrie');
      const player = room.state.players.get(p1)!;

      // Test at Tier 1 energy (30) and Tier 3 energy (110)
      for (const energy of [30, 110]) {
        player.commander.energy = energy;
        player.commander.cooldownRemaining = 0;
        player.commander.usedThisTurn = false;
        const view = sanitizeStateForPlayer(room.state, p1);
        const choice = HuntAndTargetBot.chooseAbilityAction(view, p1, () => 0.1);
        if (choice) {
          const exec = room.useAbility(p1, choice);
          expect(exec.ok).toBe(true);
          expect(choice.tier).toBeGreaterThanOrEqual(1);
          expect(choice.tier).toBeLessThanOrEqual(3);
        }
      }

      manager.dispose();
    }
  });
});
