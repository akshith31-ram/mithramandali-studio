import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Sparkles, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { SmoothCaretTextarea } from '@/components/ui/SmoothCaretField';
import { classifyFieldKind, countSpokenVoWords, LineKind } from '@/utils/screenplayLineParser';
import { BeatRow } from './BeatRow';
import { SceneFxStrip } from './SceneFxStrip';
import { computeTimeline, DEFAULT_SPEAKING_RATE } from './timecode';
import { FxCategory, FxPosition, FxReorderUpdate, SceneFxCue } from './useFxCues';
import { ScriptBeat } from './useBeats';

const QUICK_SFX_CHIPS = [
  'Reverb',
  'Rewind',
  'Flash',
  'Pixel Reveal',
  'Silence Drop',
  'Bass Hit',
  'Riser',
  'B&W → Color',
];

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
    const nextSec = Math.max(0.5, Math.round((curSec + deltaSec) * 10) / 10);
    setInspDurDraft(nextSec.toFixed(1));
    void onPatchBeat(selectedBeat.id, selectedBeat.rev, {
      duration_ms: Math.round(nextSec * 1000),
    });
  };

  const totalDurSafe = Math.max(timeline.total_duration_ms, 1000);

  return (
    <div className="space-y-4 pb-10" data-testid="screenplay-edit-view">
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
            00:00.0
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
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => focusBeatFromTimeline(b.id)}
                  style={{ flexBasis: `${widthPct}%`, flexGrow: Math.max(1, entry.computed_duration_ms / 1000) }}
                  className={`relative h-full min-w-[58px] rounded-xl px-2 py-1 text-left border transition-all cursor-pointer overflow-hidden flex flex-col justify-between ${
                    isSelected
                      ? 'border-[#D4AF37]/80 bg-[#D4AF37]/14 shadow-[0_0_0_1px_rgba(212,175,55,0.2)]'
                      : 'border-white/[0.08] bg-white/[0.03] hover:border-white/[0.2] hover:bg-white/[0.05]'
                  }`}
                  title={`${entry.start_tc} • ${b.section || `Beat ${idx + 1}`} (${(entry.computed_duration_ms / 1000).toFixed(1)}s)`}
                >
                  {/* Top edge color-coded FX marker dots: PRE cyan, IN gold, POST crimson */}
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[9px] text-[#D4AF37] tabular-nums">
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
          <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--text-primary)] pl-1 tabular-nums">
            {timeline.total_tc}
          </span>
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
              <button
                type="button"
                onClick={() => void onAddBeat()}
                data-testid="edit-add-beat-btn"
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add beat
              </button>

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
                    {(selectedEntry.computed_duration_ms / 1000).toFixed(1)}s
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

              {/* Visual & VFX */}
              <div className="space-y-1.5">
                <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  Visual &amp; VFX
                </label>
                <div className="mm-inline-cell rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                  <SmoothCaretTextarea
                    minRows={2}
                    value={inspVisual}
                    onChange={(e) => setInspVisual(e.target.value)}
                    onBlur={() => {
                      if (inspVisual !== (selectedBeat.visual || '')) {
                        void onPatchBeat(selectedBeat.id, selectedBeat.rev, { visual: inspVisual });
                      }
                    }}
                    placeholder="Camera framing, lighting, VFX, grade…"
                    className="bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/45 focus:outline-none leading-relaxed"
                  />
                </div>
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
                    min={0.5}
                    step={0.1}
                    value={inspDurDraft}
                    placeholder={(selectedEntry.computed_duration_ms / 1000).toFixed(1)}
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
  );
};
