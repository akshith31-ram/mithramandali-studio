import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Check,
  ExternalLink,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  Image,
  Music,
  RefreshCw,
  Search,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ApiEnvelope, WorkspaceLinkRecord } from '@/lib/googleWorkspace';
import { Badge, Button, Input, Panel, Select } from '@/components/ui/primitives';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
}

interface Props {
  open: boolean;
  projectId: string;
  targetType: 'project' | 'scene' | 'shot' | 'asset';
  targetId: string;
  targetLabel: string;
  folders?: Record<string, WorkspaceLinkRecord>;
  connected: boolean;
  onClose: () => void;
  onAttached: (link: WorkspaceLinkRecord) => void;
}

function DriveIcon({ mime }: { mime: string }) {
  if (mime.includes('folder')) return <Folder className="w-4 h-4 text-[var(--mandali-gold)]" />;
  if (mime.includes('document')) return <FileText className="w-4 h-4 text-sky-400" />;
  if (mime.includes('spreadsheet')) return <FileSpreadsheet className="w-4 h-4 text-emerald-400" />;
  if (mime.startsWith('image/')) return <Image className="w-4 h-4 text-[var(--mandali-gold)]" />;
  if (mime.startsWith('audio/')) return <Music className="w-4 h-4 text-amber-400" />;
  if (mime.startsWith('video/')) return <Video className="w-4 h-4 text-rose-400" />;
  return <File className="w-4 h-4 text-[var(--text-secondary)]" />;
}

export const DriveFilePickerModal: React.FC<Props> = ({
  open,
  projectId,
  targetType,
  targetId,
  targetLabel,
  folders,
  connected,
  onClose,
  onAttached,
}) => {
  const [query, setQuery] = useState('');
  const [fileType, setFileType] = useState('');
  const [folderId, setFolderId] = useState('');
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [previewItem, setPreviewItem] = useState<DriveFileItem | null>(null);

  const loadFiles = async () => {
    if (!connected) {
      setFiles([]);
      setError('Google Workspace is currently offline / not connected. Connect in Settings -> Google Workspace.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set('query', query.trim());
      if (fileType) qs.set('file_type', fileType);
      if (folderId) qs.set('folder_id', folderId);
      const res = await apiFetch<ApiEnvelope<{ files: DriveFileItem[] }>>(`/api/google/drive/files?${qs}`);
      if (!res.ok) {
        setError(res.error || 'Could not browse Google Drive.');
        setFiles([]);
        return;
      }
      setFiles(res.data?.files || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Drive request failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadFiles();
    }
  }, [open, fileType, folderId, connected]);

  if (!open) return null;

  const handleAttach = async (file: DriveFileItem) => {
    const res = await apiFetch<ApiEnvelope<WorkspaceLinkRecord>>(
      `/api/google/projects/${projectId}/drive/attach`,
      {
        method: 'POST',
        body: JSON.stringify({
          file_id: file.id,
          name: file.name,
          mime_type: file.mimeType,
          web_view_link: file.webViewLink || '',
          target_type: targetType,
          target_id: targetId,
          notes: targetLabel,
        }),
      }
    );
    if (!res.ok || !res.data) {
      toast.error(res.error || 'Failed to attach Drive file.');
      return;
    }
    toast.success(`Attached '${file.name}' to ${targetLabel}`);
    onAttached(res.data);
    onClose();
  };

  const handleUploadAndAttach = async (file: File) => {
    if (!connected) {
      toast.error('Connect Google Workspace in Settings before uploading to Drive.');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (folderId || folders?.references?.google_resource_id) {
        fd.append('parent_id', folderId || folders?.references?.google_resource_id || '');
      }
      fd.append('description', `Uploaded from MITHRAMANDALI STUDIO for ${targetLabel}`);
      const up = await apiFetch<ApiEnvelope<DriveFileItem>>('/api/google/drive/upload', {
        method: 'POST',
        body: fd,
      });
      if (!up.ok || !up.data) {
        toast.error(up.error || 'Drive upload failed.');
        return;
      }
      await handleAttach(up.data);
    } finally {
      setUploading(false);
    }
  };

  const folderEntries = Object.entries(folders || {});

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" data-testid="drive-picker-modal">
      <Panel className="w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <div>
            <h3 className="text-sm font-semibold">Attach from Google Drive</h3>
            <p className="text-[11px] text-[var(--text-secondary)]">Target: {targetLabel}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[var(--bg-elevated)] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-2.5" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadFiles()}
                placeholder="Search Drive filename..."
                className="pl-8"
              />
            </div>
            <Select className="w-36" value={fileType} onChange={(e) => setFileType(e.target.value)}>
              <option value="">All Types</option>
              <option value="image">Images</option>
              <option value="audio">Audio</option>
              <option value="video">Video</option>
              <option value="document">Google Docs</option>
              <option value="spreadsheet">Google Sheets</option>
              <option value="pdf">PDF</option>
              <option value="folder">Folders</option>
            </Select>
            {folderEntries.length > 0 && (
              <Select className="w-44" value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                <option value="">My Drive (All)</option>
                {folderEntries.map(([key, rec]) => (
                  <option key={rec.id} value={rec.google_resource_id}>
                    Project / {key === 'root' ? 'Root' : rec.title}
                  </option>
                ))}
              </Select>
            )}
            <Button size="sm" variant="secondary" onClick={loadFiles} disabled={loading}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <label className="inline-flex items-center gap-1.5 px-3 h-9 rounded-[5px] bg-[var(--mandali-gold)] text-[#111216] text-xs font-semibold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Uploading...' : 'Upload to Drive'}
              <input
                type="file"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleUploadAndAttach(e.target.files[0])}
              />
            </label>
          </div>

          {error && (
            <div className="p-2.5 rounded bg-[var(--mithra-red-soft)] border border-[var(--mithra-red)]/50 text-xs text-[var(--status-danger)]">
              {error}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {!loading && files.length === 0 ? (
            <div className="text-center py-8 text-xs text-[var(--text-secondary)]">
              {connected ? 'No matching files found in Drive.' : 'Offline mode — connect Google Drive in Settings to browse cloud files.'}
            </div>
          ) : (
            files.map((f) => (
              <div
                key={f.id}
                className="p-2.5 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)]/60 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <DriveIcon mime={f.mimeType || ''} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate max-w-md">{f.name}</div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">
                      {f.mimeType} {f.modifiedTime ? `• ${f.modifiedTime.slice(0, 10)}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="ghost" onClick={() => setPreviewItem(previewItem?.id === f.id ? null : f)}>
                    Info
                  </Button>
                  {f.webViewLink && (
                    <a href={f.webViewLink} target="_blank" rel="noreferrer">
                      <Button size="sm" variant="secondary">
                        <ExternalLink className="w-3 h-3" /> Open
                      </Button>
                    </a>
                  )}
                  <Button size="sm" variant="primary" onClick={() => handleAttach(f)}>
                    <Check className="w-3 h-3" /> Attach
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>

        {previewItem && (
          <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold">{previewItem.name}</span>
              <span className="text-[var(--text-secondary)] ml-2 font-mono">ID: {previewItem.id}</span>
            </div>
            <Badge tone="gold">{previewItem.mimeType.split('.').pop()}</Badge>
          </div>
        )}
      </Panel>
    </div>
  );
};
