import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDropzone } from 'react-dropzone';
import { toast } from 'sonner';
import {
  Camera,
  CheckCircle2,
  Clapperboard,
  Image as ImageIcon,
  Lightbulb,
  Plus,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch, mediaUrl } from '@/lib/api';
import {
  AudioMarkerItem,
  CharacterItem,
  Project,
  SceneItem,
  ShotItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Select, Textarea } from '@/components/ui/primitives';
import { BlockingDiagramEditor } from './BlockingDiagramEditor';
import {
  ASPECT_RATIOS,
  CAMERA_ANGLE_PRESETS,
  FPS_PRESETS,
  GEAR_PRESETS,
  LENS_PRESETS,
  LIGHTING_MOODS,
  MOVEMENT_PRESETS,
  PRIORITY_OPTIONS,
  safeJsonParseArray,
  SHOT_SIZE_PRESETS,
  SHOT_STATUS_CYCLE,
  ShotTakeEntry,
  SUPPORT_PRESETS,
} from './shotListUtils';

const shotSchema = z.object({
  title: z.string().min(1, 'Shot title is required').max(200),
  shot_code: z.string().min(1, 'Shot code is required').max(40),
  scene_id: z.string().optional().default(''),
  scene_number_label: z.string().default('1'),
  shot_size: z.string().default('Medium shot'),
  camera_angle: z.string().default('Eye-level'),
  camera_movement: z.string().default('Static shot'),
  lens_info: z.string().default('35mm'),
  fps: z.coerce.number().int().min(1).max(240).default(24),
  aspect_ratio: z.string().default('16:9'),
  camera_support: z.string().default('Tripod'),
  start_timestamp: z.string().default('00:00.000'),
  end_timestamp: z.string().default('00:04.000'),
  estimated_duration_sec: z.coerce.number().int().min(1).max(3600).default(4),
  action: z.string().default(''),
  lighting: z.string().default(''),
  lighting_mood: z.string().default('Natural'),
  setup_group: z.string().default(''),
  shoot_day: z.string().default(''),
  vfx_required: z.boolean().default(false),
  vfx_notes: z.string().default(''),
  audio_marker_id: z.string().default(''),
  audio_cue_note: z.string().default(''),
  character_id: z.string().default(''),
  character_name: z.string().default(''),
  location_id: z.string().default(''),
  location_name: z.string().default(''),
  priority: z.string().default('standard'),
  status: z.string().default('Planned'),
  notes: z.string().default(''),
});

type DrawerTab = 'framing' | 'lighting' | 'blocking' | 'takes';

interface ShotInspectorDrawerProps {
  open: boolean;
  project: Project;
  shot: Partial<ShotItem> | null;
  scenes: SceneItem[];
  characters: CharacterItem[];
  locations: WorldItem[];
  markers: AudioMarkerItem[];
  onClose: () => void;
  onSaved: (saved: ShotItem) => Promise<void>;
  onOpenStoryboard: (shotId: string) => Promise<void>;
}

