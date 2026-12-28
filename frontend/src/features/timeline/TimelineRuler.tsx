import React, { useMemo, useRef } from 'react';
import { AudioMarkerItem, TimelineMarkerItem } from '@/lib/types';
import { computeRulerTicks, formatExactMs, formatShortSec } from './timelineUtils';

interface TimelineRulerProps {
  totalMs: number;
  pxPerSec: number;
  playheadMs: number;
  bpm: number | null;
  timelineMarkers: TimelineMarkerItem[];
  audioMarkers: AudioMarkerItem[];
  onSeek: (ms: number) => void;
  onDeleteTimelineMarker: (id: string) => void;
}

export const TimelineRuler: React.FC<TimelineRulerProps> = ({
  totalMs,
  pxPerSec,
  playheadMs,
  bpm,
  timelineMarkers,
  audioMarkers,
  onSeek,
  onDeleteTimelineMarker,
}) => {
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const { majorMs, minorMs } = useMemo(() => computeRulerTicks(pxPerSec), [pxPerSec]);

  const majorTicks = useMemo(() => {
    const out: number[] = [];
    for (let ms = 0; ms <= totalMs; ms += majorMs) {
      out.push(ms);
    }
    return out;
  }, [totalMs, majorMs]);

  const minorTicks = useMemo(() => {
    const out: number[] = [];
    for (let ms = 0; ms <= totalMs; ms += minorMs) {
      if (ms % majorMs !== 0) out.push(ms);
    }
    return out;
  }, [totalMs, minorMs, majorMs]);

  const beatLines = useMemo(() => {
    if (!bpm || bpm <= 20 || pxPerSec < 16) return [];
    const stepMs = 60000 / bpm;
    const out: number[] = [];
    for (let ms = stepMs; ms <= totalMs && out.length < 300; ms += stepMs) {
      out.push(ms);
    }
    return out;
  }, [bpm, totalMs, pxPerSec]);

  const scrubFromClientX = (clientX: number) => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    const ms = Math.max(0, Math.min(totalMs, Math.round((x / pxPerSec) * 1000)));
    onSeek(ms);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).dataset.markerPin === 'true') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return;
    scrubFromClientX(e.clientX);
  };

  return (
    <div
      ref={rulerRef}
      data-testid="timeline-ruler"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      className="relative h-8 flex-1 select-none cursor-ew-resize bg-[var(--bg-elevated)]"
    >
      {/* Beat grid ticks when Audio BPM exists */}
      {beatLines.map((ms, i) => (
        <div
          key={`b-${i}`}
          style={{ left: `${(ms / 1000) * pxPerSec}px` }}
          className="pointer-events-none absolute bottom-0 top-5 w-px bg-sky-400/25"
        />
      ))}

      {/* Minor ticks */}
      {minorTicks.map((ms) => (
        <div
          key={`min-${ms}`}
          style={{ left: `${(ms / 1000) * pxPerSec}px` }}
          className="pointer-events-none absolute bottom-0 h-2 border-l border-[var(--border-subtle)]/70"
        />
      ))}

      {/* Major ticks with guaranteed non-overlapping labels */}
      {majorTicks.map((ms) => (
        <div
          key={`maj-${ms}`}
          data-ruler-label="true"
          style={{ left: `${(ms / 1000) * pxPerSec}px` }}
          className="pointer-events-none absolute bottom-0 top-0 border-l border-[var(--border-subtle)] pl-1.5 pt-1 font-mono text-[10px] leading-none text-[var(--text-secondary)] whitespace-nowrap"
        >
          {formatShortSec(ms)}
        </div>
      ))}

      {/* Audio Studio Markers */}
      {audioMarkers.map((am) => (
        <div
          key={`am-${am.id}`}
          title={`Audio Marker: ${am.title} (${formatExactMs(am.timestamp_ms)})`}
          style={{ left: `${(am.timestamp_ms / 1000) * pxPerSec}px` }}
          className="pointer-events-none absolute bottom-0 top-4 w-[2px] bg-[var(--mandali-gold)]/70"
        />
      ))}

      {/* Sequence Ruler Markers (press M) */}
      {timelineMarkers.map((tm) => (
        <button
          key={`tm-${tm.id}`}
          type="button"
          data-marker-pin="true"
          onClick={(e) => {
            e.stopPropagation();
            onSeek(tm.timestamp_ms);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDeleteTimelineMarker(tm.id);
          }}
          title={`${tm.label} @ ${formatExactMs(tm.timestamp_ms)} (Right-click to remove)`}
          style={{ left: `${(tm.timestamp_ms / 1000) * pxPerSec}px`, backgroundColor: tm.color || '#D1A75A' }}
          className="absolute bottom-0.5 z-10 -translate-x-1/2 rounded-t px-1 py-0.5 text-[9px] font-semibold leading-none text-[#111216] shadow hover:brightness-110 whitespace-nowrap"
        >
          {tm.label.slice(0, 12)}
        </button>
      ))}

      {/* Playhead cap */}
      <div
        style={{ left: `${(playheadMs / 1000) * pxPerSec}px` }}
        className="pointer-events-none absolute top-0 z-20 -translate-x-1/2"
      >
        <div className="h-2.5 w-3 bg-[var(--mithra-red)] [clip-path:polygon(0_0,100%_0,50%_100%)]" />
      </div>
    </div>
  );
};
