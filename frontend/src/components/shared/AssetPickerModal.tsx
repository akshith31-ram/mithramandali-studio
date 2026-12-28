import React, { useEffect, useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import { Check, File as FileIcon, FolderOpen, Search, X } from 'lucide-react';
import { apiFetch, formatBytes } from '@/lib/api';
import { AssetItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import {
  ASSET_CATEGORY_META,
  getCategoryLabel,
  resolveAssetThumbUrl,
} from '@/features/assets/assetUtils';

interface Props {
  open: boolean;
  projectId: string;
  title?: string;
  allowedCategories?: string[];
  onClose: () => void;
  onSelect: (asset: AssetItem) => void;
}

export const AssetPickerModal: React.FC<Props> = ({
  open,
  projectId,
  title = 'Pick Asset from Vault',
  allowedCategories,
  onClose,
  onSelect,
}) => {
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [sourceTab, setSourceTab] = useState<'all' | 'local' | 'google_drive'>('all');
  const [catFilter, setCatFilter] = useState('');

  useEffect(() => {
    if (!open || !projectId) return;
    setLoading(true);
    apiFetch<AssetItem[]>(`/api/projects/${projectId}/assets`)
      .then((rows) => setAssets(rows))
      .catch(() => setAssets([]))
      .finally(() => setLoading(false));
  }, [open, projectId]);

  const fuse = useMemo(
    () =>
      new Fuse(assets, {
        keys: ['title', 'filename', 'tags', 'notes', 'folder'],
        threshold: 0.35,
      }),
    [assets]
  );

  const filtered = useMemo(() => {
    let base = query.trim() ? fuse.search(query.trim()).map((r) => r.item) : assets;
    if (allowedCategories?.length) {
      base = base.filter((a) => allowedCategories.includes(a.category));
    }
    if (sourceTab !== 'all') {
      base = base.filter((a) => (a.source_type || 'local') === sourceTab);
    }
    if (catFilter) {
      base = base.filter((a) => a.category === catFilter);
    }
    return base;
  }, [allowedCategories, assets, catFilter, fuse, query, sourceTab]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <Panel className="w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[var(--mandali-gold)]" />
            <h3 className="text-sm font-semibold">{title}</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 border-b border-[var(--border-subtle)] space-y-2.5 bg-[var(--bg-elevated)]/30">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search vault assets..."
                className="w-full h-8 pl-8 pr-2.5 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs focus:outline-none focus:border-[var(--mandali-gold)]"
              />
            </div>
            <div className="flex rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-xs">
              {(
                [
                  ['all', 'All'],
                  ['local', 'Local Vault'],
                  ['google_drive', 'Google Drive'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSourceTab(k)}
                  className={`px-2.5 py-1 rounded cursor-pointer ${
                    sourceTab === k ? 'bg-[var(--mandali-gold)] text-[#111318] font-semibold' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {!allowedCategories?.length && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setCatFilter('')}
                className={`px-2 py-0.5 rounded border cursor-pointer ${
                  catFilter === '' ? 'border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                All Types
              </button>
              {ASSET_CATEGORY_META.slice(0, 7).map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setCatFilter(c.key)}
                  className={`px-2 py-0.5 rounded border cursor-pointer ${
                    catFilter === c.key ? 'border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <p className="text-center text-xs text-[var(--text-muted)] py-10">Loading Asset Vault...</p>
          ) : filtered.length === 0 ? (
            <p className="text-center text-xs text-[var(--text-muted)] py-10">No matching assets in this slate yet.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filtered.map((a) => {
                const thumb = resolveAssetThumbUrl(a);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      onSelect(a);
                      onClose();
                    }}
                    className="text-left rounded border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] bg-[var(--bg-canvas)] overflow-hidden flex flex-col cursor-pointer transition group"
                  >
                    <div className="h-24 bg-[#0D0F14] flex items-center justify-center overflow-hidden relative">
                      {thumb ? (
                        <img src={thumb} alt={a.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                      ) : (
                        <FileIcon className="w-6 h-6 text-[var(--mandali-gold)] opacity-75" />
                      )}
                      <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px]">
                        {a.source_type === 'google_drive' ? 'Drive' : 'Local'}
                      </span>
                    </div>
                    <div className="p-2.5 space-y-1">
                      <div className="text-xs font-semibold truncate">{a.title}</div>
                      <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                        <Badge tone="muted">{getCategoryLabel(a.category)}</Badge>
                        <span>{a.file_size_bytes ? formatBytes(a.file_size_bytes) : 'Cloud'}</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex justify-end">
          <Button size="sm" variant="secondary" onClick={onClose}>
            <Check className="w-3.5 h-3.5" /> Done
          </Button>
        </div>
      </Panel>
    </div>
  );
};
