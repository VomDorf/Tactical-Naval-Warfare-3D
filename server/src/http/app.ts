import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type Request, type Response } from 'express';
import type { LeaderboardFilter } from '@schiffe/shared';
import type { ServerConfig } from '../config.js';
import type { LeaderboardStore } from '../persistence/LeaderboardStore.js';
import type { RoomManager } from '../rooms/RoomManager.js';

function resolveDefaultClientDist(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  // Works both from server/src/http (tsx dev) and server/dist/http (compiled prod)
  return path.resolve(currentDir, '../../../client/dist');
}

function injectRuntimeConfig(rawHtml: string, basePath: string): string {
  const payload = JSON.stringify({ basePath }).replace(/</g, '\\u003c');
  const scriptTag = `<script>window.__APP_CONFIG__=${payload};</script>`;
  if (rawHtml.includes('</head>')) {
    return rawHtml.replace('</head>', `${scriptTag}</head>`);
  }
  return `${scriptTag}${rawHtml}`;
}

export function createExpressApp(
  config: ServerConfig,
  roomManager: RoomManager,
  leaderboard?: LeaderboardStore
): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const effectiveLeaderboard = leaderboard ?? roomManager.leaderboard;

  const healthHandler = (_req: Request, res: Response): void => {
    res.status(200).json({
      status: 'ok',
      activeRooms: roomManager.activeRoomCount,
      basePath: config.basePath,
      uptimeSeconds: Math.floor(process.uptime())
    });
  };

  const leaderboardHandler = (req: Request, res: Response): void => {
    const rawFilter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const filter: LeaderboardFilter = rawFilter === 'pvp' ? 'pvp' : 'all';
    const selfPlayerId =
      typeof req.query.playerId === 'string' && req.query.playerId.trim().length > 0
        ? req.query.playerId.trim().slice(0, 128)
        : undefined;
    const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 50;

    res.setHeader('Cache-Control', 'no-store');
    if (!effectiveLeaderboard) {
      res.status(200).json({
        filter,
        totalPlayers: 0,
        entries: [],
        selfEntry: null,
        updatedAt: Date.now()
      });
      return;
    }

    res.status(200).json(effectiveLeaderboard.getLeaderboard(filter, selfPlayerId, limit));
  };

  // Always expose /health and /api/leaderboard at root (and under basePath when set)
  app.get('/health', healthHandler);
  app.get('/api/leaderboard', leaderboardHandler);
  if (config.basePath !== '/') {
    app.get(`${config.basePath}/health`, healthHandler);
    app.get(`${config.basePath}/api/leaderboard`, leaderboardHandler);
  }

  const clientDistDir = config.clientDistPath ?? resolveDefaultClientDist();
  const indexHtmlPath = path.join(clientDistDir, 'index.html');
  const hasBuiltClient = fs.existsSync(indexHtmlPath);
  const renderedHtml = hasBuiltClient
    ? injectRuntimeConfig(fs.readFileSync(indexHtmlPath, 'utf8'), config.basePath)
    : null;

  if (hasBuiltClient && renderedHtml) {
    // Ensure `/schiffe` (without trailing slash) redirects once to `/schiffe/` so relative `./assets/...` resolve cleanly
    if (config.basePath !== '/') {
      app.get(config.basePath, (req, res, next) => {
        const pathname = req.originalUrl.split('?')[0] ?? '';
        if (!pathname.endsWith('/')) {
          res.redirect(302, `${config.basePath}/`);
          return;
        }
        next();
      });
    }

    app.use(
      config.basePath,
      express.static(clientDistDir, {
        index: false,
        maxAge: '1h'
      })
    );

    const serveIndex = (_req: Request, res: Response): void => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.status(200).send(renderedHtml);
    };

    if (config.basePath === '/') {
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/socket.io')) {
          next();
          return;
        }
        serveIndex(req, res);
      });
    } else {
      app.get(`${config.basePath}/`, serveIndex);
      app.get(`${config.basePath}/*`, (req, res, next) => {
        if (req.path.startsWith(`${config.basePath}/socket.io`)) {
          next();
          return;
        }
        serveIndex(req, res);
      });
    }
  }

  return app;
}
