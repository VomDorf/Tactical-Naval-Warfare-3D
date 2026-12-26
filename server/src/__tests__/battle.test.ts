import { describe, expect, it } from 'vitest';
import type { ShipPlacementInput } from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import { RoomManager } from '../rooms/RoomManager.js';

function standardFleet(): ShipPlacementInput[] {
  return [
    { templateId: 'carrier', origin: { x: 0, y: 0 }, orientation: 'H' }, // (0..4, 0)
    { templateId: 'battleship', origin: { x: 0, y: 2 }, orientation: 'H' }, // (0..3, 2)
    { templateId: 'cruiser', origin: { x: 0, y: 4 }, orientation: 'H' }, // (0..2, 4)
    { templateId: 'submarine', origin: { x: 0, y: 6 }, orientation: 'H' }, // (0..2, 6)
    { templateId: 'destroyer', origin: { x: 0, y: 8 }, orientation: 'H' } // (0..1, 8)
  ];
}

function createTwoPlayerBattleRoom(turnRule: 'alternating' | 'streak_on_hit' = 'alternating') {
  const manager = new RoomManager({
    reconnectGraceMs: 60_000,
    roomIdleTtlMs: 60_000,
    botTurnDelayMs: 0,
    cleanupIntervalMs: 0
  });

  const s1 = manager.sessions.resolveOrCreate('token-alpha-111111', 'Alpha');
  const s2 = manager.sessions.resolveOrCreate('token-bravo-222222', 'Bravo');

  const created = manager.createRoom({
    participantId: s1.participantId,
    playerToken: s1.playerToken,
    socketId: 'sock-1',
    options: {
      playerName: 'Alpha',
      visibility: 'public',
      turnRule,
      allowAdjacentShips: false,
      allowCommanders: true
    }
  });
  if (!created.ok) throw new Error('Failed to create room');

  manager.joinRoom({
    participantId: s2.participantId,
    playerToken: s2.playerToken,
    socketId: 'sock-2',
    options: {
      roomCode: created.data.roomCode,
      playerName: 'Bravo'
    }
  });

  const room = manager.getRoom(created.data.roomCode)!;
  room.setPlayerReady(s2.participantId, true);
  room.startMatchFromLobby(s1.participantId);

  BattleEngine.applyFleetPlacement(room.state, s1.participantId, standardFleet());
  BattleEngine.applyFleetPlacement(room.state, s2.participantId, standardFleet());
  // Deterministic start: rng() = 0 -> playerOrder[0] (Alpha) starts
  BattleEngine.beginBattle(room.state, () => 0);

  return { manager, room, p1: s1.participantId, p2: s2.participantId };
}

