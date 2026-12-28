import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getNextVfxStage,
  getVfxStageMeta,
  loadVfxStageMap,
  setVfxStage,
  VfxStageId,
  vfxSyncKey,
} from '@/lib/vfxPipeline';
import Fuse from 'fuse.js';
import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import { useDropzone } from 'react-dropzone';
import { toast } from 'sonner';
import {
  ArrowLeft,
  ArrowRight,
  Brush,
  Camera,
  ChevronDown,
  Clapperboard,
  Cloud,
  Columns,
  Copy,
  Download,
  Film,
  Frame,
  GripVertical,
  LayoutGrid,
  Link2,
  List,
  Maximize2,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useProjectWorkspace } from '@/lib/googleWorkspace';
import { ModuleId, Project, SceneItem, ShotItem, StoryboardPanelItem } from '@/lib/types';
import { Badge, Button, Panel, ProgressRingButton, ProgressRingStatus, SectionHeader, Select } from '@/components/ui/primitives';
import { EmptyState } from '@/components/shared/StudioChrome';
import { StoryboardAnimaticPlayer } from './StoryboardAnimaticPlayer';
import { StoryboardSketchStudio } from './StoryboardSketchStudio';
import {
  getAspectCssRatio,
  MindSketchOption,
  PANEL_STATUS_OPTIONS,
  resolvePanelArtworkSrc,
} from './storyboardUtils';

interface Props {
  project: Project | null;
  onNavigate?: (mod: ModuleId) => void;
  onGoProjects: () => void;
}

const statusTone = (status: string): 'default' | 'gold' | 'red' | 'muted' => {
  if (status === 'approved') return 'gold';
  if (status === 'clean' || status === 'rough') return 'muted';
  return 'red';
};

interface EmptyDropzoneProps {
  panel: StoryboardPanelItem;
  aspectCss: string;
  onOpenSketch: () => void;
  onUploadFile: (file: File) => void;
  onOpenMindPicker: () => void;
}

const EmptyPanelDropzone: React.FC<EmptyDropzoneProps> = ({
  panel,
  aspectCss,
  onOpenSketch,
  onUploadFile,
  onOpenMindPicker,
}) => {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'] },
    multiple: false,
    noClick: true,
    onDrop: (files) => {
      if (files[0]) onUploadFile(files[0]);
    },
  });

  return (
    <div
      {...getRootProps()}
      style={{ aspectRatio: aspectCss }}
      tabIndex={0}
      onPaste={(e) => {
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const f = item.getAsFile();
            if (f) {
              e.preventDefault();
              onUploadFile(f);
            }
            break;
          }
        }
      }}
      className={`relative w-full max-h-60 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] flex flex-col items-center justify-center p-3 gap-2 outline-none transition ${
        isDragActive ? 'ring-2 ring-[var(--mandali-gold)] bg-[var(--mandali-gold)]/10' : ''
      }`}
    >
      <input {...getInputProps()} />
      <Frame className="w-6 h-6 text-[var(--text-muted)] opacity-60" />
      <p className="text-[11px] text-[var(--text-muted)] text-center">
        {isDragActive ? 'Drop image to frame panel...' : 'Drop or Ctrl+V image, or start sketching'}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-1.5 z-10">
        <Button size="sm" variant="gold" onClick={onOpenSketch}>
          <Brush className="w-3 h-3" /> Sketch Now
        </Button>
        <label className="inline-flex items-center gap-1 px-2.5 h-7 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs cursor-pointer hover:border-[var(--mandali-gold)]">
          <Upload className="w-3 h-3 text-[var(--mandali-gold)]" /> Upload
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadFile(f);
            }}
          />
        </label>
        <Button size="sm" variant="ghost" onClick={onOpenMindPicker}>
          <Sparkles className="w-3 h-3 text-[var(--mandali-gold)]" /> Mind Map
        </Button>
      </div>
      <div className="absolute top-2 left-2 flex gap-1">
        <Badge tone="gold">P{panel.panel_number}</Badge>
        <Badge tone={panel.is_shot_linked ? 'red' : 'muted'}>
          Sc {panel.scene_number_label} / {panel.shot_code || panel.shot_number_label}
        </Badge>
      </div>
    </div>
  );
};

