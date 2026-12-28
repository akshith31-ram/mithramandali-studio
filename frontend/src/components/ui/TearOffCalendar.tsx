import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Pin, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';

export interface CalendarPinnedNote {
  id: string;
  dateKey: string; // YYYY-MM-DD
  text: string;
  createdAt: string;
}

export interface TearOffCalendarProps {
  projectId: string;
  accent?: string;
  className?: string;
}

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function storageKey(projectId: string): string {
  return `mm_studio_calendar_notes_${projectId}`;
}

function loadNotes(projectId: string): CalendarPinnedNote[] {
  if (!projectId) return [];
  try {
    const raw = localStorage.getItem(storageKey(projectId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CalendarPinnedNote[]) : [];
  } catch {
    return [];
  }
}

function saveNotes(projectId: string, notes: CalendarPinnedNote[]): void {
  if (!projectId) return;
  try {
    localStorage.setItem(storageKey(projectId), JSON.stringify(notes));
  } catch {
    // ignore quota errors offline
  }
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const TearOffCalendar: React.FC<TearOffCalendarProps> = ({
  projectId,
  accent = '#C41E3A',
  className = '',
}) => {
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [direction, setDirection] = useState<1 | -1>(1);
  const [notes, setNotes] = useState<CalendarPinnedNote[]>(() => loadNotes(projectId));
  const [draft, setDraft] = useState('');

  useEffect(() => {
    let active = true;
    const localNotes = loadNotes(projectId);
    setNotes(localNotes);
    if (!projectId) return;

    // Sync with SQLite /api/calendar-notes; migrate any localStorage notes once cleanly
    apiFetch<Array<{ project_id: string; date_key: string; text: string; color: string }>>(
      `/api/calendar-notes?project_id=${encodeURIComponent(projectId)}`
    )
      .then((rows) => {
        if (!active) return;
        const dbNotes: CalendarPinnedNote[] = [];
        const dbKeys = new Set<string>();
        for (const r of rows || []) {
          dbKeys.add(r.date_key);
          const raw = (r.text || '').trim();
          if (!raw) continue;
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              for (const it of parsed) {
                if (it && typeof it.text === 'string') {
                  dbNotes.push({
                    id: String(it.id || `${r.date_key}-${dbNotes.length}`),
                    dateKey: r.date_key,
                    text: it.text,
                    createdAt: String(it.createdAt || new Date().toISOString()),
                  });
                }
              }
              continue;
            }
          } catch {
            // plain text note row
          }
          dbNotes.push({
            id: `db-${r.date_key}`,
            dateKey: r.date_key,
            text: raw,
            createdAt: new Date().toISOString(),
          });
        }

        // One-time migration for localStorage notes not yet present in SQLite
        const toMigrate = localNotes.filter((n) => !dbKeys.has(n.dateKey));
        if (toMigrate.length > 0) {
          const byDate = new Map<string, CalendarPinnedNote[]>();
          for (const n of toMigrate) {
            byDate.set(n.dateKey, [...(byDate.get(n.dateKey) || []), n]);
          }
          byDate.forEach((arr, dKey) => {
            void apiFetch('/api/calendar-notes', {
              method: 'PUT',
              body: JSON.stringify({
                project_id: projectId,
                date_key: dKey,
                text: JSON.stringify(arr),
                color: 'yellow',
              }),
            }).catch(() => {});
          });
          const merged = [...dbNotes, ...toMigrate];
          setNotes(merged);
          saveNotes(projectId, merged);
        } else {
          setNotes(dbNotes);
          saveNotes(projectId, dbNotes);
        }
      })
      .catch(() => {
        // Offline fallback keeps localStorage notes cleanly
      });

    return () => {
      active = false;
    };
  }, [projectId]);

  const persistDateNotes = (targetKey: string, allNotes: CalendarPinnedNote[]) => {
    saveNotes(projectId, allNotes);
    const dayItems = allNotes.filter((n) => n.dateKey === targetKey);
    if (dayItems.length === 0) {
      void apiFetch(
        `/api/calendar-notes?project_id=${encodeURIComponent(projectId)}&date_key=${encodeURIComponent(targetKey)}`,
        { method: 'DELETE' }
      ).catch(() => {});
    } else {
      void apiFetch('/api/calendar-notes', {
        method: 'PUT',
        body: JSON.stringify({
          project_id: projectId,
          date_key: targetKey,
          text: JSON.stringify(dayItems),
          color: 'yellow',
        }),
      }).catch(() => {});
    }
  };

  const dateKey = useMemo(() => toDateKey(selectedDate), [selectedDate]);
  const dayNotes = useMemo(
    () => notes.filter((n) => n.dateKey === dateKey),
    [notes, dateKey]
  );

  const datesWithNotes = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) set.add(n.dateKey);
    return set;
  }, [notes]);

  const stepDay = (delta: 1 | -1) => {
    setDirection(delta);
    setSelectedDate((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + delta);
      return next;
    });
  };

  const goToday = () => {
    const today = new Date();
    setDirection(today >= selectedDate ? 1 : -1);
    setSelectedDate(today);
  };

  const handleAddNote = () => {
    const clean = draft.trim();
    if (!clean) return;
    const item: CalendarPinnedNote = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      dateKey,
      text: clean,
      createdAt: new Date().toISOString(),
    };
    const next = [...notes, item];
    setNotes(next);
    persistDateNotes(dateKey, next);
    setDraft('');
  };

  const handleDeleteNote = (id: string) => {
    const target = notes.find((n) => n.id === id);
    const next = notes.filter((n) => n.id !== id);
    setNotes(next);
    if (target) persistDateNotes(target.dateKey, next);
    else saveNotes(projectId, next);
  };

  const monthLabel = MONTHS[selectedDate.getMonth()];
  const year = selectedDate.getFullYear();
  const dayNum = selectedDate.getDate();
  const weekdayLabel = WEEKDAYS[selectedDate.getDay()];

  // Build 7-day strip centered on selectedDate
  const weekStrip = useMemo(() => {
    const days: Date[] = [];
    for (let i = -3; i <= 3; i += 1) {
      const d = new Date(selectedDate);
      d.setDate(selectedDate.getDate() + i);
      days.push(d);
    }
    return days;
  }, [selectedDate]);

  return (
    <div
      className={`grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-4 items-start ${className}`}
      data-testid="tear-off-calendar"
    >
      {/* Physical Tear-Off Desk Calendar Block */}
      <div className="w-full min-w-0 rounded-2xl overflow-hidden border border-white/10 bg-[#14151B] shadow-2xl select-none">
        {/* Accent Top Tear Strip */}
        <div
          className="relative px-4 pt-4 pb-3 flex items-center justify-between text-white"
          style={{ backgroundColor: accent }}
        >
          {/* Perforation dots */}
          <div className="absolute top-2 left-0 right-0 flex justify-evenly px-6 pointer-events-none">
            {Array.from({ length: 6 }).map((_, i) => (
              <span
                key={i}
                className="w-2.5 h-2.5 rounded-full bg-[#0E0F14]/85 ring-1 ring-white/25"
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => stepDay(-1)}
            aria-label="Previous day"
            className="mt-2 p-1 rounded-full bg-black/20 hover:bg-black/35 cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="mt-2 text-center">
            <div className="text-[11px] font-mono uppercase tracking-[0.22em] text-white/90">
              {monthLabel}
            </div>
            <div className="text-[10px] font-mono text-white/70">{year}</div>
          </div>

          <button
            type="button"
            onClick={() => stepDay(1)}
            aria-label="Next day"
            className="mt-2 p-1 rounded-full bg-black/20 hover:bg-black/35 cursor-pointer transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Animated Tear-Off Day Sheet */}
        <div className="relative h-44 bg-[#F7F4EC] text-[#14151B] overflow-hidden flex flex-col items-center justify-center">
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
              key={dateKey}
              custom={direction}
              initial={{
                y: direction > 0 ? 18 : -40,
                rotateX: direction > 0 ? 0 : -28,
                opacity: 0,
              }}
              animate={{ y: 0, rotateX: 0, opacity: 1 }}
              exit={{
                y: direction > 0 ? -120 : 60,
                rotateX: direction > 0 ? 35 : -15,
                opacity: 0,
              }}
              transition={{ type: 'spring', stiffness: 260, damping: 24 }}
              className="flex flex-col items-center justify-center"
            >
              <div className="text-[11px] font-mono uppercase tracking-[0.24em] text-zinc-500">
                {weekdayLabel}
              </div>
              <div className="text-7xl font-bold leading-none tracking-tight tabular-nums my-1">
                {String(dayNum).padStart(2, '0')}
              </div>
              <div className="text-[10px] font-mono text-zinc-500">
                {dayNotes.length > 0 ? `${dayNotes.length} pinned note${dayNotes.length === 1 ? '' : 's'}` : 'No shoot notes'}
              </div>
            </motion.div>
          </AnimatePresence>

          <button
            type="button"
            onClick={goToday}
            className="absolute bottom-2.5 right-3 rounded-full border border-zinc-300 bg-white/80 px-2.5 py-0.5 text-[10px] font-mono font-semibold text-zinc-700 hover:bg-white cursor-pointer"
          >
            Today
          </button>
        </div>

        {/* 7-Day Quick Strip */}
        <div className="grid grid-cols-7 gap-0.5 p-2 bg-[#111217] border-t border-white/10">
          {weekStrip.map((d) => {
            const key = toDateKey(d);
            const isSel = key === dateKey;
            const hasNote = datesWithNotes.has(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setDirection(d >= selectedDate ? 1 : -1);
                  setSelectedDate(d);
                }}
                className={`relative flex flex-col items-center rounded-lg py-1.5 text-[10px] font-mono transition-colors cursor-pointer ${
                  isSel
                    ? 'text-white font-bold'
                    : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                }`}
                style={isSel ? { backgroundColor: accent } : undefined}
              >
                <span className="text-[8px] opacity-75">{WEEKDAYS[d.getDay()].slice(0, 1)}</span>
                <span>{d.getDate()}</span>
                {hasNote && !isSel && (
                  <span
                    className="absolute bottom-0.5 w-1 h-1 rounded-full"
                    style={{ backgroundColor: accent }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Pinned Shoot Day Notes Panel (localStorage per project, zero fake defaults) */}
      <div className="rounded-2xl border border-white/10 bg-white/[0.025] backdrop-blur-md p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
          <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Pin className="w-3.5 h-3.5" style={{ color: accent }} />
            <span>Pinned Notes — {dateKey}</span>
          </div>
          <span className="font-mono text-[10px] text-[var(--text-muted)]">
            Saved locally
          </span>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddNote();
              }
            }}
            placeholder="Pin a call time, prop check, or shoot reminder…"
            className="flex-1 h-9 rounded-xl border border-white/10 bg-white/[0.03] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[#D4AF37]/55"
          />
          <button
            type="button"
            onClick={handleAddNote}
            disabled={!draft.trim()}
            className="inline-flex items-center gap-1 h-9 px-3.5 rounded-xl font-semibold text-xs text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: accent }}
          >
            <Plus className="w-3.5 h-3.5" /> Pin
          </button>
        </div>

        {dayNotes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.08] py-8 text-center text-[11px] text-[var(--text-muted)]">
            No pinned notes for {dateKey}. Add a reminder above.
          </div>
        ) : (
          <ul className="space-y-1.5">
            {dayNotes.map((n) => (
              <li
                key={n.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2"
              >
                <span className="text-[var(--text-primary)] font-telugu leading-relaxed break-words min-w-0">
                  {n.text}
                </span>
                <button
                  type="button"
                  onClick={() => handleDeleteNote(n.id)}
                  aria-label="Delete pinned note"
                  className="p-0.5 text-[var(--text-muted)] hover:text-[#E5484D] shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
