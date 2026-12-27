import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_BATTLE_ROYALE_CONFIG,
  DEFAULT_CLASSIC_CONFIG,
  DEFAULT_CUSTOM_CONFIG,
  DEFAULT_TEAM_2V2_CONFIG,
  GERMAN_BOT_NAMES,
  derivePlayerTag,
  type LeaderboardResponseDto
} from '@schiffe/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createExpressApp } from '../http/app.js';
import { LeaderboardStore } from '../persistence/LeaderboardStore.js';
import { RoomManager } from '../rooms/RoomManager.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schiffe-lb-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
});

describe('Accountless Leaderboard, Streak Default & German Bot Names', () => {
  it('defaults turnRule to streak_on_hit across all mode presets and newly created rooms', () => {
    expect(DEFAULT_CLASSIC_CONFIG.turnRule).toBe('streak_on_hit');
    expect(DEFAULT_TEAM_2V2_CONFIG.turnRule).toBe('streak_on_hit');
    expect(DEFAULT_BATTLE_ROYALE_CONFIG.turnRule).toBe('streak_on_hit');
    expect(DEFAULT_CUSTOM_CONFIG.turnRule).toBe('streak_on_hit');

    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const host = manager.sessions.resolveOrCreate('host-token-streak-01', 'Jonas');
    const createRes = manager.createRoom({
      participantId: host.participantId,
      playerToken: host.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Jonas',
        visibility: 'public'
      }
    });
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) return;

    const room = manager.getRoom(createRes.data.roomCode)!;
    expect(room.state.modeConfig.turnRule).toBe('streak_on_hit');
    manager.dispose();
  });

  it('assigns unique German first names from the 30-name list to AI bots', () => {
    expect(GERMAN_BOT_NAMES).toHaveLength(30);
    expect(new Set(GERMAN_BOT_NAMES).size).toBe(30);

    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0
    });

    const host = manager.sessions.resolveOrCreate('host-token-bots-01', 'Jonas');
    const createRes = manager.createRoom({
      participantId: host.participantId,
      playerToken: host.playerToken,
      socketId: 's1',
      options: {
        playerName: 'Jonas',
        visibility: 'public',
        modeId: 'battle_royale',
        maxPlayers: 6
      }
    });
    expect(createRes.ok).toBe(true);
    if (!createRes.ok) return;

    const room = manager.getRoom(createRes.data.roomCode)!;
    for (let i = 0; i < 5; i += 1) {
      const addRes = room.addBot(host.participantId);
      expect(addRes.ok).toBe(true);
    }

    const bots = Array.from(room.state.players.values()).filter((p) => p.isBot);
    expect(bots).toHaveLength(5);

    const botNames = bots.map((b) => b.name);
    // All unique, none collides with host "Jonas", all from GERMAN_BOT_NAMES
    expect(new Set(botNames).size).toBe(5);
    expect(botNames).not.toContain('Jonas');
    for (const name of botNames) {
      expect(GERMAN_BOT_NAMES).toContain(name);
      expect(name).not.toContain('K.I.');
    }

    manager.dispose();
  });

  it('derives stable 4-char hex tags, persists atomically, and separates PvP from bot matches', () => {
    const dir = makeTempDir();
    const store = new LeaderboardStore({ dataDir: dir });

    const idA = '11111111-1111-4111-8111-111111111111';
    const idB = '22222222-2222-4222-8222-222222222222';
    const tagA = derivePlayerTag(idA);
    const tagB = derivePlayerTag(idB);
    expect(tagA).toMatch(/^#[0-9A-F]{4}$/);
    expect(tagB).toMatch(/^#[0-9A-F]{4}$/);
    expect(tagA).not.toBe(tagB);
    expect(derivePlayerTag(idA)).toBe(tagA);

    // Bot match: Jonas #A wins against a bot (should count in 'all', NOT in 'pvp')
    store.recordMatch({
      isPvp: false,
      participants: [
        { playerId: idA, name: 'Jonas', won: true, shipsSunk: 5, shotsFired: 25, hits: 17 }
      ]
    });

    // PvP match: Jonas #B beats Jonas #A
    store.recordMatch({
      isPvp: true,
      participants: [
        { playerId: idB, name: 'Jonas', won: true, shipsSunk: 5, shotsFired: 20, hits: 17 },
        { playerId: idA, name: 'Jonas', won: false, shipsSunk: 2, shotsFired: 20, hits: 10 }
      ]
    });

    // Reload from disk to verify atomic persistence
    const reloaded = new LeaderboardStore({ dataDir: dir });
    const allBoard = reloaded.getLeaderboard('all', idA, 50);
    expect(allBoard.totalPlayers).toBe(2);
    expect(allBoard.entries[0]!.playerId).toBe(idB); // 1 win, 100% winrate > 1 win, 50% winrate
    expect(allBoard.entries[1]!.playerId).toBe(idA);
    expect(allBoard.selfEntry?.rank).toBe(2);
    expect(allBoard.selfEntry?.tag).toBe(tagA);

    const pvpBoard = reloaded.getLeaderboard('pvp', idA, 50);
    expect(pvpBoard.totalPlayers).toBe(2);
    expect(pvpBoard.entries[0]!.playerId).toBe(idB);
    expect(pvpBoard.entries[0]!.wins).toBe(1);
    expect(pvpBoard.entries[1]!.playerId).toBe(idA);
    expect(pvpBoard.entries[1]!.wins).toBe(0);
    expect(pvpBoard.entries[1]!.losses).toBe(1);
  });

  it('serves GET /api/leaderboard with filter and selfEntry', async () => {
    const dir = makeTempDir();
    const store = new LeaderboardStore({ dataDir: dir });
    const id1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    store.recordMatch({
      isPvp: false,
      participants: [
        { playerId: id1, name: 'Hannah', won: true, shipsSunk: 5, shotsFired: 30, hits: 17 }
      ]
    });

    const manager = new RoomManager({
      reconnectGraceMs: 60_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0,
      cleanupIntervalMs: 0,
      leaderboard: store
    });

    const app = createExpressApp(
      {
        port: 0,
        basePath: '/',
        reconnectGraceMs: 60_000,
        roomIdleTtlMs: 60_000,
        botTurnDelayMs: 0
      },
      manager,
      store
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const resAll = await fetch(
        `http://127.0.0.1:${port}/api/leaderboard?filter=all&playerId=${id1}`
      );
      expect(resAll.status).toBe(200);
      const bodyAll = (await resAll.json()) as LeaderboardResponseDto;
      expect(bodyAll.filter).toBe('all');
      expect(bodyAll.entries).toHaveLength(1);
      expect(bodyAll.selfEntry?.name).toBe('Hannah');
      expect(bodyAll.selfEntry?.rank).toBe(1);

      const resPvp = await fetch(
        `http://127.0.0.1:${port}/api/leaderboard?filter=pvp&playerId=${id1}`
      );
      expect(resPvp.status).toBe(200);
      const bodyPvp = (await resPvp.json()) as LeaderboardResponseDto;
      expect(bodyPvp.filter).toBe('pvp');
      expect(bodyPvp.entries).toHaveLength(0);
      expect(bodyPvp.selfEntry).toBeNull();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      manager.dispose();
    }
  });
});
