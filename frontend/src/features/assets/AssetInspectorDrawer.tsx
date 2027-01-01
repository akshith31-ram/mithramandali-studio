import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CinemaPaletteStrip } from '@/components/shared/CinemaPaletteStrip';
import {
  Cloud,
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  FolderOpen,
  Grid,
  Link2,
  Maximize2,
  Palette,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch, formatBytes } from '@/lib/api';
import {
  AssetFolderItem,
  AssetItem,
  CharacterItem,
  ModuleId,
  ProductionTaskItem,
  Project,
  SceneItem,
  ShotItem,
  StoryboardPanelItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import {
  ASSET_CATEGORY_META,
  CHECKERBOARD_STYLE,
  getCategoryLabel,
  parseAssetMetadata,
  parseAssetTags,
  resolveAssetFileUrl,
  routeForBacklink,
} from './assetUtils';

const LazyModelViewer = React.lazy(() => import('./LazyModelViewer'));

interface Props {
  project: Project;
  asset: AssetItem;
  folders: AssetFolderItem[];
  scenes: SceneItem[];
  shots: ShotItem[];
  chars: CharacterItem[];
  locations: WorldItem[];
  storyboards: StoryboardPanelItem[];
  tasks: ProductionTaskItem[];
  onClose: () => void;
  onUpdated: (updated: AssetItem) => void;
  onOpenLightbox: (asset: AssetItem) => void;
  onDelete: (asset: AssetItem) => void;
  onNavigate?: (mod: ModuleId) => void;
  onReloadAll: () => Promise<void>;
}

export const AssetInspectorDrawer: React.FC<Props> = ({
  project,
  asset,
  folders,
  scenes,
  shots,
  chars,
  locations,
  storyboards,
  tasks,
  onClose,
  onUpdated,
  onOpenLightbox,
  onDelete,
  onNavigate,
  onReloadAll,
}) => {
  const [title, setTitle] = useState(asset.title);
  const [category, setCategory] = useState(asset.category);
  const [folderId, setFolderId] = useState(asset.folder_id || '');
  const [folderName, setFolderName] = useState(asset.folder || 'General');
  const [tags, setTags] = useState<string[]>(() => parseAssetTags(asset.tags_json, asset.tags));
  const [tagInput, setTagInput] = useState('');
  const [notes, setNotes] = useState(asset.notes || asset.description || '');
  const [checkerboard, setCheckerboard] = useState(asset.category === 'logo');
  const [saving, setSaving] = useState(false);

  const [linkType, setLinkType] = useState<'scene' | 'shot' | 'character' | 'location' | 'storyboard' | 'task'>('scene');
  const [linkTargetId, setLinkTargetId] = useState('');

  // FontFace specimen state
  const [fontLoadedFamily, setFontLoadedFamily] = useState<string | null>(null);
  const [fontError, setFontError] = useState('');
  const [fontSample, setFontSample] = useState('Midnight Chai • ఒరేయ్ రమణ, టైం అయింది!');
  const [fontSizePx, setFontSizePx] = useState(28);

  useEffect(() => {
    setTitle(asset.title);
    setCategory(asset.category);
    setFolderId(asset.folder_id || '');
    setFolderName(asset.folder || 'General');
    setTags(parseAssetTags(asset.tags_json, asset.tags));
    setNotes(asset.notes || asset.description || '');
    setCheckerboard(asset.category === 'logo');
  }, [asset]);

  const fileUrl = resolveAssetFileUrl(asset);
  const meta = useMemo(() => parseAssetMetadata(asset.metadata_json), [asset.metadata_json]);
  const isGlbOrGltf = /\.(glb|gltf)$/i.test(asset.filename || '');
  const isPdf = asset.mime_type === 'application/pdf' || /\.pdf$/i.test(asset.filename || '');

  // FontFace live loader for .ttf / .otf / .woff / .woff2
  useEffect(() => {
    if (asset.category !== 'font' || asset.source_type === 'google_drive') {
      setFontLoadedFamily(null);
      return;
    }
    let active = true;
    const fam = `MithraFont_${asset.id.replace(/[^a-zA-Z0-9]/g, '')}`;
    const face = new FontFace(fam, `url("${fileUrl}")`);
    setFontError('');
    face
      .load()
      .then((loaded) => {
        if (!active) return;
        document.fonts.add(loaded);
        setFontLoadedFamily(fam);
      })
      .catch(() => {
        if (active) setFontError('Could not load font binary in browser FontFace.');
      });
    return () => {
      active = false;
      try {
        document.fonts.delete(face);
      } catch {
        // ignore cleanup
      }
    };
  }, [asset.category, asset.id, asset.source_type, fileUrl]);

  const addTag = (raw: string) => {
    const clean = raw.replace(/,/g, '').trim();
    if (!clean) return;
    if (!tags.includes(clean)) setTags((prev) => [...prev, clean]);
    setTagInput('');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await apiFetch<AssetItem>(`/api/assets/${asset.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: title.trim() || asset.filename,
          category,
          folder_id: folderId || null,
          folder: folderName,
          tags_json: JSON.stringify(tags),
          tags: tags.join(', '),
          notes,
          description: notes,
        }),
      });
      toast.success('Asset metadata saved');
      onUpdated(updated);
      onReloadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save asset');
    } finally {
      setSaving(false);
    }
  };

  const handleAttachLink = async () => {
    if (!linkTargetId) return;
    const updated = await apiFetch<AssetItem>(`/api/assets/${asset.id}/links`, {
      method: 'POST',
      body: JSON.stringify({
        linked_entity_type: linkType,
        linked_entity_id: linkTargetId,
      }),
    });
    toast.success('Linked asset');
    setLinkTargetId('');
    onUpdated(updated);
    onReloadAll();
  };

  const handleRemoveLink = async (linkId: string) => {
    await apiFetch(`/api/assets/links/${linkId}`, { method: 'DELETE' });
    toast.success('Link removed');
    const list = await apiFetch<AssetItem[]>(`/api/projects/${project.id}/assets`);
    const refreshed = list.find((x) => x.id === asset.id);
    if (refreshed) onUpdated(refreshed);
    onReloadAll();
  };

  const handleReveal = async () => {
    const res = await apiFetch<{ opened: boolean; path: string }>(
      `/api/assets/${project.id}/${asset.id}/reveal`,
      { method: 'POST' }
    );
    if (res.opened) {
      toast.success('Opened file in Explorer');
    } else {
      navigator.clipboard?.writeText(res.path).catch(() => {});
      toast.info(`Local path: ${res.path}`);
    }
  };

  const handlePushDrive = async () => {
    const res = await apiFetch<{ ok: boolean; error?: string }>(
      `/api/assets/${project.id}/${asset.id}/push-drive`,
      { method: 'POST' }
    );
    if (res.ok) {
      toast.success('Uploaded copy to Project Drive folder');
      onReloadAll();
    } else {
      toast.info(res.error || 'Google Drive offline / not connected');
    }
  };

  const handleCaptureModelPng = async (blob: Blob) => {
    const fd = new FormData();
    fd.append('file', blob, `${asset.title.replace(/\s+/g, '_')}_render.png`);
    fd.append('title', `${asset.title} Turntable Snapshot`);
    fd.append('category', 'image');
    fd.append('folder', asset.folder || '3D & Blender');
    await apiFetch(`/api/projects/${project.id}/assets/upload`, { method: 'POST', body: fd });
    toast.success('Saved 3D turntable snapshot into Asset Vault');
    onReloadAll();
  };

  const backlinks = asset.backlinks?.length
    ? asset.backlinks
    : asset.links.map((l) => ({
        id: l.id,
        project_id: project.id,
        asset_id: asset.id,
        entity_type: l.linked_entity_type,
        entity_id: l.linked_entity_id,
        entity_label: `${l.linked_entity_type} (${l.linked_entity_id.slice(0, 6)})`,
        role: 'reference',
      }));

  return createPortal(
    <div className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex justify-end">
      <Panel className="w-full max-w-2xl h-full rounded-none border-l border-[var(--border-strong)] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-elevated)]/50">
          <div className="flex items-center gap-2 min-w-0">
            <Badge tone="gold">{getCategoryLabel(asset.category)}</Badge>
            <h3 className="text-sm font-semibold truncate">{asset.title}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const up = await apiFetch<AssetItem>(`/api/assets/${asset.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({ is_starred: !asset.is_starred }),
                });
                onUpdated(up);
                onReloadAll();
              }}
              title="Toggle Star"
            >
              <Star className={`w-4 h-4 ${asset.is_starred ? 'fill-[var(--mandali-gold)] text-[var(--mandali-gold)]' : ''}`} />
            </Button>
            <button type="button" onClick={onClose} className="p-1 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Format-Specific Rich Preview */}
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2.5">
            {asset.source_type === 'google_drive' ? (
              <div className="py-6 text-center space-y-2">
                <Cloud className="w-8 h-8 mx-auto text-[var(--mandali-gold)]" />
                <div className="font-semibold">{asset.title} (Google Drive Reference)</div>
                {asset.drive_view_url && (
                  <a href={asset.drive_view_url} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="gold">
                      <ExternalLink className="w-3.5 h-3.5" /> Open in Google Drive
                    </Button>
                  </a>
                )}
              </div>
            ) : asset.category === 'image' || asset.category === 'logo' ? (
              <div className="space-y-2.5">
                <div
                  style={checkerboard ? CHECKERBOARD_STYLE : undefined}
                  className="relative rounded-[14px] overflow-hidden flex items-center justify-center min-h-[200px] max-h-72 bg-[var(--lg-input-bg)]"
                >
                  <img src={fileUrl} alt={asset.title} className="max-h-72 max-w-full object-contain" />
                  <div className="absolute top-2 right-2 flex gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => setCheckerboard((v) => !v)} title="Toggle alpha checkerboard">
                      <Grid className="w-3 h-3" /> Alpha
                    </Button>
                    <Button size="sm" variant="gold" onClick={() => onOpenLightbox(asset)}>
                      <Maximize2 className="w-3 h-3" /> Lightbox
                    </Button>
                  </div>
                </div>

                {/* 5-Color Offline Cinema Palette Extractor (1-click copy HEX) */}
                <CinemaPaletteStrip imageUrl={fileUrl} className="pt-1" />

                {/* Extracted Dominant Color Palette Swatches */}
                {meta.dominant_colors && meta.dominant_colors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <Palette className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Palette:
                    </span>
                    {meta.dominant_colors.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(hex).catch(() => {});
                          toast.success(`Copied ${hex}`);
                        }}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--mandali-gold)] cursor-pointer font-mono text-[11px]"
                        title={`Click to copy ${hex}`}
                      >
                        <span className="w-3 h-3 rounded-sm border border-white/20" style={{ backgroundColor: hex }} />
                        {hex}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : asset.category === 'model_3d' && isGlbOrGltf ? (
              <Suspense fallback={<div className="h-64 flex items-center justify-center text-[var(--text-muted)]">Loading 3D Turntable...</div>}>
                <LazyModelViewer src={fileUrl} alt={asset.title} onCapturePng={handleCaptureModelPng} />
              </Suspense>
            ) : asset.category === 'model_3d' ? (
              <div className="py-6 text-center space-y-2">
                <Badge tone="gold">3D Project Binary ({asset.filename.split('.').pop()?.toUpperCase()})</Badge>
                <p className="text-[var(--text-muted)]">Open directly in Blender or reveal on disk.</p>
                <Button size="sm" variant="secondary" onClick={handleReveal}>
                  <FolderOpen className="w-3.5 h-3.5" /> Reveal in Explorer
                </Button>
              </div>
            ) : asset.category === 'font' ? (
              <div className="space-y-3 p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--mandali-gold-ink)]">
                    Live Font Specimen ({meta.font_family_guess || asset.filename})
                  </span>
                  <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                    {fontSizePx}px
                    <input
                      type="range"
                      min={14}
                      max={64}
                      value={fontSizePx}
                      onChange={(e) => setFontSizePx(Number(e.target.value))}
                      className="w-24"
                    />
                  </label>
                </div>
                <Input
                  value={fontSample}
                  onChange={(e) => setFontSample(e.target.value)}
                  className="h-8 text-xs font-telugu"
                  placeholder="Type English, Tenglish or తెలుగు specimen..."
                />
                {fontError ? (
                  <p className="text-[var(--status-danger)]">{fontError}</p>
                ) : (
                  <div
                    style={{
                      fontFamily: fontLoadedFamily ? `"${fontLoadedFamily}", "Noto Sans Telugu", sans-serif` : undefined,
                      fontSize: `${fontSizePx}px`,
                    }}
                    className="p-4 rounded-[14px] bg-[var(--lg-input-bg)] border border-[var(--lg-border)] leading-snug break-words"
                  >
                    {fontSample}
                  </div>
                )}
              </div>
            ) : asset.category === 'video' ? (
              <div className="space-y-2">
                <video controls src={fileUrl} className="w-full max-h-72 rounded bg-black" />
                <div className="flex justify-end">
                  <Button size="sm" variant="gold" onClick={() => onOpenLightbox(asset)}>
                    <Maximize2 className="w-3 h-3" /> Open Video Lightbox
                  </Button>
                </div>
              </div>
            ) : asset.category === 'audio' ? (
              <audio controls src={fileUrl} className="w-full" />
            ) : isPdf ? (
              <iframe src={fileUrl} title={asset.title} className="w-full h-72 rounded border border-[var(--border-subtle)] bg-white" />
            ) : asset.category === 'lut' ? (
              <div className="p-4 text-center space-y-1.5">
                <Badge tone="gold">Color Grading LUT (.cube)</Badge>
                <div className="text-sm font-semibold">{meta.lut_title || asset.title}</div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  Grid Resolution: {meta.lut_size || 'Standard 3D Cube'}
                </div>
              </div>
            ) : (
              <div className="py-5 text-center space-y-2">
                <FileIcon className="w-8 h-8 mx-auto text-[var(--mandali-gold)]" />
                <div className="font-mono text-xs">{asset.filename}</div>
              </div>
            )}

            {/* Quick Tech Meta Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">
              <div className="flex flex-wrap gap-3 font-mono">
                <span>{formatBytes(asset.file_size_bytes)}</span>
                {meta.width && meta.height && <span>{meta.width}×{meta.height}px</span>}
                {meta.duration_sec && <span>{meta.duration_sec}s</span>}
                {meta.fps && <span>{meta.fps} fps</span>}
                {meta.has_alpha && <span className="text-emerald-400">RGBA Alpha</span>}
              </div>
              <div className="flex items-center gap-1.5">
                {asset.source_type === 'local' && (
                  <>
                    <Button size="sm" variant="ghost" onClick={handleReveal}>
                      <FolderOpen className="w-3 h-3" /> Explorer
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        navigator.clipboard?.writeText(asset.stored_path).catch(() => {});
                        toast.success('Copied relative path');
                      }}
                    >
                      <Copy className="w-3 h-3" /> Path
                    </Button>
                    <a href={`${fileUrl}?download=true`}>
                      <Button size="sm" variant="ghost">
                        <Download className="w-3 h-3" />
                      </Button>
                    </a>
                    <Button size="sm" variant="ghost" onClick={handlePushDrive} title="Push copy to Project Google Drive">
                      <Cloud className="w-3 h-3 text-[var(--mandali-gold)]" />
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Editable Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <FieldLabel>Title</FieldLabel>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} className="font-telugu" />
            </div>
            <div>
              <FieldLabel>Category</FieldLabel>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                {ASSET_CATEGORY_META.map((c) => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Folder</FieldLabel>
              <Select
                value={folderId}
                onChange={(e) => {
                  const id = e.target.value;
                  setFolderId(id);
                  const found = folders.find((f) => f.id === id);
                  setFolderName(found ? found.name : 'General');
                }}
              >
                <option value="">General (Root)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Tags (Enter or comma)</FieldLabel>
              <div className="flex flex-wrap items-center gap-1 p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] min-h-[36px]">
                {tags.map((tg) => (
                  <span key={tg} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px]">
                    {tg}
                    <button type="button" onClick={() => setTags((p) => p.filter((x) => x !== tg))} className="cursor-pointer hover:text-[var(--status-danger)]">
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
                <input
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      addTag(tagInput);
                    }
                  }}
                  placeholder="Add tag..."
                  className="flex-1 min-w-[80px] bg-transparent text-xs focus:outline-none px-1"
                />
              </div>
            </div>
            <div className="sm:col-span-3">
              <FieldLabel>Notes (EN / Tenglish / తెలుగు)</FieldLabel>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="font-telugu" />
            </div>
          </div>

          {/* Used In / Entity Backlinks */}
          <div className="p-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2.5">
            <div className="flex items-center justify-between">
              <FieldLabel>
                <span className="inline-flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                  Used In ({backlinks.length})
                </span>
              </FieldLabel>
            </div>

            <div className="flex flex-wrap gap-2">
              <Select
                className="w-36"
                value={linkType}
                onChange={(e) => {
                  setLinkType(e.target.value as typeof linkType);
                  setLinkTargetId('');
                }}
              >
                <option value="scene">Scene</option>
                <option value="shot">Shot</option>
                <option value="character">Character</option>
                <option value="location">Location</option>
                <option value="storyboard">Storyboard</option>
                <option value="task">Task</option>
              </Select>
              <Select className="flex-1" value={linkTargetId} onChange={(e) => setLinkTargetId(e.target.value)}>
                <option value="">Select item to link...</option>
                {linkType === 'scene' && scenes.map((s) => <option key={s.id} value={s.id}>Sc {s.scene_number}: {s.scene_title || s.slugline}</option>)}
                {linkType === 'shot' && shots.map((sh) => <option key={sh.id} value={sh.id}>Shot {sh.shot_code || sh.shot_number}: {sh.title}</option>)}
                {linkType === 'character' && chars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {linkType === 'location' && locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                {linkType === 'storyboard' && storyboards.map((sb) => <option key={sb.id} value={sb.id}>P{sb.panel_number}: {sb.title}</option>)}
                {linkType === 'task' && tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </Select>
              <Button type="button" size="sm" variant="gold" onClick={handleAttachLink}>
                Link
              </Button>
            </div>

            {backlinks.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {backlinks.map((bl) => {
                  const mod = routeForBacklink(bl.entity_type);
                  return (
                    <span
                      key={bl.id}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--mandali-gold)]/40 text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => mod && onNavigate?.(mod)}
                        className="text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
                      >
                        {bl.entity_label}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveLink(bl.id)}
                        className="text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-elevated)]/40">
          <Button type="button" size="sm" variant="danger" onClick={() => onDelete(asset)}>
            <Trash2 className="w-3.5 h-3.5" /> Delete Asset
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
            <Button type="button" variant="primary" disabled={saving} onClick={handleSave}>
              {saving ? 'Saving...' : 'Save Asset Info'}
            </Button>
          </div>
        </div>
      </Panel>
    </div>,
    document.body
  );
};
