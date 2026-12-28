export const DEFAULT_SPEAKING_RATE = 2.3;
export const MIN_BEAT_DURATION_MS = 1500;

export function countWords(text?: string | null): number {
  if (!text) return 0;
  const cleaned = text.replace(/["'“”‘’]+/g, ' ').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function estimateDurationMs(
  vo?: string | null,
  durationMs?: number | null,
  speakingRate = DEFAULT_SPEAKING_RATE
): number {
  if (durationMs !== null && durationMs !== undefined && durationMs > 0) {
    return Math.round(durationMs);
  }
  const rate = speakingRate > 0 ? speakingRate : DEFAULT_SPEAKING_RATE;
  const words = countWords(vo);
  if (words === 0) return MIN_BEAT_DURATION_MS;
  return Math.max(MIN_BEAT_DURATION_MS, Math.round((words / rate) * 1000));
}

export function formatTcMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safe / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${tenths}`;
}

export interface TimelineWarning {
  beat_id?: string;
  type: 'overlap' | 'gap';
  delta_ms: number;
  message: string;
}

export interface BeatTimelineEntry<T extends { id: string; vo?: string | null; duration_ms?: number | null; anchor_ms?: number | null }> {
  item: T;
  computed_duration_ms: number;
  start_ms: number;
  end_ms: number;
  start_tc: string;
  end_tc: string;
}

export function computeTimeline<T extends { id: string; vo?: string | null; duration_ms?: number | null; anchor_ms?: number | null }>(
  beats: T[],
  speakingRate = DEFAULT_SPEAKING_RATE
): {
  entries: BeatTimelineEntry<T>[];
  total_duration_ms: number;
  total_tc: string;
  warnings: TimelineWarning[];
} {
  let cursor = 0;
  const entries: BeatTimelineEntry<T>[] = [];
  const warnings: TimelineWarning[] = [];

  beats.forEach((item, idx) => {
    const dur = estimateDurationMs(item.vo, item.duration_ms, speakingRate);
    let start = cursor;
    if (item.anchor_ms !== null && item.anchor_ms !== undefined && item.anchor_ms >= 0) {
      const a = Math.round(item.anchor_ms);
      if (idx > 0) {
        if (a < cursor) {
          warnings.push({
            beat_id: item.id,
            type: 'overlap',
            delta_ms: cursor - a,
            message: `Overlaps previous beat by ${formatTcMs(cursor - a)}`,
          });
        } else if (a > cursor) {
          warnings.push({
            beat_id: item.id,
            type: 'gap',
            delta_ms: a - cursor,
            message: `Gap of ${formatTcMs(a - cursor)} before anchored beat`,
          });
        }
      }
      start = a;
    }
    const end = start + dur;
    cursor = end;
    entries.push({
      item,
      computed_duration_ms: dur,
      start_ms: start,
      end_ms: end,
      start_tc: formatTcMs(start),
      end_tc: formatTcMs(end),
    });
  });

  return {
    entries,
    total_duration_ms: cursor,
    total_tc: formatTcMs(cursor),
    warnings,
  };
}