interface SortablePanelCardProps {
  project: Project;
  panel: StoryboardPanelItem;
  index: number;
  totalCount: number;
  canDrag: boolean;
  onMoveDelta: (index: number, delta: number) => void;
  onOpenSketch: (panel: StoryboardPanelItem) => void;
  onUploadFile: (panelId: string, file: File) => void;
  onOpenMindPicker: (panel: StoryboardPanelItem) => void;
  onPresentAt: (index: number) => void;
  onDuplicate: (panelId: string) => void;
  onPromoteToShot: (panelId: string) => void;
  onJumpToShotList: () => void;
  onDelete: (panel: StoryboardPanelItem) => void;
}

const SortablePanelCard: React.FC<SortablePanelCardProps> = ({
  project,
  panel,
  index,
  totalCount,
  canDrag,
  onMoveDelta,
  onOpenSketch,
  onUploadFile,
  onOpenMindPicker,
  onPresentAt,
  onDuplicate,
  onPromoteToShot,
  onJumpToShotList,
  onDelete,
}) => {
  const { ref, handleRef, isDragging } = useSortable({ id: panel.id, index, disabled: !canDrag });
  const [vfxMap, setVfxMap] = useState<Record<string, VfxStageId>>(() => loadVfxStageMap(project.id));
  useEffect(() => {
    const onSync = () => setVfxMap(loadVfxStageMap(project.id));
    window.addEventListener('mm:vfx-stages-changed', onSync);
    return () => window.removeEventListener('mm:vfx-stages-changed', onSync);
  }, [project.id]);
  const syncKey = vfxSyncKey(panel.shot_code, panel.id);
  const vfxStageId = vfxMap[syncKey] || 'raw';
  const vfxMeta = getVfxStageMeta(vfxStageId);
  const imgSrc = resolvePanelArtworkSrc(project.slug, panel);
  const aspectCss = getAspectCssRatio(panel.effective_aspect_ratio || project.aspect_ratio || '16:9');
  const rawCam = panel.movement || panel.camera_note || panel.camera_movement;
  const camParts = [panel.shot_size, rawCam, panel.lens_mm]
    .filter(Boolean)
    .filter((v, i, arr) => arr.indexOf(v) === i);

  return (
    <div ref={ref} style={{ opacity: isDragging ? 0.55 : 1 }} className="h-full">
      <Panel className="overflow-hidden flex flex-col justify-between h-full min-w-[280px] border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors">
        <div>
          {imgSrc ? (
            <div
              style={{ aspectRatio: aspectCss }}
              onClick={() => onOpenSketch(panel)}
              className="relative w-full max-h-60 bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] flex items-center justify-center overflow-hidden cursor-pointer group"
            >
              <img src={imgSrc} alt={panel.title} className="w-full h-full object-contain group-hover:scale-[1.01] transition-transform" />
              <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                <Badge tone="gold">P{panel.panel_number}</Badge>
                <Badge tone={panel.is_shot_linked ? 'red' : 'muted'}>
                  Sc {panel.scene_number_label} / {panel.shot_code || panel.shot_number_label}
                </Badge>
              </div>
              <div className="absolute bottom-2 right-2 flex gap-1">
                <span className="px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-[var(--mandali-gold)] tabular-nums">
                  {(panel.duration_sec || 3).toFixed(1)}s
                </span>
              </div>
            </div>
          ) : (
            <EmptyPanelDropzone
              panel={panel}
              aspectCss={aspectCss}
              onOpenSketch={() => onOpenSketch(panel)}
              onUploadFile={(f) => onUploadFile(panel.id, f)}
              onOpenMindPicker={() => onOpenMindPicker(panel)}
            />
          )}

          <div className="p-3.5 space-y-1.5">
            {/* Render panel title cleanly ONCE */}
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)] leading-snug">{panel.title}</h3>
              <Badge tone={statusTone(panel.status || 'empty')} className="shrink-0 capitalize">
                {panel.status || 'empty'}
              </Badge>
            </div>

            {camParts.length > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Camera className="w-3 h-3 text-[var(--mandali-gold)] shrink-0" />
                <span className="truncate">{camParts.join(' • ')}</span>
              </div>
            )}

            {(panel.action_notes || panel.description) && (
              <p className="text-xs text-[var(--text-secondary)] line-clamp-2 font-telugu">
                {panel.action_notes || panel.description}
              </p>
            )}

            {(panel.dialogue_snippet || panel.audio_or_dialogue_cue) && (
              <p className="text-[11px] text-[var(--mandali-gold-ink)] line-clamp-1 font-telugu">
                Cue: {panel.dialogue_snippet || panel.audio_or_dialogue_cue}
              </p>
            )}

            <div className="pt-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
              {panel.is_shot_linked ? (
                <button
                  type="button"
                  onClick={onJumpToShotList}
                  className="inline-flex items-center gap-1 text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
                >
                  <Link2 className="w-3 h-3" /> Linked to Shot {panel.shot_code}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onPromoteToShot(panel.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Clapperboard className="w-3 h-3 text-[var(--mandali-gold)]" /> Push to Shot List
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setVfxMap(setVfxStage(project.id, syncKey, getNextVfxStage(vfxStageId)));
                }}
                title="Click to cycle 3D/VFX Pipeline Stage (syncs with Shot List)"
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border cursor-pointer"
                style={{
                  color: vfxMeta.color,
                  backgroundColor: vfxMeta.bg,
                  borderColor: vfxMeta.border,
                }}
              >
                ● {vfxMeta.label}
              </button>
              <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                {panel.transition_out || 'Cut'}
              </span>
            </div>
          </div>
        </div>

        <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            {canDrag && (
              <span
                ref={handleRef}
                className="inline-flex cursor-grab active:cursor-grabbing p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)]"
                title="Drag to reorder"
              >
                <GripVertical className="w-3.5 h-3.5" />
              </span>
            )}
            <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => onMoveDelta(index, -1)} title="Move earlier">
              <ArrowLeft className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" disabled={index === totalCount - 1} onClick={() => onMoveDelta(index, 1)} title="Move later">
              <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </div>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => onPresentAt(index)} title="Present Animatic">
              <Maximize2 className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onDuplicate(panel.id)} title="Duplicate panel">
              <Copy className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onOpenSketch(panel)}>
              <Brush className="w-3 h-3" /> Sketch
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onDelete(panel)} title="Delete panel">
              <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
};

