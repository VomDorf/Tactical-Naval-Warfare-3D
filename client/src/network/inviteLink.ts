export interface PendingInvite {
  roomCode: string;
  password?: string;
}

/**
 * Parses an invite hash of the form `#join=ABCD` or `#join=ABCD&pw=KURS-42`.
 * Using the URL hash ensures the password is never sent to server / Nginx logs.
 */
export function parseInviteHash(rawHash: string): PendingInvite | null {
  const hash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  if (!hash) return null;

  const params = new URLSearchParams(hash);
  const rawCode = params.get('join');
  if (!rawCode) return null;

  const roomCode = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(roomCode)) return null;

  const rawPw = params.get('pw');
  const password = rawPw ? rawPw.trim().slice(0, 32) : '';

  return {
    roomCode,
    ...(password.length > 0 ? { password } : {})
  };
}

export function buildInviteUrl(roomCode: string, password?: string | null): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  const cleanCode = roomCode.trim().toUpperCase();
  const cleanPw = typeof password === 'string' ? password.trim() : '';
  if (cleanPw.length > 0) {
    return `${base}#join=${cleanCode}&pw=${encodeURIComponent(cleanPw)}`;
  }
  return `${base}#join=${cleanCode}`;
}

export function clearInviteHashFromUrl(): void {
  try {
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, '', cleanUrl);
  } catch {
    // Ignore history API errors in restricted contexts
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
