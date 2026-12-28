import { ModuleId, TimelineElementItem } from '@/lib/types';

export const TIMELINE_FPS_OPTIONS = [23.976, 24, 25, 30] as const;

export const TRACK_KIND_META: Record<
  string,
  { label: string; color: string; supportsAudioMixer: boolean }
> = {
  audio: { label: 'Audio / BGM / SFX', color: '#D8B064', supportsAudioMixer: true },
  dialogue: { label: 'Dialogue / VO', color: '#C96A4A', supportsAudioMixer: true },
  scene: { label: 'Scenes', color: '#A61C24', supportsAudioMixer: false },
  shot: { label: 'Shots', color: '#5A8FD1', supportsAudioMixer: false },
  visual_fx: { label: 'Visuals & Boards', color: '#3FC488', supportsAudioMixer: false },
  notes: { label: 'Production Notes', color: '#9CA3AF', supportsAudioMixer: false },
};

/** Detect overlapping clip pairs within a single track lane so collisions never fail silently. */
export function countTrackOverlaps(clips: TimelineElementItem[]): number {
  if (clips.length < 2) return 0;
  const sorted = [...clips].sort((a, b) => a.start_ms - b.start_ms);
  let overlaps = 0;
  let maxEnd = sorted[0].end_ms;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start_ms < maxEnd) {
      overlaps += 1;
      maxEnd = Math.max(maxEnd, sorted[i].end_ms);
    } else {
      maxEnd = sorted[i].end_ms;
    }
  }
  return overlaps;
}

