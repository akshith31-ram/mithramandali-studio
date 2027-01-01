import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import {
  Archive,
  ArchiveRestore,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, formatBytes } from '@/lib/api';
import { useProjectWorkspace } from '@/lib/googleWorkspace';
import { ModuleId, Project } from '@/lib/types';
import { Badge, Button, Input, Panel } from '@/components/ui/primitives';

interface Props {
  project: Project | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onOpenRestoreModal: () => void;
  onNavigate: (mod: ModuleId) => void;
  onDeleted: () => void;
}

const FOLDER_META = [
  { key: 'audio' as const, label: 'Audio', color: '#38BDF8' },
  { key: 'assets' as const, label: 'Assets & Posters', color: '#D1A75A' },
  { key: 'storyboards' as const, label: 'Storyboards', color: '#3EA373' },
  { key: 'exports' as const, label: 'Exports', color: '#A855F7' },
  { key: 'backups' as const, label: 'Backups (.zip)', color: '#8F171B' },
];

export const WorkspaceDrawer: React.FC<Props> = ({
  project,
  onClose,
  onRefresh,
  onOpenRestoreModal,
  onNavigate,
  onDeleted,
}) => {
  const [backingUp, setBackingUp] = useState(false);
  const [confirmSlug, setConfirmSlug] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [openedPath, setOpenedPath] = useState<string | null>(null);

  const { workspace } = useProjectWorkspace(project?.id);

  if (!project) return null;

  const storage = project.storage_summary;
  const totalBytes = storage?.total_bytes ?? 0;

  const handleOpenFolder = async () => {
    const res = await apiFetch<{ opened: boolean; path: string }>(
      `/api/projects/${project.id}/open-folder`,
      { method: 'POST' }
    );
    setOpenedPath(res.path);
    if (res.opened) {
      toast.success('Opened local workspace folder.');
    } else {
      toast.info(`Folder path ready: ${res.path}`);
    }
  };

  const handleCopyPath = async () => {
    const pathToCopy = openedPath || `data/projects/${project.slug}`;
    await navigator.clipboard.writeText(pathToCopy);
    toast.success(`Copied: ${pathToCopy}`);
  };

  const handleCreateBackup = async () => {
    setBackingUp(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        filename: string;
        bytes: number;
      }>(`/api/projects/${project.id}/backup`, { method: 'POST' });
      toast.success(`Backup saved: ${res.filename} (${formatBytes(res.bytes)})`);
      await onRefresh();
    } finally {
      setBackingUp(false);
    }
  };

  const handleArchiveToggle = async () => {
    await apiFetch(`/api/projects/${project.id}/archive`, {
      method: 'PATCH',
      body: JSON.stringify({ is_archived: !project.is_archived }),
    });
    toast.success(project.is_archived ? `Restored "${project.title}"` : `Archived "${project.title}"`);
    await onRefresh();
  };

  const handleDelete = async () => {
    if (confirmSlug.trim() !== project.slug) return;
    setDeleting(true);
    try {
      await apiFetch(
        `/api/projects/${project.id}?confirm_slug=${encodeURIComponent(confirmSlug.trim())}`,
        { method: 'DELETE' }
      );
      toast.success(`Deleted "${project.title}" permanently.`);
      onDeleted();
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex justify-end"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] shadow-2xl overflow-y-auto p-5 space-y-5"
        onClick={(e) => e.stopPropagation()}
        data-testid="workspace-inspector-drawer"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--mandali-gold-ink)]">
              <HardDrive className="w-3.5 h-3.5" /> Workspace & Storage Inspector
            </div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)] truncate mt-0.5">
              {project.title}
            </h2>
            <div className="text-[11px] font-mono-time text-[var(--text-muted)]">
              {project.slug}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Disk Usage Stacked Bar + Folder Breakdown */}
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Local Disk Footprint
            </span>
            <Badge tone="gold">{formatBytes(totalBytes)}</Badge>
          </div>

          <div className="h-2.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden flex">
            {totalBytes > 0 ? (
              FOLDER_META.map((fm) => {
                const fBytes = storage?.[fm.key]?.bytes ?? 0;
                const pct = (fBytes / totalBytes) * 100;
                if (pct <= 0) return null;
                return (
                  <div
                    key={fm.key}
                    style={{ width: `${Math.max(pct, 2)}%`, backgroundColor: fm.color }}
                    title={`${fm.label}: ${formatBytes(fBytes)}`}
                  />
                );
              })
            ) : (
              <div className="w-full h-full bg-[var(--border-subtle)] opacity-40" />
            )}
          </div>

          <div className="space-y-1.5 text-xs">
            {FOLDER_META.map((fm) => {
              const stat = storage?.[fm.key] ?? { bytes: 0, files: 0 };
              return (
                <div
                  key={fm.key}
                  className="flex items-center justify-between py-1 border-b border-[var(--border-subtle)]/50 last:border-0"
                >
                  <span className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                    <span
                      className="w-2 h-2 rounded-xs shrink-0"
                      style={{ backgroundColor: fm.color }}
                    />
                    {fm.label}
                  </span>
                  <span className="font-mono-time text-[var(--text-primary)]">
                    {stat.files} files • {formatBytes(stat.bytes)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="secondary" onClick={handleOpenFolder}>
              <FolderOpen className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Open Local Folder
            </Button>
            <Button size="sm" variant="ghost" onClick={handleCopyPath}>
              <Copy className="w-3.5 h-3.5" /> Copy Path
            </Button>
          </div>
          {openedPath && (
            <div className="text-[11px] font-mono-time text-[var(--text-muted)] break-all bg-[var(--bg-canvas)] p-2 rounded border border-[var(--border-subtle)]">
              {openedPath}
            </div>
          )}
        </Panel>

        {/* Backup .zip Creation & Archives List */}
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Portable Slate Backups (.zip)
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                {project.last_backup_at
                  ? `Last backed up ${formatDistanceToNow(new Date(project.last_backup_at), {
                      addSuffix: true,
                    })}`
                  : 'No backup created yet'}
              </div>
            </div>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant="gold"
                disabled={backingUp}
                onClick={handleCreateBackup}
                data-testid="drawer-create-backup-btn"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${backingUp ? 'animate-spin' : ''}`} />
                {backingUp ? 'Packing…' : 'Create Backup .zip'}
              </Button>
            </div>
          </div>

          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {!storage?.backup_archives?.length ? (
              <p className="text-xs text-[var(--text-muted)] py-2">
                Click "Create Backup .zip" to bundle SQLite data + audio/assets/storyboards/exports cleanly.
              </p>
            ) : (
              storage.backup_archives.map((arc) => (
                <div
                  key={arc.filename}
                  className="flex items-center justify-between gap-2 p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono-time text-[11px] text-[var(--text-primary)] truncate">
                      {arc.filename}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      {formatBytes(arc.bytes)} •{' '}
                      {formatDistanceToNow(new Date(arc.modified_at), { addSuffix: true })}
                    </div>
                  </div>
                  <a
                    href={`/api/projects/${project.id}/backups/${encodeURIComponent(arc.filename)}`}
                    download={arc.filename}
                  >
                    <Button size="sm" variant="secondary">
                      <Download className="w-3 h-3" />
                    </Button>
                  </a>
                </div>
              ))
            )}
          </div>

          <Button size="sm" variant="secondary" className="w-full" onClick={onOpenRestoreModal}>
            <Upload className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Restore / Import Backup (.zip)
          </Button>
        </Panel>

        {/* Google Drive Status */}
        <Panel className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Cloud className="w-4 h-4 text-[var(--mandali-gold)]" />
              Google Drive Workspace
              <Badge tone={project.drive_linked ? 'green' : 'muted'}>
                {project.drive_linked ? 'Linked' : 'Local-Only'}
              </Badge>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
              {workspace?.folders?.root
                ? `Drive Root: ${workspace.folders.root.title}`
                : 'Initialize Drive folders from Production Control or Settings.'}
            </p>
          </div>
          {workspace?.folders?.root ? (
            <a href={workspace.folders.root.google_url} target="_blank" rel="noreferrer">
              <Button size="sm" variant="secondary">
                <ExternalLink className="w-3.5 h-3.5" /> Open
              </Button>
            </a>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                onClose();
                onNavigate('settings');
              }}
            >
              Settings
            </Button>
          )}
        </Panel>

        {/* Danger Zone */}
        <Panel className="p-4 border-[var(--status-danger)]/40 bg-[var(--mithra-red-soft)]/10 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--status-danger)]">
            Danger Zone
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--text-secondary)]">
              {project.is_archived ? 'Restore slate to active list' : 'Archive without deleting files'}
            </span>
            <Button size="sm" variant="secondary" onClick={handleArchiveToggle}>
              {project.is_archived ? (
                <>
                  <ArchiveRestore className="w-3.5 h-3.5" /> Restore Slate
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5" /> Archive Slate
                </>
              )}
            </Button>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
            <p className="text-[11px] text-[var(--text-secondary)]">
              Type exact folder slug <code className="font-mono-time text-[var(--text-primary)]">{project.slug}</code> to delete permanently:
            </p>
            <div className="flex gap-2">
              <Input
                className="flex-1 min-w-0 font-mono-time text-xs"
                value={confirmSlug}
                onChange={(e) => setConfirmSlug(e.target.value)}
                placeholder={project.slug}
              />
              <Button
                size="sm"
                variant="danger"
                disabled={deleting || confirmSlug.trim() !== project.slug}
                onClick={handleDelete}
              >
                <Trash2 className="w-3.5 h-3.5" /> {deleting ? 'Deleting…' : 'Delete'}
              </Button>
            </div>
          </div>
        </Panel>
      </div>
    </div>,
    document.body
  );
};
