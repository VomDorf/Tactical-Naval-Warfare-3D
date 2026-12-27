import { describe, expect, it } from 'vitest';
import {
  SHARED_ARENA_BOARD_ID,
  type CommanderId,
  type ShipPlacementInput
} from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { processStormAndCratesRoundTick } from '../engine/modes/stormAndCrates.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import { RoomManager } from '../rooms/RoomManager.js';

function fleetA(): ShipPlacementInput[] {
  return [
    { templateId: 'carrier', origin: { x: 0, y: 0 }, orientation: 'H' }, // (0..4, 0)
    { templateId: 'battleship', origin: { x: 0, y: 2 }, orientation: 'H' }, // (0..3, 2)
    { templateId: 'cruiser', origin: { x: 0, y: 4 }, orientation: 'H' }, // (0..2, 4)
    { templateId: 'submarine', origin: { x: 0, y: 6 }, orientation: 'H' }, // (0..2, 6)
    { templateId: 'destroyer', origin: { x: 0, y: 8 }, orientation: 'H' } // (0..1, 8)
  ];
}

function create1v1WithCommanders(
  cmd1: CommanderId,
  cmd2: CommanderId,
  options?: {
    turnRule?: 'alternating' | 'streak_on_hit' | 'salvo';
    decoyP1?: { x: number; y: number } | null;
    decoyP2?: { x: number; y: number } | null;
  }
) {
  const manager = new RoomManager({
    reconnectGraceMs: 60_000,
    roomIdleTtlMs: 60_000,
    botTurnDelayMs: 0,
    cleanupIntervalMs: 0
  });

  const s1 = manager.sessions.resolveOrCreate(`tok-p1-${cmd1}`, 'P1');
  const s2 = manager.sessions.resolveOrCreate(`tok-p2-${cmd2}`, 'P2');

  const created = manager.createRoom({
    participantId: s1.participantId,
    playerToken: s1.playerToken,
    socketId: 'sock-1',
    options: {
      playerName: 'P1',
      visibility: 'private',
      allowAdjacentShips: false,
      turnRule: options?.turnRule ?? 'alternating',
      allowCommanders: true
    }
  });
  if (!created.ok) throw new Error('createRoom failed');
  const room = manager.getRoom(created.data.roomCode)!;

  manager.joinRoom({
    participantId: s2.participantId,
    playerToken: s2.playerToken,
    socketId: 'sock-2',
    options: {
      roomCode: created.data.roomCode,
      playerName: 'P2',
      password: room.state.password ?? undefined
    }
  });

  room.selectCommander(s1.participantId, cmd1);
  room.selectCommander(s2.participantId, cmd2);
  room.setPlayerReady(s2.participantId, true);
  room.startMatchFromLobby(s1.participantId);

  BattleEngine.applyFleetPlacement(room.state, s1.participantId, fleetA(), options?.decoyP1 ?? null);
  BattleEngine.applyFleetPlacement(room.state, s2.participantId, fleetA(), options?.decoyP2 ?? null);
  BattleEngine.beginBattle(room.state, () => 0);

  return { manager, room, p1: s1.participantId, p2: s2.participantId };
}

