import { describe, expect, it } from 'vitest';
import type { ShipPlacementInput } from '@schiffe/shared';
import { BattleEngine } from '../engine/BattleEngine.js';
import { sanitizeStateForPlayer } from '../engine/sanitizer.js';
import { RoomManager } from '../rooms/RoomManager.js';

const fleetP1: ShipPlacementInput[] = [
  { templateId: 'carrier', origin: { x: 0, y: 0 }, orientation: 'H' },
  { templateId: 'battleship', origin: { x: 0, y: 2 }, orientation: 'H' },
  { templateId: 'cruiser', origin: { x: 0, y: 4 }, orientation: 'H' },
  { templateId: 'submarine', origin: { x: 0, y: 6 }, orientation: 'H' },
  { templateId: 'destroyer', origin: { x: 0, y: 8 }, orientation: 'H' }
];

// Secret fleet placed on the right side of the board so coordinates are totally distinct
const secretFleetP2: ShipPlacementInput[] = [
  { templateId: 'carrier', origin: { x: 9, y: 0 }, orientation: 'V' },
  { templateId: 'battleship', origin: { x: 7, y: 0 }, orientation: 'V' },
  { templateId: 'cruiser', origin: { x: 5, y: 0 }, orientation: 'V' },
  { templateId: 'submarine', origin: { x: 5, y: 5 }, orientation: 'V' },
  { templateId: 'destroyer', origin: { x: 8, y: 7 }, orientation: 'V' } // (8,7) & (8,8)
];

describe('Anti-Cheat / Fog-of-War Sanitizer', () => {
  it('never leaks intact or partially hit opponent ships, private sonar intel, or playerTokens', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const s1 = manager.sessions.resolveOrCreate('SECRET_TOKEN_P1_99999', 'PlayerOne');
    const s2 = manager.sessions.resolveOrCreate('SECRET_TOKEN_P2_88888', 'PlayerTwo');
    const spec = manager.sessions.resolveOrCreate('SECRET_TOKEN_SPEC_777', 'Observer');

    const created = manager.createRoom({
      participantId: s1.participantId,
      playerToken: s1.playerToken,
      socketId: 'sock-1',
      options: {
        playerName: 'PlayerOne',
        visibility: 'public',
        turnRule: 'streak_on_hit'
      }
    });
    if (!created.ok) throw new Error('Room creation failed');

    manager.joinRoom({
      participantId: s2.participantId,
      playerToken: s2.playerToken,
      socketId: 'sock-2',
      options: { roomCode: created.data.roomCode, playerName: 'PlayerTwo' }
    });

    manager.joinRoom({
      participantId: spec.participantId,
      playerToken: spec.playerToken,
      socketId: 'sock-spec',
      options: {
        roomCode: created.data.roomCode,
        playerName: 'Observer',
        asSpectator: true
      }
    });

    const room = manager.getRoom(created.data.roomCode)!;
    room.selectCommander(s1.participantId, 'valkyrie');
    room.setPlayerReady(s2.participantId, true);
    room.startMatchFromLobby(s1.participantId);

    BattleEngine.applyFleetPlacement(room.state, s1.participantId, fleetP1);
    BattleEngine.applyFleetPlacement(room.state, s2.participantId, secretFleetP2);
    BattleEngine.beginBattle(room.state, () => 0); // P1 starts

    // P1 scores ONE hit on P2's 2-cell Destroyer at (8, 7) -> partially damaged, NOT sunk!
    const firstHit = room.fireShot(s1.participantId, s2.participantId, { x: 8, y: 7 });
    expect(firstHit.ok).toBe(true);

    // Give P1 enough energy to trigger Valkyrie's 3x3 sonar_sweep so we also verify private intel isolation
    room.state.players.get(s1.participantId)!.commander.energy = 80;
    room.useAbility(s1.participantId, {
      targetPlayerId: s2.participantId,
      coord: { x: 8, y: 7 }
    });

    const viewForP1 = sanitizeStateForPlayer(room.state, s1.participantId);
    const viewForP2 = sanitizeStateForPlayer(room.state, s2.participantId);
    const viewForSpectator = sanitizeStateForPlayer(room.state, spec.participantId);

    // 1. P1 sees all 5 of their own ships, ZERO of P2's ownShips, and ZERO sunkShips yet
    expect(viewForP1.boards[s1.participantId]!.ownShips).toHaveLength(5);
    expect(viewForP1.boards[s2.participantId]!.ownShips).toEqual([]);
    expect(viewForP1.boards[s2.participantId]!.sunkShips).toEqual([]);
    expect(viewForP1.boards[s2.participantId]!.revealedCells).toEqual([
      { coord: { x: 8, y: 7 }, state: 'hit', revealedById: s1.participantId }
    ]);

    // 2. Private Sonar Intel belongs strictly to P1 — hidden from P2 and Spectator
    expect(viewForP1.intelZones).toHaveLength(1);
    expect(viewForP2.intelZones).toEqual([]);
    expect(viewForSpectator.intelZones).toEqual([]);

    // 3. Spectator sees NO hidden ships on EITHER board during active battle
    expect(viewForSpectator.viewerRole).toBe('spectator');
    expect(viewForSpectator.boards[s1.participantId]!.ownShips).toEqual([]);
    expect(viewForSpectator.boards[s2.participantId]!.ownShips).toEqual([]);

    // 4. Zero leakage of secret session tokens in serialized payload
    const serialized = JSON.stringify({ viewForP1, viewForP2, viewForSpectator });
    expect(serialized).not.toContain('SECRET_TOKEN_P1_99999');
    expect(serialized).not.toContain('SECRET_TOKEN_P2_88888');
    expect(serialized).not.toContain('SECRET_TOKEN_SPEC_777');

    // 5. Once P1 hits (8, 8) and sinks P2's Destroyer, ONLY that sunk ship is revealed
    room.fireShot(s1.participantId, s2.participantId, { x: 8, y: 8 });
    const afterSinkP1 = sanitizeStateForPlayer(room.state, s1.participantId);
    expect(afterSinkP1.boards[s2.participantId]!.ownShips).toEqual([]);
    expect(afterSinkP1.boards[s2.participantId]!.sunkShips).toHaveLength(1);
    expect(afterSinkP1.boards[s2.participantId]!.sunkShips[0]!.templateId).toBe('destroyer');

    manager.dispose();
  });
});
