import { createContext, createElement, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ArenaThemeId } from '@schiffe/shared';

export type { ArenaThemeId };

export type IslandBiomeStyle = 'temperate' | 'tropical' | 'arctic' | 'volcanic';

export interface ArenaTheme {
  id: ArenaThemeId;
  label: string;
  shortLabel: string;
  swatch: string;
  accentColor: string;
  accentGlow: string;
  uiBgTop: string;
  uiBgBottom: string;
  // Ocean palette
  waterShallow: string;
  waterMid: string;
  waterDeep: string;
  waterAbyss: string;
  causticColor: string;
  causticAlpha: number;
  waveCrestColor: string;
  foamColor: string;
  sunSpecularColor: string;
  cloudShadowColor: string;
  cloudShadowAlpha: number;
  // Grid & Frame (beveled naval steel + metallic trim)
  gridLine: string;
  gridLineMajor: string;
  frameOuter: string;
  frameInner: string;
  frameBevelLight: string;
  frameBevelDark: string;
  frameTrim: string;
  axisBg: string;
  axisText: string;
  axisHoverText: string;
  // Islands (multi-layered with hillshading)
  islandStyle: IslandBiomeStyle;
  islandShoal: string;
  islandBeach: string;
  islandRockBase: string;
  islandRockLight: string;
  islandRockDark: string;
  islandFoliageDark: string;
  islandFoliageMid: string;
  islandFoliageLight: string;
  // Lighting & Atmosphere
  shipTintLight: string;
  shipTintDark: string;
  explosionGlowStrength: number;
}

