import React, { useState } from 'react';
import { AlertTriangle, Check, PackageCheck, ShieldCheck, X } from 'lucide-react';
import { formatBytes } from '@/lib/api';
import { RestoreInspectReport } from '@/lib/types';
import { Badge, Button, FieldLabel, Input } from '@/components/ui/primitives';

interface RestoreDryRunModalProps {
  report: RestoreInspectReport | null;
  confirming: boolean;
  onConfirm: (restoreToken: string, newTitle: string) => Promise<void>;
  onCancel: () => void;
}

export const RestoreDryRunModal: React.FC<RestoreDryRunModalProps> = ({
  report,
  confirming,
  onConfirm,
  onCancel,
}) => {
  const [newTitle, setNewTitle] = useState('');

  React.useEffect(() => {
    if (report) {
      setNewTitle(`${report.source_title} (Restored)`);
    }
  }, [report?.restore_token]);

  if (!report) return null;

  const nonZeroCounts = Object.entries(report.record_counts || {}).filter(([, v]) => v > 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      data-testid="restore-dryrun-modal"
    >
      <div className="w-full max-w-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[8px] p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-[var(--mandali-gold)]" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Dry-Run Archive Inspection
              </h3>
              <p className="text-[11px] text-[var(--text-secondary)]">
                ZIP verified safely — no existing slate will be overwritten.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
            <div className="text-[10px] uppercase text-[var(--text-muted)]">Source Slate</div>
            <div className="font-semibold text-[var(--text-primary)] truncate">{report.source_title}</div>
          </div>
          <div className="p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
            <div className="text-[10px] uppercase text-[var(--text-muted)]">Archive Mode & Size</div>
            <div className="font-semibold text-[var(--text-primary)]">
              {report.backup_mode} • {formatBytes(report.total_size_bytes)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <Badge tone={report.checksum_verified ? 'green' : 'gold'}>
            <ShieldCheck className="w-3 h-3 mr-1 inline" />
            {report.checksum_verified ? 'SHA-256 Checksums Verified' : 'Legacy Manifest Valid'}
          </Badge>
          <Badge tone="muted">{report.media_file_count} Media Files ({formatBytes(report.media_size_bytes)})</Badge>
        </div>

        <div className="space-y-1">
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            SQLite Records Inside Archive
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
            {nonZeroCounts.map(([k, v]) => (
              <Badge key={k} tone="muted">
                {k.replace(/_/g, ' ')}: {v}
              </Badge>
            ))}
          </div>
        </div>

        {report.warnings.length > 0 && (
          <div className="p-2.5 rounded bg-[var(--mandali-gold-soft)] border border-[var(--mandali-gold)]/40 text-xs text-[var(--mandali-gold-ink)] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              {report.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          </div>
        )}

        <div>
          <FieldLabel>Import As New Slate Title</FieldLabel>
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Restored Slate Title"
            data-testid="restore-new-title-input"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button size="sm" variant="secondary" onClick={onCancel} disabled={confirming}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="gold"
            disabled={confirming || !newTitle.trim()}
            onClick={() => onConfirm(report.restore_token, newTitle.trim())}
            data-testid="restore-confirm-import-btn"
          >
            <Check className="w-3.5 h-3.5" />
            {confirming ? 'Importing Slate...' : 'Confirm & Import New Slate'}
          </Button>
        </div>
      </div>
    </div>
  );
};
