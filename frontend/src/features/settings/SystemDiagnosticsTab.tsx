import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  Keyboard,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch, formatBytes } from '@/lib/api';
import { AppSettings, SystemDiagnosticsReport } from '@/lib/types';
import { Badge, Button, Input, Panel } from '@/components/ui/primitives';

interface SystemDiagnosticsTabProps {
  onSettingsImported: (next: AppSettings) => void;
  onDiagnosticsLoaded?: (diag: SystemDiagnosticsReport) => void;
}

const SHORTCUTS: Array<{ module: string; keys: string; action: string }> = [
  { module: 'Global', keys: 'Ctrl + K', action: 'Open Command Palette & Fuzzy Search' },
  { module: 'Mind Studio', keys: 'Tab / Enter', action: 'Add child idea / Add sibling idea' },
  { module: 'Mind Studio', keys: 'Space / F / Ctrl+Z', action: 'Collapse subtree / Focus branch / Undo' },
  { module: 'Screenplay', keys: 'Tab / Enter', action: 'Cycle Cue/Dialogue/Action elements' },
  { module: 'Audio Studio', keys: 'Space / M / I / O', action: 'Play/Pause / Drop Marker / Set In & Out locks' },
  { module: 'Timeline', keys: 'S / L / F', action: 'Split clip / Toggle Snap / Fit sequence' },
  { module: 'Storyboard', keys: 'O / Space', action: 'Toggle Onion Skinning / Animatic playback' },
];

