// In-memory auth tokens only (never persisted in localStorage/sessionStorage)
let playerTokenMemory: string | null = null;
let adminTokenMemory: string | null = null;

export function setPlayerToken(token: string | null) {
  playerTokenMemory = token;
}

export function getPlayerToken(): string | null {
  return playerTokenMemory;
}

export function setAdminToken(token: string | null) {
  adminTokenMemory = token;
}

export function getAdminToken(): string | null {
  return adminTokenMemory;
}

export function formatEtb(cents: number): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  return (safe / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface TelegramWebAppHandle {
  initData?: string;
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
  };
}

export function getTelegramWebApp(): TelegramWebAppHandle | null {
  const win = window as unknown as { Telegram?: { WebApp?: TelegramWebAppHandle } };
  return win.Telegram?.WebApp ?? null;
}

export function triggerHaptic(type: 'light' | 'medium' | 'success' | 'error' = 'light') {
  const tg = getTelegramWebApp();
  if (!tg?.HapticFeedback) return;
  try {
    if (type === 'success' || type === 'error') {
      tg.HapticFeedback.notificationOccurred?.(type);
    } else {
      tg.HapticFeedback.impactOccurred?.(type);
    }
  } catch {
    // Ignore unsupported haptic implementations
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { authMode?: 'player' | 'admin' | 'none' } = {}
): Promise<T> {
  const { authMode = 'player', headers, ...rest } = options;
  const reqHeaders = new Headers(headers);

  if (!reqHeaders.has('Content-Type') && rest.body !== undefined) {
    reqHeaders.set('Content-Type', 'application/json');
  }

  if (authMode === 'player' && playerTokenMemory) {
    reqHeaders.set('Authorization', `Bearer ${playerTokenMemory}`);
  } else if (authMode === 'admin' && adminTokenMemory) {
    reqHeaders.set('Authorization', `Bearer ${adminTokenMemory}`);
  }

  const res = await fetch(path, {
    ...rest,
    headers: reqHeaders,
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `Request failed (${res.status})` };
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }

  return data as T;
}
