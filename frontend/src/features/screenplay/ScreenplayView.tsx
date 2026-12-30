import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import { toast } from 'sonner';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  Copy,
  FileCode2,
  FileText,
  GripVertical,
  History,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Replace,
  Send,
  Sun,
  Trash2,
  Upload,
  Users,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { EditView } from '@/screenplay/EditView';
import { ExpandableTabs } from '@/components/ui/ExpandableTabs';
import { ExportMenu } from '@/screenplay/ExportMenu';
import { PasteOutlineDialog } from '@/screenplay/PasteOutlineDialog';
import { RehearseOverlay } from '@/screenplay/RehearseOverlay';
import { SceneFxStrip } from '@/screenplay/SceneFxStrip';
import { ShootView } from '@/screenplay/ShootView';
import { DEFAULT_SPEAKING_RATE } from '@/screenplay/timecode';
import { useBeats } from '@/screenplay/useBeats';
import { useFxCues } from '@/screenplay/useFxCues';
import { exportFountainWithFx, importFountainWithFx } from '@/utils/screenplayFountainBridge';
import { parseScreenplayLines } from '@/utils/screenplayLineParser';
import { addProjectPart, loadProjectParts, ProjectPart } from '@/lib/projectParts';
import { apiFetch } from '@/lib/api';
import { useProjectWorkspace } from '@/lib/googleWorkspace';
import {
  BeatBoardData,
  BeatItem,
  CharacterItem,
  CharacterTrackerRow,
  ModuleId,
  Project,
  SaveState,
  SceneElementItem,
  SceneItem,
  ShotItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select } from '@/components/ui/primitives';
import { ConfirmDialog, EmptyState } from '@/components/shared/StudioChrome';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { DriveFilePickerModal } from '@/components/shared/DriveFilePickerModal';
import { ScreenplayDocsSyncBar } from './ScreenplayDocsSyncBar';
import { AvScriptPanel } from '@/components/screenplay/AvScriptPanel';
import { ScreenplayEditorCanvas } from './ScreenplayEditorCanvas';
import { ScreenplayInspectorDrawer } from './ScreenplayInspectorDrawer';
import { SearchRenameModal, SnapshotsModal, TableReadBar } from './ScreenplayModals';
import {
  computeLocalScriptMetrics,
  formatElementCharacterCue,
  formatSecShort,
  hasTeluguChars,
  parseSluglineParts,
  pluralizeCues,
} from './screenplayUtils';

interface Props {
  project: Project | null;
  onSaveState: (s: SaveState) => void;
  onGoProjects: () => void;
  onNavigate?: (m: ModuleId) => void;
}

const INT_EXT_CHOICES = ['INT.', 'EXT.', 'INT./EXT.'] as const;
const TIME_CHOICES = ['DAY', 'NIGHT', 'DAWN', 'DUSK', 'LATER', 'CONTINUOUS'] as const;

function sceneStatusDot(status: string): string {
  const low = (status || '').toLowerCase();
  if (low === 'locked' || low === 'ready for shoot') return 'bg-[var(--status-success)]';
  if (low === 'revised') return 'bg-[var(--mandali-gold)]';
  return 'bg-[var(--text-muted)]';
}

const SortableOutlineCard: React.FC<{
  scene: SceneItem;
  index: number;
  active: boolean;
  onSelect: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}> = ({ scene, index, active, onSelect, onDuplicate, onDelete }) => {
  const { ref, handleRef, isDragging } = useSortable({
    id: scene.id,
    index,
    type: 'scene',
    accept: 'scene',
    group: 'outline',
  });

  const pace = scene.script_pace_seconds ?? 0;
  const target = scene.beat_target_seconds ?? scene.estimated_duration_sec ?? 60;
  const [hovered, setHovered] = useState(false);

  return (
    <div
      ref={ref}
      onClick={onSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`relative p-2.5 rounded-[10px] border cursor-pointer transition-colors ${
        isDragging
          ? 'opacity-70 border-[var(--mandali-gold)] bg-[var(--bg-elevated)] shadow-lg'
          : active
          ? 'bg-[var(--bg-elevated)] border-[var(--mandali-gold)]'
          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
      }`}
    >
      {hovered && !isDragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none hidden lg:block absolute left-full top-0 ml-2.5 z-40 w-64 rounded-[12px] lg-modal p-3 space-y-1.5 text-left"
        >
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono-time text-[var(--mandali-gold-ink)]">
            <span>SCENE {scene.scene_number}</span>
            <span className="uppercase">{scene.status || 'Draft'}</span>
          </div>
          {scene.scene_title && (
            <div className="text-xs font-semibold text-[var(--text-primary)] font-telugu leading-relaxed">
              {scene.scene_title}
            </div>
          )}
          <div className="text-[11px] font-screenplay uppercase text-[var(--text-secondary)] break-words">
            {scene.slugline}
          </div>
          <div className="pt-1 border-t border-[var(--border-subtle)] flex items-center justify-between text-[10px] font-mono-time text-[var(--text-muted)]">
            <span>Pace ~{formatSecShort(pace)} / {formatSecShort(target)}</span>
            <span>{scene.linked_shots_count ?? 0} shots</span>
          </div>
        </div>
      )}
      <div className="flex items-start justify-between gap-1.5">
        <div className="flex items-start gap-1.5 min-w-0 flex-1">
          <button
            ref={handleRef}
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={`Reorder Scene ${scene.scene_number}`}
            className="mt-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing shrink-0"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>
          <div className="min-w-0 flex-1">
            {scene.scene_title && (
              <div className="text-[11px] font-medium text-[var(--mandali-gold-ink)] truncate font-telugu leading-relaxed">
                {scene.scene_title}
              </div>
            )}
            <div className="text-xs font-screenplay font-bold text-[var(--text-primary)] leading-snug break-words">
              {scene.scene_number}. {scene.slugline}
            </div>
          </div>
        </div>
        <StudioTooltip label={`Status: ${scene.status}`}>
          <span
            className={`w-2 h-2 rounded-full mt-1 shrink-0 ${sceneStatusDot(scene.status)}`}
            aria-label={`Status: ${scene.status}`}
          />
        </StudioTooltip>
      </div>

      <div className="flex items-center justify-between gap-1 mt-1.5 text-[10px]">
        <div className="flex items-center gap-1.5 font-mono-time text-[var(--text-muted)]">
          <span>~{formatSecShort(pace)} / {formatSecShort(target)}</span>
          {(scene.linked_shots_count ?? 0) > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[var(--mandali-gold-ink)]">
              <Camera className="w-2.5 h-2.5" /> {scene.linked_shots_count}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <StudioTooltip label="Duplicate scene">
            <button type="button" onClick={onDuplicate} aria-label="Duplicate Scene" className="studio-icon-btn p-0.5 hover:text-[var(--mandali-gold)] cursor-pointer">
              <Copy className="w-3 h-3" />
            </button>
          </StudioTooltip>
          <StudioTooltip label="Delete scene">
            <button type="button" onClick={onDelete} aria-label="Delete Scene" className="studio-icon-btn p-0.5 hover:text-[var(--status-danger)] cursor-pointer">
              <Trash2 className="w-3 h-3" />
            </button>
          </StudioTooltip>
        </div>
      </div>
    </div>
  );
};