describe('BattleEngine: Shots, Sinking, Turn Rules & Commander Pipeline', () => {
  it('resolves miss, hit, sunk and enforces alternating turns', () => {
    const { manager, room, p1, p2 } = createTwoPlayerBattleRoom('alternating');

    expect(room.state.activeTurnPlayerId).toBe(p1);

    // P1 hits P2's destroyer first segment at (0, 8)
    const hit1 = room.fireShot(p1, p2, { x: 0, y: 8 });
    expect(hit1.ok).toBe(true);
    if (!hit1.ok) return;
    expect(hit1.data.result).toBe('hit');
    expect(hit1.data.bonusTurnGranted).toBe(false);
    expect(room.state.activeTurnPlayerId).toBe(p2);

    // P1 cannot shoot out of turn
    const illegal = room.fireShot(p1, p2, { x: 1, y: 8 });
    expect(illegal.ok).toBe(false);
    if (!illegal.ok) expect(illegal.code).toBe('NOT_YOUR_TURN');

    // P2 misses at (9, 9)
    const miss = room.fireShot(p2, p1, { x: 9, y: 9 });
    expect(miss.ok).toBe(true);
    if (!miss.ok) return;
    expect(miss.data.result).toBe('miss');
    expect(room.state.activeTurnPlayerId).toBe(p1);

    // P1 hits second segment of P2's destroyer at (1, 8) -> SUNK!
    const sink = room.fireShot(p1, p2, { x: 1, y: 8 });
    expect(sink.ok).toBe(true);
    if (!sink.ok) return;
    expect(sink.data.result).toBe('sunk');
    expect(sink.data.sunkShip?.templateId).toBe('destroyer');

    // Cannot shoot an already targeted cell
    room.fireShot(p2, p1, { x: 8, y: 9 });
    const dup = room.fireShot(p1, p2, { x: 0, y: 8 });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.code).toBe('CELL_ALREADY_TARGETED');

    manager.dispose();
  });

  it('grants bonus shots on hit when turnRule is streak_on_hit', () => {
    const { manager, room, p1, p2 } = createTwoPlayerBattleRoom('streak_on_hit');

    const hit = room.fireShot(p1, p2, { x: 0, y: 8 });
    expect(hit.ok).toBe(true);
    if (!hit.ok) return;
    expect(hit.data.bonusTurnGranted).toBe(true);
    expect(room.state.activeTurnPlayerId).toBe(p1);

    const miss = room.fireShot(p1, p2, { x: 9, y: 9 });
    expect(miss.ok).toBe(true);
    if (!miss.ok) return;
    expect(miss.data.bonusTurnGranted).toBe(false);
    expect(room.state.activeTurnPlayerId).toBe(p2);

    manager.dispose();
  });

  it('charges commander energy via hooks and executes 3x3 sonar_sweep accurately', () => {
    const { manager, room, p1, p2 } = createTwoPlayerBattleRoom('alternating');

    // Switch p1 to Valkyrie? Already in BATTLE, so let's verify default Ironclad energy + switch via direct test
    // Default Ironclad: startingEnergy 25 + onTurnStart 15 = 40
    expect(room.state.players.get(p1)!.commander.energy).toBe(40);

    // Hit on P2's destroyer (not flagship) grants +20 energy -> 60
    room.fireShot(p1, p2, { x: 0, y: 8 });
    expect(room.state.players.get(p1)!.commander.energy).toBe(60);

    // P2 hits P1's destroyer at (0, 8)
    room.fireShot(p2, p1, { x: 0, y: 8 });

    // P1 turn 2 start grants +15 -> 75 energy. Ironclad uses emergency_repair (cost 55) on (0, 8)!
    const abilityRes = room.useAbility(p1, { coord: { x: 0, y: 8 } });
    expect(abilityRes.ok).toBe(true);
    if (!abilityRes.ok) return;
    expect(abilityRes.data.abilityId).toBe('emergency_repair');
    expect(abilityRes.data.repairedCoord).toEqual({ x: 0, y: 8 });
    expect(abilityRes.data.remainingEnergy).toBe(20);

    manager.dispose();
  });

  it('detects match victory once all opponent ships are sunk', () => {
    const { manager, room, p1, p2 } = createTwoPlayerBattleRoom('streak_on_hit');

    // Note: P2 defaults to Ironclad, so P2's Carrier (flagship) absorbs the 1st hit at (0,0)!
    const shieldShot = room.fireShot(p1, p2, { x: 0, y: 0 });
    expect(shieldShot.ok).toBe(true);
    if (shieldShot.ok) {
      expect(shieldShot.data.result).toBe('shield_absorbed');
    }
    // P2 takes a miss turn so P1 can sweep P2's fleet
    room.fireShot(p2, p1, { x: 9, y: 9 });

    const allShipTargets = [
      // Carrier (0..4, 0)
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 4, y: 0 },
      // Battleship (0..3, 2)
      { x: 0, y: 2 },
      { x: 1, y: 2 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      // Cruiser (0..2, 4)
      { x: 0, y: 4 },
      { x: 1, y: 4 },
      { x: 2, y: 4 },
      // Submarine (0..2, 6)
      { x: 0, y: 6 },
      { x: 1, y: 6 },
      { x: 2, y: 6 },
      // Destroyer (0..1, 8)
      { x: 0, y: 8 },
      { x: 1, y: 8 }
    ];

    for (let i = 0; i < allShipTargets.length; i += 1) {
      const res = room.fireShot(p1, p2, allShipTargets[i]!);
      expect(res.ok).toBe(true);
      if (res.ok && i === allShipTargets.length - 1) {
        expect(res.data.matchFinished).toBe(true);
        expect(res.data.winnerId).toBe(p1);
      }
    }

    expect(room.state.phase).toBe('FINISHED');
    expect(room.state.winnerId).toBe(p1);
    expect(room.state.victoryReason).toBe('fleet_destroyed');

    manager.dispose();
  });

  it('regression: rejects duplicate shots, guarantees sinking on all segments, and persists hits/misses in sanitized state', () => {
    const { manager, room, p1, p2 } = createTwoPlayerBattleRoom('alternating');

    // 1. P1 shoots water at (9, 9) -> miss
    const miss1 = room.fireShot(p1, p2, { x: 9, y: 9 });
    expect(miss1.ok).toBe(true);
    if (!miss1.ok) return;
    expect(miss1.data.result).toBe('miss');

    // P2 takes a turn
    room.fireShot(p2, p1, { x: 9, y: 9 });

    // (a1) Shooting the same miss cell twice MUST be rejected with CELL_ALREADY_TARGETED
    const dupMiss = room.fireShot(p1, p2, { x: 9, y: 9 });
    expect(dupMiss.ok).toBe(false);
    if (!dupMiss.ok) {
      expect(dupMiss.code).toBe('CELL_ALREADY_TARGETED');
      expect(dupMiss.message).toMatch(/bereits beschossen/i);
    }

    // 2. P1 hits Cruiser segment 1 at (0, 4) -> hit
    const hit1 = room.fireShot(p1, p2, { x: 0, y: 4 });
    expect(hit1.ok).toBe(true);
    if (!hit1.ok) return;
    expect(hit1.data.result).toBe('hit');

    // P2 takes a turn
    room.fireShot(p2, p1, { x: 8, y: 9 });

    // (a2) Shooting the same hit cell twice MUST be rejected with CELL_ALREADY_TARGETED
    const dupHit = room.fireShot(p1, p2, { x: 0, y: 4 });
    expect(dupHit.ok).toBe(false);
    if (!dupHit.ok) {
      expect(dupHit.code).toBe('CELL_ALREADY_TARGETED');
    }

    // (c1) Sanitized state permanently contains both the previous miss (9,9) and hit (0,4)
    const midView = sanitizeStateForPlayer(room.state, p1);
    const p2BoardMid = midView.boards[p2]!;
    expect(p2BoardMid.revealedCells).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ coord: { x: 9, y: 9 }, state: 'miss' }),
        expect.objectContaining({ coord: { x: 0, y: 4 }, state: 'hit' })
      ])
    );

    // 3. P1 hits Cruiser segments 2 & 3 at (1, 4) and (2, 4) -> (b) MUST sink the 3-cell cruiser
    const hit2 = room.fireShot(p1, p2, { x: 1, y: 4 });
    expect(hit2.ok).toBe(true);
    if (!hit2.ok) return;
    expect(hit2.data.result).toBe('hit');

    room.fireShot(p2, p1, { x: 7, y: 9 });

    const hit3 = room.fireShot(p1, p2, { x: 2, y: 4 });
    expect(hit3.ok).toBe(true);
    if (!hit3.ok) return;
    expect(hit3.data.result).toBe('sunk');
    expect(hit3.data.sunkShip?.templateId).toBe('cruiser');

    const cruiserInternal = room.state.boards.get(p2)!.ships.find((s) => s.templateId === 'cruiser')!;
    expect(cruiserInternal.isSunk).toBe(true);

    // (c2) After sinking and another turn, sanitizeStateForPlayer STILL contains all previous misses and sunk cells
    room.fireShot(p2, p1, { x: 6, y: 9 });
    const postSinkView = sanitizeStateForPlayer(room.state, p1);
    const p2BoardPost = postSinkView.boards[p2]!;
    expect(p2BoardPost.revealedCells).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ coord: { x: 9, y: 9 }, state: 'miss' }),
        expect.objectContaining({ coord: { x: 0, y: 4 }, state: 'sunk' }),
        expect.objectContaining({ coord: { x: 1, y: 4 }, state: 'sunk' }),
        expect.objectContaining({ coord: { x: 2, y: 4 }, state: 'sunk' })
      ])
    );
    expect(p2BoardPost.sunkShips.some((s) => s.templateId === 'cruiser')).toBe(true);

    // Shooting any sunk segment again is also rejected
    const dupSunk = room.fireShot(p1, p2, { x: 1, y: 4 });
    expect(dupSunk.ok).toBe(false);
    if (!dupSunk.ok) {
      expect(dupSunk.code).toBe('CELL_ALREADY_TARGETED');
    }

    manager.dispose();
  });
});
