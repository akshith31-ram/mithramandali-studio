export const SHOT_SIZE_PRESETS = [
  { code: 'ECU', label: 'Extreme close-up' },
  { code: 'CU', label: 'Close-up' },
  { code: 'MCU', label: 'Medium close-up' },
  { code: 'MS', label: 'Medium shot' },
  { code: 'MLS', label: 'Medium long shot' },
  { code: 'WS', label: 'Wide shot' },
  { code: 'EWS', label: 'Extreme wide shot' },
  { code: 'OTS', label: 'Over-the-shoulder' },
  { code: 'POV', label: 'POV' },
  { code: 'Insert', label: 'Insert' },
] as const;

export const CAMERA_ANGLE_PRESETS = [
  'Eye-level',
  'Low',
  'High',
  'Dutch',
  'Overhead',
  "Worm's-eye",
] as const;

export const MOVEMENT_PRESETS = [
  'Static shot',
  'Pan',
  'Tilt',
  'Dolly',
  'Tracking',
  'Gimbal',
  'Handheld',
  'Whip Pan',
  'Crane/Jib',
  'Zoom',
] as const;

export const LENS_PRESETS = ['18mm', '24mm', '35mm', '50mm', '85mm', '135mm'] as const;
export const FPS_PRESETS = [12, 24, 30, 48, 60, 120] as const;
export const SUPPORT_PRESETS = [
  'Tripod',
  'Gimbal',
  'Handheld',
  'Slider',
  'Shoulder',
  'Drone',
  'Mounted',
] as const;
export const LIGHTING_MOODS = [
  'Natural',
  'High-Key',
  'Low-Key Noir',
  'Practical',
  'Stylized',
] as const;
export const ASPECT_RATIOS = ['16:9', '2.39:1', '9:16', '1:1', '4:3'] as const;
export const GEAR_PRESETS = ['ND Filter', 'Fog / Haze', 'Clip Mic', 'Boom Mic', 'Monitor', 'Bounce', 'Green Screen'] as const;

export const SHOT_STATUS_CYCLE = ['Planned', 'Boarded', 'Ready', 'Shot', 'Pickup', 'Cut'] as const;
export const SHOT_PRIORITIES = ['must_have', 'standard', 'nice_to_have', 'Low', 'Normal', 'High', 'Critical'] as const;

export const PRIORITY_OPTIONS = [
  { value: 'must_have', label: 'Must-Have' },
  { value: 'standard', label: 'Standard' },
  { value: 'nice_to_have', label: 'Nice-to-Have' },
  { value: 'Critical', label: 'Critical' },
  { value: 'High', label: 'High' },
  { value: 'Normal', label: 'Normal' },
  { value: 'Low', label: 'Low' },
] as const;

export interface ShotTakeEntry {
  take_num: number;
  status: 'ok' | 'ng' | 'circle';
  notes: string;
  timestamp: string;
}

export function safeJsonParseArray<T = unknown>(raw?: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function formatPriorityLabel(priority?: string | null): string {
  const found = PRIORITY_OPTIONS.find((p) => p.value === priority);
  return found ? found.label : priority || 'Standard';
}

export function getNextStatus(current?: string | null): string {
  const norm = (current || 'Planned').trim();
  const idx = SHOT_STATUS_CYCLE.findIndex((s) => s.toLowerCase() === norm.toLowerCase());
  if (idx === -1) return 'Boarded';
  return SHOT_STATUS_CYCLE[(idx + 1) % SHOT_STATUS_CYCLE.length];
}

export function statusBadgeTone(status?: string | null): 'green' | 'gold' | 'red' | 'muted' {
  const s = (status || '').toLowerCase();
  if (s === 'shot' || s === 'approved' || s === 'ready') return 'green';
  if (s === 'pickup' || s === 'cut') return 'red';
  if (s === 'boarded') return 'gold';
  return 'muted';
}

export function parseTimecodeMs(raw?: string | null): number {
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

export function formatMsTimecode(ms: number): string {
  const clamped = Math.max(0, Math.round(ms || 0));
  const tot = Math.floor(clamped / 1000);
  const mins = Math.floor(tot / 60);
  const secs = tot % 60;
  const rem = clamped % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(rem).padStart(3, '0')}`;
}
