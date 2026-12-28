const PIN_STORAGE_KEY = 'mm_studio_pin';

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim();
  return configured ? configured.replace(/\/+$/, '') : '';
}

export function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = getApiBaseUrl();
  return base ? `${base}${url.startsWith('/') ? url : `/${url}`}` : url;
}

export function getStudioPin(): string {
  try {
    return localStorage.getItem(PIN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStudioPin(pin: string): void {
  try {
    if (pin) localStorage.setItem(PIN_STORAGE_KEY, pin);
    else localStorage.removeItem(PIN_STORAGE_KEY);
  } catch {
    // ignore quota errors
  }
}

export interface RuntimeHealth {
  ok: boolean;
  runtime: 'desktop' | 'cloud';
  gpu_available: boolean;
}

let cachedHealth: RuntimeHealth | null = null;
export async function fetchRuntimeHealth(): Promise<RuntimeHealth> {
  if (cachedHealth) return cachedHealth;
  try {
    const resp = await fetch(resolveApiUrl('/api/health'));
    if (resp.ok) {
      const data = await resp.json();
      cachedHealth = {
        ok: Boolean(data.ok ?? data.status === 'ok'),
        runtime: data.runtime === 'cloud' ? 'cloud' : 'desktop',
        gpu_available: Boolean(data.gpu_available ?? data.runtime !== 'cloud'),
      };
      return cachedHealth;
    }
  } catch {
    // offline fallback assumes desktop
  }
  return { ok: false, runtime: 'desktop', gpu_available: true };
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let activeWrites = 0;

function emitSaveActivity(delta: number): void {
  if (typeof window === 'undefined') return;
  activeWrites = Math.max(0, activeWrites + delta);
  window.dispatchEvent(
    new CustomEvent('studio:save-activity', { detail: { active: activeWrites > 0, count: activeWrites } })
  );
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const isWrite = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  const headers = new Headers(init?.headers || {});
  if (!(init?.body instanceof FormData) && !headers.has('Content-Type') && method !== 'GET') {
    headers.set('Content-Type', 'application/json');
  }
  const pin = getStudioPin();
  if (pin && !headers.has('X-Studio-Pin')) {
    headers.set('X-Studio-Pin', pin);
  }
  if (isWrite) emitSaveActivity(1);
  try {
    const resp = await fetch(resolveApiUrl(url), { ...init, headers });
    if (resp.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mm:pin-required'));
    }
    if (!resp.ok) {
      let detail = `Request failed (${resp.status})`;
      try {
        const data = await resp.json();
        detail = data.detail || detail;
      } catch {
        const txt = await resp.text();
        if (txt) detail = txt;
      }
      throw new ApiError(resp.status, detail);
    }
    if (resp.status === 204) return undefined as T;
    return (await resp.json()) as T;
  } finally {
    if (isWrite) emitSaveActivity(-1);
  }
}

export function mediaUrl(projectSlug: string | undefined, relativePath: string | undefined): string {
  if (!projectSlug || !relativePath) return '';
  return `/media/${encodeURIComponent(projectSlug)}/${relativePath.split('/').map(encodeURIComponent).join('/')}`;
}

export function formatMs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const remMs = clamped % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`;
}

export function parseTimeToMs(str: string): number {
  const clean = (str || '').trim();
  if (!clean) return 0;
  const parts = clean.split(':');
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return Math.round((m * 60 + s) * 1000);
  }
  return Math.max(0, Math.round((Number(clean) || 0) * 1000));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
