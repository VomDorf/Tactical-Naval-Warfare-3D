import fs from 'node:fs';
import path from 'node:path';
import {
  derivePlayerTag,
  type LeaderboardBucketStats,
  type LeaderboardEntryDto,
  type LeaderboardFilter,
  type LeaderboardResponseDto
} from '@schiffe/shared';

interface StoredLeaderboardRecord {
  playerId: string;
  name: string;
  tag: string;
  lastActiveAt: number;
  all: LeaderboardBucketStats;
  pvp: LeaderboardBucketStats;
}

interface LeaderboardFileSchema {
  version: 1;
  updatedAt: number;
  players: Record<string, StoredLeaderboardRecord>;
}

export interface MatchParticipantResultInput {
  playerId: string;
  name: string;
  won: boolean;
  shipsSunk: number;
  shotsFired: number;
  hits: number;
}

export interface MatchResultInput {
  isPvp: boolean;
  participants: ReadonlyArray<MatchParticipantResultInput>;
  timestamp?: number;
}

function emptyBucket(): LeaderboardBucketStats {
  return {
    wins: 0,
    losses: 0,
    matchesPlayed: 0,
    shipsSunk: 0,
    shotsFired: 0,
    hits: 0
  };
}

function sanitizeBucket(raw: unknown): LeaderboardBucketStats {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const nonNegInt = (v: unknown): number => {
    const n = typeof v === 'number' ? Math.floor(v) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return {
    wins: nonNegInt(obj.wins),
    losses: nonNegInt(obj.losses),
    matchesPlayed: nonNegInt(obj.matchesPlayed),
    shipsSunk: nonNegInt(obj.shipsSunk),
    shotsFired: nonNegInt(obj.shotsFired),
    hits: nonNegInt(obj.hits)
  };
}

export function resolveDefaultDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env.DATA_DIR?.trim();
  if (fromEnv) {
    return path.resolve(fromEnv);
  }
  if (fs.existsSync('/app')) {
    return '/app/data';
  }
  return path.resolve('./data');
}

export class LeaderboardStore {
  public readonly filePath: string;
  private readonly records = new Map<string, StoredLeaderboardRecord>();
  private updatedAt: number = Date.now();

  public constructor(opts?: { dataDir?: string; filePath?: string }) {
    if (opts?.filePath) {
      this.filePath = path.resolve(opts.filePath);
    } else {
      const dir = opts?.dataDir ? path.resolve(opts.dataDir) : resolveDefaultDataDir();
      this.filePath = path.join(dir, 'leaderboard.json');
    }
    this.ensureDirectory();
    this.loadFromDisk();
  }

