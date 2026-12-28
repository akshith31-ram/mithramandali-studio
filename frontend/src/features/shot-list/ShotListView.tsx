import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import { toast } from 'sonner';
import {
  Camera,
  ChevronDown,
  Clapperboard,
  Download,
  Filter,
  LayoutGrid,
  List,
  Plus,
  Rows,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useProjectWorkspace } from '@/lib/googleWorkspace';
import {
  AudioMarkerItem,
  CharacterItem,
  ModuleId,
  Project,
  SceneItem,
  ShotItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, Input, Panel, Select } from '@/components/ui/primitives';
import { AnimatedSegmentedTabs } from '@/components/ui/AnimatedSegmentedTabs';
import { EmptyState } from '@/components/shared/StudioChrome';
import { ShotContactSheetView } from './ShotContactSheetView';
import { ShotCoverageStripView } from './ShotCoverageStripView';
import { ShotInspectorDrawer } from './ShotInspectorDrawer';
import { GroupByMode, ShotSceneGroupsView } from './ShotSceneGroupsView';
import { ShotTableView } from './ShotTableView';
import { ShotsSheetsSyncBar } from './ShotsSheetsSyncBar';
import {
  formatMsTimecode,
  parseTimecodeMs,
  PRIORITY_OPTIONS,
  safeJsonParseArray,
  SHOT_STATUS_CYCLE,
  ShotTakeEntry,
} from './shotListUtils';

interface Props {
  project: Project | null;
  onNavigate: (m: ModuleId) => void;
  onGoProjects: () => void;
}

interface AiSuggestedShot {
  shot_code: string;
  title: string;
  shot_size: string;
  camera_angle: string;
  movement: string;
  lens_mm: string;
  est_seconds: number;
  lighting_hint: string;
  vfx_hint: string;
  rationale: string;
}

