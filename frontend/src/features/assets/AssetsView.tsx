import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Fuse from 'fuse.js';
import { DragDropProvider, useDraggable, useDroppable } from '@dnd-kit/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDropzone } from 'react-dropzone';
import Lightbox from 'yet-another-react-lightbox';
import 'yet-another-react-lightbox/styles.css';
import Captions from 'yet-another-react-lightbox/plugins/captions';
import 'yet-another-react-lightbox/plugins/captions.css';
import DownloadPlugin from 'yet-another-react-lightbox/plugins/download';
import Fullscreen from 'yet-another-react-lightbox/plugins/fullscreen';
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails';
import 'yet-another-react-lightbox/plugins/thumbnails.css';
import VideoPlugin from 'yet-another-react-lightbox/plugins/video';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import { toast } from 'sonner';
import {
  Box,
  ChevronDown,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  File as FileIcon,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  Link2,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Palette,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Table2,
  Trash2,
  Type as TypeIcon,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, formatBytes, studioFetch } from '@/lib/api';
import { useProjectWorkspace } from '@/lib/googleWorkspace';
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
import { Badge, Button, Input, Panel, SectionHeader, Select } from '@/components/ui/primitives';
import { ArtRecipe, GlassFolderFile, StudioGlassFolder } from '@/components/ui/StudioGlassFolder';
import { AnimatedSegmentedTabs } from '@/components/ui/AnimatedSegmentedTabs';
import { ConfirmDialog, EmptyState } from '@/components/shared/StudioChrome';
import { DriveFilePickerModal } from '@/components/shared/DriveFilePickerModal';
import { AssetInspectorDrawer } from './AssetInspectorDrawer';
import { AssetTableView } from './AssetTableView';
import {
  ASSET_CATEGORY_META,
  CHECKERBOARD_STYLE,
  getCategoryBadge,
  getCategoryLabel,
  parseAssetMetadata,
  parseAssetTags,
  resolveAssetFileUrl,
  resolveAssetThumbUrl,
} from './assetUtils';

interface Props {
  project: Project | null;
  onNavigate?: (mod: ModuleId) => void;
  onGoProjects: () => void;
}

const DroppableFolderRow: React.FC<{
  folder: AssetFolderItem;
  active: boolean;
  onSelect: () => void;
  onDelete: () => void;
}> = ({ folder, active, onSelect, onDelete }) => {
  const { ref, isDropTarget } = useDroppable({
    id: `folder:${folder.id}`,
    data: { folderId: folder.id, folderName: folder.name },
  });

  return (
    <div
      ref={ref}
      className={`group flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded text-xs cursor-pointer transition ${
        isDropTarget
          ? 'ring-2 ring-[var(--mandali-gold)] bg-[var(--mandali-gold)]/15'
          : active
          ? 'bg-[var(--mandali-gold)]/15 text-[var(--mandali-gold-ink)] font-semibold'
          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
      }`}
      onClick={onSelect}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: folder.color || '#D1A75A' }} />
        <span className="truncate">{folder.name}</span>
      </span>
      <span className="flex items-center gap-1 shrink-0">
        <span className="text-[10px] text-[var(--text-muted)] tabular-nums">{folder.asset_count}</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="opacity-0 group-hover:opacity-100 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
          title="Delete folder"
        >
          <X className="w-3 h-3" />
        </button>
      </span>
    </div>
  );
};

