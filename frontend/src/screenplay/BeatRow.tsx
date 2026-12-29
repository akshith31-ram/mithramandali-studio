import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowDown, ArrowUp, Check, Plus, Trash2, X } from 'lucide-react';
import { SmoothCaretTextarea } from '@/components/ui/SmoothCaretField';
import { classifyFieldKind, countSpokenVoWords, LineKind } from '@/utils/screenplayLineParser';
import { DEFAULT_PROJECT_FPS, DEFAULT_SPEAKING_RATE, extractTeaserSpecs, msToFrames } from './timecode';
import { FxPosition, SceneFxCue } from './useFxCues';
import { ScriptBeat } from './useBeats';

const FX_BADGE_STYLE: Record<FxPosition, { tag: string; cls: string }> = {
  before: { tag: 'PRE', cls: 'border-sky-400/35 bg-sky-400/10 text-sky-300' },
  during: { tag: 'IN', cls: 'border-[#D4AF37]/40 bg-[#D4AF37]/12 text-[#D4AF37]' },
  after: { tag: 'POST', cls: 'border-rose-400/35 bg-rose-400/10 text-rose-300' },
};

interface BeatRowProps {
  beat: ScriptBeat;
  index: number;
  totalCount: number;
  selected: boolean;
  startTc: string;
  endTc?: string;
  fps?: number;
  activeFlavor?: 1 | 2;
  hasFlavorAlt?: boolean;
  computedDurationMs: number;
  speakingRate?: number;
  warningMsg?: string;
  retentionGuard?: boolean;
  lineKindOverride?: LineKind;
  fxCues?: SceneFxCue[];
  cardRef?: (node: HTMLElement | null) => void;
  onSelect: () => void;
  onQuickAddFx: (pos: FxPosition) => void;
  onToggleFxDone: (cue: SceneFxCue) => void;
  onDeleteFx: (cueId: string) => void;
  onToggleLineKind?: (beatId: string, next: LineKind) => void;
  onPatch: (id: string, rev: number, patch: Partial<ScriptBeat>) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onDelete: (id: string) => void;
  onAddAfter?: () => void;
}