export const ShotInspectorDrawer: React.FC<ShotInspectorDrawerProps> = ({
  open,
  project,
  shot,
  scenes,
  characters,
  locations,
  markers,
  onClose,
  onSaved,
  onOpenStoryboard,
}) => {
  const [tab, setTab] = useState<DrawerTab>('framing');
  const [gearTags, setGearTags] = useState<string[]>([]);
  const [customGear, setCustomGear] = useState('');
  const [takes, setTakes] = useState<ShotTakeEntry[]>([]);
  const [takeNote, setTakeNote] = useState('');
  const [blockingJson, setBlockingJson] = useState('{}');
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const form = useForm({
    resolver: zodResolver(shotSchema),
    mode: 'onTouched',
    defaultValues: {
      title: '',
      shot_code: '1A',
      scene_id: '',
      scene_number_label: '1',
      shot_size: 'Medium shot',
      camera_angle: 'Eye-level',
      camera_movement: 'Static shot',
      lens_info: '35mm',
      fps: 24,
      aspect_ratio: '16:9',
      camera_support: 'Tripod',
      start_timestamp: '00:00.000',
      end_timestamp: '00:04.000',
      estimated_duration_sec: 4,
      action: '',
      lighting: '',
      lighting_mood: 'Natural',
      setup_group: '',
      shoot_day: '',
      vfx_required: false,
      vfx_notes: '',
      audio_marker_id: '',
      audio_cue_note: '',
      character_id: '',
      character_name: '',
      location_id: '',
      location_name: '',
      priority: 'standard',
      status: 'Planned',
      notes: '',
    },
  });

  useEffect(() => {
    if (!open || !shot) return;
    setTab('framing');
    setPendingImage(null);
    setPreviewDataUrl(
      shot.storyboard_thumbnail_url ||
        (shot.reference_image_path ? mediaUrl(project.slug, shot.reference_image_path) : '')
    );
    setGearTags(safeJsonParseArray<string>(shot.gear_tags_json));
    setTakes(safeJsonParseArray<ShotTakeEntry>(shot.takes_json));
    setBlockingJson(shot.blocking_diagram_json || '{}');

    form.reset({
      title: shot.title || '',
      shot_code: shot.shot_code || shot.shot_number || '1A',
      scene_id: shot.scene_id || '',
      scene_number_label: shot.scene_number_label || '1',
      shot_size: shot.shot_size || 'Medium shot',
      camera_angle: shot.camera_angle || 'Eye-level',
      camera_movement: shot.camera_movement || 'Static shot',
      lens_info: shot.lens_info || '35mm',
      fps: shot.fps || 24,
      aspect_ratio: shot.aspect_ratio || project.aspect_ratio || '16:9',
      camera_support: shot.camera_support || 'Tripod',
      start_timestamp: shot.start_timestamp || '00:00.000',
      end_timestamp: shot.end_timestamp || '00:04.000',
      estimated_duration_sec: shot.estimated_duration_sec || 4,
      action: shot.action || shot.description || '',
      lighting: shot.lighting || '',
      lighting_mood: shot.lighting_mood || 'Natural',
      setup_group: shot.setup_group || '',
      shoot_day: shot.shoot_day || '',
      vfx_required: Boolean(shot.vfx_required || shot.vfx),
      vfx_notes: shot.vfx_notes || shot.vfx || '',
      audio_marker_id: shot.audio_marker_id || '',
      audio_cue_note: shot.audio_cue_note || shot.audio_cue || '',
      character_id: shot.character_id || '',
      character_name: shot.character_name || '',
      location_id: shot.location_id || '',
      location_name: shot.location_name || '',
      priority: shot.priority || 'standard',
      status: shot.status || 'Planned',
      notes: shot.notes || '',
    });
  }, [open, shot, project.slug, project.aspect_ratio]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    multiple: false,
    accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'] },
    onDrop: async (files) => {
      const f = files[0];
      if (!f) return;
      if (shot?.id) {
        const fd = new FormData();
        fd.append('file', f);
        try {
          const updated = await apiFetch<ShotItem>(
            `/api/shots/${project.id}/shots/${shot.id}/reference-image`,
            { method: 'POST', body: fd }
          );
          setPreviewDataUrl(
            updated.storyboard_thumbnail_url || mediaUrl(project.slug, updated.reference_image_path)
          );
          toast.success('Uploaded shot reference image.');
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Reference image upload failed.');
        }
      } else {
        setPendingImage(f);
        setPreviewDataUrl(URL.createObjectURL(f));
      }
    },
  });

  if (!open || !shot) return null;

  const watchShotSize = form.watch('shot_size');
  const watchLens = form.watch('lens_info');
  const watchFps = form.watch('fps');
  const watchVfx = form.watch('vfx_required');

  const logTake = (status: 'ok' | 'ng' | 'circle') => {
    const next: ShotTakeEntry = {
      take_num: takes.length + 1,
      status,
      notes: takeNote.trim(),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    };
    setTakes((prev) => [...prev, next]);
    setTakeNote('');
    toast.success(`Logged Take ${next.take_num} (${status === 'circle' ? '★ Circle' : status.toUpperCase()})`);
  };

  const onSubmit = form.handleSubmit(async (vals) => {
    setSaving(true);
    try {
      const payload = {
        ...vals,
        scene_id: vals.scene_id || null,
        audio_marker_id: vals.audio_marker_id || null,
        character_id: vals.character_id || null,
        location_id: vals.location_id || null,
        shot_number: vals.shot_code,
        vfx: vals.vfx_notes,
        audio_cue: vals.audio_cue_note,
        gear_tags_json: JSON.stringify(gearTags),
        takes_json: JSON.stringify(takes),
        blocking_diagram_json: blockingJson,
      };

      let saved: ShotItem;
      if (shot.id) {
        saved = await apiFetch<ShotItem>(`/api/shots/${shot.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        saved = await apiFetch<ShotItem>(`/api/projects/${project.id}/shots`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (pendingImage) {
          const fd = new FormData();
          fd.append('file', pendingImage);
          saved = await apiFetch<ShotItem>(
            `/api/shots/${project.id}/shots/${saved.id}/reference-image`,
            { method: 'POST', body: fd }
          );
        }
      }
      toast.success(shot.id ? `Updated Shot ${saved.shot_code || saved.shot_number}` : `Added Shot ${saved.shot_code || saved.shot_number}`);
      await onSaved(saved);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save shot.');
    } finally {
      setSaving(false);
    }
  });

  return createPortal(
    <div className="fixed inset-0 z-[120] flex justify-end bg-black/75 backdrop-blur-sm">
      <div
        data-testid="shot-inspector-drawer"
        className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-[5px] bg-[var(--mithra-red-soft)] text-[var(--mithra-red)]">
              <Camera className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {shot.id ? `Edit Shot ${shot.shot_code || shot.shot_number}` : 'New Cinematography Shot'}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Scene-linked framing, lighting, VFX plates, overhead blocking &amp; on-set takes
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {shot.id && (
              <Button type="button" size="sm" variant="secondary" onClick={() => onOpenStoryboard(shot.id!)}>
                <Clapperboard className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
                Storyboard
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              aria-label="Close shot drawer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Drawer Tabs */}
        <div className="flex gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-5 py-2">
          {(
            [
              ['framing', 'Framing & Camera'],
              ['lighting', 'Lighting, VFX & Audio'],
              ['blocking', 'Visual Ref & Blocking'],
              ['takes', `Takes (${takes.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === key
                  ? 'bg-[var(--mandali-gold)] text-[#111216]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Form Body */}
        <form onSubmit={onSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'framing' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <FieldLabel>Shot Code *</FieldLabel>
                  <Input {...form.register('shot_code')} placeholder="1A" className="font-mono" />
                </div>
                <div className="sm:col-span-2">
                  <FieldLabel>Shot Title *</FieldLabel>
                  <Input {...form.register('title')} placeholder="e.g. Hostel Desk Close-up" />
                  {form.formState.errors.title && (
                    <p className="mt-1 text-[10px] text-[var(--status-danger)]">
                      {form.formState.errors.title.message}
                    </p>
                  )}
                </div>
                <div>
                  <FieldLabel>Scene Link</FieldLabel>
                  <Select
                    {...form.register('scene_id')}
                    onChange={(e) => {
                      form.setValue('scene_id', e.target.value);
                      const sc = scenes.find((s) => s.id === e.target.value);
                      if (sc) form.setValue('scene_number_label', String(sc.scene_number));
                    }}
                  >
                    <option value="">Unlinked</option>
                    {scenes.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        Sc {sc.scene_number}: {sc.scene_title || sc.slugline}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div>
                <FieldLabel>Shot Size Chips</FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {SHOT_SIZE_PRESETS.map((sz) => {
                    const curSz = (watchShotSize || '').trim();
                    const active =
                      curSz.toLowerCase() === sz.label.toLowerCase() ||
                      curSz.toUpperCase() === sz.code;
                    return (
                      <button
                        key={sz.code}
                        type="button"
                        onClick={() => form.setValue('shot_size', sz.label)}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-[var(--mandali-gold)] text-[#111216]'
                            : 'border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                        title={sz.label}
                      >
                        {sz.code} · {sz.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <FieldLabel>Camera Angle</FieldLabel>
                  <Select {...form.register('camera_angle')}>
                    {CAMERA_ANGLE_PRESETS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>Movement</FieldLabel>
                  <Select {...form.register('camera_movement')}>
                    {MOVEMENT_PRESETS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>Camera Support</FieldLabel>
                  <Select {...form.register('camera_support')}>
                    {SUPPORT_PRESETS.map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>Focal Length</FieldLabel>
                  <div className="mb-1.5 flex flex-wrap gap-1">
                    {LENS_PRESETS.map((l) => (
                      <button
                        key={l}
                        type="button"
                        onClick={() => form.setValue('lens_info', l)}
                        className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                          watchLens === l
                            ? 'bg-[var(--mithra-red)] text-white'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                  <Input {...form.register('lens_info')} placeholder="e.g. 35mm Anamorphic" />
                </div>

                <div>
                  <FieldLabel>Frame Rate (FPS) &amp; Aspect</FieldLabel>
                  <div className="mb-1.5 flex flex-wrap gap-1">
                    {FPS_PRESETS.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => form.setValue('fps', f)}
                        className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                          Number(watchFps) === f
                            ? 'bg-[var(--mandali-gold)] text-[#111216]'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {f}fps
                      </button>
                    ))}
                  </div>
                  <Select {...form.register('aspect_ratio')}>
                    {ASPECT_RATIOS.map((ar) => (
                      <option key={ar} value={ar}>
                        {ar}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <FieldLabel>Start TC</FieldLabel>
                  <Input {...form.register('start_timestamp')} className="font-mono" />
                </div>
                <div>
                  <FieldLabel>End TC</FieldLabel>
                  <Input {...form.register('end_timestamp')} className="font-mono" />
                </div>
                <div>
                  <FieldLabel>Est. Duration (s)</FieldLabel>
                  <Input type="number" min={1} {...form.register('estimated_duration_sec')} className="font-mono" />
                </div>
              </div>

              <div>
                <FieldLabel>Action &amp; Dialogue Beat (English / Tenglish / తెలుగు)</FieldLabel>
                <Textarea
                  rows={3}
                  {...form.register('action')}
                  placeholder="Describe character movement, expression, camera beat..."
                  className="font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif]"
                />
              </div>
            </div>
          )}

          {tab === 'lighting' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>Lighting Mood</FieldLabel>
                  <Select {...form.register('lighting_mood')}>
                    {LIGHTING_MOODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>Lighting Setup Notes</FieldLabel>
                  <Input
                    {...form.register('lighting')}
                    placeholder="e.g. Practical desk lamp + red alarm bounce"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>Setup Group (Shooting Efficiency)</FieldLabel>
                  <Input {...form.register('setup_group')} placeholder="Setup A - Desk Key" />
                </div>
                <div>
                  <FieldLabel>Shoot Day</FieldLabel>
                  <Input {...form.register('shoot_day')} placeholder="Day 1" />
                </div>
              </div>

              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(watchVfx)}
                    onChange={(e) => form.setValue('vfx_required', e.target.checked)}
                    className="accent-[var(--mandali-gold)]"
                  />
                  <Sparkles className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
                  <span>VFX / 3D Plate Required</span>
                </label>
                <Input
                  {...form.register('vfx_notes')}
                  placeholder="Green screen plate / phone screen comp / sparks overlay..."
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>Audio Studio Marker Link</FieldLabel>
                  <Select {...form.register('audio_marker_id')}>
                    <option value="">None</option>
                    {markers.map((mk) => (
                      <option key={mk.id} value={mk.id}>
                        {mk.title} ({mk.timestamp_ms}ms)
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>Audio / Dialogue Cue Note</FieldLabel>
                  <Input {...form.register('audio_cue_note')} placeholder="Alarm ring + Ram gasp" />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <FieldLabel>Primary Subject Character</FieldLabel>
                  <Select
                    {...form.register('character_id')}
                    onChange={(e) => {
                      form.setValue('character_id', e.target.value);
                      const ch = characters.find((c) => c.id === e.target.value);
                      if (ch) form.setValue('character_name', ch.name);
                    }}
                  >
                    <option value="">Auto / Custom</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    {...form.register('character_name')}
                    placeholder="Character name(s)..."
                    className="mt-1.5"
                  />
                </div>
                <div>
                  <FieldLabel>World Location</FieldLabel>
                  <Select
                    {...form.register('location_id')}
                    onChange={(e) => {
                      form.setValue('location_id', e.target.value);
                      const loc = locations.find((l) => l.id === e.target.value);
                      if (loc) form.setValue('location_name', loc.name);
                    }}
                  >
                    <option value="">Auto / Custom</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    {...form.register('location_name')}
                    placeholder="Location name..."
                    className="mt-1.5"
                  />
                </div>
              </div>

              <div>
                <FieldLabel>Gear &amp; Accessories Tags</FieldLabel>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {GEAR_PRESETS.map((g) => {
                    const has = gearTags.includes(g);
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() =>
                          setGearTags((prev) => (has ? prev.filter((x) => x !== g) : [...prev, g]))
                        }
                        className={`rounded px-2 py-0.5 text-[11px] ${
                          has
                            ? 'bg-[var(--mandali-gold)] text-[#111216] font-semibold'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {g}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-1.5">
                  <Input
                    value={customGear}
                    onChange={(e) => setCustomGear(e.target.value)}
                    placeholder="Add custom gear tag..."
                    className="h-8 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (!customGear.trim()) return;
                      setGearTags((prev) => Array.from(new Set([...prev, customGear.trim()])));
                      setCustomGear('');
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Priority</FieldLabel>
                  <Select {...form.register('priority')}>
                    {PRIORITY_OPTIONS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>Status</FieldLabel>
                  <Select {...form.register('status')}>
                    {SHOT_STATUS_CYCLE.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
            </div>
          )}

          {tab === 'blocking' && (
            <div className="space-y-4">
              <div>
                <FieldLabel>Visual Reference / Location Photo (Drag, Drop or Paste)</FieldLabel>
                <div
                  {...getRootProps()}
                  className={`flex cursor-pointer items-center gap-3 rounded-[6px] border border-dashed p-3 transition-colors ${
                    isDragActive
                      ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--mandali-gold)]/60'
                  }`}
                >
                  <input {...getInputProps()} />
                  {previewDataUrl ? (
                    <img
                      src={previewDataUrl}
                      alt="Shot reference"
                      className="h-16 w-28 rounded border border-[var(--border-subtle)] object-cover bg-black"
                    />
                  ) : (
                    <div className="flex h-16 w-28 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                      <ImageIcon className="h-5 w-5" />
                    </div>
                  )}
                  <div className="text-xs">
                    <p className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                      <Upload className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
                      Drop reference image or click to upload
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Stored locally in {project.slug}/assets/ (or linked Storyboard panel)
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <FieldLabel>Overhead Camera &amp; Lighting Blocking Diagram (SVG)</FieldLabel>
                <BlockingDiagramEditor
                  valueJson={blockingJson}
                  lensInfo={watchLens}
                  onChange={setBlockingJson}
                />
              </div>
            </div>
          )}

          {tab === 'takes' && (
            <div className="space-y-3">
              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 space-y-2.5">
                <FieldLabel>Quick On-Set Take Logger</FieldLabel>
                <Input
                  value={takeNote}
                  onChange={(e) => setTakeNote(e.target.value)}
                  placeholder="Performance / focus / sound note (optional)..."
                  className="font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif]"
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => logTake('ok')}>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    + Log OK Take
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => logTake('ng')}>
                    <XCircle className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    + Log NG
                  </Button>
                  <Button type="button" size="sm" variant="gold" onClick={() => logTake('circle')}>
                    <Star className="h-3.5 w-3.5" />
                    + ★ Circle Take
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                {takes.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                    No takes logged yet for this setup.
                  </p>
                ) : (
                  takes.map((t, idx) => (
                    <div
                      key={`${t.take_num}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[var(--mandali-gold)]">
                          T{t.take_num}
                        </span>
                        <Badge
                          tone={
                            t.status === 'circle' ? 'gold' : t.status === 'ok' ? 'green' : 'red'
                          }
                        >
                          {t.status === 'circle' ? '★ Circle' : t.status.toUpperCase()}
                        </Badge>
                        <span className="text-[var(--text-primary)]">{t.notes || '—'}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          {t.timestamp}
                        </span>
                        <button
                          type="button"
                          onClick={() => setTakes((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                          aria-label={`Remove take ${t.take_num}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
            <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
              <Lightbulb className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
              <span>Saves locally to SQLite</span>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="gold" disabled={saving}>
                {saving ? 'Saving...' : shot.id ? 'Save Shot' : 'Create Shot'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
