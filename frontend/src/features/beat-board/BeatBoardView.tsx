import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadBeatPartMap, loadProjectParts, ProjectPart } from '@/lib/projectParts';
import { DragDropProvider, useDroppable } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Clock,
  Columns3,
  FileSpreadsheet,
  Film,
  GripVertical,
  Layers,
  List as ListIcon,
  Minus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  ActItem,
  BeatBoardData,
  BeatItem,
  BeatSceneSummary,
  ModuleId,
  PlotThread,
  Project,
  SequenceItem,
  StoryEntitiesFeed,
} from '@/lib/types';
import { Badge, Button, Input, Panel, Select } from '@/components/ui/primitives';
import { AnimatedSegmentedTabs } from '@/components/ui/AnimatedSegmentedTabs';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { HighlightMatch, SearchHit, useFuseSearch } from '@/features/story-lab/fuseSearch';
import {
  formatTimecode,
  pluralizeBeats,
  resolveThreadColor,
  sortBeatsInBoardOrder,
  statusTone,
} from './beatUtils';
import { PacingStudioCharts } from './PacingStudioCharts';
import { BeatInspectorDrawer } from './BeatInspectorDrawer';
import { ActiveModalKind, BeatBoardDialogs } from './BeatBoardDialogs';

interface Props {
  project: Project | null;
  onNavigate: (m: ModuleId) => void;
  onGoProjects: () => void;
}

interface BeatCardProps {
  hit: SearchHit<BeatItem>;
  index: number;
  groupKey: string;
  threadMap: Map<string, PlotThread>;
  sequenceMap: Map<string, SequenceItem>;
  sceneMap: Map<string, BeatSceneSummary>;
  dragDisabled: boolean;
  onInspect: (beat: BeatItem) => void;
  onAdjustDuration: (beat: BeatItem, delta: number) => void;
  onConvertScene: (beat: BeatItem) => void;
  onOpenScreenplay: () => void;
}

const BeatCardBody: React.FC<{
  hit: SearchHit<BeatItem>;
  threadMap: Map<string, PlotThread>;
  sequenceMap: Map<string, SequenceItem>;
  sceneMap: Map<string, BeatSceneSummary>;
  dragHandleRef?: (el: Element | null) => void;
  dragDisabled: boolean;
  onInspect: (beat: BeatItem) => void;
  onAdjustDuration: (beat: BeatItem, delta: number) => void;
  onConvertScene: (beat: BeatItem) => void;
  onOpenScreenplay: () => void;
}> = ({
  hit,
  threadMap,
  sequenceMap,
  sceneMap,
  dragHandleRef,
  dragDisabled,
  onInspect,
  onAdjustDuration,
  onConvertScene,
  onOpenScreenplay,
}) => {
  const beat = hit.item;
  const accentColor = resolveThreadColor(beat, threadMap);
  const seq = beat.sequence_id ? sequenceMap.get(beat.sequence_id) : undefined;
  const linkedScene = beat.linked_scene_id ? sceneMap.get(beat.linked_scene_id) : undefined;
  const tension = beat.tension_level ?? 5;

  return (
    <div
      className="relative flex flex-col gap-2 pl-2.5 cursor-pointer"
      onClick={() => onInspect(beat)}
    >
      {/* Left Plot Thread / Color Strip */}
      <span
        className="absolute left-0 top-0 bottom-0 w-1 rounded-full"
        style={{ backgroundColor: accentColor }}
      />

      {/* Top Row: Sequence / Beat Role / Grip */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1 mb-1">
            {seq && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--mandali-gold-ink)] truncate max-w-[140px]">
                {seq.title}
              </span>
            )}
            {beat.beat_type && beat.beat_type !== 'beat' && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[var(--text-muted)]">
                {beat.beat_type}
              </span>
            )}
          </div>
          <div className="text-sm font-semibold text-[var(--text-primary)] font-telugu leading-snug">
            <HighlightMatch text={beat.title} matches={hit.matches} fieldKey="title" />
          </div>
        </div>
        {!dragDisabled && dragHandleRef && (
          <button
            ref={dragHandleRef}
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={`Drag beat ${beat.title}`}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing p-0.5 shrink-0"
          >
            <GripVertical className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Summary */}
      {beat.description && (
        <p className="text-xs text-[var(--text-secondary)] line-clamp-2 font-telugu">
          <HighlightMatch text={beat.description} matches={hit.matches} fieldKey="description" />
        </p>
      )}

      {/* Characters & INT/EXT • Time */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
        <span className="font-mono-time text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
          {beat.int_ext || 'INT.'} {beat.location_label ? `${beat.location_label.slice(0, 18)} • ` : ''}
          {beat.time_of_day || 'DAY'}
        </span>
        {beat.characters_involved && (
          <span className="truncate max-w-[160px] text-[var(--text-secondary)]">
            <HighlightMatch text={beat.characters_involved} matches={hit.matches} fieldKey="characters_involved" />
          </span>
        )}
      </div>

      {/* Pacing Meta Strip: Value Shift + Tension + Inline Duration Stepper */}
      <div
        className="flex items-center justify-between gap-2 text-[11px] pt-1"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1.5">
          <Badge tone={statusTone(beat.status)}>{beat.status}</Badge>
          <span className="text-[10px] font-mono-time px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[var(--text-secondary)]">
            {beat.value_shift || '+ -> -'} • T{tension}
          </span>
        </div>
        <div className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 py-0.5">
          <button
            type="button"
            onClick={() => onAdjustDuration(beat, -15)}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            title="-15s"
          >
            <Minus className="w-2.5 h-2.5" />
          </button>
          <span className="font-mono-time text-[11px] text-[var(--mandali-gold-ink)] min-w-[28px] text-center">
            {beat.estimated_duration_sec}s
          </span>
          <button
            type="button"
            onClick={() => onAdjustDuration(beat, 15)}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            title="+15s"
          >
            <Plus className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>

      {/* Footer: Scene Bridge */}
      <div
        className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]"
        onClick={(e) => e.stopPropagation()}
      >
        {beat.linked_scene_id ? (
          <button
            type="button"
            onClick={onOpenScreenplay}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--status-success)] hover:underline cursor-pointer"
          >
            <Clapperboard className="w-3 h-3" />
            {linkedScene ? `Open Scene ${linkedScene.scene_number}` : 'Open Linked Scene'}
            <ArrowRight className="w-3 h-3" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onConvertScene(beat)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
          >
            <Film className="w-3 h-3" /> Convert → Scene
          </button>
        )}
        <span className="text-[10px] text-[var(--text-muted)]">Inspect</span>
      </div>
    </div>
  );
};