export const ARENA_THEMES: Record<ArenaThemeId, ArenaTheme> = {
  ocean: {
    id: 'ocean',
    label: 'Klassischer Ozean',
    shortLabel: 'Ozean',
    swatch: 'linear-gradient(135deg, #3b6978 0%, #1d4354 55%, #0d212d 100%)',
    accentColor: '#6bb8d6',
    accentGlow: 'rgba(107, 184, 214, 0.32)',
    uiBgTop: '#0e1d29',
    uiBgBottom: '#07111a',
    waterShallow: '#386878',
    waterMid: '#214858',
    waterDeep: '#153140',
    waterAbyss: '#0c1e29',
    causticColor: 'rgba(180, 218, 232, 1)',
    causticAlpha: 0.04,
    waveCrestColor: 'rgba(218, 234, 242, 0.18)',
    foamColor: 'rgba(232, 242, 248, 0.78)',
    sunSpecularColor: 'rgba(225, 238, 248, 0.12)',
    cloudShadowColor: 'rgba(8, 18, 28, 1)',
    cloudShadowAlpha: 0.18,
    gridLine: 'rgba(228, 240, 248, 0.28)',
    gridLineMajor: 'rgba(240, 248, 252, 0.42)',
    frameOuter: '#1a2733',
    frameInner: '#243544',
    frameBevelLight: 'rgba(224, 236, 246, 0.32)',
    frameBevelDark: 'rgba(6, 12, 18, 0.65)',
    frameTrim: '#b8cad8',
    axisBg: '#16232e',
    axisText: '#dce8f2',
    axisHoverText: '#ffffff',
    islandStyle: 'temperate',
    islandShoal: 'rgba(72, 138, 152, 0.28)',
    islandBeach: '#bfb08c',
    islandRockBase: '#5d666d',
    islandRockLight: '#828c93',
    islandRockDark: '#363d44',
    islandFoliageDark: '#234532',
    islandFoliageMid: '#325e42',
    islandFoliageLight: '#4c7a56',
    shipTintLight: 'rgba(218, 232, 242, 0.08)',
    shipTintDark: 'rgba(10, 20, 30, 0.20)',
    explosionGlowStrength: 0.72
  },
  caribbean: {
    id: 'caribbean',
    label: 'Karibik-Atoll',
    shortLabel: 'Karibik',
    swatch: 'linear-gradient(135deg, #2b8e99 0%, #155c70 55%, #0c3545 100%)',
    accentColor: '#3fb8b0',
    accentGlow: 'rgba(63, 184, 176, 0.34)',
    uiBgTop: '#0d242c',
    uiBgBottom: '#07141a',
    waterShallow: '#398f94',
    waterMid: '#1f6475',
    waterDeep: '#134457',
    waterAbyss: '#0b2b3a',
    causticColor: 'rgba(196, 236, 234, 1)',
    causticAlpha: 0.08,
    waveCrestColor: 'rgba(226, 244, 244, 0.20)',
    foamColor: 'rgba(238, 248, 248, 0.82)',
    sunSpecularColor: 'rgba(245, 244, 228, 0.14)',
    cloudShadowColor: 'rgba(8, 28, 36, 1)',
    cloudShadowAlpha: 0.14,
    gridLine: 'rgba(224, 245, 244, 0.26)',
    gridLineMajor: 'rgba(238, 250, 250, 0.40)',
    frameOuter: '#172a32',
    frameInner: '#213a44',
    frameBevelLight: 'rgba(216, 242, 240, 0.30)',
    frameBevelDark: 'rgba(6, 16, 22, 0.65)',
    frameTrim: '#b8d8d6',
    axisBg: '#15272f',
    axisText: '#d4ecec',
    axisHoverText: '#ffffff',
    islandStyle: 'tropical',
    islandShoal: 'rgba(110, 245, 225, 0.44)',
    islandBeach: '#f0dfa9',
    islandRockBase: '#857c6c',
    islandRockLight: '#b3a995',
    islandRockDark: '#4f483e',
    islandFoliageDark: '#165a34',
    islandFoliageMid: '#228346',
    islandFoliageLight: '#4cb05c',
    shipTintLight: 'rgba(255, 250, 232, 0.14)',
    shipTintDark: 'rgba(6, 30, 36, 0.22)',
    explosionGlowStrength: 0.78
  },
  arctic: {
    id: 'arctic',
    label: 'Arktische See',
    shortLabel: 'Arktis',
    swatch: 'linear-gradient(135deg, #93c5fd 0%, #3b6f9c 55%, #162e48 100%)',
    accentColor: '#7dd3fc',
    accentGlow: 'rgba(125, 211, 252, 0.4)',
    uiBgTop: '#142334',
    uiBgBottom: '#0a1420',
    waterShallow: '#6da5c9',
    waterMid: '#37668e',
    waterDeep: '#1d4061',
    waterAbyss: '#10253b',
    causticColor: 'rgba(218, 240, 255, 1)',
    causticAlpha: 0.12,
    waveCrestColor: 'rgba(230, 245, 255, 0.26)',
    foamColor: 'rgba(244, 250, 255, 0.9)',
    sunSpecularColor: 'rgba(235, 247, 255, 0.18)',
    cloudShadowColor: 'rgba(10, 22, 38, 1)',
    cloudShadowAlpha: 0.18,
    gridLine: 'rgba(214, 236, 255, 0.15)',
    gridLineMajor: 'rgba(232, 246, 255, 0.26)',
    frameOuter: '#1a2634',
    frameInner: '#28384a',
    frameBevelLight: 'rgba(216, 236, 255, 0.34)',
    frameBevelDark: 'rgba(7, 13, 22, 0.74)',
    frameTrim: '#93c5fd',
    axisBg: '#172331',
    axisText: '#a8c2da',
    axisHoverText: '#e0f2fe',
    islandStyle: 'arctic',
    islandShoal: 'rgba(166, 216, 245, 0.38)',
    islandBeach: '#d5e9f7',
    islandRockBase: '#8caac2',
    islandRockLight: '#eef7ff',
    islandRockDark: '#476580',
    islandFoliageDark: '#6b94b5',
    islandFoliageMid: '#b5d6ed',
    islandFoliageLight: '#f4faff',
    shipTintLight: 'rgba(220, 240, 255, 0.16)',
    shipTintDark: 'rgba(10, 22, 38, 0.28)',
    explosionGlowStrength: 0.95
  },
  sunset: {
    id: 'sunset',
    label: 'Abendrot-Flotte',
    shortLabel: 'Abendrot',
    swatch: 'linear-gradient(135deg, #f59e0b 0%, #8f4742 50%, #191d3a 100%)',
    accentColor: '#f59e0b',
    accentGlow: 'rgba(245, 158, 11, 0.44)',
    uiBgTop: '#231b2e',
    uiBgBottom: '#0f101d',
    waterShallow: '#9e5641',
    waterMid: '#433859',
    waterDeep: '#202442',
    waterAbyss: '#11152c',
    causticColor: 'rgba(255, 198, 118, 1)',
    causticAlpha: 0.15,
    waveCrestColor: 'rgba(255, 196, 128, 0.22)',
    foamColor: 'rgba(255, 228, 198, 0.74)',
    sunSpecularColor: 'rgba(255, 184, 92, 0.24)',
    cloudShadowColor: 'rgba(10, 8, 22, 1)',
    cloudShadowAlpha: 0.22,
    gridLine: 'rgba(255, 206, 150, 0.13)',
    gridLineMajor: 'rgba(255, 216, 168, 0.24)',
    frameOuter: '#1c1826',
    frameInner: '#2b2436',
    frameBevelLight: 'rgba(255, 194, 128, 0.28)',
    frameBevelDark: 'rgba(8, 6, 14, 0.78)',
    frameTrim: '#f59e0b',
    axisBg: '#191523',
    axisText: '#c0a99f',
    axisHoverText: '#fbbf24',
    islandStyle: 'volcanic',
    islandShoal: 'rgba(217, 119, 64, 0.28)',
    islandBeach: '#7d6254',
    islandRockBase: '#45393e',
    islandRockLight: '#7c5d54',
    islandRockDark: '#241d24',
    islandFoliageDark: '#2e3529',
    islandFoliageMid: '#464d36',
    islandFoliageLight: '#786741',
    shipTintLight: 'rgba(255, 190, 120, 0.18)',
    shipTintDark: 'rgba(12, 10, 26, 0.34)',
    explosionGlowStrength: 1.35
  }
};

