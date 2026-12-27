import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BATTLE_ROYALE_CONFIG,
  DEFAULT_CLASSIC_CONFIG,
  DEFAULT_TEAM_2V2_CONFIG,
  generateReadableLobbyPassword
} from '@schiffe/shared';
import { RoomManager } from '../rooms/RoomManager.js';

describe('Lobby Defaults & Readable Password System', () => {
  it('enables allowAdjacentShips by default across all mode presets', () => {
    expect(DEFAULT_CLASSIC_CONFIG.allowAdjacentShips).toBe(true);
    expect(DEFAULT_TEAM_2V2_CONFIG.allowAdjacentShips).toBe(true);
    expect(DEFAULT_BATTLE_ROYALE_CONFIG.allowAdjacentShips).toBe(true);
  });

  it('generates short readable maritime passwords without ambiguous 0/O/1/I characters', () => {
    for (let i = 0; i < 60; i += 1) {
      const pw = generateReadableLobbyPassword();
      expect(pw).toMatch(/^[A-Z]+-[2-9]{2}$/);
      expect(pw).not.toMatch(/[01OI]/);
    }
  });

  it('creates lobbies as private with an auto-generated password and allowAdjacentShips=true by default', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 30_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const host = manager.sessions.resolveOrCreate('tok-host-def', 'Host');
    const guest = manager.sessions.resolveOrCreate('tok-guest-def', 'Guest');

    const created = manager.createRoom({
      participantId: host.participantId,
      playerToken: host.playerToken,
      socketId: 'sock-host',
      options: { playerName: 'Host' }
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const room = manager.getRoom(created.data.roomCode)!;
    expect(room.state.visibility).toBe('private');
    expect(room.state.modeConfig.allowAdjacentShips).toBe(true);
    expect(room.state.password).toBeTruthy();
    expect(room.state.password).toMatch(/^[A-Z]+-[2-9]{2}$/);
    expect(manager.listPublicRooms()).toHaveLength(0);

    // Host sees lobbyPassword in sanitized state
    const hostView = room.getSanitizedStateFor(host.participantId);
    expect(hostView.hasPassword).toBe(true);
    expect(hostView.lobbyPassword).toBe(room.state.password);

    // Joining without password or with wrong password fails with WRONG_PASSWORD
    const missingPw = manager.joinRoom({
      participantId: guest.participantId,
      playerToken: guest.playerToken,
      socketId: 'sock-guest',
      options: { roomCode: room.roomCode, playerName: 'Guest' }
    });
    expect(missingPw.ok).toBe(false);
    if (!missingPw.ok) expect(missingPw.code).toBe('WRONG_PASSWORD');

    const wrongPw = manager.joinRoom({
      participantId: guest.participantId,
      playerToken: guest.playerToken,
      socketId: 'sock-guest',
      options: { roomCode: room.roomCode, playerName: 'Guest', password: 'WRONG-99' }
    });
    expect(wrongPw.ok).toBe(false);
    if (!wrongPw.ok) expect(wrongPw.code).toBe('WRONG_PASSWORD');

    // Case-insensitive match succeeds
    const okJoin = manager.joinRoom({
      participantId: guest.participantId,
      playerToken: guest.playerToken,
      socketId: 'sock-guest',
      options: {
        roomCode: room.roomCode,
        playerName: 'Guest',
        password: room.state.password!.toLowerCase()
      }
    });
    expect(okJoin.ok).toBe(true);

    // Guest does NOT receive lobbyPassword field in sanitized state
    const guestView = room.getSanitizedStateFor(guest.participantId);
    expect(guestView.hasPassword).toBe(true);
    expect(guestView.lobbyPassword).toBeUndefined();
  });

  it('disables password check when switched to public and auto-generates password when switched from public to private', () => {
    const manager = new RoomManager({
      reconnectGraceMs: 30_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const host = manager.sessions.resolveOrCreate('tok-pub-host', 'Host');
    const guest1 = manager.sessions.resolveOrCreate('tok-pub-g1', 'Guest1');
    const guest2 = manager.sessions.resolveOrCreate('tok-pub-g2', 'Guest2');

    // Explicitly create public room
    const created = manager.createRoom({
      participantId: host.participantId,
      playerToken: host.playerToken,
      socketId: 'sock-h',
      options: { playerName: 'Host', visibility: 'public', modeId: 'custom', maxPlayers: 4 }
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const room = manager.getRoom(created.data.roomCode)!;
    expect(room.state.visibility).toBe('public');
    expect(room.state.password).toBeNull();
    expect(manager.listPublicRooms()).toHaveLength(1);

    // Switch to private -> password auto-generated
    const toPrivate = room.updateLobbyConfig(host.participantId, { visibility: 'private' });
    expect(toPrivate.ok).toBe(true);
    expect(room.state.visibility).toBe('private');
    expect(room.state.password).toMatch(/^[A-Z]+-[2-9]{2}$/);
    expect(manager.listPublicRooms()).toHaveLength(0);

    // Host can customize password
    const customPw = room.updateLobbyConfig(host.participantId, { password: 'FLEET-88' });
    expect(customPw.ok).toBe(true);
    expect(room.state.password).toBe('FLEET-88');

    // Guest1 joins with custom password (case-insensitive)
    const g1Join = manager.joinRoom({
      participantId: guest1.participantId,
      playerToken: guest1.playerToken,
      socketId: 'sock-g1',
      options: { roomCode: room.roomCode, playerName: 'Guest1', password: 'fleet-88' }
    });
    expect(g1Join.ok).toBe(true);

    // Switch back to public -> no password required for Guest2
    const toPublic = room.updateLobbyConfig(host.participantId, { visibility: 'public' });
    expect(toPublic.ok).toBe(true);
    expect(room.toPublicSummary().hasPassword).toBe(false);

    const g2Join = manager.joinRoom({
      participantId: guest2.participantId,
      playerToken: guest2.playerToken,
      socketId: 'sock-g2',
      options: { roomCode: room.roomCode, playerName: 'Guest2' }
    });
    expect(g2Join.ok).toBe(true);
  });
});
