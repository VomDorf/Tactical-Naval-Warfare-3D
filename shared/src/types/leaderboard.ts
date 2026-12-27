export type LeaderboardFilter = 'all' | 'pvp';

export interface LeaderboardBucketStats {
  wins: number;
  losses: number;
  matchesPlayed: number;
  shipsSunk: number;
  shotsFired: number;
  hits: number;
}

export interface LeaderboardEntryDto {
  rank: number;
  playerId: string;
  name: string;
  /** Deterministic 4-character hex tag derived from playerId, e.g. "#4A2F". */
  tag: string;
  wins: number;
  losses: number;
  matchesPlayed: number;
  winRatePercent: number;
  shipsSunk: number;
  shotsFired: number;
  hits: number;
  accuracyPercent: number;
  lastActiveAt: number;
}

export interface LeaderboardResponseDto {
  filter: LeaderboardFilter;
  totalPlayers: number;
  entries: LeaderboardEntryDto[];
  selfEntry: LeaderboardEntryDto | null;
  updatedAt: number;
}

/**
 * Deterministically derives a stable 4-character uppercase hex tag (e.g. "#4A2F")
 * from a persistent playerId/UUID using FNV-1a 32-bit hashing.
 */
export function derivePlayerTag(playerId: string): string {
  const input = (playerId ?? '').trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = ((hash >>> 0) & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  return `#${hex}`;
}
