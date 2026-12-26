import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ClientToServerEvents, ServerToClientEvents } from '@schiffe/shared';
import { io as createClient, type Socket } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import { normalizeBasePath, type ServerConfig } from '../config.js';
import { createExpressApp } from '../http/app.js';
import { RoomManager } from '../rooms/RoomManager.js';
import { attachSocketServer } from '../socket/socketServer.js';

describe('Express + Socket.IO Subpath (BASE_PATH) Integration', () => {
  it('serves /health, redirects /schiffe -> /schiffe/, injects runtime config, and handles Socket.IO under subpath', async () => {
    const config: ServerConfig = {
      port: 0,
      basePath: normalizeBasePath('/schiffe/'),
      reconnectGraceMs: 10_000,
      roomIdleTtlMs: 60_000,
      botTurnDelayMs: 0
    };

    const roomManager = new RoomManager({
      ...config,
      cleanupIntervalMs: 0
    });
    const app = createExpressApp(config, roomManager);
    const httpServer = http.createServer(app);
    const ioServer = attachSocketServer(httpServer, config, roomManager);

    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const { port } = httpServer.address() as AddressInfo;

    try {
      const rootHealth = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
      expect(rootHealth.status).toBe('ok');

      const subHealth = await fetch(`http://127.0.0.1:${port}/schiffe/health`).then((r) =>
        r.json()
      );
      expect(subHealth.basePath).toBe('/schiffe');

      // Exact /schiffe redirects once (302) to /schiffe/ and serves HTML
      const redirectCheck = await fetch(`http://127.0.0.1:${port}/schiffe`, {
        redirect: 'manual'
      });
      expect(redirectCheck.status).toBe(302);
      expect(redirectCheck.headers.get('location')).toBe('/schiffe/');

      const htmlRes = await fetch(`http://127.0.0.1:${port}/schiffe/`);
      expect(htmlRes.status).toBe(200);
      const htmlText = await htmlRes.text();
      expect(htmlText).toContain('window.__APP_CONFIG__={"basePath":"/schiffe"}');

      // Socket.IO handshake & room creation over /schiffe/socket.io
      const client: Socket<ServerToClientEvents, ClientToServerEvents> = createClient(
        `http://127.0.0.1:${port}`,
        {
          path: '/schiffe/socket.io',
          auth: {
            playerToken: 'integration-subpath-token-1234',
            playerName: 'SubpathCmdr'
          }
        }
      );

      const createdCode = await new Promise<string>((resolve, reject) => {
        client.on('connect_error', reject);
        client.on('session:welcome', () => {
          client.emit(
            'room:create',
            {
              playerName: 'SubpathCmdr',
              visibility: 'public',
              turnRule: 'streak_on_hit',
              allowAdjacentShips: false
            },
            (ack) => {
              if (!ack.ok) reject(new Error(ack.message));
              else resolve(ack.data.roomCode);
            }
          );
        });
      });

      expect(createdCode).toHaveLength(4);
      client.disconnect();
    } finally {
      roomManager.dispose();
      await new Promise<void>((resolve) => {
        void ioServer.close(() => {
          httpServer.close(() => resolve());
        });
      });
    }
  });
});
