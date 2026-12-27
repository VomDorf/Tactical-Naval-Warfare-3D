import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode
} from 'react';

export type HitMarkerStyle = 'clean' | 'beacon' | 'classic_fire' | 'inferno';
export type MissMarkerStyle = 'ripple' | 'cross' | 'buoy' | 'foam';

export interface VisualEffectSettings {
  hitStyle: HitMarkerStyle;
  missStyle: MissMarkerStyle;
}

export const HIT_MARKER_STYLES: readonly HitMarkerStyle[] = [
  'clean',
  'beacon',
  'classic_fire',
  'inferno'
] as const;

export const MISS_MARKER_STYLES: readonly MissMarkerStyle[] = [
  'ripple',
  'cross',
  'buoy',
  'foam'
] as const;

export const DEFAULT_VISUAL_EFFECTS: VisualEffectSettings = {
  hitStyle: 'clean',
  missStyle: 'ripple'
};

const STORAGE_KEY = 'schiffe_visual_effects_v1';

function loadStoredVisualEffects(): VisualEffectSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_VISUAL_EFFECTS;
    const parsed = JSON.parse(raw) as Partial<VisualEffectSettings>;
    const hitStyle: HitMarkerStyle =
      parsed.hitStyle && HIT_MARKER_STYLES.includes(parsed.hitStyle)
        ? parsed.hitStyle
        : DEFAULT_VISUAL_EFFECTS.hitStyle;
    const missStyle: MissMarkerStyle =
      parsed.missStyle && MISS_MARKER_STYLES.includes(parsed.missStyle)
        ? parsed.missStyle
        : DEFAULT_VISUAL_EFFECTS.missStyle;
    return { hitStyle, missStyle };
  } catch {
    return DEFAULT_VISUAL_EFFECTS;
  }
}

function saveVisualEffects(next: VisualEffectSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

interface VisualEffectsContextValue {
  settings: VisualEffectSettings;
  setHitStyle: (style: HitMarkerStyle) => void;
  setMissStyle: (style: MissMarkerStyle) => void;
}

const VisualEffectsContext = createContext<VisualEffectsContextValue>({
  settings: DEFAULT_VISUAL_EFFECTS,
  setHitStyle: () => {},
  setMissStyle: () => {}
});

export function VisualEffectsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<VisualEffectSettings>(() => loadStoredVisualEffects());

  const setHitStyle = useCallback((hitStyle: HitMarkerStyle) => {
    setSettings((prev) => {
      const next: VisualEffectSettings = { ...prev, hitStyle };
      saveVisualEffects(next);
      return next;
    });
  }, []);

  const setMissStyle = useCallback((missStyle: MissMarkerStyle) => {
    setSettings((prev) => {
      const next: VisualEffectSettings = { ...prev, missStyle };
      saveVisualEffects(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ settings, setHitStyle, setMissStyle }),
    [settings, setHitStyle, setMissStyle]
  );

  return (
    <VisualEffectsContext.Provider value={value}>{children}</VisualEffectsContext.Provider>
  );
}

export function useVisualEffects(): VisualEffectsContextValue {
  return useContext(VisualEffectsContext);
}
