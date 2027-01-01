import React, { useMemo, useState } from 'react';
import {
  columnVisibilityFeature,
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import {
  ArrowUpDown,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Columns3,
  Copy,
  Edit3,
  Link2,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleId, ProductionTaskItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { InteractiveSubtaskChecklist } from './InteractiveSubtaskChecklist';
import {
  ALL_DEPARTMENTS,
  formatDueBadge,
  getDepartmentColor,
  getLinkedEntityRoute,
  getPriorityTone,
  parseChecklist,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from './productionUtils';

const taskFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
  },
  columnVisibilityFeature,
});

const columnHelper = createColumnHelper<typeof taskFeatures, ProductionTaskItem>();

const TOGGLEABLE_COLS = [
  { id: 'department', label: 'Department' },
  { id: 'status', label: 'Status' },
  { id: 'priority', label: 'Priority' },
  { id: 'assignee', label: 'Assignee' },
  { id: 'due_date', label: 'Due Date' },
  { id: 'subtasks', label: 'Subtasks' },
  { id: 'linked', label: 'Linked Entity' },
  { id: 'cost', label: 'Est. / Actual (₹)' },
  { id: 'sync', label: 'Google Sync' },
];

interface Props {
  tasks: ProductionTaskItem[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (ids: string[]) => void;
  onClearSelection: () => void;
  onToggleComplete: (task: ProductionTaskItem) => void;
  onInlineUpdate: (taskId: string, patch: Partial<ProductionTaskItem>) => Promise<void>;
  onBulkUpdate: (patch: { status?: string; department?: string; priority?: string; due_date?: string }) => Promise<void>;
  onBulkDelete: () => Promise<void>;
  onSyncCalendar: (task: ProductionTaskItem) => void;
  onEditTask: (task: ProductionTaskItem) => void;
  onDeleteTask: (task: ProductionTaskItem) => void;
  onNavigate?: (mod: ModuleId) => void;
}

export const ProductionListView: React.FC<Props> = ({
  tasks,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onClearSelection,
  onToggleComplete,
  onInlineUpdate,
  onBulkUpdate,
  onBulkDelete,
  onSyncCalendar,
  onEditTask,
  onDeleteTask,
  onNavigate,
}) => {
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [groupBy, setGroupBy] = useState<'none' | 'department' | 'status' | 'due'>('none');
  const [bulkDate, setBulkDate] = useState('');
  // Expand the first task with subtasks automatically when there are 1–2 tasks so steps are big & visible immediately
  const [expandedIds, setExpandedIds] = useState<string[]>(() => {
    const withSub = tasks.filter((t) => parseChecklist(t.checklist_json).length > 0);
    return withSub.length > 0 && tasks.length <= 2 ? [withSub[0].id] : [];
  });
  const toggleExpand = (id: string) =>
    setExpandedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const allChecked = tasks.length > 0 && selectedIds.length === tasks.length;

  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: 'select',
          header: () => (
            <input
              type="checkbox"
              checked={allChecked}
              onChange={() => onToggleSelectAll(tasks.map((t) => t.id))}
              className="accent-[var(--mandali-gold)]"
              aria-label="Select all tasks"
            />
          ),
          cell: (ctx) => (
            <input
              type="checkbox"
              checked={selectedIds.includes(ctx.row.original.id)}
              onChange={() => onToggleSelect(ctx.row.original.id)}
              className="accent-[var(--mandali-gold)]"
              aria-label={`Select ${ctx.row.original.title}`}
            />
          ),
        }),
        columnHelper.display({
          id: 'done',
          header: () => 'Done',
          cell: (ctx) => {
            const t = ctx.row.original;
            const isDone = t.status === 'Completed';
            return (
              <button
                type="button"
                onClick={() => onToggleComplete(t)}
                className={`w-4 h-4 rounded border flex items-center justify-center cursor-pointer ${
                  isDone
                    ? 'bg-emerald-500 border-emerald-500 text-[#0c1015]'
                    : 'border-[var(--border-strong)] hover:border-[var(--mandali-gold)]'
                }`}
                aria-label={`Toggle ${t.title}`}
              >
                {isDone && <Check className="w-3 h-3 stroke-[2.5]" />}
              </button>
            );
          },
        }),
        columnHelper.accessor('title', {
          id: 'title',
          header: () => 'Task Title',
          sortFn: 'alphanumeric',
          cell: (ctx) => {
            const t = ctx.row.original;
            const hasSub = parseChecklist(t.checklist_json).length > 0;
            const isExp = expandedIds.includes(t.id);
            return (
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => toggleExpand(t.id)}
                  title={isExp ? 'Collapse steps' : hasSub ? 'Expand execution steps' : 'Expand / Add steps'}
                  className={`h-6 w-6 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    isExp
                      ? 'bg-[#D4AF37]/20 text-[#D4AF37]'
                      : 'text-zinc-500 hover:text-[#D4AF37] hover:bg-white/[0.06]'
                  }`}
                >
                  {isExp ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => onEditTask(t)}
                  className={`text-left font-semibold font-telugu select-text hover:text-[var(--mandali-gold-ink)] cursor-pointer ${
                    t.status === 'Completed' ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
                  }`}
                >
                  {t.title}
                </button>
              </div>
            );
          },
        }),
        columnHelper.accessor('department', {
          id: 'department',
          header: () => 'Department',
          sortFn: 'alphanumeric',
          cell: (ctx) => {
            const t = ctx.row.original;
            return (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getDepartmentColor(t.department) }} />
                <span>{t.department}</span>
              </span>
            );
          },
        }),
        columnHelper.accessor('status', {
          id: 'status',
          header: () => 'Status',
          sortFn: 'alphanumeric',
          cell: (ctx) => {
            const t = ctx.row.original;
            return (
              <select
                value={t.status}
                onChange={(e) => onInlineUpdate(t.id, { status: e.target.value })}
                aria-label={`Status for ${t.title}`}
                className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
              >
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            );
          },
        }),
        columnHelper.accessor('priority', {
          id: 'priority',
          header: () => 'Priority',
          sortFn: 'alphanumeric',
          cell: (ctx) => {
            const t = ctx.row.original;
            return (
              <select
                value={t.priority}
                onChange={(e) => onInlineUpdate(t.id, { priority: e.target.value })}
                aria-label={`Priority for ${t.title}`}
                className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 text-xs text-[var(--text-secondary)]"
              >
                {!TASK_PRIORITIES.includes(t.priority as (typeof TASK_PRIORITIES)[number]) && (
                  <option value={t.priority}>{t.priority}</option>
                )}
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            );
          },
        }),
        columnHelper.accessor('assignee_name', {
          id: 'assignee',
          header: () => 'Assignee',
          cell: (ctx) => <span className="text-[var(--text-secondary)]">{ctx.row.original.assignee_name || 'Creator'}</span>,
        }),
        columnHelper.accessor('due_date', {
          id: 'due_date',
          header: () => 'Due Date',
          sortFn: 'alphanumeric',
          cell: (ctx) => {
            const t = ctx.row.original;
            const due = formatDueBadge(t.due_date, t.status);
            return due ? (
              <span className={`font-mono whitespace-nowrap ${due.isOverdue ? 'text-[var(--status-danger)] font-semibold' : ''}`}>
                {due.label}
              </span>
            ) : (
              <span className="text-[var(--text-muted)]">Unscheduled</span>
            );
          },
        }),
        columnHelper.display({
          id: 'subtasks',
          header: () => 'Subtasks',
          cell: (ctx) => {
            const t = ctx.row.original;
            const chk = parseChecklist(t.checklist_json);
            const isExp = expandedIds.includes(t.id);
            if (!chk.length) {
              return (
                <button
                  type="button"
                  onClick={() => toggleExpand(t.id)}
                  className="rounded-full border border-dashed border-white/15 px-2 py-0.5 text-[10.5px] text-zinc-500 hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
                >
                  + Steps
                </button>
              );
            }
            const done = chk.filter((c) => c.done).length;
            const allDone = done === chk.length;
            return (
              <button
                type="button"
                onClick={() => toggleExpand(t.id)}
                title="Click to expand/collapse interactive execution steps"
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums cursor-pointer transition-colors ${
                  isExp
                    ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#D4AF37]'
                    : allDone
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-white/15 bg-white/[0.04] text-zinc-200 hover:border-[#D4AF37]/60'
                }`}
              >
                <span>{done}/{chk.length}</span>
                {isExp ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              </button>
            );
          },
        }),
        columnHelper.display({
          id: 'linked',
          header: () => 'Linked Entity',
          cell: (ctx) => {
            const t = ctx.row.original;
            const route = getLinkedEntityRoute(t);
            if (!t.linked_entity_label && !route) return <span className="text-[var(--text-muted)]">—</span>;
            return (
              <button
                type="button"
                onClick={() => route && onNavigate?.(route)}
                className="inline-flex items-center gap-1 text-[var(--mandali-gold-ink)] hover:underline cursor-pointer max-w-[140px] truncate"
              >
                <Link2 className="w-3 h-3 shrink-0" />
                <span className="truncate">{t.linked_entity_label || route}</span>
              </button>
            );
          },
        }),
        columnHelper.display({
          id: 'cost',
          header: () => 'Budget (₹)',
          cell: (ctx) => {
            const t = ctx.row.original;
            if (!t.estimated_cost && !t.actual_cost) return <span className="text-[var(--text-muted)]">—</span>;
            return (
              <span className="font-mono text-[11px] whitespace-nowrap">
                ₹{Math.round(t.estimated_cost || 0)} / ₹{Math.round(t.actual_cost || 0)}
              </span>
            );
          },
        }),
        columnHelper.display({
          id: 'sync',
          header: () => 'Sync',
          cell: (ctx) => {
            const t = ctx.row.original;
            return t.google_task_id || t.google_calendar_event_id ? (
              <Badge tone="green">Linked</Badge>
            ) : (
              <Badge tone={getPriorityTone('Low')}>Local</Badge>
            );
          },
        }),
        columnHelper.display({
          id: 'actions',
          header: () => <span className="block text-right">Actions</span>,
          cell: (ctx) => {
            const t = ctx.row.original;
            return (
              <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void navigator.clipboard?.writeText(t.title);
                    toast.success('Copied task title!');
                  }}
                  title="Copy Task Title"
                >
                  <Copy className="w-3.5 h-3.5 text-zinc-400" />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onSyncCalendar(t)} title="Push to Google Calendar">
                  <CalendarPlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onEditTask(t)} title="Edit Task">
                  <Edit3 className="w-3.5 h-3.5" />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onDeleteTask(t)} title="Delete Task">
                  <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                </Button>
              </div>
            );
          },
        }),
      ]),
    [allChecked, selectedIds, tasks, expandedIds]
  );

  const table = useTable(
    {
      features: taskFeatures,
      columns,
      data: tasks,
      getRowId: (r) => r.id,
      initialState: {
        columnVisibility: {
          assignee: false,
          cost: false,
          sync: false,
        },
      },
    },
    (state) => ({
      sorting: state.sorting,
      columnVisibility: state.columnVisibility,
    })
  );

  const visibleCols = table.state.columnVisibility;

  const groupedRows = useMemo(() => {
    const rowModel = table.getRowModel().rows;
    if (groupBy === 'none') return [{ label: '', rows: rowModel }];
    const buckets = new Map<string, typeof rowModel>();
    for (const r of rowModel) {
      const t = r.original;
      let key = 'Other';
      if (groupBy === 'department') key = t.department || 'Direction';
      else if (groupBy === 'status') key = t.status || 'Not started';
      else {
        const due = formatDueBadge(t.due_date, t.status);
        key = !due ? 'Unscheduled' : due.isOverdue ? 'Overdue' : due.isSoon ? 'Due Soon' : 'Upcoming';
      }
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(r);
    }
    return Array.from(buckets.entries()).map(([label, rows]) => ({ label, rows }));
  }, [groupBy, table.getRowModel().rows]);

  return (
    <div className="space-y-3">
      {selectedIds.length > 0 && (
        <Panel className="px-3.5 py-2 border-[var(--mandali-gold)]/60 bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Badge tone="gold">{selectedIds.length} selected</Badge>
            <button type="button" onClick={onClearSelection} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] underline cursor-pointer">
              Clear
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) onBulkUpdate({ status: e.target.value });
                e.target.value = '';
              }}
              className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs"
            >
              <option value="">Set Status...</option>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) onBulkUpdate({ department: e.target.value });
                e.target.value = '';
              }}
              className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs"
            >
              <option value="">Set Department...</option>
              {ALL_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) onBulkUpdate({ priority: e.target.value });
                e.target.value = '';
              }}
              className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs"
            >
              <option value="">Set Priority...</option>
              {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={bulkDate}
                onChange={(e) => setBulkDate(e.target.value)}
                className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-xs"
              />
              {bulkDate && (
                <Button size="sm" variant="gold" onClick={() => { onBulkUpdate({ due_date: bulkDate }); setBulkDate(''); }}>
                  Apply Date
                </Button>
              )}
            </div>
            <Button size="sm" variant="danger" onClick={onBulkDelete}>
              <Trash2 className="w-3 h-3" /> Delete Selected
            </Button>
          </div>
        </Panel>
      )}

      <Panel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-3.5 py-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-[var(--text-muted)]">Group by:</span>
            {(['none', 'department', 'status', 'due'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGroupBy(g)}
                className={`px-2 py-0.5 rounded border text-[11px] capitalize cursor-pointer ${
                  groupBy === g
                    ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold)]/15 text-[var(--mandali-gold-ink)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {g === 'due' ? 'Due Window' : g}
              </button>
            ))}
          </div>

          <div className="relative">
            <Button size="sm" variant="secondary" onClick={() => setColMenuOpen((v) => !v)}>
              <Columns3 className="h-3.5 w-3.5 text-[var(--mandali-gold)]" /> Columns
            </Button>
            {colMenuOpen && (
              <div className="absolute right-0 z-30 mt-1.5 w-48 space-y-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 shadow-xl">
                {TOGGLEABLE_COLS.map((c) => {
                  const col = table.getColumn(c.id);
                  if (!col) return null;
                  const checked = visibleCols?.[c.id] !== false;
                  return (
                    <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-[var(--bg-elevated)]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={col.getToggleVisibilityHandler()}
                        className="accent-[var(--mandali-gold)]"
                      />
                      {c.label}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] text-[10px] uppercase text-[var(--text-secondary)] bg-[var(--bg-elevated)]/25">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => {
                    const sortable = header.column.getCanSort();
                    return (
                      <th
                        key={header.id}
                        onClick={sortable ? header.column.getToggleSortingHandler() : undefined}
                        className={`p-3 whitespace-nowrap ${sortable ? 'cursor-pointer select-none hover:text-[var(--text-primary)]' : ''}`}
                      >
                        <span className="inline-flex items-center gap-1">
                          <table.FlexRender header={header} />
                          {sortable && <ArrowUpDown className="w-3 h-3 opacity-50" />}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {groupedRows.map((grp) => (
                <React.Fragment key={grp.label || 'all'}>
                  {grp.label && (
                    <tr className="bg-[var(--bg-elevated)]/50">
                      <td colSpan={table.getVisibleLeafColumns().length} className="px-3 py-1.5 text-[11px] font-semibold text-[var(--mandali-gold-ink)]">
                        {grp.label} ({grp.rows.length})
                      </td>
                    </tr>
                  )}
                  {grp.rows.map((row) => {
                    const t = row.original;
                    const isExp = expandedIds.includes(t.id);
                    const chk = parseChecklist(t.checklist_json);
                    return (
                      <React.Fragment key={row.id}>
                        <tr className={`hover:bg-[var(--bg-elevated)]/35 ${isExp ? 'bg-[var(--bg-elevated)]/25' : ''}`}>
                          {row.getVisibleCells().map((cell) => (
                            <td key={cell.id} className="p-3 align-middle">
                              <table.FlexRender cell={cell} />
                            </td>
                          ))}
                        </tr>
                        {isExp && (
                          <tr className="bg-black/35">
                            <td colSpan={table.getVisibleLeafColumns().length} className="px-4 py-3.5">
                              <InteractiveSubtaskChecklist
                                checklist={chk}
                                headerTitle={`${t.title} — Execution Steps`}
                                currentTaskStatus={t.status}
                                onChange={(next) => {
                                  void onInlineUpdate(t.id, { checklist_json: JSON.stringify(next) });
                                }}
                                onMarkTaskCompleted={() => {
                                  void onInlineUpdate(t.id, { status: 'Completed' });
                                  toast.success(`"${t.title}" marked Completed!`);
                                }}
                              />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};
