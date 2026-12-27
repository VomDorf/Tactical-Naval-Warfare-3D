import http from 'node:http';
import { loadServerConfig } from './config.js';
import { createExpressApp } from './http/app.js';
import { LeaderboardStore } from './persistence/LeaderboardStore.js';
import { RoomManager } from './rooms/RoomManager.js';
import { attachSocketServer } from './socket/socketServer.js';

const config = loadServerConfig();
const leaderboard = new LeaderboardStore(
  config.dataDir ? { dataDir: config.dataDir } : undefined
);

const roomManager = new RoomManager({
  reconnectGraceMs: config.reconnectGraceMs,
  roomIdleTtlMs: config.roomIdleTtlMs,
  botTurnDelayMs: config.botTurnDelayMs,
  leaderboard
});

const app = createExpressApp(config, roomManager, leaderboard);
const httpServer = http.createServer(app);
const io = attachSocketServer(httpServer, config, roomManager);

httpServer.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[SCHIFFE-SERVER] Online auf Port ${config.port} (BASE_PATH="${config.basePath}", Socket.IO="${config.basePath === '/' ? '/socket.io' : `${config.basePath}/socket.io`}", Leaderboard="${leaderboard.filePath}")`
  );
});

let shuttingDown = false;

const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[SCHIFFE-SERVER] ${signal} empfangen — fahre Server kontrolliert herunter...`);

  const forceExitTimer = setTimeout(() => {
    console.warn('[SCHIFFE-SERVER] Shutdown-Timeout erreicht — erzwinge Beendigung.');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  roomManager.dispose();
  void io.close(() => {
    httpServer.close(() => {
      clearTimeout(forceExitTimer);
      process.exit(0);
    });
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
