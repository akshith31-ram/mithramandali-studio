import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TooltipContentProps } from 'recharts';
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  IndianRupee,
  PackageCheck,
  PauseCircle,
} from 'lucide-react';
import { ProductionTaskItem, ProductionTelemetry } from '@/lib/types';
import { Badge, Panel } from '@/components/ui/primitives';
import { toast } from 'sonner';
import { parseChecklist, STATUS_COLORS } from './productionUtils';
import { InteractiveSubtaskChecklist } from './InteractiveSubtaskChecklist';

interface Props {
  telemetry: ProductionTelemetry | null;
  tasks?: ProductionTaskItem[];
  onInlineUpdate?: (taskId: string, patch: Partial<ProductionTaskItem>) => Promise<void>;
  onFilterDepartment: (dept: string) => void;
  onJumpToTask: (taskId: string) => void;
}

const DeptTooltip = ({ active, payload, label }: TooltipContentProps) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-xs shadow-xl space-y-1">
      <div className="font-semibold text-[var(--text-primary)]">{label}</div>
      {payload.map((entry, idx) => (
        <div key={idx} className="flex items-center justify-between gap-4 text-[11px]">
          <span style={{ color: entry.color }}>{entry.name}:</span>
          <strong className="tabular-nums">{entry.value}</strong>
        </div>
      ))}
    </div>
  );
};

const StatusTooltip = ({ active, payload }: TooltipContentProps) => {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  return (
    <div className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs shadow-xl">
      <span>{item.name}: </span>
      <strong className="tabular-nums">{item.value}</strong>
    </div>
  );
};

