import 'temporal-polyfill/global';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FullCalendar from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import listPlugin from '@fullcalendar/react/list';
import interactionPlugin, { Draggable } from '@fullcalendar/react/interaction';
import classicTheme from '@fullcalendar/react/themes/classic';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import '@fullcalendar/react/themes/classic/palette.css';
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Printer,
} from 'lucide-react';
import { ProductionTaskItem, ShootBlockItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { getDepartmentColor } from './productionUtils';

const FC_PLUGINS = [dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin, classicTheme];

interface Props {
  projectId: string;
  tasks: ProductionTaskItem[];
  shootBlocks: ShootBlockItem[];
  onScheduleTaskDate: (taskId: string, dateStr: string, startIso?: string, endIso?: string, allDay?: boolean) => Promise<void>;
  onUpdateShootBlockTiming: (blockId: string, dateStr: string, callTime?: string, wrapTime?: string) => Promise<void>;
  onOpenTask: (task: ProductionTaskItem) => void;
  onOpenShootBlock: (block: ShootBlockItem) => void;
  onNewShootBlockAt: (dateStr: string) => void;
  onNewTaskAt: (dateStr: string) => void;
  onSyncBlockCalendar: (blockId: string) => void;
}

export const ProductionCalendarView: React.FC<Props> = ({
  projectId,
  tasks,
  shootBlocks,
  onScheduleTaskDate,
  onUpdateShootBlockTiming,
  onOpenTask,
  onOpenShootBlock,
  onNewShootBlockAt,
  onNewTaskAt,
  onSyncBlockCalendar,
}) => {
  const [trayOpen, setTrayOpen] = useState(true);
  const [quickPickDate, setQuickPickDate] = useState(() => new Date().toISOString().slice(0, 10));
  const trayRef = useRef<HTMLDivElement | null>(null);

  const unscheduledTasks = useMemo(
    () => tasks.filter((t) => !t.due_date && !t.scheduled_start_iso),
    [tasks]
  );

  // Wire FullCalendar external Draggable on the unscheduled tasks tray
  useEffect(() => {
    const el = trayRef.current;
    if (!el || !trayOpen) return;
    const draggable = new Draggable(el, {
      itemSelector: '[data-fc-task-id]',
      eventData: (dragEl) => ({
        id: `ext:${dragEl.getAttribute('data-fc-task-id')}`,
        title: dragEl.getAttribute('data-fc-task-title') || 'Task',
        duration: '01:00',
        extendedProps: {
          kind: 'external-task',
          taskId: dragEl.getAttribute('data-fc-task-id'),
        },
      }),
    });
    return () => draggable.destroy();
  }, [trayOpen, unscheduledTasks.length]);

  const events = useMemo(() => {
    const blockEvents = shootBlocks
      .filter((sb) => Boolean(sb.shoot_date))
      .map((sb) => {
        const start = `${sb.shoot_date}T${(sb.call_time || '08:00').slice(0, 5)}:00`;
        const end = `${sb.shoot_date}T${(sb.wrap_time || '18:00').slice(0, 5)}:00`;
        return {
          id: `shoot:${sb.id}`,
          title: `🎬 ${sb.title}`,
          start,
          end,
          allDay: false,
          backgroundColor: '#8F171B',
          borderColor: '#D1A75A',
          textColor: '#F4F1EA',
          extendedProps: { kind: 'shoot_block', block: sb },
        };
      });

    const taskEvents = tasks
      .filter((t) => Boolean(t.scheduled_start_iso || t.due_date))
      .map((t) => {
        const start = t.scheduled_start_iso || t.due_date;
        const end = t.scheduled_end_iso || undefined;
        const color = getDepartmentColor(t.department);
        return {
          id: `task:${t.id}`,
          title: `[${t.department}] ${t.title}`,
          start,
          ...(end ? { end } : {}),
          allDay: t.is_all_day !== false && !String(start).includes('T'),
          backgroundColor: t.status === 'Completed' ? '#1E3A2F' : color,
          borderColor: color,
          textColor: '#F4F1EA',
          extendedProps: { kind: 'task', task: t },
        };
      });

    return [...blockEvents, ...taskEvents];
  }, [shootBlocks, tasks]);

  const headerToolbar = useMemo(
    () => ({
      left: 'prev,next today',
      center: 'title',
      right: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek',
    }),
    []
  );

  const handleDateClick = useCallback(
    (info: { dateStr: string }) => {
      const dayOnly = info.dateStr.slice(0, 10);
      onNewShootBlockAt(dayOnly);
    },
    [onNewShootBlockAt]
  );

  const handleEventClick = useCallback(
    (info: { event: { extendedProps: Record<string, unknown> } }) => {
      const props = info.event.extendedProps;
      if (props.kind === 'shoot_block' && props.block) {
        onOpenShootBlock(props.block as ShootBlockItem);
      } else if (props.kind === 'task' && props.task) {
        onOpenTask(props.task as ProductionTaskItem);
      }
    },
    [onOpenShootBlock, onOpenTask]
  );

  const handleEventDrop = useCallback(
    async (info: {
      event: {
        id: string;
        startStr: string;
        endStr: string;
        allDay: boolean;
        extendedProps: Record<string, unknown>;
      };
    }) => {
      const { kind, block, task } = info.event.extendedProps as {
        kind?: string;
        block?: ShootBlockItem;
        task?: ProductionTaskItem;
      };
      const startStr = info.event.startStr;
      const dayStr = startStr.slice(0, 10);
      if (kind === 'shoot_block' && block) {
        const callTime = startStr.includes('T') ? startStr.slice(11, 16) : block.call_time;
        const wrapTime = info.event.endStr?.includes('T') ? info.event.endStr.slice(11, 16) : block.wrap_time;
        await onUpdateShootBlockTiming(block.id, dayStr, callTime, wrapTime);
      } else if (kind === 'task' && task) {
        await onScheduleTaskDate(
          task.id,
          dayStr,
          startStr.includes('T') ? startStr : '',
          info.event.endStr?.includes('T') ? info.event.endStr : '',
          info.event.allDay
        );
      }
    },
    [onScheduleTaskDate, onUpdateShootBlockTiming]
  );

  const handleEventResize = useCallback(
    async (info: {
      event: {
        startStr: string;
        endStr: string;
        extendedProps: Record<string, unknown>;
      };
    }) => {
      const { kind, block, task } = info.event.extendedProps as {
        kind?: string;
        block?: ShootBlockItem;
        task?: ProductionTaskItem;
      };
      const startStr = info.event.startStr;
      const dayStr = startStr.slice(0, 10);
      if (kind === 'shoot_block' && block) {
        const callTime = startStr.includes('T') ? startStr.slice(11, 16) : block.call_time;
        const wrapTime = info.event.endStr?.includes('T') ? info.event.endStr.slice(11, 16) : block.wrap_time;
        await onUpdateShootBlockTiming(block.id, dayStr, callTime, wrapTime);
      } else if (kind === 'task' && task) {
        await onScheduleTaskDate(task.id, dayStr, startStr, info.event.endStr || '', false);
      }
    },
    [onScheduleTaskDate, onUpdateShootBlockTiming]
  );

  const handleEventReceive = useCallback(
    async (info: {
      event: {
        startStr: string;
        extendedProps: Record<string, unknown>;
        remove: () => void;
      };
    }) => {
      const taskId = String(info.event.extendedProps?.taskId || '');
      const dayStr = info.event.startStr.slice(0, 10);
      info.event.remove();
      if (taskId && dayStr) {
        await onScheduleTaskDate(taskId, dayStr, '', '', true);
      }
    },
    [onScheduleTaskDate]
  );

  return (
    <div className="space-y-3">
      {/* Studio Dark-Mode CSS Overrides for FullCalendar v7 */}
      <style>{`
        .mithra-fc-dark .fc {
          --fc-border-color: var(--border-subtle, #272b36);
          --fc-page-bg-color: var(--bg-surface, #14171f);
          --fc-neutral-bg-color: var(--bg-canvas, #0e1015);
          --fc-list-event-hover-bg-color: rgba(209, 167, 90, 0.12);
          --fc-today-bg-color: rgba(209, 167, 90, 0.09);
          --fc-button-bg-color: #1c202a;
          --fc-button-border-color: #303646;
          --fc-button-text-color: #f4f1ea;
          --fc-button-hover-bg-color: #272d3b;
          --fc-button-hover-border-color: #d1a75a;
          --fc-button-active-bg-color: #d1a75a;
          --fc-button-active-border-color: #d1a75a;
          --fc-button-active-text-color: #111318;
          color: var(--text-primary, #f4f1ea);
          font-size: 12px;
        }
        .mithra-fc-dark .fc .fc-toolbar-title {
          font-size: 15px;
          font-weight: 700;
          color: var(--text-primary, #f4f1ea);
        }
        .mithra-fc-dark .fc .fc-col-header-cell-cushion,
        .mithra-fc-dark .fc .fc-daygrid-day-number {
          color: var(--text-secondary, #b8becb);
          text-decoration: none;
        }
        .mithra-fc-dark .fc .fc-button {
          border-radius: 5px;
          font-size: 11px;
          padding: 5px 10px;
          text-transform: capitalize;
        }
        .mithra-fc-dark .fc .fc-event {
          border-radius: 4px;
          padding: 1px 4px;
          font-size: 11px;
          cursor: pointer;
        }
      `}</style>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setTrayOpen((v) => !v)}>
            {trayOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
            {trayOpen ? 'Hide Unscheduled Tray' : `Show Unscheduled (${unscheduledTasks.length})`}
          </Button>
          <span className="text-xs text-[var(--text-muted)]">
            Click any date to add a Shoot Day • Drag events to reschedule • Resize duration in Week/Day
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="gold" onClick={() => onNewShootBlockAt(quickPickDate)}>
            <Clapperboard className="w-3.5 h-3.5" /> + New Shoot Day
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onNewTaskAt(quickPickDate)}>
            <Plus className="w-3.5 h-3.5" /> + Dated Task
          </Button>
        </div>
      </div>

      <div className={`grid grid-cols-1 ${trayOpen ? 'lg:grid-cols-[290px_1fr]' : ''} gap-3 items-start`}>
        {trayOpen && (
          <Panel className="p-3 space-y-4">
            {/* Shoot Blocks Summary */}
            <div className="space-y-2">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-1.5">
                <span className="text-xs font-semibold flex items-center gap-1.5">
                  <Clapperboard className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                  Shoot Days ({shootBlocks.length})
                </span>
                <button
                  type="button"
                  onClick={() => onNewShootBlockAt(quickPickDate)}
                  className="text-[11px] text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
                >
                  + Add
                </button>
              </div>
              {shootBlocks.length === 0 ? (
                <p className="text-[11px] text-[var(--text-muted)]">
                  No Shoot Days scheduled yet. Click a calendar date or &ldquo;+ New Shoot Day&rdquo;.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {shootBlocks.map((sb) => (
                    <div
                      key={sb.id}
                      className="p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenShootBlock(sb)}
                        className="font-semibold text-left hover:text-[var(--mandali-gold-ink)] cursor-pointer block w-full truncate"
                      >
                        {sb.title}
                      </button>
                      <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="w-2.5 h-2.5" /> {sb.shoot_date || 'TBD'} • {sb.call_time}–{sb.wrap_time}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 pt-0.5">
                        <a
                          href={`/api/production/${projectId}/export?format=call_sheet_html&shoot_block_id=${encodeURIComponent(sb.id)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] text-[10px] hover:border-[var(--mandali-gold)]"
                        >
                          <Printer className="w-2.5 h-2.5 text-[var(--mandali-gold)]" /> Call Sheet
                        </a>
                        <button
                          type="button"
                          onClick={() => onSyncBlockCalendar(sb.id)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--border-subtle)] text-[10px] hover:border-[var(--mandali-gold)] cursor-pointer"
                        >
                          <CalendarPlus className="w-2.5 h-2.5 text-[var(--mandali-gold)]" /> GCal
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Unscheduled Tasks Tray (Draggable onto FullCalendar!) */}
            <div ref={trayRef} className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Unscheduled Tasks ({unscheduledTasks.length})</span>
                <input
                  type="date"
                  value={quickPickDate}
                  onChange={(e) => setQuickPickDate(e.target.value)}
                  className="h-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 text-[10px]"
                  title="Target quick-schedule date"
                />
              </div>
              {unscheduledTasks.length === 0 ? (
                <p className="text-[11px] text-[var(--text-muted)]">All tasks have scheduled dates.</p>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {unscheduledTasks.map((t) => (
                    <div
                      key={t.id}
                      data-fc-task-id={t.id}
                      data-fc-task-title={`[${t.department}] ${t.title}`}
                      className="p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)]/70 cursor-grab active:cursor-grabbing space-y-1"
                    >
                      <div className="text-xs font-medium truncate font-telugu">{t.title}</div>
                      <div className="flex items-center justify-between gap-1">
                        <Badge tone="muted">{t.department}</Badge>
                        <button
                          type="button"
                          onClick={() => onScheduleTaskDate(t.id, quickPickDate, '', '', true)}
                          className="text-[10px] text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
                        >
                          Schedule {quickPickDate.slice(5)}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Panel>
        )}

        <Panel className="p-3 mithra-fc-dark overflow-hidden">
          <FullCalendar
            plugins={FC_PLUGINS}
            initialView="dayGridMonth"
            headerToolbar={headerToolbar}
            events={events}
            editable={true}
            droppable={true}
            selectable={false}
            dayMaxEvents={3}
            height="auto"
            dateClick={handleDateClick}
            eventClick={handleEventClick}
            eventDrop={handleEventDrop}
            eventResize={handleEventResize}
            eventReceive={handleEventReceive}
          />
        </Panel>
      </div>
    </div>
  );
};
