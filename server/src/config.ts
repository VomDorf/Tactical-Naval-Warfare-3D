export interface ServerConfig {
  port: number;
  basePath: string;
  reconnectGraceMs: number;
  roomIdleTtlMs: number;
  botTurnDelayMs: number;
  dataDir?: string;
  clientDistPath?: string;
}

export function normalizeBasePath(raw: string | undefined): string {
  if (!raw) {
    return '/';
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading.slice(0, -1) : withLeading;
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = Number.parseInt(env.PORT ?? '4112', 10);
  const reconnectGraceMs = Number.parseInt(env.RECONNECT_GRACE_MS ?? '120000', 10);
  const roomIdleTtlMs = Number.parseInt(env.ROOM_IDLE_TTL_MS ?? '1800000', 10);
  const botTurnDelayMs = Number.parseInt(env.BOT_TURN_DELAY_MS ?? '1800', 10);
  const dataDir = env.DATA_DIR?.trim() || undefined;

  return {
    port: Number.isFinite(port) && port > 0 ? port : 4112,
    basePath: normalizeBasePath(env.BASE_PATH),
    reconnectGraceMs: Number.isFinite(reconnectGraceMs) && reconnectGraceMs >= 0 ? reconnectGraceMs : 120000,
    roomIdleTtlMs: Number.isFinite(roomIdleTtlMs) && roomIdleTtlMs > 0 ? roomIdleTtlMs : 1800000,
    botTurnDelayMs: Number.isFinite(botTurnDelayMs) && botTurnDelayMs >= 0 ? botTurnDelayMs : 1800,
    ...(dataDir ? { dataDir } : {})
  };
}