const DraggableAssetCard: React.FC<{
  asset: AssetItem;
  selected: boolean;
  cardHeightClass: string;
  onToggleSelect: () => void;
  onToggleStar: () => void;
  onInspect: () => void;
  onOpenLightbox: () => void;
  onDelete: () => void;
}> = ({
  asset,
  selected,
  cardHeightClass,
  onToggleSelect,
  onToggleStar,
  onInspect,
  onOpenLightbox,
  onDelete,
}) => {
  const { ref, handleRef, isDragging } = useDraggable({
    id: `asset:${asset.id}`,
    data: { assetId: asset.id },
  });
  const thumbUrl = resolveAssetThumbUrl(asset);
  const videoUrl =
    asset.source_type !== 'google_drive' && asset.category === 'video'
      ? resolveAssetFileUrl(asset)
      : null;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hoverPlaying, setHoverPlaying] = useState(false);
  const meta = useMemo(() => parseAssetMetadata(asset.metadata_json), [asset.metadata_json]);
  const tags = useMemo(() => parseAssetTags(asset.tags_json, asset.tags), [asset.tags_json, asset.tags]);
  const linkCount = asset.backlinks?.length || asset.links?.length || 0;
  const canLightbox = asset.source_type !== 'google_drive' && (asset.category === 'image' || asset.category === 'logo' || asset.category === 'video');

  const handleVideoEnter = () => {
    if (!videoUrl) return;
    setHoverPlaying(true);
    window.requestAnimationFrame(() => {
      videoRef.current?.play().catch(() => {});
    });
  };
  const handleVideoLeave = () => {
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.currentTime = 0;
    }
    setHoverPlaying(false);
  };

  return (
    <div ref={ref} style={{ opacity: isDragging ? 0.55 : 1 }} className="h-full">
      <Panel
        className={`overflow-hidden flex flex-col justify-between h-full transition-colors ${
          selected ? 'border-[var(--mandali-gold)] ring-1 ring-[var(--mandali-gold)]/50' : 'hover:border-[var(--border-strong)]'
        }`}
      >
        <div>
          <div
            ref={handleRef}
            onClick={onInspect}
            onMouseEnter={handleVideoEnter}
            onMouseLeave={handleVideoLeave}
            style={asset.category === 'logo' ? CHECKERBOARD_STYLE : undefined}
            className={`${cardHeightClass} bg-[var(--lg-input-bg)] border-b border-[var(--lg-border)] relative flex items-center justify-center overflow-hidden cursor-pointer group`}
          >
            {videoUrl && hoverPlaying ? (
              <video
                ref={videoRef}
                src={videoUrl}
                muted
                loop
                playsInline
                preload="metadata"
                className="w-full h-full object-cover"
              />
            ) : thumbUrl ? (
              <img
                src={thumbUrl}
                alt={asset.title}
                className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
              />
            ) : asset.category === 'font' ? (
              <div className="text-center px-3 space-y-1">
                <div className="text-3xl font-bold text-[var(--mandali-gold-ink)]">Aa</div>
                <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[180px]">
                  {meta.font_family_guess || asset.filename}
                </div>
              </div>
            ) : asset.category === 'model_3d' ? (
              <div className="text-center px-3 space-y-1">
                <Box className="w-7 h-7 mx-auto text-[#A855F7]" />
                <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[180px]">{asset.filename}</div>
              </div>
            ) : asset.category === 'lut' ? (
              <div className="text-center px-3 space-y-1">
                <Palette className="w-7 h-7 mx-auto text-[#22B8CF]" />
                <div className="text-[10px] text-[var(--text-muted)] truncate max-w-[180px]">
                  {meta.lut_size || '3D LUT'}
                </div>
              </div>
            ) : (
              <div className="text-center text-xs text-[var(--text-muted)] px-3">
                <FileIcon className="w-6 h-6 mx-auto mb-1 text-[var(--mandali-gold)] opacity-80" />
                <div className="truncate max-w-[180px]">{asset.filename}</div>
              </div>
            )}

            {/* Top-left selection + category */}
            <div className="absolute top-2 left-2 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              <input
                type="checkbox"
                checked={selected}
                onChange={onToggleSelect}
                className="w-3.5 h-3.5 accent-[var(--mandali-gold)] cursor-pointer"
                aria-label={`Select ${asset.title}`}
              />
              <span className="px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-bold tracking-wider text-[var(--text-primary)]">
                {getCategoryBadge(asset.category)}
              </span>
            </div>

            {/* Top-right source + star */}
            <div className="absolute top-2 right-2 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <span className="px-1.5 py-0.5 rounded bg-black/75 text-[9px] text-[var(--mandali-gold)]">
                {asset.source_type === 'google_drive' ? 'Drive' : 'Local'}
              </span>
              <button
                type="button"
                onClick={onToggleStar}
                className="p-1 rounded bg-black/70 hover:bg-black cursor-pointer"
                title="Star asset"
              >
                <Star className={`w-3 h-3 ${asset.is_starred ? 'fill-[var(--mandali-gold)] text-[var(--mandali-gold)]' : 'text-white/75'}`} />
              </button>
            </div>

            {meta.duration_sec && (
              <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-[var(--text-primary)]">
                {meta.duration_sec}s
              </span>
            )}
          </div>

          <div className="p-3 space-y-1.5">
            <button
              type="button"
              onClick={onInspect}
              className="text-left text-xs font-semibold truncate block w-full hover:text-[var(--mandali-gold-ink)] cursor-pointer font-telugu"
            >
              {asset.title}
            </button>

            <div className="flex flex-wrap items-center gap-1">
              <Badge tone="muted">{asset.folder || 'General'}</Badge>
              {linkCount > 0 && (
                <Badge tone="gold">Used in {linkCount}</Badge>
              )}
              {tags.slice(0, 2).map((t) => (
                <span key={t} className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[10px] text-[var(--text-muted)] border border-[var(--border-subtle)]">
                  #{t}
                </span>
              ))}
            </div>

            <div className="text-[10px] font-mono text-[var(--text-muted)] flex items-center justify-between">
              <span>{asset.file_size_bytes ? formatBytes(asset.file_size_bytes) : 'Drive Ref'}</span>
              {meta.width && meta.height && <span>{meta.width}×{meta.height}</span>}
            </div>
          </div>
        </div>

        <div className="px-2.5 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/30 flex items-center justify-between gap-1">
          <Button size="sm" variant="ghost" onClick={onInspect}>
            <Eye className="w-3 h-3" /> Inspect
          </Button>
          <div className="flex items-center gap-1">
            {canLightbox && (
              <Button size="sm" variant="ghost" onClick={onOpenLightbox} title="Fullscreen Lightbox">
                <Maximize2 className="w-3 h-3 text-[var(--mandali-gold)]" />
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onDelete} title="Delete">
              <Trash2 className="w-3 h-3 text-[var(--status-danger)]" />
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
};

export const AssetsView: React.FC<Props> = ({ project, onNavigate, onGoProjects }) => {
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [folders, setFolders] = useState<AssetFolderItem[]>([]);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [shots, setShots] = useState<ShotItem[]>([]);
  const [chars, setChars] = useState<CharacterItem[]>([]);
  const [locations, setLocations] = useState<WorldItem[]>([]);
  const [storyboards, setStoryboards] = useState<StoryboardPanelItem[]>([]);
  const [tasks, setTasks] = useState<ProductionTaskItem[]>([]);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [smartCollection, setSmartCollection] = useState<'all' | 'starred' | 'recent' | 'unlinked'>('all');
  const [activeFolderId, setActiveFolderId] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'local' | 'google_drive' | 'starred'>('all');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [linkFilter, setLinkFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'name' | 'size' | 'linked'>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [cardSize, setCardSize] = useState<'S' | 'M' | 'L'>('M');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectorAsset, setInspectorAsset] = useState<AssetItem | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number>(-1);
  const [deleteTarget, setDeleteTarget] = useState<AssetItem | null>(null);

  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [drivePopoverOpen, setDrivePopoverOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [dupNotice, setDupNotice] = useState<{ files: File[]; names: string[] } | null>(null);
  const [showGlassShelf, setShowGlassShelf] = useState(true);
  const quickUploadInputRef = useRef<HTMLInputElement | null>(null);
  const [bulkTagDraft, setBulkTagDraft] = useState('');
  const [bulkLinkSceneId, setBulkLinkSceneId] = useState('');
  const [sceneDetectReady, setSceneDetectReady] = useState(false);
  const [sceneDetectBusy, setSceneDetectBusy] = useState(false);
  const [refBreakdown, setRefBreakdown] = useState<{
    filename: string;
    cut_count: number;
    avg_shot_ms: number;
    cuts: Array<{
      index: number;
      start: string;
      end: string;
      duration_sec: number;
      thumbnail_url?: string | null;
    }>;
  } | null>(null);
  const refVideoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    studioFetch('/api/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setSceneDetectReady(Boolean(d.scenedetect));
      })
      .catch(() => setSceneDetectReady(false));
  }, []);

  const handleBreakdownRefVideo = async (file: File) => {
    if (!project) return;
    setSceneDetectBusy(true);
    try {
      const fd = new FormData();
      fd.append('project_id', project.id);
      fd.append('file', file);
      const resp = await studioFetch('/api/media/detect-scenes', { method: 'POST', body: fd });
      if (resp.status === 501) {
        const info = await resp.json().catch(() => ({}));
        toast.info(info.hint || 'pip install scenedetect[opencv]');
        return;
      }
      if (!resp.ok) throw new Error('Scene breakdown failed');
      const data = await resp.json();
      setRefBreakdown({
        filename: file.name,
        cut_count: data.cut_count ?? (data.cuts?.length || 0),
        avg_shot_ms: data.avg_shot_ms ?? 0,
        cuts: data.cuts || [],
      });
      toast.success(`Detected ${data.cut_count ?? 0} cuts (${((data.avg_shot_ms || 0) / 1000).toFixed(2)}s avg shot).`);
    } catch {
      toast.error('Reference video scene breakdown failed.');
    } finally {
      setSceneDetectBusy(false);
    }
  };

  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const { workspace, reload: reloadWorkspace } = useProjectWorkspace(project?.id);

  const loadAll = useCallback(async () => {
    if (!project) return;
    const [aList, fList, scList, shList, cList, lList, sbList, tList] = await Promise.all([
      apiFetch<AssetItem[]>(`/api/projects/${project.id}/assets`),
      apiFetch<AssetFolderItem[]>(`/api/assets/${project.id}/folders`),
      apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
      apiFetch<ShotItem[]>(`/api/projects/${project.id}/shots`),
      apiFetch<CharacterItem[]>(`/api/projects/${project.id}/characters`),
      apiFetch<WorldItem[]>(`/api/projects/${project.id}/world`).catch(() => [] as WorldItem[]),
      apiFetch<StoryboardPanelItem[]>(`/api/projects/${project.id}/storyboards`).catch(() => [] as StoryboardPanelItem[]),
      apiFetch<ProductionTaskItem[]>(`/api/projects/${project.id}/tasks`).catch(() => [] as ProductionTaskItem[]),
    ]);
    setAssets(aList);
    setFolders(fList);
    setScenes(scList);
    setShots(shList);
    setChars(cList);
    setLocations(lList);
    setStoryboards(sbList);
    setTasks(tList);
    if (inspectorAsset) {
      const refreshed = aList.find((x) => x.id === inspectorAsset.id);
      if (refreshed) setInspectorAsset(refreshed);
    }
  }, [project, inspectorAsset?.id]);

  useEffect(() => {
    loadAll();
  }, [project?.id]);

  const fuse = useMemo(
    () =>
      new Fuse(assets, {
        keys: [
          { name: 'title', weight: 0.35 },
          { name: 'filename', weight: 0.25 },
          { name: 'tags', weight: 0.2 },
          { name: 'notes', weight: 0.1 },
          { name: 'folder', weight: 0.1 },
        ],
        threshold: 0.36,
      }),
    [assets]
  );

  const categoryCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of assets) m[a.category] = (m[a.category] || 0) + 1;
    return m;
  }, [assets]);

  const totalStorageBytes = useMemo(
    () => assets.reduce((sum, a) => sum + (a.file_size_bytes || 0), 0),
    [assets]
  );

  const filteredAssets = useMemo(() => {
    let base = searchQuery.trim() ? fuse.search(searchQuery.trim()).map((r) => r.item) : [...assets];

    if (smartCollection === 'starred' || sourceFilter === 'starred') {
      base = base.filter((a) => a.is_starred);
    } else if (smartCollection === 'unlinked') {
      base = base.filter((a) => (a.backlinks?.length || a.links?.length || 0) === 0);
    } else if (smartCollection === 'recent') {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      base = base.filter((a) => new Date(a.created_at).getTime() >= cutoff);
    }

    if (activeFolderId) {
      const fld = folders.find((f) => f.id === activeFolderId);
      base = base.filter((a) => a.folder_id === activeFolderId || (fld && a.folder === fld.name));
    }

    if (sourceFilter === 'local' || sourceFilter === 'google_drive') {
      base = base.filter((a) => (a.source_type || 'local') === sourceFilter);
    }

    if (categoryFilter) {
      base = base.filter((a) => a.category === categoryFilter);
    }

    if (linkFilter === 'linked') {
      base = base.filter((a) => (a.backlinks?.length || a.links?.length || 0) > 0);
    } else if (linkFilter === 'unlinked') {
      base = base.filter((a) => (a.backlinks?.length || a.links?.length || 0) === 0);
    }

    base.sort((a, b) => {
      if (sortBy === 'name') return a.title.localeCompare(b.title);
      if (sortBy === 'size') return (b.file_size_bytes || 0) - (a.file_size_bytes || 0);
      if (sortBy === 'linked') {
        return (b.backlinks?.length || b.links?.length || 0) - (a.backlinks?.length || a.links?.length || 0);
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    return base;
  }, [
    activeFolderId,
    assets,
    categoryFilter,
    folders,
    fuse,
    linkFilter,
    searchQuery,
    smartCollection,
    sortBy,
    sourceFilter,
  ]);

  const uploadBatch = useCallback(
    async (files: File[], allowDuplicate = false) => {
      if (!project || !files.length) return;
      setUploadProgress(`Uploading ${files.length} file${files.length === 1 ? '' : 's'}...`);
      try {
        const fd = new FormData();
        const activeFld = folders.find((f) => f.id === activeFolderId);
        fd.append('folder', activeFld ? activeFld.name : 'General');
        if (activeFolderId) fd.append('folder_id', activeFolderId);
        fd.append('allow_duplicate', allowDuplicate ? 'true' : 'false');
        files.forEach((f) => fd.append('files', f));

        const res = await apiFetch<{
          uploaded_count: number;
          duplicate_count: number;
          duplicates: Array<{ filename: string }>;
        }>(`/api/assets/${project.id}/upload`, { method: 'POST', body: fd });

        if (res.uploaded_count > 0) {
          toast.success(`Uploaded ${res.uploaded_count} asset${res.uploaded_count === 1 ? '' : 's'} to Vault`);
        }
        if (res.duplicate_count > 0 && !allowDuplicate) {
          const dupNames = res.duplicates.map((d) => d.filename);
          const dupFiles = files.filter((f) => dupNames.includes(f.name));
          setDupNotice({ files: dupFiles, names: dupNames });
          toast.info(`${res.duplicate_count} duplicate file(s) already exist in Vault`);
        }
        await loadAll();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setUploadProgress(null);
      }
    },
    [activeFolderId, folders, loadAll, project]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    noClick: true,
    onDrop: (accepted) => {
      if (accepted.length) uploadBatch(accepted, false);
    },
  });

  // Lightbox slides from filtered image/logo/video assets
  const lightboxAssets = useMemo(
    () =>
      filteredAssets.filter(
        (a) => a.source_type !== 'google_drive' && (a.category === 'image' || a.category === 'logo' || a.category === 'video')
      ),
    [filteredAssets]
  );

  const lightboxSlides = useMemo(
    () =>
      lightboxAssets.map((a) => {
        const url = resolveAssetFileUrl(a);
        if (a.category === 'video') {
          return {
            type: 'video' as const,
            title: a.title,
            description: a.notes || getCategoryLabel(a.category),
            sources: [{ src: url, type: a.mime_type || 'video/mp4' }],
          };
        }
        return {
          src: url,
          title: a.title,
          description: a.notes || getCategoryLabel(a.category),
          download: `${url}?download=true`,
        };
      }),
    [lightboxAssets]
  );

  // Virtualized Grid geometry
  const colsCount = cardSize === 'S' ? 4 : cardSize === 'L' ? 2 : 3;
  const rowHeight = cardSize === 'S' ? 250 : cardSize === 'L' ? 350 : 295;
  const rowCount = Math.ceil(filteredAssets.length / colsCount);
  const gridVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => gridScrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 3,
  });

  if (!project) {
    return (
      <EmptyState
        icon={<Folder className="w-5 h-5" />}
        title="No Active Project Selected"
        description="Open a project slate to manage local media, logos, fonts, LUTs, 3D models, and Google Drive references."
        action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
      />
    );
  }

  const handleScanLocal = async () => {
    const res = await apiFetch<{ discovered_count: number }>(`/api/assets/${project.id}/scan-local`, {
      method: 'POST',
    });
    if (res.discovered_count > 0) {
      toast.success(`Indexed ${res.discovered_count} new file(s) from assets/`);
    } else {
      toast.info('Local assets/ folder is already in sync');
    }
    loadAll();
  };

  const handleApplyPresets = async () => {
    await apiFetch(`/api/assets/${project.id}/folders/apply-presets`, { method: 'POST' });
    toast.success('Created standard filmmaking folders');
    loadAll();
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) return;
    await apiFetch(`/api/assets/${project.id}/folders`, {
      method: 'POST',
      body: JSON.stringify({ name: clean }),
    });
    setNewFolderName('');
    setCreatingFolder(false);
    toast.success(`Created folder '${clean}'`);
    loadAll();
  };

  const handleToggleStar = async (asset: AssetItem) => {
    const next = !asset.is_starred;
    setAssets((prev) => prev.map((x) => (x.id === asset.id ? { ...x, is_starred: next } : x)));
    await apiFetch(`/api/assets/${asset.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_starred: next }),
    });
    loadAll();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    await apiFetch(`/api/assets/${deleteTarget.id}?force_unlink=true`, { method: 'DELETE' });
    if (inspectorAsset?.id === deleteTarget.id) setInspectorAsset(null);
    setSelectedIds((cur) => cur.filter((id) => id !== deleteTarget.id));
    setDeleteTarget(null);
    toast.success('Asset removed from Vault & disk');
    loadAll();
  };

  const handleBulkAction = async (payload: Record<string, unknown>, label: string) => {
    await apiFetch(`/api/assets/${project.id}/bulk`, {
      method: 'POST',
      body: JSON.stringify({ asset_ids: selectedIds, ...payload }),
    });
    toast.success(label);
    setSelectedIds([]);
    loadAll();
  };

  const handleDownloadZip = async () => {
    const resp = await fetch(`/api/assets/${project.id}/download-zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asset_ids: selectedIds }),
    });
    if (!resp.ok) {
      toast.error('Failed to build ZIP bundle');
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.slug}_assets.zip`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Downloaded ${selectedIds.length} asset(s) as ZIP`);
  };

  const cardHeightClass = cardSize === 'S' ? 'h-28' : cardSize === 'L' ? 'h-48' : 'h-36';
  const gridColsClass =
    cardSize === 'S'
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
      : cardSize === 'L'
      ? 'grid-cols-1 md:grid-cols-2'
      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';

  return (
    <div
      {...getRootProps()}
      tabIndex={0}
      onPaste={(e) => {
        const files: File[] = [];
        for (const item of Array.from(e.clipboardData?.items || [])) {
          if (item.kind === 'file') {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
        if (files.length) {
          e.preventDefault();
          uploadBatch(files, false);
        }
      }}
      className={`space-y-4 outline-none relative ${
        isDragActive ? 'ring-2 ring-[var(--mandali-gold)] rounded-lg' : ''
      }`}
    >
      <input {...getInputProps()} />

      <SectionHeader
        eyebrow="Milestone 8 • Local Asset Vault"
        title={`Asset Library — ${project.title}`}
        subtitle="Multi-format media vault inside data/projects/<slug>/assets/ with Pillow thumbs, 3D turntable, FontFace, and Drive links."
        actions={
          <div className="flex flex-wrap items-center gap-2 relative">
            <Badge tone="muted">
              <HardDrive className="w-3 h-3 text-[var(--mandali-gold)] mr-1" />
              {assets.length} assets • {formatBytes(totalStorageBytes)}
            </Badge>

            <Button size="sm" variant="secondary" onClick={handleScanLocal}>
              <RefreshCw className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Scan Local Folder
            </Button>

            <input
              ref={refVideoInputRef}
              type="file"
              accept="video/mp4,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleBreakdownRefVideo(f);
                e.target.value = '';
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!sceneDetectReady || sceneDetectBusy}
              onClick={() => refVideoInputRef.current?.click()}
              title={
                sceneDetectReady
                  ? 'Analyze local reference .mp4 and extract cuts into assets/ref_cuts/'
                  : 'pip install scenedetect[opencv]'
              }
              data-testid="breakdown-ref-video-btn"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
              {sceneDetectBusy ? 'Analyzing…' : 'Breakdown Reference Video'}
            </Button>

            {/* Compact Drive Status Popover */}
            <div className="relative" data-testid="assets-drive-attachments-panel">
              <Button size="sm" variant="secondary" onClick={() => setDrivePopoverOpen((v) => !v)}>
                <Cloud className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                Drive: {workspace?.connected ? `Online (${workspace.drive_attachments.length})` : `Local-Only (${workspace?.drive_attachments.length ?? 0})`}
                <ChevronDown className="w-3 h-3" />
              </Button>
              {drivePopoverOpen && (
                <div className="absolute right-0 mt-1.5 w-80 z-40 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-1.5">
                    <span className="font-semibold">Google Drive Attachments</span>
                    <Badge tone={workspace?.connected ? 'green' : 'muted'}>
                      {workspace?.connected ? 'Online' : 'Offline / Cached'}
                    </Badge>
                  </div>
                  {!workspace?.drive_attachments.length ? (
                    <p className="text-[var(--text-muted)] py-2">No Drive links attached yet.</p>
                  ) : (
                    <div className="max-h-52 overflow-y-auto space-y-1.5">
                      {workspace.drive_attachments.map((att) => (
                        <div key={att.id} className="p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-center justify-between gap-2">
                          <span className="truncate font-medium">{att.title}</span>
                          <a href={att.google_url} target="_blank" rel="noreferrer" className="text-[var(--mandali-gold-ink)]">
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                  <Button size="sm" variant="gold" className="w-full" onClick={() => { setDrivePopoverOpen(false); setDrivePickerOpen(true); }}>
                    <FolderOpen className="w-3.5 h-3.5" /> Attach from Drive
                  </Button>
                </div>
              )}
            </div>

            <Button size="sm" variant="gold" onClick={() => setDrivePickerOpen(true)} data-testid="assets-attach-drive-btn">
              <FolderOpen className="w-3.5 h-3.5" /> Attach from Drive
            </Button>

            <label className="inline-flex items-center gap-1.5 px-3 h-8 rounded-[5px] bg-[var(--mithra-red)] hover:bg-[var(--mithra-red-hover)] text-[var(--text-primary)] text-xs font-medium cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Upload Files
              <input
                ref={quickUploadInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  const list = Array.from(e.target.files || []);
                  if (list.length) uploadBatch(list, false);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        }
      />

      {uploadProgress && (
        <Panel className="px-3.5 py-2 border-[var(--mandali-gold)] text-xs flex items-center gap-2.5">
          <svg width="16" height="16" viewBox="0 0 18 18" className="shrink-0 animate-spin text-[var(--mandali-gold)]" aria-hidden="true">
            <circle cx="9" cy="9" r="6.5" fill="none" stroke="currentColor" strokeOpacity="0.24" strokeWidth="2" />
            <circle cx="9" cy="9" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="40.8" strokeDashoffset="26" />
          </svg>
          <span>{uploadProgress}</span>
        </Panel>
      )}

      {dupNotice && (
        <Panel className="px-3.5 py-2 border-[var(--mandali-gold)]/70 bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            Duplicate file(s) already in Vault: <strong>{dupNotice.names.join(', ')}</strong>
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="gold"
              onClick={() => {
                const f = dupNotice.files;
                setDupNotice(null);
                uploadBatch(f, true);
              }}
            >
              Upload Anyway
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDupNotice(null)}>Dismiss</Button>
          </div>
        </Panel>
      )}

      {/* Unified Search + Source + View Controls */}
      <div className="space-y-2 px-3 py-2.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search assets, #tags, notes..."
                className="w-full h-8 pl-8 pr-2.5 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs focus:outline-none focus:border-[var(--mandali-gold)] font-telugu"
              />
            </div>

            <AnimatedSegmentedTabs
              groupId="assets-source-filter"
              value={sourceFilter}
              onChange={setSourceFilter}
              items={[
                { id: 'all', label: 'All' },
                { id: 'local', label: 'Local Vault' },
                { id: 'google_drive', label: 'Google Drive' },
                { id: 'starred', label: 'Starred' },
              ]}
            />

            <div className="w-32">
              <Select className="h-8 text-xs" value={linkFilter} onChange={(e) => setLinkFilter(e.target.value as 'all' | 'linked' | 'unlinked')}>
                <option value="all">All Links</option>
                <option value="linked">Used in Scene/Shot</option>
                <option value="unlinked">Unlinked</option>
              </Select>
            </div>

            <div className="w-32">
              <Select className="h-8 text-xs" value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
                <option value="newest">Newest</option>
                <option value="name">Name (A-Z)</option>
                <option value="size">File Size</option>
                <option value="linked">Most Linked</option>
              </Select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {viewMode === 'grid' && (
              <AnimatedSegmentedTabs
                groupId="assets-card-size"
                value={cardSize}
                onChange={setCardSize}
                items={[
                  { id: 'S', label: 'S' },
                  { id: 'M', label: 'M' },
                  { id: 'L', label: 'L' },
                ]}
              />
            )}
            <AnimatedSegmentedTabs
              groupId="assets-view-mode"
              value={viewMode}
              onChange={setViewMode}
              items={[
                { id: 'grid', label: 'Grid', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
                { id: 'table', label: 'Table', icon: <Table2 className="w-3.5 h-3.5" /> },
              ]}
            />
          </div>
        </div>

        {/* Category Chips with Live Counts */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('')}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                categoryFilter === '' ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold)]/15 text-[var(--mandali-gold-ink)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              All Categories ({assets.length})
            </button>
            {ASSET_CATEGORY_META.map((c) => {
              const cnt = categoryCounts[c.key] || 0;
              if (!cnt && categoryFilter !== c.key) return null;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setCategoryFilter(categoryFilter === c.key ? '' : c.key)}
                  className={`px-2 py-0.5 rounded border cursor-pointer ${
                    categoryFilter === c.key ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold)]/15 text-[var(--mandali-gold-ink)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {c.label} ({cnt})
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setShowGlassShelf((v) => !v)}
            className="text-[11px] text-[var(--mandali-gold-ink)] hover:underline cursor-pointer shrink-0"
          >
            {showGlassShelf ? 'Hide Glass Folders' : 'Show Glass Folders'}
          </button>
        </div>
      </div>

      {/* Interactive Vault Glass Folder Shelf */}
      {showGlassShelf && (() => {
        const PRESET_ARTS: ArtRecipe[] = ['atelier', 'ember', 'dusk', 'verdant', 'aurora', 'glacier'];
        const shelfDefs: Array<{
          key: string;
          label: string;
          art: ArtRecipe;
          filterCategory: string;
          folderId?: string;
          items: typeof assets;
        }> = folders.length > 0
          ? folders.slice(0, 6).map((fld, idx) => ({
              key: `fld-${fld.id}`,
              label: fld.name,
              art: PRESET_ARTS[idx % PRESET_ARTS.length],
              filterCategory: '',
              folderId: fld.id,
              items: assets.filter((a) => a.folder_id === fld.id),
            }))
          : [
              { key: 'cat-image', label: 'Visuals & Posters', art: 'atelier', filterCategory: 'image', items: assets.filter((a) => a.category === 'image' || a.category === 'logo') },
              { key: 'cat-video', label: 'Video & Reels', art: 'ember', filterCategory: 'video', items: assets.filter((a) => a.category === 'video') },
              { key: 'cat-audio', label: 'Audio & Foley', art: 'dusk', filterCategory: 'audio', items: assets.filter((a) => a.category === 'audio') },
              { key: 'cat-doc', label: 'Docs & PDFs', art: 'verdant', filterCategory: 'pdf', items: assets.filter((a) => a.category === 'pdf' || a.category === 'document') },
              { key: 'cat-3d', label: '3D & LUTs', art: 'aurora', filterCategory: 'model_3d', items: assets.filter((a) => a.category === 'model_3d' || a.category === 'lut' || a.category === 'font') },
            ];

        return (
          <div className="flex gap-4 overflow-x-auto pb-2 pt-1" data-testid="asset-glass-folder-shelf">
            {shelfDefs.map((def) => {
              const folderFiles: GlassFolderFile[] = def.items.slice(0, 4).map((a) => ({
                id: a.id,
                name: a.title || a.filename,
                subtitle: a.filename,
                badge: a.category.toUpperCase(),
                image:
                  a.category === 'image' || a.category === 'logo' || a.thumbnail_path
                    ? resolveAssetThumbUrl(a) || undefined
                    : undefined,
                art: def.art,
              }));
              const isSelected = def.folderId ? activeFolderId === def.folderId : Boolean(def.filterCategory && categoryFilter === def.filterCategory);
              return (
                <StudioGlassFolder
                  key={def.key}
                  width={232}
                  label={def.label}
                  meta={def.items.length > 0 ? `${def.items.length} file${def.items.length === 1 ? '' : 's'}` : 'Ready for uploads'}
                  art={def.art}
                  files={folderFiles}
                  action="add"
                  active={isSelected}
                  className="shrink-0"
                  onOpenFolder={() => {
                    if (def.folderId) {
                      setActiveFolderId(activeFolderId === def.folderId ? '' : def.folderId);
                      setCategoryFilter('');
                    } else {
                      setCategoryFilter(categoryFilter === def.filterCategory ? '' : def.filterCategory);
                    }
                  }}
                  onAction={() => {
                    if (def.folderId) setActiveFolderId(def.folderId);
                    else if (def.filterCategory) setCategoryFilter(def.filterCategory);
                    quickUploadInputRef.current?.click();
                  }}
                  onFileSelect={(file) => {
                    const hit = assets.find((a) => a.id === file.id);
                    if (hit) setInspectorAsset(hit);
                  }}
                />
              );
            })}
          </div>
        );
      })()}

      {/* Multi-Select Floating Bulk Bar */}
      {selectedIds.length > 0 && (
        <Panel className="px-3.5 py-2 border-[var(--mandali-gold)]/70 bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Badge tone="gold">{selectedIds.length} selected</Badge>
            <button type="button" onClick={() => setSelectedIds([])} className="underline text-[var(--text-muted)] cursor-pointer">
              Clear
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) handleBulkAction({ action: 'move_folder', folder_id: e.target.value }, 'Moved selected assets');
                e.target.value = '';
              }}
              className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs"
            >
              <option value="">Move to Folder...</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <div className="flex items-center gap-1">
              <Input
                value={bulkTagDraft}
                onChange={(e) => setBulkTagDraft(e.target.value)}
                placeholder="Tag..."
                className="w-24 h-7 text-xs"
              />
              {bulkTagDraft.trim() && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    handleBulkAction({ action: 'add_tags', tags: [bulkTagDraft.trim()] }, 'Tagged selected assets');
                    setBulkTagDraft('');
                  }}
                >
                  +Tag
                </Button>
              )}
            </div>
            {scenes.length > 0 && (
              <div className="flex items-center gap-1">
                <select
                  value={bulkLinkSceneId}
                  onChange={(e) => setBulkLinkSceneId(e.target.value)}
                  className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs"
                >
                  <option value="">Link to Scene...</option>
                  {scenes.map((sc) => <option key={sc.id} value={sc.id}>Sc {sc.scene_number}</option>)}
                </select>
                {bulkLinkSceneId && (
                  <Button
                    size="sm"
                    variant="gold"
                    onClick={() => {
                      handleBulkAction(
                        { action: 'link_entity', entity_type: 'scene', entity_id: bulkLinkSceneId },
                        'Linked selected assets to scene'
                      );
                      setBulkLinkSceneId('');
                    }}
                  >
                    Link
                  </Button>
                )}
              </div>
            )}
            <Button size="sm" variant="secondary" onClick={handleDownloadZip}>
              <Download className="w-3 h-3" /> .zip
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => handleBulkAction({ action: 'delete', force_unlink: true }, 'Deleted selected assets')}
            >
              <Trash2 className="w-3 h-3" /> Delete
            </Button>
          </div>
        </Panel>
      )}

      {/* Workspace Split: Collapsible Folder Sidebar + Virtualized Grid/Table */}
      <DragDropProvider
        onDragEnd={async (event) => {
          if (event.canceled) return;
          const srcId = String(event.operation.source?.id || '');
          const tgtId = String(event.operation.target?.id || '');
          if (!srcId.startsWith('asset:') || !tgtId.startsWith('folder:')) return;
          const assetId = srcId.replace('asset:', '');
          const folderId = tgtId.replace('folder:', '');
          const fld = folders.find((f) => f.id === folderId);
          await apiFetch(`/api/assets/${assetId}`, {
            method: 'PATCH',
            body: JSON.stringify({ folder_id: folderId, folder: fld?.name || 'General' }),
          });
          toast.success(`Moved to '${fld?.name || 'Folder'}'`);
          loadAll();
        }}
      >
        <div className="flex items-center gap-2 text-xs">
          <Button size="sm" variant="ghost" onClick={() => setSidebarOpen((v) => !v)}>
            {sidebarOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
            {sidebarOpen ? 'Hide Folders' : 'Show Folders'}
          </Button>
          <span className="text-[var(--text-muted)]">Drag &amp; drop files anywhere or press Ctrl+V to paste images</span>
        </div>

        <div className={`grid grid-cols-1 ${sidebarOpen ? 'lg:grid-cols-[240px_1fr]' : ''} gap-4 items-start`}>
          {sidebarOpen && (
            <Panel className="p-3 space-y-3">
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] px-2 pb-1">Collections</div>
                {(
                  [
                    ['all', 'All Assets', assets.length],
                    ['starred', 'Starred', assets.filter((a) => a.is_starred).length],
                    ['recent', 'Recently Added', assets.filter((a) => Date.now() - new Date(a.created_at).getTime() < 7 * 86400000).length],
                    ['unlinked', 'Unlinked', assets.filter((a) => (a.backlinks?.length || a.links?.length || 0) === 0).length],
                  ] as const
                ).map(([key, lbl, cnt]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setSmartCollection(key);
                      setActiveFolderId('');
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs cursor-pointer ${
                      smartCollection === key && !activeFolderId
                        ? 'bg-[var(--mandali-gold)]/15 text-[var(--mandali-gold-ink)] font-semibold'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <span>{lbl}</span>
                    <span className="text-[10px] text-[var(--text-muted)] tabular-nums">{cnt}</span>
                  </button>
                ))}
              </div>

              <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5">
                <div className="flex items-center justify-between px-2">
                  <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Folders ({folders.length})</span>
                  <button type="button" onClick={() => setCreatingFolder((v) => !v)} className="text-[11px] text-[var(--mandali-gold-ink)] hover:underline cursor-pointer">
                    + New
                  </button>
                </div>

                {creatingFolder && (
                  <div className="flex gap-1 px-1">
                    <Input
                      autoFocus
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
                      placeholder="Folder name..."
                      className="h-7 text-xs"
                    />
                    <Button size="sm" variant="gold" onClick={handleCreateFolder}>Add</Button>
                  </div>
                )}

                {folders.length === 0 ? (
                  <div className="px-2 py-2 space-y-2">
                    <p className="text-[11px] text-[var(--text-muted)]">No folders yet.</p>
                    <Button size="sm" variant="secondary" className="w-full" onClick={handleApplyPresets}>
                      <FolderPlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> + Standard Film Folders
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {folders.map((fld) => (
                      <DroppableFolderRow
                        key={fld.id}
                        folder={fld}
                        active={activeFolderId === fld.id}
                        onSelect={() => {
                          setActiveFolderId(activeFolderId === fld.id ? '' : fld.id);
                          setSmartCollection('all');
                        }}
                        onDelete={async () => {
                          await apiFetch(`/api/assets/${project.id}/folders/${fld.id}`, { method: 'DELETE' });
                          if (activeFolderId === fld.id) setActiveFolderId('');
                          loadAll();
                        }}
                      />
                    ))}
                    <Button size="sm" variant="ghost" className="w-full justify-start text-[11px]" onClick={handleApplyPresets}>
                      <Sparkles className="w-3 h-3 text-[var(--mandali-gold)]" /> + Standard Film Folders
                    </Button>
                  </div>
                )}
              </div>
            </Panel>
          )}

          {/* Main Grid / Table / Dropzone */}
          <div className="min-w-0">
            {assets.length === 0 ? (
              <Panel className="p-10 border-dashed border-2 border-[var(--border-strong)] text-center space-y-4">
                <Upload className="w-9 h-9 mx-auto text-[var(--mandali-gold)]" />
                <div className="space-y-1">
                  <h3 className="text-base font-semibold">Drop Files or Paste Screenshots Here</h3>
                  <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                    Supports images, transparent logos, video plates, audio, <code>.glb/.gltf</code> 3D models, <code>.ttf/.otf/.woff2</code> fonts, <code>.cube</code> LUTs, and PDFs.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-[5px] bg-[var(--mithra-red)] hover:bg-[var(--mithra-red-hover)] text-[var(--text-primary)] text-xs font-medium cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> Select Files
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const list = Array.from(e.target.files || []);
                        if (list.length) uploadBatch(list, false);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <Button size="sm" variant="gold" onClick={handleScanLocal}>
                    <RefreshCw className="w-3.5 h-3.5" /> Scan Local assets/ Folder
                  </Button>
                  <Button size="sm" variant="secondary" onClick={handleApplyPresets}>
                    <FolderPlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Create Standard Film Folders
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setDrivePickerOpen(true)}>
                    <FolderOpen className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Attach from Drive
                  </Button>
                </div>
              </Panel>
            ) : filteredAssets.length === 0 ? (
              <Panel className="p-8 text-center text-xs text-[var(--text-muted)]">
                No assets match the active search or filters.
              </Panel>
            ) : viewMode === 'table' ? (
              <AssetTableView
                assets={filteredAssets}
                selectedIds={selectedIds}
                onToggleSelect={(id) =>
                  setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
                }
                onToggleSelectAll={() =>
                  setSelectedIds((cur) => (cur.length === filteredAssets.length ? [] : filteredAssets.map((a) => a.id)))
                }
                onToggleStar={handleToggleStar}
                onInspect={(a) => setInspectorAsset(a)}
                onDelete={(a) => setDeleteTarget(a)}
              />
            ) : (
              <div ref={gridScrollRef} className="max-h-[700px] overflow-y-auto pr-1">
                <div style={{ height: `${gridVirtualizer.getTotalSize()}px`, position: 'relative' }}>
                  {gridVirtualizer.getVirtualItems().map((vr) => {
                    const start = vr.index * colsCount;
                    const rowItems = filteredAssets.slice(start, start + colsCount);
                    return (
                      <div
                        key={vr.key}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${vr.start}px)`,
                        }}
                        className={`grid ${gridColsClass} gap-3.5 pb-3.5`}
                      >
                        {rowItems.map((a) => (
                          <DraggableAssetCard
                            key={a.id}
                            asset={a}
                            selected={selectedIds.includes(a.id)}
                            cardHeightClass={cardHeightClass}
                            onToggleSelect={() =>
                              setSelectedIds((cur) => (cur.includes(a.id) ? cur.filter((x) => x !== a.id) : [...cur, a.id]))
                            }
                            onToggleStar={() => handleToggleStar(a)}
                            onInspect={() => setInspectorAsset(a)}
                            onOpenLightbox={() => {
                              const idx = lightboxAssets.findIndex((x) => x.id === a.id);
                              if (idx >= 0) setLightboxIdx(idx);
                            }}
                            onDelete={() => setDeleteTarget(a)}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </DragDropProvider>

      {/* Inspector Drawer */}
      {inspectorAsset && (
        <AssetInspectorDrawer
          project={project}
          asset={inspectorAsset}
          folders={folders}
          scenes={scenes}
          shots={shots}
          chars={chars}
          locations={locations}
          storyboards={storyboards}
          tasks={tasks}
          onClose={() => setInspectorAsset(null)}
          onUpdated={(up) => setInspectorAsset(up)}
          onOpenLightbox={(a) => {
            const idx = lightboxAssets.findIndex((x) => x.id === a.id);
            if (idx >= 0) setLightboxIdx(idx);
          }}
          onDelete={(a) => setDeleteTarget(a)}
          onNavigate={onNavigate}
          onReloadAll={loadAll}
        />
      )}

      {/* Fullscreen Lightbox */}
      <Lightbox
        open={lightboxIdx >= 0}
        index={Math.max(0, lightboxIdx)}
        close={() => setLightboxIdx(-1)}
        slides={lightboxSlides}
        plugins={[Zoom, Thumbnails, Captions, VideoPlugin, DownloadPlugin, Fullscreen]}
      />

      {/* Delete Safety Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Asset Permanently?"
        message={
          deleteTarget && (deleteTarget.backlinks?.length || deleteTarget.links?.length)
            ? `"${deleteTarget.title}" is currently linked to ${deleteTarget.backlinks?.length || deleteTarget.links?.length} scene/shot/character item(s). Deleting will unlink it and remove the file from disk.`
            : `Delete "${deleteTarget?.filename}" from disk and SQLite?`
        }
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Reference Video Scene Breakdown Results Modal */}
      {refBreakdown && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4">
          <Panel className="w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Reference Video Breakdown — {refBreakdown.filename}
                </div>
                <div className="text-[11px] font-mono-time text-[var(--text-muted)]">
                  {refBreakdown.cut_count} cuts • avg shot {(refBreakdown.avg_shot_ms / 1000).toFixed(2)}s ({refBreakdown.avg_shot_ms} ms)
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRefBreakdown(null)}
                className="p-1 cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              {refBreakdown.cuts.map((c) => (
                <div
                  key={c.index}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden"
                >
                  {c.thumbnail_url ? (
                    <img src={c.thumbnail_url} alt={`Cut ${c.index}`} className="w-full h-24 object-cover" />
                  ) : (
                    <div className="w-full h-24 flex items-center justify-center text-[var(--text-muted)]">
                      No frame
                    </div>
                  )}
                  <div className="p-2 font-mono-time text-[10px] space-y-0.5">
                    <div className="font-semibold text-[#D4AF37]">Cut #{c.index}</div>
                    <div className="text-[var(--text-secondary)]">
                      {c.start} → {c.end}
                    </div>
                    <div className="text-[var(--text-muted)]">{c.duration_sec.toFixed(2)}s</div>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      )}

      {/* Google Drive Picker */}
      <DriveFilePickerModal
        open={drivePickerOpen}
        projectId={project.id}
        targetType="asset"
        targetId={project.id}
        targetLabel={`${project.title} — Asset Library`}
        folders={workspace?.folders}
        connected={Boolean(workspace?.connected)}
        onClose={() => setDrivePickerOpen(false)}
        onAttached={() => {
          reloadWorkspace();
          loadAll();
        }}
      />
    </div>
  );
};
