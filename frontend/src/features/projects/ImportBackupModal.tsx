import React, { useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { toast } from 'sonner';
import { ArchiveRestore, FileArchive, X } from 'lucide-react';
import { apiFetch, formatBytes } from '@/lib/api';
import { Project } from '@/lib/types';
import { Button, Panel } from '@/components/ui/primitives';

interface Props {
  open: boolean;
  onClose: () => void;
  onRestored: (proj: Project) => void;
}

export const ImportBackupModal: React.FC<Props> = ({ open, onClose, onRestored }) => {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'application/zip': ['.zip'], 'application/x-zip-compressed': ['.zip'] },
    maxFiles: 1,
    onDropAccepted: (files) => {
      setFile(files[0]);
      setError('');
    },
    onDropRejected: () => {
      setError('Select a valid .zip slate backup archive.');
    },
  });

  if (!open) return null;

  const handleRestore = async () => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const restored = await apiFetch<Project>('/api/projects/restore', {
        method: 'POST',
        body: fd,
      });
      toast.success(`Restored slate "${restored.title}" (${restored.slug})`);
      onRestored(restored);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <Panel
        className="w-full max-w-md p-5 space-y-4 border-[var(--border-strong)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <ArchiveRestore className="w-4 h-4 text-[var(--mandali-gold)]" />
            Import Slate Backup (.zip)
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          Imports a portable Mithramandali Studio <code className="font-mono-time">.zip</code> backup under a new unique slug—your existing slates are never overwritten.
        </p>

        <div
          {...getRootProps()}
          tabIndex={0}
          className={`rounded-[6px] border border-dashed p-6 text-center cursor-pointer transition-colors ${
            isDragActive
              ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]/25'
              : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[var(--mandali-gold)]'
          }`}
        >
          <input {...getInputProps()} />
          <FileArchive className="w-7 h-7 mx-auto text-[var(--mandali-gold)] mb-2" />
          {file ? (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-[var(--text-primary)]">{file.name}</div>
              <div className="text-[11px] font-mono-time text-[var(--text-muted)]">
                {formatBytes(file.size)}
              </div>
            </div>
          ) : (
            <div className="text-xs text-[var(--text-secondary)]">
              Drag & drop a <code className="font-mono-time">.zip</code> archive here, click to browse, or press Ctrl+V
            </div>
          )}
        </div>

        {error && (
          <div className="p-2.5 rounded bg-[var(--mithra-red-soft)] border border-[var(--status-danger)] text-xs text-[#F4B4B6]">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="gold" disabled={!file || busy} onClick={handleRestore}>
            {busy ? 'Importing…' : 'Restore as New Slate'}
          </Button>
        </div>
      </Panel>
    </div>
  );
};
