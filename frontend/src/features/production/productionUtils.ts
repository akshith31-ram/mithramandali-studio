import { differenceInCalendarDays, isBefore, parseISO, startOfDay } from 'date-fns';
import { ModuleId, ProductionTaskItem, TaskChecklistItem } from '@/lib/types';

export const CORE_DEPARTMENTS = [
  'Direction',
  'Cinematography',
  'Sound',
  'Art & Props',
  'Cast & Wardrobe',
  'Lighting & Grip',
  'VFX & 3D',
  'Editing & Post',
  'Logistics',
] as const;

export const LEGACY_DEPARTMENTS = [
  'Story',
  'Screenplay',
  'Blender / 3D',
  'Animation',
  'Visual effects',
  'Editing',
  'Music',
  'Graphics',
  'Marketing',
  'Other',
] as const;

export const ALL_DEPARTMENTS = [...CORE_DEPARTMENTS, ...LEGACY_DEPARTMENTS];

export const TASK_STATUSES = [
  'Not started',
  'In progress',
  'Review',
  'Completed',
  'On hold',
] as const;

export const TASK_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent', 'Critical'] as const;

export const STATUS_COLORS: Record<string, string> = {
  'Not started': '#94A3B8',
  'In progress': '#D1A75A',
  Review: '#5CA4E6',
  Completed: '#3EA373',
  'On hold': '#C83E43',
};

const DEPT_COLORS: Record<string, string> = {
  Direction: '#D1A75A',
  Cinematography: '#5CA4E6',
  Sound: '#22B8CF',
  Music: '#22B8CF',
  'Art & Props': '#E08E45',
  'Cast & Wardrobe': '#EC4899',
  'Lighting & Grip': '#F59E0B',
  'VFX & 3D': '#A855F7',
  'Blender / 3D': '#A855F7',
  'Visual effects': '#A855F7',
  'Editing & Post': '#3EA373',
  Editing: '#3EA373',
  Logistics: '#64748B',
  Story: '#D1A75A',
  Screenplay: '#D1A75A',
};

export function getDepartmentColor(dept: string): string {
  return DEPT_COLORS[dept] || '#8F171B';
}

export function getPriorityTone(priority: string): 'red' | 'gold' | 'muted' | 'default' {
  const p = (priority || '').toLowerCase();
  if (p === 'urgent' || p === 'critical' || p === 'high') return 'red';
  if (p === 'medium') return 'gold';
  return 'muted';
}

export function parseChecklist(raw: string | undefined | null): TaskChecklistItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.text === 'string' && x.text.trim().length > 0)
      .map((x, idx) => ({
        id: String(x.id || `chk_${idx}`),
        text: String(x.text),
        done: Boolean(x.done),
      }));
  } catch {
    return [];
  }
}

export function formatDueBadge(
  dueDate: string | undefined | null,
  status: string
): { label: string; isOverdue: boolean; isSoon: boolean } | null {
  if (!dueDate) return null;
  const isDone = (status || '').toLowerCase() === 'completed';
  try {
    const d = startOfDay(parseISO(dueDate.slice(0, 10)));
    const today = startOfDay(new Date());
    if (Number.isNaN(d.getTime())) return { label: dueDate, isOverdue: false, isSoon: false };
    const diff = differenceInCalendarDays(d, today);
    if (!isDone && isBefore(d, today)) {
      return { label: `${dueDate} (Overdue ${Math.abs(diff)}d)`, isOverdue: true, isSoon: false };
    }
    if (!isDone && diff === 0) {
      return { label: 'Due Today', isOverdue: false, isSoon: true };
    }
    if (!isDone && diff > 0 && diff <= 3) {
      return { label: `Due in ${diff}d`, isOverdue: false, isSoon: true };
    }
    return { label: dueDate, isOverdue: false, isSoon: false };
  } catch {
    return { label: dueDate, isOverdue: false, isSoon: false };
  }
}

export function getLinkedEntityRoute(t: ProductionTaskItem): ModuleId | null {
  const lt = (t.linked_entity_type || '').toLowerCase();
  if (lt === 'scene') return 'screenplay';
  if (lt === 'shot') return 'shot-list';
  if (lt === 'location') return 'story-lab';
  if (lt === 'audio_track') return 'audio-studio';
  if (lt === 'storyboard') return 'storyboard';
  if (lt === 'asset') return 'assets';
  if (t.shot_id) return 'shot-list';
  if (t.scene_id) return 'screenplay';
  if (t.asset_id) return 'assets';
  return null;
}

export const CHECKLIST_PACK_OPTIONS = [
  { key: 'short_film_prep', label: 'Short Film Pre-Prod Pack (5 tasks)' },
  { key: 'teaser_vfx_prep', label: 'Teaser & VFX Plate Pack (3 tasks)' },
  { key: 'sound_foley_pack', label: 'Sound & Foley Prep Pack (3 tasks)' },
  { key: 'shoot_day_gear_check', label: 'Shoot Day Kit & Call Check (3 tasks)' },
] as const;

export interface GapSuggestion {
  key: string;
  title: string;
  department: string;
  priority: string;
  reason: string;
  is_gear_or_prop: boolean;
  estimated_cost: number | null;
  linked_entity_type: string | null;
  linked_entity_id: string | null;
  linked_entity_label: string;
}
