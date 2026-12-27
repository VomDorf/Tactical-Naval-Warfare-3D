export const DEFAULT_SFX_VOLUME = 0.1;
export const DEFAULT_SFX_MUTED = false;
export const DEFAULT_AMBIENCE_VOLUME = 0.1;
export const DEFAULT_AMBIENCE_MUTED = false;

// Legacy aliases
export const DEFAULT_VOLUME = DEFAULT_SFX_VOLUME;
export const DEFAULT_MUTED = DEFAULT_SFX_MUTED;

// Versioned audio settings key so existing users migrate cleanly to the gentle 10% default
const AUDIO_STORAGE_KEY_V2 = 'tnw_audio_v2';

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

function readV2Settings(storage: Storage): StoredAudioSettings | null {
  try {
    const raw = storage.getItem(AUDIO_STORAGE_KEY_V2);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAudioSettings>;
    return {
      sfxVolume:
        typeof parsed.sfxVolume === 'number'
          ? clampVolume(parsed.sfxVolume, DEFAULT_SFX_VOLUME)
          : DEFAULT_SFX_VOLUME,
      sfxMuted: typeof parsed.sfxMuted === 'boolean' ? parsed.sfxMuted : DEFAULT_SFX_MUTED,
      ambienceVolume:
        typeof parsed.ambienceVolume === 'number'
          ? clampVolume(parsed.ambienceVolume, DEFAULT_AMBIENCE_VOLUME)
          : DEFAULT_AMBIENCE_VOLUME,
      ambienceMuted:
        typeof parsed.ambienceMuted === 'boolean' ? parsed.ambienceMuted : DEFAULT_AMBIENCE_MUTED
    };
  } catch {
    return null;
  }
}

function writeV2Settings(storage: Storage, settings: StoredAudioSettings): void {
  try {
    storage.setItem(AUDIO_STORAGE_KEY_V2, JSON.stringify(settings));
  } catch {
    // Ignore storage write errors.
  }
}

export function loadAudioSettings(): StoredAudioSettings {
  const defaults: StoredAudioSettings = {
    sfxVolume: DEFAULT_SFX_VOLUME,
    sfxMuted: DEFAULT_SFX_MUTED,
    ambienceVolume: DEFAULT_AMBIENCE_VOLUME,
    ambienceMuted: DEFAULT_AMBIENCE_MUTED
  };

  const storage = getSafeStorage();
  if (!storage) {
    return defaults;
  }

  return readV2Settings(storage) ?? defaults;
}

function updateStoredAudio(patch: Partial<StoredAudioSettings>): void {
  const storage = getSafeStorage();
  if (!storage) return;
  const current = readV2Settings(storage) ?? {
    sfxVolume: DEFAULT_SFX_VOLUME,
    sfxMuted: DEFAULT_SFX_MUTED,
    ambienceVolume: DEFAULT_AMBIENCE_VOLUME,
    ambienceMuted: DEFAULT_AMBIENCE_MUTED
  };
  writeV2Settings(storage, { ...current, ...patch });
}

export function saveSfxVolume(volume: number): void {
  updateStoredAudio({ sfxVolume: clampVolume(volume, DEFAULT_SFX_VOLUME) });
}

export function saveSfxMuted(muted: boolean): void {
  updateStoredAudio({ sfxMuted: Boolean(muted) });
}

export function saveAmbienceVolume(volume: number): void {
  updateStoredAudio({ ambienceVolume: clampVolume(volume, DEFAULT_AMBIENCE_VOLUME) });
}

export function saveAmbienceMuted(muted: boolean): void {
  updateStoredAudio({ ambienceMuted: Boolean(muted) });
}

// Legacy compatibility exports
export const saveVolume = saveSfxVolume;
export const saveMuted = saveSfxMuted;
