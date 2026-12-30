import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Film, ListChecks, Minus, Plus, Sparkles, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { SmoothCaretTextarea } from '@/components/ui/SmoothCaretField';
import { classifyFieldKind, countSpokenVoWords, LineKind } from '@/utils/screenplayLineParser';
import { EditStudioBundle, editStudioApi } from '@/lib/editStudioApi';
import { EditTimelineStudio } from './edit-studio/EditTimelineStudio';
import { MasterBlueprintPanel } from './edit-studio/MasterBlueprintPanel';
import { BeatRow } from './BeatRow';
import { SceneFxStrip } from './SceneFxStrip';
import {
  computeTimeline,
  DEFAULT_PROJECT_FPS,
  DEFAULT_SPEAKING_RATE,
  extractTeaserSpecs,
  framesToMs,
  msToFrames,
} from './timecode';
import { FxCategory, FxPosition, FxReorderUpdate, SceneFxCue } from './useFxCues';
import { ScriptBeat } from './useBeats';

const FPS_OPTIONS = [24, 25, 30, 60] as const;

const QUICK_SFX_CHIPS = [
  'Reverse Riser',
  '2f Impact Flash',
  'Bass Drop',
  'Smash-Cut',
  'Reverb',
  'Rewind',
  'Silence Drop',
  'Pixel Reveal',
];

const QUICK_PIPELINE_CHIPS = [
  'Posterize 12 FPS',
  'Blender 12 FPS',
  'AE Push-In 100%→108% (24 FPS)',
  'AI Lip-Sync',
  '16mm Grain',
  'Halftone Dots',
  'B&W → Chilli Red #DD5555',
  'Coal Black Silhouette',
];

interface BeatFlavorMap {
  [beatId: string]: {
    active: 1 | 2;
    flavor2: string;
  };
}

interface EditViewProps {
  projectId: string;
  partId: string;
  beats: ScriptBeat[];
  loading: boolean;
  speakingRate?: number;
  fxCues?: SceneFxCue[];
  onAddFx?: (payload: {
    scene_id: string;
    beat_id?: string | null;
    position: FxPosition;
    category: FxCategory;
    label: string;
    notes?: string;
  }) => Promise<unknown>;
  onPatchFx?: (
    cueId: string,
    patch: Partial<Pick<SceneFxCue, 'position' | 'category' | 'label' | 'notes' | 'is_applied'>>
  ) => Promise<unknown>;
  onMoveReorderFx?: (updates: FxReorderUpdate[]) => Promise<unknown>;
  onDeleteFx?: (cueId: string) => Promise<unknown>;
  onAddBeat: (partial?: Partial<ScriptBeat>) => Promise<ScriptBeat | null>;
  onPatchBeat: (id: string, rev: number, patch: Partial<ScriptBeat>) => Promise<ScriptBeat | null>;
  onDeleteBeat: (id: string) => Promise<void>;
  onReorderBeats: (orderedIds: string[]) => Promise<void>;
  onCommitOutline: (parsedBeats: Partial<ScriptBeat>[], requestId: string) => Promise<unknown>;
  onOpenPaste: () => void;
}