export const ScreenplayView: React.FC<Props> = ({
  project,
  onSaveState,
  onGoProjects,
  onNavigate,
}) => {
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [screenplayMode, setScreenplayMode] = useState<'write' | 'shoot' | 'edit'>('write');
  const [viewMode, setViewMode] = useState<'scene' | 'full' | 'fountain' | 'av'>('scene');
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [pasteOutlineOpen, setPasteOutlineOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [charTrackerOpen, setCharTrackerOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [paperTheme, setPaperTheme] = useState<'dark' | 'light'>('dark');
  const [fountainNotesAsComments, setFountainNotesAsComments] = useState(true);
  const fountainFileInputRef = useRef<HTMLInputElement | null>(null);

  const [parts, setParts] = useState<ProjectPart[]>(() =>
    project?.id ? loadProjectParts(project.id) : [{ id: 'part-1', name: 'Part 1' }]
  );
  const [activePartId, setActivePartId] = useState<string>('part-1');
  const [speakingRate, setSpeakingRate] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('mm_speaking_rate'));
      return Number.isFinite(saved) && saved >= 0.8 && saved <= 5.0 ? saved : DEFAULT_SPEAKING_RATE;
    } catch {
      return DEFAULT_SPEAKING_RATE;
    }
  });

  useEffect(() => {
    if (!project?.id) return;
    const loaded = loadProjectParts(project.id);
    setParts(loaded);
    setActivePartId((prev) => (loaded.some((p) => p.id === prev) ? prev : loaded[0].id));
  }, [project?.id]);

  const dualBeats = useBeats(project?.id || '', activePartId, speakingRate);
  const fxState = useFxCues(project?.id);

  const handlePartSelectChange = (val: string) => {
    if (!project) return;
    if (val === '__add__') {
      const name = window.prompt('New part name (e.g., Part 2, Teaser):', `Part ${parts.length + 1}`);
      if (!name || !name.trim()) return;
      const next = addProjectPart(project.id, name.trim());
      setParts(next);
      setActivePartId(next[next.length - 1].id);
      toast.success(`Added ${name.trim()}`);
      return;
    }
    setActivePartId(val);
  };

  const handleSendSceneToBeats = async () => {
    if (!activeScene) return;
    const voText = (activeScene.elements || [])
      .filter((e) => e.element_type === 'dialogue')
      .map((e) => e.content || '')
      .join(' ')
      .trim();
    const visText = (activeScene.elements || [])
      .filter((e) => e.element_type === 'action')
      .map((e) => e.content || '')
      .join(' ')
      .trim();
    const created = await dualBeats.addBeat({
      scene_id: activeScene.id,
      section: activeScene.slugline || `SCENE ${activeScene.scene_number}`,
      visual: visText.slice(0, 500),
      vo: voText.slice(0, 500),
    });
    if (created) {
      toast.success(`Sent Sc ${activeScene.scene_number} to Edit beats.`);
      setScreenplayMode('edit');
    }
  };

  const [charsSummary, setCharsSummary] = useState<CharacterTrackerRow[]>([]);
  const [beats, setBeats] = useState<BeatItem[]>([]);
  const [beatOrderMismatch, setBeatOrderMismatch] = useState(false);
  const [locations, setLocations] = useState<WorldItem[]>([]);
  const [characters, setCharacters] = useState<CharacterItem[]>([]);
  const [shots, setShots] = useState<ShotItem[]>([]);

  // Live Save Indicator
  const [localSaveStatus, setLocalSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);

  // Modals & Popovers
  const [exportSceneNumbers, setExportSceneNumbers] = useState(true);
  const [exportStudioCues, setExportStudioCues] = useState(true);
  const [exportWatermark, setExportWatermark] = useState('');

  const [searchModal, setSearchModal] = useState<{ open: boolean; tab: 'replace' | 'rename'; oldName: string }>({
    open: false,
    tab: 'replace',
    oldName: '',
  });
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [tableReadOpen, setTableReadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SceneItem | null>(null);
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [calModalOpen, setCalModalOpen] = useState(false);
  const [calDate, setCalDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [calStartTime, setCalStartTime] = useState('09:00');
  const [calEndTime, setCalEndTime] = useState('13:00');
  const [calLocation, setCalLocation] = useState('');

  const { workspace, reload: reloadWorkspace } = useProjectWorkspace(project?.id);
  const autosaveRef = useRef<number | null>(null);
  const docAutoSyncRef = useRef<number | null>(null);
  const externalCueRef = useRef<((name: string) => void) | null>(null);

  // Outline drag state
  const outlineSnapshotRef = useRef<SceneItem[] | null>(null);
  const scenesRef = useRef<SceneItem[]>([]);

  const loadAll = useCallback(async () => {
    if (!project) return;
    const [scList, cs, bb, world, chars, shotList] = await Promise.all([
      apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
      apiFetch<CharacterTrackerRow[]>(`/api/projects/${project.id}/screenplay/characters-summary`),
      apiFetch<BeatBoardData>(`/api/projects/${project.id}/beat-board`),
      apiFetch<WorldItem[]>(`/api/projects/${project.id}/world`),
      apiFetch<CharacterItem[]>(`/api/projects/${project.id}/characters`),
      apiFetch<ShotItem[]>(`/api/projects/${project.id}/shots`),
    ]);
    setScenes(scList);
    scenesRef.current = scList;
    setCharsSummary(cs);
    setBeats(bb.beats || []);
    setBeatOrderMismatch(Boolean(bb.scene_order_mismatch));
    setLocations(world.filter((w) => w.item_type === 'Location'));
    setCharacters(chars);
    setShots(shotList);
    setActiveSceneId((prev) => {
      if (scList.length === 0) return null;
      if (prev && scList.some((s) => s.id === prev)) return prev;
      return scList[0].id;
    });
  }, [project]);

  useEffect(() => {
    setActiveSceneId(null);
    loadAll();
  }, [project?.id, loadAll]);

  const activeScene = scenes.find((s) => s.id === activeSceneId) || null;
  const activeSceneShots = useMemo(
    () => (activeScene ? shots.filter((sh) => sh.scene_id === activeScene.id) : []),
    [shots, activeScene]
  );

  const scriptMetrics = useMemo(() => computeLocalScriptMetrics(scenes), [scenes]);

  const availableCharacterNames = useMemo(() => {
    const names = new Set<string>();
    characters.forEach((c) => names.add(c.name.trim().toUpperCase()));
    charsSummary.forEach((r) => names.add(r.name.trim().toUpperCase()));
    return Array.from(names).filter(Boolean);
  }, [characters, charsSummary]);

  const triggerAutoPushDoc = useCallback(() => {
    reloadWorkspace();
    if (!project || !workspace?.connected || !workspace.screenplay_doc?.auto_sync) return;
    if (docAutoSyncRef.current) window.clearTimeout(docAutoSyncRef.current);
    docAutoSyncRef.current = window.setTimeout(async () => {
      try {
        await apiFetch(`/api/google/projects/${project.id}/screenplay/push`, { method: 'POST' });
        reloadWorkspace();
      } catch {
        // Offline-safe
      }
    }, 1800);
  }, [project, workspace?.connected, workspace?.screenplay_doc?.auto_sync, reloadWorkspace]);

  const saveElementsNow = useCallback(
    async (sceneId: string, nextEls: SceneElementItem[]) => {
      if (!project) return;
      setLocalSaveStatus('saving');
      onSaveState('saving');
      try {
        const updated = await apiFetch<SceneItem>(`/api/scenes/${sceneId}/elements`, {
          method: 'PUT',
          body: JSON.stringify(nextEls),
        });
        setScenes((prev) => {
          const next = prev.map((s) => (s.id === updated.id ? updated : s));
          scenesRef.current = next;
          return next;
        });
        const cs = await apiFetch<CharacterTrackerRow[]>(
          `/api/projects/${project.id}/screenplay/characters-summary`
        );
        setCharsSummary(cs);
        setLocalSaveStatus('saved');
        setLastSavedAt(new Date());
        onSaveState('saved');
        triggerAutoPushDoc();
      } catch {
        setLocalSaveStatus('error');
        onSaveState('error');
      }
    },
    [project, onSaveState, triggerAutoPushDoc]
  );

  // Ctrl+S immediate save
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (activeScene) {
          if (autosaveRef.current) window.clearTimeout(autosaveRef.current);
          saveElementsNow(activeScene.id, activeScene.elements);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeScene, saveElementsNow]);

  if (!project) {
    return (
      <EmptyState
        icon={<FileText className="w-5 h-5" />}
        title="No Active Project Selected"
        description="Open a project slate to write formatted scenes in English, Tenglish, or Telugu Unicode."
        action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
      />
    );
  }

  const handleElementsChange = (sceneId: string, nextEls: SceneElementItem[]) => {
    setScenes((prev) => {
      const next = prev.map((s) => (s.id === sceneId ? { ...s, elements: nextEls } : s));
      scenesRef.current = next;
      return next;
    });
    setLocalSaveStatus('saving');
    if (autosaveRef.current) window.clearTimeout(autosaveRef.current);
    autosaveRef.current = window.setTimeout(() => {
      saveElementsNow(sceneId, nextEls);
    }, 800);
  };

  const saveSceneMeta = async (patch: Partial<SceneItem>) => {
    if (!activeScene) return;
    setLocalSaveStatus('saving');
    onSaveState('saving');
    try {
      const updated = await apiFetch<SceneItem>(`/api/scenes/${activeScene.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setScenes((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setLocalSaveStatus('saved');
      setLastSavedAt(new Date());
      onSaveState('saved');
      triggerAutoPushDoc();
    } catch {
      setLocalSaveStatus('error');
      onSaveState('error');
    }
  };

  const updateLocalScene = (patch: Partial<SceneItem>) => {
    if (!activeScene) return;
    setScenes((prev) => prev.map((s) => (s.id === activeScene.id ? { ...s, ...patch } : s)));
  };

  const handleAddScene = async () => {
    const created = await apiFetch<SceneItem>(`/api/projects/${project.id}/scenes`, {
      method: 'POST',
      body: JSON.stringify({
        slugline: `INT. LOCATION ${scenes.length + 1} - DAY`,
        int_ext: 'INT.',
        location_text: `LOCATION ${scenes.length + 1}`,
        time_of_day: 'DAY',
      }),
    });
    await loadAll();
    setActiveSceneId(created.id);
    setViewMode('scene');
    toast.success(`Added Scene ${created.scene_number}`);
  };

  const handleDuplicateScene = async (sc: SceneItem) => {
    const dup = await apiFetch<SceneItem>(`/api/scenes/${sc.id}/duplicate`, { method: 'POST' });
    await loadAll();
    setActiveSceneId(dup.id);
    toast.success(`Duplicated Scene ${sc.scene_number}`);
  };

  const handleDeleteScene = async () => {
    if (!deleteTarget) return;
    await apiFetch(`/api/scenes/${deleteTarget.id}`, { method: 'DELETE' });
    toast.success(`Deleted Scene ${deleteTarget.scene_number}`);
    setDeleteTarget(null);
    setActiveSceneId(null);
    await loadAll();
  };

  const handleSpawnShot = async (selectedText: string) => {
    if (!activeScene) return null;
    try {
      const shot = await apiFetch<ShotItem>(`/api/screenplay/${project.id}/spawn-shot`, {
        method: 'POST',
        body: JSON.stringify({
          scene_id: activeScene.id,
          selected_text: selectedText,
        }),
      });
      await loadAll();
      toast.success(`Spawned Shot ${shot.shot_number}: ${shot.title}`, {
        action: onNavigate ? { label: 'Shot List', onClick: () => onNavigate('shot-list') } : undefined,
      });
      return { shot_number: shot.shot_number, title: shot.title };
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not spawn shot');
      return null;
    }
  };

  const handleSyncOrderWithBeats = async () => {
    const res = await apiFetch<{ ok: boolean; requires_confirmation?: boolean; message?: string }>(
      `/api/beats/${project.id}/sync-scene-order`,
      { method: 'POST', body: JSON.stringify({ confirm_locked: false }) }
    );
    if (res.requires_confirmation) {
      if (!window.confirm(res.message || 'Confirm reordering locked scenes to match Beat Board?')) return;
      await apiFetch(`/api/beats/${project.id}/sync-scene-order`, {
        method: 'POST',
        body: JSON.stringify({ confirm_locked: true }),
      });
    }
    toast.success('Synced Scene order with Beat Board');
    await loadAll();
  };

  const slugParts = activeScene ? parseSluglineParts(activeScene.slugline) : null;

  const fullFountainText = exportFountainWithFx(project.title, scenes, fxState.cues, {
    notesAsFountainNotes: fountainNotesAsComments,
  });

  const handleDownloadFountain = () => {
    const blob = new Blob([fullFountainText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.slug || 'script'}.fountain`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success('Exported .fountain with PRE/IN/POST FX tags.');
  };

  const handleImportFountainFile = async (file: File) => {
    try {
      const content = await file.text();
      const imported = importFountainWithFx(content, fxState.cues, (slugline, idx) => {
        const match = scenes.find(
          (s) => s.slugline.trim().toUpperCase() === slugline.trim().toUpperCase()
        );
        return match?.id || scenes[idx]?.id || activeScene?.id;
      });
      let addedCount = 0;
      for (const tag of imported.newFxTags) {
        const targetScene =
          scenes.find((s) => s.slugline.trim().toUpperCase() === tag.sceneHeading.trim().toUpperCase()) ||
          scenes[tag.sceneIndex] ||
          activeScene;
        if (!targetScene) continue;
        const created = await fxState.addCue({
          scene_id: targetScene.id,
          position: tag.position,
          category: tag.category,
          label: tag.label,
          notes: tag.notes,
        });
        if (created) addedCount += 1;
      }
      toast.success(
        `Parsed ${imported.scenes.length} scene(s) • restored ${addedCount} new FX cue(s) (${
          imported.fxTags.length - imported.newFxTags.length
        } duplicate skipped).`
      );
    } catch {
      toast.error('Failed to import .fountain file.');
    }
  };

  return (
    <div className="space-y-3">
      {/* Fixed 2-Row Zero-Jump Header (never wraps or shifts X/Y across Write | Shoot | Edit) */}
      <div className="flex flex-col gap-2.5 pb-1.5 border-b border-[var(--border-subtle)]">
        {/* Row 1: Identity Strip — fixed single line, min-h-[36px] */}
        <div className="min-h-[36px] flex items-center justify-between gap-3 flex-nowrap">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
              Screenplay — {project.title}
            </h2>

            <select
              value={activePartId}
              onChange={(e) => handlePartSelectChange(e.target.value)}
              data-testid="screenplay-parts-dropdown"
              aria-label="Active part"
              className="h-7 shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] focus:outline-none focus:border-[#D4AF37] cursor-pointer"
            >
              {parts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="__add__">+ Add Part</option>
            </select>

            {/* Live Autosave Pill */}
            <button
              type="button"
              onClick={() => activeScene && saveElementsNow(activeScene.id, activeScene.elements)}
              className="shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-mono-time cursor-pointer"
              title="Autosaves locally every 800ms (Ctrl+S for immediate save)"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  localSaveStatus === 'saving'
                    ? 'bg-[var(--mandali-gold)] animate-pulse'
                    : localSaveStatus === 'error'
                    ? 'bg-[var(--status-danger)]'
                    : 'bg-[var(--status-success)]'
                }`}
              />
              {localSaveStatus === 'saving'
                ? 'Saving…'
                : localSaveStatus === 'error'
                ? 'Retry Save'
                : lastSavedAt
                ? `Saved locally • ${lastSavedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : 'Saved locally'}
            </button>
          </div>

          <div className="shrink-0 flex items-center gap-2 min-h-[32px]">
            {screenplayMode === 'write' && (
              <Button size="sm" variant="primary" onClick={handleAddScene}>
                <Plus className="w-3.5 h-3.5" /> New Scene
              </Button>
            )}
          </div>
        </div>

        {/* Row 2: Toolbar Strip — [Write | Shoot | Edit] left-pinned; scrollable horizontally on tiny phones */}
        <div className="min-h-[38px] flex items-center justify-between gap-2 flex-nowrap overflow-x-auto no-scrollbar md:overflow-visible">
          <div className="shrink-0 inline-flex rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            {(
              [
                ['write', 'Write'],
                ['shoot', 'Shoot'],
                ['edit', 'Edit'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`screenplay-mode-${id}`}
                onClick={() => setScreenplayMode(id)}
                className={`px-3 py-1 text-xs rounded-full cursor-pointer transition-colors whitespace-nowrap ${
                  screenplayMode === id
                    ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="shrink-0 flex items-center gap-2 flex-nowrap">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPasteOutlineOpen(true)}
              data-testid="screenplay-paste-outline-btn"
            >
              <Wand2 className="w-3.5 h-3.5 text-[#D4AF37]" />
              Paste outline
            </Button>

            <Button
              size="sm"
              variant="secondary"
              onClick={() => setTeleprompterOpen(true)}
              title="Rehearse in Teleprompter + Mic VO Recorder"
              data-testid="screenplay-rehearse-btn"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#D4AF37]" />
              Rehearse
            </Button>

            {/* Unified Capability-Aware Export Menu */}
            <ExportMenu
              projectId={project.id}
              projectSlug={project.slug || 'project'}
              partId={activePartId}
              speakingRate={speakingRate}
              exportSceneNumbers={exportSceneNumbers}
              exportStudioCues={exportStudioCues}
              exportWatermark={exportWatermark}
              onChangeSceneNumbers={setExportSceneNumbers}
              onChangeStudioCues={setExportStudioCues}
              onChangeWatermark={setExportWatermark}
            />

            {/* Compact Overflow Menu (⋯): Focus, Theme, Version History, Table Read, Find, Docs Sync */}
            <div className="relative">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setMoreMenuOpen((v) => !v)}
                title="More options"
                aria-label="More options"
                className="px-2"
              >
                <MoreHorizontal className="w-4 h-4" />
              </Button>
              {moreMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 z-40 space-y-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setFocusMode((v) => !v);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                    {focusMode ? 'Exit Focus Mode' : 'Focus Mode'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setPaperTheme((t) => (t === 'dark' ? 'light' : 'dark'));
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    {paperTheme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                    Paper: {paperTheme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setSearchModal({ open: true, tab: 'replace', oldName: '' });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Replace className="w-3.5 h-3.5" /> Find &amp; Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setTableReadOpen((v) => !v);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" /> Table Read (Speech)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setSnapshotsOpen(true);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" /> Version History
                  </button>
                  <div className="pt-1 border-t border-[var(--border-subtle)] px-1">
                    <ScreenplayDocsSyncBar
                      projectId={project.id}
                      projectTitle={project.title}
                      workspace={workspace}
                      onWorkspaceUpdated={reloadWorkspace}
                      onPulledIntoLocal={loadAll}
                    />
                  </div>
                </div>
              )}
            </div>

            {screenplayMode === 'write' && !focusMode && viewMode === 'scene' && activeScene && (
              <Button
                size="sm"
                variant={inspectorOpen ? 'gold' : 'secondary'}
                onClick={() => setInspectorOpen((v) => !v)}
                title="Toggle Scene Inspector Drawer"
              >
                {inspectorOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Table Read Bar */}
      {tableReadOpen && <TableReadBar scene={activeScene} onClose={() => setTableReadOpen(false)} />}

      {/* Dual-Script Active Workspace: Write | Shoot | Edit */}
      {screenplayMode === 'shoot' ? (
        <ShootView projectId={project.id} />
      ) : screenplayMode === 'edit' ? (
        <EditView
          projectId={project.id}
          partId={activePartId}
          beats={dualBeats.beats}
          loading={dualBeats.loading}
          speakingRate={speakingRate}
          fxCues={fxState.cues}
          onAddFx={fxState.addCue}
          onPatchFx={fxState.patchCue}
          onMoveReorderFx={fxState.moveAndReorderCues}
          onDeleteFx={fxState.deleteCue}
          onAddBeat={dualBeats.addBeat}
          onPatchBeat={dualBeats.patchBeat}
          onDeleteBeat={dualBeats.deleteBeat}
          onReorderBeats={dualBeats.reorderBeats}
          onCommitOutline={dualBeats.commitOutline}
          onOpenPaste={() => setPasteOutlineOpen(true)}
          onOpenTimeline={onNavigate ? () => onNavigate('timeline') : undefined}
        />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Sidebar: Draggable Scene Outline & Unified Character Tracker */}
        {!focusMode && (
          <Panel className="lg:col-span-3 p-3 space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Scene Outline ({scenes.length})
              </span>
              <button type="button" onClick={handleAddScene} className="text-xs text-[var(--mandali-gold-ink)] cursor-pointer hover:underline">
                + Add
              </button>
            </div>

            {beatOrderMismatch && (
              <div className="p-2 rounded border border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)]/25 text-[11px] space-y-1.5">
                <div className="flex items-center gap-1.5 text-[var(--mandali-gold-ink)] font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Out of order vs. Beat Board</span>
                </div>
                <Button size="sm" variant="gold" onClick={handleSyncOrderWithBeats} className="w-full h-7 text-[11px]">
                  Sync Scene Order
                </Button>
              </div>
            )}

            <DragDropProvider
              onDragStart={() => {
                outlineSnapshotRef.current = scenesRef.current;
              }}
              onDragOver={(event) => {
                setScenes((prev) => {
                  const next = move(prev, event);
                  scenesRef.current = next;
                  return next;
                });
              }}
              onDragEnd={async (event) => {
                if (event.canceled) {
                  if (outlineSnapshotRef.current) {
                    scenesRef.current = outlineSnapshotRef.current;
                    setScenes(outlineSnapshotRef.current);
                  }
                  outlineSnapshotRef.current = null;
                  return;
                }
                const next = scenesRef.current;
                outlineSnapshotRef.current = null;
                setScenes(next.map((s, idx) => ({ ...s, scene_number: idx + 1 })));
                await apiFetch(`/api/projects/${project.id}/scenes/reorder`, {
                  method: 'POST',
                  body: JSON.stringify(next.map((s) => s.id)),
                });
                loadAll();
              }}
            >
              <div className="space-y-1.5 max-h-[380px] overflow-y-auto pr-0.5">
                {scenes.map((sc, idx) => (
                  <SortableOutlineCard
                    key={sc.id}
                    scene={sc}
                    index={idx}
                    active={sc.id === activeSceneId}
                    onSelect={() => {
                      setActiveSceneId(sc.id);
                      setViewMode('scene');
                    }}
                    onDuplicate={() => handleDuplicateScene(sc)}
                    onDelete={() => setDeleteTarget(sc)}
                  />
                ))}
              </div>
            </DragDropProvider>

            {/* Collapsible Character Tracking (collapsed by default under Scene Outline) */}
            <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2">
              <button
                type="button"
                onClick={() => setCharTrackerOpen((v) => !v)}
                className="w-full text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center justify-between gap-1.5 cursor-pointer hover:text-[var(--text-primary)]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                  Character Tracking ({charsSummary.length})
                </span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${charTrackerOpen ? 'rotate-180' : ''}`} />
              </button>
              {charTrackerOpen && (charsSummary.length === 0 ? (
                <div className="text-[11px] text-[var(--text-muted)]">
                  Add Character lines or Story Lab characters to track cues.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                  {charsSummary.map((cs) => (
                    <div
                      key={`${cs.status}-${cs.name}`}
                      className={`px-2.5 py-1.5 rounded border text-xs space-y-1 ${
                        cs.status === 'unlinked'
                          ? 'border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)]/15'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-screenplay font-semibold truncate">{cs.name}</span>
                        <span className="text-[11px] text-[var(--text-secondary)] font-mono-time shrink-0">
                          {pluralizeCues(cs.cue_count)} • {cs.scene_count} sc
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <Badge
                          tone={
                            cs.status === 'linked'
                              ? 'green'
                              : cs.status === 'unlinked'
                              ? 'gold'
                              : 'muted'
                          }
                        >
                          {cs.status === 'linked'
                            ? 'In Script'
                            : cs.status === 'unlinked'
                            ? 'Unlinked'
                            : 'Story Lab Only'}
                        </Badge>
                        {cs.status === 'unlinked' && (
                          <button
                            type="button"
                            onClick={() =>
                              setSearchModal({ open: true, tab: 'rename', oldName: cs.name })
                            }
                            className="text-[10px] text-[var(--mandali-gold-ink)] hover:underline cursor-pointer font-medium"
                          >
                            Link / Rename
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Panel>
        )}

        {/* Center Script Writing Column */}
        <div
          className={
            focusMode
              ? 'lg:col-span-12 space-y-3'
              : inspectorOpen && viewMode === 'scene' && activeScene
              ? 'lg:col-span-6 space-y-3'
              : 'lg:col-span-9 space-y-3'
          }
        >
          {scenes.length === 0 ? (
            <EmptyState
              icon={<FileText className="w-5 h-5" />}
              title="No Scenes in This Screenplay Yet"
              description="Create Scene 1 or convert a Beat Card from the Beat Board to start writing."
              action={<Button variant="primary" onClick={handleAddScene}><Plus className="w-4 h-4" /> Create Scene 1</Button>}
            />
          ) : (
            <>
              {/* Compact Dual Runtime & Metrics Strip */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-mono-time">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    <strong className="text-[var(--mandali-gold-ink)]">{scenes.length}</strong>{' '}
                    {scenes.length === 1 ? 'scene' : 'scenes'}
                  </span>
                  <span><strong className="text-[var(--text-primary)]">{scriptMetrics.words}</strong> words</span>
                  <span>
                    Script Pace <strong className="text-[var(--mandali-gold-ink)]">~{scriptMetrics.paceLabel}</strong>
                    <span className="text-[var(--text-muted)]"> / Target {scriptMetrics.targetLabel}</span>
                  </span>
                  <span>Dialogue <strong className="text-[var(--text-primary)]">{scriptMetrics.dialPct}%</strong></span>
                </div>
                {activeScene && viewMode === 'scene' && (
                  <div className="flex items-center gap-2">
                    <ExpandableTabs
                      activeIndex={(['scene', 'full', 'fountain'] as const).indexOf(viewMode)}
                      onChange={(idx) => {
                        if (idx === null) return;
                        const modes: Array<'scene' | 'full' | 'fountain'> = ['scene', 'full', 'fountain'];
                        if (modes[idx]) setViewMode(modes[idx]);
                      }}
                      tabs={[
                        { title: 'Scene', icon: FileText },
                        { title: 'Full', icon: BookOpen },
                        { title: 'Fountain', icon: FileCode2 },
                      ]}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSendSceneToBeats()}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-medium border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
                    >
                      <Send className="w-2.5 h-2.5" /> Send scene to beats
                    </button>
                  </div>
                )}
              </div>

              {viewMode === 'av' ? (
                <AvScriptPanel projectId={project.id} projectTitle={project.title} />
              ) : viewMode === 'fountain' ? (
                <Panel className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-semibold inline-flex items-center gap-1.5">
                        <FileCode2 className="w-4 h-4 text-[var(--mandali-gold)]" /> Fountain Round-Trip (with FX Tags)
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={fountainNotesAsComments}
                          onChange={(e) => setFountainNotesAsComments(e.target.checked)}
                          className="accent-[#D4AF37]"
                        />
                        Notes as <code>[[NOTE:]]</code>
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        ref={fountainFileInputRef}
                        type="file"
                        accept=".fountain,.txt"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleImportFountainFile(f);
                          e.target.value = '';
                        }}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setViewMode('scene')}
                      >
                        Back to Scene
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => fountainFileInputRef.current?.click()}
                        data-testid="fountain-import-btn"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#D4AF37]" /> Import .fountain
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={handleDownloadFountain}
                        data-testid="fountain-export-btn"
                      >
                        <FileCode2 className="w-3.5 h-3.5 text-[#D4AF37]" /> Export .fountain
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          navigator.clipboard?.writeText(fullFountainText);
                          toast.success('Copied Fountain source to clipboard');
                        }}
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </Button>
                    </div>
                  </div>
                  <pre className="p-4 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-screenplay text-xs whitespace-pre-wrap leading-relaxed max-h-[640px] overflow-y-auto">
                    {fullFountainText}
                  </pre>
                </Panel>
              ) : viewMode === 'full' ? (
                <Panel
                  className={`p-8 space-y-6 font-screenplay transition-colors ${
                    paperTheme === 'light'
                      ? 'bg-[#faf8f3] border-[#d6d0c4] text-[#18181b]'
                      : ''
                  }`}
                >
                  <div className="text-center border-b border-[var(--border-subtle)] pb-4">
                    <div className="text-xl font-bold uppercase">{project.title}</div>
                    <div className="text-xs opacity-70 mt-1">
                      {project.project_type} • {project.language} • {scenes.length} Scenes
                    </div>
                  </div>
                  {scenes.map((sc, sIdx) => {
                    let prevSpeaker: string | null = null;
                    return (
                      <div key={sc.id} className="space-y-2 pb-5 border-b border-dashed border-[var(--border-subtle)]/70">
                        {sIdx > 0 && sIdx % 2 === 0 && (
                          <div className="text-[10px] font-mono-time opacity-50 text-center pb-2 select-none">
                            ── PAGE BREAK GUIDE ──
                          </div>
                        )}
                        <div className="flex items-center justify-between">
                          <div>
                            <div className={`font-bold uppercase ${paperTheme === 'light' ? 'text-[#7c5812]' : 'text-[var(--mandali-gold-ink)]'}`}>
                              {sc.scene_number}. {sc.slugline}
                            </div>
                            {sc.scene_title && (
                              <div className="text-[11px] opacity-65 font-telugu">{sc.scene_title}</div>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setActiveSceneId(sc.id);
                              setViewMode('scene');
                            }}
                          >
                            Edit Scene
                          </Button>
                        </div>
                        {(sc.elements || []).map((el, i) => {
                          if (i === 0 && el.element_type === 'scene_heading' && el.content.trim().toUpperCase() === sc.slugline.trim().toUpperCase()) {
                            return null;
                          }
                          const isTe = hasTeluguChars(el.content || '');
                          const lineHeightCls = isTe ? 'leading-[1.45]' : 'leading-snug';
                          if (el.element_type === 'character' || el.element_type === 'vo' || el.element_type === 'os') {
                            const { label, base } = formatElementCharacterCue(el, prevSpeaker);
                            prevSpeaker = base || prevSpeaker;
                            return (
                              <div key={el.id || i} className={`uppercase font-bold ml-[28%] mt-3 ${lineHeightCls}`}>
                                {label}
                              </div>
                            );
                          }
                          if (el.element_type === 'transition') prevSpeaker = null;
                          return (
                            <div
                              key={el.id || i}
                              className={`${lineHeightCls} ${
                                el.element_type === 'parenthetical'
                                  ? 'italic ml-[22%] mr-[22%] opacity-80'
                                  : el.element_type === 'dialogue'
                                  ? 'ml-[14%] mr-[14%]'
                                  : el.element_type === 'transition'
                                  ? 'text-right uppercase font-bold text-[var(--mithra-red-ink)] mt-2'
                                  : ''
                              }`}
                            >
                              {el.content}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </Panel>
              ) : activeScene && slugParts ? (
                <>
                  {/* Slim Slugline Strip Directly on Top of the Page */}
                  <div className="px-3 py-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center gap-2">
                    <span className="font-mono-time text-xs font-bold text-[var(--mandali-gold-ink)]">
                      SC {activeScene.scene_number}
                    </span>
                    <div className="w-24 shrink-0">
                      <Select
                        value={slugParts.intExt}
                        onChange={(e) => {
                          const nextSlug = `${e.target.value} ${slugParts.location} - ${slugParts.timeOfDay}`;
                          updateLocalScene({ int_ext: e.target.value, slugline: nextSlug });
                          saveSceneMeta({ int_ext: e.target.value, slugline: nextSlug });
                        }}
                      >
                        {INT_EXT_CHOICES.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </Select>
                    </div>
                    <div className="flex-1 min-w-[160px]">
                      <Input
                        value={slugParts.location}
                        list="storylab-locations-list"
                        placeholder="LOCATION"
                        className="font-screenplay uppercase font-bold"
                        onChange={(e) => {
                          const loc = e.target.value.toUpperCase();
                          const nextSlug = `${slugParts.intExt} ${loc} - ${slugParts.timeOfDay}`;
                          updateLocalScene({ location_text: loc, slugline: nextSlug });
                        }}
                        onBlur={(e) => {
                          const loc = (e.target.value.trim() || 'LOCATION').toUpperCase();
                          const nextSlug = `${slugParts.intExt} ${loc} - ${slugParts.timeOfDay}`;
                          saveSceneMeta({ location_text: loc, slugline: nextSlug });
                        }}
                      />
                      <datalist id="storylab-locations-list">
                        {locations.map((l) => (
                          <option key={l.id} value={l.name.toUpperCase()} />
                        ))}
                      </datalist>
                    </div>
                    <div className="w-28 shrink-0">
                      <Select
                        value={TIME_CHOICES.includes(slugParts.timeOfDay as typeof TIME_CHOICES[number]) ? slugParts.timeOfDay : 'DAY'}
                        onChange={(e) => {
                          const nextSlug = `${slugParts.intExt} ${slugParts.location} - ${e.target.value}`;
                          updateLocalScene({ time_of_day: e.target.value, slugline: nextSlug });
                          saveSceneMeta({ time_of_day: e.target.value, slugline: nextSlug });
                        }}
                      >
                        {TIME_CHOICES.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </Select>
                    </div>
                    {activeScene.scene_title && (
                      <Badge tone="gold">{activeScene.scene_title}</Badge>
                    )}
                  </div>

                  {/* Compact Collapsed-by-Default 3-Slot FX Strip (PRE | IN | POST) */}
                  <SceneFxStrip
                    sceneId={activeScene.id}
                    cues={fxState.cues}
                    defaultExpanded={false}
                    compact={true}
                    onAdd={fxState.addCue}
                    onPatch={fxState.patchCue}
                    onMoveReorder={fxState.moveAndReorderCues}
                    onDelete={fxState.deleteCue}
                  />

                  {/* Tiptap v3 Distraction-Free Canvas */}
                  <ScreenplayEditorCanvas
                    projectId={project.id}
                    sceneId={activeScene.id}
                    sceneKey={activeScene.id}
                    elements={activeScene.elements}
                    fontSizePx={project.settings?.screenplay_font_size || 14}
                    paperTheme={paperTheme}
                    characterNames={availableCharacterNames}
                    onChange={(nextEls) => handleElementsChange(activeScene.id, nextEls)}
                    onSpawnShot={handleSpawnShot}
                    onNavigateModule={onNavigate}
                    externalInsertCueRef={externalCueRef}
                  />
                </>
              ) : null}
            </>
          )}
        </div>

        {/* Right Collapsible Scene Inspector Drawer */}
        {!focusMode && inspectorOpen && viewMode === 'scene' && activeScene && (
          <div className="lg:col-span-3">
            <ScreenplayInspectorDrawer
              scene={activeScene}
              beats={beats}
              locations={locations}
              characters={characters}
              scriptCharacterNames={charsSummary.filter((c) => c.cue_count > 0).map((c) => c.name)}
              linkedShots={activeSceneShots}
              workspace={workspace}
              fxCues={fxState.cues}
              onAddFx={fxState.addCue}
              onPatchFx={fxState.patchCue}
              onMoveReorderFx={fxState.moveAndReorderCues}
              onDeleteFx={fxState.deleteCue}
              onPatchScene={saveSceneMeta}
              onChangeLocalScene={updateLocalScene}
              onInsertQuickCue={(nm) => {
                if (externalCueRef.current) {
                  externalCueRef.current(nm);
                  toast.success(`Inserted ${nm} cue`);
                }
              }}
              onAddShot={async () => {
                const sh = await handleSpawnShot(activeScene.description || activeScene.slugline);
                if (sh && externalCueRef.current) {
                  // Shot is linked on scene; toast already confirms
                }
              }}
              onOpenDrivePicker={() => setDrivePickerOpen(true)}
              onOpenCalendarModal={() => {
                setCalLocation(activeScene.location_text || '');
                setCalModalOpen(true);
              }}
              onDeleteDriveLink={async (linkId) => {
                await apiFetch(`/api/google/links/${linkId}`, { method: 'DELETE' });
                reloadWorkspace();
              }}
              onNavigate={(m) => onNavigate?.(m)}
              onClose={() => setInspectorOpen(false)}
            />
          </div>
        )}
      </div>
      )}

      {/* Modals */}
      <SearchRenameModal
        open={searchModal.open}
        initialTab={searchModal.tab}
        initialOldName={searchModal.oldName}
        projectId={project.id}
        activeScene={activeScene}
        characterTracker={charsSummary}
        onClose={() => setSearchModal((s) => ({ ...s, open: false }))}
        onApplied={loadAll}
      />

      <SnapshotsModal
        open={snapshotsOpen}
        projectId={project.id}
        projectTitle={project.title}
        scenes={scenes}
        onClose={() => setSnapshotsOpen(false)}
        onRestored={loadAll}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Scene?"
        message={`Delete Scene ${deleteTarget?.scene_number} (${deleteTarget?.slugline})? Remaining scenes will be renumbered automatically.`}
        onConfirm={handleDeleteScene}
        onCancel={() => setDeleteTarget(null)}
      />

      {activeScene && (
        <DriveFilePickerModal
          open={drivePickerOpen}
          projectId={project.id}
          targetType="scene"
          targetId={activeScene.id}
          targetLabel={`Scene ${activeScene.scene_number}: ${activeScene.slugline}`}
          folders={workspace?.folders}
          connected={Boolean(workspace?.connected)}
          onClose={() => setDrivePickerOpen(false)}
          onAttached={() => reloadWorkspace()}
        />
      )}

      {calModalOpen && activeScene && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <Panel className="w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-sm font-semibold">Sync Scene Shoot to Google Calendar</h3>
              <button type="button" onClick={() => setCalModalOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <FieldLabel>Shoot Date</FieldLabel>
                <Input type="date" value={calDate} onChange={(e) => setCalDate(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Call Time</FieldLabel>
                  <Input type="time" value={calStartTime} onChange={(e) => setCalStartTime(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>Wrap Time</FieldLabel>
                  <Input type="time" value={calEndTime} onChange={(e) => setCalEndTime(e.target.value)} />
                </div>
              </div>
              <div>
                <FieldLabel>Location</FieldLabel>
                <Input value={calLocation} onChange={(e) => setCalLocation(e.target.value)} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setCalModalOpen(false)}>Cancel</Button>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  const tzOffset = '+05:30';
                  const res = await apiFetch<{ ok: boolean; error: string | null }>(
                    `/api/google/projects/${project.id}/calendar/upsert`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        local_entity_id: `scene:${activeScene.id}`,
                        summary: `SHOOT Sc ${activeScene.scene_number}: ${activeScene.slugline}`,
                        start_iso: `${calDate}T${calStartTime}:00${tzOffset}`,
                        end_iso: `${calDate}T${calEndTime}:00${tzOffset}`,
                        location: calLocation,
                        description: activeScene.description || activeScene.notes || '',
                        timezone_name: 'Asia/Kolkata',
                      }),
                    }
                  );
                  if (!res.ok) {
                    toast.error(res.error || 'Connect Google Calendar in Settings first.');
                    return;
                  }
                  toast.success('Synced Scene shoot block to Google Calendar');
                  setCalModalOpen(false);
                  reloadWorkspace();
                }}
              >
                <Check className="w-3.5 h-3.5" /> Save to Calendar
              </Button>
            </div>
          </Panel>
        </div>
      )}

      <RehearseOverlay
        open={teleprompterOpen}
        title={activeScene && viewMode === 'scene' ? `${project.title} • Sc ${activeScene.scene_number}` : project.title}
        speakingRate={speakingRate}
        onSpeakingRateChange={setSpeakingRate}
        lines={
          screenplayMode === 'edit'
            ? dualBeats.beats.flatMap((b) =>
                parseScreenplayLines(b.vo).map((pl) => ({
                  id: `${b.id}-${pl.index}`,
                  label: b.section || (pl.kind === 'vo' ? 'VO' : 'NOTE'),
                  text: pl.displayText,
                  kind: pl.kind,
                }))
              )
            : (viewMode === 'scene' && activeScene ? [activeScene] : scenes).flatMap((sc) =>
                (sc.elements || [])
                  .filter((el) => el.element_type === 'dialogue' || el.element_type === 'action')
                  .flatMap((el) =>
                    parseScreenplayLines(el.content || '').map((pl) => ({
                      id: `${el.id || sc.id}-${pl.index}`,
                      label: `SC ${sc.scene_number}`,
                      text: pl.displayText,
                      kind: el.element_type === 'dialogue' ? 'vo' : pl.kind,
                    }))
                  )
              )
        }
        onClose={() => setTeleprompterOpen(false)}
      />

      <PasteOutlineDialog
        open={pasteOutlineOpen}
        projectId={project.id}
        onClose={() => setPasteOutlineOpen(false)}
        onCommit={dualBeats.commitOutline}
      />
    </div>
  );
};