export const ShotListView: React.FC<Props> = ({ project, onNavigate, onGoProjects }) => {
  const [shots, setShots] = useState<ShotItem[]>([]);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [chars, setChars] = useState<CharacterItem[]>([]);
  const [locations, setLocations] = useState<WorldItem[]>([]);
  const [markers, setMarkers] = useState<AudioMarkerItem[]>([]);

  const [viewMode, setViewMode] = useState<'table' | 'cards' | 'scene' | 'timeline'>('table');
  const [groupBy, setGroupBy] = useState<GroupByMode>('scene');
  const [onSetMode, setOnSetMode] = useState(false);

  // Search & Facets
  const [searchQuery, setSearchQuery] = useState('');
  const [filterScene, setFilterScene] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterChar, setFilterChar] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterLocation, setFilterLocation] = useState('');
  const [filterVfxOnly, setFilterVfxOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'order' | 'timing' | 'lens' | 'status' | 'priority'>('order');
  const [showFiltersPopover, setShowFiltersPopover] = useState(false);

  // Drawer, Modals & Menus
  const [editingShot, setEditingShot] = useState<Partial<ShotItem> | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [renumberPromptIds, setRenumberPromptIds] = useState<string[] | null>(null);
  const [thumbPreview, setThumbPreview] = useState<{ url: string; title: string } | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [bulkStatus, setBulkStatus] = useState('Ready');
  const [bulkSetup, setBulkSetup] = useState('');

  // AI Coverage Modal
  const [aiModalScene, setAiModalScene] = useState<SceneItem | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessage, setAiMessage] = useState('');
  const [aiSuggestions, setAiSuggestions] = useState<AiSuggestedShot[]>([]);
  const [aiSelectedIdx, setAiSelectedIdx] = useState<number[]>([]);

  const { workspace, reload: reloadWorkspace } = useProjectWorkspace(project?.id);

  const loadAll = useCallback(async () => {
    if (!project) return;
    try {
      const [shList, scList, cList, wList, audio] = await Promise.all([
        apiFetch<ShotItem[]>(`/api/projects/${project.id}/shots`),
        apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
        apiFetch<CharacterItem[]>(`/api/projects/${project.id}/characters`),
        apiFetch<WorldItem[]>(`/api/projects/${project.id}/world`),
        apiFetch<{ markers: AudioMarkerItem[] }>(`/api/projects/${project.id}/audio`),
      ]);
      setShots(shList);
      setScenes(scList);
      setChars(cList);
      setLocations(wList.filter((w) => w.item_type === 'Location'));
      setMarkers(audio.markers);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load Shot List.');
    }
  }, [project?.id]);

  useEffect(() => {
    setSelectedIds([]);
    setRenumberPromptIds(null);
    loadAll();
  }, [project?.id, loadAll]);

  // Filtering + Fuzzy Search + Sort
  const filteredShots = useMemo(() => {
    let base = shots.filter(
      (s) =>
        (!filterScene || s.scene_id === filterScene) &&
        (!filterStatus || s.status === filterStatus) &&
        (!filterChar ||
          s.character_id === filterChar ||
          s.character_name.toLowerCase().includes(filterChar.toLowerCase()) ||
          (s.character_names || []).some((n) => n.toLowerCase().includes(filterChar.toLowerCase()))) &&
        (!filterPriority || s.priority === filterPriority) &&
        (!filterLocation ||
          s.location_id === filterLocation ||
          s.location_name.toLowerCase().includes(filterLocation.toLowerCase())) &&
        (!filterVfxOnly || s.vfx_required)
    );

    if (searchQuery.trim()) {
      const fuse = new Fuse(base, {
        keys: [
          'shot_code',
          'shot_number',
          'title',
          'action',
          'lens_info',
          'lighting',
          'vfx_notes',
          'character_name',
          'location_name',
          'setup_group',
        ],
        threshold: 0.35,
      });
      base = fuse.search(searchQuery.trim()).map((r) => r.item);
    }

    return [...base].sort((a, b) => {
      if (sortBy === 'timing') return parseTimecodeMs(a.start_timestamp) - parseTimecodeMs(b.start_timestamp);
      if (sortBy === 'lens') {
        const la = parseInt((a.lens_info || '35').replace(/\D/g, ''), 10) || 35;
        const lb = parseInt((b.lens_info || '35').replace(/\D/g, ''), 10) || 35;
        return la - lb;
      }
      if (sortBy === 'status') return a.status.localeCompare(b.status);
      if (sortBy === 'priority') return a.priority.localeCompare(b.priority);
      return a.sort_order - b.sort_order;
    });
  }, [
    shots,
    filterScene,
    filterStatus,
    filterChar,
    filterPriority,
    filterLocation,
    filterVfxOnly,
    searchQuery,
    sortBy,
  ]);

  const activeFilterCount =
    (filterScene ? 1 : 0) +
    (filterStatus ? 1 : 0) +
    (filterChar ? 1 : 0) +
    (filterPriority ? 1 : 0) +
    (filterLocation ? 1 : 0) +
    (filterVfxOnly ? 1 : 0);

  // Coverage Metrics
  const metrics = useMemo(() => {
    const total = shots.length;
    const completed = shots.filter((s) => ['shot', 'approved'].includes((s.status || '').toLowerCase())).length;
    const vfxCount = shots.filter((s) => s.vfx_required).length;
    const setups = new Set(shots.map((s) => s.setup_group).filter(Boolean)).size;
    const totalShotSec = shots.reduce((acc, s) => acc + (s.estimated_duration_sec || 0), 0);
    const totalSceneBudgetSec = scenes.reduce((acc, sc) => acc + (sc.estimated_duration_sec || 0), 0);
    return { total, completed, vfxCount, setups, totalShotSec, totalSceneBudgetSec };
  }, [shots, scenes]);

  if (!project) {
    return (
      <EmptyState
        icon={<Camera className="w-5 h-5" />}
        title="No Active Project Selected"
        description="Open a project slate to design camera setups, lenses, lighting, VFX plates, and on-set takes."
        action={
          <Button variant="primary" onClick={onGoProjects}>
            Open Slates
          </Button>
        }
      />
    );
  }

  const maybeAutoPushSheets = async () => {
    if (workspace?.connected && workspace.shots_sheet?.auto_sync) {
      try {
        await apiFetch(`/api/google/projects/${project.id}/shots/push`, { method: 'POST' });
      } catch {
        // non-blocking
      }
    }
    reloadWorkspace();
  };

  const openNewShot = (sceneIdOverride?: string | null) => {
    const sc = sceneIdOverride
      ? scenes.find((x) => x.id === sceneIdOverride) || scenes[0]
      : scenes[0];
    const scNum = sc ? String(sc.scene_number) : '1';
    const sameSceneCount = shots.filter((s) => s.scene_number_label === scNum).length;
    const nextCode = `${scNum}${String.fromCharCode(65 + (sameSceneCount % 26))}`;
    setEditingShot({
      scene_id: sc?.id || null,
      scene_number_label: scNum,
      shot_code: nextCode,
      shot_number: nextCode,
      title: '',
      shot_size: 'Medium shot',
      camera_angle: 'Eye-level',
      camera_movement: 'Static shot',
      lens_info: '35mm',
      fps: 24,
      aspect_ratio: project.aspect_ratio || '16:9',
      camera_support: 'Tripod',
      lighting_mood: 'Natural',
      start_timestamp: '00:00.000',
      end_timestamp: '00:04.000',
      estimated_duration_sec: 4,
      priority: 'standard',
      status: 'Planned',
    });
  };

  const handleInlineUpdate = async (shotId: string, patch: Partial<ShotItem>) => {
    try {
      const updated = await apiFetch<ShotItem>(`/api/shots/${shotId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setShots((prev) => prev.map((s) => (s.id === shotId ? updated : s)));
      await maybeAutoPushSheets();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update shot.');
    }
  };

  const handleQuickTake = async (sh: ShotItem, takeStatus: 'ok' | 'circle') => {
    const currentTakes = safeJsonParseArray<ShotTakeEntry>(sh.takes_json);
    const next: ShotTakeEntry = {
      take_num: currentTakes.length + 1,
      status: takeStatus,
      notes: '',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    const nextJson = JSON.stringify([...currentTakes, next]);
    await handleInlineUpdate(sh.id, { takes_json: nextJson });
    toast.success(`Shot ${sh.shot_code || sh.shot_number} • Take ${next.take_num} logged.`);
  };

  const handleDuplicateShot = async (shotId: string) => {
    try {
      const cloned = await apiFetch<ShotItem>(`/api/shots/${project.id}/shots/${shotId}/duplicate`, {
        method: 'POST',
      });
      setShots((prev) => [...prev, cloned]);
      toast.success(`Duplicated into Shot ${cloned.shot_code || cloned.shot_number}`);
      await maybeAutoPushSheets();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Duplicate failed.');
    }
  };

  const handleDeleteShot = async (sh: ShotItem) => {
    try {
      await apiFetch(`/api/shots/${sh.id}`, { method: 'DELETE' });
      setShots((prev) => prev.filter((item) => item.id !== sh.id));
      setSelectedIds((prev) => prev.filter((id) => id !== sh.id));
      toast.success(`Removed Shot ${sh.shot_code || sh.shot_number}`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await apiFetch(`/api/projects/${project.id}/shots`, {
                method: 'POST',
                body: JSON.stringify({
                  scene_id: sh.scene_id,
                  shot_number: sh.shot_number,
                  shot_code: sh.shot_code,
                  scene_number_label: sh.scene_number_label,
                  title: sh.title,
                  shot_size: sh.shot_size,
                  camera_angle: sh.camera_angle,
                  camera_movement: sh.camera_movement,
                  lens_info: sh.lens_info,
                  lighting: sh.lighting,
                  vfx_required: sh.vfx_required,
                  vfx_notes: sh.vfx_notes,
                  audio_cue_note: sh.audio_cue_note,
                  priority: sh.priority,
                  status: sh.status,
                  notes: sh.notes,
                }),
              });
              loadAll();
            } catch {
              toast.error('Could not undo shot deletion.');
            }
          },
        },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleOpenStoryboard = async (shotId: string) => {
    try {
      await apiFetch(`/api/shots/${project.id}/shots/${shotId}/ensure-storyboard`, {
        method: 'POST',
      });
      onNavigate('storyboard');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to open Storyboard.');
    }
  };

  const handleReorderShots = async (orderedIds: string[], movedId?: string, newGroupKey?: string) => {
    const extra: Record<string, unknown> = {};
    if (movedId && newGroupKey) {
      extra.moved_shot_id = movedId;
      if (newGroupKey.startsWith('scene:')) {
        const sid = newGroupKey.slice('scene:'.length);
        extra.scene_id = sid === 'unlinked' ? '' : sid;
      } else if (newGroupKey.startsWith('setup:')) {
        extra.setup_group = newGroupKey.slice('setup:'.length);
      }
    }
    try {
      const res = await apiFetch<{ shots: ShotItem[] }>(`/api/shots/${project.id}/reorder`, {
        method: 'POST',
        body: JSON.stringify({ shot_ids: orderedIds, auto_renumber: false, ...extra }),
      });
      setShots(res.shots);
      setRenumberPromptIds(orderedIds);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Reorder failed.');
    }
  };

  const handleBulkAction = async (patch: Record<string, unknown>) => {
    if (selectedIds.length === 0) return;
    try {
      await apiFetch(`/api/shots/${project.id}/bulk`, {
        method: 'PATCH',
        body: JSON.stringify({ shot_ids: selectedIds, ...patch }),
      });
      toast.success(`Updated ${selectedIds.length} shot(s).`);
      setSelectedIds([]);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Bulk action failed.');
    }
  };

  const runAiBreakdown = async (scene: SceneItem) => {
    setAiModalScene(scene);
    setAiLoading(true);
    setAiMessage('');
    setAiSuggestions([]);
    setAiSelectedIdx([]);
    try {
      const res = await apiFetch<{
        ok: boolean;
        configured: boolean;
        shots: AiSuggestedShot[];
        message: string;
      }>(`/api/shots/${project.id}/ai-breakdown`, {
        method: 'POST',
        body: JSON.stringify({ scene_id: scene.id }),
      });
      setAiSuggestions(res.shots || []);
      setAiSelectedIdx((res.shots || []).map((_, i) => i));
      setAiMessage(res.message || '');
    } catch (err) {
      setAiMessage(err instanceof Error ? err.message : 'AI Coverage failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const addSelectedAiShots = async () => {
    if (!aiModalScene) return;
    const chosen = aiSuggestions.filter((_, i) => aiSelectedIdx.includes(i));
    for (const s of chosen) {
      await apiFetch(`/api/projects/${project.id}/shots`, {
        method: 'POST',
        body: JSON.stringify({
          scene_id: aiModalScene.id,
          scene_number_label: String(aiModalScene.scene_number),
          shot_code: s.shot_code || `${aiModalScene.scene_number}A`,
          shot_number: s.shot_code || `${aiModalScene.scene_number}A`,
          title: s.title,
          shot_size: s.shot_size || 'Medium shot',
          camera_angle: s.camera_angle || 'Eye-level',
          camera_movement: s.movement || 'Static shot',
          lens_info: s.lens_mm || '35mm',
          estimated_duration_sec: Math.max(1, s.est_seconds || 4),
          lighting: s.lighting_hint || '',
          vfx_required: Boolean(s.vfx_hint),
          vfx_notes: s.vfx_hint || '',
          notes: s.rationale || '',
        }),
      });
    }
    toast.success(`Added ${chosen.length} suggested shot(s).`);
    setAiModalScene(null);
    await loadAll();
  };

  const handleExport = (fmt: 'csv' | 'json' | 'print_html') => {
    setShowExportMenu(false);
    const url = `/api/shots/${project.id}/export?format=${fmt}${fmt !== 'print_html' ? '&download=true' : ''}`;
    if (fmt === 'print_html') {
      window.open(url, '_blank', 'noopener,noreferrer');
      toast.success('Opened Print-Ready On-Set Shot Sheet.');
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.title.replace(/\s+/g, '_')}_shots.${fmt}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success(`Downloading ${fmt.toUpperCase()} shot sheet...`);
  };

  return (
    <div className="space-y-3">
      {/* Fixed 2-Row Zero-Jump Header */}
      <div className="flex flex-col gap-2.5 border-b border-[var(--border-subtle)] pb-2.5">
        {/* Row 1: Identity Strip */}
        <div className="min-h-[36px] flex items-center justify-between gap-3 flex-nowrap">
          <div className="min-w-0 flex items-baseline gap-2.5">
            <h1 className="font-['Space_Grotesk',sans-serif] text-lg font-bold tracking-tight text-[var(--text-primary)] truncate">
              Shot List — {project.title}
            </h1>
            <span className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--mandali-gold)]">
              Cinematography &amp; Framing
            </span>
          </div>
          <div className="shrink-0 flex items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => openNewShot()}>
              <Plus className="h-3.5 w-3.5" />
              Add Shot
            </Button>
          </div>
        </div>

        {/* Row 2: Toolbar Strip — View switcher left-pinned; shared & toggle actions right-pinned */}
        <div className="min-h-[38px] flex items-center justify-between gap-2 flex-nowrap">
          <div className="shrink-0">
            <AnimatedSegmentedTabs
              groupId="shot-list-view-mode"
              value={viewMode}
              onChange={setViewMode}
              items={[
                { id: 'table', label: 'Table', icon: <Table2 className="h-3.5 w-3.5" /> },
                { id: 'cards', label: 'Cards', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
                { id: 'scene', label: 'By Scene', icon: <List className="h-3.5 w-3.5" /> },
                { id: 'timeline', label: 'Timeline', icon: <Rows className="h-3.5 w-3.5" /> },
              ]}
            />
          </div>

          <div className="shrink-0 flex items-center gap-1.5 flex-nowrap">
            <ShotsSheetsSyncBar
              compact
              projectId={project.id}
              projectTitle={project.title}
              workspace={workspace}
              onWorkspaceUpdated={reloadWorkspace}
              onPulledIntoLocal={loadAll}
            />

            <Button
              size="sm"
              variant={onSetMode ? 'primary' : 'secondary'}
              onClick={() => setOnSetMode((v) => !v)}
              title="Larger on-set tap targets & quick take logger"
            >
              <Clapperboard className="h-3.5 w-3.5" />
              On-Set
            </Button>

            {scenes.length > 0 && (
              <Button size="sm" variant="secondary" onClick={() => runAiBreakdown(scenes[0])}>
                <Wand2 className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
                AI Coverage
              </Button>
            )}

            <div className="relative">
              <Button size="sm" variant="secondary" onClick={() => setShowExportMenu((v) => !v)}>
                <Download className="h-3.5 w-3.5" />
                Export
                <ChevronDown className="h-3 w-3" />
              </Button>
              {showExportMenu && (
                <div className="absolute right-0 top-9 z-40 w-52 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 shadow-xl">
                  <button
                    type="button"
                    onClick={() => handleExport('print_html')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Print Shot Sheet PDF</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">HTML</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('csv')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Shot List Spreadsheet</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.csv</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('json')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Complete Shot JSON</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.json</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Coverage & Gear Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span>
            Shots:{' '}
            <strong className="font-mono text-[var(--mandali-gold)]">
              {metrics.completed} / {metrics.total}
            </strong>{' '}
            shot
          </span>
          <span>
            Coverage:{' '}
            <strong className="font-mono text-[var(--text-primary)]">
              {metrics.totalShotSec}s
            </strong>
            {metrics.totalSceneBudgetSec > 0 && (
              <span className="text-[var(--text-muted)]"> / {metrics.totalSceneBudgetSec}s scene budget</span>
            )}
          </span>
          <span>
            Setups: <strong className="font-mono">{metrics.setups}</strong>
          </span>
          <span>
            VFX Plates: <strong className="font-mono text-amber-300">{metrics.vfxCount}</strong>
          </span>
        </div>
      </div>

      {/* Unified Fuse Search + Compact Facet Bar */}
      <Panel className="flex flex-wrap items-center gap-2 p-2.5">
        <div className="relative min-w-[210px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Fuzzy search shot code, title, lens, lighting, VFX, character..."
            className="h-8 pl-8 text-xs"
          />
        </div>

        <div className="w-36 shrink-0">
          <Select value={filterScene} onChange={(e) => setFilterScene(e.target.value)} className="h-8 text-xs" aria-label="Filter by Scene">
            <option value="">All Scenes</option>
            {scenes.map((s) => (
              <option key={s.id} value={s.id}>
                Sc {s.scene_number}: {s.scene_title || s.slugline}
              </option>
            ))}
          </Select>
        </div>

        <div className="w-32 shrink-0">
          <Select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="h-8 text-xs" aria-label="Filter by Status">
            <option value="">All Statuses</option>
            {SHOT_STATUS_CYCLE.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>
        </div>

        <button
          type="button"
          onClick={() => setFilterVfxOnly((v) => !v)}
          className={`inline-flex h-8 items-center gap-1 rounded-[5px] border px-2.5 text-xs font-medium transition-colors ${
            filterVfxOnly
              ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
          }`}
        >
          <Sparkles className="h-3 w-3" />
          VFX Only
        </button>

        <div className="relative">
          <Button size="sm" variant="secondary" onClick={() => setShowFiltersPopover((v) => !v)}>
            <Filter className="h-3.5 w-3.5" />
            More{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
          {showFiltersPopover && (
            <div className="absolute right-0 top-9 z-40 w-64 space-y-2.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 shadow-xl">
              <Select value={filterChar} onChange={(e) => setFilterChar(e.target.value)} className="h-8 text-xs">
                <option value="">All Characters</option>
                {chars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select value={filterLocation} onChange={(e) => setFilterLocation(e.target.value)} className="h-8 text-xs">
                <option value="">All Locations</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
              <Select value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)} className="h-8 text-xs">
                <option value="">All Priorities</option>
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>

        {viewMode === 'scene' && (
          <div className="w-36 shrink-0">
            <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupByMode)} className="h-8 text-xs" aria-label="Group By">
              <option value="scene">Group: Scene</option>
              <option value="setup">Group: Lighting Setup</option>
              <option value="day">Group: Shoot Day</option>
            </Select>
          </div>
        )}

        <div className="w-36 shrink-0">
          <Select value={sortBy} onChange={(e) => setSortBy(e.target.value as never)} className="h-8 text-xs" aria-label="Sort Shots">
            <option value="order">Sort: Story Order</option>
            <option value="timing">Sort: Timing</option>
            <option value="lens">Sort: Focal Length</option>
            <option value="status">Sort: Status</option>
            <option value="priority">Sort: Priority</option>
          </Select>
        </div>

        {(activeFilterCount > 0 || searchQuery.trim()) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSearchQuery('');
              setFilterScene('');
              setFilterStatus('');
              setFilterChar('');
              setFilterLocation('');
              setFilterPriority('');
              setFilterVfxOnly(false);
            }}
          >
            <X className="h-3.5 w-3.5" />
            Clear
          </Button>
        )}
      </Panel>

      {/* Auto-Renumber Prompt after drag reorder */}
      {renumberPromptIds && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)] px-3 py-2 text-xs">
          <span>Shots reordered. Auto-renumber scene shot codes sequentially (1A, 1B, 1C…)?</span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="gold"
              onClick={async () => {
                const res = await apiFetch<{ shots: ShotItem[] }>(`/api/shots/${project.id}/reorder`, {
                  method: 'POST',
                  body: JSON.stringify({ shot_ids: renumberPromptIds, auto_renumber: true }),
                });
                setShots(res.shots);
                setRenumberPromptIds(null);
                toast.success('Renumbered scene shot codes cleanly.');
              }}
            >
              Auto-Renumber
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRenumberPromptIds(null)}>
              Keep Current Codes
            </Button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {filteredShots.length === 0 ? (
        <EmptyState
          icon={<Camera className="w-5 h-5" />}
          title={shots.length === 0 ? 'No Shots Defined Yet' : 'No Matching Shots'}
          description={
            shots.length === 0
              ? 'Add shots linked to your screenplay scenes, lenses, lighting setups, and audio cues.'
              : 'Try clearing filters or searching another lens, character, or shot code.'
          }
          action={
            shots.length === 0 ? (
              <Button variant="primary" onClick={() => openNewShot()}>
                <Plus className="w-4 h-4" /> Create First Shot
              </Button>
            ) : undefined
          }
        />
      ) : viewMode === 'table' ? (
        <ShotTableView
          projectId={project.id}
          shots={filteredShots}
          selectedIds={selectedIds}
          onToggleSelect={(id) =>
            setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
          }
          onToggleSelectAll={() =>
            setSelectedIds((prev) =>
              prev.length === filteredShots.length ? [] : filteredShots.map((s) => s.id)
            )
          }
          workspace={workspace}
          onSetMode={onSetMode}
          onPreviewThumb={(url, title) => setThumbPreview({ url, title })}
          onInlineUpdate={handleInlineUpdate}
          onQuickTake={handleQuickTake}
          onOpenStoryboard={handleOpenStoryboard}
          onEditShot={(sh) => setEditingShot(sh)}
          onDuplicateShot={handleDuplicateShot}
          onDeleteShot={handleDeleteShot}
          onReorderShots={(ids) => handleReorderShots(ids)}
        />
      ) : viewMode === 'cards' ? (
        <ShotContactSheetView
          shots={filteredShots}
          onSetMode={onSetMode}
          onPreviewThumb={(url, title) => setThumbPreview({ url, title })}
          onInlineUpdate={handleInlineUpdate}
          onQuickTake={handleQuickTake}
          onOpenStoryboard={handleOpenStoryboard}
          onEditShot={(sh) => setEditingShot(sh)}
          onDuplicateShot={handleDuplicateShot}
          onDeleteShot={handleDeleteShot}
        />
      ) : viewMode === 'scene' ? (
        <ShotSceneGroupsView
          shots={filteredShots}
          scenes={scenes}
          groupBy={groupBy}
          onAddShotToScene={(sid) => openNewShot(sid)}
          onAiSuggestForScene={runAiBreakdown}
          onEditShot={(sh) => setEditingShot(sh)}
          onDuplicateShot={handleDuplicateShot}
          onOpenStoryboard={handleOpenStoryboard}
          onInlineUpdate={handleInlineUpdate}
          onPersistGroupReorder={handleReorderShots}
        />
      ) : (
        <ShotCoverageStripView
          shots={filteredShots}
          scenes={scenes}
          onAdjustDuration={async (sh, delta) => {
            const nextDur = Math.max(1, (sh.estimated_duration_sec || 4) + delta);
            const sMs = parseTimecodeMs(sh.start_timestamp);
            await handleInlineUpdate(sh.id, {
              estimated_duration_sec: nextDur,
              end_timestamp: formatMsTimecode(sMs + nextDur * 1000),
            });
          }}
          onEditShot={(sh) => setEditingShot(sh)}
          onNavigate={onNavigate}
        />
      )}

      {/* Floating Bulk Action Bar */}
      {selectedIds.length >= 2 && (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-[8px] border border-[var(--mandali-gold)] bg-[var(--bg-elevated)] px-4 py-2.5 shadow-2xl">
          <Badge tone="gold">{selectedIds.length} selected</Badge>
          <div className="w-28">
            <Select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)} className="h-7 text-xs">
              {SHOT_STATUS_CYCLE.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </Select>
          </div>
          <Button size="sm" variant="secondary" onClick={() => handleBulkAction({ status: bulkStatus })}>
            Set Status
          </Button>
          <Input
            value={bulkSetup}
            onChange={(e) => setBulkSetup(e.target.value)}
            placeholder="Setup Group..."
            className="h-7 w-28 text-xs"
          />
          <Button
            size="sm"
            variant="secondary"
            disabled={!bulkSetup.trim()}
            onClick={() => handleBulkAction({ setup_group: bulkSetup.trim() })}
          >
            Assign Setup
          </Button>
          <Button size="sm" variant="danger" onClick={() => handleBulkAction({ delete: true })}>
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </Button>
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Clear
          </button>
        </div>
      )}

      {/* Slide-Over Shot Inspector Drawer */}
      <ShotInspectorDrawer
        open={Boolean(editingShot)}
        project={project}
        shot={editingShot}
        scenes={scenes}
        characters={chars}
        locations={locations}
        markers={markers}
        onClose={() => setEditingShot(null)}
        onSaved={async () => {
          await loadAll();
          await maybeAutoPushSheets();
        }}
        onOpenStoryboard={handleOpenStoryboard}
      />

      {/* Thumbnail Enlarge Lightbox */}
      {thumbPreview && (
        <div
          onClick={() => setThumbPreview(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
        >
          <div className="max-w-3xl space-y-2 text-center" onClick={(e) => e.stopPropagation()}>
            <img
              src={thumbPreview.url}
              alt={thumbPreview.title}
              className="max-h-[78vh] rounded-[6px] border border-[var(--border-subtle)] bg-black object-contain"
            />
            <p className="text-xs font-medium text-[var(--text-primary)]">{thumbPreview.title}</p>
          </div>
        </div>
      )}

      {/* AI Coverage Breakdown Modal */}
      {aiModalScene && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <Panel className="w-full max-w-2xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
              <div>
                <h3 className="text-sm font-semibold text-[var(--mandali-gold)]">
                  AI Shot Coverage — Scene {aiModalScene.scene_number}
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">{aiModalScene.slugline}</p>
              </div>
              <button type="button" onClick={() => setAiModalScene(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            {aiLoading ? (
              <p className="py-8 text-center text-xs text-[var(--text-secondary)]">
                Analyzing scene action &amp; dialogue beats for coverage suggestions...
              </p>
            ) : aiSuggestions.length === 0 ? (
              <div className="rounded bg-[var(--bg-canvas)] p-4 text-xs text-[var(--text-secondary)]">
                {aiMessage || 'No coverage suggestions returned.'}
              </div>
            ) : (
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {aiSuggestions.map((s, idx) => (
                  <label
                    key={`${s.shot_code}-${idx}`}
                    className="flex cursor-pointer items-start gap-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={aiSelectedIdx.includes(idx)}
                      onChange={(e) =>
                        setAiSelectedIdx((prev) =>
                          e.target.checked ? [...prev, idx] : prev.filter((x) => x !== idx)
                        )
                      }
                      className="mt-1 accent-[var(--mandali-gold)]"
                    />
                    <div className="flex-1">
                      <div className="font-semibold text-[var(--text-primary)]">
                        {s.shot_code} • {s.title} ({s.shot_size} / {s.lens_mm})
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {s.camera_angle} • {s.movement} • {s.est_seconds}s
                        {s.lighting_hint ? ` • ${s.lighting_hint}` : ''}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="ghost" onClick={() => setAiModalScene(null)}>
                Close
              </Button>
              {aiSuggestions.length > 0 && (
                <Button size="sm" variant="gold" disabled={aiSelectedIdx.length === 0} onClick={addSelectedAiShots}>
                  Add Selected Shots ({aiSelectedIdx.length})
                </Button>
              )}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