  private ensureDirectory(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.filePath)) {
      return;
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as Partial<LeaderboardFileSchema>;
      if (typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)) {
        this.updatedAt = parsed.updatedAt;
      }
      if (parsed.players && typeof parsed.players === 'object') {
        for (const [key, val] of Object.entries(parsed.players)) {
          if (!val || typeof val !== 'object') continue;
          const playerId = typeof val.playerId === 'string' && val.playerId.trim() ? val.playerId.trim() : key;
          const name = typeof val.name === 'string' && val.name.trim() ? val.name.trim().slice(0, 20) : 'Commander';
          this.records.set(playerId, {
            playerId,
            name,
            tag: derivePlayerTag(playerId),
            lastActiveAt:
              typeof val.lastActiveAt === 'number' && Number.isFinite(val.lastActiveAt)
                ? val.lastActiveAt
                : Date.now(),
            all: sanitizeBucket(val.all),
            pvp: sanitizeBucket(val.pvp)
          });
        }
      }
    } catch (err) {
      console.warn(`[LEADERBOARD] Konnte ${this.filePath} nicht lesen — starte leer:`, err);
    }
  }

  private persistAtomic(): void {
    this.ensureDirectory();
    const payload: LeaderboardFileSchema = {
      version: 1,
      updatedAt: this.updatedAt,
      players: Object.fromEntries(this.records.entries())
    };
    const json = JSON.stringify(payload, null, 2);
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;

    try {
      fs.writeFileSync(tmpPath, json, { encoding: 'utf8' });
      try {
        fs.renameSync(tmpPath, this.filePath);
      } catch {
        // Fallback for Windows when target file is briefly locked
        fs.copyFileSync(tmpPath, this.filePath);
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore temp cleanup error
        }
      }
    } catch (err) {
      console.error(`[LEADERBOARD] Atomares Speichern fehlgeschlagen (${this.filePath}):`, err);
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Ignore
      }
    }
  }

  public recordMatch(input: MatchResultInput): void {
    const validParticipants = input.participants.filter(
      (p) => typeof p.playerId === 'string' && p.playerId.trim().length >= 4
    );
    if (validParticipants.length === 0) {
      return;
    }

    const now = input.timestamp ?? Date.now();
    // Anti-spam: PvP only counts when match is flagged as pure PvP (zero bots) with >= 2 distinct human IDs
    const distinctIds = new Set(validParticipants.map((p) => p.playerId.trim()));
    const countAsPvp = Boolean(input.isPvp) && distinctIds.size >= 2;

    for (const p of validParticipants) {
      const playerId = p.playerId.trim().slice(0, 128);
      const cleanName = (p.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 20) || 'Commander';
      let record = this.records.get(playerId);
      if (!record) {
        record = {
          playerId,
          name: cleanName,
          tag: derivePlayerTag(playerId),
          lastActiveAt: now,
          all: emptyBucket(),
          pvp: emptyBucket()
        };
        this.records.set(playerId, record);
      } else {
        record.name = cleanName;
        record.lastActiveAt = now;
      }

      const applyToBucket = (bucket: LeaderboardBucketStats): void => {
        bucket.matchesPlayed += 1;
        if (p.won) {
          bucket.wins += 1;
        } else {
          bucket.losses += 1;
        }
        bucket.shipsSunk += Math.max(0, Math.floor(p.shipsSunk));
        bucket.shotsFired += Math.max(0, Math.floor(p.shotsFired));
        bucket.hits += Math.max(0, Math.floor(p.hits));
      };

      applyToBucket(record.all);
      if (countAsPvp) {
        applyToBucket(record.pvp);
      }
    }

    this.updatedAt = now;
    this.persistAtomic();
  }

  public getLeaderboard(
    filter: LeaderboardFilter = 'all',
    selfPlayerId?: string,
    limit: number = 50
  ): LeaderboardResponseDto {
    const safeFilter: LeaderboardFilter = filter === 'pvp' ? 'pvp' : 'all';
    const clampedLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const normalizedSelfId = selfPlayerId?.trim() || undefined;

    const candidates: Array<Omit<LeaderboardEntryDto, 'rank'>> = [];

    for (const record of this.records.values()) {
      const bucket = safeFilter === 'pvp' ? record.pvp : record.all;
      if (bucket.matchesPlayed <= 0) {
        continue;
      }
      const winRatePercent =
        bucket.matchesPlayed > 0
          ? Math.round((bucket.wins / bucket.matchesPlayed) * 100)
          : 0;
      const accuracyPercent =
        bucket.shotsFired > 0
          ? Math.round((bucket.hits / bucket.shotsFired) * 100)
          : 0;

      candidates.push({
        playerId: record.playerId,
        name: record.name,
        tag: record.tag,
        wins: bucket.wins,
        losses: bucket.losses,
        matchesPlayed: bucket.matchesPlayed,
        winRatePercent,
        shipsSunk: bucket.shipsSunk,
        shotsFired: bucket.shotsFired,
        hits: bucket.hits,
        accuracyPercent,
        lastActiveAt: record.lastActiveAt
      });
    }

    candidates.sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.winRatePercent !== a.winRatePercent) return b.winRatePercent - a.winRatePercent;
      if (b.shipsSunk !== a.shipsSunk) return b.shipsSunk - a.shipsSunk;
      if (b.accuracyPercent !== a.accuracyPercent) return b.accuracyPercent - a.accuracyPercent;
      if (b.matchesPlayed !== a.matchesPlayed) return b.matchesPlayed - a.matchesPlayed;
      return b.lastActiveAt - a.lastActiveAt;
    });

    const ranked: LeaderboardEntryDto[] = candidates.map((entry, idx) => ({
      ...entry,
      rank: idx + 1
    }));

    const selfEntry = normalizedSelfId
      ? (ranked.find((e) => e.playerId === normalizedSelfId) ?? null)
      : null;

    return {
      filter: safeFilter,
      totalPlayers: ranked.length,
      entries: ranked.slice(0, clampedLimit),
      selfEntry,
      updatedAt: this.updatedAt
    };
  }
}