export const ProductionProgressView: React.FC<Props> = ({
  telemetry,
  tasks = [],
  onInlineUpdate,
  onFilterDepartment,
  onJumpToTask,
}) => {
  const tasksWithSubtasks = React.useMemo(
    () => tasks.filter((t) => parseChecklist(t.checklist_json).length > 0),
    [tasks]
  );
  if (!telemetry) {
    return (
      <Panel className="p-8 text-center text-xs text-[var(--text-muted)]">
        Loading production telemetry...
      </Panel>
    );
  }

  const nonZeroStatuses = telemetry.status_counts.filter((s) => s.count > 0);
  const donutData = nonZeroStatuses.length
    ? nonZeroStatuses
    : [{ status: 'No Tasks', count: 1 }];

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <Panel className="p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Overall Completion</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {telemetry.completion_pct}%
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {telemetry.completed_tasks} / {telemetry.total_tasks} tasks · {telemetry.checklist_pct}% subtasks
          </div>
        </Panel>

        <Panel className="p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Overdue / Due Soon</span>
            <AlertTriangle className={`w-4 h-4 ${telemetry.overdue_count > 0 ? 'text-[var(--status-danger)]' : 'text-[var(--mandali-gold)]'}`} />
          </div>
          <div className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {telemetry.overdue_count} <span className="text-sm font-normal text-[var(--text-muted)]">/ {telemetry.due_soon_count} soon</span>
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Next 7 days watch</div>
        </Panel>

        <Panel className="p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Blocked (On Hold)</span>
            <PauseCircle className="w-4 h-4 text-[var(--status-danger)]" />
          </div>
          <div className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {telemetry.blocked_count}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">Requires director unblock</div>
        </Panel>

        <Panel className="p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Gear &amp; Props Ready</span>
            <PackageCheck className="w-4 h-4 text-[var(--mandali-gold)]" />
          </div>
          <div className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {telemetry.gear_ready} / {telemetry.gear_total}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {telemetry.shoot_blocks_count} shoot day(s) · {telemetry.shoot_coverage_pct}% shots
          </div>
        </Panel>

        <Panel className="p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Budget (INR)</span>
            <IndianRupee className="w-4 h-4 text-[var(--mandali-gold)]" />
          </div>
          <div className="text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            ₹{Math.round(telemetry.budget_actual_inr).toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            Est. ₹{Math.round(telemetry.budget_estimated_inr).toLocaleString('en-IN')} planned
          </div>
        </Panel>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-4">
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Department Readiness (Click bar to filter Kanban/List)</h3>
            <Badge tone="gold">{telemetry.department_breakdown.length} active</Badge>
          </div>
          {telemetry.department_breakdown.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-[var(--text-muted)]">
              Add tasks across departments to visualize readiness.
            </div>
          ) : (
            <div className="h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={telemetry.department_breakdown}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 20, bottom: 4 }}
                  onClick={(state) => {
                    const lbl = state?.activeLabel;
                    if (typeof lbl === 'string' && lbl) onFilterDepartment(lbl);
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" />
                  <XAxis type="number" allowDecimals={false} tick={{ fill: '#9AA0AA', fontSize: 11 }} />
                  <YAxis dataKey="department" type="category" width={112} tick={{ fill: '#E4E7ED', fontSize: 11 }} />
                  <Tooltip content={(p) => <DeptTooltip {...p} />} />
                  <Bar dataKey="completed" name="Completed" stackId="a" fill="#3EA373" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="remaining" name="Remaining" stackId="a" fill="#D1A75A" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Status Distribution</h3>
            <Badge tone="muted">{telemetry.total_tasks} total</Badge>
          </div>
          <div className="h-56 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={donutData}
                  dataKey="count"
                  nameKey="status"
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={78}
                  paddingAngle={2}
                >
                  {donutData.map((entry) => (
                    <Cell
                      key={entry.status}
                      fill={STATUS_COLORS[entry.status] || '#3F4656'}
                    />
                  ))}
                </Pie>
                <Tooltip content={(p) => <StatusTooltip {...p} />} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap justify-center gap-2 text-[11px]">
            {telemetry.status_counts.map((s) => (
              <span key={s.status} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[s.status] || '#94A3B8' }} />
                {s.status}: <strong className="text-[var(--text-primary)]">{s.count}</strong>
              </span>
            ))}
          </div>
        </Panel>
      </div>

      {/* Bottlenecks & Department Breakdown Table */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-4">
        <Panel className="overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] text-xs font-semibold">
            Department &amp; Budget Summary
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] text-[10px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="p-2.5">Department</th>
                  <th className="p-2.5">Done</th>
                  <th className="p-2.5">In Progress</th>
                  <th className="p-2.5">On Hold</th>
                  <th className="p-2.5">Est. ₹</th>
                  <th className="p-2.5">Actual ₹</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {telemetry.department_breakdown.map((d) => (
                  <tr
                    key={d.department}
                    onClick={() => onFilterDepartment(d.department)}
                    className="hover:bg-[var(--bg-elevated)]/40 cursor-pointer"
                  >
                    <td className="p-2.5 font-medium">{d.department}</td>
                    <td className="p-2.5 tabular-nums">{d.completed}/{d.total} ({d.completion_pct}%)</td>
                    <td className="p-2.5 tabular-nums">{d.in_progress}</td>
                    <td className="p-2.5 tabular-nums text-[var(--status-danger)]">{d.on_hold}</td>
                    <td className="p-2.5 font-mono">₹{Math.round(d.estimated_cost)}</td>
                    <td className="p-2.5 font-mono">₹{Math.round(d.actual_cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold flex items-center gap-1.5">
              <Clapperboard className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
              Unscheduled High/Urgent Tasks
            </h3>
            <Badge tone={telemetry.unscheduled_critical_tasks.length ? 'red' : 'green'}>
              {telemetry.unscheduled_critical_tasks.length}
            </Badge>
          </div>
          {telemetry.unscheduled_critical_tasks.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-4">
              All High/Urgent tasks have scheduled due dates.
            </p>
          ) : (
            <div className="space-y-1.5">
              {telemetry.unscheduled_critical_tasks.map((ut) => (
                <button
                  key={ut.id}
                  type="button"
                  onClick={() => onJumpToTask(ut.id)}
                  className="w-full text-left p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-xs flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate font-medium font-telugu">{ut.title}</span>
                  <Badge tone="red">{ut.priority}</Badge>
                </button>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* Live Interactive Execution Steps across tasks */}
      {tasksWithSubtasks.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Live Execution Checklists ({tasksWithSubtasks.length})
            </h3>
            <span className="text-[11px] text-[var(--text-muted)]">
              Check off, drag-reorder, split, or copy steps right here
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3">
            {tasksWithSubtasks.map((t) => (
              <InteractiveSubtaskChecklist
                key={t.id}
                checklist={parseChecklist(t.checklist_json)}
                headerTitle={t.title}
                currentTaskStatus={t.status}
                onChange={(next) => {
                  if (onInlineUpdate) {
                    void onInlineUpdate(t.id, { checklist_json: JSON.stringify(next) });
                  }
                }}
                onMarkTaskCompleted={() => {
                  if (onInlineUpdate) {
                    void onInlineUpdate(t.id, { status: 'Completed' });
                    toast.success(`"${t.title}" marked Completed!`);
                  }
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
