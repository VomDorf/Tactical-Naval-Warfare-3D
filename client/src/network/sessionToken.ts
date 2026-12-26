const TOKEN_STORAGE_KEY = 'schiffe_cic_player_token_v1';
const NAME_STORAGE_KEY = 'schiffe_cic_player_name_v1';

function generateFallbackUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getOrCreatePlayerToken(): string {
  try {
    const existing = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (existing && existing.trim().length >= 16) {
      return existing.trim();
    }
    const created = generateFallbackUuid();
    window.localStorage.setItem(TOKEN_STORAGE_KEY, created);
    return created;
  } catch {
    return generateFallbackUuid();
  }
}

export function getStoredPlayerName(): string {
  try {
    const stored = window.localStorage.getItem(NAME_STORAGE_KEY);
    if (stored && stored.trim().length >= 2) {
      return stored.trim().slice(0, 20);
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return `Kommandant-${Math.floor(100 + Math.random() * 900)}`;
}

export function saveStoredPlayerName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 20);
  try {
    if (clean.length >= 2) {
      window.localStorage.setItem(NAME_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage access errors
  }
  return clean;
}