export function formatExactMs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms || 0));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const remMs = clamped % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`;
}

export function formatShortSec(ms: number): string {
  const clamped = Math.max(0, Math.round(ms || 0));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSmpte(ms: number, fps = 24): string {
  const safeSec = Math.max(0, (ms || 0) / 1000);
  const rate = fps > 0 ? fps : 24;
  const nom = Math.max(1, Math.round(rate));
  const totalFrames = Math.round(safeSec * rate);
  const ff = totalFrames % nom;
  const totalSec = Math.floor(totalFrames / nom);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

export function parseTimecodeToMs(raw: string): number {
  const clean = (raw || '').trim();
  if (!clean) return 0;
  const parts = clean.split(':');
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return Math.max(0, Math.round((m * 60 + s) * 1000));
  }
  return Math.max(0, Math.round((Number(clean) || 0) * 1000));
}

/**
 * Picks adaptive major/minor ruler steps so major labels ALWAYS have >= 82px spacing
 * (eliminating overlapping "00:0000:0500:10" labels at low zoom).
 */
export function computeRulerTicks(pxPerSec: number): { majorMs: number; minorMs: number } {
  const candidates = [500, 1000, 2000, 5000, 10000, 15000, 30000, 60000];
  const safePx = Math.max(4, pxPerSec);
  const majorMs =
    candidates.find((ms) => (ms / 1000) * safePx >= 82) || 60000;
  const minorMs = majorMs >= 30000 ? 5000 : majorMs >= 5000 ? 1000 : Math.max(250, Math.round(majorMs / 4));
  return { majorMs, minorMs };
}

export function snapTimeMs(
  rawMs: number,
  pxPerSec: number,
  snapTargetsMs: number[],
  bpm: number | null,
  enabled: boolean
): { snappedMs: number; guideMs: number | null } {
  const clamped = Math.max(0, Math.round(rawMs));
  if (!enabled) return { snappedMs: clamped, guideMs: null };

  const thresholdMs = Math.max(120, Math.round((10 / Math.max(4, pxPerSec)) * 1000));
  let bestMs = clamped;
  let bestDist = thresholdMs + 1;
  let hitGuide: number | null = null;

  for (const t of snapTargetsMs) {
    const d = Math.abs(t - clamped);
    if (d <= thresholdMs && d < bestDist) {
      bestDist = d;
      bestMs = t;
      hitGuide = t;
    }
  }

  // Optional BPM beat grid snapping if close
  if (hitGuide === null && bpm && bpm > 20) {
    const beatMs = Math.round(60000 / bpm);
    const nearestBeat = Math.round(clamped / beatMs) * beatMs;
    if (Math.abs(nearestBeat - clamped) <= thresholdMs) {
      return { snappedMs: Math.max(0, nearestBeat), guideMs: nearestBeat };
    }
  }

  // Whole-second snap when close
  if (hitGuide === null) {
    const nearestSec = Math.round(clamped / 1000) * 1000;
    if (Math.abs(nearestSec - clamped) <= Math.min(250, thresholdMs)) {
      return { snappedMs: nearestSec, guideMs: nearestSec };
    }
  }

  return { snappedMs: bestMs, guideMs: hitGuide };
}

/**
 * Computes live non-destructive visual clip positions during drag/trim
 * so Push / Ripple mode previews neighboring shifts in real time.
 */
export function previewTrackLayout(
  trackClips: TimelineElementItem[],
  activeClipId: string,
  draftStartMs: number,
  draftEndMs: number,
  mode: string
): Map<string, { start_ms: number; end_ms: number }> {
  const out = new Map<string, { start_ms: number; end_ms: number }>();
  const durActive = Math.max(200, draftEndMs - draftStartMs);
  const safeStart = Math.max(0, draftStartMs);
  out.set(activeClipId, { start_ms: safeStart, end_ms: safeStart + durActive });

  if (mode === 'stack') {
    for (const c of trackClips) {
      if (c.id !== activeClipId) out.set(c.id, { start_ms: c.start_ms, end_ms: c.end_ms });
    }
    return out;
  }

  const sorted = [...trackClips]
    .map((c) =>
      c.id === activeClipId ? { ...c, start_ms: safeStart, end_ms: safeStart + durActive } : c
    )
    .sort((a, b) => {
      if (a.start_ms !== b.start_ms) return a.start_ms - b.start_ms;
      if (a.id === activeClipId) return -1;
      if (b.id === activeClipId) return 1;
      return a.end_ms - b.end_ms;
    });

  const locked = sorted.filter((c) => c.locked && c.id !== activeClipId);
  for (const lk of locked) {
    out.set(lk.id, { start_ms: lk.start_ms, end_ms: lk.end_ms });
  }

  let cursor = 0;
  for (const c of sorted) {
    if (c.locked && c.id !== activeClipId) continue;
    const dur = Math.max(200, c.end_ms - c.start_ms);
    let s = Math.max(0, c.start_ms);
    if (s < cursor) s = cursor;
    // Skip past locked blocks
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const clash = locked.find((lk) => lk.start_ms < s + dur && lk.end_ms > s);
      if (!clash) break;
      s = clash.end_ms;
    }
    out.set(c.id, { start_ms: s, end_ms: s + dur });
    cursor = s + dur;
  }
  return out;
}

export function resolveTrackKindForEntity(entityType: string): string {
  switch (entityType) {
    case 'scene':
    case 'beat':
      return 'scene';
    case 'shot':
      return 'shot';
    case 'storyboard':
      return 'visual_fx';
    case 'audio_track':
    case 'audio_section':
    case 'audio_marker':
      return 'audio';
    case 'dialogue_lock':
    case 'dialogue_line':
      return 'dialogue';
    default:
      return 'notes';
  }
}

export function mapLinkedModule(entityType?: string | null): ModuleId | null {
  switch (entityType) {
    case 'scene':
    case 'dialogue_line':
      return 'screenplay';
    case 'shot':
      return 'shot-list';
    case 'storyboard':
      return 'storyboard';
    case 'beat':
      return 'beat-board';
    case 'audio_track':
    case 'audio_section':
    case 'audio_marker':
    case 'dialogue_lock':
      return 'audio-studio';
    default:
      return null;
  }
}
