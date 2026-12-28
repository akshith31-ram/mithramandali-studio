import React, { useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ExternalLink,
  FileSpreadsheet,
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
import { Badge, Button, Input } from '@/components/ui/primitives';
import { GmailShareDraftModal } from '@/components/shared/GmailShareDraftModal';

interface Props {
  projectId: string;
  projectTitle: string;
  workspace: ProjectWorkspaceSummary | null;
  onWorkspaceUpdated: () => void;
  onPulledIntoLocal: () => void;
  compact?: boolean;
}

function extractSheetId(raw: string): string {
  const clean = raw.trim();
  const m = clean.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : clean;
}

export const ShotsSheetsSyncBar: React.FC<Props> = ({
  projectId,
  projectTitle,
  workspace,
  onWorkspaceUpdated,
  onPulledIntoLocal,
  compact = false,
}) => {
  const [openPopover, setOpenPopover] = useState(false);
  const [busy, setBusy] = useState<'link' | 'push' | 'pull' | null>(null);
  const [showExistingInput, setShowExistingInput] = useState(false);
  const [existingInput, setExistingInput] = useState('');
  const [lastSummary, setLastSummary] = useState('');
  const [shareOpen, setShareOpen] = useState(false);

  const connected = Boolean(workspace?.connected);
  const link: WorkspaceLinkRecord | null = workspace?.shots_sheet || null;
  const badge = getSyncBadgeInfo(link, connected);

  const handleLinkSheet = async (existingRaw = '') => {
    if (!connected) {
      toast.error('Google account is offline/disconnected. Connect in Settings -> Google Workspace.');
      return;
    }
    setBusy('link');
    try {
      const res = await apiFetch<ApiEnvelope<WorkspaceLinkRecord>>(
        `/api/google/projects/${projectId}/shots/link-sheet`,
        {
          method: 'POST',
          body: JSON.stringify({
            existing_id: extractSheetId(existingRaw),
            title: `${projectTitle} — Live Shot Sheet`,
          }),
        }
      );
      if (!res.ok) {
        toast.error(res.error || 'Could not bind Google Sheet.');
        return;
      }
      toast.success(existingRaw ? 'Linked existing Google Sheet' : 'Created & bound Shot List Google Sheet');
      setShowExistingInput(false);
      setExistingInput('');
      onWorkspaceUpdated();
    } finally {
      setBusy(null);
    }
  };

  const handlePush = async () => {
    if (!connected) {
      toast.error('Offline — shot edits are saved in local SQLite.');
      return;
    }
    setBusy('push');
    try {
      const res = await apiFetch<ApiEnvelope<{ updated_rows: number; appended_rows: number }>>(
        `/api/google/projects/${projectId}/shots/push`,
        { method: 'POST' }
      );
      if (!res.ok) {
        toast.error(res.error || 'Push to Google Sheet failed.');
        return;
      }
      const msg = `Pushed shots: ${res.data?.updated_rows ?? 0} updated, ${res.data?.appended_rows ?? 0} appended`;
      setLastSummary(msg);
      toast.success(msg);
      onWorkspaceUpdated();
    } finally {
      setBusy(null);
    }
  };

  const handlePull = async () => {
    if (!connected) {
      toast.error('Connect Google Workspace in Settings to pull Sheet changes.');
      return;
    }
    setBusy('pull');
    try {
      const res = await apiFetch<ApiEnvelope<{ updated_count: number; created_count: number; total_shots: number }>>(
        `/api/google/projects/${projectId}/shots/pull`,
        { method: 'POST' }
      );
      if (!res.ok) {
        toast.error(res.error || 'Pull from Google Sheet failed.');
        return;
      }
      const msg = `Pulled Sheet edits: ${res.data?.updated_count ?? 0} updated, ${res.data?.created_count ?? 0} new shots added`;
      setLastSummary(msg);
      toast.success(msg);
      onPulledIntoLocal();
      onWorkspaceUpdated();
    } finally {
      setBusy(null);
    }
  };

  const handleToggleAutoSync = async (checked: boolean) => {
    const res = await apiFetch<ApiEnvelope<WorkspaceLinkRecord>>(
      `/api/google/projects/${projectId}/links/shots_sheet`,
      {
        method: 'PATCH',
        body: JSON.stringify({ auto_sync: checked }),
      }
    );
    if (res.ok) {
      toast.success(checked ? 'Auto-push shot updates enabled' : 'Auto-push paused');
      onWorkspaceUpdated();
    }
  };

  const handleUnlink = async () => {
    if (!link) return;
    await apiFetch(`/api/google/links/${link.id}`, { method: 'DELETE' });
    toast.success('Unlinked Google Sheet');
    onWorkspaceUpdated();
  };

  const controlsBody = (
    <div className="flex flex-wrap items-center gap-1.5">
      {!link ? (
        showExistingInput ? (
          <div className="flex items-center gap-1.5">
            <Input
              className="h-7 w-52 text-xs"
              value={existingInput}
              onChange={(e) => setExistingInput(e.target.value)}
              placeholder="Paste Google Sheet URL or ID..."
            />
            <Button size="sm" variant="primary" onClick={() => handleLinkSheet(existingInput)} disabled={busy !== null || !existingInput.trim()}>
              Bind
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowExistingInput(false)}>
              <X className="w-3.5 h-3.5" />
            </Button>
          </div>
        ) : (
          <>
            <Button size="sm" variant="gold" onClick={() => handleLinkSheet('')} disabled={busy !== null}>
              <Link2 className="w-3.5 h-3.5" />
              {busy === 'link' ? 'Binding...' : 'Bind Live Shot Sheet'}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setShowExistingInput(true)}>
              Link Existing Sheet
            </Button>
          </>
        )
      ) : (
        <>
          <label className="inline-flex items-center gap-1.5 px-2 h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] cursor-pointer">
            <input
              type="checkbox"
              checked={link.auto_sync}
              onChange={(e) => handleToggleAutoSync(e.target.checked)}
              className="accent-[var(--mandali-gold)]"
            />
            <span>Auto-Push Edits</span>
          </label>
          <Button size="sm" variant="primary" onClick={handlePush} disabled={busy !== null} data-testid="sheets-push-btn">
            <ArrowUpFromLine className="w-3.5 h-3.5" />
            {busy === 'push' ? 'Pushing...' : 'Push Changes'}
          </Button>
          <Button size="sm" variant="secondary" onClick={handlePull} disabled={busy !== null} data-testid="sheets-pull-btn">
            <ArrowDownToLine className="w-3.5 h-3.5" />
            {busy === 'pull' ? 'Pulling...' : 'Pull from Sheet'}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setShareOpen(true)} title="Draft share email via Gmail">
            <Mail className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Draft Share
          </Button>
          {link.google_url && (
            <a href={link.google_url} target="_blank" rel="noreferrer">
              <Button size="sm" variant="ghost">
                <ExternalLink className="w-3.5 h-3.5" /> Open Sheet
              </Button>
            </a>
          )}
          <Button size="sm" variant="ghost" onClick={handleUnlink} title="Unlink Google Sheet">
            <Unlink className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          </Button>
        </>
      )}
    </div>
  );

  if (compact) {
    return (
      <>
        <div className="relative" data-testid="shots-sheets-sync-bar">
          <button
            type="button"
            onClick={() => setOpenPopover((v) => !v)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs hover:border-[var(--mandali-gold)]/60 transition-colors"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            <span className="font-medium text-[var(--text-primary)]">
              Sheets: {link ? badge.label : 'Local-Only'}
            </span>
          </button>
          {openPopover && (
            <div className="absolute right-0 top-9 z-40 w-[340px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 shadow-xl space-y-2.5">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Google Sheets 2-Way Sync</span>
                </div>
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </div>
              {link ? (
                <p className="text-[11px] text-[var(--text-secondary)] truncate">
                  {link.title} {lastSummary ? `• ${lastSummary}` : ''}
                </p>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  {connected
                    ? 'Bind a live Shot Sheet in your Shots Drive folder.'
                    : 'Offline / Local SQLite mode — edits saved safely locally.'}
                </p>
              )}
              {controlsBody}
            </div>
          )}
        </div>

        {link && (
          <GmailShareDraftModal
            open={shareOpen}
            defaultSubject={`${projectTitle} — Live Shot List (${link.title})`}
            defaultBody={`Hi crew,\n\nHere is the live Shot List spreadsheet for "${projectTitle}":\n${link.google_url}\n\nEdits made in Google Sheets sync back cleanly to MITHRAMANDALI STUDIO via shot_id.`}
            onClose={() => setShareOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <div
        className="px-3.5 py-2.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs"
        data-testid="shots-sheets-sync-bar"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-semibold">Google Sheets 2-Way Sync:</span>
          <Badge tone={badge.tone}>{badge.label}</Badge>
          {link ? (
            <>
              <span className="text-[var(--text-secondary)] truncate max-w-[220px]" title={link.title}>
                {link.title}
              </span>
              {lastSummary && (
                <span className="text-[11px] text-emerald-400">• {lastSummary}</span>
              )}
            </>
          ) : (
            <span className="text-[var(--text-muted)]">
              {connected
                ? 'Bind a live Shot Sheet in your Shots Drive folder (matches rows by shot_id without wiping formulas)'
                : 'Offline / Local SQLite mode (edits safe locally)'}
            </span>
          )}
        </div>

        {controlsBody}
      </div>

      {link && (
        <GmailShareDraftModal
          open={shareOpen}
          defaultSubject={`${projectTitle} — Live Shot List (${link.title})`}
          defaultBody={`Hi crew,\n\nHere is the live Shot List spreadsheet for "${projectTitle}":\n${link.google_url}\n\nEdits made in Google Sheets sync back cleanly to MITHRAMANDALI STUDIO via shot_id.`}
          onClose={() => setShareOpen(false)}
        />
      )}
    </>
  );
};
