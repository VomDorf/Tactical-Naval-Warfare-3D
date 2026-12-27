export interface BoardColorPalette {
  id: string;
  /** Primary dark frame / panel color (3D outer rails & UI accent). */
  frameOuter: string;
  /** Inner metallic trim / border accent. */
  frameTrim: string;
  /** Subtle tactical grid & UI highlight tint. */
  gridTint: string;
  /** Swatch dot for HUD tabs & indicators. */
  swatch: string;
  /** Soft translucent CSS border/glow for HUD framing. */
  uiBorder: string;
  /** Soft translucent CSS background tint for badges/pills. */
  uiBg: string;
}

/**
 * Fixed signature dark burgundy/wine-red palette ALWAYS used for the player's own board.
 * Never assigned to any enemy board.
 */
export const OWN_BOARD_PALETTE: BoardColorPalette = {
  id: 'own_burgundy',
  frameOuter: '#5a1420',
  frameTrim: '#b83d52',
  gridTint: '#e06c80',
  swatch: '#9f1d35',
  uiBorder: 'rgba(204, 68, 92, 0.72)',
  uiBg: 'rgba(90, 20, 32, 0.42)'
};

/**
 * Curated dark enemy board palette pool (6 distinct dark hues — never red/burgundy).
 */
export const ENEMY_BOARD_PALETTE_POOL: readonly BoardColorPalette[] = [
  {
    id: 'deep_navy',
    frameOuter: '#0f2942',
    frameTrim: '#3b82b6',
    gridTint: '#6cb4e8',
    swatch: '#1d4e7a',
    uiBorder: 'rgba(59, 130, 182, 0.72)',
    uiBg: 'rgba(15, 41, 66, 0.48)'
  },
  {
    id: 'slate_anthracite',
    frameOuter: '#1c222b',
    frameTrim: '#64748b',
    gridTint: '#94a3b8',
    swatch: '#334155',
    uiBorder: 'rgba(100, 116, 139, 0.72)',
    uiBg: 'rgba(28, 34, 43, 0.55)'
  },
  {
    id: 'dark_bronze',
    frameOuter: '#3d2817',
    frameTrim: '#b07b48',
    gridTint: '#d8a673',
    swatch: '#6b4423',
    uiBorder: 'rgba(176, 123, 72, 0.72)',
    uiBg: 'rgba(61, 40, 23, 0.48)'
  },
  {
    id: 'deep_pine',
    frameOuter: '#113630',
    frameTrim: '#2d8a7a',
    gridTint: '#5ec4b2',
    swatch: '#1c5c51',
    uiBorder: 'rgba(45, 138, 122, 0.72)',
    uiBg: 'rgba(17, 54, 48, 0.48)'
  },
  {
    id: 'dark_indigo',
    frameOuter: '#241b42',
    frameTrim: '#7c66c4',
    gridTint: '#a896e8',
    swatch: '#3f2e75',
    uiBorder: 'rgba(124, 102, 196, 0.72)',
    uiBg: 'rgba(36, 27, 66, 0.48)'
  },
  {
    id: 'dark_olive',
    frameOuter: '#2b3319',
    frameTrim: '#7b8f48',
    gridTint: '#a9bf70',
    swatch: '#4a5928',
    uiBorder: 'rgba(123, 143, 72, 0.72)',
    uiBg: 'rgba(43, 51, 25, 0.48)'
  }
] as const;

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministically shuffles the enemy color pool for a given match seed (e.g. roomCode)
 * and assigns a unique dark color (never burgundy/red) to each opponent ID.
 */
export function buildEnemyColorMap(
  matchSeed: string,
  enemyIds: ReadonlyArray<string>
): Record<string, BoardColorPalette> {
  const pool = [...ENEMY_BOARD_PALETTE_POOL];
  let state = hashSeed(matchSeed || 'default-match') || 1;
  const nextRand = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  const result: Record<string, BoardColorPalette> = {};
  const sortedIds = [...enemyIds].sort();
  sortedIds.forEach((id, idx) => {
    result[id] = pool[idx % pool.length]!;
  });
  return result;
}
