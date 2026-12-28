import { ActItem, BeatItem, PlotThread } from '@/lib/types';

export const BEAT_TYPES = [
  { id: 'hook', label: 'Hook', color: '#8F171B' },
  { id: 'setup', label: 'Setup', color: '#5A8FD1' },
  { id: 'inciting', label: 'Inciting', color: '#D1A75A' },
  { id: 'midpoint', label: 'Midpoint', color: '#E08E45' },
  { id: 'reversal', label: 'Reversal', color: '#C96A4A' },
  { id: 'climax', label: 'Climax', color: '#B91C1C' },
  { id: 'resolution', label: 'Resolution', color: '#3EA373' },
  { id: 'beat', label: 'Beat', color: '#9CA3AF' },
] as const;

export const BEAT_STATUSES = ['Idea', 'Planned', 'Draft', 'Locked', 'Scripted'] as const;

export const VALUE_SHIFTS = ['+ -> -', '- -> +', '+ -> +', '- -> -'] as const;

export const INT_EXT_OPTIONS = ['INT.', 'EXT.', 'INT./EXT.'] as const;

export const TIME_OF_DAY_OPTIONS = ['DAY', 'NIGHT', 'DAWN', 'DUSK', 'LATER', 'CONTINUOUS'] as const;

export const STRUCTURE_TEMPLATES = [
  {
    key: 'three_act' as const,
    name: 'Classic Three-Act',
    badge: '25 / 50 / 25%',
    desc: 'Standard Act 1 (Setup), Act 2 (Confrontation), Act 3 (Resolution).',
  },
  {
    key: 'short_film_10m' as const,
    name: 'Short Film (10 min)',
    badge: '25 / 50 / 25%',
    desc: 'Tight setup, escalating complication & midpoint trap, crisp button payoff.',
  },
  {
    key: 'save_the_cat_15' as const,
    name: 'Save the Cat (4 Quadrants)',
    badge: '25 / 25 / 25 / 25%',
    desc: 'Splits Act 2 into Fun & Games (2A) and Bad Guys Close In (2B).',
  },
  {
    key: 'teaser_90s' as const,
    name: '90s Teaser / Promo',
    badge: '20 / 50 / 30%',
    desc: '0-5s pattern interrupt, rhythmic build, audio sting & title reveal.',
  },
  {
    key: 'reel_30s' as const,
    name: '30s Reel / Comedy Short',
    badge: '15 / 45 / 40%',
    desc: '3s scroll-stopping stakes, deadpan head fake, and rewatch loop punchline.',
  },
];

export function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function pluralizeBeats(count: number): string {
  return `${count} ${count === 1 ? 'beat' : 'beats'}`;
}

export function parseJsonStringList(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function sortBeatsInBoardOrder(beats: BeatItem[], acts: ActItem[]): BeatItem[] {
  const actOrder = new Map(acts.map((a, idx) => [a.id, a.sort_order ?? idx]));
  return [...beats].sort((a, b) => {
    const ao = actOrder.get(a.act_id) ?? 999;
    const bo = actOrder.get(b.act_id) ?? 999;
    if (ao !== bo) return ao - bo;
    return (a.sort_order ?? 0) - (b.sort_order ?? 0);
  });
}

export function resolveThreadColor(beat: BeatItem, threadMap: Map<string, PlotThread>): string {
  if (beat.thread_id && threadMap.has(beat.thread_id)) {
    return threadMap.get(beat.thread_id)!.color || beat.color || '#D1A75A';
  }
  return beat.color || '#D1A75A';
}

export function statusTone(status: string): 'default' | 'gold' | 'red' | 'green' | 'muted' {
  const low = (status || '').toLowerCase();
  if (low === 'locked' || low === 'scripted') return 'green';
  if (low === 'draft') return 'gold';
  if (low === 'idea') return 'red';
  return 'muted';
}
