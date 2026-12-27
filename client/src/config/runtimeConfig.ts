declare global {
  interface Window {
    __APP_CONFIG__?: {
      basePath?: string;
    };
  }
}

export function getRuntimeBasePath(): string {
  const raw = window.__APP_CONFIG__?.basePath ?? import.meta.env.BASE_URL ?? '/';
  if (!raw || raw === './' || raw === '.') {
    // Infer subpath if reverse-proxied without injected config
    return '/';
  }
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '/') {
    return '/';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading.slice(0, -1) : withLeading;
}

export function getSocketIoPath(): string {
  const base = getRuntimeBasePath();
  return base === '/' ? '/socket.io' : `${base}/socket.io`;
}

export function getApiUrl(endpoint: string): string {
  const normalized = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const base = getRuntimeBasePath();
  return base === '/' ? normalized : `${base}${normalized}`;
}
