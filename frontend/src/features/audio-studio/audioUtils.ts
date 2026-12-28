export type AudioRoleKey =
  | 'dialogue_vo'
  | 'bgm_score'
  | 'sfx'
  | 'ambience'
  | 'voice_spark'
  | 'scratch';

export interface RoleMeta {
  value: AudioRoleKey;
  label: string;
  shortLabel: string;
  color: string;
}

export const AUDIO_ROLES: RoleMeta[] = [
  { value: 'dialogue_vo', label: 'Dialogue / VO', shortLabel: 'VO', color: '#D1A75A' },
  { value: 'bgm_score', label: 'BGM / Score', shortLabel: 'BGM', color: '#8F171B' },
  { value: 'sfx', label: 'SFX', shortLabel: 'SFX', color: '#38BDF8' },
  { value: 'ambience', label: 'Ambience', shortLabel: 'AMB', color: '#34D399' },
  { value: 'voice_spark', label: 'Voice Spark', shortLabel: 'SPARK', color: '#A78BFA' },
  { value: 'scratch', label: 'Scratch / Temp', shortLabel: 'SCRATCH', color: '#94A3B8' },
];

export const MARKER_CATEGORIES = [
  { value: 'hit', label: 'Hit / Impact', color: '#8F171B' },
  { value: 'cut', label: 'Cut Point', color: '#F59E0B' },
  { value: 'sfx_cue', label: 'SFX Cue', color: '#38BDF8' },
  { value: 'breath', label: 'Breath / Pause', color: '#94A3B8' },
  { value: 'note', label: 'Director Note', color: '#D1A75A' },
  { value: 'dialogue_lock', label: 'Dialogue Lock', color: '#D1A75A' },
  { value: 'Music hit', label: 'Music Hit', color: '#D1A75A' },
];

export const SECTION_PRESETS = [
  { label: 'Intro', color: '#38BDF8' },
  { label: 'Buildup', color: '#D1A75A' },
  { label: 'Drop', color: '#8F171B' },
  { label: 'Sting', color: '#A78BFA' },
  { label: 'Silence', color: '#64748B' },
];

export const FPS_OPTIONS = [23.976, 24, 25, 30] as const;

export function getRoleMeta(role?: string | null): RoleMeta {
  return AUDIO_ROLES.find((r) => r.value === role) || AUDIO_ROLES[1];
}

export function formatExactMs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms || 0));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const remMs = clamped % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`;
}

export function formatSmpte(seconds: number, fps = 24): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const rate = fps > 0 ? fps : 24;
  const nom = Math.max(1, Math.round(rate));
  const totalFrames = Math.round(safe * rate);
  const ff = totalFrames % nom;
  const totalSec = Math.floor(totalFrames / nom);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

export function safeParseJsonArray<T = unknown>(raw?: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function computeTapBpm(tapsMs: number[]): number | null {
  if (tapsMs.length < 2) return null;
  const intervals: number[] = [];
  for (let i = 1; i < tapsMs.length; i += 1) {
    const delta = tapsMs[i] - tapsMs[i - 1];
    if (delta > 150 && delta < 2200) {
      intervals.push(delta);
    }
  }
  if (intervals.length === 0) return null;
  const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  const bpm = 60000 / avg;
  return Math.round(bpm * 10) / 10;
}

export function formatBytesCompact(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