export const SystemDiagnosticsTab: React.FC<SystemDiagnosticsTabProps> = ({
  onSettingsImported,
  onDiagnosticsLoaded,
}) => {
  const [diag, setDiag] = useState<SystemDiagnosticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingDb, setCheckingDb] = useState(false);
  const [dbCheckResult, setDbCheckResult] = useState<{
    integrity: string;
    before_bytes: number;
    after_bytes: number;
  } | null>(null);
  const [shortcutFilter, setShortcutFilter] = useState('');
  const [newStoragePath, setNewStoragePath] = useState('');
  const [changingStorage, setChangingStorage] = useState(false);

  const loadDiagnostics = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<SystemDiagnosticsReport>('/api/settings/diagnostics');
      setDiag(data);
      onDiagnosticsLoaded?.(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDiagnostics();
  }, []);

  const handleSqliteCheck = async () => {
    setCheckingDb(true);
    try {
      const res = await apiFetch<{ ok: boolean; integrity: string; before_bytes: number; after_bytes: number }>(
        '/api/settings/diagnostics/sqlite-check',
        { method: 'POST', body: JSON.stringify({ vacuum: true }) }
      );
      setDbCheckResult(res);
      toast.success(`SQLite integrity: ${res.integrity.toUpperCase()}`);
      loadDiagnostics();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'SQLite check failed.');
    } finally {
      setCheckingDb(false);
    }
  };

  const handleOpenDataDir = async () => {
    const res = await apiFetch<{ ok: boolean; opened: boolean; path: string }>(
      '/api/settings/diagnostics/open-data-dir',
      { method: 'POST' }
    );
    toast.success(`Personal Storage Folder: ${res.path}`);
  };

  const handleChangeStorage = async () => {
    if (!newStoragePath.trim()) {
      toast.error('Enter a folder path (e.g. D:\\MithramandaliStudio)');
      return;
    }
    setChangingStorage(true);
    try {
      const res = await apiFetch<{ ok: boolean; new_data_root: string; message: string }>(
        '/api/settings/storage/change',
        {
          method: 'POST',
          body: JSON.stringify({ new_data_root: newStoragePath.trim(), migrate_existing: true }),
        }
      );
      toast.success(res.message);
      setNewStoragePath('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to change storage folder.');
    } finally {
      setChangingStorage(false);
    }
  };

  const handleExportPrefs = async () => {
    const data = await apiFetch<Record<string, unknown>>('/api/settings/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mithramandali_preferences.json';
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Exported non-secret Studio preferences JSON');
  };

  const handleImportPrefs = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const updated = await apiFetch<AppSettings>('/api/settings/import', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      onSettingsImported(updated);
      toast.success('Imported Studio preferences JSON');
    } catch {
      toast.error('Invalid preferences JSON file.');
    }
  };

  const filteredShortcuts = SHORTCUTS.filter((s) => {
    const q = shortcutFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      s.module.toLowerCase().includes(q) ||
      s.keys.toLowerCase().includes(q) ||
      s.action.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5" data-testid="settings-tab-system">
      {/* Runtime Capabilities Matrix */}
      <Panel className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm font-semibold">Runtime Capabilities Matrix</div>
          <Button size="sm" variant="secondary" onClick={loadDiagnostics} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5" data-testid="capabilities-grid">
          {(diag?.capabilities || []).map((cap) => (
            <div
              key={cap.key}
              className="p-3 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">{cap.label}</span>
                <Badge tone={cap.ready ? 'green' : cap.optional ? 'gold' : 'red'}>
                  {cap.ready ? 'Ready' : cap.optional ? 'Optional' : 'Missing'}
                </Badge>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">{cap.impact}</p>
            </div>
          ))}
        </div>
      </Panel>

      {/* SQLite Health & Storage Breakdown */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Database className="w-4 h-4 text-[var(--mandali-gold)]" />
            <span>SQLite Health, Local Storage & Preferences Backup</span>
          </div>
          {diag && (
            <Badge tone="green">
              {diag.sqlite.journal_mode} • Rev {diag.sqlite.alembic_revision}
            </Badge>
          )}
        </div>

        {diag && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <div className="text-[10px] uppercase text-[var(--text-muted)]">SQLite Database</div>
              <div className="font-semibold font-mono-time mt-0.5">{formatBytes(diag.sqlite.db_size_bytes)}</div>
              <div className="text-[10px] text-[var(--text-muted)] truncate">{diag.sqlite.db_path}</div>
            </div>
            <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <div className="text-[10px] uppercase text-[var(--text-muted)]">Media & Exports Usage</div>
              <div className="font-semibold font-mono-time mt-0.5">
                {formatBytes(diag.storage.total_projects_bytes)}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Across {diag.sqlite.project_count} active slate(s)
              </div>
            </div>
            <div className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <div className="text-[10px] uppercase text-[var(--text-muted)]">Per-Slate Disk</div>
              <div className="space-y-0.5 mt-1 max-h-14 overflow-y-auto text-[11px]">
                {diag.storage.projects.map((p) => (
                  <div key={p.project_id} className="flex justify-between gap-2">
                    <span className="truncate">{p.title}</span>
                    <span className="font-mono-time text-[var(--text-secondary)]">
                      {formatBytes(p.total_bytes)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {dbCheckResult && (
          <div
            className="p-2.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 flex items-center gap-2"
            data-testid="sqlite-check-result"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              PRAGMA integrity_check: <strong>{dbCheckResult.integrity}</strong> ({formatBytes(dbCheckResult.before_bytes)} → {formatBytes(dbCheckResult.after_bytes)})
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="gold"
            onClick={handleSqliteCheck}
            disabled={checkingDb}
            data-testid="sqlite-check-btn"
          >
            <HardDrive className="w-3.5 h-3.5" />
            {checkingDb ? 'Checking...' : 'Run SQLite Integrity Check & Compact'}
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={handleOpenDataDir} data-testid="open-data-dir-btn">
            <FolderOpen className="w-3.5 h-3.5" /> Open Personal Storage Folder
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={handleExportPrefs} data-testid="export-prefs-btn">
            <Download className="w-3.5 h-3.5" /> Export Preferences JSON
          </Button>
          <label className="inline-flex items-center gap-1.5 px-3 h-8 rounded-[5px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-medium cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Import Preferences
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleImportPrefs(e.target.files[0])}
            />
          </label>
        </div>

        {/* Personal Storage Path & Change Storage Folder */}
        {diag && (
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
            <div className="text-[11px] text-[var(--text-secondary)]">
              Active Personal Storage Root:{' '}
              <code className="px-1.5 py-0.5 rounded bg-black/40 font-mono text-[var(--mandali-gold-ink)]">
                {diag.storage.data_root}
              </code>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={newStoragePath}
                onChange={(e) => setNewStoragePath(e.target.value)}
                placeholder="e.g. D:\MithramandaliStudio"
                className="h-8 text-xs max-w-sm"
                data-testid="change-storage-input"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={changingStorage || !newStoragePath.trim()}
                onClick={handleChangeStorage}
                data-testid="change-storage-btn"
              >
                {changingStorage ? 'Migrating...' : 'Change Storage Folder'}
              </Button>
            </div>
          </div>
        )}
      </Panel>

      {/* Keyboard Shortcuts Cheatsheet */}
      <Panel className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard className="w-4 h-4 text-[var(--mandali-gold)]" />
            <span>Studio Keyboard Shortcuts Cheatsheet</span>
          </div>
          <Input
            value={shortcutFilter}
            onChange={(e) => setShortcutFilter(e.target.value)}
            placeholder="Filter shortcuts..."
            className="h-8 text-xs w-48"
          />
        </div>

        <div className="divide-y divide-[var(--border-subtle)]/60 border border-[var(--border-subtle)] rounded-[5px] bg-[var(--bg-canvas)]">
          {filteredShortcuts.map((sc, i) => (
            <div key={i} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <Badge tone="muted">{sc.module}</Badge>
                <span className="text-[var(--text-primary)]">{sc.action}</span>
              </div>
              <kbd className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-[11px] text-[var(--mandali-gold-ink)]">
                {sc.keys}
              </kbd>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
};