const SortableBeatCard: React.FC<BeatCardProps> = ({
  hit,
  index,
  groupKey,
  threadMap,
  sequenceMap,
  sceneMap,
  dragDisabled,
  onInspect,
  onAdjustDuration,
  onConvertScene,
  onOpenScreenplay,
}) => {
  const { ref, handleRef, isDragging } = useSortable({
    id: hit.item.id,
    index,
    type: 'beat',
    accept: 'beat',
    group: groupKey,
    disabled: dragDisabled,
  });

  return (
    <div
      ref={ref}
      className={`rounded-[6px] border p-3 transition-colors ${
        isDragging
          ? 'opacity-70 border-[var(--mandali-gold)] bg-[var(--bg-surface)] shadow-xl'
          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
      }`}
    >
      <BeatCardBody
        hit={hit}
        threadMap={threadMap}
        sequenceMap={sequenceMap}
        sceneMap={sceneMap}
        dragHandleRef={handleRef}
        dragDisabled={dragDisabled}
        onInspect={onInspect}
        onAdjustDuration={onAdjustDuration}
        onConvertScene={onConvertScene}
        onOpenScreenplay={onOpenScreenplay}
      />
    </div>
  );
};

const ActColumnContainer: React.FC<{
  act: ActItem;
  beatsCount: number;
  actSeconds: number;
  canDelete: boolean;
  onDeleteAct: () => void;
  onAddBeat: () => void;
  onAiSuggest: () => void;
  children: React.ReactNode;
}> = ({ act, beatsCount, actSeconds, canDelete, onDeleteAct, onAddBeat, onAiSuggest, children }) => {
  const [collapsed, setCollapsed] = useState(false);
  const { ref, isDropTarget } = useDroppable({
    id: act.id,
    type: 'act',
    accept: 'beat',
  });

  return (
    <div
      ref={ref}
      data-act-id={act.id}
      className={`relative rounded-[14px] border p-3 flex flex-col gap-3 transition-colors ${
        collapsed ? 'min-h-[112px]' : 'min-h-[340px]'
      } ${
        isDropTarget
          ? 'bg-[var(--mandali-gold-soft)]/20 border-[var(--mandali-gold)]'
          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
      }`}
    >
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: act.color || '#D1A75A' }}
            />
            <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">{act.title}</h3>
            {act.target_pct ? (
              <span className="text-[10px] font-mono-time text-[var(--text-muted)]">
                ({act.target_pct.toFixed(0)}%)
              </span>
            ) : null}
          </div>
          {act.description && (
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 line-clamp-1">{act.description}</p>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[11px] font-mono-time text-[var(--text-muted)]">
            {pluralizeBeats(beatsCount)} • {formatTimecode(actSeconds)}
          </span>
          <StudioTooltip label={collapsed ? `Expand ${act.title}` : `Collapse ${act.title}`}>
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-label={collapsed ? `Expand ${act.title}` : `Collapse ${act.title}`}
              className="studio-icon-btn p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
            </button>
          </StudioTooltip>
          <StudioTooltip label={`Add Beat in ${act.title}`}>
            <button
              type="button"
              onClick={onAddBeat}
              aria-label={`Add Beat in ${act.title}`}
              className="studio-icon-btn p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--mandali-gold-ink)] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </StudioTooltip>
          {canDelete && (
            <StudioTooltip label="Delete Act">
              <button
                type="button"
                onClick={onDeleteAct}
                aria-label="Delete Act"
                className="studio-icon-btn p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--mithra-red-ink)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
          )}
        </div>
      </div>

      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="relative py-3 px-3 rounded-[10px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 hover:border-[var(--mandali-gold)] text-left flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer transition-colors"
        >
          <span>{pluralizeBeats(beatsCount)} folded • {formatTimecode(actSeconds)}</span>
          <span className="text-[11px] text-[var(--mandali-gold-ink)]">Click to expand</span>
          {beatsCount >= 2 && (
            <>
              <span aria-hidden="true" className="pointer-events-none absolute -bottom-1 left-2 right-2 h-1 rounded-b bg-[var(--bg-elevated)] border-x border-b border-[var(--border-subtle)]" />
              <span aria-hidden="true" className="pointer-events-none absolute -bottom-2 left-4 right-4 h-1 rounded-b bg-[var(--bg-surface)] border-x border-b border-[var(--border-subtle)] opacity-75" />
            </>
          )}
        </button>
      ) : (
        <div className="flex-1 space-y-2.5 min-h-[220px]">
          {children}
          {beatsCount === 0 && (
            <div className="h-44 rounded-[6px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 flex flex-col items-center justify-center gap-2.5 p-4 text-center">
              <span className="text-xs text-[var(--text-muted)]">No beats in {act.title} yet</span>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" variant="gold" onClick={onAddBeat}>
                  <Plus className="w-3.5 h-3.5" /> Add Beat
                </Button>
                <Button size="sm" variant="secondary" onClick={onAiSuggest}>
                  <Sparkles className="w-3.5 h-3.5" /> AI Suggest Beat
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const SequenceBucketContainer: React.FC<{
  bucketId: string;
  title: string;
  subtitle?: string;
  color: string;
  beatsCount: number;
  bucketSeconds: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onAddBeat: () => void;
  onConvertSequence?: () => void;
  onDeleteSequence?: () => void;
  children: React.ReactNode;
}> = ({
  bucketId,
  title,
  subtitle,
  color,
  beatsCount,
  bucketSeconds,
  collapsed,
  onToggleCollapse,
  onAddBeat,
  onConvertSequence,
  onDeleteSequence,
  children,
}) => {
  const { ref, isDropTarget } = useDroppable({
    id: bucketId,
    type: 'sequence-bucket',
    accept: 'beat',
  });

  return (
    <div
      ref={ref}
      className={`rounded-[6px] border p-3.5 transition-colors ${
        isDropTarget
          ? 'bg-[var(--mandali-gold-soft)]/20 border-[var(--mandali-gold)]'
          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex items-center gap-2 text-left cursor-pointer min-w-0"
        >
          {collapsed ? <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />}
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[var(--text-primary)] truncate">{title}</div>
            {subtitle && <div className="text-[11px] text-[var(--text-muted)] truncate">{subtitle}</div>}
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="muted">{pluralizeBeats(beatsCount)} • {formatTimecode(bucketSeconds)}</Badge>
          <Button size="sm" variant="ghost" onClick={onAddBeat}>
            <Plus className="w-3.5 h-3.5" /> Add Beat
          </Button>
          {onConvertSequence && beatsCount > 0 && (
            <Button size="sm" variant="gold" onClick={onConvertSequence}>
              <Film className="w-3.5 h-3.5" /> Convert Sequence → Scenes
            </Button>
          )}
          {onDeleteSequence && (
            <button
              type="button"
              onClick={onDeleteSequence}
              className="p-1 text-[var(--text-muted)] hover:text-[var(--mithra-red-ink)] cursor-pointer"
              title="Delete Sequence (keeps beats)"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 min-h-[72px]">
          {children}
          {beatsCount === 0 && (
            <div className="col-span-full h-16 rounded border border-dashed border-[var(--border-subtle)] flex items-center justify-center text-xs text-[var(--text-muted)]">
              Drop beats here or click + Add Beat
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const BeatBoardView: React.FC<Props> = ({ project, onNavigate, onGoProjects }) => {
  const [data, setData] = useState<BeatBoardData>({
    acts: [],
    sequences: [],
    threads: [],
    beats: [],
    scenes_summary: [],
    scene_order_mismatch: false,
    out_of_order_scene_ids: [],
    project_target_duration_sec: 600,
  });
  const [entities, setEntities] = useState<StoryEntitiesFeed | null>(null);
  const [viewMode, setViewMode] = useState<'board' | 'list' | 'sequences'>('board');
  const [showPacingArc, setShowPacingArc] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveModalKind>(null);
  const [inspectingBeat, setInspectingBeat] = useState<BeatItem | null>(null);
  const [collapsedSeqs, setCollapsedSeqs] = useState<Set<string>>(new Set());

  // Filters
  const [search, setSearch] = useState('');
  const [filterThread, setFilterThread] = useState('');
  const [filterSequence, setFilterSequence] = useState('');
  const [filterCharacter, setFilterCharacter] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterLinked, setFilterLinked] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [projectParts, setProjectParts] = useState<ProjectPart[]>(() =>
    project ? loadProjectParts(project.id) : []
  );
  const [beatPartMap, setBeatPartMap] = useState<Record<string, string>>(() =>
    project ? loadBeatPartMap(project.id) : {}
  );
  const [filterPartId, setFilterPartId] = useState<string>('all');

  useEffect(() => {
    if (!project) return;
    setProjectParts(loadProjectParts(project.id));
    setBeatPartMap(loadBeatPartMap(project.id));
    const onPartsSync = () => setProjectParts(loadProjectParts(project.id));
    window.addEventListener('mm:project-parts-changed', onPartsSync);
    return () => window.removeEventListener('mm:project-parts-changed', onPartsSync);
  }, [project]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const manageMenuRef = useRef<HTMLDivElement | null>(null);

  // @dnd-kit/react state containers
  const [boardColumns, setBoardColumns] = useState<Record<string, BeatItem[]>>({});
  const boardColumnsRef = useRef<Record<string, BeatItem[]>>({});
  const boardSnapshotRef = useRef<Record<string, BeatItem[]> | null>(null);

  const [seqBuckets, setSeqBuckets] = useState<Record<string, BeatItem[]>>({});
  const seqBucketsRef = useRef<Record<string, BeatItem[]>>({});
  const seqSnapshotRef = useRef<Record<string, BeatItem[]> | null>(null);

  const load = useCallback(async () => {
    if (!project) return;
    const [boardRes, entRes] = await Promise.all([
      apiFetch<BeatBoardData>(`/api/projects/${project.id}/beat-board`),
      apiFetch<StoryEntitiesFeed>(`/api/story-lab/${project.id}/entities`).catch(() => null),
    ]);
    setData(boardRes);
    if (entRes) setEntities(entRes);
  }, [project]);

  useEffect(() => {
    load();
  }, [load]);

  // Build ordered column/sequence maps when data changes
  const orderedBeats = useMemo(
    () => sortBeatsInBoardOrder(data.beats, data.acts),
    [data.beats, data.acts]
  );

  useEffect(() => {
    const nextCols: Record<string, BeatItem[]> = {};
    data.acts.forEach((a) => {
      nextCols[a.id] = [];
    });
    orderedBeats.forEach((b) => {
      const key = nextCols[b.act_id] ? b.act_id : data.acts[0]?.id;
      if (key) nextCols[key].push(b);
    });
    boardColumnsRef.current = nextCols;
    setBoardColumns(nextCols);

    const nextSeqs: Record<string, BeatItem[]> = {};
    data.acts.forEach((a) => {
      nextSeqs[`unassigned::${a.id}`] = [];
    });
    data.sequences.forEach((s) => {
      nextSeqs[`seq::${s.id}`] = [];
    });
    orderedBeats.forEach((b) => {
      if (b.sequence_id && nextSeqs[`seq::${b.sequence_id}`]) {
        nextSeqs[`seq::${b.sequence_id}`].push(b);
      } else {
        const uKey = `unassigned::${b.act_id}`;
        if (!nextSeqs[uKey]) nextSeqs[uKey] = [];
        nextSeqs[uKey].push(b);
      }
    });
    seqBucketsRef.current = nextSeqs;
    setSeqBuckets(nextSeqs);
  }, [data.acts, data.sequences, orderedBeats]);

  // Close Manage menu on outside click
  useEffect(() => {
    if (!manageOpen) return;
    const onDown = (e: MouseEvent) => {
      if (manageMenuRef.current && !manageMenuRef.current.contains(e.target as Node)) {
        setManageOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [manageOpen]);

  // Maps
  const threadMap = useMemo(() => new Map(data.threads.map((t) => [t.id, t])), [data.threads]);
  const sequenceMap = useMemo(() => new Map(data.sequences.map((s) => [s.id, s])), [data.sequences]);
  const actMap = useMemo(() => new Map(data.acts.map((a) => [a.id, a])), [data.acts]);
  const sceneMap = useMemo(
    () => new Map((data.scenes_summary || []).map((s) => [s.id, s])),
    [data.scenes_summary]
  );

  // Fuzzy search & filters
  const fuseKeys = useMemo(
    () => [
      { name: 'title', weight: 0.45 },
      { name: 'description', weight: 0.25 },
      { name: 'characters_involved', weight: 0.15 },
      { name: 'location_label', weight: 0.1 },
      { name: 'tags', weight: 0.05 },
    ],
    []
  );
  const fuseHits = useFuseSearch(orderedBeats, fuseKeys, search);

  const hasFilters = Boolean(
    search.trim() || filterThread || filterSequence || filterCharacter || filterStatus || filterLinked !== 'all'
  );

  const filteredHits = useMemo(() => {
    return fuseHits.filter((hit) => {
      const b = hit.item;
      if (filterThread && b.thread_id !== filterThread) return false;
      if (filterSequence === '__unassigned__' && b.sequence_id) return false;
      if (filterSequence && filterSequence !== '__unassigned__' && b.sequence_id !== filterSequence) return false;
      if (filterStatus && b.status.toLowerCase() !== filterStatus.toLowerCase()) return false;
      if (filterLinked === 'linked' && !b.linked_scene_id) return false;
      if (filterLinked === 'unlinked' && b.linked_scene_id) return false;
      if (filterCharacter) {
        const lower = filterCharacter.toLowerCase();
        const inText = (b.characters_involved || '').toLowerCase().includes(lower);
        const inIds = (b.character_ids_json || '').includes(filterCharacter);
        if (!inText && !inIds) return false;
      }
      return true;
    });
  }, [fuseHits, filterThread, filterSequence, filterStatus, filterLinked, filterCharacter]);

  const hitById = useMemo(() => new Map(filteredHits.map((h) => [h.item.id, h])), [filteredHits]);

  const openNewBeat = useCallback(
    (actId?: string, sequenceId?: string | null) => {
      if (!project) return;
      const targetAct = actId || data.acts[0]?.id || '';
      const defThread = data.threads[0];
      setInspectingBeat({
        id: '',
        project_id: project.id,
        act_id: targetAct,
        sequence_id: sequenceId ?? null,
        thread_id: defThread?.id || null,
        beat_type: 'beat',
        title: '',
        description: '',
        characters_involved: '',
        story_purpose: '',
        emotional_tone: '',
        tension_level: 5,
        value_shift: '+ -> -',
        conflict: '',
        important_visual: '',
        int_ext: 'INT.',
        time_of_day: 'DAY',
        location_id: null,
        location_label: '',
        character_ids_json: '[]',
        estimated_duration_sec: 45,
        notes: '',
        status: 'Planned',
        color: defThread?.color || '#D1A75A',
        tags: '',
        tags_json: '[]',
        sort_order: data.beats.length,
        linked_scene_id: null,
        updated_at: new Date().toISOString(),
      });
    },
    [project, data.acts, data.threads, data.beats.length]
  );

  // Keyboard ergonomics: N, /, P, Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (inspectingBeat) setInspectingBeat(null);
        else if (activeModal) setActiveModal(null);
        else if (manageOpen) setManageOpen(false);
        return;
      }
      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openNewBeat();
      } else if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setShowPacingArc((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectingBeat, activeModal, manageOpen, openNewBeat]);

  if (!project) {
    return (
      <Panel className="p-8 text-center">
        <p className="text-sm text-[var(--text-secondary)] mb-3">Select a project first to work on its Beat Board.</p>
        <Button variant="primary" onClick={onGoProjects}>Go to Projects</Button>
      </Panel>
    );
  }

  // Runtime stats
  const totalDurationSec = orderedBeats.reduce((sum, b) => sum + Math.max(5, b.estimated_duration_sec || 45), 0);
  const targetSec = data.project_target_duration_sec || 600;
  const pacingPct = targetSec > 0 ? Math.min(999, Math.round((totalDurationSec / targetSec) * 1000) / 10) : 0;
  const unlinkedCount = orderedBeats.filter((b) => !b.linked_scene_id).length;

  // Actions
  const saveBeat = async (draft: BeatItem) => {
    const payload = {
      act_id: draft.act_id,
      sequence_id: draft.sequence_id || null,
      thread_id: draft.thread_id || null,
      beat_type: draft.beat_type || 'beat',
      title: draft.title.trim(),
      description: draft.description,
      characters_involved: draft.characters_involved,
      story_purpose: draft.story_purpose,
      emotional_tone: draft.emotional_tone,
      tension_level: draft.tension_level ?? 5,
      value_shift: draft.value_shift || '+ -> -',
      conflict: draft.conflict,
      important_visual: draft.important_visual,
      int_ext: draft.int_ext || 'INT.',
      time_of_day: draft.time_of_day || 'DAY',
      location_id: draft.location_id || null,
      location_label: draft.location_label || '',
      character_ids_json: draft.character_ids_json || '[]',
      estimated_duration_sec: Math.max(5, Number(draft.estimated_duration_sec) || 45),
      notes: draft.notes,
      status: draft.status,
      color: draft.color,
      tags: draft.tags,
    };
    if (draft.id) {
      await apiFetch(`/api/beats/${draft.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      toast.success(`Saved "${draft.title}"`);
    } else {
      await apiFetch(`/api/projects/${project.id}/beats`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast.success(`Created "${draft.title}"`);
    }
    setInspectingBeat(null);
    await load();
  };

  const adjustDuration = async (beat: BeatItem, delta: number) => {
    const nextSec = Math.max(5, (beat.estimated_duration_sec || 45) + delta);
    setData((prev) => ({
      ...prev,
      beats: prev.beats.map((b) => (b.id === beat.id ? { ...b, estimated_duration_sec: nextSec } : b)),
    }));
    await apiFetch(`/api/beats/${beat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ estimated_duration_sec: nextSec }),
    });
  };

  const duplicateBeat = async (beat: BeatItem) => {
    await apiFetch(`/api/beats/${beat.id}/duplicate`, { method: 'POST' });
    toast.success(`Duplicated "${beat.title}"`);
    setInspectingBeat(null);
    await load();
  };

  const convertToScene = async (beat: BeatItem) => {
    const sc = await apiFetch<{ id: string; scene_number: number; slugline: string }>(
      `/api/beats/${beat.id}/convert-to-scene`,
      { method: 'POST' }
    );
    toast.success(`Linked to Scene ${sc.scene_number}: ${sc.slugline}`, {
      action: { label: 'Open Screenplay', onClick: () => onNavigate('screenplay') },
    });
    await load();
    if (inspectingBeat?.id === beat.id) {
      setInspectingBeat((prev) => (prev ? { ...prev, linked_scene_id: sc.id } : null));
    }
  };

  const unlinkBeatScene = async (beat: BeatItem) => {
    await apiFetch(`/api/beats/${beat.id}/unlink-scene`, { method: 'POST' });
    toast.info('Unlinked Screenplay scene from beat');
    await load();
    setInspectingBeat((prev) => (prev ? { ...prev, linked_scene_id: null } : null));
  };

  const deleteBeat = async (beat: BeatItem) => {
    const snapshot = { ...beat };
    await apiFetch(`/api/beats/${beat.id}`, { method: 'DELETE' });
    setInspectingBeat(null);
    await load();
    toast.success(`Deleted "${beat.title}"`, {
      action: {
        label: 'Undo',
        onClick: async () => {
          await apiFetch(`/api/projects/${project.id}/beats`, {
            method: 'POST',
            body: JSON.stringify({
              act_id: snapshot.act_id,
              sequence_id: snapshot.sequence_id,
              thread_id: snapshot.thread_id,
              beat_type: snapshot.beat_type || 'beat',
              title: snapshot.title,
              description: snapshot.description,
              characters_involved: snapshot.characters_involved,
              story_purpose: snapshot.story_purpose,
              emotional_tone: snapshot.emotional_tone,
              tension_level: snapshot.tension_level ?? 5,
              value_shift: snapshot.value_shift || '+ -> -',
              conflict: snapshot.conflict,
              important_visual: snapshot.important_visual,
              int_ext: snapshot.int_ext || 'INT.',
              time_of_day: snapshot.time_of_day || 'DAY',
              location_id: snapshot.location_id,
              location_label: snapshot.location_label || '',
              character_ids_json: snapshot.character_ids_json || '[]',
              estimated_duration_sec: snapshot.estimated_duration_sec || 45,
              notes: snapshot.notes,
              status: snapshot.status,
              color: snapshot.color,
              tags: snapshot.tags,
              linked_scene_id: snapshot.linked_scene_id,
            }),
          });
          await load();
          toast.success(`Restored "${snapshot.title}"`);
        },
      },
    });
  };

  const persistActBoardMove = async (cols: Record<string, BeatItem[]>) => {
    const updates: Array<{ id: string; act_id: string; sort_order: number }> = [];
    Object.entries(cols).forEach(([actId, list]) => {
      list.forEach((b, idx) => {
        updates.push({ id: b.id, act_id: actId, sort_order: idx });
      });
    });
    if (updates.length === 0) return;
    await apiFetch(`/api/projects/${project.id}/beats/reorder`, {
      method: 'POST',
      body: JSON.stringify(updates),
    });
    await load();
  };

  const persistSequenceBucketMove = async (buckets: Record<string, BeatItem[]>) => {
    const updates: Array<{ id: string; act_id: string; sequence_id: string | null; sort_order: number }> = [];
    Object.entries(buckets).forEach(([bucketId, list]) => {
      const isSeq = bucketId.startsWith('seq::');
      const rawId = bucketId.split('::')[1] || '';
      const targetSeq = isSeq ? sequenceMap.get(rawId) : undefined;
      const targetActId = isSeq ? targetSeq?.act_id : rawId;
      list.forEach((b, idx) => {
        updates.push({
          id: b.id,
          act_id: targetActId || b.act_id,
          sequence_id: isSeq ? rawId : null,
          sort_order: idx,
        });
      });
    });
    if (updates.length === 0) return;
    await apiFetch(`/api/projects/${project.id}/beats/reorder`, {
      method: 'POST',
      body: JSON.stringify(updates),
    });
    await load();
  };

  const nudgeListBeat = async (beatIndex: number, dir: -1 | 1) => {
    const targetIdx = beatIndex + dir;
    if (targetIdx < 0 || targetIdx >= orderedBeats.length) return;
    const copy = [...orderedBeats];
    const [moved] = copy.splice(beatIndex, 1);
    const neighbor = orderedBeats[targetIdx];
    moved.act_id = neighbor.act_id;
    copy.splice(targetIdx, 0, moved);
    const payload = copy.map((b, idx) => ({ id: b.id, act_id: b.act_id, sort_order: idx }));
    await apiFetch(`/api/projects/${project.id}/beats/reorder`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await load();
  };

  const handleBulkConvert = async (sequenceId?: string) => {
    const res = await apiFetch<{ converted_count: number; skipped_count: number }>(
      `/api/beats/${project.id}/bulk-convert`,
      {
        method: 'POST',
        body: JSON.stringify(sequenceId ? { sequence_id: sequenceId } : {}),
      }
    );
    if (res.converted_count > 0) {
      toast.success(`Converted ${res.converted_count} beats into Screenplay scenes`, {
        action: { label: 'Open Screenplay', onClick: () => onNavigate('screenplay') },
      });
    } else {
      toast.info('All matching beats already have linked Screenplay scenes.');
    }
    await load();
  };

  const handleSyncSceneOrder = async () => {
    const res = await apiFetch<{
      ok: boolean;
      requires_confirmation?: boolean;
      locked_scenes?: Array<{ scene_number: number; slugline: string }>;
      message?: string;
    }>(`/api/beats/${project.id}/sync-scene-order`, {
      method: 'POST',
      body: JSON.stringify({ confirm_locked: false }),
    });
    if (res.requires_confirmation) {
      const ok = window.confirm(
        res.message || 'Some Screenplay scenes are Locked. Confirm reordering them to match Beat Board?'
      );
      if (!ok) return;
      await apiFetch(`/api/beats/${project.id}/sync-scene-order`, {
        method: 'POST',
        body: JSON.stringify({ confirm_locked: true }),
      });
    }
    toast.success('Synced Screenplay scene order to match Beat Board!');
    await load();
  };

  // Cumulative timecodes for List view
  const listRowsWithTc = (() => {
    let cursor = 0;
    return filteredHits.map((hit) => {
      const dur = Math.max(5, hit.item.estimated_duration_sec || 45);
      const start = cursor;
      cursor += dur;
      return { hit, startTc: formatTimecode(start), endTc: formatTimecode(cursor) };
    });
  })();

  const wsBadgeLabel = !data.workspace_status?.connected
    ? 'Offline / Local-Only'
    : data.workspace_status?.linked
    ? `Beat Sheet: ${data.workspace_status.link?.sync_status || 'Synced'}`
    : 'Link Beat Sheet';

  return (
    <div className="space-y-4">
      {/* Fixed Zero-Jump Header Strip */}
      <div className="min-h-[40px] flex items-center justify-between gap-3 flex-nowrap">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-[var(--text-primary)] tracking-tight truncate">Beat Board</h2>
          <div className="flex items-center gap-2 mt-0.5 text-xs text-[var(--text-secondary)] flex-nowrap overflow-hidden">
            <span>{pluralizeBeats(orderedBeats.length)}</span>
            <span className="text-[var(--text-muted)]">•</span>
            <span
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono-time text-[11px] text-[var(--mandali-gold-ink)]"
              title="Total beat duration vs. Slate target duration"
            >
              <Clock className="w-3 h-3" />
              {formatTimecode(totalDurationSec)} / {formatTimecode(targetSec)} ({pacingPct}%)
            </span>
            {projectParts.length > 1 && (
              <div className="inline-flex items-center gap-1 ml-1">
                <button
                  type="button"
                  onClick={() => setFilterPartId('all')}
                  className={`rounded-full px-2 py-0.5 text-[10px] border cursor-pointer ${
                    filterPartId === 'all'
                      ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)] font-semibold'
                      : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  All Parts
                </button>
                {projectParts.map((pt) => {
                  const cnt = orderedBeats.filter((b) => (beatPartMap[b.id] || 'part-1') === pt.id).length;
                  return (
                    <button
                      key={pt.id}
                      type="button"
                      onClick={() => setFilterPartId(pt.id)}
                      className={`rounded-full px-2 py-0.5 text-[10px] border cursor-pointer ${
                        filterPartId === pt.id
                          ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)] font-semibold'
                          : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      {pt.name}{cnt > 0 ? ` (${cnt})` : ''}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Board / List / Sequences Animated Segmented Tabs */}
          <AnimatedSegmentedTabs
            groupId="beat-board-view-mode"
            value={viewMode}
            onChange={setViewMode}
            items={[
              { id: 'board', label: 'Board', icon: <Columns3 className="w-3.5 h-3.5" /> },
              { id: 'list', label: 'List', icon: <ListIcon className="w-3.5 h-3.5" /> },
              { id: 'sequences', label: 'Sequences', icon: <Layers className="w-3.5 h-3.5" /> },
            ]}
          />

          <Button
            size="sm"
            variant={showPacingArc ? 'gold' : 'secondary'}
            onClick={() => setShowPacingArc((v) => !v)}
            title="Toggle Pacing & Tension Studio (Shortcut: P)"
          >
            <Activity className="w-3.5 h-3.5" /> Pacing Arc
          </Button>

          {/* + Manage Popover */}
          <div className="relative" ref={manageMenuRef}>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setManageOpen((v) => !v)}
            >
              + Manage <ChevronDown className="w-3.5 h-3.5" />
            </Button>
            {manageOpen && (
              <div className="absolute right-0 mt-1.5 w-64 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 z-30 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setManageOpen(false);
                    setActiveModal({ type: 'act' });
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                >
                  Add Act
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageOpen(false);
                    setActiveModal({ type: 'sequence' });
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                >
                  Add Sequence
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageOpen(false);
                    setActiveModal({ type: 'template' });
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                >
                  Apply Structure Template…
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageOpen(false);
                    setActiveModal({ type: 'pull' });
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                >
                  Pull from Idea Vault / Mind Studio
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManageOpen(false);
                    setActiveModal({ type: 'ai' });
                  }}
                  className="w-full text-left px-2.5 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--mandali-gold-ink)] flex items-center justify-between cursor-pointer border-t border-[var(--border-subtle)] mt-1 pt-1.5"
                >
                  <span>AI Beat Coach</span>
                  <Sparkles className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => setActiveModal({ type: 'sheets' })}
            title="Google Sheets Beat Sheet sync status"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> {wsBadgeLabel}
          </Button>

          {unlinkedCount > 0 && (
            <Button
              size="sm"
              variant="gold"
              onClick={() => handleBulkConvert()}
              title={`Convert ${unlinkedCount} unlinked beat(s) into Screenplay scenes`}
            >
              <Film className="w-3.5 h-3.5" /> Push Unlinked → Screenplay ({unlinkedCount})
            </Button>
          )}

          <Button
            size="sm"
            variant="primary"
            onClick={() => openNewBeat()}
            title="Create Beat (Shortcut: N)"
          >
            <Plus className="w-3.5 h-3.5" /> New Beat
          </Button>
        </div>
      </div>

      {/* Proportional ReUI-Style Act Pacing Strip */}
      {data.acts.length > 0 && (
        <Panel className="p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold uppercase tracking-[0.12em] text-[var(--mandali-gold-ink)]">
              Act Pacing Strip
            </span>
            <span className="font-mono-time text-[var(--text-muted)]">
              {formatTimecode(totalDurationSec)} / {formatTimecode(targetSec)} target ({pacingPct}%)
            </span>
          </div>
          <div className="w-full h-3 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden flex">
            {data.acts.map((act) => {
              const actBeats = orderedBeats.filter((b) => b.act_id === act.id);
              const actSec = actBeats.reduce((sum, b) => sum + Math.max(5, b.estimated_duration_sec || 45), 0);
              const linkedCount = actBeats.filter((b) => b.linked_scene_id).length;
              const basis = Math.max(targetSec, totalDurationSec, 1);
              const pct = (actSec / basis) * 100;
              if (pct <= 0) return null;
              return (
                <StudioTooltip
                  key={act.id}
                  label={`${act.title}: ${formatTimecode(actSec)} • ${pluralizeBeats(actBeats.length)} • ${linkedCount} linked`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const el = document.querySelector(`[data-act-id="${act.id}"]`);
                      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                    }}
                    className="h-full transition-opacity hover:opacity-85 cursor-pointer border-r border-black/25 last:border-r-0"
                    style={{
                      width: `${Math.max(pct, 2)}%`,
                      backgroundColor: act.color || 'var(--mandali-gold)',
                    }}
                    aria-label={`Jump to ${act.title}`}
                  />
                </StudioTooltip>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
            {data.acts.map((act) => {
              const actBeats = orderedBeats.filter((b) => b.act_id === act.id);
              const actSec = actBeats.reduce((sum, b) => sum + Math.max(5, b.estimated_duration_sec || 45), 0);
              const linkedCount = actBeats.filter((b) => b.linked_scene_id).length;
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => {
                    const el = document.querySelector(`[data-act-id="${act.id}"]`);
                    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                  }}
                  className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: act.color || 'var(--mandali-gold)' }}
                  />
                  <span className="font-medium">{act.title}</span>
                  <span className="font-mono-time text-[10px] text-[var(--text-muted)]">
                    {formatTimecode(actSec)} · {linkedCount}/{actBeats.length} linked
                  </span>
                </button>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Conditional Scene Order Mismatch Banner */}
      {data.scene_order_mismatch && (
        <div className="rounded-[6px] border border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)]/25 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[var(--text-primary)]">
            <AlertTriangle className="w-4 h-4 text-[var(--mandali-gold-ink)] shrink-0" />
            <span>
              Linked beats were rearranged out of Screenplay scene order. Sync Screenplay scene numbers to match?
            </span>
          </div>
          <Button size="sm" variant="gold" onClick={handleSyncSceneOrder}>
            Sync Scene Order
          </Button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <Panel className="p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
            <Input
              ref={searchInputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search beats, characters, location… (/)"
              className="pl-8 pr-7 font-telugu"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="w-36 shrink-0">
            <Select
              value={filterThread}
              onChange={(e) => setFilterThread(e.target.value)}
              aria-label="Filter by Plot Thread"
            >
              <option value="">All Threads</option>
              {data.threads.map((t) => (
                <option key={t.id} value={t.id}>{t.title}</option>
              ))}
            </Select>
          </div>

          <div className="w-36 shrink-0">
            <Select
              value={filterSequence}
              onChange={(e) => setFilterSequence(e.target.value)}
              aria-label="Filter by Sequence"
            >
              <option value="">All Sequences</option>
              <option value="__unassigned__">Unassigned</option>
              {data.sequences.map((s) => (
                <option key={s.id} value={s.id}>{s.title}</option>
              ))}
            </Select>
          </div>

          <div className="w-36 shrink-0">
            <Select
              value={filterCharacter}
              onChange={(e) => setFilterCharacter(e.target.value)}
              aria-label="Filter by Character"
            >
              <option value="">All Characters</option>
              {(entities?.characters || []).map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </Select>
          </div>

          <div className="w-28 shrink-0">
            <Select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              aria-label="Filter by Status"
            >
              <option value="">All Status</option>
              {['Idea', 'Planned', 'Draft', 'Locked', 'Scripted'].map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </Select>
          </div>

          <div className="w-32 shrink-0">
            <Select
              value={filterLinked}
              onChange={(e) => setFilterLinked(e.target.value as typeof filterLinked)}
              aria-label="Filter by Linked Scene"
            >
              <option value="all">All Links</option>
              <option value="linked">Linked Scene</option>
              <option value="unlinked">Unlinked Only</option>
            </Select>
          </div>

          {hasFilters && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSearch('');
                setFilterThread('');
                setFilterSequence('');
                setFilterCharacter('');
                setFilterStatus('');
                setFilterLinked('all');
              }}
            >
              Reset ({filteredHits.length})
            </Button>
          )}
        </div>
      </Panel>

      {/* Collapsible Pacing & Tension Studio (Recharts v3) */}
      <AnimatePresence>
        {showPacingArc && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
          >
            <PacingStudioCharts
              acts={data.acts}
              beats={orderedBeats}
              threads={data.threads}
              onSelectBeat={(b) => setInspectingBeat(b)}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* BOARD VIEW */}
      {viewMode === 'board' && (
        <DragDropProvider
          onDragStart={() => {
            boardSnapshotRef.current = boardColumnsRef.current;
          }}
          onDragOver={(event) => {
            setBoardColumns((prev) => {
              const next = move(prev, event);
              boardColumnsRef.current = next;
              return next;
            });
          }}
          onDragEnd={(event) => {
            if (event.canceled) {
              if (boardSnapshotRef.current) {
                boardColumnsRef.current = boardSnapshotRef.current;
                setBoardColumns(boardSnapshotRef.current);
              }
              boardSnapshotRef.current = null;
              return;
            }
            const next = boardColumnsRef.current;
            boardSnapshotRef.current = null;
            persistActBoardMove(next);
          }}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
            {data.acts.map((act) => {
              const rawBeats = boardColumns[act.id] || [];
              const visibleHits = hasFilters
                ? rawBeats.map((b) => hitById.get(b.id)).filter((h): h is SearchHit<BeatItem> => Boolean(h))
                : rawBeats.map((b) => hitById.get(b.id) || { item: b });
              const actDuration = rawBeats.reduce((sum, b) => sum + Math.max(5, b.estimated_duration_sec || 45), 0);

              return (
                <ActColumnContainer
                  key={act.id}
                  act={act}
                  beatsCount={visibleHits.length}
                  actSeconds={actDuration}
                  canDelete={data.acts.length > 1}
                  onDeleteAct={async () => {
                    await apiFetch(`/api/acts/${act.id}`, { method: 'DELETE' });
                    toast.success(`Deleted ${act.title}`);
                    await load();
                  }}
                  onAddBeat={() => openNewBeat(act.id)}
                  onAiSuggest={() => setActiveModal({ type: 'ai', focusActId: act.id })}
                >
                  {visibleHits.map((hit, idx) => (
                    <SortableBeatCard
                      key={hit.item.id}
                      hit={hit}
                      index={idx}
                      groupKey={act.id}
                      threadMap={threadMap}
                      sequenceMap={sequenceMap}
                      sceneMap={sceneMap}
                      dragDisabled={hasFilters}
                      onInspect={(b) => setInspectingBeat(b)}
                      onAdjustDuration={adjustDuration}
                      onConvertScene={convertToScene}
                      onOpenScreenplay={() => onNavigate('screenplay')}
                    />
                  ))}
                </ActColumnContainer>
              );
            })}
          </div>
        </DragDropProvider>
      )}

      {/* LIST VIEW (Cumulative Running Pacing Sheet) */}
      {viewMode === 'list' && (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2.5 w-14">#</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">In → Out</th>
                  <th className="px-3 py-2.5">Beat Title</th>
                  <th className="px-3 py-2.5">Act / Sequence</th>
                  <th className="px-3 py-2.5">Thread</th>
                  <th className="px-3 py-2.5">Location</th>
                  <th className="px-3 py-2.5">Characters</th>
                  <th className="px-3 py-2.5">Tension</th>
                  <th className="px-3 py-2.5">Duration</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Scene</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {listRowsWithTc.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-[var(--text-muted)]">
                      No beats match your current filters.
                    </td>
                  </tr>
                ) : (
                  listRowsWithTc.map(({ hit, startTc, endTc }, idx) => {
                    const b = hit.item;
                    const th = b.thread_id ? threadMap.get(b.thread_id) : undefined;
                    const act = actMap.get(b.act_id);
                    const seq = b.sequence_id ? sequenceMap.get(b.sequence_id) : undefined;
                    const linkedSc = b.linked_scene_id ? sceneMap.get(b.linked_scene_id) : undefined;
                    const tens = b.tension_level ?? 5;

                    return (
                      <tr
                        key={b.id}
                        onClick={() => setInspectingBeat(b)}
                        className="hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-2.5 font-mono-time text-[var(--text-muted)]" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-1">
                            <span>{idx + 1}</span>
                            {!hasFilters && (
                              <div className="flex flex-col">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => nudgeListBeat(idx, -1)}
                                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-25 cursor-pointer"
                                  title="Move up"
                                >
                                  <ArrowUp className="w-2.5 h-2.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === orderedBeats.length - 1}
                                  onClick={() => nudgeListBeat(idx, 1)}
                                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-25 cursor-pointer"
                                  title="Move down"
                                >
                                  <ArrowDown className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono-time whitespace-nowrap text-[var(--mandali-gold-ink)]">
                          {startTc} → {endTc}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-[var(--text-primary)] font-telugu max-w-[220px]">
                          <HighlightMatch text={b.title} matches={hit.matches} fieldKey="title" />
                        </td>
                        <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                          <div>{act?.title || 'Act'}</div>
                          {seq && <div className="text-[10px] text-[var(--text-muted)]">{seq.title}</div>}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: resolveThreadColor(b, threadMap) }}
                            />
                            <span className="truncate max-w-[100px]">{th?.thread_type || 'Main'}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono-time text-[11px] text-[var(--text-muted)]">
                          {b.int_ext || 'INT.'} {b.location_label || '—'} - {b.time_of_day || 'DAY'}
                        </td>
                        <td className="px-3 py-2.5 text-[var(--text-secondary)] max-w-[140px] truncate">
                          {b.characters_involved || '—'}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <div className="w-12 h-1.5 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[var(--mandali-gold)]"
                                style={{ width: `${tens * 10}%` }}
                              />
                            </div>
                            <span className="font-mono-time text-[10px] text-[var(--text-muted)]">{tens}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono-time" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 py-0.5">
                            <button
                              type="button"
                              onClick={() => adjustDuration(b, -15)}
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <span className="min-w-[26px] text-center">{b.estimated_duration_sec}s</span>
                            <button
                              type="button"
                              onClick={() => adjustDuration(b, 15)}
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={statusTone(b.status)}>{b.status}</Badge>
                        </td>
                        <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                          {b.linked_scene_id ? (
                            <Button size="sm" variant="gold" onClick={() => onNavigate('screenplay')}>
                              {linkedSc ? `Open Sc ${linkedSc.scene_number}` : 'Open Scene'}
                            </Button>
                          ) : (
                            <Button size="sm" variant="secondary" onClick={() => convertToScene(b)}>
                              → Scene
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot className="sticky bottom-0 border-t border-[var(--border-strong)] bg-[var(--bg-canvas)] text-xs font-medium">
                <tr>
                  <td colSpan={11} className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[var(--text-secondary)]">
                        Showing {pluralizeBeats(filteredHits.length)}
                      </span>
                      <div className="flex flex-wrap items-center gap-4 font-mono-time">
                        <span className="text-[var(--mandali-gold-ink)]">
                          Total Runtime: {formatTimecode(totalDurationSec)} / {formatTimecode(targetSec)} ({pacingPct}%)
                        </span>
                        <span className="text-[var(--text-muted)]">
                          Unlinked: {unlinkedCount}
                        </span>
                      </div>
                    </div>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
      )}

      {/* SEQUENCES VIEW (Mini-Arc Clusters + Unassigned Beats Tray) */}
      {viewMode === 'sequences' && (
        <DragDropProvider
          onDragStart={() => {
            seqSnapshotRef.current = seqBucketsRef.current;
          }}
          onDragOver={(event) => {
            setSeqBuckets((prev) => {
              const next = move(prev, event);
              seqBucketsRef.current = next;
              return next;
            });
          }}
          onDragEnd={(event) => {
            if (event.canceled) {
              if (seqSnapshotRef.current) {
                seqBucketsRef.current = seqSnapshotRef.current;
                setSeqBuckets(seqSnapshotRef.current);
              }
              seqSnapshotRef.current = null;
              return;
            }
            const next = seqBucketsRef.current;
            seqSnapshotRef.current = null;
            persistSequenceBucketMove(next);
          }}
        >
          <div className="space-y-5">
            {data.acts.map((act) => {
              const actSeqs = data.sequences.filter((s) => s.act_id === act.id);
              const unassignedId = `unassigned::${act.id}`;
              const unassignedBeats = seqBuckets[unassignedId] || [];
              const visibleUnassigned = hasFilters
                ? unassignedBeats.map((b) => hitById.get(b.id)).filter((h): h is SearchHit<BeatItem> => Boolean(h))
                : unassignedBeats.map((b) => hitById.get(b.id) || { item: b });

              return (
                <div key={act.id} className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: act.color || '#D1A75A' }}
                      />
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{act.title}</h3>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setActiveModal({ type: 'sequence', defaultActId: act.id })}
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Sequence in {act.title}
                    </Button>
                  </div>

                  {actSeqs.map((seq) => {
                    const bucketId = `seq::${seq.id}`;
                    const rawSeqBeats = seqBuckets[bucketId] || [];
                    const visibleSeqBeats = hasFilters
                      ? rawSeqBeats.map((b) => hitById.get(b.id)).filter((h): h is SearchHit<BeatItem> => Boolean(h))
                      : rawSeqBeats.map((b) => hitById.get(b.id) || { item: b });
                    const seqDur = rawSeqBeats.reduce((sum, b) => sum + Math.max(5, b.estimated_duration_sec || 45), 0);

                    return (
                      <SequenceBucketContainer
                        key={seq.id}
                        bucketId={bucketId}
                        title={seq.title}
                        subtitle={seq.goal || seq.description}
                        color={seq.color || '#5A8FD1'}
                        beatsCount={visibleSeqBeats.length}
                        bucketSeconds={seqDur}
                        collapsed={collapsedSeqs.has(bucketId)}
                        onToggleCollapse={() =>
                          setCollapsedSeqs((prev) => {
                            const next = new Set(prev);
                            if (next.has(bucketId)) next.delete(bucketId);
                            else next.add(bucketId);
                            return next;
                          })
                        }
                        onAddBeat={() => openNewBeat(act.id, seq.id)}
                        onConvertSequence={() => handleBulkConvert(seq.id)}
                        onDeleteSequence={async () => {
                          await apiFetch(`/api/sequences/${seq.id}`, { method: 'DELETE' });
                          toast.info(`Removed sequence "${seq.title}" (beats moved to Unassigned)`);
                          await load();
                        }}
                      >
                        {visibleSeqBeats.map((hit, idx) => (
                          <SortableBeatCard
                            key={hit.item.id}
                            hit={hit}
                            index={idx}
                            groupKey={bucketId}
                            threadMap={threadMap}
                            sequenceMap={sequenceMap}
                            sceneMap={sceneMap}
                            dragDisabled={hasFilters}
                            onInspect={(b) => setInspectingBeat(b)}
                            onAdjustDuration={adjustDuration}
                            onConvertScene={convertToScene}
                            onOpenScreenplay={() => onNavigate('screenplay')}
                          />
                        ))}
                      </SequenceBucketContainer>
                    );
                  })}

                  {/* Always show Unassigned Beats tray when any unassigned beats exist OR when no sequences exist */}
                  {(visibleUnassigned.length > 0 || actSeqs.length === 0) && (
                    <SequenceBucketContainer
                      bucketId={unassignedId}
                      title="Unassigned Beats"
                      subtitle={`Beats in ${act.title} not yet assigned to a sequence`}
                      color="#6B7280"
                      beatsCount={visibleUnassigned.length}
                      bucketSeconds={unassignedBeats.reduce(
                        (sum, b) => sum + Math.max(5, b.estimated_duration_sec || 45),
                        0
                      )}
                      collapsed={collapsedSeqs.has(unassignedId)}
                      onToggleCollapse={() =>
                        setCollapsedSeqs((prev) => {
                          const next = new Set(prev);
                          if (next.has(unassignedId)) next.delete(unassignedId);
                          else next.add(unassignedId);
                          return next;
                        })
                      }
                      onAddBeat={() => openNewBeat(act.id, null)}
                    >
                      {visibleUnassigned.map((hit, idx) => (
                        <SortableBeatCard
                          key={hit.item.id}
                          hit={hit}
                          index={idx}
                          groupKey={unassignedId}
                          threadMap={threadMap}
                          sequenceMap={sequenceMap}
                          sceneMap={sceneMap}
                          dragDisabled={hasFilters}
                          onInspect={(b) => setInspectingBeat(b)}
                          onAdjustDuration={adjustDuration}
                          onConvertScene={convertToScene}
                          onOpenScreenplay={() => onNavigate('screenplay')}
                        />
                      ))}
                    </SequenceBucketContainer>
                  )}
                </div>
              );
            })}
          </div>
        </DragDropProvider>
      )}

      {/* Beat Inspector Slide-Over Drawer */}
      <BeatInspectorDrawer
        beat={inspectingBeat}
        acts={data.acts}
        sequences={data.sequences}
        threads={data.threads}
        entities={entities}
        sceneMap={sceneMap}
        onClose={() => setInspectingBeat(null)}
        onSave={saveBeat}
        onDuplicate={duplicateBeat}
        onConvertScene={convertToScene}
        onUnlinkScene={unlinkBeatScene}
        onOpenScreenplay={() => onNavigate('screenplay')}
        onDelete={deleteBeat}
      />

      {/* Manage / Templates / Pull / AI Coach / Google Sheets Dialogs */}
      <BeatBoardDialogs
        modal={activeModal}
        projectId={project.id}
        acts={data.acts}
        workspaceStatus={data.workspace_status}
        onClose={() => setActiveModal(null)}
        onRefresh={load}
        onCreateAct={async (title, targetPct, color) => {
          await apiFetch(`/api/projects/${project.id}/acts`, {
            method: 'POST',
            body: JSON.stringify({ title, target_pct: targetPct, color }),
          });
          toast.success(`Added Act "${title}"`);
          await load();
        }}
        onCreateSequence={async (actId, title, goal, color) => {
          await apiFetch(`/api/projects/${project.id}/sequences`, {
            method: 'POST',
            body: JSON.stringify({ act_id: actId, title, goal, color }),
          });
          toast.success(`Added Sequence "${title}"`);
          await load();
        }}
        onInsertSuggestedBeat={async (sug) => {
          const matchedAct =
            data.acts.find((a) => a.title.toLowerCase().includes(sug.act_title.toLowerCase())) || data.acts[0];
          if (!matchedAct) return;
          await apiFetch(`/api/projects/${project.id}/beats`, {
            method: 'POST',
            body: JSON.stringify({
              act_id: matchedAct.id,
              thread_id: data.threads[0]?.id || null,
              beat_type: sug.beat_type || 'beat',
              title: sug.title,
              description: sug.description,
              tension_level: sug.tension_level,
              value_shift: sug.value_shift,
              estimated_duration_sec: sug.estimated_duration_sec,
              int_ext: sug.int_ext,
              time_of_day: sug.time_of_day,
              status: 'Idea',
            }),
          });
          toast.success(`Inserted "${sug.title}" into ${matchedAct.title}`);
          await load();
        }}
        onPullItemAsBeat={async (title, description, actId, tags) => {
          await apiFetch(`/api/projects/${project.id}/beats`, {
            method: 'POST',
            body: JSON.stringify({
              act_id: actId,
              thread_id: data.threads[0]?.id || null,
              title: title.slice(0, 200),
              description,
              tags: tags || '',
              status: 'Idea',
            }),
          });
          toast.success(`Imported "${title}" to Beat Board`);
          await load();
        }}
        onSheetsSync={async (action, existingSheetId) => {
          const res = await apiFetch<{ ok?: boolean; error?: string; offline?: boolean }>(
            `/api/beats/${project.id}/google-sheets/sync`,
            {
              method: 'POST',
              body: JSON.stringify({ action, existing_sheet_id: existingSheetId || '' }),
            }
          );
          if (res.ok === false) {
            toast.error(res.error || 'Sync failed');
          } else {
            toast.success(`Beat Sheet ${action} complete`);
          }
          await load();
        }}
      />
    </div>
  );
};