export const EditView: React.FC<EditViewProps> = ({
  projectId,
  partId,
  beats,
  loading,
  speakingRate = DEFAULT_SPEAKING_RATE,
  fxCues = [],
  onAddFx,
  onPatchFx,
  onMoveReorderFx,
  onDeleteFx,
  onAddBeat,
  onPatchBeat,
  onDeleteBeat,
  onReorderBeats,
  onCommitOutline,
  onOpenPaste,
}) => {
  const [retentionGuard, setRetentionGuard] = useState(false);
  const [studioMode, setStudioMode] = useState<'timeline' | 'blueprint' | 'beat_fx'>('timeline');
  const [studioBundle, setStudioBundle] = useState<EditStudioBundle | null>(null);
  const [studioLoading, setStudioLoading] = useState(false);
  const [externalJump, setExternalJump] = useState<{ sec: number; clipId?: string; nonce: number } | null>(null);

  const refreshEditStudio = useCallback(async () => {
    if (!projectId) return;
    setStudioLoading(true);
    try {
      const data = await editStudioApi.getBundle(projectId);
      setStudioBundle(data);
    } catch {
      // keep existing UI usable offline
    } finally {
      setStudioLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void refreshEditStudio();
  }, [refreshEditStudio]);

  const handleJumpToTime = useCallback((sec: number, clipId?: string) => {
    setStudioMode('timeline');
    setExternalJump({ sec, clipId, nonce: Date.now() });
  }, []);
  const [fps, setFps] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(`mm_edit_fps_${projectId}`));
      return FPS_OPTIONS.includes(saved as (typeof FPS_OPTIONS)[number]) ? saved : DEFAULT_PROJECT_FPS;
    } catch {
      return DEFAULT_PROJECT_FPS;
    }
  });
  const [flavors, setFlavors] = useState<BeatFlavorMap>(() => {
    try {
      const raw = localStorage.getItem(`mm_beat_flavors_${projectId}`);
      return raw ? (JSON.parse(raw) as BeatFlavorMap) : {};
    } catch {
      return {};
    }
  });
  const [selectedBeatId, setSelectedBeatId] = useState<string | null>(null);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [voOverrides, setVoOverrides] = useState<Record<string, LineKind>>(() => {
    try {
      const raw = localStorage.getItem(`mm_vo_overrides_${projectId}`);
      return raw ? (JSON.parse(raw) as Record<string, LineKind>) : {};
    } catch {
      return {};
    }
  });

  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const inspectorFxRef = useRef<HTMLDivElement | null>(null);

  // Right inspector drafts synced with selected beat
  const [inspVisual, setInspVisual] = useState('');
  const [inspSfx, setInspSfx] = useState('');
  const [inspDurDraft, setInspDurDraft] = useState('');
  const [sfxChipOpen, setSfxChipOpen] = useState(false);
  const [pipeChipOpen, setPipeChipOpen] = useState(false);

  const changeFps = (nextFps: number) => {
    setFps(nextFps);
    try {
      localStorage.setItem(`mm_edit_fps_${projectId}`, String(nextFps));
    } catch {
      // ignore
    }
  };

  const saveFlavors = (next: BeatFlavorMap) => {
    setFlavors(next);
    try {
      localStorage.setItem(`mm_beat_flavors_${projectId}`, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const applyQuickDurationMs = (ms: number) => {
    if (!selectedBeat) return;
    setInspDurDraft((ms / 1000).toFixed(2));
    void onPatchBeat(selectedBeat.id, selectedBeat.rev, { duration_ms: Math.round(ms) });
  };

  const copyCutSheet = async () => {
    const lines = timeline.entries.map((e, i) => {
      const b = e.item;
      const fr = msToFrames(e.computed_duration_ms, fps);
      const fl = flavors[b.id];
      const visualTxt = fl?.active === 2 && fl.flavor2.trim() ? `[F2] ${fl.flavor2.trim()}` : b.visual || '';
      const header = `${e.start_tc}–${e.end_tc} (${(e.computed_duration_ms / 1000).toFixed(2)}s / ${fr}f @${fps}fps) — ${b.section || `Beat ${i + 1}`}`;
      const body = [visualTxt, b.vo ? `VO: "${b.vo}"` : '', b.sfx ? `SFX: ${b.sfx}` : '', b.grade ? `GRADE: ${b.grade}` : '']
        .filter(Boolean)
        .join(' | ');
      return body ? `${header}\n  ${body}` : header;
    });
    const text = `MITHRAMANDALI CUT SHEET (${fps} FPS • Total ${timeline.total_tc})\n\n${lines.join('\n\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied frame-accurate Cut Sheet to clipboard!');
    } catch {
      toast.error('Clipboard blocked — copy manually.');
    }
  };

  const timeline = useMemo(
    () => computeTimeline(beats, speakingRate),
    [beats, speakingRate]
  );

  // Keep selectedBeatId valid
  useEffect(() => {
    if (beats.length === 0) {
      setSelectedBeatId(null);
      return;
    }
    if (!selectedBeatId || !beats.some((b) => b.id === selectedBeatId)) {
      setSelectedBeatId(beats[0].id);
    }
  }, [beats, selectedBeatId]);

  const selectedEntry = useMemo(
    () => timeline.entries.find((e) => e.item.id === selectedBeatId) || timeline.entries[0] || null,
    [timeline.entries, selectedBeatId]
  );
  const selectedBeat = selectedEntry?.item || null;

  useEffect(() => {
    if (!selectedBeat) return;
    setInspVisual(selectedBeat.visual || '');
    setInspSfx(selectedBeat.sfx || selectedBeat.transition || '');
    setInspDurDraft(
      selectedBeat.duration_ms ? String((selectedBeat.duration_ms / 1000).toFixed(1)) : ''
    );
  }, [selectedBeat?.id, selectedBeat?.rev, selectedBeat?.visual, selectedBeat?.sfx, selectedBeat?.transition, selectedBeat?.duration_ms]);

  const flaggedCount = useMemo(
    () =>
      timeline.entries.filter(
        (e) => e.computed_duration_ms > 4500 && e.item.hold_ok !== 1
      ).length,
    [timeline.entries]
  );

  const voOnlyMetrics = useMemo(() => {
    let words = 0;
    for (const b of beats) {
      const override = voOverrides[b.id];
      const kind = classifyFieldKind(b.vo, override);
      if (kind === 'vo' && (b.vo || '').trim()) {
        words +=
          override === 'vo'
            ? countSpokenVoWords(`"${(b.vo || '').replace(/["“”]/g, ' ')}"`)
            : countSpokenVoWords(b.vo);
      }
    }
    const paceSec = speakingRate > 0 ? words / speakingRate : 0;
    return { words, paceSec };
  }, [beats, voOverrides, speakingRate]);

  const warningByBeat = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of timeline.warnings) {
      if (w.beat_id) m.set(w.beat_id, w.message);
    }
    return m;
  }, [timeline.warnings]);

  const legacyAvRows = useMemo(() => {
    try {
      const raw = localStorage.getItem(`mm_av_script_${projectId}_${partId}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [projectId, partId]);

  const handleToggleLineKind = (beatId: string, next: LineKind) => {
    setVoOverrides((prev) => {
      const updated = { ...prev, [beatId]: next };
      try {
        localStorage.setItem(`mm_vo_overrides_${projectId}`, JSON.stringify(updated));
      } catch {
        // ignore quota errors
      }
      return updated;
    });
  };

  const handleImportLegacy = async () => {
    if (legacyAvRows.length === 0) return;
    const mapped: Partial<ScriptBeat>[] = legacyAvRows.map((r: Record<string, unknown>) => ({
      section: typeof r.section === 'string' ? r.section : '',
      visual: typeof r.visual === 'string' ? r.visual : '',
      vo: typeof r.vo === 'string' ? r.vo : '',
      sfx: typeof r.sfx === 'string' ? r.sfx : '',
      duration_ms:
        typeof r.durationSec === 'number' && r.durationSec > 0
          ? Math.round(r.durationSec * 1000)
          : null,
    }));
    const res = await onCommitOutline(mapped, `legacy-import-${projectId}-${partId}-${Date.now()}`);
    if (res) toast.success(`Imported ${mapped.length} legacy AV rows into SQLite beats.`);
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= beats.length) return;
    const copy = beats.map((b) => b.id);
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    void onReorderBeats(copy);
  };

  const focusBeatFromTimeline = (beatId: string) => {
    setSelectedBeatId(beatId);
    const el = cardRefs.current.get(beatId);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const stepSelectedDuration = (deltaSec: number) => {
    if (!selectedBeat || !selectedEntry) return;
    const curSec = selectedEntry.computed_duration_ms / 1000;
    const nextSec = Math.max(0.08, Math.round((curSec + deltaSec) * 100) / 100);
    setInspDurDraft(nextSec.toFixed(2));
    void onPatchBeat(selectedBeat.id, selectedBeat.rev, {
      duration_ms: Math.round(nextSec * 1000),
    });
  };

  const totalDurSafe = Math.max(timeline.total_duration_ms, 1000);

  return (
    <div className="space-y-4 pb-10" data-testid="screenplay-edit-view">
      {/* Focused Edit Studio Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-black/35 p-1 backdrop-blur-md"
          data-testid="edit-studio-mode-switcher"
        >
          {(
            [
              { id: 'timeline', label: 'Video Timeline', Icon: Film },
              { id: 'blueprint', label: 'Master Blueprint', Icon: ListChecks },
              { id: 'beat_fx', label: 'Beat FX (Script)', Icon: Sparkles },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = studioMode === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setStudioMode(id)}
                data-testid={`edit-mode-${id}`}
                className={`inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs font-medium transition-all cursor-pointer ${
                  active
                    ? 'bg-[#D4AF37] text-[#111215] font-semibold shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[#F5F2EB]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        {studioLoading && (
          <span className="text-[10px] font-mono text-[var(--text-muted)]">Syncing edit studio…</span>
        )}
      </div>

      {studioMode === 'timeline' ? (
        <EditTimelineStudio
          projectId={projectId}
          fps={studioBundle?.fps || fps}
          markers={studioBundle?.markers || []}
          clips={studioBundle?.clips || []}
          sceneDetectAvailable={Boolean(studioBundle?.scene_detect_available)}
          onRefresh={refreshEditStudio}
          externalJump={externalJump}
        />
      ) : studioMode === 'blueprint' ? (
        <MasterBlueprintPanel
          projectId={projectId}
          fps={studioBundle?.fps || fps}
          clips={studioBundle?.clips || []}
          blueprintItems={studioBundle?.blueprint_items || []}
          onRefresh={refreshEditStudio}
          onJumpToTime={handleJumpToTime}
        />
      ) : (
        <div className="space-y-4">
      {/* Legacy AV Script Import Banner */}
      {legacyAvRows.length > 0 && beats.length === 0 && (
        <div className="rounded-xl border border-[#D4AF37]/40 bg-white/[0.03] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[var(--text-secondary)]">
            Found <strong>{legacyAvRows.length}</strong> previous localStorage AV Script rows for this part.
          </span>
          <button
            type="button"
            onClick={handleImportLegacy}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] cursor-pointer"
          >
            <Upload className="w-3 h-3" /> Import into Beats
          </button>
        </div>
      )}

      {/* 1. TOP MINI HORIZONTAL TIMELINE STRIP (Premiere / CapCut feel, h-16) */}
      {beats.length > 0 && (
        <div
          className="h-16 rounded-2xl bg-white/[0.025] backdrop-blur-md border border-white/[0.07] px-3 flex items-center gap-1.5 overflow-x-auto"
          data-testid="edit-mini-timeline"
        >
          <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] pr-1 tabular-nums">
            00:00.00
          </span>
          <div className="flex items-center gap-1.5 flex-1 min-w-[260px] h-11">
            {timeline.entries.map((entry, idx) => {
              const b = entry.item;
              const isSelected = b.id === selectedBeat?.id;
              const widthPct = Math.max(6, (entry.computed_duration_ms / totalDurSafe) * 100);
              const bCues = fxCues.filter((c) => c.beat_id === b.id);
              const hasPre = bCues.some((c) => c.position === 'before');
              const hasIn = bCues.some((c) => c.position === 'during');
              const hasPost = bCues.some((c) => c.position === 'after');
              const specs = extractTeaserSpecs(
                [b.section, b.visual, b.sfx, b.transition, b.grade].filter(Boolean).join(' ')
              );
              const isIgnition = specs.isDrop || specs.isFlash || entry.computed_duration_ms <= 500;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => focusBeatFromTimeline(b.id)}
                  style={{ flexBasis: `${widthPct}%`, flexGrow: Math.max(1, entry.computed_duration_ms / 1000) }}
                  className={`relative h-full min-w-[58px] rounded-xl px-2 py-1 text-left border transition-all cursor-pointer overflow-hidden flex flex-col justify-between ${
                    isSelected
                      ? 'border-[#D4AF37]/80 bg-[#D4AF37]/14 shadow-[0_0_0_1px_rgba(212,175,55,0.2)]'
                      : isIgnition
                        ? 'border-rose-500/45 bg-rose-500/10 hover:border-rose-400'
                        : 'border-white/[0.08] bg-white/[0.03] hover:border-white/[0.2] hover:bg-white/[0.05]'
                  }`}
                  title={`${entry.start_tc}–${entry.end_tc} • ${b.section || `Beat ${idx + 1}`} (${(entry.computed_duration_ms / 1000).toFixed(2)}s / ${msToFrames(entry.computed_duration_ms, fps)}f)`}
                >
                  {isIgnition && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-0 bottom-0 w-[2px] bg-[#DD5555]"
                    />
                  )}
                  {/* Top edge color-coded FX marker dots: PRE cyan, IN gold, POST crimson */}
                  <div className="flex items-center justify-between gap-1">
                    <span className={`font-mono text-[9px] tabular-nums ${isIgnition ? 'text-rose-300' : 'text-[#D4AF37]'}`}>
                      {entry.start_tc}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {hasPre && <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" title="PRE FX" />}
                      {hasIn && <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF37]" title="IN FX" />}
                      {hasPost && <span className="w-1.5 h-1.5 rounded-full bg-[#F43F5E]" title="POST FX" />}
                    </div>
                  </div>
                  <span className="text-[10px] font-medium text-[var(--text-primary)] truncate">
                    {b.section || `Beat ${idx + 1}`}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="shrink-0 flex items-center gap-1.5 pl-1">
            <select
              aria-label="Project Edit FPS"
              value={fps}
              onChange={(e) => changeFps(Number(e.target.value))}
              className="h-6 rounded-full border border-white/[0.1] bg-black/30 px-1.5 font-mono text-[9.5px] text-[#D4AF37] focus:outline-none cursor-pointer"
            >
              {FPS_OPTIONS.map((opt) => (
                <option key={opt} value={opt} className="bg-[#111318] text-[#F5F2EB]">
                  {opt} FPS
                </option>
              ))}
            </select>
            <span className="font-mono text-[10px] font-semibold text-[var(--text-primary)] tabular-nums">
              {timeline.total_tc}
            </span>
          </div>
        </div>
      )}

      {/* Empty State */}
      {loading && beats.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-10 text-center text-xs text-[var(--text-muted)]">
          Loading beats…
        </div>
      ) : beats.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-12 text-center space-y-3">
          <p className="text-sm font-semibold text-[var(--text-primary)]">No edit beats yet</p>
          <p className="text-xs text-[var(--text-muted)]">
            Add a beat manually or paste a rough outline to build your timeline cut-sheet.
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={onOpenPaste}
              className="h-8 px-4 rounded-full text-xs font-medium border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] cursor-pointer"
            >
              Paste outline
            </button>
            <button
              type="button"
              onClick={() => void onAddBeat()}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add beat
            </button>
          </div>
        </div>
      ) : (
        /* 2. HYBRID 2-COLUMN SPLIT WORKSPACE */
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)] gap-4 items-start">
          {/* Left Column: Flowing Floating Glass Beat Cards */}
          <div className="space-y-2.5 min-w-0">
            {timeline.entries.map((entry, idx) => (
              <BeatRow
                key={entry.item.id}
                beat={entry.item}
                index={idx}
                totalCount={beats.length}
                selected={entry.item.id === selectedBeat?.id}
                startTc={entry.start_tc}
                endTc={entry.end_tc}
                fps={fps}
                activeFlavor={flavors[entry.item.id]?.active || 1}
                hasFlavorAlt={Boolean(flavors[entry.item.id]?.flavor2?.trim())}
                computedDurationMs={entry.computed_duration_ms}
                speakingRate={speakingRate}
                warningMsg={warningByBeat.get(entry.item.id)}
                retentionGuard={retentionGuard}
                lineKindOverride={voOverrides[entry.item.id]}
                fxCues={fxCues}
                cardRef={(node) => {
                  if (node) cardRefs.current.set(entry.item.id, node);
                  else cardRefs.current.delete(entry.item.id);
                }}
                onSelect={() => {
                  setSelectedBeatId(entry.item.id);
                  if (window.innerWidth < 1024) setMobileInspectorOpen(true);
                }}
                onQuickAddFx={(pos) => {
                  setSelectedBeatId(entry.item.id);
                  if (window.innerWidth < 1024) setMobileInspectorOpen(true);
                  requestAnimationFrame(() => {
                    inspectorFxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    const btn = inspectorFxRef.current?.querySelector(
                      `[data-testid="fx-add-${pos === 'before' ? 'pre' : pos === 'during' ? 'in' : 'post'}"]`
                    ) as HTMLButtonElement | null;
                    btn?.click();
                  });
                }}
                onToggleFxDone={(cue) => {
                  if (onPatchFx) {
                    void onPatchFx(cue.id, { is_applied: cue.is_applied === 1 ? 0 : 1 });
                  }
                }}
                onDeleteFx={(cueId) => {
                  if (onDeleteFx) void onDeleteFx(cueId);
                }}
                onToggleLineKind={handleToggleLineKind}
                onPatch={(id, rev, patch) => {
                  void onPatchBeat(id, rev, patch);
                }}
                onMove={handleMove}
                onDelete={(id) => {
                  const delIdx = beats.findIndex((x) => x.id === id);
                  const remaining = beats.filter((x) => x.id !== id);
                  if (selectedBeatId === id) {
                    const nextBeat =
                      remaining.length > 0
                        ? remaining[Math.min(Math.max(0, delIdx), remaining.length - 1)]
                        : null;
                    setSelectedBeatId(nextBeat ? nextBeat.id : null);
                  }
                  void onDeleteBeat(id);
                }}
                onAddAfter={() => {
                  void onAddBeat();
                }}
              />
            ))}

            {/* Slim Bottom Summary Rail */}
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] backdrop-blur-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onAddBeat()}
                  data-testid="edit-add-beat-btn"
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add beat
                </button>
                <button
                  type="button"
                  onClick={() => void copyCutSheet()}
                  data-testid="edit-copy-cutsheet-btn"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium border border-white/[0.12] bg-white/[0.04] text-[var(--text-primary)] hover:border-[#D4AF37]/60 hover:text-[#D4AF37] cursor-pointer"
                >
                  <Copy className="w-3 h-3" /> Copy Cut Sheet
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-sans text-[var(--text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={retentionGuard}
                    onChange={(e) => setRetentionGuard(e.target.checked)}
                    data-testid="retention-guard-toggle"
                    className="accent-[#D4AF37]"
                  />
                  <span>Retention Guard</span>
                  {retentionGuard && flaggedCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                      {flaggedCount} &gt;4.5s
                    </span>
                  )}
                </label>
                <span className="text-[var(--text-muted)]">
                  VO {voOnlyMetrics.words}w (~{voOnlyMetrics.paceSec.toFixed(1)}s)
                </span>
                <span className="text-[var(--text-primary)] font-semibold tabular-nums">
                  {timeline.total_tc}
                </span>
              </div>
            </div>
          </div>

          {/* Mobile Backdrop for Slide-Up Beat FX Inspector Sheet (< lg) */}
          {selectedBeat && mobileInspectorOpen && (
            <div
              onClick={() => setMobileInspectorOpen(false)}
              aria-hidden="true"
              className="lg:hidden fixed inset-0 z-[95] bg-black/70 backdrop-blur-[2px]"
            />
          )}

          {/* Right Column: Sticky Inspector on Desktop (lg+), Slide-Up Bottom Sheet on Mobile (< lg) */}
          {selectedBeat && selectedEntry && (
            <aside
              className={`${
                mobileInspectorOpen
                  ? 'fixed inset-x-0 bottom-0 z-[100] max-h-[82vh] overflow-y-auto rounded-t-3xl rounded-b-none'
                  : 'hidden lg:block'
              } lg:relative lg:inset-auto lg:z-auto lg:max-h-none lg:overflow-visible lg:sticky lg:top-4 lg:rounded-2xl border border-white/[0.08] bg-[#111318]/95 lg:bg-[#111318]/85 backdrop-blur-md p-4 pb-8 space-y-4 text-xs shadow-2xl lg:shadow-none`}
              data-testid="edit-sticky-inspector"
            >
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-[#D4AF37]">
                    <Sparkles className="w-3 h-3" /> Beat Inspector • {selectedEntry.start_tc}
                  </div>
                  <div className="text-sm font-semibold text-[var(--text-primary)] truncate mt-0.5">
                    {selectedBeat.section || `Beat ${beats.findIndex((x) => x.id === selectedBeat.id) + 1}`}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="rounded-full border border-[#D4AF37]/35 bg-[#D4AF37]/12 px-2.5 py-0.5 font-mono text-[10px] text-[#D4AF37] tabular-nums">
                    {(selectedEntry.computed_duration_ms / 1000).toFixed(2)}s · {msToFrames(selectedEntry.computed_duration_ms, fps)}f
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileInspectorOpen(false)}
                    aria-label="Close Beat Inspector"
                    className="lg:hidden p-1 rounded-full border border-white/10 bg-white/[0.05] text-zinc-300 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Visual & VFX + A/B Flavor Compare */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    Visual &amp; VFX
                  </label>
                  <div className="flex items-center gap-1">
                    <div className="inline-flex rounded-full border border-white/[0.1] bg-black/25 p-0.5 text-[9.5px] font-mono">
                      {([1, 2] as const).map((flNum) => {
                        const cur = flavors[selectedBeat.id]?.active || 1;
                        return (
                          <button
                            key={flNum}
                            type="button"
                            onClick={() =>
                              saveFlavors({
                                ...flavors,
                                [selectedBeat.id]: {
                                  active: flNum,
                                  flavor2: flavors[selectedBeat.id]?.flavor2 || '',
                                },
                              })
                            }
                            className={`rounded-full px-2 py-0.5 cursor-pointer transition-colors ${
                              cur === flNum
                                ? 'bg-violet-500/25 text-violet-200 font-semibold'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            Flavor {flNum}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPipeChipOpen((v) => !v)}
                      className="text-[10px] font-mono text-[#D4AF37]/80 hover:text-[#D4AF37] cursor-pointer"
                    >
                      {pipeChipOpen ? 'Hide' : '+ Spec'}
                    </button>
                  </div>
                </div>
                <div className="mm-inline-cell rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                  {(flavors[selectedBeat.id]?.active || 1) === 1 ? (
                    <SmoothCaretTextarea
                      minRows={2}
                      value={inspVisual}
                      onChange={(e) => setInspVisual(e.target.value)}
                      onBlur={() => {
                        if (inspVisual !== (selectedBeat.visual || '')) {
                          void onPatchBeat(selectedBeat.id, selectedBeat.rev, { visual: inspVisual });
                        }
                      }}
                      placeholder="Camera framing, Blender 12 FPS, AE push-in, #DD5555 grade…"
                      className="bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/45 focus:outline-none leading-relaxed"
                    />
                  ) : (
                    <SmoothCaretTextarea
                      minRows={2}
                      value={flavors[selectedBeat.id]?.flavor2 || ''}
                      onChange={(e) =>
                        saveFlavors({
                          ...flavors,
                          [selectedBeat.id]: {
                            active: 2,
                            flavor2: e.target.value,
                          },
                        })
                      }
                      placeholder="Alternate Flavor 2 cut idea (e.g. Graphic Silhouette Pop, #DD5555 halftone)…"
                      className="bg-transparent text-xs text-violet-100 placeholder:text-violet-300/40 focus:outline-none leading-relaxed"
                    />
                  )}
                </div>
                {pipeChipOpen && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {QUICK_PIPELINE_CHIPS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          const isF2 = (flavors[selectedBeat.id]?.active || 1) === 2;
                          if (isF2) {
                            const cur = (flavors[selectedBeat.id]?.flavor2 || '').trim();
                            saveFlavors({
                              ...flavors,
                              [selectedBeat.id]: { active: 2, flavor2: cur ? `${cur} · ${c}` : c },
                            });
                          } else {
                            const cleaned = inspVisual.trim();
                            const next = cleaned ? `${cleaned} · ${c}` : c;
                            setInspVisual(next);
                            void onPatchBeat(selectedBeat.id, selectedBeat.rev, { visual: next });
                          }
                        }}
                        className="rounded-full px-2 py-0.5 text-[10px] border border-cyan-400/25 bg-cyan-400/[0.06] text-cyan-200 hover:border-cyan-300 cursor-pointer"
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* SFX / Transition */}
              <div className="space-y-1.5 relative">
                <div className="flex items-center justify-between">
                  <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    SFX / Transition
                  </label>
                  <button
                    type="button"
                    onClick={() => setSfxChipOpen((v) => !v)}
                    className="text-[10px] font-mono text-[#D4AF37]/80 hover:text-[#D4AF37] cursor-pointer"
                  >
                    {sfxChipOpen ? 'Hide chips' : '+ Quick chip'}
                  </button>
                </div>
                <div className="mm-inline-cell rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                  <SmoothCaretTextarea
                    minRows={2}
                    value={inspSfx}
                    onChange={(e) => {
                      const val = e.target.value;
                      setInspSfx(val);
                      if (val.endsWith('/')) setSfxChipOpen(true);
                    }}
                    onBlur={() => {
                      if (inspSfx !== (selectedBeat.sfx || '')) {
                        void onPatchBeat(selectedBeat.id, selectedBeat.rev, { sfx: inspSfx });
                      }
                    }}
                    placeholder="Type / for quick SFX chips…"
                    className="bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/45 focus:outline-none leading-relaxed"
                  />
                </div>
                {sfxChipOpen && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {QUICK_SFX_CHIPS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          const cleaned = inspSfx.replace(/\/$/, '').trim();
                          const next = cleaned ? `${cleaned} · ${c}` : c;
                          setInspSfx(next);
                          setSfxChipOpen(false);
                          void onPatchBeat(selectedBeat.id, selectedBeat.rev, { sfx: next });
                        }}
                        className="rounded-full px-2 py-0.5 text-[10px] border border-white/[0.08] bg-white/[0.03] text-[var(--text-secondary)] hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Duration Quick Stepper + Auto Badge + Hold OK */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    Duration (s)
                  </label>
                  <span className="text-[10px] font-mono text-[var(--text-muted)]">
                    {selectedBeat.duration_ms ? 'Manual override' : `Auto ${(selectedEntry.computed_duration_ms / 1000).toFixed(1)}s`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => stepSelectedDuration(-0.5)}
                    aria-label="Decrease duration 0.5s"
                    className="h-8 w-8 rounded-full border border-white/[0.1] bg-white/[0.04] flex items-center justify-center text-[var(--text-secondary)] hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="number"
                    min={0.08}
                    step={0.05}
                    value={inspDurDraft}
                    placeholder={(selectedEntry.computed_duration_ms / 1000).toFixed(2)}
                    onChange={(e) => setInspDurDraft(e.target.value)}
                    onBlur={() => {
                      const raw = inspDurDraft.trim();
                      if (!raw) {
                        if (selectedBeat.duration_ms !== null) {
                          void onPatchBeat(selectedBeat.id, selectedBeat.rev, { duration_ms: null });
                        }
                        return;
                      }
                      const parsed = parseFloat(raw);
                      if (Number.isFinite(parsed) && parsed > 0) {
                        void onPatchBeat(selectedBeat.id, selectedBeat.rev, {
                          duration_ms: Math.round(parsed * 1000),
                        });
                      }
                    }}
                    className="flex-1 h-8 rounded-full border border-white/[0.08] bg-white/[0.03] text-center font-mono text-xs text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[#D4AF37]/50"
                  />
                  <button
                    type="button"
                    onClick={() => stepSelectedDuration(0.5)}
                    aria-label="Increase duration 0.5s"
                    className="h-8 w-8 rounded-full border border-white/[0.1] bg-white/[0.04] flex items-center justify-center text-[var(--text-secondary)] hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1 pt-1">
                  {[
                    { label: '2f', ms: framesToMs(2, fps) },
                    { label: '5f', ms: framesToMs(5, fps) },
                    { label: '0.5s', ms: 500 },
                    { label: '1.0s', ms: 1000 },
                    { label: '1.8s', ms: 1800 },
                    { label: '2.5s', ms: 2500 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyQuickDurationMs(preset.ms)}
                      className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[9.5px] text-[var(--text-secondary)] hover:border-[#D4AF37]/60 hover:text-[#D4AF37] cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                {retentionGuard && selectedEntry.computed_duration_ms > 4500 && (
                  <button
                    type="button"
                    onClick={() =>
                      void onPatchBeat(selectedBeat.id, selectedBeat.rev, {
                        hold_ok: selectedBeat.hold_ok === 1 ? 0 : 1,
                      })
                    }
                    className={`w-full mt-1 h-7 rounded-full text-[10px] font-medium border cursor-pointer transition-colors ${
                      selectedBeat.hold_ok === 1
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                    }`}
                  >
                    {selectedBeat.hold_ok === 1 ? '✓ Hold marked intentional' : 'Mark hold as intentional (>4.5s)'}
                  </button>
                )}
              </div>

              {/* Full 3-Zone PRE | IN | POST FX Dock with @dnd-kit Drag-and-Drop */}
              {onAddFx && onPatchFx && onDeleteFx && (
                <div ref={inspectorFxRef} className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                  <div className="text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    FX Dock (Drag between PRE / IN / POST)
                  </div>
                  <SceneFxStrip
                    key={selectedBeat.id}
                    sceneId={selectedBeat.scene_id || 'unlinked'}
                    beatId={selectedBeat.id}
                    cues={fxCues}
                    defaultExpanded={true}
                    compact={false}
                    stacked={true}
                    hideHeaderQuickAdd={true}
                    onAdd={onAddFx}
                    onPatch={onPatchFx}
                    onMoveReorder={onMoveReorderFx}
                    onDelete={onDeleteFx}
                  />
                </div>
              )}
            </aside>
          )}
        </div>
      )}
        </div>
      )}
    </div>
  );
};