export const StoryboardView: React.FC<Props> = ({ project, onNavigate, onGoProjects }) => {
  const [panels, setPanels] = useState<StoryboardPanelItem[]>([]);
  const [shots, setShots] = useState<ShotItem[]>([]);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [viewMode, setViewMode] = useState<'grid' | 'horizontal' | 'scene'>('grid');
  const [studioPanel, setStudioPanel] = useState<Partial<StoryboardPanelItem> | null>(null);
  const [presentIdx, setPresentIdx] = useState<number | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [linkFilter, setLinkFilter] = useState<'all' | 'linked' | 'standalone'>('all');
  const [sceneFilter, setSceneFilter] = useState('all');

  const [pullMenuOpen, setPullMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [mindImportTarget, setMindImportTarget] = useState<StoryboardPanelItem | null>(null);
  const [mindSketches, setMindSketches] = useState<MindSketchOption[]>([]);
  const [renderingAnimatic, setRenderingAnimatic] = useState(false);
  const [animaticStatus, setAnimaticStatus] = useState<ProgressRingStatus>('idle');

  const { workspace } = useProjectWorkspace(project?.id);

  const loadAll = useCallback(async () => {
    if (!project) return;
    const [pList, shList, scList] = await Promise.all([
      apiFetch<StoryboardPanelItem[]>(`/api/projects/${project.id}/storyboards`),
      apiFetch<ShotItem[]>(`/api/projects/${project.id}/shots`),
      apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
    ]);
    setPanels(pList);
    setShots(shList);
    setScenes(scList);
  }, [project]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const unboardedShots = useMemo(() => {
    const boarded = new Set(panels.map((p) => p.shot_id).filter(Boolean));
    return shots.filter((sh) => !boarded.has(sh.id));
  }, [panels, shots]);

  const fuse = useMemo(
    () =>
      new Fuse(panels, {
        keys: [
          { name: 'title', weight: 0.35 },
          { name: 'shot_code', weight: 0.2 },
          { name: 'action_notes', weight: 0.2 },
          { name: 'dialogue_snippet', weight: 0.15 },
          { name: 'camera_note', weight: 0.1 },
        ],
        threshold: 0.36,
      }),
    [panels]
  );

  const filteredPanels = useMemo(() => {
    let base = searchQuery.trim() ? fuse.search(searchQuery.trim()).map((r) => r.item) : panels;
    if (statusFilter !== 'all') {
      base = base.filter((p) => (p.status || 'empty') === statusFilter);
    }
    if (linkFilter === 'linked') {
      base = base.filter((p) => p.is_shot_linked);
    } else if (linkFilter === 'standalone') {
      base = base.filter((p) => !p.is_shot_linked);
    }
    if (sceneFilter !== 'all') {
      base = base.filter((p) => p.scene_id === sceneFilter || p.scene_number_label === sceneFilter);
    }
    return base;
  }, [fuse, linkFilter, panels, sceneFilter, searchQuery, statusFilter]);

  const isFiltered = Boolean(
    searchQuery.trim() || statusFilter !== 'all' || linkFilter !== 'all' || sceneFilter !== 'all'
  );

  const stats = useMemo(() => {
    const total = panels.length;
    const boarded = panels.filter((p) => Boolean(resolvePanelArtworkSrc(project?.slug || '', p))).length;
    const dur = panels.reduce((s, p) => s + Number(p.duration_sec || 3), 0);
    const linked = panels.filter((p) => p.is_shot_linked).length;
    return { total, boarded, pct: total ? Math.round((boarded / total) * 100) : 0, dur, linked };
  }, [panels, project?.slug]);

  if (!project) {
    return (
      <EmptyState
        icon={<Frame className="w-5 h-5" />}
        title="No Active Project Selected"
        description="Open a project slate to upload reference frames, sketch visual panels, and present animatics."
        action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
      />
    );
  }

  const slateAspect = project.aspect_ratio || '16:9';

  const commitReorder = async (ordered: StoryboardPanelItem[]) => {
    const renumbered = ordered.map((p, idx) => ({ ...p, panel_number: idx + 1, sort_order: idx }));
    setPanels(renumbered);
    try {
      const res = await apiFetch<{ reordered: boolean; panels: StoryboardPanelItem[] }>(
        `/api/storyboards/${project.id}/reorder`,
        {
          method: 'POST',
          body: JSON.stringify({ panel_ids: renumbered.map((p) => p.id) }),
        }
      );
      setPanels(res.panels);
    } catch {
      loadAll();
    }
  };

  const handleMoveDelta = async (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= panels.length) return;
    const copy = [...panels];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    await commitReorder(copy);
  };

  const handlePullShots = async (shotIds?: string[], pullAll = false) => {
    setPullMenuOpen(false);
    const res = await apiFetch<{ created_count: number; skipped_count: number; panels: StoryboardPanelItem[] }>(
      `/api/storyboards/${project.id}/pull-from-shots`,
      {
        method: 'POST',
        body: JSON.stringify({ shot_ids: shotIds, pull_all_unboarded: pullAll }),
      }
    );
    setPanels(res.panels);
    if (res.created_count > 0) {
      toast.success(`Pulled ${res.created_count} shot${res.created_count === 1 ? '' : 's'} into Storyboard`);
    } else {
      toast.info('Selected shots are already boarded');
    }
  };

  const handlePromoteToShot = async (panelId: string) => {
    const res = await apiFetch<{ created: boolean; shot_code: string; panel: StoryboardPanelItem }>(
      `/api/storyboards/${project.id}/panels/${panelId}/promote-to-shot`,
      { method: 'POST' }
    );
    toast.success(res.created ? `Created & linked Shot ${res.shot_code}` : `Linked to Shot ${res.shot_code}`);
    loadAll();
  };

  const handleDuplicate = async (panelId: string) => {
    const cloned = await apiFetch<StoryboardPanelItem>(
      `/api/storyboards/${project.id}/panels/${panelId}/duplicate`,
      { method: 'POST' }
    );
    toast.success(`Duplicated as Panel ${cloned.panel_number}`);
    loadAll();
  };

  const handleUploadArtwork = async (panelId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    await apiFetch<StoryboardPanelItem>(`/api/storyboards/${project.id}/panels/${panelId}/artwork`, {
      method: 'POST',
      body: fd,
    });
    toast.success('Panel frame uploaded');
    loadAll();
  };

  const handleDelete = async (panel: StoryboardPanelItem) => {
    await apiFetch(`/api/storyboards/${panel.id}`, { method: 'DELETE' });
    toast.success(`Deleted Panel ${panel.panel_number}`);
    loadAll();
  };

  const handleExportPrint = (layout: '3x2' | '2x2' | '1x4') => {
    setExportMenuOpen(false);
    window.open(
      `/api/storyboards/${project.id}/export?format=print_html&layout=${layout}`,
      '_blank',
      'noopener'
    );
  };

  const handleRenderAnimatic = async () => {
    setExportMenuOpen(false);
    setRenderingAnimatic(true);
    setAnimaticStatus('loading');
    try {
      const res = await apiFetch<{
        ok: boolean;
        available?: boolean;
        url?: string;
        download_url?: string;
        message?: string;
        hint?: string;
      }>('/api/media/export-animatic', {
        method: 'POST',
        body: JSON.stringify({
          project_id: project.id,
          aspect_ratio: project.aspect_ratio === '9:16' ? '9:16' : '16:9',
        }),
      });
      const dl = res.url || res.download_url;
      if (res.ok && dl) {
        setAnimaticStatus('done');
        toast.success('MP4 Animatic rendered into project exports/');
        window.open(dl, '_blank', 'noopener');
        window.setTimeout(() => setAnimaticStatus('idle'), 2600);
      } else {
        setAnimaticStatus('idle');
        toast.info(res.message || res.hint || 'Animatic export unavailable.');
      }
    } catch {
      setAnimaticStatus('idle');
      toast.error('Could not export animatic MP4.');
    } finally {
      setRenderingAnimatic(false);
    }
  };

  const handleSaveDrive = async () => {
    setExportMenuOpen(false);
    const res = await apiFetch<{ ok: boolean; offline?: boolean; error?: string; webViewLink?: string }>(
      `/api/storyboards/${project.id}/save-drive`,
      { method: 'POST', body: JSON.stringify({ layout: '3x2' }) }
    );
    if (res.ok) {
      toast.success('Storyboard Sheet saved to Google Drive');
    } else {
      toast.info(res.error || 'Google Drive offline / not linked.');
    }
  };

  const openMindPicker = async (panel: StoryboardPanelItem) => {
    setMindImportTarget(panel);
    try {
      const rows = await apiFetch<MindSketchOption[]>(`/api/storyboards/${project.id}/mind-sketches`);
      setMindSketches(rows);
    } catch {
      setMindSketches([]);
    }
  };

  return (
    <div className="space-y-4">
      <SectionHeader
        eyebrow="Milestone 6 • Visual Storyboarding"
        title={`Storyboard — ${project.title}`}
        subtitle={`Sketch panels, pull shots, and time ${slateAspect} animatics offline.`}
        actions={
          <div className="flex flex-wrap items-center gap-2 relative">
            {/* Pull from Shot List Popover */}
            <div className="relative">
              <Button size="sm" variant="secondary" onClick={() => { setPullMenuOpen((v) => !v); setExportMenuOpen(false); }}>
                <Clapperboard className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                Pull from Shot List
                {unboardedShots.length > 0 && <Badge tone="gold">{unboardedShots.length}</Badge>}
                <ChevronDown className="w-3 h-3" />
              </Button>
              {pullMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-80 z-40 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-1.5">
                    <span className="text-xs font-semibold">Unboarded Shots ({unboardedShots.length})</span>
                    {unboardedShots.length > 0 && (
                      <Button size="sm" variant="gold" onClick={() => handlePullShots(undefined, true)}>
                        Pull All ({unboardedShots.length})
                      </Button>
                    )}
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-1">
                    {shots.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)] py-3 text-center">No shots created yet.</p>
                    ) : unboardedShots.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)] py-3 text-center">All {shots.length} shots already have storyboard panels.</p>
                    ) : (
                      unboardedShots.map((sh) => (
                        <button
                          key={sh.id}
                          type="button"
                          onClick={() => handlePullShots([sh.id], false)}
                          className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-elevated)] text-xs flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">
                            <strong>Sc {sh.scene_number_label}/{sh.shot_code || sh.shot_number}</strong>: {sh.title}
                          </span>
                          <span className="text-[10px] text-[var(--mandali-gold-ink)] shrink-0">+ Pull</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              <Button size="sm" variant={viewMode === 'grid' ? 'gold' : 'ghost'} onClick={() => setViewMode('grid')}>
                <LayoutGrid className="w-3.5 h-3.5" /> Grid
              </Button>
              <Button size="sm" variant={viewMode === 'horizontal' ? 'gold' : 'ghost'} onClick={() => setViewMode('horizontal')}>
                <Columns className="w-3.5 h-3.5" /> Strip
              </Button>
              <Button size="sm" variant={viewMode === 'scene' ? 'gold' : 'ghost'} onClick={() => setViewMode('scene')}>
                <List className="w-3.5 h-3.5" /> By Scene
              </Button>
            </div>

            {panels.length > 0 && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setPresentIdx(0)}>
                  <Maximize2 className="w-3.5 h-3.5" /> Animatic
                </Button>
                <ProgressRingButton
                  size="sm"
                  variant="gold"
                  label="Export Animatic (MP4)"
                  loadingLabel="Rendering MP4…"
                  doneLabel="MP4 Ready"
                  status={animaticStatus}
                  disabled={renderingAnimatic}
                  onClick={handleRenderAnimatic}
                  data-testid="storyboard-export-animatic-btn"
                />
              </>
            )}

            {/* Export Dropdown */}
            <div className="relative">
              <Button size="sm" variant="secondary" onClick={() => { setExportMenuOpen((v) => !v); setPullMenuOpen(false); }}>
                <Download className="w-3.5 h-3.5" /> Export <ChevronDown className="w-3 h-3" />
              </Button>
              {exportMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 z-40 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 space-y-1 text-xs">
                  <button type="button" onClick={() => handleExportPrint('3x2')} className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer">
                    <Printer className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Print 3×2 Director Sheet
                  </button>
                  <button type="button" onClick={() => handleExportPrint('2x2')} className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer">
                    <Printer className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Print 2×2 Large Frames
                  </button>
                  <button type="button" onClick={() => handleExportPrint('1x4')} className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer">
                    <Printer className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Print 1×4 Dialogue/Notes
                  </button>
                  <button
                    type="button"
                    disabled={renderingAnimatic}
                    onClick={handleRenderAnimatic}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> {renderingAnimatic ? 'Rendering MP4...' : 'Render MP4 Animatic'}
                  </button>
                  <a
                    href={`/api/storyboards/${project.id}/export?format=json&download=true`}
                    onClick={() => setExportMenuOpen(false)}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2"
                  >
                    <Download className="w-3.5 h-3.5" /> Export JSON Manifest
                  </a>
                  <div className="border-t border-[var(--border-subtle)] pt-1">
                    <button type="button" onClick={handleSaveDrive} className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-2">
                        <Cloud className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Save Sheet to Drive
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {workspace?.connected ? 'Online' : 'Offline'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <Button
              size="sm"
              variant="primary"
              onClick={() =>
                setStudioPanel({
                  panel_number: panels.length + 1,
                  shot_number_label: `${panels.length + 1}A`,
                  scene_number_label: scenes[0] ? String(scenes[0].scene_number) : '1',
                  scene_id: scenes[0]?.id ?? null,
                  title: '',
                  duration_sec: 3.0,
                  transition_out: 'Cut',
                  status: 'empty',
                })
              }
            >
              <Plus className="w-3.5 h-3.5" /> New Panel
            </Button>
          </div>
        }
      />

      {/* Filter + Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search panels, Telugu dialogue..."
              className="w-full h-8 pl-8 pr-2.5 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--mandali-gold)] font-telugu"
            />
          </div>
          <div className="w-32">
            <Select className="h-8 text-xs" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All Status</option>
              {PANEL_STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          </div>
          <div className="w-36">
            <Select className="h-8 text-xs" value={linkFilter} onChange={(e) => setLinkFilter(e.target.value as 'all' | 'linked' | 'standalone')}>
              <option value="all">All Links</option>
              <option value="linked">Shot Linked</option>
              <option value="standalone">Standalone</option>
            </Select>
          </div>
          {scenes.length > 0 && (
            <div className="w-40">
              <Select className="h-8 text-xs" value={sceneFilter} onChange={(e) => setSceneFilter(e.target.value)}>
                <option value="all">All Scenes</option>
                {scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>Sc {sc.scene_number}: {sc.scene_title || sc.slugline}</option>
                ))}
              </Select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
          <span>Panels: <strong className="text-[var(--text-primary)]">{stats.total}</strong></span>
          <span>Boarded: <strong className="text-[var(--mandali-gold-ink)]">{stats.boarded}/{stats.total} ({stats.pct}%)</strong></span>
          <span>Shot Synced: <strong className="text-[var(--text-primary)]">{stats.linked}</strong></span>
          <span>Animatic: <strong className="text-[var(--text-primary)] tabular-nums">{stats.dur.toFixed(1)}s</strong></span>
          <Badge tone="muted">{slateAspect}</Badge>
        </div>
      </div>

      {/* Main Content Views */}
      {panels.length === 0 ? (
        <EmptyState
          icon={<Frame className="w-5 h-5" />}
          title="No Storyboard Panels Yet"
          description="Pull unboarded shots from your Shot List to inherit framing & timing, or open the Sketch Studio to draw your first panel."
          action={
            <div className="flex gap-2">
              {unboardedShots.length > 0 && (
                <Button variant="gold" onClick={() => handlePullShots(undefined, true)}>
                  Pull {unboardedShots.length} Shot{unboardedShots.length === 1 ? '' : 's'}
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() =>
                  setStudioPanel({
                    panel_number: 1,
                    shot_number_label: '1A',
                    scene_number_label: '1',
                    title: 'Opening Beat',
                    duration_sec: 3.0,
                  })
                }
              >
                <Brush className="w-3.5 h-3.5" /> Sketch First Panel
              </Button>
            </div>
          }
        />
      ) : filteredPanels.length === 0 ? (
        <Panel className="p-8 text-center text-xs text-[var(--text-muted)]">
          No panels match the active search or filters.
        </Panel>
      ) : viewMode === 'horizontal' ? (
        <DragDropProvider
          onDragEnd={(event) => {
            if (event.canceled || isFiltered) return;
            const nextOrder = move(panels, event);
            if (nextOrder !== panels) commitReorder(nextOrder);
          }}
        >
          <div className="flex gap-4 overflow-x-auto pb-4">
            {filteredPanels.map((p) => (
              <div key={p.id} className="w-80 shrink-0">
                <SortablePanelCard
                  project={project}
                  panel={p}
                  index={panels.findIndex((x) => x.id === p.id)}
                  totalCount={panels.length}
                  canDrag={!isFiltered}
                  onMoveDelta={handleMoveDelta}
                  onOpenSketch={(pl) => setStudioPanel(pl)}
                  onUploadFile={handleUploadArtwork}
                  onOpenMindPicker={openMindPicker}
                  onPresentAt={() => setPresentIdx(panels.findIndex((x) => x.id === p.id))}
                  onDuplicate={handleDuplicate}
                  onPromoteToShot={handlePromoteToShot}
                  onJumpToShotList={() => onNavigate?.('shot-list')}
                  onDelete={handleDelete}
                />
              </div>
            ))}
          </div>
        </DragDropProvider>
      ) : viewMode === 'scene' ? (
        <div className="space-y-4">
          {scenes.map((sc) => {
            const scPanels = filteredPanels.filter(
              (p) => p.scene_id === sc.id || p.scene_number_label === String(sc.scene_number)
            );
            return (
              <Panel key={sc.id} className="p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                  <span className="font-screenplay text-sm font-bold">
                    {sc.scene_number}. {sc.scene_title || sc.slugline} ({scPanels.length} panels)
                  </span>
                </div>
                {scPanels.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No storyboard panels in this scene yet.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {scPanels.map((p) => (
                      <SortablePanelCard
                        key={p.id}
                        project={project}
                        panel={p}
                        index={panels.findIndex((x) => x.id === p.id)}
                        totalCount={panels.length}
                        canDrag={false}
                        onMoveDelta={handleMoveDelta}
                        onOpenSketch={(pl) => setStudioPanel(pl)}
                        onUploadFile={handleUploadArtwork}
                        onOpenMindPicker={openMindPicker}
                        onPresentAt={() => setPresentIdx(panels.findIndex((x) => x.id === p.id))}
                        onDuplicate={handleDuplicate}
                        onPromoteToShot={handlePromoteToShot}
                        onJumpToShotList={() => onNavigate?.('shot-list')}
                        onDelete={handleDelete}
                      />
                    ))}
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      ) : (
        <DragDropProvider
          onDragEnd={(event) => {
            if (event.canceled || isFiltered) return;
            const nextOrder = move(panels, event);
            if (nextOrder !== panels) commitReorder(nextOrder);
          }}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredPanels.map((p) => {
              const realIdx = panels.findIndex((x) => x.id === p.id);
              return (
                <SortablePanelCard
                  key={p.id}
                  project={project}
                  panel={p}
                  index={realIdx}
                  totalCount={panels.length}
                  canDrag={!isFiltered}
                  onMoveDelta={handleMoveDelta}
                  onOpenSketch={(pl) => setStudioPanel(pl)}
                  onUploadFile={handleUploadArtwork}
                  onOpenMindPicker={openMindPicker}
                  onPresentAt={() => setPresentIdx(realIdx)}
                  onDuplicate={handleDuplicate}
                  onPromoteToShot={handlePromoteToShot}
                  onJumpToShotList={() => onNavigate?.('shot-list')}
                  onDelete={handleDelete}
                />
              );
            })}
          </div>
        </DragDropProvider>
      )}

      {/* Frame-Locked Sketch Studio */}
      {studioPanel && (
        <StoryboardSketchStudio
          project={project}
          panel={studioPanel}
          allPanels={panels}
          shots={shots}
          onClose={() => setStudioPanel(null)}
          onSaved={async (saved, advanceNext) => {
            await loadAll();
            if (advanceNext) {
              const cur = panels.findIndex((x) => x.id === saved.id);
              if (cur >= 0 && cur + 1 < panels.length) {
                setStudioPanel(panels[cur + 1]);
                return;
              }
            }
            setStudioPanel(null);
          }}
        />
      )}

      {/* Fullscreen Timed Animatic Player */}
      {presentIdx !== null && panels.length > 0 && (
        <StoryboardAnimaticPlayer
          project={project}
          panels={panels}
          initialIndex={presentIdx}
          onClose={() => setPresentIdx(null)}
          onPanelUpdated={(upd) => {
            setPanels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
          }}
        />
      )}

      {/* Quick Card Mind Studio Import Modal */}
      {mindImportTarget && createPortal(
        <div className="fixed inset-0 z-[120] bg-black/75 flex items-center justify-center p-4">
          <Panel className="w-full max-w-lg p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h4 className="text-sm font-semibold">Import Mind Sketch to P{mindImportTarget.panel_number}</h4>
              <button type="button" onClick={() => setMindImportTarget(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {mindSketches.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                No Excalidraw SketchNodes saved in Mind Studio for this slate yet.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 max-h-80 overflow-y-auto">
                {mindSketches.map((sk) => (
                  <div key={sk.id} className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2">
                    <img src={sk.preview_data_url} alt={sk.title} className="w-full h-24 object-contain bg-white/5 rounded" />
                    <div className="text-xs font-medium truncate">{sk.title}</div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="gold"
                        onClick={async () => {
                          await apiFetch(`/api/storyboards/${project.id}/panels/${mindImportTarget.id}/sketch`, {
                            method: 'POST',
                            body: JSON.stringify({ reference_data_url: sk.preview_data_url, reference_opacity: 0.45 }),
                          });
                          setMindImportTarget(null);
                          toast.success('Imported Mind Sketch as underlay');
                          loadAll();
                        }}
                      >
                        Underlay
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          await apiFetch(`/api/storyboards/${project.id}/panels/${mindImportTarget.id}/sketch`, {
                            method: 'POST',
                            body: JSON.stringify({ sketch_data_url: sk.preview_data_url }),
                          });
                          setMindImportTarget(null);
                          toast.success('Imported Mind Sketch as frame');
                          loadAll();
                        }}
                      >
                        Frame
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>,
        document.body
      )}
    </div>
  );
};