export const BeatRow: React.FC<BeatRowProps> = React.memo(
  ({
    beat,
    index,
    totalCount,
    selected,
    startTc,
    endTc,
    fps = DEFAULT_PROJECT_FPS,
    activeFlavor,
    hasFlavorAlt = false,
    computedDurationMs,
    speakingRate = DEFAULT_SPEAKING_RATE,
    warningMsg,
    retentionGuard = false,
    lineKindOverride,
    fxCues = [],
    cardRef,
    onSelect,
    onQuickAddFx,
    onToggleFxDone,
    onDeleteFx,
    onToggleLineKind,
    onPatch,
    onMove,
    onDelete,
    onAddAfter,
  }) => {
    const [section, setSection] = useState(beat.section || '');
    const [vo, setVo] = useState(beat.vo || '');

    useEffect(() => {
      setSection(beat.section || '');
      setVo(beat.vo || '');
    }, [beat.id, beat.rev, beat.section, beat.vo]);

    const commit = (patch: Partial<ScriptBeat>) => onPatch(beat.id, beat.rev, patch);

    const effectiveKind: LineKind = classifyFieldKind(vo, lineKindOverride);
    const isVo = effectiveKind === 'vo';
    const spokenWords = countSpokenVoWords(
      vo,
      lineKindOverride ? { ['0:' + vo.trim().slice(0, 48)]: lineKindOverride } : undefined
    );
    const spokenSec = speakingRate > 0 ? spokenWords / speakingRate : 0;

    const beatCues = fxCues
      .filter((c) => c.beat_id === beat.id)
      .sort((a, b) => a.sort_order - b.sort_order);

    const frameCount = msToFrames(computedDurationMs, fps);
    const isShortHit = computedDurationMs <= 500;
    const specs = extractTeaserSpecs(
      [beat.section, beat.visual, beat.vo, beat.sfx, beat.transition, beat.grade, beat.speed]
        .filter(Boolean)
        .join(' ')
    );

    return (
      <article
        ref={cardRef}
        onClick={onSelect}
        data-testid={`edit-beat-card-${index}`}
        className={`group rounded-2xl p-4 backdrop-blur-md border transition-all cursor-pointer ${
          selected
            ? 'border-[#D4AF37]/45 bg-white/[0.04] shadow-[0_0_0_1px_rgba(212,175,55,0.18)]'
            : 'border-white/[0.07] bg-white/[0.025] hover:border-white/[0.14] hover:bg-white/[0.032]'
        }`}
      >
        {/* Top Micro-Row: Exact TC + Frames + Section Tag + Duration Pill + Hover-only Reorder/Delete */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
            <span className="font-mono text-xs font-semibold text-[#D4AF37] tabular-nums shrink-0">
              {startTc}
              {endTc && <span className="text-[var(--text-muted)] font-normal">–{endTc}</span>}
            </span>

            <input
              type="text"
              value={section}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setSection(e.target.value)}
              onBlur={() => {
                if (section !== (beat.section || '')) commit({ section });
              }}
              placeholder="BEAT TAG"
              aria-label="Section marker"
              className="min-w-0 max-w-[200px] bg-transparent text-[10px] font-mono uppercase tracking-[0.12em] text-[var(--text-secondary)] placeholder:text-[var(--text-muted)]/45 focus:outline-none focus:text-[#D4AF37]"
            />

            <span
              className={`shrink-0 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono tabular-nums ${
                isShortHit
                  ? 'border-rose-500/45 bg-rose-500/12 text-rose-300'
                  : 'border-white/[0.08] bg-white/[0.03] text-[var(--text-secondary)]'
              }`}
              title={`${frameCount} frames @ ${fps} FPS`}
            >
              {retentionGuard && computedDurationMs > 4500 && !beat.hold_ok && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" title="Beat holds > 4.5s" />
              )}
              {(computedDurationMs / 1000).toFixed(2)}s · {frameCount}f
            </span>

            {hasFlavorAlt && (
              <span className="shrink-0 rounded-full border border-violet-400/40 bg-violet-400/12 px-1.5 py-0.5 text-[9px] font-mono font-semibold text-violet-300">
                F{activeFlavor || 1}
              </span>
            )}

            {warningMsg && (
              <span className="text-[9px] font-mono text-amber-400 truncate">{warningMsg}</span>
            )}
          </div>

          <div
            className="shrink-0 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={index === 0}
              onClick={() => onMove(index, -1)}
              title="Move up"
              className="p-1 rounded-md hover:bg-white/[0.07] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-25 cursor-pointer"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={index === totalCount - 1}
              onClick={() => onMove(index, 1)}
              title="Move down"
              className="p-1 rounded-md hover:bg-white/[0.07] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-25 cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(beat.id)}
              title="Delete beat"
              className="p-1 rounded-md hover:bg-white/[0.07] text-[var(--text-muted)] hover:text-[#E5484D] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Auto-Detected Teaser Edit Specs Row (FPS, Tools, Grade Swatches, Drop/Flash, Sound Hits) */}
        {(specs.isDrop ||
          specs.isFlash ||
          specs.fpsTags.length > 0 ||
          specs.tools.length > 0 ||
          specs.swatches.length > 0 ||
          specs.soundHits.length > 0) && (
          <div className="flex flex-wrap items-center gap-1 mb-2.5">
            {specs.isDrop && (
              <span className="rounded-full border border-rose-500/50 bg-rose-500/18 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wide text-rose-300">
                DROP
              </span>
            )}
            {specs.isFlash && (
              <span className="rounded-full border border-amber-400/50 bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wide text-amber-300">
                FLASH
              </span>
            )}
            {specs.fpsTags.map((f) => (
              <span
                key={f}
                className="rounded-full border border-cyan-400/35 bg-cyan-400/10 px-1.5 py-0.5 text-[9px] font-mono text-cyan-200"
              >
                {f}
              </span>
            ))}
            {specs.tools.map((t) => (
              <span
                key={t}
                className="rounded-full border border-white/[0.1] bg-white/[0.04] px-1.5 py-0.5 text-[9px] font-mono text-[var(--text-secondary)]"
              >
                {t}
              </span>
            ))}
            {specs.swatches.map((sw) => (
              <span
                key={`${sw.hex}-${sw.label}`}
                className="inline-flex items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.03] px-1.5 py-0.5 text-[9px] font-mono text-[var(--text-secondary)]"
              >
                <span
                  className="w-2 h-2 rounded-full border border-white/30 shrink-0"
                  style={{ backgroundColor: sw.hex }}
                />
                {sw.label}
              </span>
            ))}
            {specs.soundHits.map((sh) => (
              <span
                key={sh}
                className="rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-1.5 py-0.5 text-[9px] font-mono font-semibold text-[#D4AF37]"
              >
                *{sh}*
              </span>
            ))}
          </div>
        )}

        {/* Main Flowing Area: Borderless SmoothCaretTextarea for Script / VO */}
        <div
          className={`space-y-1.5 pl-3 border-l-2 transition-colors ${
            isVo && vo.trim() ? 'border-l-[#D4AF37]/80' : 'border-l-white/[0.08]'
          }`}
          onClick={(e) => {
            onSelect();
            e.stopPropagation();
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <motion.button
              key={effectiveKind}
              type="button"
              initial={{ scale: 0.92, opacity: 0.7 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              onClick={() => onToggleLineKind?.(beat.id, isVo ? 'note' : 'vo')}
              title="Click to toggle VO / NOTE without changing raw text"
              data-testid="beat-vo-note-pill"
              className={`rounded-full px-2 py-0.5 text-[9px] font-mono font-semibold uppercase border cursor-pointer transition-colors ${
                isVo
                  ? 'border-[#D4AF37]/55 bg-[#D4AF37]/15 text-[#D4AF37]'
                  : 'border-white/[0.08] bg-white/[0.03] text-[var(--text-muted)]'
              }`}
            >
              {isVo ? 'VO' : 'NOTE'}
              {lineKindOverride ? '*' : ''}
            </motion.button>

            <motion.span
              key={`${effectiveKind}-${spokenWords}`}
              initial={{ opacity: 0.55 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.16 }}
              className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]"
            >
              {isVo && vo.trim()
                ? `${spokenWords}w • ~${spokenSec.toFixed(1)}s`
                : vo.trim()
                ? 'director note'
                : ''}
            </motion.span>
          </div>

          <SmoothCaretTextarea
            minRows={1}
            value={vo}
            onFocus={onSelect}
            onChange={(e) => setVo(e.target.value)}
            onBlur={() => {
              if (vo !== (beat.vo || '')) commit({ vo });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && onAddAfter) {
                e.preventDefault();
                commit({ vo });
                onAddAfter();
              }
            }}
            placeholder='Wrap in "..." for spoken VO, or leave unquoted for a director note…'
            className={`bg-transparent text-sm font-telugu placeholder:text-[var(--text-muted)]/45 focus:outline-none ${
              isVo || !vo.trim()
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] italic opacity-75'
            }`}
            style={{
              fontFamily: '"Courier Prime", "Noto Sans Telugu", monospace',
              lineHeight: 1.84,
            }}
          />
        </div>

        {/* Compact Inline FX Footer (ZERO empty 3-box walls!) */}
        <div
          className="mt-3 pt-2 border-t border-white/[0.05] flex flex-wrap items-center justify-between gap-2 min-h-[26px]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            {beatCues.map((cue) => {
              const meta = FX_BADGE_STYLE[cue.position];
              const done = cue.is_applied === 1;
              return (
                <div
                  key={cue.id}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-medium transition-colors ${
                    done
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : meta.cls
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleFxDone(cue)}
                    className="cursor-pointer shrink-0"
                    aria-label={done ? 'Mark not done' : 'Mark done'}
                  >
                    {done ? (
                      <Check className="w-2.5 h-2.5 text-emerald-400" />
                    ) : (
                      <span className="font-mono text-[8px] font-bold opacity-85">{meta.tag}</span>
                    )}
                  </button>
                  <span className={`truncate max-w-[120px] ${done ? 'line-through opacity-75' : ''}`}>
                    {cue.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteFx(cue.id)}
                    aria-label="Remove FX cue"
                    className="opacity-60 hover:opacity-100 hover:text-[#E5484D] cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              );
            })}
          </div>

          <div
            className={`flex items-center gap-1 shrink-0 transition-opacity ${
              selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {(['before', 'during', 'after'] as FxPosition[]).map((pos) => (
              <button
                key={pos}
                type="button"
                onClick={() => onQuickAddFx(pos)}
                className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9.5px] font-mono text-[var(--text-muted)] hover:bg-white/[0.06] hover:text-[#D4AF37] cursor-pointer"
              >
                <Plus className="w-2.5 h-2.5" />
                {pos === 'before' ? 'Pre' : pos === 'during' ? 'In' : 'Post'}
              </button>
            ))}
          </div>
        </div>
      </article>
    );
  }
);
BeatRow.displayName = 'BeatRow';
