export const DEFAULT_SFX_VOLUME = 0.7;
export const DEFAULT_SFX_MUTED = false;
export const DEFAULT_AMBIENCE_VOLUME = 0.45;
export const DEFAULT_AMBIENCE_MUTED = false;

// Legacy aliases
export const DEFAULT_VOLUME = DEFAULT_SFX_VOLUME;
export const DEFAULT_MUTED = DEFAULT_SFX_MUTED;

const SFX_VOLUME_KEY = 'schiffe.audio.sfxVolume';
const SFX_MUTED_KEY = 'schiffe.audio.sfxMuted';
const AMBIENCE_VOLUME_KEY = 'schiffe.audio.ambienceVolume';
const AMBIENCE_MUTED_KEY = 'schiffe.audio.ambienceMuted';

// Legacy storage keys for seamless migration
const LEGACY_VOLUME_KEY = 'schiffe.audio.volume';
const LEGACY_MUTED_KEY = 'schiffe.audio.muted';

export interface StoredAudioSettings {
  sfxVolume: number;
  sfxMuted: boolean;
  ambienceVolume: number;
  ambienceMuted: boolean;
}

export function clampVolume(volume: number, fallback = DEFAULT_SFX_VOLUME): number {
  if (!Number.isFinite(volume)) {
    return fallback;
  }
  if (volume <= 0) {
    return 0;
  }
  if (volume >= 1) {
    return 1;
  }
  return volume;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function readNumber(storage: Storage, key: string, fallbackKey: string | null, defaultVal: number): number {
  try {
    const raw = storage.getItem(key) ?? (fallbackKey ? storage.getItem(fallbackKey) : null);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return clampVolume(parsed, defaultVal);
      }
    }
  } catch {
    // Ignore storage read errors.
  }
  return defaultVal;
}

function readBoolean(storage: Storage, key: string, fallbackKey: string | null, defaultVal: boolean): boolean {
  try {
    const raw = storage.getItem(key) ?? (fallbackKey ? storage.getItem(fallbackKey) : null);
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
  } catch {
    // Ignore storage read errors.
  }
  return defaultVal;
}

export function loadAudioSettings(): StoredAudioSettings {
  const storage = getSafeStorage();
  if (!storage) {
    return {
      sfxVolume: DEFAULT_SFX_VOLUME,
      sfxMuted: DEFAULT_SFX_MUTED,
      ambienceVolume: DEFAULT_AMBIENCE_VOLUME,
      ambienceMuted: DEFAULT_AMBIENCE_MUTED
    };
  }

  return {
    sfxVolume: readNumber(storage, SFX_VOLUME_KEY, LEGACY_VOLUME_KEY, DEFAULT_SFX_VOLUME),
    sfxMuted: readBoolean(storage, SFX_MUTED_KEY, LEGACY_MUTED_KEY, DEFAULT_SFX_MUTED),
    ambienceVolume: readNumber(storage, AMBIENCE_VOLUME_KEY, null, DEFAULT_AMBIENCE_VOLUME),
    ambienceMuted: readBoolean(storage, AMBIENCE_MUTED_KEY, null, DEFAULT_AMBIENCE_MUTED)
  };
}

export function saveSfxVolume(volume: number): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const clamped = String(clampVolume(volume, DEFAULT_SFX_VOLUME));
    storage.setItem(SFX_VOLUME_KEY, clamped);
  } catch {
    // Ignore storage write errors.
  }
}

export function saveSfxMuted(muted: boolean): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(SFX_MUTED_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage write errors.
  }
}

export function saveAmbienceVolume(volume: number): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const clamped = String(clampVolume(volume, DEFAULT_AMBIENCE_VOLUME));
    storage.setItem(AMBIENCE_VOLUME_KEY, clamped);
  } catch {
    // Ignore storage write errors.
  }
}

export function saveAmbienceMuted(muted: boolean): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(AMBIENCE_MUTED_KEY, muted ? 'true' : 'false');
  } catch {
    // Ignore storage write errors.
  }
}

// Legacy compatibility exports
export const saveVolume = saveSfxVolume;
export const saveMuted = saveSfxMuted;
