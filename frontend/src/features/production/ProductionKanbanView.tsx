import React, { useMemo, useState } from 'react';
import { DragDropProvider, useDroppable } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Link2,
  Package,
  Plus,
  Trash2,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleId, ProductionTaskItem } from '@/lib/types';
import { Badge, Button, Input, Panel } from '@/components/ui/primitives';
import { InteractiveSubtaskChecklist } from './InteractiveSubtaskChecklist';
import {
  formatDueBadge,
  getDepartmentColor,
  getLinkedEntityRoute,
  getPriorityTone,
  parseChecklist,
  STATUS_COLORS,
  TASK_STATUSES,
} from './productionUtils';

interface CardProps {
  task: ProductionTaskItem;
  colStatus: string;
  index: number;
  canDrag: boolean;
  onToggleComplete: (task: ProductionTaskItem) => void;
  onInlineUpdate?: (taskId: string, patch: Partial<ProductionTaskItem>) => Promise<void>;
  onOpenTask: (task: ProductionTaskItem) => void;
  onDeleteTask: (task: ProductionTaskItem) => void;
  onNavigate?: (mod: ModuleId) => void;
}

const SortableTaskCard: React.FC<CardProps> = ({
  task,
  colStatus,
  index,
  canDrag,
  onToggleComplete,
  onInlineUpdate,
  onOpenTask,
  onDeleteTask,
  onNavigate,
}) => {
  const [subOpen, setSubOpen] = useState(false);
  const { ref, handleRef, isDragging } = useSortable({
    id: task.id,
    index,
    group: colStatus,
    data: { status: colStatus },
    disabled: !canDrag,
  });

  const isDone = task.status === 'Completed';
  const checklist = useMemo(() => parseChecklist(task.checklist_json), [task.checklist_json]);
  const chkDone = checklist.filter((c) => c.done).length;
  const dueBadge = useMemo(() => formatDueBadge(task.due_date, task.status), [task.due_date, task.status]);
  const linkRoute = getLinkedEntityRoute(task);
  const deptColor = getDepartmentColor(task.department);

  return (
    <div
      ref={ref}
      style={{ opacity: isDragging ? 0.5 : 1 }}
      className="p-2.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] space-y-2 transition-colors"
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={() => onToggleComplete(task)}
          title={isDone ? 'Mark Incomplete' : 'Quick Complete'}
          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer transition ${
            isDone
              ? 'bg-emerald-500 border-emerald-500 text-[#0c1015]'
              : 'border-[var(--border-strong)] hover:border-[var(--mandali-gold)]'
          }`}
        >
          {isDone && <Check className="w-3 h-3 stroke-[2.5]" />}
        </button>

        <button
          type="button"
          onClick={() => onOpenTask(task)}
          className={`flex-1 text-left text-xs font-semibold leading-snug cursor-pointer font-telugu hover:text-[var(--mandali-gold-ink)] ${
            isDone ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
          }`}
        >
          {task.title}
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          {canDrag && (
            <span
              ref={handleRef}
              className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing"
              title="Drag task"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>
          )}
          <button
            type="button"
            onClick={() => onDeleteTask(task)}
            className="p-0.5 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
            title="Delete task"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Department + Priority + Gear + Cost */}
      <div className="flex flex-wrap items-center gap-1">
        <span
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium border border-white/10 bg-[var(--bg-surface)] text-[var(--text-secondary)]"
        >
          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: deptColor }} />
          {task.department}
        </span>
        <Badge tone={getPriorityTone(task.priority)}>{task.priority}</Badge>
        {task.is_gear_or_prop && (
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[10px] text-[var(--mandali-gold-ink)] border border-[var(--border-subtle)]">
            <Package className="w-2.5 h-2.5" /> Gear
          </span>
        )}
        {task.estimated_cost !== null && task.estimated_cost !== undefined && task.estimated_cost > 0 && (
          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[10px] font-mono text-[var(--text-secondary)] border border-[var(--border-subtle)]">
            ₹{Math.round(task.estimated_cost)}
          </span>
        )}
      </div>

      {/* Interactive Expandable Subtasks */}
      {checklist.length > 0 && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setSubOpen((v) => !v)}
            className="w-full space-y-1 cursor-pointer text-left group/sub"
          >
            <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] group-hover/sub:text-[#D4AF37]">
              <span className="inline-flex items-center gap-1">
                {subOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                Subtasks
              </span>
              <span className="tabular-nums font-mono">{chkDone}/{checklist.length}</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${Math.round((chkDone / checklist.length) * 100)}%`,
                  background: chkDone === checklist.length ? '#10B981' : 'var(--mandali-gold)',
                }}
              />
            </div>
          </button>
          {subOpen && (
            <InteractiveSubtaskChecklist
              checklist={checklist}
              compact
              headerTitle="Steps"
              currentTaskStatus={task.status}
              onChange={(next) => {
                if (onInlineUpdate) {
                  void onInlineUpdate(task.id, { checklist_json: JSON.stringify(next) });
                }
              }}
              onMarkTaskCompleted={() => {
                if (onInlineUpdate) {
                  void onInlineUpdate(task.id, { status: 'Completed' });
                  toast.success(`"${task.title}" marked Completed!`);
                }
              }}
            />
          )}
        </div>
      )}

      {/* Footer metadata: Due date, Assignee, Linked entity */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[10px] text-[var(--text-muted)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {dueBadge && (
            <span
              className={`inline-flex items-center gap-1 font-mono ${
                dueBadge.isOverdue
                  ? 'text-[var(--status-danger)] font-semibold'
                  : dueBadge.isSoon
                  ? 'text-[var(--mandali-gold-ink)]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              <CalendarClock className="w-2.5 h-2.5" />
              {dueBadge.label}
            </span>
          )}
          {task.assignee_name && (
            <span className="inline-flex items-center gap-0.5">
              <User className="w-2.5 h-2.5" /> {task.assignee_name}
            </span>
          )}
        </div>

        {(task.linked_entity_label || linkRoute) && (
          <button
            type="button"
            onClick={() => linkRoute && onNavigate?.(linkRoute)}
            className="inline-flex items-center gap-1 text-[var(--mandali-gold-ink)] hover:underline cursor-pointer max-w-[140px] truncate"
            title={task.linked_entity_label || 'Jump to linked module'}
          >
            <Link2 className="w-2.5 h-2.5 shrink-0" />
            <span className="truncate">{task.linked_entity_label || linkRoute}</span>
          </button>
        )}
      </div>
    </div>
  );
};

interface ColumnProps {
  colStatus: string;
  colTasks: ProductionTaskItem[];
  canDrag: boolean;
  onQuickCreate: (status: string, title: string) => Promise<void>;
  onToggleComplete: (task: ProductionTaskItem) => void;
  onInlineUpdate?: (taskId: string, patch: Partial<ProductionTaskItem>) => Promise<void>;
  onOpenTask: (task: ProductionTaskItem) => void;
  onDeleteTask: (task: ProductionTaskItem) => void;
  onNavigate?: (mod: ModuleId) => void;
}

const KanbanColumn: React.FC<ColumnProps> = ({
  colStatus,
  colTasks,
  canDrag,
  onQuickCreate,
  onToggleComplete,
  onInlineUpdate,
  onOpenTask,
  onDeleteTask,
  onNavigate,
}) => {
  const { ref, isDropTarget } = useDroppable({
    id: colStatus,
    data: { status: colStatus },
  });
  const [adding, setAdding] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const dotColor = STATUS_COLORS[colStatus] || '#94A3B8';
  const showWipWarn = colStatus === 'In progress' && colTasks.length > 5;

  const submitDraft = async () => {
    const clean = draftTitle.trim();
    if (!clean) {
      setAdding(false);
      return;
    }
    setDraftTitle('');
    setAdding(false);
    await onQuickCreate(colStatus, clean);
  };

  return (
    <Panel
      className={`p-3 flex flex-col gap-2.5 transition-colors ${
        isDropTarget ? 'ring-2 ring-[var(--mandali-gold)]/70 bg-[var(--bg-elevated)]/40' : ''
      }`}
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: dotColor }} />
          <span className="text-xs font-semibold text-[var(--text-primary)]">{colStatus}</span>
        </div>
        <div className="flex items-center gap-1">
          {showWipWarn && <Badge tone="red">WIP {colTasks.length}</Badge>}
          <Badge tone={colStatus === 'Completed' ? 'green' : 'gold'}>{colTasks.length}</Badge>
        </div>
      </div>

      <div ref={ref} className="space-y-2 min-h-[220px] flex-1">
        {colTasks.length === 0 ? (
          <div className="h-24 rounded border border-dashed border-[var(--border-subtle)] flex items-center justify-center text-[11px] text-[var(--text-muted)]">
            Drop task here
          </div>
        ) : (
          colTasks.map((t, idx) => (
            <SortableTaskCard
              key={t.id}
              task={t}
              colStatus={colStatus}
              index={idx}
              canDrag={canDrag}
              onToggleComplete={onToggleComplete}
              onInlineUpdate={onInlineUpdate}
              onOpenTask={onOpenTask}
              onDeleteTask={onDeleteTask}
              onNavigate={onNavigate}
            />
          ))
        )}
      </div>

      {adding ? (
        <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
          <Input
            autoFocus
            placeholder={`Add task to ${colStatus}...`}
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitDraft();
              } else if (e.key === 'Escape') {
                setAdding(false);
                setDraftTitle('');
              }
            }}
            className="h-8 text-xs font-telugu"
          />
          <div className="flex gap-1.5">
            <Button size="sm" variant="gold" onClick={submitDraft}>Add</Button>
            <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setDraftTitle(''); }}>Cancel</Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="w-full py-1.5 rounded border border-dashed border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center justify-center gap-1 cursor-pointer transition-colors"
        >
          <Plus className="w-3 h-3" /> Add
        </button>
      )}
    </Panel>
  );
};

interface KanbanProps {
  tasks: ProductionTaskItem[];
  allTasks: ProductionTaskItem[];
  isFiltered: boolean;
  onMoveOrReorder: (orderedIds: string[], movedTaskId?: string, newStatus?: string) => Promise<void>;
  onQuickCreate: (status: string, title: string) => Promise<void>;
  onToggleComplete: (task: ProductionTaskItem) => void;
  onInlineUpdate?: (taskId: string, patch: Partial<ProductionTaskItem>) => Promise<void>;
  onOpenTask: (task: ProductionTaskItem) => void;
  onDeleteTask: (task: ProductionTaskItem) => void;
  onNavigate?: (mod: ModuleId) => void;
}

export const ProductionKanbanView: React.FC<KanbanProps> = ({
  tasks,
  allTasks,
  isFiltered,
  onMoveOrReorder,
  onQuickCreate,
  onToggleComplete,
  onInlineUpdate,
  onOpenTask,
  onDeleteTask,
  onNavigate,
}) => {
  const columnsMap = useMemo(() => {
    const map: Record<string, ProductionTaskItem[]> = {};
    for (const s of TASK_STATUSES) map[s] = [];
    for (const t of tasks) {
      const st = TASK_STATUSES.includes(t.status as (typeof TASK_STATUSES)[number]) ? t.status : 'Not started';
      map[st].push(t);
    }
    return map;
  }, [tasks]);

  return (
    <DragDropProvider
      onDragEnd={(event) => {
        if (event.canceled || isFiltered) return;
        const sourceId = String(event.operation.source?.id || '');
        const targetObj = event.operation.target;
        if (!sourceId || !targetObj) return;

        const targetId = String(targetObj.id);
        const sourceTask = allTasks.find((t) => t.id === sourceId);
        if (!sourceTask) return;

        let targetStatus = sourceTask.status;
        if (TASK_STATUSES.includes(targetId as (typeof TASK_STATUSES)[number])) {
          targetStatus = targetId;
        } else {
          const targetTask = allTasks.find((t) => t.id === targetId);
          if (targetTask) targetStatus = targetTask.status;
        }

        const remaining = allTasks.filter((t) => t.id !== sourceId);
        let insertIdx = remaining.length;
        if (!TASK_STATUSES.includes(targetId as (typeof TASK_STATUSES)[number])) {
          const targetPos = remaining.findIndex((t) => t.id === targetId);
          if (targetPos >= 0) insertIdx = targetPos;
        }
        const nextList = [...remaining];
        nextList.splice(insertIdx, 0, { ...sourceTask, status: targetStatus });
        onMoveOrReorder(
          nextList.map((t) => t.id),
          sourceId,
          targetStatus
        );
      }}
    >
      <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3 items-start">
        {TASK_STATUSES.map((colStatus) => (
          <KanbanColumn
            key={colStatus}
            colStatus={colStatus}
            colTasks={columnsMap[colStatus] || []}
            canDrag={!isFiltered}
            onQuickCreate={onQuickCreate}
            onToggleComplete={onToggleComplete}
            onInlineUpdate={onInlineUpdate}
            onOpenTask={onOpenTask}
            onDeleteTask={onDeleteTask}
            onNavigate={onNavigate}
          />
        ))}
      </div>
    </DragDropProvider>
  );
};
