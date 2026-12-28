import React from 'react';
import { Mic, Square } from 'lucide-react';
import { cn } from '@/components/ui/primitives';

interface StudioVoiceRecorderProps {
  recording: boolean;
  elapsedMs: number;
  level: number; // 0..1 normalized mic level
  onStart: () => void;
  onStop: () => void;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}

function fmtMMSS(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const BAR_WEIGHTS = [0.35, 0.58, 0.85, 0.62, 1.0, 0.74, 0.92, 0.52, 0.78, 0.44, 0.66, 0.40];

/**
 * Reusable 21st.dev AI Voice Input-inspired offline voice recorder control.
 * Driven by Web Audio AnalyserNode mic level (0..1) with crisp JetBrains Mono timer.
 * Zero external APIs or audio dependencies.
 */
export const StudioVoiceRecorder: React.FC<StudioVoiceRecorderProps> = ({
  recording,
  elapsedMs,
  level,
  onStart,
  onStop,
  disabled = false,
  compact = false,
  className,
}) => {
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--lg-input-bg)]',
        compact ? 'px-3 py-2' : 'px-4 py-3',
        recording && 'border-[#DC2626]/50 bg-[var(--status-danger)]/[0.06]',
        className
      )}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={recording ? onStop : onStart}
        aria-label={recording ? 'Stop recording' : 'Start voice recording'}
        className={cn(
          'shrink-0 rounded-full flex items-center justify-center transition-transform active:scale-[0.95] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed border',
          compact ? 'w-9 h-9' : 'w-11 h-11',
          recording
            ? 'bg-[var(--status-danger)] border-white/25 text-white shadow-[0_0_16px_rgba(220,38,38,0.4)]'
            : 'bg-[rgba(176,28,34,0.88)] hover:bg-[rgba(198,36,42,0.95)] border-white/20 text-[#F8F5F0] glass-btn-primary'
        )}
      >
        {recording ? <Square className="w-4 h-4 fill-current" /> : <Mic className="w-4 h-4" />}
      </button>

      <div className="flex items-center gap-1 h-7 flex-1 min-w-[96px]" aria-hidden="true">
        {BAR_WEIGHTS.map((w, idx) => {
          const dynamicPct = recording
            ? Math.max(14, Math.min(100, Math.round((0.18 + level * 1.15) * w * 100)))
            : Math.round(16 + (idx % 3) * 6);
          return (
            <span
              key={idx}
              className={cn(
                'flex-1 rounded-full transition-[height,background-color] duration-75',
                recording ? 'bg-[#F06268]' : 'bg-[var(--text-muted)]/35'
              )}
              style={{ height: `${dynamicPct}%` }}
            />
          );
        })}
      </div>

      <div className="shrink-0 text-right">
        <div
          className={cn(
            'font-mono-time text-xs font-semibold tabular-nums',
            recording ? 'text-[var(--status-danger)]' : 'text-[var(--text-primary)]'
          )}
        >
          {fmtMMSS(elapsedMs)}
        </div>
        <div className="text-[10px] text-[var(--text-muted)] whitespace-nowrap">
          {recording ? 'Recording...' : 'Offline mic'}
        </div>
      </div>
    </div>
  );
};
