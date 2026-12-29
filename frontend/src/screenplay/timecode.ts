export const DEFAULT_SPEAKING_RATE = 2.3;
export const DEFAULT_PROJECT_FPS = 24;
export const MIN_BEAT_DURATION_MS = 1500;
export const MIN_CUT_DURATION_MS = 83; // ~2 frames at 24 FPS for flash/impact cuts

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

export function formatTcExact(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safe / 1000);
  const hundredths = Math.floor((safe % 1000) / 10);
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function msToFrames(ms: number, fps = DEFAULT_PROJECT_FPS): number {
  const safeFps = fps > 0 ? fps : DEFAULT_PROJECT_FPS;
  return Math.max(1, Math.round((Math.max(0, ms) / 1000) * safeFps));
}

export function framesToMs(frames: number, fps = DEFAULT_PROJECT_FPS): number {
  const safeFps = fps > 0 ? fps : DEFAULT_PROJECT_FPS;
  return Math.max(MIN_CUT_DURATION_MS, Math.round((Math.max(1, frames) / safeFps) * 1000));
}

export interface TeaserSpecBadges {
  fpsTags: string[];
  tools: string[];
  swatches: Array<{ hex: string; label: string }>;
  isDrop: boolean;
  isFlash: boolean;
  soundHits: string[];
}

export function extractTeaserSpecs(text: string): TeaserSpecBadges {
  const src = text || '';
  const low = src.toLowerCase();

  const fpsSet = new Set<string>();
  for (const m of src.matchAll(/\b(\d{2})\s*fps\b/gi)) {
    fpsSet.add(`${m[1]} FPS`);
  }

  const tools: string[] = [];
  if (low.includes('blender')) tools.push('Blender');
  if (/\bae\b|after effects/i.test(src)) tools.push('AE');
  if (/ai lip[-\s]?sync/i.test(src)) tools.push('AI Lip-Sync');
  if (/\bue5\b|unreal/i.test(src)) tools.push('UE5');
  if (low.includes('halftone')) tools.push('Halftone');
  if (low.includes('16mm') || low.includes('grain')) tools.push('16mm');

  const swatches: Array<{ hex: string; label: string }> = [];
  const seenHex = new Set<string>();
  const pushSwatch = (hex: string, label: string) => {
    const key = hex.toLowerCase();
    if (seenHex.has(key)) return;
    seenHex.add(key);
    swatches.push({ hex, label });
  };

  if (/b&w|black\s*&\s*white|monochrome/i.test(src)) pushSwatch('#d4d4d8', 'B&W');
  if (/chilli\s*red/i.test(src)) pushSwatch('#DD5555', 'Chilli Red');
  if (/coal\s*black/i.test(src)) pushSwatch('#18181b', 'Coal Black');

  for (const m of src.matchAll(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g)) {
    const raw = m[1];
    const full =
      raw.length === 3
        ? `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase()
        : `#${raw.toUpperCase()}`;
    pushSwatch(full, `#${raw.toUpperCase()}`);
  }

  const soundHits: string[] = [];
  for (const m of src.matchAll(/\*([A-Z0-9][A-Z0-9\-\s!]{2,22})\*/g)) {
    const hit = m[1].trim();
    if (hit && !soundHits.includes(hit)) soundHits.push(hit);
  }

  return {
    fpsTags: Array.from(fpsSet).slice(0, 2),
    tools: tools.slice(0, 4),
    swatches: swatches.slice(0, 3),
    isDrop: /bass\s*drop|beat\s*drop|smash[-\s]?cut|pre[-\s]?drop/i.test(src),
    isFlash: /impact\s*flash|white\/black|flash\s*cut|\b[1-4]\s*f(?:rame)?\b/i.test(src),
    soundHits: soundHits.slice(0, 2),
  };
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
      start_tc: formatTcExact(start),
      end_tc: formatTcExact(end),
    });
  });

  return {
    entries,
    total_duration_ms: cursor,
    total_tc: formatTcExact(cursor),
    warnings,
  };
}