describe('Phase 2 Commanders (All 5 Authoritative & FoW-safe)', () => {
  it('Ironclad: flagship absorbs 1st hit and emergency_repair heals damaged segment', () => {
    const { manager, room, p1, p2 } = create1v1WithCommanders('valkyrie', 'ironclad');

    // P1 fires at Ironclad's flagship (carrier at 0,0) -> absorbed by shield!
    const first = room.fireShot(p1, p2, { x: 0, y: 0 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.result).toBe('shield_absorbed');
    expect(first.data.shieldAbsorbed).toBe(true);
    expect(room.state.players.get(p2)!.commander.flagshipShieldActive).toBe(false);

    // P2 misses
    room.fireShot(p2, p1, { x: 9, y: 9 });

    // P1 fires at (0,0) again -> now it hits!
    const second = room.fireShot(p1, p2, { x: 0, y: 0 });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.result).toBe('hit');

    // P2 (Ironclad) repairs (0,0)
    room.state.players.get(p2)!.commander.energy = 80;
    const repair = room.useAbility(p2, { coord: { x: 0, y: 0 } });
    expect(repair.ok).toBe(true);
    if (!repair.ok) return;
    expect(repair.data.repairedCoord).toEqual({ x: 0, y: 0 });

    const p2Carrier = room.state.boards.get(p2)!.ships.find((s) => s.templateId === 'carrier')!;
    expect(p2Carrier.hitKeys.size).toBe(0);
    // Repaired cell is marked 'repaired' (wasRepaired: true, never 'miss') so it stays clearly retargetable
    const repairedRecord = room.state.boards.get(p2)!.incomingShots.get('0,0');
    expect(repairedRecord?.state).toBe('repaired');
    expect(repairedRecord?.wasRepaired).toBe(true);

    manager.dispose();
  });

  it('Valkyrie: sunk ship auto-reveals 8-way neighbors and 3x3 sonar_sweep returns segment count', () => {
    const { manager, room, p1, p2 } = create1v1WithCommanders('valkyrie', 'kraken', {
      turnRule: 'streak_on_hit'
    });

    // Give Valkyrie enough energy for 3x3 sonar_sweep centered at (1,1)
    // Carrier occupies (0,0),(1,0),(2,0); Battleship occupies (0,2),(1,2),(2,2) => 6 segments in 3x3 around (1,1)
    room.state.players.get(p1)!.commander.energy = 80;
    const sonar = room.useAbility(p1, { targetPlayerId: p2, coord: { x: 1, y: 1 } });
    expect(sonar.ok).toBe(true);
    if (!sonar.ok) return;
    expect(sonar.data.intelZone?.jammed).toBe(false);
    expect(sonar.data.intelZone?.detectedSegments).toBe(6);

    // Sink P2's destroyer at (0,8) and (1,8) -> should auto-reveal water neighbors around (0..1, 8)
    room.fireShot(p1, p2, { x: 0, y: 8 });
    const sink = room.fireShot(p1, p2, { x: 1, y: 8 });
    expect(sink.ok).toBe(true);
    if (!sink.ok) return;
    expect(sink.data.result).toBe('sunk');
    expect((sink.data.revealedNeighbors ?? []).length).toBeGreaterThanOrEqual(5);
    expect(room.state.boards.get(p2)!.incomingShots.get('2,8')?.state).toBe('miss');
    expect(room.state.boards.get(p2)!.incomingShots.get('0,9')?.state).toBe('miss');

    manager.dispose();
  });

  it('Kraken: +20% energy on hit and 5-cell cross_salvo hits multiple cells', () => {
    const { manager, room, p1, p2 } = create1v1WithCommanders('kraken', 'valkyrie');

    // Starting 20 + onTurnStart 15 = 35
    expect(room.state.players.get(p1)!.commander.energy).toBe(35);

    // Hit on (0,8) grants 20 * 1.2 = 24 energy -> 59
    room.fireShot(p1, p2, { x: 0, y: 8 });
    expect(room.state.players.get(p1)!.commander.energy).toBe(59);

    // P2 misses
    room.fireShot(p2, p1, { x: 9, y: 9 });

    // P1 turn 2 start +15 = 74 >= 70 cost for cross_salvo!
    // Center at (1, 0) hits (1,0), (0,0), (2,0) on carrier + misses (1,1) => 3 hits, 1 miss
    const salvo = room.useAbility(p1, { targetPlayerId: p2, coord: { x: 1, y: 0 } });
    expect(salvo.ok).toBe(true);
    if (!salvo.ok) return;
    const hits = (salvo.data.salvoImpacts ?? []).filter((i) => i.result === 'hit');
    expect(hits.length).toBe(3);

    manager.dispose();
  });

  it('Mirage: decoy buoy shows hit without counting as ship, and evasive_maneuver relocates undamaged ship', () => {
    const { manager, room, p1, p2 } = create1v1WithCommanders('mirage', 'valkyrie', {
      decoyP1: { x: 9, y: 9 }
    });

    // P1 sees own decoy, P2 does NOT
    const p1View = sanitizeStateForPlayer(room.state, p1);
    const p2View = sanitizeStateForPlayer(room.state, p2);
    expect(p1View.boards[p1]!.ownDecoys).toHaveLength(1);
    expect(p2View.boards[p1]!.ownDecoys).toEqual([]);

    // P1 uses evasive_maneuver to move undamaged destroyer from (0,8) to (2,8) (distance 2)
    room.state.players.get(p1)!.commander.energy = 80;
    const move = room.useAbility(p1, {
      shipTemplateId: 'destroyer',
      coord: { x: 2, y: 8 },
      orientation: 'H'
    });
    expect(move.ok).toBe(true);
    const movedShip = room.state.boards.get(p1)!.ships.find((s) => s.templateId === 'destroyer')!;
    expect(movedShip.origin).toEqual({ x: 2, y: 8 });

    // P1 shoots and ends turn
    room.fireShot(p1, p2, { x: 9, y: 9 });

    // P2 shoots Mirage's decoy at (9,9) -> appears as 'hit' to P2, but no ship is damaged!
    const decoyShot = room.fireShot(p2, p1, { x: 9, y: 9 });
    expect(decoyShot.ok).toBe(true);
    if (!decoyShot.ok) return;
    expect(decoyShot.data.result).toBe('hit');
    expect(room.state.players.get(p1)!.commander.decoyTriggered).toBe(true);
    expect(room.state.boards.get(p1)!.ships.every((s) => s.hitKeys.size === 0)).toBe(true);

    manager.dispose();
  });

  it('Aegis: flagship jams enemy sonar sweep and hidden sea_mine drains energy & cancels streak', () => {
    const { manager, room, p1, p2 } = create1v1WithCommanders('aegis', 'valkyrie', {
      turnRule: 'streak_on_hit'
    });

    // Aegis (p1) places hidden sea mine at (9, 9)
    room.state.players.get(p1)!.commander.energy = 80;
    const mineRes = room.useAbility(p1, { coord: { x: 9, y: 9 } });
    expect(mineRes.ok).toBe(true);
    expect(room.state.players.get(p1)!.commander.activeMinesCount).toBe(1);

    // P2 cannot see P1's armed sea mine
    expect(sanitizeStateForPlayer(room.state, p2).boards[p1]!.ownMines).toEqual([]);
    expect(sanitizeStateForPlayer(room.state, p1).boards[p1]!.ownMines).toHaveLength(1);

    // P1 misses to pass turn to P2 (Valkyrie)
    room.fireShot(p1, p2, { x: 9, y: 9 });

    // P2 (Valkyrie) runs 3x3 sonar near Aegis's flagship (carrier at 0..4, 0) -> JAMMED!
    room.state.players.get(p2)!.commander.energy = 90;
    const jammedScan = room.useAbility(p2, { targetPlayerId: p1, coord: { x: 2, y: 1 } });
    expect(jammedScan.ok).toBe(true);
    if (!jammedScan.ok) return;
    expect(jammedScan.data.intelZone?.jammed).toBe(true);
    expect(jammedScan.data.intelZone?.detectedSegments).toBeNull();

    // P2 shoots Aegis's hidden sea mine at (9,9) -> energy drained, bonus turn cancelled!
    const energyBefore = room.state.players.get(p2)!.commander.energy;
    const mineHit = room.fireShot(p2, p1, { x: 9, y: 9 });
    expect(mineHit.ok).toBe(true);
    if (!mineHit.ok) return;
    expect(mineHit.data.result).toBe('mine_triggered');
    expect(mineHit.data.mineTriggered).toBe(true);
    expect(mineHit.data.bonusTurnGranted).toBe(false);
    expect(room.state.players.get(p2)!.commander.energy).toBeLessThan(energyBefore);
    expect(room.state.activeTurnPlayerId).toBe(p1);

    manager.dispose();
  });
});