export const ARENA_THEME_LIST: readonly ArenaTheme[] = [
  ARENA_THEMES.ocean,
  ARENA_THEMES.caribbean,
  ARENA_THEMES.arctic,
  ARENA_THEMES.sunset
];

const STORAGE_KEY = 'schiffe_arena_theme_v1';

const LEGACY_THEME_MAP: Record<string, ArenaThemeId> = {
  classic_ocean: 'ocean',
  caribbean_atoll: 'caribbean',
  arctic_sea: 'arctic',
  sunset_fleet: 'sunset'
};

export function loadArenaThemeId(): ArenaThemeId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      if (raw in ARENA_THEMES) return raw as ArenaThemeId;
      if (raw in LEGACY_THEME_MAP) return LEGACY_THEME_MAP[raw]!;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'ocean';
}

export function saveArenaThemeId(id: ArenaThemeId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Ignore storage access errors
  }
}

interface ArenaThemeContextValue {
  themeId: ArenaThemeId;
  theme: ArenaTheme;
  isRoomSynced: boolean;
  setThemeId: (id: ArenaThemeId) => void;
}

const ArenaThemeContext = createContext<ArenaThemeContextValue>({
  themeId: 'ocean',
  theme: ARENA_THEMES.ocean,
  isRoomSynced: false,
  setThemeId: () => undefined
});

export function ArenaThemeProvider({
  syncedThemeId = null,
  children
}: {
  syncedThemeId?: ArenaThemeId | null;
  children: ReactNode;
}) {
  const [localThemeId, setLocalThemeId] = useState<ArenaThemeId>(() => loadArenaThemeId());

  const setThemeId = useCallback((id: ArenaThemeId) => {
    setLocalThemeId(id);
    saveArenaThemeId(id);
  }, []);

  const isRoomSynced = Boolean(syncedThemeId && syncedThemeId in ARENA_THEMES);
  const themeId: ArenaThemeId = isRoomSynced ? syncedThemeId! : localThemeId;
  const theme = ARENA_THEMES[themeId];

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.arenaTheme = themeId;
    root.style.setProperty('--arena-accent', theme.accentColor);
    root.style.setProperty('--arena-accent-glow', theme.accentGlow);
    root.style.setProperty('--arena-bg-top', theme.uiBgTop);
    root.style.setProperty('--arena-bg-bottom', theme.uiBgBottom);
    root.style.setProperty('--arena-trim', theme.frameTrim);
  }, [theme, themeId]);

  return createElement(
    ArenaThemeContext.Provider,
    { value: { themeId, theme, isRoomSynced, setThemeId } },
    children
  );
}

export function useArenaTheme(): ArenaThemeContextValue {
  return useContext(ArenaThemeContext);
}
