import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DragDropProvider, useDroppable } from '@dnd-kit/react';
import { toast } from 'sonner';
import {
  Bookmark,
  ChevronDown,
  Clock,
  CloudUpload,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  FolderKanban,
  HelpCircle,
  Lock,
  Magnet,
  Maximize2,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat,
  Scissors,
  SkipBack,
  StepBack,
  StepForward,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import { apiFetch, mediaUrl } from '@/lib/api';
import {
  AudioMarkerItem,
  AudioTrackItem,
  ModuleId,
  Project,
  SceneItem,
  ShotItem,
  StoryboardPanelItem,
  StudioBinData,
  StudioBinItem,
  TimelineElementItem,
  TimelineMarkerItem,
  TimelineSequenceItem,
  TimelineTrackItem,
} from '@/lib/types';
import { Button, Input, Panel, Select } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { EmptyState } from '@/components/shared/StudioChrome';
import { AnimaticMonitor } from './AnimaticMonitor';
import { ClipInspectorDrawer } from './ClipInspectorDrawer';
import { ClipWaveform } from './ClipWaveform';
import { StudioBinDrawer } from './StudioBinDrawer';
import { TimelineRuler } from './TimelineRuler';
import {
  countTrackOverlaps,
  formatExactMs,
  formatShortSec,
  formatSmpte,
  parseTimecodeToMs,
  previewTrackLayout,
  resolveTrackKindForEntity,
  snapTimeMs,
  TIMELINE_FPS_OPTIONS,
  TRACK_KIND_META,
} from './timelineUtils';

interface Props {
  project: Project | null;
  onGoProjects: () => void;
  onNavigate?: (module: ModuleId) => void;
}

interface DragInteraction {
  clipId: string;
  mode: 'move' | 'trim-left' | 'trim-right';
  originClientX: number;
  originStartMs: number;
  originEndMs: number;
  originTrackId: string;
  draftStartMs: number;
  draftEndMs: number;
  draftTrackId: string;
  guideMs: number | null;
}

interface TrackLaneRowProps {
  track: TimelineTrackItem;
  clips: TimelineElementItem[];
  pxPerSec: number;
  totalMs: number;
  selectedClipId: string | null;
  dragState: DragInteraction | null;
  overlapMode: string;
  anySoloActive: boolean;
  peaksByAudioId: Map<string, number[]>;
  thumbByClipId: Map<string, string>;
  outOfSyncByClipId: Map<string, number>;
  isEditingTrackName: boolean;
  editingTrackName: string;
  onStartEditTrackName: () => void;
  onChangeEditTrackName: (val: string) => void;
  onCommitTrackName: () => void;
  onCancelTrackName: () => void;
  onUpdateTrack: (patch: Partial<TimelineTrackItem>) => void;
  onStartClipPointer: (
    e: React.PointerEvent,
    clip: TimelineElementItem,
    mode: 'move' | 'trim-left' | 'trim-right'
  ) => void;
  onSelectClip: (clip: TimelineElementItem) => void;
  dropGhostStartMs: number | null;
}

const TrackLaneRow: React.FC<TrackLaneRowProps> = ({
  track,
  clips,
  pxPerSec,
  selectedClipId,
  dragState,
  overlapMode,
  anySoloActive,
  peaksByAudioId,
  thumbByClipId,
  outOfSyncByClipId,
  isEditingTrackName,
  editingTrackName,
  onStartEditTrackName,
  onChangeEditTrackName,
  onCommitTrackName,
  onCancelTrackName,
  onUpdateTrack,
  onStartClipPointer,
  onSelectClip,
  dropGhostStartMs,
}) => {
  const { ref: dropRef, isDropTarget } = useDroppable({
    id: `track::${track.id}`,
    data: { track },
  });

  const isAudioKind = track.track_kind === 'audio' || track.track_kind === 'dialogue';
  const [showVol, setShowVol] = useState(false);

  const activeLayout = useMemo(() => {
    if (!dragState || dragState.draftTrackId !== track.id) return null;
    const existsInTrack = clips.some((c) => c.id === dragState.clipId);
    const base = existsInTrack
      ? clips
      : [
          ...clips,
          {
            id: dragState.clipId,
            project_id: track.project_id,
            sequence_id: track.sequence_id,
            track_id: track.id,
            title: '',
            element_type: track.track_type,
            start_ms: dragState.draftStartMs,
            end_ms: dragState.draftEndMs,
            source_in_ms: 0,
            source_out_ms: null,
            color: track.color,
            notes: '',
            scene_id: null,
            shot_id: null,
            audio_section_id: null,
            audio_marker_id: null,
            linked_entity_type: null,
            linked_entity_id: null,
            source_snapshot_duration_ms: null,
            opacity: 1,
            gain: 1,
            locked: false,
          } as TimelineElementItem,
        ];
    return previewTrackLayout(base, dragState.clipId, dragState.draftStartMs, dragState.draftEndMs, overlapMode);
  }, [dragState, track, clips, overlapMode]);

  const effectiveDimmed =
    track.is_hidden || (isAudioKind && (track.is_muted || (anySoloActive && !track.is_solo)));

  return (
    <div
      data-track-row="true"
      data-track-id={track.id}
      className={`flex border-b border-[var(--border-subtle)] last:border-b-0 min-h-[60px] transition-opacity ${
        effectiveDimmed ? 'opacity-50' : 'opacity-100'
      }`}
    >
      {/* Rich Track Header */}
      <div className="sticky left-0 z-10 flex w-[196px] shrink-0 flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-6 w-[3px] shrink-0 rounded-full" style={{ backgroundColor: track.color }} />
            {isEditingTrackName ? (
              <input
                autoFocus
                value={editingTrackName}
                onChange={(e) => onChangeEditTrackName(e.target.value)}
                onBlur={onCommitTrackName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onCommitTrackName();
                  if (e.key === 'Escape') onCancelTrackName();
                }}
                className="w-28 rounded bg-[var(--bg-canvas)] px-1 py-0.5 text-xs text-[var(--text-primary)] outline-none ring-1 ring-[var(--mandali-gold)]"
              />
            ) : (
              <span
                onDoubleClick={onStartEditTrackName}
                title={`${track.name} (double-click to rename)`}
                className="truncate text-xs font-semibold text-[var(--text-primary)] cursor-text"
              >
                {track.name}
              </span>
            )}
          </div>
          <span className="font-mono text-[9px] uppercase text-[var(--text-muted)]">
            {clips.length}
          </span>
        </div>

        <div className="mt-1 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            {isAudioKind ? (
              <>
                <button
                  type="button"
                  onClick={() => onUpdateTrack({ is_muted: !track.is_muted })}
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                    track.is_muted
                      ? 'bg-[var(--mithra-red)] text-white'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                  title="Mute track (M)"
                >
                  M
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateTrack({ is_solo: !track.is_solo })}
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold transition-colors ${
                    track.is_solo
                      ? 'bg-[var(--mandali-gold)] text-[#111216]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                  title="Solo track (S)"
                >
                  S
                </button>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowVol((v) => !v)}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]"
                    title={`Track volume (${Math.round((track.volume ?? 1) * 100)}%)`}
                    aria-label={`Track volume for ${track.name}`}
                  >
                    {track.is_muted || track.volume === 0 ? (
                      <VolumeX className="h-3 w-3" />
                    ) : (
                      <Volume2 className="h-3 w-3" />
                    )}
                  </button>
                  {showVol && (
                    <div className="absolute left-0 top-6 z-30 flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 shadow-xl">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={track.volume ?? 1}
                        onChange={(e) => onUpdateTrack({ volume: Number(e.target.value) })}
                        className="w-20 accent-[var(--mandali-gold)]"
                      />
                      <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                        {Math.round((track.volume ?? 1) * 100)}%
                      </span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onUpdateTrack({ is_hidden: !track.is_hidden })}
                className={`rounded p-1 transition-colors ${
                  track.is_hidden
                    ? 'bg-[var(--bg-canvas)] text-[var(--status-danger)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]'
                }`}
                title={track.is_hidden ? 'Show lane in Animatic Monitor' : 'Hide lane from Animatic Monitor'}
                aria-label={`Toggle visibility for ${track.name}`}
              >
                {track.is_hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onUpdateTrack({ is_locked: !track.is_locked })}
            className={`rounded p-1 transition-colors ${
              track.is_locked
                ? 'bg-[var(--mithra-red-soft)] text-[var(--mithra-red)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]'
            }`}
            title={track.is_locked ? 'Unlock track' : 'Lock track'}
            aria-label={track.is_locked ? `Unlock ${track.name}` : `Lock ${track.name}`}
          >
            {track.is_locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {/* Drop-target Clip Lane */}
      <div
        ref={dropRef}
        className={`relative flex-1 transition-colors ${
          isDropTarget
            ? 'bg-[var(--mandali-gold-soft)]/50 ring-1 ring-inset ring-[var(--mandali-gold)]/50'
            : ''
        }`}
      >
        {isDropTarget && dropGhostStartMs !== null && (
          <div
            style={{ left: `${(dropGhostStartMs / 1000) * pxPerSec}px` }}
            className="pointer-events-none absolute bottom-1 top-1 z-20 w-[2px] bg-[var(--mandali-gold)]"
          >
            <span className="absolute left-1 top-0 rounded bg-[var(--mandali-gold)] px-1 font-mono text-[9px] font-bold text-[#111216] whitespace-nowrap">
              {formatExactMs(dropGhostStartMs)}
            </span>
          </div>
        )}

        {clips.map((el) => {
          const preview = activeLayout?.get(el.id);
          const sMs = preview ? preview.start_ms : el.start_ms;
          const eMs = preview ? preview.end_ms : el.end_ms;
          const left = (sMs / 1000) * pxPerSec;
          const width = Math.max(28, ((eMs - sMs) / 1000) * pxPerSec);
          const isSel = selectedClipId === el.id;
          const isDraggingThis = dragState?.clipId === el.id;
          const baseColor = el.color || track.color || '#D1A75A';

          const audioPeaks =
            (el.linked_entity_id ? peaksByAudioId.get(el.linked_entity_id) : undefined) || [];
          const thumb = thumbByClipId.get(el.id) || '';
          const syncDrift = outOfSyncByClipId.get(el.id) !== undefined;

          return (
            <div
              key={el.id}
              data-clip-id={el.id}
              onClick={(e) => {
                e.stopPropagation();
                onSelectClip(el);
              }}
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).dataset.trimHandle) return;
                onStartClipPointer(e, el, 'move');
              }}
              style={{
                left: `${left}px`,
                width: `${width}px`,
                backgroundColor: `${baseColor}30`,
                borderColor: isSel ? '#F4F1EA' : baseColor,
                opacity: Math.max(0.35, el.opacity ?? 1),
              }}
              className={`group absolute bottom-1.5 top-1.5 select-none overflow-hidden rounded-[4px] border text-left transition-shadow ${
                track.is_locked || el.locked ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'
              } ${isSel ? 'ring-1 ring-[#F4F1EA]/70 z-10' : 'hover:brightness-110'}`}
            >
              {/* Left Trim Handle */}
              {!track.is_locked && !el.locked && (
                <div
                  data-trim-handle="left"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onStartClipPointer(e, el, 'trim-left');
                  }}
                  className="absolute bottom-0 left-0 top-0 z-10 w-1.5 cursor-ew-resize bg-transparent hover:bg-[#F4F1EA]/50"
                  title="Drag to trim start"
                />
              )}

              {/* Clip Content */}
              <div className="flex h-full items-center gap-1.5 px-2">
                {thumb && width > 56 && (
                  <img
                    src={thumb}
                    alt=""
                    className="h-8 w-11 shrink-0 rounded-[2px] border border-white/10 object-cover bg-black"
                  />
                )}
                <div className="min-w-0 flex-1 overflow-hidden">
                  <div className="flex items-center gap-1">
                    {el.locked && <Lock className="h-2.5 w-2.5 shrink-0 text-[var(--mandali-gold)]" />}
                    {syncDrift && (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full bg-amber-400"
                        title="Linked source duration changed — click Clip Inspector to Re-sync"
                      />
                    )}
                    <span className="truncate font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-[11px] font-semibold leading-tight text-[var(--text-primary)]">
                      {el.title}
                    </span>
                  </div>
                  {isAudioKind && width > 42 ? (
                    <ClipWaveform peaks={audioPeaks} color={baseColor} widthPx={width - 14} heightPx={20} />
                  ) : (
                    <div className="truncate font-mono text-[9px] text-[var(--text-secondary)]">
                      {formatExactMs(sMs)}–{formatExactMs(eMs)}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Trim Handle */}
              {!track.is_locked && !el.locked && (
                <div
                  data-trim-handle="right"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onStartClipPointer(e, el, 'trim-right');
                  }}
                  className="absolute bottom-0 right-0 top-0 z-10 w-1.5 cursor-ew-resize bg-transparent hover:bg-[#F4F1EA]/50"
                  title="Drag to trim end"
                />
              )}

              {/* Live Drag / Trim Timing Tooltip */}
              {isDraggingThis && (
                <div className="pointer-events-none absolute -top-5 left-1/2 z-30 -translate-x-1/2 rounded-full glass-modal px-2 py-0.5 font-mono text-[9px] font-semibold text-[var(--mandali-gold)] shadow ring-1 ring-[var(--mandali-gold)]/50 whitespace-nowrap">
                  {formatExactMs(sMs)} → {formatExactMs(eMs)} ({((eMs - sMs) / 1000).toFixed(1)}s)
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const TimelineView: React.FC<Props> = ({ project, onGoProjects, onNavigate }) => {
  const [sequence, setSequence] = useState<TimelineSequenceItem | null>(null);
  const [sequences, setSequences] = useState<TimelineSequenceItem[]>([]);
  const [tracks, setTracks] = useState<TimelineTrackItem[]>([]);
  const [elements, setElements] = useState<TimelineElementItem[]>([]);
  const [timelineMarkers, setTimelineMarkers] = useState<TimelineMarkerItem[]>([]);
  const [audioMarkers, setAudioMarkers] = useState<AudioMarkerItem[]>([]);
  const [audioTracks, setAudioTracks] = useState<AudioTrackItem[]>([]);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [shots, setShots] = useState<ShotItem[]>([]);
  const [boards, setBoards] = useState<StoryboardPanelItem[]>([]);
  const [bin, setBin] = useState<StudioBinData>({
    scenes: [],
    beats: [],
    shots: [],
    boards: [],
    audio: [],
    dialogue: [],
  });

  // UI & Layout state
  const [pxPerSec, setPxPerSec] = useState(24);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopInMs, setLoopInMs] = useState<number | null>(null);
  const [loopOutMs, setLoopOutMs] = useState<number | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [showBin, setShowBin] = useState(true);
  const [showMonitor, setShowMonitor] = useState(true);

  // Popovers
  const [showQuickBlock, setShowQuickBlock] = useState(false);
  const [showAddLane, setShowAddLane] = useState(false);
  const [showSeqMenu, setShowSeqMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [newSeqName, setNewSeqName] = useState('');
  const [assembling, setAssembling] = useState(false);

  // Quick Block Form
  const [qbTrackId, setQbTrackId] = useState('');
  const [qbTitle, setQbTitle] = useState('');
  const [qbStart, setQbStart] = useState('00:00.000');
  const [qbEnd, setQbEnd] = useState('00:05.000');
  const [qbSceneId, setQbSceneId] = useState('');

  // Add Lane Form
  const [laneName, setLaneName] = useState('');
  const [laneKind, setLaneKind] = useState('audio');

  // Track rename
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editingTrackName, setEditingTrackName] = useState('');

  // Pointer Drag / Trim State
  const [dragState, setDragState] = useState<DragInteraction | null>(null);
  const [binDropGhostMs, setBinDropGhostMs] = useState<number | null>(null);

  // Undo / Redo Full Sequence Clip Snapshots
  const [undoStack, setUndoStack] = useState<TimelineElementItem[][]>([]);
  const [redoStack, setRedoStack] = useState<TimelineElementItem[][]>([]);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const audioPlayersRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const pointerClientXRef = useRef<number>(0);

  const loadWorkspace = useCallback(
    async (seqIdOverride?: string) => {
      if (!project) return;
      try {
        const tlUrl = seqIdOverride
          ? `/api/timeline/${project.id}/sequences/${seqIdOverride}`
          : `/api/projects/${project.id}/timeline`;
        const tl = await apiFetch<{
          sequence: TimelineSequenceItem;
          sequences: TimelineSequenceItem[];
          tracks: TimelineTrackItem[];
          elements: TimelineElementItem[];
          markers: AudioMarkerItem[];
          timeline_markers: TimelineMarkerItem[];
        }>(tlUrl);

        setSequence(tl.sequence);
        setSequences(tl.sequences);
        setTracks(tl.tracks);
        setElements(tl.elements);
        setAudioMarkers(tl.markers);
        setTimelineMarkers(tl.timeline_markers || []);
        if (!qbTrackId && tl.tracks[0]) setQbTrackId(tl.tracks[0].id);

        const [binData, audioData, scList, shList, sbList] = await Promise.all([
          apiFetch<StudioBinData>(`/api/timeline/${project.id}/sequences/${tl.sequence.id}/bin`),
          apiFetch<{ tracks: AudioTrackItem[] }>(`/api/projects/${project.id}/audio`),
          apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
          apiFetch<ShotItem[]>(`/api/projects/${project.id}/shots`),
          apiFetch<StoryboardPanelItem[]>(`/api/projects/${project.id}/storyboards`),
        ]);
        setBin(binData);
        setAudioTracks(audioData.tracks);
        setScenes(scList);
        setShots(shList);
        setBoards(sbList);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load Timeline workspace.');
      }
    },
    [project?.id, qbTrackId]
  );

  useEffect(() => {
    setSelectedClipId(null);
    setUndoStack([]);
    setRedoStack([]);
    setPlayheadMs(0);
    setIsPlaying(false);
    loadWorkspace();
  }, [project?.id]);

  // Helper to commit batch mutations + push Undo snapshot
  const commitBatch = useCallback(
    async (
      payload: {
        creates?: Array<Partial<TimelineElementItem>>;
        updates?: Array<Partial<TimelineElementItem> & { id: string }>;
        deletes?: string[];
        split_op?: { clip_id: string; split_ms: number };
      },
      recordUndo = true
    ) => {
      if (!project || !sequence) return;
      const beforeSnapshot = elements.map((e) => ({ ...e }));
      try {
        const res = await apiFetch<{ elements: TimelineElementItem[] }>(
          `/api/timeline/${project.id}/sequences/${sequence.id}/clips/batch`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              ...payload,
              overlap_mode: sequence.overlap_mode,
            }),
          }
        );
        setElements(res.elements);
        if (recordUndo) {
          setUndoStack((prev) => [...prev.slice(-29), beforeSnapshot]);
          setRedoStack([]);
        }
        const binData = await apiFetch<StudioBinData>(
          `/api/timeline/${project.id}/sequences/${sequence.id}/bin`
        );
        setBin(binData);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Timeline edit blocked.');
        throw err;
      }
    },
    [project, sequence, elements]
  );

  // Restore snapshot helper for Undo / Redo
  const restoreSnapshot = useCallback(
    async (targetSnapshot: TimelineElementItem[]) => {
      if (!project || !sequence) return;
      const targetIds = new Set(targetSnapshot.map((c) => c.id));
      const curIds = new Set(elements.map((c) => c.id));
      const deletes = elements.filter((c) => !targetIds.has(c.id)).map((c) => c.id);
      const creates = targetSnapshot.filter((c) => !curIds.has(c.id));
      const updates = targetSnapshot
        .filter((c) => curIds.has(c.id))
        .map((c) => ({
          id: c.id,
          track_id: c.track_id,
          title: c.title,
          start_ms: c.start_ms,
          end_ms: c.end_ms,
          color: c.color,
          notes: c.notes,
          opacity: c.opacity,
          gain: c.gain,
          locked: c.locked,
        }));
      await apiFetch<{ elements: TimelineElementItem[] }>(
        `/api/timeline/${project.id}/sequences/${sequence.id}/clips/batch`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            creates,
            updates,
            deletes,
            overlap_mode: 'stack', // exact snapshot restore without re-pushing
          }),
        }
      );
      await loadWorkspace(sequence.id);
    },
    [project, sequence, elements, loadWorkspace]
  );

  const handleUndo = useCallback(async () => {
    const prev = undoStack[undoStack.length - 1];
    if (!prev) return;
    const cur = elements.map((e) => ({ ...e }));
    await restoreSnapshot(prev);
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, cur]);
    toast.info('Undid timeline change.');
  }, [undoStack, elements, restoreSnapshot]);

  const handleRedo = useCallback(async () => {
    const nxt = redoStack[redoStack.length - 1];
    if (!nxt) return;
    const cur = elements.map((e) => ({ ...e }));
    await restoreSnapshot(nxt);
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, cur]);
    toast.info('Redid timeline change.');
  }, [redoStack, elements, restoreSnapshot]);

  // Lookup maps for waveforms, thumbnails, sync drift
  const primaryBpm = useMemo(() => {
    const withBpm = audioTracks.find((t) => t.bpm && t.bpm > 20);
    return withBpm?.bpm ?? null;
  }, [audioTracks]);

  const peaksByAudioId = useMemo(() => {
    const m = new Map<string, number[]>();
    audioTracks.forEach((tr) => {
      try {
        const parsed = JSON.parse(tr.peaks_json || '[]');
        if (Array.isArray(parsed)) m.set(tr.id, parsed);
      } catch {
        // ignore
      }
    });
    return m;
  }, [audioTracks]);

  const thumbByClipId = useMemo(() => {
    const m = new Map<string, string>();
    if (!project) return m;
    elements.forEach((el) => {
      if (el.linked_entity_type === 'storyboard' && el.linked_entity_id) {
        const b = boards.find((x) => x.id === el.linked_entity_id);
        if (b?.sketch_data_url) m.set(el.id, b.sketch_data_url);
        else if (b?.image_path) m.set(el.id, mediaUrl(project.slug, b.image_path));
      } else if (el.shot_id || el.linked_entity_type === 'shot') {
        const sid = el.shot_id || el.linked_entity_id;
        const sh = shots.find((s) => s.id === sid);
        if (sh?.reference_image_path) m.set(el.id, mediaUrl(project.slug, sh.reference_image_path));
      }
    });
    return m;
  }, [elements, boards, shots, project]);

  const outOfSyncByClipId = useMemo(() => {
    const m = new Map<string, number>();
    elements.forEach((el) => {
      if (!el.source_snapshot_duration_ms || !el.linked_entity_type || !el.linked_entity_id) return;
      let curDur: number | null = null;
      if (el.linked_entity_type === 'shot') {
        const sh = shots.find((s) => s.id === el.linked_entity_id);
        if (sh) curDur = Math.max(1500, (sh.estimated_duration_sec || 4) * 1000);
      } else if (el.linked_entity_type === 'scene') {
        const sc = scenes.find((s) => s.id === el.linked_entity_id);
        if (sc && sc.estimated_duration_sec > 0) curDur = sc.estimated_duration_sec * 1000;
      } else if (el.linked_entity_type === 'audio_track') {
        const at = audioTracks.find((a) => a.id === el.linked_entity_id);
        if (at && at.duration_ms > 0) curDur = at.duration_ms;
      }
      if (curDur !== null && Math.abs(curDur - el.source_snapshot_duration_ms) >= 500) {
        m.set(el.id, curDur);
      }
    });
    return m;
  }, [elements, shots, scenes, audioTracks]);

  const totalCutMs = useMemo(() => {
    if (elements.length === 0) return 0;
    return Math.max(...elements.map((e) => e.end_ms));
  }, [elements]);

  const totalCanvasMs = useMemo(() => {
    const audioMax = Math.max(0, ...audioTracks.map((a) => a.duration_ms || 0));
    const targetMs = (sequence?.target_duration_sec || 600) * 1000;
    return Math.max(60000, totalCutMs + 15000, audioMax + 10000, Math.min(targetMs, 120000));
  }, [totalCutMs, audioTracks, sequence?.target_duration_sec]);

  const timelineWidthPx = Math.max(820, Math.round((totalCanvasMs / 1000) * pxPerSec));
  const anySoloActive = useMemo(() => tracks.some((t) => t.is_solo), [tracks]);
  const selectedClip = useMemo(
    () => elements.find((e) => e.id === selectedClipId) || null,
    [elements, selectedClipId]
  );

  // Synced Multi-Track Audio Playback Loop
  useEffect(() => {
    if (!project) return;
    const needed = new Set(audioTracks.map((a) => a.id));
    audioPlayersRef.current.forEach((aud, id) => {
      if (!needed.has(id)) {
        aud.pause();
        audioPlayersRef.current.delete(id);
      }
    });
    audioTracks.forEach((tr) => {
      if (!audioPlayersRef.current.has(tr.id)) {
        const aud = new Audio(`/api/audio/${project.id}/tracks/${tr.id}/stream`);
        aud.preload = 'metadata';
        audioPlayersRef.current.set(tr.id, aud);
      }
    });
    return () => {
      audioPlayersRef.current.forEach((a) => a.pause());
    };
  }, [project?.id, audioTracks]);

  useEffect(() => {
    if (!isPlaying) {
      audioPlayersRef.current.forEach((aud) => aud.pause());
      return;
    }
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      setPlayheadMs((prev) => {
        let next = prev + dt;
        const loopEnd = loopOutMs !== null && loopInMs !== null && loopOutMs > loopInMs ? loopOutMs : Math.max(totalCutMs, 10000);
        const loopStart = loopInMs !== null ? loopInMs : 0;
        if (next >= loopEnd) {
          if (loopEnabled) {
            next = loopStart;
          } else {
            setIsPlaying(false);
            return loopEnd;
          }
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, loopEnabled, loopInMs, loopOutMs, totalCutMs]);

  // Sync active audio clips to playhead when playing
  useEffect(() => {
    const tmap = new Map(tracks.map((t) => [t.id, t]));
    const activeAudioIds = new Set<string>();

    if (isPlaying) {
      elements.forEach((el) => {
        const tr = tmap.get(el.track_id);
        if (!tr || (tr.track_kind !== 'audio' && tr.track_kind !== 'dialogue')) return;
        if (tr.is_muted || (anySoloActive && !tr.is_solo)) return;
        if (playheadMs < el.start_ms || playheadMs >= el.end_ms) return;

        let audTrackId: string | null = null;
        if (el.linked_entity_type === 'audio_track' && el.linked_entity_id) {
          audTrackId = el.linked_entity_id;
        } else if (el.linked_entity_type === 'dialogue_lock') {
          const item = bin.dialogue.find((d) => d.id === el.linked_entity_id);
          audTrackId = item?.track_id || null;
        } else if (audioTracks[0]) {
          audTrackId = audioTracks[0].id;
        }
        if (!audTrackId) return;

        const aud = audioPlayersRef.current.get(audTrackId);
        if (!aud) return;
        activeAudioIds.add(audTrackId);
        aud.volume = Math.max(0, Math.min(1, (tr.volume ?? 1) * (el.gain ?? 1)));
        const targetSec = ((el.source_in_ms || 0) + (playheadMs - el.start_ms)) / 1000;
        if (Math.abs(aud.currentTime - targetSec) > 0.25) {
          try {
            aud.currentTime = Math.max(0, targetSec);
          } catch {
            // ignore before metadata loaded
          }
        }
        if (aud.paused) {
          aud.play().catch(() => {});
        }
      });
    }

    audioPlayersRef.current.forEach((aud, id) => {
      if (!activeAudioIds.has(id) && !aud.paused) {
        aud.pause();
      }
    });
  }, [isPlaying, playheadMs, elements, tracks, anySoloActive, audioTracks, bin.dialogue]);

  // Snap targets collected from playhead, markers & all clip edges
  const collectSnapTargets = useCallback(
    (excludeClipId?: string) => {
      const targets: number[] = [0, playheadMs];
      timelineMarkers.forEach((m) => targets.push(m.timestamp_ms));
      audioMarkers.forEach((m) => targets.push(m.timestamp_ms));
      elements.forEach((c) => {
        if (c.id !== excludeClipId) {
          targets.push(c.start_ms, c.end_ms);
        }
      });
      return targets;
    },
    [playheadMs, timelineMarkers, audioMarkers, elements]
  );

  // Pointer Move & Up listeners for smooth Clip Drag & Edge Trim
  useEffect(() => {
    if (!dragState) return;
    const targets = collectSnapTargets(dragState.clipId);
    const snapOn = sequence?.snap_enabled ?? true;

    const onPointerMove = (e: PointerEvent) => {
      const deltaMs = Math.round(((e.clientX - dragState.originClientX) / pxPerSec) * 1000);
      const bypassSnap = e.shiftKey || !snapOn;

      let nextStart = dragState.originStartMs;
      let nextEnd = dragState.originEndMs;
      let guide: number | null = null;
      let nextTrackId = dragState.draftTrackId;

      if (dragState.mode === 'move') {
        const dur = dragState.originEndMs - dragState.originStartMs;
        const rawStart = Math.max(0, dragState.originStartMs + deltaMs);
        const snapS = snapTimeMs(rawStart, pxPerSec, targets, primaryBpm, !bypassSnap);
        const snapE = snapTimeMs(rawStart + dur, pxPerSec, targets, primaryBpm, !bypassSnap);
        if (snapS.guideMs !== null) {
          nextStart = snapS.snappedMs;
          guide = snapS.guideMs;
        } else if (snapE.guideMs !== null) {
          nextStart = Math.max(0, snapE.snappedMs - dur);
          guide = snapE.guideMs;
        } else {
          nextStart = snapS.snappedMs;
        }
        nextEnd = nextStart + dur;

        // Vertical lane switching if hovering over another unlocked track
        const trackEls = document.querySelectorAll<HTMLElement>('[data-track-row="true"]');
        trackEls.forEach((row) => {
          const rect = row.getBoundingClientRect();
          if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
            const tid = row.dataset.trackId;
            const tr = tracks.find((t) => t.id === tid);
            if (tr && !tr.is_locked) nextTrackId = tr.id;
          }
        });
      } else if (dragState.mode === 'trim-left') {
        const rawStart = Math.max(0, Math.min(dragState.originEndMs - 250, dragState.originStartMs + deltaMs));
        const snap = snapTimeMs(rawStart, pxPerSec, targets, primaryBpm, !bypassSnap);
        nextStart = Math.min(dragState.originEndMs - 250, snap.snappedMs);
        guide = snap.guideMs;
      } else if (dragState.mode === 'trim-right') {
        const rawEnd = Math.max(dragState.originStartMs + 250, dragState.originEndMs + deltaMs);
        const snap = snapTimeMs(rawEnd, pxPerSec, targets, primaryBpm, !bypassSnap);
        nextEnd = Math.max(dragState.originStartMs + 250, snap.snappedMs);
        guide = snap.guideMs;
      }

      setDragState((prev) =>
        prev
          ? {
              ...prev,
              draftStartMs: nextStart,
              draftEndMs: nextEnd,
              draftTrackId: nextTrackId,
              guideMs: guide,
            }
          : null
      );
    };

    const onPointerUp = async () => {
      const finished = dragState;
      setDragState(null);
      if (
        finished.draftStartMs === finished.originStartMs &&
        finished.draftEndMs === finished.originEndMs &&
        finished.draftTrackId === finished.originTrackId
      ) {
        return;
      }
      await commitBatch({
        updates: [
          {
            id: finished.clipId,
            start_ms: finished.draftStartMs,
            end_ms: finished.draftEndMs,
            track_id: finished.draftTrackId,
          },
        ],
      });
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp, { once: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [dragState, pxPerSec, sequence?.snap_enabled, primaryBpm, tracks, collectSnapTargets, commitBatch]);

  const handleStartClipPointer = (
    e: React.PointerEvent,
    clip: TimelineElementItem,
    mode: 'move' | 'trim-left' | 'trim-right'
  ) => {
    const tr = tracks.find((t) => t.id === clip.track_id);
    if (tr?.is_locked || clip.locked) return;
    setSelectedClipId(clip.id);
    setDragState({
      clipId: clip.id,
      mode,
      originClientX: e.clientX,
      originStartMs: clip.start_ms,
      originEndMs: clip.end_ms,
      originTrackId: clip.track_id,
      draftStartMs: clip.start_ms,
      draftEndMs: clip.end_ms,
      draftTrackId: clip.track_id,
      guideMs: null,
    });
  };

  // Actions
  const handlePlaceBinItem = async (item: StudioBinItem, targetTrack?: TimelineTrackItem, startAtMs?: number) => {
    const desiredKind = resolveTrackKindForEntity(item.entity_type);
    const chosenTrack =
      targetTrack ||
      tracks.find((t) => t.track_kind === desiredKind && !t.is_locked) ||
      tracks.find((t) => !t.is_locked);
    if (!chosenTrack) {
      toast.error('All matching lanes are locked.');
      return;
    }
    const startMs = Math.max(0, Math.round(startAtMs ?? playheadMs));
    const durMs = Math.max(500, item.duration_ms || 4000);
    await commitBatch({
      creates: [
        {
          track_id: chosenTrack.id,
          title: item.title,
          element_type: chosenTrack.track_type || desiredKind,
          start_ms: startMs,
          end_ms: startMs + durMs,
          source_in_ms: item.source_in_ms || 0,
          source_out_ms: item.source_out_ms || durMs,
          color: item.color || chosenTrack.color,
          notes: item.subtitle || '',
          scene_id: item.entity_type === 'scene' ? item.id : item.scene_id || null,
          shot_id: item.entity_type === 'shot' ? item.id : item.shot_id || null,
          audio_section_id: item.entity_type === 'audio_section' ? item.id : null,
          audio_marker_id: item.entity_type === 'audio_marker' ? item.id : null,
          linked_entity_type: item.entity_type,
          linked_entity_id: item.id,
          source_snapshot_duration_ms: durMs,
        },
      ],
    });
    toast.success(`Placed '${item.title}' on ${chosenTrack.name}.`);
  };

  const handleAutoAssemble = async () => {
    if (!project || !sequence) return;
    setAssembling(true);
    try {
      const res = await apiFetch<{
        placed_count: number;
        breakdown: Record<string, number>;
      }>(`/api/timeline/${project.id}/sequences/${sequence.id}/auto-assemble`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'append_unplaced' }),
      });
      await loadWorkspace(sequence.id);
      if (res.placed_count > 0) {
        toast.success(`Auto-assembled ${res.placed_count} clip(s) from your Slate!`);
      } else {
        toast.info('All Scenes, Shots, Boards & Locks are already placed on this sequence.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Auto-assemble failed.');
    } finally {
      setAssembling(false);
    }
  };

  const handleSplitAtPlayhead = useCallback(
    async (explicitClip?: TimelineElementItem) => {
      const spansPlayhead = (e: TimelineElementItem) =>
        !e.locked &&
        !tracks.find((t) => t.id === e.track_id)?.is_locked &&
        playheadMs >= e.start_ms + 200 &&
        playheadMs <= e.end_ms - 200;

      const candidate =
        explicitClip && spansPlayhead(explicitClip)
          ? explicitClip
          : selectedClip && spansPlayhead(selectedClip)
            ? selectedClip
            : elements.find(spansPlayhead);

      if (!candidate) {
        toast.info('Move playhead inside an unlocked clip to split (S).');
        return;
      }
      try {
        await commitBatch({
          split_op: { clip_id: candidate.id, split_ms: Math.round(playheadMs) },
        });
        toast.success(`Split '${candidate.title}' at ${formatExactMs(playheadMs)}.`);
      } catch {
        // Error toast already surfaced inside commitBatch
      }
    },
    [selectedClip, elements, tracks, playheadMs, commitBatch]
  );

  const handleDeleteClip = useCallback(
    async (clip: TimelineElementItem) => {
      await commitBatch({ deletes: [clip.id] });
      if (selectedClipId === clip.id) setSelectedClipId(null);
      toast.success(`Removed '${clip.title}'`, {
        action: {
          label: 'Undo',
          onClick: () => {
            handleUndo();
          },
        },
      });
    },
    [commitBatch, selectedClipId, handleUndo]
  );

  const handleDropRulerMarker = useCallback(async () => {
    if (!project || !sequence) return;
    const ms = Math.round(playheadMs);
    try {
      const mk = await apiFetch<TimelineMarkerItem>(
        `/api/timeline/${project.id}/sequences/${sequence.id}/markers`,
        {
          method: 'POST',
          body: JSON.stringify({
            timestamp_ms: ms,
            label: `Cue @ ${formatShortSec(ms)}`,
            color: '#D1A75A',
          }),
        }
      );
      setTimelineMarkers((prev) => [...prev, mk].sort((a, b) => a.timestamp_ms - b.timestamp_ms));
      toast.success(`Added marker at ${formatExactMs(ms)}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to drop marker.');
    }
  }, [project, sequence, playheadMs]);

  const handleFitAll = useCallback(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) return;
    const availW = Math.max(400, scroller.clientWidth - 220);
    const durSec = Math.max(15, (totalCutMs || 60000) / 1000 + 5);
    const ideal = Math.max(6, Math.min(110, Math.round(availW / durSec)));
    setPxPerSec(ideal);
    scroller.scrollLeft = 0;
  }, [totalCutMs]);

  const handleExport = (fmt: 'fcpxml' | 'edl' | 'csv' | 'srt' | 'vtt' | 'json') => {
    if (!project || !sequence) return;
    setShowExportMenu(false);
    const url = `/api/timeline/${project.id}/sequences/${sequence.id}/export?format=${fmt}&download=true`;
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sequence.name.replace(/\s+/g, '_')}.${fmt}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast.success(`Downloading ${fmt.toUpperCase()} export...`);
  };

  const handleSaveToDrive = async () => {
    if (!project || !sequence) return;
    setShowExportMenu(false);
    try {
      const res = await apiFetch<{ ok: boolean; offline?: boolean; detail?: string; error?: string }>(
        `/api/timeline/${project.id}/sequences/${sequence.id}/save-drive?format=fcpxml`,
        { method: 'POST' }
      );
      if (res.offline) toast.info(res.detail || 'Google Workspace offline.');
      else if (res.ok) toast.success('Rough Cut FCPXML saved to Google Drive!');
      else toast.error(res.error || 'Drive upload failed.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Drive upload failed.');
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) {
        return;
      }
      if (!sequence) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleDropRulerMarker();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        handleFitAll();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        const nextSnap = !sequence.snap_enabled;
        apiFetch(`/api/timeline/sequences/${sequence.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ snap_enabled: nextSnap }),
        }).then(() => setSequence((s) => (s ? { ...s, snap_enabled: nextSnap } : s)));
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoopEnabled((v) => !v);
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        setLoopInMs(Math.round(playheadMs));
        toast.info(`Loop In set: ${formatExactMs(playheadMs)}`);
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        setLoopOutMs(Math.round(playheadMs));
        toast.info(`Loop Out set: ${formatExactMs(playheadMs)}`);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClip && !selectedClip.locked) {
        e.preventDefault();
        handleDeleteClip(selectedClip);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    sequence,
    playheadMs,
    selectedClip,
    handleUndo,
    handleRedo,
    handleSplitAtPlayhead,
    handleDropRulerMarker,
    handleFitAll,
    handleDeleteClip,
  ]);

  if (!project) {
    return (
      <EmptyState
        icon={<Clock className="h-5 w-5" />}
        title="No Active Project Selected"
        description="Open a project slate to assemble scenes, shots, storyboards, and audio on an interactive NLE timeline."
        action={
          <Button variant="primary" onClick={onGoProjects}>
            Open Slates
          </Button>
        }
      />
    );
  }

  const fps = sequence?.fps || 24;
  const frameStepMs = Math.round(1000 / Math.max(1, fps));

  return (
    <DragDropProvider
      onDragMove={(event) => {
        // Track horizontal drop position over the track ruler
        const op = event.operation;
        if (!op?.source || !String(op.source.id).startsWith('bin::')) return;
        const scroller = scrollContainerRef.current;
        if (!scroller) return;
        const rect = scroller.getBoundingClientRect();
        const relX = pointerClientXRef.current - rect.left + scroller.scrollLeft - 196;
        if (relX >= 0) {
          const rawMs = Math.max(0, Math.round((relX / pxPerSec) * 1000));
          const { snappedMs } = snapTimeMs(
            rawMs,
            pxPerSec,
            collectSnapTargets(),
            primaryBpm,
            sequence?.snap_enabled ?? true
          );
          setBinDropGhostMs(snappedMs);
        }
      }}
      onDragEnd={(event) => {
        const dropMs = binDropGhostMs;
        setBinDropGhostMs(null);
        if (event.canceled) return;
        const srcId = String(event.operation.source?.id || '');
        const tgtId = String(event.operation.target?.id || '');
        if (!srcId.startsWith('bin::') || !tgtId.startsWith('track::')) return;

        const [, entityType, itemId] = srcId.split('::');
        const targetTrackId = tgtId.slice('track::'.length);
        const targetTrack = tracks.find((t) => t.id === targetTrackId);
        const allBinItems = [
          ...bin.scenes,
          ...bin.beats,
          ...bin.shots,
          ...bin.boards,
          ...bin.audio,
          ...bin.dialogue,
        ];
        const binItem = allBinItems.find((b) => b.entity_type === entityType && b.id === itemId);
        if (binItem && targetTrack) {
          handlePlaceBinItem(binItem, targetTrack, dropMs ?? playheadMs);
        }
      }}
    >
      <div
        className="space-y-3"
        onPointerMoveCapture={(e) => {
          pointerClientXRef.current = e.clientX;
        }}
      >
        {/* Fixed Zero-Jump Header & Single-Row Transport */}
        <div className="min-h-[44px] flex items-center justify-between gap-2 flex-nowrap border-b border-[var(--border-subtle)] pb-2.5">
          <div className="flex items-center gap-3 min-w-0 flex-nowrap">
            <div className="min-w-0">
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--mandali-gold)]">
                Milestone 5 • Pre-Production Timeline
              </span>
              <h1 className="font-['Space_Grotesk',sans-serif] text-lg font-bold tracking-tight text-[var(--text-primary)] truncate">
                {project.title}
              </h1>
            </div>

            {/* Sequence / Cut Switcher */}
            {sequence && (
              <div className="relative flex items-center gap-1">
                <Select
                  value={sequence.id}
                  onChange={async (e) => {
                    const nextId = e.target.value;
                    await apiFetch(`/api/timeline/sequences/${nextId}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ is_active: true }),
                    });
                    await loadWorkspace(nextId);
                  }}
                  className="h-8 w-40 text-xs font-medium"
                  aria-label="Active Sequence"
                >
                  {sequences.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowSeqMenu((v) => !v)}
                  title="New, Duplicate, or Rename Cut"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </Button>
                {showSeqMenu && (
                  <div className="absolute left-0 top-9 z-40 w-60 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 shadow-xl space-y-2">
                    <div className="flex gap-1">
                      <Input
                        value={newSeqName}
                        onChange={(e) => setNewSeqName(e.target.value)}
                        placeholder="Rough Cut v2..."
                        className="h-7 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="gold"
                        onClick={async () => {
                          if (!newSeqName.trim()) return;
                          const created = await apiFetch<TimelineSequenceItem>(
                            `/api/timeline/${project.id}/sequences`,
                            {
                              method: 'POST',
                              body: JSON.stringify({ name: newSeqName.trim() }),
                            }
                          );
                          setNewSeqName('');
                          setShowSeqMenu(false);
                          await loadWorkspace(created.id);
                        }}
                      >
                        New
                      </Button>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const dup = await apiFetch<TimelineSequenceItem>(
                          `/api/timeline/${project.id}/sequences`,
                          {
                            method: 'POST',
                            body: JSON.stringify({
                              name: `${sequence.name} Copy`,
                              duplicate_from_id: sequence.id,
                            }),
                          }
                        );
                        setShowSeqMenu(false);
                        await loadWorkspace(dup.id);
                        toast.success(`Duplicated cut to '${dup.name}'.`);
                      }}
                      className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Copy className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
                      Duplicate Current Cut
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Toolbar Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={showBin ? 'primary' : 'secondary'}
              onClick={() => setShowBin((v) => !v)}
              title="Toggle Studio Bin Drawer"
            >
              <FolderKanban className="h-3.5 w-3.5" />
              Bin
            </Button>
            <Button
              size="sm"
              variant={showMonitor ? 'primary' : 'secondary'}
              onClick={() => setShowMonitor((v) => !v)}
              title="Toggle Live Animatic Monitor"
            >
              <Film className="h-3.5 w-3.5" />
              Monitor
            </Button>
            <Button size="sm" variant="gold" onClick={handleAutoAssemble} disabled={assembling}>
              <Wand2 className="h-3.5 w-3.5" />
              {assembling ? 'Assembling...' : 'Auto-Assemble'}
            </Button>

            {/* Quick Block Popover */}
            <div className="relative">
              <Button size="sm" variant="secondary" onClick={() => setShowQuickBlock((v) => !v)}>
                <Plus className="h-3.5 w-3.5" />
                Quick Block
              </Button>
              {showQuickBlock && (
                <div className="absolute right-0 top-9 z-40 w-72 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 shadow-xl space-y-2">
                  <p className="text-xs font-semibold text-[var(--mandali-gold)]">Place Custom Block</p>
                  <Select value={qbTrackId} onChange={(e) => setQbTrackId(e.target.value)} className="h-8 text-xs">
                    {tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    value={qbTitle}
                    onChange={(e) => setQbTitle(e.target.value)}
                    placeholder="Title (e.g. Title Card / VFX Beat)"
                    className="h-8 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input value={qbStart} onChange={(e) => setQbStart(e.target.value)} className="h-7 font-mono text-xs" />
                    <Input value={qbEnd} onChange={(e) => setQbEnd(e.target.value)} className="h-7 font-mono text-xs" />
                  </div>
                  <Select value={qbSceneId} onChange={(e) => setQbSceneId(e.target.value)} className="h-8 text-xs">
                    <option value="">Link Scene (Optional)</option>
                    {scenes.map((s) => (
                      <option key={s.id} value={s.id}>
                        Sc {s.scene_number}: {s.scene_title || s.slugline}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="gold"
                    className="w-full"
                    onClick={async () => {
                      if (!qbTrackId || !qbTitle.trim()) return;
                      const sMs = parseTimecodeToMs(qbStart);
                      const eMs = Math.max(sMs + 500, parseTimecodeToMs(qbEnd));
                      const tr = tracks.find((t) => t.id === qbTrackId);
                      await commitBatch({
                        creates: [
                          {
                            track_id: qbTrackId,
                            title: qbTitle.trim(),
                            element_type: tr?.track_type || 'Scene',
                            start_ms: sMs,
                            end_ms: eMs,
                            color: tr?.color || '#D1A75A',
                            scene_id: qbSceneId || null,
                          },
                        ],
                      });
                      setQbTitle('');
                      setShowQuickBlock(false);
                    }}
                  >
                    Place Block
                  </Button>
                </div>
              )}
            </div>

            {/* Export Menu */}
            <div className="relative">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setShowExportMenu((v) => !v);
                  setShowShortcuts(false);
                }}
              >
                <Download className="h-3.5 w-3.5" />
                Export
                <ChevronDown className="h-3 w-3" />
              </Button>
              {showExportMenu && (
                <div className="absolute right-0 top-9 z-40 w-56 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 shadow-xl">
                  {(
                    [
                      ['fcpxml', 'Final Cut / Resolve XML', '.fcpxml'],
                      ['edl', 'CMX 3600 EDL', '.edl'],
                      ['csv', 'Cut Sheet & Markers CSV', '.csv'],
                      ['srt', 'Telugu / EN Subtitles', '.srt'],
                      ['vtt', 'WebVTT Captions', '.vtt'],
                      ['json', 'Complete Sequence JSON', '.json'],
                    ] as const
                  ).map(([fmt, lbl, ext]) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleExport(fmt)}
                      className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <span>{lbl}</span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">{ext}</span>
                    </button>
                  ))}
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    onClick={handleSaveToDrive}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[var(--mandali-gold)] hover:bg-[var(--bg-hover)]"
                  >
                    <CloudUpload className="h-3.5 w-3.5" />
                    Save Rough Cut to Drive
                  </button>
                </div>
              )}
            </div>

            {/* Shortcuts Cheatsheet */}
            <div className="relative">
              <Button
                size="sm"
                variant="ghost"
                aria-label="Timeline Shortcuts"
                onClick={() => {
                  setShowShortcuts((v) => !v);
                  setShowExportMenu(false);
                }}
              >
                <HelpCircle className="h-4 w-4" />
              </Button>
              {showShortcuts && (
                <div className="absolute right-0 top-9 z-40 w-64 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs shadow-xl">
                  <p className="mb-2 font-semibold text-[var(--mandali-gold)]">NLE Keyboard Shortcuts</p>
                  <div className="space-y-1 text-[var(--text-secondary)]">
                    <div className="flex justify-between"><span>Play / Pause</span><kbd className="font-mono">Space</kbd></div>
                    <div className="flex justify-between"><span>Split Clip at Playhead</span><kbd className="font-mono">S</kbd></div>
                    <div className="flex justify-between"><span>Drop Sequence Marker</span><kbd className="font-mono">M</kbd></div>
                    <div className="flex justify-between"><span>Loop In / Out</span><kbd className="font-mono">I / O</kbd></div>
                    <div className="flex justify-between"><span>Undo / Redo</span><kbd className="font-mono">Ctrl+Z</kbd></div>
                    <div className="flex justify-between"><span>Zoom at Cursor</span><kbd className="font-mono">Ctrl+Scroll</kbd></div>
                    <div className="flex justify-between"><span>Fit Entire Cut</span><kbd className="font-mono">F</kbd></div>
                    <div className="flex justify-between"><span>Bypass Snap</span><kbd className="font-mono">Shift+Drag</kbd></div>
                    <div className="flex justify-between"><span>Remove Selected</span><kbd className="font-mono">Del</kbd></div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Transport & Edit Controls Strip */}
        <Panel className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => setPlayheadMs(0)} title="Go to Start">
              <SkipBack className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPlayheadMs((m) => Math.max(0, m - frameStepMs))}
              title="Step -1 Frame"
            >
              <StepBack className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="gold" onClick={() => setIsPlaying((p) => !p)} title="Play / Pause (Space)">
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'Pause' : 'Play'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPlayheadMs((m) => m + frameStepMs)}
              title="Step +1 Frame"
            >
              <StepForward className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant={loopEnabled ? 'primary' : 'secondary'}
              onClick={() => setLoopEnabled((v) => !v)}
              title="Toggle Loop (L)"
            >
              <Repeat className="h-3.5 w-3.5" />
            </Button>

            {/* Dual Timecode + Runtime Pill */}
            <div className="ml-1 flex items-center gap-2 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-xs">
              <span className="font-semibold text-[var(--mandali-gold)]">{formatExactMs(playheadMs)}</span>
              <span className="text-[var(--text-secondary)]">{formatSmpte(playheadMs, fps)}</span>
              <select
                value={fps}
                onChange={async (e) => {
                  const newFps = Number(e.target.value);
                  if (!sequence) return;
                  await apiFetch(`/api/timeline/sequences/${sequence.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ fps: newFps }),
                  });
                  setSequence({ ...sequence, fps: newFps });
                }}
                className="bg-transparent text-[10px] text-[var(--text-muted)] focus:outline-none"
                aria-label="Sequence FPS"
              >
                {TIMELINE_FPS_OPTIONS.map((f) => (
                  <option key={f} value={f} className="bg-[var(--bg-elevated)]">
                    {f} fps
                  </option>
                ))}
              </select>
            </div>

            <span className="rounded bg-[var(--bg-canvas)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)]">
              Cut {formatShortSec(totalCutMs)} / {formatShortSec((sequence?.target_duration_sec || 600) * 1000)}
            </span>
          </div>

          {/* Right Edit Tools */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" disabled={!undoStack.length} onClick={handleUndo} title="Undo (Ctrl+Z)">
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="secondary" disabled={!redoStack.length} onClick={handleRedo} title="Redo (Ctrl+Shift+Z)">
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => handleSplitAtPlayhead()} title="Split Clip at Playhead (S)">
              <Scissors className="h-3.5 w-3.5" />
              Split
            </Button>
            <Button size="sm" variant="secondary" onClick={handleDropRulerMarker} title="Drop Sequence Marker (M)">
              <Bookmark className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
              Marker
            </Button>
            <StudioTooltip label="Toggle Magnetic Snap (N)">
              <Button
                size="sm"
                variant={sequence?.snap_enabled ? 'primary' : 'secondary'}
                onClick={async () => {
                  if (!sequence) return;
                  const nextSnap = !sequence.snap_enabled;
                  await apiFetch(`/api/timeline/sequences/${sequence.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ snap_enabled: nextSnap }),
                  });
                  setSequence({ ...sequence, snap_enabled: nextSnap });
                }}
                aria-label="Toggle Magnetic Snap"
              >
                <Magnet className="h-3.5 w-3.5" />
              </Button>
            </StudioTooltip>

            {/* Overlap Mode + Live Collision Warning Badge */}
            {sequence && (() => {
              const totalOverlaps = tracks.reduce(
                (sum, tr) => sum + countTrackOverlaps(elements.filter((el) => el.track_id === tr.id)),
                0
              );
              return (
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="w-28 shrink-0">
                    <Select
                      value={sequence.overlap_mode}
                      onChange={async (e) => {
                        const mode = e.target.value as 'push' | 'ripple' | 'stack';
                        await apiFetch(`/api/timeline/sequences/${sequence.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ overlap_mode: mode }),
                        });
                        setSequence({ ...sequence, overlap_mode: mode });
                        toast.info(`Overlap Mode: ${mode.toUpperCase()}`);
                      }}
                      className="h-7 text-xs"
                      aria-label="Overlap Mode"
                    >
                      <option value="push">Mode: Push</option>
                      <option value="ripple">Mode: Ripple</option>
                      <option value="stack">Mode: Stack</option>
                    </Select>
                  </div>
                  {totalOverlaps > 0 && (
                    <StudioTooltip label={`${totalOverlaps} clip collision(s) detected. Switch to Push or Ripple to auto-resolve.`}>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--status-danger)]/50 bg-[var(--mithra-red-soft)] text-[10px] font-mono-time font-semibold text-[var(--status-danger)] whitespace-nowrap">
                        ⚠ {totalOverlaps} overlap{totalOverlaps === 1 ? '' : 's'}
                      </span>
                    </StudioTooltip>
                  )}
                </div>
              );
            })()}

            {/* Zoom + Fit */}
            <div className="flex items-center gap-1.5 pl-1 text-[11px] text-[var(--text-muted)]">
              <span>Scale</span>
              <input
                type="range"
                min={4}
                max={120}
                value={pxPerSec}
                onChange={(e) => setPxPerSec(Number(e.target.value))}
                className="w-20 accent-[var(--mandali-gold)]"
                aria-label="Timeline Zoom Scale"
              />
              <Button size="sm" variant="secondary" onClick={handleFitAll} title="Fit All (F)">
                <Maximize2 className="h-3 w-3" />
                Fit
              </Button>
            </div>
          </div>
        </Panel>

        {/* Main Studio Workspace Grid: Bin + Multi-Track Timeline + Animatic Monitor / Clip Inspector */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          {showBin && (
            <div className="lg:col-span-3 xl:col-span-2">
              <StudioBinDrawer
                project={project}
                bin={bin}
                onPlaceAtPlayhead={(item) => handlePlaceBinItem(item)}
                onClose={() => setShowBin(false)}
              />
            </div>
          )}

          {/* Center Multi-Track NLE Canvas */}
          <div
            className={
              showBin && (showMonitor || selectedClip)
                ? 'lg:col-span-6 xl:col-span-7'
                : showBin || showMonitor || selectedClip
                  ? 'lg:col-span-9 xl:col-span-9'
                  : 'lg:col-span-12'
            }
          >
            <Panel className="overflow-hidden p-0">
              <div
                ref={scrollContainerRef}
                onWheel={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    setPxPerSec((prev) => Math.max(4, Math.min(120, prev + (e.deltaY < 0 ? 6 : -6))));
                  }
                }}
                className="relative overflow-x-auto bg-[var(--bg-canvas)]"
              >
                <div style={{ width: `${timelineWidthPx + 196}px` }} className="relative">
                  {/* Sticky Ruler Header */}
                  <div className="sticky top-0 z-20 flex border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <div className="sticky left-0 z-30 flex w-[196px] shrink-0 items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                        Tracks ({tracks.length})
                      </span>
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setShowAddLane((v) => !v)}
                          className="inline-flex items-center gap-0.5 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--mandali-gold)] hover:bg-[var(--bg-surface)]"
                        >
                          <Plus className="h-2.5 w-2.5" />
                          Add Lane
                        </button>
                        {showAddLane && (
                          <div className="absolute left-0 top-7 z-40 w-52 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 shadow-xl space-y-2">
                            <Input
                              value={laneName}
                              onChange={(e) => setLaneName(e.target.value)}
                              placeholder="BGM / SFX / VFX..."
                              className="h-7 text-xs"
                            />
                            <Select value={laneKind} onChange={(e) => setLaneKind(e.target.value)} className="h-7 text-xs">
                              {Object.entries(TRACK_KIND_META).map(([k, meta]) => (
                                <option key={k} value={k}>
                                  {meta.label}
                                </option>
                              ))}
                            </Select>
                            <Button
                              size="sm"
                              variant="gold"
                              className="w-full"
                              onClick={async () => {
                                if (!laneName.trim() || !sequence) return;
                                await apiFetch(`/api/projects/${project.id}/timeline/tracks`, {
                                  method: 'POST',
                                  body: JSON.stringify({
                                    sequence_id: sequence.id,
                                    name: laneName.trim(),
                                    track_type: TRACK_KIND_META[laneKind]?.label || 'Audio',
                                    track_kind: laneKind,
                                    color: TRACK_KIND_META[laneKind]?.color || '#D1A75A',
                                  }),
                                });
                                setLaneName('');
                                setShowAddLane(false);
                                await loadWorkspace(sequence.id);
                              }}
                            >
                              Create Lane
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>

                    <TimelineRuler
                      totalMs={totalCanvasMs}
                      pxPerSec={pxPerSec}
                      playheadMs={playheadMs}
                      bpm={primaryBpm}
                      timelineMarkers={timelineMarkers}
                      audioMarkers={audioMarkers}
                      onSeek={(ms) => setPlayheadMs(ms)}
                      onDeleteTimelineMarker={async (mkId) => {
                        await apiFetch(`/api/timeline/markers/${mkId}`, { method: 'DELETE' });
                        setTimelineMarkers((prev) => prev.filter((m) => m.id !== mkId));
                      }}
                    />
                  </div>

                  {/* Magnetic Snap Guide Line */}
                  {dragState?.guideMs !== null && dragState?.guideMs !== undefined && (
                    <div
                      style={{ left: `${196 + (dragState.guideMs / 1000) * pxPerSec}px` }}
                      className="pointer-events-none absolute bottom-0 top-8 z-20 w-px border-l border-dashed border-[var(--mandali-gold)]"
                    />
                  )}

                  {/* Full-Height Playhead Vertical Line */}
                  <div
                    style={{ left: `${196 + (playheadMs / 1000) * pxPerSec}px` }}
                    className="pointer-events-none absolute bottom-0 top-8 z-20 w-[2px] bg-[var(--mithra-red)]"
                  />

                  {/* Track Rows */}
                  <div className="relative">
                    {tracks.map((tr) => {
                      const rowClips = elements.filter((el) => el.track_id === tr.id);
                      return (
                        <TrackLaneRow
                          key={tr.id}
                          track={tr}
                          clips={rowClips}
                          pxPerSec={pxPerSec}
                          totalMs={totalCanvasMs}
                          selectedClipId={selectedClipId}
                          dragState={dragState}
                          overlapMode={sequence?.overlap_mode || 'push'}
                          anySoloActive={anySoloActive}
                          peaksByAudioId={peaksByAudioId}
                          thumbByClipId={thumbByClipId}
                          outOfSyncByClipId={outOfSyncByClipId}
                          isEditingTrackName={editingTrackId === tr.id}
                          editingTrackName={editingTrackName}
                          onStartEditTrackName={() => {
                            setEditingTrackId(tr.id);
                            setEditingTrackName(tr.name);
                          }}
                          onChangeEditTrackName={setEditingTrackName}
                          onCommitTrackName={async () => {
                            const clean = editingTrackName.trim();
                            setEditingTrackId(null);
                            if (!clean || clean === tr.name) return;
                            await apiFetch(`/api/timeline/tracks/${tr.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ name: clean }),
                            });
                            setTracks((prev) => prev.map((t) => (t.id === tr.id ? { ...t, name: clean } : t)));
                          }}
                          onCancelTrackName={() => setEditingTrackId(null)}
                          onUpdateTrack={async (patch) => {
                            const updated = await apiFetch<TimelineTrackItem>(`/api/timeline/tracks/${tr.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify(patch),
                            });
                            setTracks((prev) => prev.map((t) => (t.id === tr.id ? updated : t)));
                          }}
                          onStartClipPointer={handleStartClipPointer}
                          onSelectClip={(c) => setSelectedClipId(c.id)}
                          dropGhostStartMs={binDropGhostMs}
                        />
                      );
                    })}

                    {/* Helpful Empty Canvas Overlay */}
                    {elements.length === 0 && (
                      <div className="pointer-events-auto absolute inset-0 left-[196px] flex items-center justify-center bg-black/45 p-6 backdrop-blur-[1px]">
                        <div className="max-w-md rounded-[8px] border border-dashed border-[var(--mandali-gold)]/50 bg-[var(--bg-surface)]/95 p-5 text-center shadow-2xl">
                          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                            Empty Rough Cut Sequence
                          </h3>
                          <p className="mt-1 text-xs text-[var(--text-secondary)]">
                            Auto-assemble scenes, shots, storyboard panels, and locked dialogue audio from {project.title} in one click — or drag items from the Studio Bin.
                          </p>
                          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                            <Button size="sm" variant="gold" onClick={handleAutoAssemble} disabled={assembling}>
                              <Wand2 className="h-3.5 w-3.5" />
                              Auto-Assemble from Slate
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => setShowBin(true)}>
                              <FolderKanban className="h-3.5 w-3.5" />
                              Open Unplaced Studio Bin
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </Panel>
          </div>

          {/* Right Pane: Live Animatic Monitor & Clip Inspector */}
          {(showMonitor || selectedClip) && (
            <div className="space-y-3 lg:col-span-3 xl:col-span-3">
              {showMonitor && (
                <AnimaticMonitor
                  project={project}
                  playheadMs={playheadMs}
                  tracks={tracks}
                  elements={elements}
                  scenes={scenes}
                  shots={shots}
                  boards={boards}
                />
              )}

              {selectedClip && (
                <ClipInspectorDrawer
                  clip={selectedClip}
                  tracks={tracks}
                  scenes={scenes}
                  shots={shots}
                  playheadMs={playheadMs}
                  outOfSyncDurationMs={outOfSyncByClipId.get(selectedClip.id) ?? null}
                  onClose={() => setSelectedClipId(null)}
                  onSaveClip={async (clipId, patch) => {
                    await commitBatch({ updates: [{ id: clipId, ...patch }] });
                    toast.success('Updated clip timing.');
                  }}
                  onSplitClip={(c) => handleSplitAtPlayhead(c)}
                  onDuplicateClip={async (c) => {
                    const dur = Math.max(400, c.end_ms - c.start_ms);
                    await commitBatch({
                      creates: [
                        {
                          ...c,
                          title: `${c.title} (Copy)`,
                          start_ms: c.end_ms,
                          end_ms: c.end_ms + dur,
                          locked: false,
                        },
                      ],
                    });
                    toast.success(`Duplicated '${c.title}'.`);
                  }}
                  onDeleteClip={handleDeleteClip}
                  onNavigate={onNavigate}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </DragDropProvider>
  );
};
