import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowDown,
  ArrowUp,
  CalendarPlus,
  Check,
  Copy,
  Download,
  Mail,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import {
  AudioTrackItem,
  ProductionTaskItem,
  Project,
  SceneItem,
  ShootBlockItem,
  ShotItem,
  TaskChecklistItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import {
  ALL_DEPARTMENTS,
  GapSuggestion,
  parseChecklist,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from './productionUtils';

const taskSchema = z.object({
  title: z.string().trim().min(1, 'Task title is required').max(200),
  department: z.string().min(1),
  status: z.string().min(1),
  priority: z.string().min(1),
  assignee_name: z.string().default('Creator'),
  due_date: z.string().default(''),
  scheduled_start_iso: z.string().default(''),
  scheduled_end_iso: z.string().default(''),
  is_all_day: z.boolean().default(true),
  is_gear_or_prop: z.boolean().default(false),
  estimated_cost: z.string().default(''),
  actual_cost: z.string().default(''),
  description: z.string().default(''),
  linked_entity_key: z.string().default(''),
});

interface TaskDrawerProps {
  project: Project;
  task: Partial<ProductionTaskItem>;
  scenes: SceneItem[];
  shots: ShotItem[];
  locations: WorldItem[];
  audioTracks: AudioTrackItem[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDuplicate: (task: Partial<ProductionTaskItem>) => Promise<void>;
  onDelete: (taskId: string) => Promise<void>;
  onSyncCalendar: (task: ProductionTaskItem) => Promise<void>;
}

export const TaskInspectorDrawer: React.FC<TaskDrawerProps> = ({
  project,
  task,
  scenes,
  shots,
  locations,
  audioTracks,
  onClose,
  onSaved,
  onDuplicate,
  onDelete,
  onSyncCalendar,
}) => {
  const initialEntityKey =
    task.linked_entity_type && task.linked_entity_id
      ? `${task.linked_entity_type}:${task.linked_entity_id}`
      : task.shot_id
      ? `shot:${task.shot_id}`
      : task.scene_id
      ? `scene:${task.scene_id}`
      : '';

  const form = useForm({
    resolver: zodResolver(taskSchema),
    mode: 'onTouched',
    defaultValues: {
      title: task.title || '',
      department: task.department || 'Direction',
      status: task.status || 'Not started',
      priority: task.priority || 'Medium',
      assignee_name: task.assignee_name || 'Creator',
      due_date: task.due_date || '',
      scheduled_start_iso: task.scheduled_start_iso || '',
      scheduled_end_iso: task.scheduled_end_iso || '',
      is_all_day: task.is_all_day ?? true,
      is_gear_or_prop: task.is_gear_or_prop ?? false,
      estimated_cost: task.estimated_cost != null ? String(task.estimated_cost) : '',
      actual_cost: task.actual_cost != null ? String(task.actual_cost) : '',
      description: task.description || '',
      linked_entity_key: initialEntityKey,
    },
  });

  const [checklist, setChecklist] = useState<TaskChecklistItem[]>(() =>
    parseChecklist(task.checklist_json)
  );
  const [newSubtask, setNewSubtask] = useState('');
  const [saving, setSaving] = useState(false);

  const resolveEntityMeta = (key: string) => {
    if (!key) return { type: null, id: null, label: '', scene_id: null, shot_id: null };
    const [type, id] = key.split(':');
    if (type === 'scene') {
      const sc = scenes.find((s) => s.id === id);
      return {
        type: 'scene',
        id,
        label: sc ? `Sc ${sc.scene_number} · ${sc.scene_title || sc.slugline}` : 'Scene',
        scene_id: id,
        shot_id: null,
      };
    }
    if (type === 'shot') {
      const sh = shots.find((s) => s.id === id);
      return {
        type: 'shot',
        id,
        label: sh ? `Shot ${sh.shot_code || sh.shot_number}: ${sh.title}` : 'Shot',
        scene_id: sh?.scene_id ?? null,
        shot_id: id,
      };
    }
    if (type === 'location') {
      const loc = locations.find((l) => l.id === id);
      return {
        type: 'location',
        id,
        label: loc ? `Loc: ${loc.name}` : 'Location',
        scene_id: null,
        shot_id: null,
      };
    }
    if (type === 'audio_track') {
      const tr = audioTracks.find((a) => a.id === id);
      return {
        type: 'audio_track',
        id,
        label: tr ? `Audio: ${tr.title}` : 'Audio Studio',
        scene_id: null,
        shot_id: null,
      };
    }
    return { type: null, id: null, label: '', scene_id: null, shot_id: null };
  };

  const onSubmit = form.handleSubmit(async (vals) => {
    setSaving(true);
    try {
      const ent = resolveEntityMeta(vals.linked_entity_key);
      const body = {
        title: vals.title,
        department: vals.department,
        status: vals.status,
        priority: vals.priority,
        assignee_name: vals.assignee_name,
        due_date: vals.due_date,
        scheduled_start_iso: vals.scheduled_start_iso,
        scheduled_end_iso: vals.scheduled_end_iso,
        is_all_day: vals.is_all_day,
        is_gear_or_prop: vals.is_gear_or_prop,
        estimated_cost: vals.estimated_cost.trim() ? Number(vals.estimated_cost) : null,
        actual_cost: vals.actual_cost.trim() ? Number(vals.actual_cost) : null,
        description: vals.description,
        checklist_json: JSON.stringify(checklist),
        linked_entity_type: ent.type,
        linked_entity_id: ent.id,
        linked_entity_label: ent.label,
        scene_id: ent.scene_id,
        shot_id: ent.shot_id,
      };

      if (task.id) {
        await apiFetch(`/api/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        toast.success('Task updated');
      } else {
        await apiFetch(`/api/projects/${project.id}/tasks`, { method: 'POST', body: JSON.stringify(body) });
        toast.success('Task created');
      }
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save task');
    } finally {
      setSaving(false);
    }
  });

  const addSubtaskItem = () => {
    const txt = newSubtask.trim();
    if (!txt) return;
    setChecklist((prev) => [...prev, { id: `chk_${Date.now()}`, text: txt, done: false }]);
    setNewSubtask('');
  };

  const moveChecklist = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= checklist.length) return;
    const copy = [...checklist];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setChecklist(copy);
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex justify-end">
      <Panel className="w-full max-w-lg h-full rounded-none border-l border-[var(--border-strong)] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-elevated)]/50">
          <div className="flex items-center gap-2">
            <Badge tone="gold">{task.id ? 'Inspect Task' : 'New Task'}</Badge>
            <span className="text-sm font-semibold truncate">{task.title || 'Production Task'}</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          <div>
            <FieldLabel>Task Title</FieldLabel>
            <Input {...form.register('title')} className="font-telugu" />
            {form.formState.errors.title && (
              <p className="text-[11px] text-[var(--status-danger)] mt-1">{form.formState.errors.title.message}</p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <FieldLabel>Department</FieldLabel>
              <Select {...form.register('department')}>
                {ALL_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </Select>
            </div>
            <div>
              <FieldLabel>Status</FieldLabel>
              <Select {...form.register('status')}>
                {TASK_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            </div>
            <div>
              <FieldLabel>Priority</FieldLabel>
              <Select {...form.register('priority')}>
                {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <FieldLabel>Assignee</FieldLabel>
              <Input {...form.register('assignee_name')} />
            </div>
            <div>
              <FieldLabel>Due Date</FieldLabel>
              <Input type="date" {...form.register('due_date')} />
            </div>
          </div>

          <div>
            <FieldLabel>Link Studio Entity (Scene, Shot, Location, Audio)</FieldLabel>
            <Select {...form.register('linked_entity_key')}>
              <option value="">None (Standalone task)</option>
              {scenes.length > 0 && (
                <optgroup label="Screenplay Scenes">
                  {scenes.map((sc) => (
                    <option key={`scene:${sc.id}`} value={`scene:${sc.id}`}>
                      Sc {sc.scene_number}: {sc.scene_title || sc.slugline}
                    </option>
                  ))}
                </optgroup>
              )}
              {shots.length > 0 && (
                <optgroup label="Shot List">
                  {shots.map((sh) => (
                    <option key={`shot:${sh.id}`} value={`shot:${sh.id}`}>
                      Shot {sh.shot_code || sh.shot_number}: {sh.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {locations.length > 0 && (
                <optgroup label="Story Lab Locations / Props">
                  {locations.map((loc) => (
                    <option key={`location:${loc.id}`} value={`location:${loc.id}`}>
                      {loc.item_type}: {loc.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {audioTracks.length > 0 && (
                <optgroup label="Audio Studio">
                  {audioTracks.map((tr) => (
                    <option key={`audio_track:${tr.id}`} value={`audio_track:${tr.id}`}>
                      Audio: {tr.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </div>

          {/* Interactive Subtask Checklist */}
          <div className="p-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2">
            <div className="flex items-center justify-between">
              <FieldLabel>Subtask Checklist ({checklist.filter((c) => c.done).length}/{checklist.length})</FieldLabel>
            </div>
            <div className="space-y-1.5">
              {checklist.map((item, idx) => (
                <div key={item.id} className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setChecklist((prev) => prev.map((c, i) => (i === idx ? { ...c, done: !c.done } : c)))
                    }
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                      item.done ? 'bg-emerald-500 border-emerald-500 text-[#0c1015]' : 'border-[var(--border-strong)]'
                    }`}
                  >
                    {item.done && <Check className="w-3 h-3 stroke-[2.5]" />}
                  </button>
                  <span className={`flex-1 font-telugu ${item.done ? 'line-through text-[var(--text-muted)]' : ''}`}>
                    {item.text}
                  </span>
                  <button type="button" onClick={() => moveChecklist(idx, -1)} className="p-0.5 text-[var(--text-muted)] cursor-pointer"><ArrowUp className="w-3 h-3" /></button>
                  <button type="button" onClick={() => moveChecklist(idx, 1)} className="p-0.5 text-[var(--text-muted)] cursor-pointer"><ArrowDown className="w-3 h-3" /></button>
                  <button
                    type="button"
                    onClick={() => setChecklist((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex gap-1.5">
              <Input
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addSubtaskItem();
                  }
                }}
                placeholder="Add checklist step..."
                className="h-8 text-xs font-telugu"
              />
              <Button type="button" size="sm" variant="secondary" onClick={addSubtaskItem}>
                <Plus className="w-3.5 h-3.5" /> Add
              </Button>
            </div>
          </div>

          {/* Gear / Budget */}
          <div className="grid grid-cols-3 gap-2.5 items-end">
            <label className="flex items-center gap-2 h-9 px-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] cursor-pointer">
              <input type="checkbox" {...form.register('is_gear_or_prop')} className="accent-[var(--mandali-gold)]" />
              <span>Gear / Prop Kit</span>
            </label>
            <div>
              <FieldLabel>Est. Cost (INR)</FieldLabel>
              <Input type="number" min={0} placeholder="500" {...form.register('estimated_cost')} />
            </div>
            <div>
              <FieldLabel>Actual Cost (INR)</FieldLabel>
              <Input type="number" min={0} placeholder="0" {...form.register('actual_cost')} />
            </div>
          </div>

          <div>
            <FieldLabel>Notes (EN / Tenglish / తెలుగు)</FieldLabel>
            <Textarea rows={3} {...form.register('description')} className="font-telugu" />
          </div>

          {task.id && (
            <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <Button type="button" size="sm" variant="secondary" onClick={() => onSyncCalendar(task as ProductionTaskItem)}>
                <CalendarPlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Sync Google Calendar
              </Button>
              <a
                href={`/api/production/${project.id}/export?format=ics&download=true`}
                className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-[5px] border border-[var(--border-subtle)] text-xs hover:border-[var(--mandali-gold)]"
              >
                <Download className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> .ics
              </a>
              <Button type="button" size="sm" variant="ghost" onClick={() => onDuplicate(task)}>
                <Copy className="w-3.5 h-3.5" /> Duplicate
              </Button>
              <Button type="button" size="sm" variant="danger" onClick={() => onDelete(task.id!)}>
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </Button>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Saving...' : 'Save Task'}</Button>
          </div>
        </form>
      </Panel>
    </div>,
    document.body
  );
};

interface ShootBlockDrawerProps {
  project: Project;
  block: Partial<ShootBlockItem>;
  scenes: SceneItem[];
  shots: ShotItem[];
  locations: WorldItem[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDelete: (blockId: string) => Promise<void>;
  onSyncCalendar: (blockId: string) => Promise<void>;
  onDraftEmail: (blockId: string) => Promise<void>;
}

export const ShootBlockDrawer: React.FC<ShootBlockDrawerProps> = ({
  project,
  block,
  scenes,
  shots,
  locations,
  onClose,
  onSaved,
  onDelete,
  onSyncCalendar,
  onDraftEmail,
}) => {
  const [title, setTitle] = useState(block.title || 'Shoot Day 1');
  const [shootDate, setShootDate] = useState(block.shoot_date || new Date().toISOString().slice(0, 10));
  const [callTime, setCallTime] = useState(block.call_time || '08:00');
  const [wrapTime, setWrapTime] = useState(block.wrap_time || '18:00');
  const [locationId, setLocationId] = useState(block.location_id || '');
  const [locationLabel, setLocationLabel] = useState(block.location_label || '');
  const [crewNotes, setCrewNotes] = useState(block.crew_notes || '');
  const [weatherPlan, setWeatherPlan] = useState(block.weather_or_backup_plan || '');
  const [sceneIds, setSceneIds] = useState<string[]>(() => {
    try {
      const a = JSON.parse(block.linked_scene_ids_json || '[]');
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  });
  const [shotIds, setShotIds] = useState<string[]>(() => {
    try {
      const a = JSON.parse(block.linked_shot_ids_json || '[]');
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  });
  const [saving, setSaving] = useState(false);

  const toggleId = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    setList((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const body = {
        title: title.trim(),
        shoot_date: shootDate,
        call_time: callTime,
        wrap_time: wrapTime,
        location_id: locationId || null,
        location_label: locationLabel,
        linked_scene_ids_json: JSON.stringify(sceneIds),
        linked_shot_ids_json: JSON.stringify(shotIds),
        crew_notes: crewNotes,
        weather_or_backup_plan: weatherPlan,
      };
      if (block.id) {
        await apiFetch(`/api/production/${project.id}/shoot-blocks/${block.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        toast.success('Shoot Day updated');
      } else {
        await apiFetch(`/api/production/${project.id}/shoot-blocks`, {
          method: 'POST',
          body: JSON.stringify(body),
        });
        toast.success('Shoot Day scheduled');
      }
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save Shoot Day');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <Panel className="w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Badge tone="gold">{block.id ? 'Shoot Day Block' : 'Schedule Shoot Day'}</Badge>
            <span className="text-sm font-semibold">{title}</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>

        <form onSubmit={handleSave} className="p-5 overflow-y-auto space-y-3.5 text-xs">
          <div>
            <FieldLabel>Shoot Day Title</FieldLabel>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <FieldLabel>Shoot Date</FieldLabel>
              <Input type="date" value={shootDate} onChange={(e) => setShootDate(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Call Time</FieldLabel>
              <Input type="time" value={callTime} onChange={(e) => setCallTime(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Wrap Time</FieldLabel>
              <Input type="time" value={wrapTime} onChange={(e) => setWrapTime(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <FieldLabel>Story Lab Location</FieldLabel>
              <Select
                value={locationId}
                onChange={(e) => {
                  const id = e.target.value;
                  setLocationId(id);
                  const found = locations.find((l) => l.id === id);
                  if (found) setLocationLabel(found.name);
                }}
              >
                <option value="">Custom Location</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </div>
            <div>
              <FieldLabel>Location Address / Label</FieldLabel>
              <Input value={locationLabel} onChange={(e) => setLocationLabel(e.target.value)} placeholder="Hostel Corridor 2nd Floor" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5">
              <FieldLabel>Scheduled Scenes ({sceneIds.length})</FieldLabel>
              <div className="max-h-32 overflow-y-auto space-y-1">
                {scenes.map((sc) => (
                  <label key={sc.id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sceneIds.includes(sc.id)}
                      onChange={() => toggleId(sceneIds, setSceneIds, sc.id)}
                      className="accent-[var(--mandali-gold)]"
                    />
                    <span className="truncate">Sc {sc.scene_number}: {sc.scene_title || sc.slugline}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5">
              <FieldLabel>Scheduled Shots ({shotIds.length})</FieldLabel>
              <div className="max-h-32 overflow-y-auto space-y-1">
                {shots.map((sh) => (
                  <label key={sh.id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shotIds.includes(sh.id)}
                      onChange={() => toggleId(shotIds, setShotIds, sh.id)}
                      className="accent-[var(--mandali-gold)]"
                    />
                    <span className="truncate">{sh.shot_code || sh.shot_number}: {sh.title}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div>
            <FieldLabel>Crew &amp; Safety Notes</FieldLabel>
            <Textarea rows={2} value={crewNotes} onChange={(e) => setCrewNotes(e.target.value)} className="font-telugu" />
          </div>
          <div>
            <FieldLabel>Weather / Backup Plan</FieldLabel>
            <Input value={weatherPlan} onChange={(e) => setWeatherPlan(e.target.value)} placeholder="Move to Hostel Room 302 if rain" />
          </div>

          {block.id && (
            <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <a
                href={`/api/production/${project.id}/export?format=call_sheet_html&shoot_block_id=${encodeURIComponent(block.id)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 h-7 rounded-[5px] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)]"
              >
                <Printer className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Print Call Sheet
              </a>
              <Button type="button" size="sm" variant="secondary" onClick={() => onSyncCalendar(block.id!)}>
                <CalendarPlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Sync Google Calendar
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => onDraftEmail(block.id!)}>
                <Mail className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Draft Crew Email
              </Button>
              <Button type="button" size="sm" variant="danger" onClick={() => onDelete(block.id!)}>
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </Button>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Saving...' : 'Save Shoot Day'}</Button>
          </div>
        </form>
      </Panel>
    </div>,
    document.body
  );
};

interface GapScanModalProps {
  project: Project;
  onClose: () => void;
  onInserted: () => Promise<void>;
}

export const GapScanModal: React.FC<GapScanModalProps> = ({ project, onClose, onInserted }) => {
  const [loading, setLoading] = useState(true);
  const [suggestions, setSuggestions] = useState<GapSuggestion[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [inserting, setInserting] = useState(false);

  useEffect(() => {
    apiFetch<{ suggestions: GapSuggestion[] }>(`/api/production/${project.id}/scan-slate-gaps`)
      .then((res) => {
        setSuggestions(res.suggestions);
        setSelected(res.suggestions.map((s) => s.key));
      })
      .finally(() => setLoading(false));
  }, [project.id]);

  const handleInsert = async () => {
    const items = suggestions.filter((s) => selected.includes(s.key));
    if (!items.length) return;
    setInserting(true);
    try {
      const res = await apiFetch<{ created_count: number }>(`/api/production/${project.id}/scan-slate-gaps`, {
        method: 'POST',
        body: JSON.stringify({ items }),
      });
      toast.success(`Added ${res.created_count} prep task(s) from Slate Gap Scan`);
      await onInserted();
      onClose();
    } finally {
      setInserting(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <Panel className="w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h3 className="text-sm font-semibold">Slate Gap Scan — Suggested Prep Tasks</h3>
          <button type="button" onClick={onClose} className="cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 overflow-y-auto space-y-2 text-xs">
          {loading ? (
            <p className="py-8 text-center text-[var(--text-muted)]">Scanning Scenes, Shots, World Items &amp; Audio Studio...</p>
          ) : suggestions.length === 0 ? (
            <p className="py-8 text-center text-[var(--text-muted)]">No missing prep gaps found across your slate!</p>
          ) : (
            suggestions.map((s) => (
              <label key={s.key} className="flex items-start gap-2.5 p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={selected.includes(s.key)}
                  onChange={() =>
                    setSelected((prev) => (prev.includes(s.key) ? prev.filter((k) => k !== s.key) : [...prev, s.key]))
                  }
                  className="mt-0.5 accent-[var(--mandali-gold)]"
                />
                <div className="space-y-1 flex-1">
                  <div className="font-semibold">{s.title}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">{s.reason}</div>
                  <div className="flex gap-1.5">
                    <Badge tone="muted">{s.department}</Badge>
                    <Badge tone="gold">{s.priority}</Badge>
                  </div>
                </div>
              </label>
            ))
          )}
        </div>
        <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onClose}>Close</Button>
          {suggestions.length > 0 && (
            <Button size="sm" variant="gold" disabled={!selected.length || inserting} onClick={handleInsert}>
              Add {selected.length} Selected Task{selected.length === 1 ? '' : 's'}
            </Button>
          )}
        </div>
      </Panel>
    </div>,
    document.body
  );
};
