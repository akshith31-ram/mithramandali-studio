import React, { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  Link2,
  Mail,
  Unlink,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  ApiEnvelope,
  getSyncBadgeInfo,
  ProjectWorkspaceSummary,
  WorkspaceLinkRecord,
} from '@/lib/googleWorkspace';
import { Badge, Button, Input, Panel } from '@/components/ui/primitives';
import { GmailShareDraftModal } from '@/components/shared/GmailShareDraftModal';

interface PullPreviewData {
  document_id: string;
  title: string;
  remote_revision_id?: string;
  local_scenes_count: number;
  remote_scenes_count: number;
  has_local_edits: boolean;
  parsed_scene_slugs: string[];
  diff_preview: string;
}

interface Props {
  projectId: string;
  projectTitle: string;
  workspace: ProjectWorkspaceSummary | null;
  onWorkspaceUpdated: () => void;
  onPulledIntoLocal: () => void;
}

function extractGoogleDocId(raw: string): string {
  const clean = raw.trim();
  const m = clean.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : clean;
}

export const ScreenplayDocsSyncBar: React.FC<Props> = ({
  projectId,
  projectTitle,
  workspace,
  onWorkspaceUpdated,
  onPulledIntoLocal,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [busy, setBusy] = useState<'link' | 'push' | 'preview' | 'pull' | null>(null);
  const [showExistingInput, setShowExistingInput] = useState(false);
  const [existingDocInput, setExistingDocInput] = useState('');
  const [pullPreview, setPullPreview] = useState<PullPreviewData | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [popoverOpen]);

  const connected = Boolean(workspace?.connected);
  const link: WorkspaceLinkRecord | null = workspace?.screenplay_doc || null;
  const badge = getSyncBadgeInfo(link, connected);

  const pillLabel = !connected
    ? 'Docs: Local-Only'
    : link
    ? `Docs: ${badge.label}`
    : 'Docs: Not Linked';

  const handleLinkDoc = async (existingRaw = '') => {
    if (!connected) {
      toast.error('Google account is offline/disconnected. Connect in Settings -> Google Workspace.');
      return;
    }
    setBusy('link');
    try {
      const res = await apiFetch<ApiEnvelope<WorkspaceLinkRecord>>(
        `/api/google/projects/${projectId}/screenplay/link-doc`,
        {
          method: 'POST',
          body: JSON.stringify({
            existing_id: extractGoogleDocId(existingRaw),
            title: `${projectTitle} — Screenplay`,
          }),
        }
      );
      if (!res.ok) {
        toast.error(res.error || 'Could not bind Google Doc.');
        return;
      }
      toast.success(existingRaw ? 'Linked existing Google Doc' : 'Created & synced Screenplay Google Doc');
      setShowExistingInput(false);
      setExistingDocInput('');
      onWorkspaceUpdated();
    } finally {
      setBusy(null);
    }
  };

  const handlePush = async () => {
    if (!connected) {
      toast.error('Offline — edits remain saved in local SQLite. Push when Google is connected.');
      return;
    }
    setBusy('push');
    try {
      const res = await apiFetch<ApiEnvelope<{ scenes_pushed: number }>>(
        `/api/google/projects/${projectId}/screenplay/push`,
        { method: 'POST' }
      );
      if (!res.ok) {
        toast.error(res.error || 'Push to Google Doc failed.');
        return;
      }
      toast.success(`Pushed ${res.data?.scenes_pushed ?? 0} scenes to Google Doc`);
      onWorkspaceUpdated();
    } finally {
      setBusy(null);
    }
  };

  const handleOpenPullPreview = async () => {
    if (!connected) {
      toast.error('Connect Google Workspace in Settings to pull remote Doc edits.');
      return;
    }
    setBusy('preview');
    try {
      const res = await apiFetch<ApiEnvelope<PullPreviewData>>(
        `/api/google/projects/${projectId}/screenplay/pull-preview`
      );
      if (!res.ok || !res.data) {
        toast.error(res.error || 'Failed to load Google Doc preview.');
        return;
      }
      setPopoverOpen(false);
      setPullPreview(res.data);
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmPull = async () => {
    setBusy('pull');
    try {
      const res = await apiFetch<ApiEnvelope<{ scenes_imported: number }>>(
        `/api/google/projects/${projectId}/screenplay/pull-apply`,
        { method: 'POST' }
      );
      if (!res.ok) {
        toast.error(res.error || 'Failed to apply Doc edits.');
        return;
      }
      toast.success(`Imported ${res.data?.scenes_imported ?? 0} scenes from Google Doc`);
      setPullPreview(null);
      onPulledIntoLocal();
      onWorkspaceUpdated();
    } finally {
      setBusy(null);
    }
  };

  const handleToggleAutoSync = async (checked: boolean) => {
    const res = await apiFetch<ApiEnvelope<WorkspaceLinkRecord>>(
      `/api/google/projects/${projectId}/links/screenplay_doc`,
      {
        method: 'PATCH',
        body: JSON.stringify({ auto_sync: checked }),
      }
    );
    if (res.ok) {
      toast.success(checked ? 'Google Doc auto-sync enabled' : 'Google Doc auto-sync paused');
      onWorkspaceUpdated();
    }
  };

  const handleUnlink = async () => {
    if (!link) return;
    await apiFetch(`/api/google/links/${link.id}`, { method: 'DELETE' });
    toast.success('Unlinked Google Doc (local screenplay kept intact)');
    onWorkspaceUpdated();
  };

  return (
    <>
      <div className="relative" ref={rootRef} data-testid="screenplay-docs-sync-bar">
        <button
          type="button"
          onClick={() => setPopoverOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] text-xs text-[var(--text-primary)] cursor-pointer transition-colors"
          title="Google Docs 2-Way Screenplay Sync"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              !connected ? 'bg-[var(--text-muted)]' : link ? 'bg-[var(--status-success)]' : 'bg-[var(--mandali-gold)]'
            }`}
          />
          <FileText className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
          <span className="font-medium whitespace-nowrap">{pillLabel}</span>
          {link?.last_synced_at && (
            <span className="hidden xl:inline text-[10px] font-mono-time text-[var(--text-muted)]">
              • {new Date(link.last_synced_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        </button>

        {popoverOpen && (
          <div className="absolute right-0 mt-1.5 w-80 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-3.5 z-40 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[var(--mandali-gold)]" />
                <span className="font-semibold text-[var(--text-primary)]">Google Docs Sync</span>
              </div>
              <Badge tone={badge.tone}>{badge.label}</Badge>
            </div>

            {!link ? (
              <div className="space-y-2.5">
                <p className="text-[11px] text-[var(--text-muted)]">
                  {connected
                    ? 'Bind a Doc in your Scripts Drive folder for 2-way script sync.'
                    : 'Offline / Local SQLite mode — your scenes save locally and stay ready to sync when connected.'}
                </p>
                {showExistingInput ? (
                  <div className="space-y-2">
                    <Input
                      className="h-8 text-xs"
                      value={existingDocInput}
                      onChange={(e) => setExistingDocInput(e.target.value)}
                      placeholder="Paste Google Doc URL or ID..."
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setShowExistingInput(false)}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => handleLinkDoc(existingDocInput)}
                        disabled={busy !== null || !existingDocInput.trim()}
                      >
                        Bind Doc
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    <Button size="sm" variant="gold" onClick={() => handleLinkDoc('')} disabled={busy !== null}>
                      <Link2 className="w-3.5 h-3.5" />
                      {busy === 'link' ? 'Linking...' : 'Create & Link Google Doc'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setShowExistingInput(true)}>
                      Link Existing Doc
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1">
                  <div className="font-medium text-[var(--text-primary)] truncate" title={link.title}>
                    {link.title}
                  </div>
                  {link.last_synced_at && (
                    <div className="text-[10px] font-mono-time text-[var(--text-muted)]">
                      Last sync {new Date(link.last_synced_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  )}
                </div>

                <label className="flex items-center justify-between px-2 py-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] cursor-pointer">
                  <span>Auto-Sync on edits</span>
                  <input
                    type="checkbox"
                    checked={link.auto_sync}
                    onChange={(e) => handleToggleAutoSync(e.target.checked)}
                    className="accent-[var(--mandali-gold)]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-1.5">
                  <Button size="sm" variant="primary" onClick={handlePush} disabled={busy !== null}>
                    <ArrowUpFromLine className="w-3.5 h-3.5" />
                    {busy === 'push' ? 'Pushing...' : 'Push'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={handleOpenPullPreview} disabled={busy !== null}>
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    {busy === 'preview' ? 'Checking...' : 'Pull Diff'}
                  </Button>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center gap-1.5">
                    {link.google_url && (
                      <a
                        href={link.google_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--mandali-gold-ink)] hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" /> Open in Docs
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setPopoverOpen(false);
                        setShareOpen(true);
                      }}
                    >
                      <Mail className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Share
                    </Button>
                    <button
                      type="button"
                      onClick={handleUnlink}
                      title="Unlink Doc"
                      className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pull Diff Confirmation Modal */}
      {pullPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <Panel className="w-full max-w-2xl max-h-[85vh] flex flex-col p-5 space-y-4">
            <div className="flex items-start justify-between border-b border-[var(--border-subtle)] pb-3">
              <div>
                <h3 className="text-base font-semibold">Pull Screenplay from Google Doc</h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  {pullPreview.title} • {pullPreview.remote_scenes_count} remote scene(s) vs {pullPreview.local_scenes_count} local scene(s)
                </p>
              </div>
              <button type="button" onClick={() => setPullPreview(null)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {pullPreview.has_local_edits && (
              <div className="p-3 rounded-[5px] border border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)] text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--mandali-gold-ink)] shrink-0" />
                <span>You have unsynced local Screenplay edits. Applying this pull will overwrite local scenes with the Google Doc version.</span>
              </div>
            )}

            <div className="flex-1 overflow-y-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono-time text-[11px] whitespace-pre-wrap">
              {pullPreview.diff_preview}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <Button size="sm" variant="secondary" onClick={() => setPullPreview(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" onClick={handleConfirmPull} disabled={busy === 'pull'}>
                <Check className="w-3.5 h-3.5" />
                {busy === 'pull' ? 'Importing...' : 'Apply Pull into Local Studio'}
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {link && (
        <GmailShareDraftModal
          open={shareOpen}
          defaultSubject={`${projectTitle} — Screenplay Draft for Review`}
          defaultBody={`Hi team,\n\nSharing the latest screenplay draft for "${projectTitle}".\n\nGoogle Doc: ${link.google_url}\n\nLet me know your script notes!\n— MITHRAMANDALI STUDIO`}
          onClose={() => setShareOpen(false)}
        />
      )}
    </>
  );
};
