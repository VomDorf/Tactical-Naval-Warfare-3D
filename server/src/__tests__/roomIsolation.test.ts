import { describe, expect, it } from 'vitest';
import { STANDARD_FLEET, generateRandomFleetPlacement } from '@schiffe/shared';
import { RoomManager } from '../rooms/RoomManager.js';

describe('Multi-Room Isolation, Reconnect & Bot Full Match Loop', () => {
  it('isolates state across parallel rooms and supports seamless playerToken reconnect', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 30_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const a1 = manager.sessions.resolveOrCreate('tok-roomA-p1-0001', 'Alpha1');
    const a2 = manager.sessions.resolveOrCreate('tok-roomA-p2-0002', 'Alpha2');
    const b1 = manager.sessions.resolveOrCreate('tok-roomB-p1-0003', 'Beta1');
    const b2 = manager.sessions.resolveOrCreate('tok-roomB-p2-0004', 'Beta2');

    const rA = manager.createRoom({
      participantId: a1.participantId,
      playerToken: a1.playerToken,
      socketId: 'sock-a1',
      options: { playerName: 'Alpha1', visibility: 'public', turnRule: 'alternating' }
    });
    const rB = manager.createRoom({
      participantId: b1.participantId,
      playerToken: b1.playerToken,
      socketId: 'sock-b1',
      options: { playerName: 'Beta1', visibility: 'private', turnRule: 'streak_on_hit' }
    });

    expect(rA.ok && rB.ok).toBe(true);
    if (!rA.ok || !rB.ok) return;
    expect(rA.data.roomCode).not.toBe(rB.data.roomCode);

    // Only public room A appears in public lobby listing
    const publicList = manager.listPublicRooms();
    expect(publicList.map((r) => r.roomCode)).toEqual([rA.data.roomCode]);

    manager.joinRoom({
      participantId: a2.participantId,
      playerToken: a2.playerToken,
      socketId: 'sock-a2',
      options: { roomCode: rA.data.roomCode, playerName: 'Alpha2' }
    });
    manager.joinRoom({
      participantId: b2.participantId,
      playerToken: b2.playerToken,
      socketId: 'sock-b2',
      options: { roomCode: rB.data.roomCode, playerName: 'Beta2' }
    });

    const roomA = manager.getRoom(rA.data.roomCode)!;
    const roomB = manager.getRoom(rB.data.roomCode)!;

    roomA.setPlayerReady(a2.participantId, true);
    roomA.startMatchFromLobby(a1.participantId);

    // Room A advances to PLACEMENT while Room B remains untouched in LOBBY
    expect(roomA.state.phase).toBe('PLACEMENT');
    expect(roomB.state.phase).toBe('LOBBY');

    const fleet1 = generateRandomFleetPlacement(
      STANDARD_FLEET,
      { islands: [] },
      roomA.state.modeConfig
    );
    const fleet2 = generateRandomFleetPlacement(
      STANDARD_FLEET,
      { islands: [] },
      roomA.state.modeConfig
    );

    roomA.lockPlacement(a1.participantId, fleet1);
    roomA.lockPlacement(a2.participantId, fleet2);

    expect(roomA.state.phase).toBe('BATTLE');
    expect(roomB.state.phase).toBe('LOBBY');

    // Simulate disconnect of Alpha1 during BATTLE and seamless reconnect with same playerToken
    roomA.handleSocketDisconnect(a1.participantId, 'sock-a1');
    expect(roomA.state.players.get(a1.participantId)!.connectionStatus).toBe('disconnected');

    const reconnected = manager.tryReconnectSession(
      'tok-roomA-p1-0001',
      'Alpha1',
      'sock-a1-new'
    );
    expect(reconnected.participantId).toBe(a1.participantId);
    expect(reconnected.reconnectedRoom?.roomCode).toBe(roomA.roomCode);
    expect(roomA.state.players.get(a1.participantId)!.connectionStatus).toBe('connected');

    manager.dispose();
  });

  it('completes a full 1v1 game against HuntAndTargetBot and supports Rematch', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 30_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const human = manager.sessions.resolveOrCreate('tok-solo-commander', 'SoloPlayer');
    const created = manager.createRoom({
      participantId: human.participantId,
      playerToken: human.playerToken,
      socketId: 'sock-solo',
      options: { playerName: 'SoloPlayer', visibility: 'private' }
    });
    if (!created.ok) throw new Error('Create failed');

    const room = manager.getRoom(created.data.roomCode)!;
    expect(room.addBot(human.participantId).ok).toBe(true);
    expect(room.startMatchFromLobby(human.participantId).ok).toBe(true);
    expect(room.state.phase).toBe('PLACEMENT');

    const humanFleet = generateRandomFleetPlacement(
      STANDARD_FLEET,
      { islands: [] },
      room.state.modeConfig
    );
    expect(room.lockPlacement(human.participantId, humanFleet).ok).toBe(true);

    // Since botTurnDelayMs === 0, whenever bot is active it fires synchronously;
    // human systematically sweeps grid until either human or bot wins!
    const botId = room.state.playerOrder.find((id) => id !== human.participantId)!;
    for (let y = 0; y < 10 && room.state.phase === 'BATTLE'; y += 1) {
      for (let x = 0; x < 10 && room.state.phase === 'BATTLE'; x += 1) {
        if (room.state.activeTurnPlayerId === human.participantId) {
          room.fireShot(human.participantId, botId, { x, y });
        }
      }
    }

    expect(room.state.phase).toBe('FINISHED');
    expect(room.state.winnerId).toBeTruthy();

    // Trigger Rematch -> bot automatically accepts, so single human click jumps directly to PLACEMENT
    expect(room.voteRematch(human.participantId).ok).toBe(true);
    expect(room.state.phase).toBe('PLACEMENT');

    manager.dispose();
  });
});
