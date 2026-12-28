import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import {
  BarChart3,
  CalendarDays,
  CalendarPlus,
  CheckSquare,
  ChevronDown,
  Cloud,
  Download,
  FileSpreadsheet,
  Kanban,
  List,
  Mail,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ApiEnvelope, useProjectWorkspace } from '@/lib/googleWorkspace';
import {
  AudioTrackItem,
  ModuleId,
  ProductionTaskItem,
  ProductionTelemetry,
  Project,
  SceneItem,
  ShootBlockItem,
  ShotItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, SectionHeader, Select, Textarea } from '@/components/ui/primitives';
import { GlassTabRail } from '@/components/ui/GlassTabRail';
import {
  buildStudioTelemetryCards,
  StudioWarpCarousel,
} from '@/components/ui/StudioWarpCarousel';
import { EmptyState } from '@/components/shared/StudioChrome';
import { ExpandableTabs } from '@/components/ui/ExpandableTabs';
import { TearOffCalendar } from '@/components/ui/TearOffCalendar';
import { ProductionCalendarView } from './ProductionCalendarView';
import {
  GapScanModal,
  ShootBlockDrawer,
  TaskInspectorDrawer,
} from './ProductionInspectorDrawers';
import { ProductionKanbanView } from './ProductionKanbanView';
import { ProductionListView } from './ProductionListView';
import { ProductionProgressView } from './ProductionProgressView';
import {
  ALL_DEPARTMENTS,
  CHECKLIST_PACK_OPTIONS,
  formatDueBadge,
  TASK_PRIORITIES,
} from './productionUtils';

interface Props {
  project: Project | null;
  onNavigate?: (mod: ModuleId) => void;
  onGoProjects: () => void;
}

