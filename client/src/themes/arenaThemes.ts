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
    swatch: 'linear-gradient(135deg, #2496cf 0%, #0d4b82 55%, #07264a 100%)',
    accentColor: '#38bdf8',
    accentGlow: 'rgba(56, 189, 248, 0.38)',
    uiBgTop: '#0d2238',
    uiBgBottom: '#071322',
    waterShallow: '#2597cf',
    waterMid: '#12649e',
    waterDeep: '#0a3f70',
    waterAbyss: '#062547',
    causticColor: 'rgba(170, 232, 255, 1)',
    causticAlpha: 0.14,
    waveCrestColor: 'rgba(210, 242, 255, 0.22)',
    foamColor: 'rgba(236, 249, 255, 0.82)',
    sunSpecularColor: 'rgba(220, 245, 255, 0.16)',
    cloudShadowColor: 'rgba(4, 18, 38, 1)',
    cloudShadowAlpha: 0.16,
    gridLine: 'rgba(205, 236, 255, 0.14)',
    gridLineMajor: 'rgba(224, 244, 255, 0.24)',
    frameOuter: '#142233',
    frameInner: '#1e334a',
    frameBevelLight: 'rgba(186, 219, 248, 0.28)',
    frameBevelDark: 'rgba(3, 10, 20, 0.72)',
    frameTrim: '#d4a147',
    axisBg: '#122030',
    axisText: '#9bb6d1',
    axisHoverText: '#f5c45e',
    islandStyle: 'temperate',
    islandShoal: 'rgba(62, 198, 224, 0.36)',
    islandBeach: '#d9c394',
    islandRockBase: '#636c73',
    islandRockLight: '#8f999f',
    islandRockDark: '#394047',
    islandFoliageDark: '#1f4f32',
    islandFoliageMid: '#2f6e44',
    islandFoliageLight: '#4e9158',
    shipTintLight: 'rgba(225, 242, 255, 0.12)',
    shipTintDark: 'rgba(6, 20, 38, 0.24)',
    explosionGlowStrength: 0.85
  },
  caribbean: {
    id: 'caribbean',
    label: 'Karibik-Atoll',
    shortLabel: 'Karibik',
    swatch: 'linear-gradient(135deg, #2dd4bf 0%, #0891b2 55%, #0c4a62 100%)',
    accentColor: '#2dd4bf',
    accentGlow: 'rgba(45, 212, 191, 0.4)',
    uiBgTop: '#0b2a34',
    uiBgBottom: '#06171f',
    waterShallow: '#36d6c3',
    waterMid: '#0e96ad',
    waterDeep: '#095f7c',
    waterAbyss: '#073c52',
    causticColor: 'rgba(204, 255, 245, 1)',
    causticAlpha: 0.19,
    waveCrestColor: 'rgba(232, 255, 252, 0.25)',
    foamColor: 'rgba(245, 255, 253, 0.86)',
    sunSpecularColor: 'rgba(255, 250, 220, 0.19)',
    cloudShadowColor: 'rgba(5, 32, 42, 1)',
    cloudShadowAlpha: 0.15,
    gridLine: 'rgba(220, 255, 250, 0.16)',
    gridLineMajor: 'rgba(236, 255, 252, 0.28)',
    frameOuter: '#142a32',
    frameInner: '#1e3e47',
    frameBevelLight: 'rgba(186, 248, 240, 0.28)',
    frameBevelDark: 'rgba(4, 16, 22, 0.72)',
    frameTrim: '#e5a93c',
    axisBg: '#12262e',
    axisText: '#97c7cc',
    axisHoverText: '#fbbf24',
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
