import React, { useCallback, useEffect, useState } from 'react';
import { Cloud, CloudOff, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface SyncStatusResponse {
  configured: boolean;
  runtime: string;
  last_synced_at: string | null;
  status: 'idle' | 'syncing' | 'error';
  error: string | null;
}

/**
 * Compact Cloud Sync status pill + 1-click refresh button in the Top Slate Bar.
 * Renders NULL when Turso is not configured (pure offline desktop stays clutter-free).
 */
export const CloudSyncPill: React.FC = () => {
  const [status, setStatus] = useState<SyncStatusResponse | null>(null);
  const [syncing, setSyncing] = useState(false);

  const runSyncNow = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setStatus((prev) => (prev ? { ...prev, status: 'error', error: 'Offline' } : prev));
      return;
    }
    setSyncing(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        last_synced_at?: string | null;
        error?: string | null;
      }>('/api/sync', { method: 'POST' });
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              status: res.ok ? 'idle' : 'error',
              last_synced_at: res.last_synced_at ?? prev.last_synced_at,
              error: res.error ?? null,
            }
          : prev
      );
    } catch {
      setStatus((prev) => (prev ? { ...prev, status: 'error', error: 'Offline' } : prev));
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let intervalId: number | null = null;

    apiFetch<SyncStatusResponse>('/api/sync/status')
      .then((res) => {
        if (!active) return;
        setStatus(res);
        if (res.configured) {
          if (typeof navigator === 'undefined' || navigator.onLine) {
            void runSyncNow();
          }
          intervalId = window.setInterval(() => {
            if (typeof navigator === 'undefined' || navigator.onLine) {
              void runSyncNow();
            }
          }, 90_000);
        }
      })
      .catch(() => {
        // Offline desktop stays completely quiet
      });

    return () => {
      active = false;
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [runSyncNow]);

  if (!status || !status.configured) return null;

  const isOffline =
    status.status === 'error' || (typeof navigator !== 'undefined' && !navigator.onLine);
  const label = syncing || status.status === 'syncing'
    ? 'Syncing…'
    : isOffline
    ? 'Offline'
    : 'Synced';

  return (
    <button
      type="button"
      onClick={() => void runSyncNow()}
      disabled={syncing}
      data-testid="cloud-sync-pill"
      title={
        status.last_synced_at
          ? `Last synced: ${new Date(status.last_synced_at).toLocaleTimeString()} • Click to sync now`
          : 'Click to sync with Turso Cloud'
      }
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-mono-time border border-[var(--lg-border)] bg-white/[0.04] hover:border-[#D4AF37]/50 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors disabled:opacity-60"
    >
      {isOffline ? (
        <CloudOff className="w-3 h-3 text-amber-400 shrink-0" />
      ) : (
        <Cloud className="w-3 h-3 text-emerald-400 shrink-0" />
      )}
      <span>{label}</span>
      <RefreshCw className={`w-2.5 h-2.5 shrink-0 ${syncing ? 'animate-spin text-[#D4AF37]' : 'opacity-70'}`} />
    </button>
  );
};