export const ProductionView: React.FC<Props> = ({ project, onNavigate, onGoProjects }) => {
  const [tasks, setTasks] = useState<ProductionTaskItem[]>([]);
  const [shootBlocks, setShootBlocks] = useState<ShootBlockItem[]>([]);
  const [telemetry, setTelemetry] = useState<ProductionTelemetry | null>(null);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [shots, setShots] = useState<ShotItem[]>([]);
  const [locations, setLocations] = useState<WorldItem[]>([]);
  const [audioTracks, setAudioTracks] = useState<AudioTrackItem[]>([]);

  const [viewMode, setViewMode] = useState<'kanban' | 'list' | 'calendar' | 'progress'>('kanban');
  const [telemetryView, setTelemetryView] = useState<'ring' | 'kpi'>(() => {
    try {
      const saved = localStorage.getItem('mm_prod_telemetry_view');
      return saved === 'kpi' ? 'kpi' : 'ring';
    } catch {
      return 'ring';
    }
  });
  const setTelemetryMode = (next: 'ring' | 'kpi') => {
    setTelemetryView(next);
    try {
      localStorage.setItem('mm_prod_telemetry_view', next);
    } catch {
      // ignore
    }
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [gearOnly, setGearOnly] = useState(false);
  const [sceneFilter, setSceneFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [editingTask, setEditingTask] = useState<Partial<ProductionTaskItem> | null>(null);
  const [editingBlock, setEditingBlock] = useState<Partial<ShootBlockItem> | null>(null);
  const [gapScanOpen, setGapScanOpen] = useState(false);

  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const [packMenuOpen, setPackMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [syncingTasks, setSyncingTasks] = useState(false);

  const [emailModal, setEmailModal] = useState<{
    to: string;
    subject: string;
    notes: string;
    shoot_block_id?: string;
    confirmed: boolean;
  } | null>(null);

  const { workspace, reload: reloadWorkspace } = useProjectWorkspace(project?.id);

  const loadAll = useCallback(async () => {
    if (!project) return;
    const [tList, bList, tel, scList, shList, wList, aList] = await Promise.all([
      apiFetch<ProductionTaskItem[]>(`/api/projects/${project.id}/tasks`),
      apiFetch<ShootBlockItem[]>(`/api/production/${project.id}/shoot-blocks`),
      apiFetch<ProductionTelemetry>(`/api/production/${project.id}/telemetry`),
      apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
      apiFetch<ShotItem[]>(`/api/projects/${project.id}/shots`),
      apiFetch<WorldItem[]>(`/api/projects/${project.id}/world`).catch(() => [] as WorldItem[]),
      apiFetch<AudioTrackItem[]>(`/api/projects/${project.id}/audio`).catch(() => [] as AudioTrackItem[]),
    ]);
    setTasks(tList);
    setShootBlocks(bList);
    setTelemetry(tel);
    setScenes(scList);
    setShots(shList);
    setLocations(wList);
    setAudioTracks(aList);
  }, [project]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const fuse = useMemo(
    () =>
      new Fuse(tasks, {
        keys: [
          { name: 'title', weight: 0.45 },
          { name: 'department', weight: 0.2 },
          { name: 'description', weight: 0.15 },
          { name: 'assignee_name', weight: 0.1 },
          { name: 'linked_entity_label', weight: 0.1 },
        ],
        threshold: 0.36,
      }),
    [tasks]
  );

  const assignees = useMemo(
    () => Array.from(new Set(tasks.map((t) => t.assignee_name).filter(Boolean))),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    let base = searchQuery.trim() ? fuse.search(searchQuery.trim()).map((r) => r.item) : tasks;
    if (deptFilter) base = base.filter((t) => t.department === deptFilter);
    if (priorityFilter) base = base.filter((t) => t.priority === priorityFilter);
    if (assigneeFilter) base = base.filter((t) => t.assignee_name === assigneeFilter);
    if (gearOnly) base = base.filter((t) => t.is_gear_or_prop);
    if (sceneFilter) base = base.filter((t) => t.scene_id === sceneFilter || t.linked_entity_id === sceneFilter);
    if (overdueOnly) {
      base = base.filter((t) => {
        const due = formatDueBadge(t.due_date, t.status);
        return Boolean(due?.isOverdue);
      });
    }
    return base;
  }, [assigneeFilter, deptFilter, fuse, gearOnly, overdueOnly, priorityFilter, sceneFilter, searchQuery, tasks]);

  const isFiltered = Boolean(
    searchQuery.trim() || deptFilter || priorityFilter || assigneeFilter || overdueOnly || gearOnly || sceneFilter
  );

  const clearFilters = () => {
    setSearchQuery('');
    setDeptFilter('');
    setPriorityFilter('');
    setAssigneeFilter('');
    setOverdueOnly(false);
    setGearOnly(false);
    setSceneFilter('');
  };

  if (!project) {
    return (
      <EmptyState
        icon={<CheckSquare className="w-5 h-5" />}
        title="No Active Project Selected"
        description="Open a project slate to coordinate departments, shoot days, call sheets, and gear checklists."
        action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
      />
    );
  }

  const doneCount = tasks.filter((t) => t.status === 'Completed').length;
  const pct = tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0;

  const handleToggleComplete = async (t: ProductionTaskItem) => {
    const prevStatus = t.status;
    const nextStatus = prevStatus === 'Completed' ? 'Not started' : 'Completed';
    setTasks((cur) => cur.map((x) => (x.id === t.id ? { ...x, status: nextStatus } : x)));
    await apiFetch(`/api/tasks/${t.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    loadAll();
    toast.success(nextStatus === 'Completed' ? `Completed '${t.title}'` : `Reopened '${t.title}'`, {
      action: {
        label: 'Undo',
        onClick: async () => {
          await apiFetch(`/api/tasks/${t.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: prevStatus }),
          });
          loadAll();
        },
      },
    });
  };

  const handleQuickCreateInColumn = async (status: string, title: string) => {
    await apiFetch(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      body: JSON.stringify({
        title,
        status,
        department: deptFilter || 'Direction',
        priority: priorityFilter || 'Medium',
      }),
    });
    toast.success(`Added '${title}' to ${status}`);
    loadAll();
  };

  const handleKanbanReorder = async (orderedIds: string[], movedTaskId?: string, newStatus?: string) => {
    const prev = tasks;
    const map = new Map(tasks.map((t) => [t.id, t]));
    const next: ProductionTaskItem[] = [];
    for (const id of orderedIds) {
      const item = map.get(id);
      if (item) {
        next.push(id === movedTaskId && newStatus ? { ...item, status: newStatus } : item);
      }
    }
    setTasks(next);
    try {
      await apiFetch(`/api/production/${project.id}/tasks/reorder`, {
        method: 'POST',
        body: JSON.stringify({
          task_ids: orderedIds,
          moved_task_id: movedTaskId,
          status: newStatus,
        }),
      });
      loadAll();
    } catch {
      setTasks(prev);
      toast.error('Failed to reorder task — reverted');
    }
  };

  const handleDeleteTask = async (task: ProductionTaskItem) => {
    await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
    setSelectedIds((cur) => cur.filter((id) => id !== task.id));
    loadAll();
    toast.success(`Deleted '${task.title}'`, {
      action: {
        label: 'Undo',
        onClick: async () => {
          await apiFetch(`/api/projects/${project.id}/tasks`, {
            method: 'POST',
            body: JSON.stringify({
              title: task.title,
              description: task.description,
              department: task.department,
              priority: task.priority,
              status: task.status,
              due_date: task.due_date,
              assignee_name: task.assignee_name,
              checklist_json: task.checklist_json,
              estimated_cost: task.estimated_cost,
              actual_cost: task.actual_cost,
              is_gear_or_prop: task.is_gear_or_prop,
              linked_entity_type: task.linked_entity_type,
              linked_entity_id: task.linked_entity_id,
              linked_entity_label: task.linked_entity_label,
            }),
          });
          loadAll();
        },
      },
    });
  };

  const handleDuplicateTask = async (t: Partial<ProductionTaskItem>) => {
    await apiFetch(`/api/projects/${project.id}/tasks`, {
      method: 'POST',
      body: JSON.stringify({
        title: `${t.title || 'Task'} (Copy)`,
        description: t.description || '',
        department: t.department || 'Direction',
        priority: t.priority || 'Medium',
        status: 'Not started',
        due_date: t.due_date || '',
        assignee_name: t.assignee_name || 'Creator',
        checklist_json: t.checklist_json || '[]',
        estimated_cost: t.estimated_cost ?? null,
        is_gear_or_prop: t.is_gear_or_prop ?? false,
      }),
    });
    toast.success('Task duplicated');
    setEditingTask(null);
    loadAll();
  };

  const handleSyncTasks = async (preferRemote = false) => {
    setSyncMenuOpen(false);
    if (!workspace?.connected) {
      toast.info('Google account offline / local-only. Connect in Settings -> Google Workspace.');
      return;
    }
    setSyncingTasks(true);
    try {
      const res = await apiFetch<
        ApiEnvelope<{
          pushed_new: number;
          pulled_updates: number;
          imported_from_google: number;
          task_list_title: string;
        }>
      >(`/api/google/projects/${project.id}/tasks/sync`, {
        method: 'POST',
        body: JSON.stringify({ prefer_remote: preferRemote }),
      });
      if (!res.ok || !res.data) {
        toast.error(res.error || 'Google Tasks sync failed.');
        return;
      }
      toast.success(
        `Synced '${res.data.task_list_title}': +${res.data.pushed_new} pushed, ${res.data.pulled_updates} updated`
      );
      await loadAll();
      reloadWorkspace();
    } finally {
      setSyncingTasks(false);
    }
  };

  const handleSyncTaskToCalendar = async (t: ProductionTaskItem) => {
    if (!workspace?.connected) {
      toast.info('Offline / Google Calendar not linked. Connect in Settings -> Google Workspace.');
      return;
    }
    const day = t.due_date || t.start_date || new Date().toISOString().slice(0, 10);
    const res = await apiFetch<ApiEnvelope<{ action: string }>>(
      `/api/google/projects/${project.id}/calendar/upsert`,
      {
        method: 'POST',
        body: JSON.stringify({
          local_entity_id: `task:${t.id}`,
          summary: `[${t.department}] ${t.title}`,
          start_iso: day,
          end_iso: day,
          description: t.description || `Priority: ${t.priority} | Status: ${t.status}`,
        }),
      }
    );
    if (!res.ok || !res.data) {
      toast.error(res.error || 'Failed to sync task to Google Calendar.');
      return;
    }
    toast.success(`Google Calendar event ${res.data.action}`);
    reloadWorkspace();
  };

  const handleSyncBlockCalendar = async (blockId: string) => {
    const res = await apiFetch<{ ok: boolean; offline?: boolean; error?: string; data?: { action?: string } }>(
      `/api/production/${project.id}/shoot-blocks/${blockId}/sync-calendar`,
      { method: 'POST' }
    );
    if (res.ok) {
      toast.success(`Shoot Day ${res.data?.action || 'synced'} on Google Calendar`);
      loadAll();
      reloadWorkspace();
    } else {
      toast.info(res.error || 'Google Calendar offline / not connected');
    }
  };

  const handleApplyPack = async (packKey: string) => {
    setPackMenuOpen(false);
    const res = await apiFetch<{ created_count: number; skipped_count: number; pack_label: string }>(
      `/api/production/${project.id}/apply-checklist-pack`,
      { method: 'POST', body: JSON.stringify({ pack_key: packKey }) }
    );
    if (res.created_count > 0) {
      toast.success(`Applied ${res.pack_label} (+${res.created_count} tasks)`);
    } else {
      toast.info(`${res.pack_label} tasks already exist (${res.skipped_count} skipped)`);
    }
    loadAll();
  };

  return (
    <div className="space-y-4">
      <SectionHeader
        eyebrow="Milestone 7 • Production Operations"
        title={`Production Manager — ${project.title}`}
        subtitle="Coordinate departments, schedule shoot days, track INR budget, and generate offline call sheets."
        actions={
          <div className="flex flex-wrap items-center gap-2 relative">
            {/* Collapsed Google Tasks & Calendar Sync Pill */}
            <div className="relative" data-testid="production-google-sync-bar">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSyncMenuOpen((v) => !v);
                  setPackMenuOpen(false);
                  setExportMenuOpen(false);
                }}
                data-testid="google-tasks-cal-pill"
              >
                <Cloud className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                <span>
                  Google Tasks &amp; Cal:{' '}
                  {workspace?.tasks_list
                    ? 'Synced'
                    : workspace?.connected
                    ? 'Connected'
                    : 'Local-Only'}
                </span>
                <ChevronDown className="w-3 h-3" />
              </Button>
              {syncMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-72 z-40 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-2 space-y-1.5 text-xs">
                  <div className="px-2 py-1 border-b border-[var(--border-subtle)] flex items-center justify-between">
                    <span className="font-semibold">Workspace Sync</span>
                    <Badge tone={workspace?.connected ? 'green' : 'muted'}>
                      {workspace?.connected ? 'Online' : 'Offline / Local'}
                    </Badge>
                  </div>
                  <button
                    type="button"
                    disabled={syncingTasks}
                    onClick={() => handleSyncTasks(false)}
                    data-testid="tasks-sync-push-btn"
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-[var(--mandali-gold)] ${syncingTasks ? 'animate-spin' : ''}`} />
                    Sync 2-Way (Push Priority)
                  </button>
                  <button
                    type="button"
                    disabled={syncingTasks}
                    onClick={() => handleSyncTasks(true)}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Pull Google Updates
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSyncMenuOpen(false);
                      setEditingBlock({
                        title: `${project.title} — Shoot Day`,
                        shoot_date: new Date().toISOString().slice(0, 10),
                        call_time: '08:00',
                        wrap_time: '18:00',
                      });
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                  >
                    <CalendarPlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Schedule Shoot Day
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSyncMenuOpen(false);
                      setEmailModal({
                        to: '',
                        subject: `Call Sheet & Prep Update: ${project.title}`,
                        notes: '',
                        shoot_block_id: shootBlocks[0]?.id,
                        confirmed: false,
                      });
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Draft Crew Email (Confirmed)
                  </button>
                </div>
              )}
            </div>

            <ExpandableTabs
              activeIndex={['kanban', 'list', 'calendar', 'progress'].indexOf(viewMode)}
              onChange={(idx) => {
                if (idx === null) return;
                const modes: Array<'kanban' | 'list' | 'calendar' | 'progress'> = [
                  'kanban',
                  'list',
                  'calendar',
                  'progress',
                ];
                if (modes[idx]) setViewMode(modes[idx]);
              }}
              tabs={[
                { title: 'Kanban', icon: Kanban },
                { title: 'List', icon: List },
                { title: 'Calendar', icon: CalendarDays },
                { title: 'Progress', icon: BarChart3 },
              ]}
            />

            {/* Templates / Scan Gaps */}
            <div className="relative">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setPackMenuOpen((v) => !v);
                  setSyncMenuOpen(false);
                  setExportMenuOpen(false);
                }}
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Templates / Gaps <ChevronDown className="w-3 h-3" />
              </Button>
              {packMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-72 z-40 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 space-y-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setPackMenuOpen(false);
                      setGapScanOpen(true);
                    }}
                    className="w-full text-left px-2.5 py-2 rounded bg-[var(--mandali-gold)]/15 hover:bg-[var(--mandali-gold)]/25 text-[var(--mandali-gold-ink)] font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Scan Slate Gaps (Scenes/Shots/Audio)
                  </button>
                  <div className="border-t border-[var(--border-subtle)] pt-1 text-[10px] uppercase text-[var(--text-muted)] px-2 py-0.5">
                    Starter Checklist Packs
                  </div>
                  {CHECKLIST_PACK_OPTIONS.map((pk) => (
                    <button
                      key={pk.key}
                      type="button"
                      onClick={() => handleApplyPack(pk.key)}
                      className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] cursor-pointer"
                    >
                      {pk.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Export Dropdown */}
            <div className="relative">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setExportMenuOpen((v) => !v);
                  setPackMenuOpen(false);
                  setSyncMenuOpen(false);
                }}
              >
                <Download className="w-3.5 h-3.5" /> Export <ChevronDown className="w-3 h-3" />
              </Button>
              {exportMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-56 z-40 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 space-y-1 text-xs">
                  <a
                    href={`/api/production/${project.id}/export?format=call_sheet_html`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setExportMenuOpen(false)}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2"
                  >
                    <Printer className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Print Call Sheet PDF
                  </a>
                  <a
                    href={`/api/production/${project.id}/export?format=ics&download=true`}
                    onClick={() => setExportMenuOpen(false)}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2"
                  >
                    <CalendarDays className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Download .ics Calendar
                  </a>
                  <a
                    href={`/api/production/${project.id}/export?format=csv&download=true`}
                    onClick={() => setExportMenuOpen(false)}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Download Tasks CSV
                  </a>
                </div>
              )}
            </div>

            <Button
              size="sm"
              variant="primary"
              onClick={() =>
                setEditingTask({
                  title: '',
                  department: deptFilter || 'Direction',
                  priority: 'Medium',
                  status: 'Not started',
                  assignee_name: 'Creator',
                })
              }
            >
              <Plus className="w-3.5 h-3.5" /> Add Task
            </Button>
          </div>
        }
      />

      {/* Cinema Production Telemetry (3D Ring | Compact KPI Toggle) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <span className="text-[10px] font-mono-time uppercase tracking-[0.14em] text-[var(--mandali-gold-ink)] font-semibold">
            Cinema Production Telemetry
          </span>
          <GlassTabRail
            layoutId="prod-telemetry-switch"
            size="sm"
            activeId={telemetryView}
            onChange={(id) => setTelemetryMode(id as 'ring' | 'kpi')}
            items={[
              { id: 'ring', label: '3D Ring', testId: 'prod-telemetry-ring-btn' },
              { id: 'kpi', label: 'Compact KPI', testId: 'prod-telemetry-kpi-btn' },
            ]}
          />
        </div>

        {telemetryView === 'ring' ? (
          <StudioWarpCarousel
            cards={buildStudioTelemetryCards({
              readinessPct: pct,
              scenes: scenes.length,
              shots: shots.length,
              audioOrBeats: audioTracks.length,
              slateName: project.title,
            })}
            onCardClick={(i) => {
              if (!onNavigate) return;
              const routes: ModuleId[] = ['production', 'screenplay', 'shot-list', 'audio-studio'];
              if (routes[i] && routes[i] !== 'production') onNavigate(routes[i]);
              else setViewMode('progress');
            }}
            className="rounded-2xl border border-border/40"
            style={{ maxHeight: 420 }}
          />
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              {
                label: 'Total Tasks',
                value: tasks.length,
                sub: `${doneCount} completed`,
                accent: 'var(--mandali-gold)',
              },
              {
                label: 'Completion',
                value: `${pct}%`,
                sub: `${tasks.length - doneCount} remaining`,
                accent: pct >= 75 ? 'var(--status-success)' : 'var(--mandali-gold)',
              },
              {
                label: 'Overdue Alerts',
                value: tasks.filter((t) => Boolean(formatDueBadge(t.due_date, t.status)?.isOverdue)).length,
                sub: 'Needs attention',
                accent: 'var(--status-danger)',
              },
              {
                label: 'Shoot Blocks',
                value: shootBlocks.length,
                sub: `${Math.max(0, (telemetry?.gear_total ?? 0) - (telemetry?.gear_ready ?? 0))} gear pending`,
                accent: 'var(--mandali-gold-ink)',
              },
            ].map((kpi) => (
              <Panel key={kpi.label} className="p-3.5 flex flex-col justify-between gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    {kpi.label}
                  </span>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: kpi.accent }} />
                </div>
                <div className="text-2xl font-bold font-mono-time text-[var(--text-primary)] leading-none tabular-nums">
                  {kpi.value}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] truncate">{kpi.sub}</div>
              </Panel>
            ))}
          </div>
        )}
      </div>

      {/* Search + Compact Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tasks, crew..."
              className="w-full h-8 pl-8 pr-2.5 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--mandali-gold)] font-telugu"
            />
          </div>
          <div className="w-40">
            <Select className="h-8 text-xs" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)}>
              <option value="">All Departments</option>
              {ALL_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </Select>
          </div>
          <div className="w-32">
            <Select className="h-8 text-xs" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
              <option value="">All Priority</option>
              {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          </div>
          {assignees.length > 1 && (
            <div className="w-32">
              <Select className="h-8 text-xs" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
                <option value="">All Crew</option>
                {assignees.map((a) => <option key={a} value={a}>{a}</option>)}
              </Select>
            </div>
          )}
          {scenes.length > 0 && (
            <div className="w-36">
              <Select className="h-8 text-xs" value={sceneFilter} onChange={(e) => setSceneFilter(e.target.value)}>
                <option value="">All Scenes</option>
                {scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>Sc {sc.scene_number}: {sc.scene_title || sc.slugline}</option>
                ))}
              </Select>
            </div>
          )}
          <button
            type="button"
            onClick={() => setOverdueOnly((v) => !v)}
            className={`px-2.5 h-8 rounded-[5px] border text-xs cursor-pointer ${
              overdueOnly
                ? 'border-[var(--status-danger)] bg-[var(--status-danger)]/15 text-[var(--status-danger)]'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            Overdue
          </button>
          <button
            type="button"
            onClick={() => setGearOnly((v) => !v)}
            className={`px-2.5 h-8 rounded-[5px] border text-xs inline-flex items-center gap-1 cursor-pointer ${
              gearOnly
                ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold)]/15 text-[var(--mandali-gold-ink)]'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <Package className="w-3 h-3" /> Gear
          </button>
          {isFiltered && (
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              Clear ({filteredTasks.length}/{tasks.length})
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <span>
            <strong className="text-[var(--text-primary)]">{doneCount} / {tasks.length}</strong> tasks •{' '}
            <strong className="text-[var(--mandali-gold-ink)]">{pct}%</strong>
          </span>
          {telemetry && telemetry.overdue_count > 0 && (
            <Badge tone="red">{telemetry.overdue_count} overdue</Badge>
          )}
        </div>
      </div>

      {/* Main View Canvas */}
      <AnimatePresence mode="wait">
        <motion.div
          key={viewMode}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
        >
          {viewMode === 'kanban' && (
            <ProductionKanbanView
              tasks={filteredTasks}
              allTasks={tasks}
              isFiltered={isFiltered}
              onMoveOrReorder={handleKanbanReorder}
              onQuickCreate={handleQuickCreateInColumn}
              onToggleComplete={handleToggleComplete}
              onOpenTask={(t) => setEditingTask(t)}
              onDeleteTask={handleDeleteTask}
              onNavigate={onNavigate}
            />
          )}

          {viewMode === 'list' && (
            <ProductionListView
              tasks={filteredTasks}
              selectedIds={selectedIds}
              onToggleSelect={(id) =>
                setSelectedIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
              }
              onToggleSelectAll={(ids) =>
                setSelectedIds((cur) => (cur.length === ids.length ? [] : ids))
              }
              onClearSelection={() => setSelectedIds([])}
              onToggleComplete={handleToggleComplete}
              onInlineUpdate={async (taskId, patch) => {
                await apiFetch(`/api/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify(patch) });
                loadAll();
              }}
              onBulkUpdate={async (patch) => {
                const res = await apiFetch<{ updated_count: number }>(
                  `/api/production/${project.id}/tasks/bulk`,
                  { method: 'PATCH', body: JSON.stringify({ task_ids: selectedIds, ...patch }) }
                );
                toast.success(`Updated ${res.updated_count} task(s)`);
                setSelectedIds([]);
                loadAll();
              }}
              onBulkDelete={async () => {
                await Promise.all(selectedIds.map((id) => apiFetch(`/api/tasks/${id}`, { method: 'DELETE' })));
                toast.success(`Deleted ${selectedIds.length} task(s)`);
                setSelectedIds([]);
                loadAll();
              }}
              onSyncCalendar={handleSyncTaskToCalendar}
              onEditTask={(t) => setEditingTask(t)}
              onDeleteTask={handleDeleteTask}
              onNavigate={onNavigate}
            />
          )}

          {viewMode === 'calendar' && (
            <div className="space-y-4">
              <TearOffCalendar projectId={project.id} accent="#C41E3A" />
              <ProductionCalendarView
              projectId={project.id}
              tasks={filteredTasks}
              shootBlocks={shootBlocks}
              onScheduleTaskDate={async (taskId, dateStr, startIso, endIso, allDay) => {
                await apiFetch(`/api/tasks/${taskId}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    due_date: dateStr,
                    scheduled_start_iso: startIso || '',
                    scheduled_end_iso: endIso || '',
                    is_all_day: allDay ?? true,
                  }),
                });
                toast.success(`Scheduled task for ${dateStr}`);
                loadAll();
              }}
              onUpdateShootBlockTiming={async (blockId, dateStr, callTime, wrapTime) => {
                await apiFetch(`/api/production/${project.id}/shoot-blocks/${blockId}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    shoot_date: dateStr,
                    ...(callTime ? { call_time: callTime } : {}),
                    ...(wrapTime ? { wrap_time: wrapTime } : {}),
                  }),
                });
                toast.success(`Rescheduled Shoot Day to ${dateStr}`);
                loadAll();
              }}
              onOpenTask={(t) => setEditingTask(t)}
              onOpenShootBlock={(b) => setEditingBlock(b)}
              onNewShootBlockAt={(dateStr) =>
                setEditingBlock({
                  title: `Shoot Day ${shootBlocks.length + 1}`,
                  shoot_date: dateStr,
                  call_time: '08:00',
                  wrap_time: '18:00',
                })
              }
              onNewTaskAt={(dateStr) =>
                setEditingTask({
                  title: '',
                  department: deptFilter || 'Direction',
                  priority: 'Medium',
                  status: 'Not started',
                  due_date: dateStr,
                  assignee_name: 'Creator',
                })
              }
              onSyncBlockCalendar={handleSyncBlockCalendar}
            />
            </div>
          )}

          {viewMode === 'progress' && (
            <ProductionProgressView
              telemetry={telemetry}
              onFilterDepartment={(dept) => {
                setDeptFilter(dept);
                setViewMode('kanban');
              }}
              onJumpToTask={(taskId) => {
                const found = tasks.find((t) => t.id === taskId);
                if (found) setEditingTask(found);
              }}
            />
          )}
        </motion.div>
      </AnimatePresence>

      {/* Task Inspector Slide-Over Drawer */}
      {editingTask && (
        <TaskInspectorDrawer
          project={project}
          task={editingTask}
          scenes={scenes}
          shots={shots}
          locations={locations}
          audioTracks={audioTracks}
          onClose={() => setEditingTask(null)}
          onSaved={loadAll}
          onDuplicate={handleDuplicateTask}
          onDelete={async (taskId) => {
            const found = tasks.find((x) => x.id === taskId);
            setEditingTask(null);
            if (found) await handleDeleteTask(found);
          }}
          onSyncCalendar={handleSyncTaskToCalendar}
        />
      )}

      {/* Shoot-Day Block Drawer */}
      {editingBlock && (
        <ShootBlockDrawer
          project={project}
          block={editingBlock}
          scenes={scenes}
          shots={shots}
          locations={locations}
          onClose={() => setEditingBlock(null)}
          onSaved={loadAll}
          onDelete={async (blockId) => {
            await apiFetch(`/api/production/${project.id}/shoot-blocks/${blockId}`, { method: 'DELETE' });
            toast.success('Shoot Day deleted');
            setEditingBlock(null);
            loadAll();
          }}
          onSyncCalendar={handleSyncBlockCalendar}
          onDraftEmail={async (blockId) => {
            setEditingBlock(null);
            setEmailModal({
              to: '',
              subject: `Call Sheet: ${project.title}`,
              notes: '',
              shoot_block_id: blockId,
              confirmed: false,
            });
          }}
        />
      )}

      {/* Slate Gap Scan Modal */}
      {gapScanOpen && (
        <GapScanModal
          project={project}
          onClose={() => setGapScanOpen(false)}
          onInserted={loadAll}
        />
      )}

      {/* Confirmed Gmail Draft Modal */}
      {emailModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <Panel className="w-full max-w-md p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-sm font-semibold">Draft Crew Call-Sheet Email</h3>
              <button type="button" onClick={() => setEmailModal(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div>
              <FieldLabel>Recipient Email(s)</FieldLabel>
              <Input
                value={emailModal.to}
                onChange={(e) => setEmailModal((m) => (m ? { ...m, to: e.target.value } : null))}
                placeholder="dop@crew.com, sound@crew.com"
              />
            </div>
            <div>
              <FieldLabel>Subject</FieldLabel>
              <Input
                value={emailModal.subject}
                onChange={(e) => setEmailModal((m) => (m ? { ...m, subject: e.target.value } : null))}
              />
            </div>
            <div>
              <FieldLabel>Extra Crew Notes</FieldLabel>
              <Textarea
                rows={3}
                value={emailModal.notes}
                onChange={(e) => setEmailModal((m) => (m ? { ...m, notes: e.target.value } : null))}
              />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={emailModal.confirmed}
                onChange={(e) => setEmailModal((m) => (m ? { ...m, confirmed: e.target.checked } : null))}
                className="accent-[var(--mandali-gold)]"
              />
              <span>Confirm creating Gmail draft (never auto-sends without review)</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="secondary" onClick={() => setEmailModal(null)}>Cancel</Button>
              <Button
                size="sm"
                variant="gold"
                disabled={!emailModal.confirmed}
                onClick={async () => {
                  const res = await apiFetch<{ ok: boolean; error?: string }>(
                    `/api/production/${project.id}/draft-call-sheet-email`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        to: emailModal.to,
                        subject: emailModal.subject,
                        notes: emailModal.notes,
                        shoot_block_id: emailModal.shoot_block_id,
                      }),
                    }
                  );
                  if (res.ok) {
                    toast.success('Gmail draft created cleanly');
                    setEmailModal(null);
                  } else {
                    toast.info(res.error || 'Gmail offline / not connected');
                  }
                }}
              >
                Create Gmail Draft
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