describe('Phase 2 Modes: 2v2 Team Sanitizing, Battle Royale Storm/Crates, Salvo & Comms', () => {
  it('team_2v2: shares allied ships & sonar intel within team, hides from enemies and spectators', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-2v2-1', 'A1');
    const p2 = manager.sessions.resolveOrCreate('tok-2v2-2', 'B1');
    const p3 = manager.sessions.resolveOrCreate('tok-2v2-3', 'A2');
    const p4 = manager.sessions.resolveOrCreate('tok-2v2-4', 'B2');
    const spec = manager.sessions.resolveOrCreate('tok-2v2-spec', 'Spec');

    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 's1',
      options: { playerName: 'A1', visibility: 'public', modeId: 'team_2v2' }
    });
    if (!created.ok) throw new Error('create failed');
    const code = created.data.roomCode;

    for (const [s, sock] of [
      [p2, 's2'],
      [p3, 's3'],
      [p4, 's4']
    ] as const) {
      manager.joinRoom({
        participantId: s.participantId,
        playerToken: s.playerToken,
        socketId: sock,
        options: { roomCode: code, playerName: s.playerName }
      });
    }
    manager.joinRoom({
      participantId: spec.participantId,
      playerToken: spec.playerToken,
      socketId: 's-spec',
      options: { roomCode: code, playerName: 'Spec', asSpectator: true }
    });

    const room = manager.getRoom(code)!;
    // Assign teams explicitly: p1 & p3 = alpha, p2 & p4 = bravo
    room.setTeam(p1.participantId, 'alpha', p1.participantId);
    room.setTeam(p1.participantId, 'bravo', p2.participantId);
    room.setTeam(p1.participantId, 'alpha', p3.participantId);
    room.setTeam(p1.participantId, 'bravo', p4.participantId);
    room.selectCommander(p1.participantId, 'valkyrie');

    room.setPlayerReady(p2.participantId, true);
    room.setPlayerReady(p3.participantId, true);
    room.setPlayerReady(p4.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    // Clear generated islands for deterministic test placement
    for (const board of room.state.boards.values()) {
      board.terrain.islands = [];
    }

    for (const pid of [p1.participantId, p2.participantId, p3.participantId, p4.participantId]) {
      BattleEngine.applyFleetPlacement(room.state, pid, fleetA());
    }
    BattleEngine.beginBattle(room.state, () => 0);

    // Interleaved turn order: alpha, bravo, alpha, bravo
    expect(room.state.turnOrder).toEqual([
      p1.participantId,
      p2.participantId,
      p3.participantId,
      p4.participantId
    ]);

    // A1 uses Valkyrie sonar on B1
    room.state.players.get(p1.participantId)!.commander.energy = 80;
    const scan = room.useAbility(p1.participantId, {
      targetPlayerId: p2.participantId,
      coord: { x: 1, y: 1 }
    });
    expect(scan.ok).toBe(true);

    const viewA2 = sanitizeStateForPlayer(room.state, p3.participantId);
    const viewB1 = sanitizeStateForPlayer(room.state, p2.participantId);
    const viewSpec = sanitizeStateForPlayer(room.state, spec.participantId);

    // A2 (alpha) sees A1's ships and A1's sonar intel, NOT B1's ships!
    expect(viewA2.boards[p1.participantId]!.ownShips).toHaveLength(5);
    expect(viewA2.boards[p2.participantId]!.ownShips).toEqual([]);
    expect(viewA2.intelZones).toHaveLength(1);

    // B1 (bravo) and Spectator do NOT see alpha's ships or alpha's intel!
    expect(viewB1.boards[p1.participantId]!.ownShips).toEqual([]);
    expect(viewB1.intelZones).toEqual([]);
    expect(viewSpec.boards[p1.participantId]!.ownShips).toEqual([]);
    expect(viewSpec.intelZones).toEqual([]);

    manager.dispose();
  });

  it('battle_royale: 18x18 shared arena, shrinking storm damages outside ships, and supply crates grant rewards', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-br-1', 'BR1');
    const p2 = manager.sessions.resolveOrCreate('tok-br-2', 'BR2');
    const p3 = manager.sessions.resolveOrCreate('tok-br-3', 'BR3');

    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 'br-1',
      options: { playerName: 'BR1', visibility: 'public', modeId: 'battle_royale' }
    });
    if (!created.ok) throw new Error('BR create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    manager.joinRoom({
      participantId: p2.participantId,
      playerToken: p2.playerToken,
      socketId: 'br-2',
      options: { roomCode: room.roomCode, playerName: 'BR2' }
    });
    manager.joinRoom({
      participantId: p3.participantId,
      playerToken: p3.playerToken,
      socketId: 'br-3',
      options: { roomCode: room.roomCode, playerName: 'BR3' }
    });

    room.setPlayerReady(p2.participantId, true);
    room.setPlayerReady(p3.participantId, true);
    expect(room.startMatchFromLobby(p1.participantId).ok).toBe(true);

    const arena = room.state.boards.get(SHARED_ARENA_BOARD_ID)!;
    expect(arena.width).toBe(18);
    expect(arena.height).toBe(18);
    expect(arena.terrain.storm).toBeDefined();
    expect(arena.supplyCrates.length).toBeGreaterThanOrEqual(3);

    // Clear islands/crates/sectors for deterministic test placement & add 1 known extra_shot crate
    arena.terrain.islands = [];
    arena.deploymentZones.clear();
    arena.supplyCrates = [
      {
        id: 'crate-test-1',
        coord: { x: 10, y: 10 },
        reward: 'extra_shot',
        amount: 1,
        collected: false
      }
    ];

    // Place P1 at top-left edge (0,0) so storm shrink will damage P1's carrier!
    BattleEngine.applyFleetPlacement(room.state, p1.participantId, fleetA());
    BattleEngine.applyFleetPlacement(
      room.state,
      p2.participantId,
      fleetA().map((s) => ({ ...s, origin: { x: s.origin.x + 6, y: s.origin.y } }))
    );
    BattleEngine.applyFleetPlacement(
      room.state,
      p3.participantId,
      fleetA().map((s) => ({ ...s, origin: { x: s.origin.x + 12, y: s.origin.y } }))
    );
    BattleEngine.beginBattle(room.state, () => 0);

    // P1 shoots the extra_shot crate at (10,10) -> stays P1's turn!
    const crateShot = room.fireShot(p1.participantId, SHARED_ARENA_BOARD_ID, { x: 10, y: 10 });
    expect(crateShot.ok).toBe(true);
    if (!crateShot.ok) return;
    expect(crateShot.data.result).toBe('crate_collected');
    expect(crateShot.data.crateReward).toBe('extra_shot');
    expect(room.state.activeTurnPlayerId).toBe(p1.participantId);
    expect(room.state.shotsRemainingThisTurn).toBe(1);

    // Force storm shrink tick centered at (8,8) -> safe zone shrinks by 2 on each axis and damages ships on row 0 / col 0!
    arena.terrain.storm!.targetCenter = { x: 8, y: 8 };
    arena.terrain.storm!.nextBounds = { minX: 1, minY: 1, maxX: 16, maxY: 16 };
    arena.terrain.storm!.nextShrinkInRounds = 1;
    const stormEvents = processStormAndCratesRoundTick(room.state);
    const stormEvt = stormEvents.find((e) => e.type === 'storm_updated');
    expect(stormEvt).toBeDefined();
    if (stormEvt && stormEvt.type === 'storm_updated') {
      expect(stormEvt.storm.minX).toBe(1);
      expect(stormEvt.storm.maxX).toBe(16);
      expect(stormEvt.damagedCells.length).toBeGreaterThan(0);
    }

    manager.dispose();
  });

  it('salvo mode: grants shots equal to alive ships and decrements turn cleanly', () => {
    const { manager, room, p1, p2 } = create1v1WithCommanders('valkyrie', 'kraken', {
      turnRule: 'salvo'
    });

    // P1 has 5 alive ships -> 5 shots this turn!
    expect(room.state.shotsTotalThisTurn).toBe(5);
    expect(room.state.shotsRemainingThisTurn).toBe(5);

    for (let i = 0; i < 4; i += 1) {
      const res = room.fireShot(p1, p2, { x: 9, y: i });
      expect(res.ok).toBe(true);
      expect(room.state.activeTurnPlayerId).toBe(p1);
      expect(room.state.shotsRemainingThisTurn).toBe(4 - i);
    }

    // 5th shot ends P1's salvo and hands turn to P2 (also 5 shots)
    const fifth = room.fireShot(p1, p2, { x: 9, y: 4 });
    expect(fifth.ok).toBe(true);
    expect(room.state.activeTurnPlayerId).toBe(p2);
    expect(room.state.shotsTotalThisTurn).toBe(5);
    expect(room.state.shotsRemainingThisTurn).toBe(5);

    manager.dispose();
  });

  it('supports lobby:switchRole and rate-limited comms:ping / comms:quickChat', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const p1 = manager.sessions.resolveOrCreate('tok-comms-1', 'Host');
    const created = manager.createRoom({
      participantId: p1.participantId,
      playerToken: p1.playerToken,
      socketId: 'c1',
      options: { playerName: 'Host', visibility: 'public' }
    });
    if (!created.ok) throw new Error('create failed');
    const room = manager.getRoom(created.data.roomCode)!;

    // Switch role to spectator and back to player in LOBBY
    const toSpec = room.switchRole(p1.participantId, 'spectator');
    expect(toSpec.ok).toBe(true);
    expect(room.state.spectators.has(p1.participantId)).toBe(true);
    const toPlayer = room.switchRole(p1.participantId, 'player');
    expect(toPlayer.ok).toBe(true);
    expect(room.state.players.has(p1.participantId)).toBe(true);

    // Send ping + verify immediate second ping is rate limited
    const ping1 = room.sendMapPing(p1.participantId, {
      boardOwnerId: p1.participantId,
      coord: { x: 2, y: 3 },
      kind: 'attack'
    });
    expect(ping1.ok).toBe(true);
    const ping2 = room.sendMapPing(p1.participantId, {
      boardOwnerId: p1.participantId,
      coord: { x: 3, y: 3 },
      kind: 'danger'
    });
    expect(ping2.ok).toBe(false);
    if (!ping2.ok) expect(ping2.code).toBe('RATE_LIMITED');

    // Room chat works and enforces rate limit
    const chat1 = room.sendChatMessage(p1.participantId, { text: 'Starker Treffer!' });
    expect(chat1.ok).toBe(true);
    const chat2 = room.sendChatMessage(p1.participantId, { text: 'GG!' });
    expect(chat2.ok).toBe(false);
    if (!chat2.ok) expect(chat2.code).toBe('RATE_LIMITED');

    manager.dispose();
  });
});
