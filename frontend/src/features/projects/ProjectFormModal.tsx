import React, { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useDropzone } from 'react-dropzone';
import { toast } from 'sonner';
import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Film,
  Image as ImageIcon,
  Instagram,
  Sparkles,
  Tv,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, mediaUrl } from '@/lib/api';
import { Project } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';

const FORMAT_PRESETS = ['short_film', 'teaser', 'reel', 'youtube', 'feature', 'custom'] as const;
const ASPECT_RATIOS = ['16:9', '9:16', '2.39:1', '1:1', '4:3'] as const;
const STATUS_OPTIONS = [
  { value: 'developing', label: 'Developing' },
  { value: 'pre_production', label: 'Pre-Production' },
  { value: 'production', label: 'Production' },
  { value: 'post', label: 'Post-Production' },
  { value: 'released', label: 'Released' },
  { value: 'archived', label: 'Archived' },
] as const;

const ACCENT_SWATCHES = ['#8F171B', '#D1A75A', '#3EA373', '#38BDF8', '#A855F7', '#F97316'];

interface StarterTemplate {
  id: string;
  title: string;
  subtitle: string;
  format_preset: (typeof FORMAT_PRESETS)[number];
  project_type: string;
  aspect_ratio: (typeof ASPECT_RATIOS)[number];
  duration_value: number;
  duration_unit: 'min' | 'sec';
  accent_color: string;
  icon: React.ReactNode;
}

const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'blank',
    title: 'Blank Slate',
    subtitle: 'Clean studio workspace with zero assumptions',
    format_preset: 'custom',
    project_type: 'Other',
    aspect_ratio: '16:9',
    duration_value: 10,
    duration_unit: 'min',
    accent_color: '#8F171B',
    icon: <Sparkles className="w-4 h-4 text-[var(--mandali-gold)]" />,
  },
  {
    id: 'teaser',
    title: '30s Teaser / Promo',
    subtitle: 'High-impact 16:9 cut with beat & SFX timing',
    format_preset: 'teaser',
    project_type: 'Teaser',
    aspect_ratio: '16:9',
    duration_value: 30,
    duration_unit: 'sec',
    accent_color: '#D1A75A',
    icon: <Clapperboard className="w-4 h-4 text-[var(--mandali-gold)]" />,
  },
  {
    id: 'reel',
    title: 'Instagram Reel',
    subtitle: 'Vertical 9:16 Tenglish comedy / hook format',
    format_preset: 'reel',
    project_type: 'Advertisement',
    aspect_ratio: '9:16',
    duration_value: 45,
    duration_unit: 'sec',
    accent_color: '#A855F7',
    icon: <Instagram className="w-4 h-4 text-pink-400" />,
  },
  {
    id: 'short_film',
    title: 'Short Film',
    subtitle: 'Narrative short with full Story Lab & Shot List',
    format_preset: 'short_film',
    project_type: 'Short film',
    aspect_ratio: '16:9',
    duration_value: 10,
    duration_unit: 'min',
    accent_color: '#8F171B',
    icon: <Film className="w-4 h-4 text-[var(--mithra-red)]" />,
  },
  {
    id: 'youtube',
    title: 'YouTube Episode',
    subtitle: 'Long-form episodic film or sketch production',
    format_preset: 'youtube',
    project_type: 'YouTube film',
    aspect_ratio: '16:9',
    duration_value: 15,
    duration_unit: 'min',
    accent_color: '#38BDF8',
    icon: <Tv className="w-4 h-4 text-sky-400" />,
  },
];

const slateSchema = z.object({
  title: z.string().trim().min(2, 'Slate title must be at least 2 characters').max(180),
  format_preset: z.enum(FORMAT_PRESETS),
  project_type: z.string().trim().min(1, 'Project type is required'),
  aspect_ratio: z.enum(ASPECT_RATIOS),
  duration_value: z.number().min(1, 'Runtime must be at least 1').max(999),
  duration_unit: z.enum(['min', 'sec']),
  language: z.string().trim().min(1, 'Language is required'),
  genre: z.string(),
  logline_short: z.string().max(400, 'Keep short logline under 400 characters'),
  short_description: z.string(),
  status: z.enum(['developing', 'pre_production', 'production', 'post', 'released', 'archived']),
  accent_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Enter a valid hex accent color'),
  creation_date: z.string(),
});

function parseDuration(raw?: string): { value: number; unit: 'min' | 'sec' } {
  const clean = (raw || '').trim().toLowerCase();
  const num = parseInt(clean, 10);
  return {
    value: Number.isFinite(num) && num > 0 ? num : 10,
    unit: clean.includes('sec') ? 'sec' : 'min',
  };
}

function normalizeStatus(raw?: string): 'developing' | 'pre_production' | 'production' | 'post' | 'released' | 'archived' {
  const s = (raw || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'pre_production') return 'pre_production';
  if (s === 'production' || s === 'shooting') return 'production';
  if (s === 'post' || s === 'post_production') return 'post';
  if (s === 'released' || s === 'completed') return 'released';
  if (s === 'archived') return 'archived';
  return 'developing';
}

function normalizeFormatPreset(raw?: string): (typeof FORMAT_PRESETS)[number] {
  if (FORMAT_PRESETS.includes(raw as (typeof FORMAT_PRESETS)[number])) {
    return raw as (typeof FORMAT_PRESETS)[number];
  }
  return 'short_film';
}

function normalizeAspect(raw?: string): (typeof ASPECT_RATIOS)[number] {
  if (ASPECT_RATIOS.includes(raw as (typeof ASPECT_RATIOS)[number])) {
    return raw as (typeof ASPECT_RATIOS)[number];
  }
  return '16:9';
}

function slugPreview(title: string): string {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `project_00X_${clean || 'slate'}`;
}

interface Props {
  open: boolean;
  initial?: Project | null;
  onClose: () => void;
  onSaved: (project: Project) => void;
}

export const ProjectFormModal: React.FC<Props> = ({ open, initial, onClose, onSaved }) => {
  const [step, setStep] = useState<1 | 2>(initial ? 2 : 1);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('short_film');
  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [removeExistingPoster, setRemoveExistingPoster] = useState(false);
  const [languageChoice, setLanguageChoice] = useState<string>(() => {
    const lang = initial?.language || 'Tenglish';
    return ['Tenglish', 'Telugu', 'English'].includes(lang) ? lang : 'Custom';
  });
  const [submitError, setSubmitError] = useState('');

  const parsedDur = parseDuration(initial?.target_duration);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(slateSchema),
    mode: 'onTouched',
    defaultValues: {
      title: initial?.title || '',
      format_preset: normalizeFormatPreset(initial?.format_preset),
      project_type: initial?.project_type || 'Short film',
      aspect_ratio: normalizeAspect(initial?.aspect_ratio),
      duration_value: parsedDur.value,
      duration_unit: parsedDur.unit,
      language: initial?.language || 'Tenglish',
      genre: initial?.genre || '',
      logline_short: initial?.logline_short || '',
      short_description: initial?.short_description || '',
      status: normalizeStatus(initial?.status),
      accent_color: initial?.accent_color || '#8F171B',
      creation_date: initial?.creation_date || new Date().toISOString().slice(0, 10),
    },
  });

  useEffect(() => {
    if (!open) return;
    setStep(initial ? 2 : 1);
    setPosterFile(null);
    setRemoveExistingPoster(false);
    setSubmitError('');
    const d = parseDuration(initial?.target_duration);
    reset({
      title: initial?.title || '',
      format_preset: normalizeFormatPreset(initial?.format_preset),
      project_type: initial?.project_type || 'Short film',
      aspect_ratio: normalizeAspect(initial?.aspect_ratio),
      duration_value: d.value,
      duration_unit: d.unit,
      language: initial?.language || 'Tenglish',
      genre: initial?.genre || '',
      logline_short: initial?.logline_short || '',
      short_description: initial?.short_description || '',
      status: normalizeStatus(initial?.status),
      accent_color: initial?.accent_color || '#8F171B',
      creation_date: initial?.creation_date || new Date().toISOString().slice(0, 10),
    });
    const lang = initial?.language || 'Tenglish';
    setLanguageChoice(['Tenglish', 'Telugu', 'English'].includes(lang) ? lang : 'Custom');
  }, [open, initial, reset]);

  const titleWatch = watch('title');
  const accentWatch = watch('accent_color');
  const unitWatch = watch('duration_unit');

  const posterPreviewUrl = useMemo(() => {
    if (posterFile) return URL.createObjectURL(posterFile);
    if (!removeExistingPoster && initial && (initial.poster_path || initial.cover_image_path)) {
      return mediaUrl(initial.slug, initial.poster_path || initial.cover_image_path);
    }
    return '';
  }, [posterFile, removeExistingPoster, initial]);

  useEffect(() => {
    return () => {
      if (posterFile && posterPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(posterPreviewUrl);
      }
    };
  }, [posterFile, posterPreviewUrl]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'] },
    maxFiles: 1,
    maxSize: 5 * 1024 * 1024,
    onDropAccepted: (files) => {
      setPosterFile(files[0]);
      setRemoveExistingPoster(false);
    },
    onDropRejected: (rejs) => {
      const msg = rejs[0]?.errors[0]?.message || 'Poster must be PNG/JPG/WEBP under 5 MB.';
      toast.error(msg);
    },
  });

  if (!open) return null;

  const applyTemplate = (tpl: StarterTemplate) => {
    setSelectedTemplateId(tpl.id);
    setValue('format_preset', tpl.format_preset, { shouldDirty: true });
    setValue('project_type', tpl.project_type, { shouldDirty: true });
    setValue('aspect_ratio', tpl.aspect_ratio, { shouldDirty: true });
    setValue('duration_value', tpl.duration_value, { shouldDirty: true });
    setValue('duration_unit', tpl.duration_unit, { shouldDirty: true });
    setValue('accent_color', tpl.accent_color, { shouldDirty: true });
    setStep(2);
  };

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError('');
    try {
      const body = {
        title: values.title,
        project_type: values.project_type,
        format_preset: values.format_preset,
        aspect_ratio: values.aspect_ratio,
        target_duration: `${values.duration_value} ${values.duration_unit}`,
        language: values.language,
        genre: values.genre,
        logline_short: values.logline_short,
        short_description: values.short_description,
        status: values.status,
        accent_color: values.accent_color,
        creation_date: values.creation_date,
      };

      let saved = initial
        ? await apiFetch<Project>(`/api/projects/${initial.id}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : await apiFetch<Project>('/api/projects', {
            method: 'POST',
            body: JSON.stringify(body),
          });

      if (removeExistingPoster && initial && !posterFile) {
        saved = await apiFetch<Project>(`/api/projects/${saved.id}/poster`, { method: 'DELETE' });
      }
      if (posterFile) {
        const fd = new FormData();
        fd.append('file', posterFile);
        saved = await apiFetch<Project>(`/api/projects/${saved.id}/poster`, {
          method: 'POST',
          body: fd,
        });
      }
      toast.success(initial ? `Updated "${saved.title}"` : `Created slate "${saved.title}"`);
      onSaved(saved);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save slate.');
    }
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[3px] p-4 overflow-y-auto"
      onClick={onClose}
    >
      <Panel
        className="w-full max-w-2xl overflow-hidden shadow-[var(--shadow-panel)] border-[var(--border-strong)]"
        onClick={(e) => e.stopPropagation()}
        data-testid="slate-wizard-modal"
      >
        <div
          className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between"
          style={{ borderTopWidth: '3px', borderTopColor: accentWatch || '#8F171B' }}
        >
          <div>
            <div className="text-[10px] font-mono-time uppercase tracking-[0.14em] text-[var(--mandali-gold-ink)]">
              {initial ? 'Edit Slate Metadata' : `New Slate Wizard • Step ${step} of 2`}
            </div>
            <h2 className="font-editorial text-xl font-semibold text-[var(--text-primary)]">
              {initial
                ? `Edit — ${initial.title}`
                : step === 1
                ? 'Choose a Starter Template'
                : 'Slate Details & Visual Identity'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 1 && !initial ? (
          <div className="p-5 space-y-4">
            <p className="text-xs text-[var(--text-secondary)]">
              Pick a filmmaking format preset to pre-fill aspect ratio and runtime, or start blank. Every field remains editable in Step 2.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {STARTER_TEMPLATES.map((tpl) => {
                const picked = selectedTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    data-testid={`template-${tpl.id}`}
                    onClick={() => applyTemplate(tpl)}
                    className={`p-3.5 rounded-[6px] border text-left transition-all cursor-pointer flex items-start gap-3 ${
                      picked
                        ? 'bg-[var(--mandali-gold-soft)]/25 border-[var(--mandali-gold)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div
                      className="w-9 h-9 rounded-[5px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0"
                      style={{ borderBottomWidth: '2px', borderBottomColor: tpl.accent_color }}
                    >
                      {tpl.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {tpl.title}
                        </span>
                        <Badge tone="muted">
                          {tpl.aspect_ratio} • {tpl.duration_value} {tpl.duration_unit}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-1">{tpl.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="gold" onClick={() => setStep(2)}>
                Continue <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
            {submitError && (
              <div className="p-2.5 rounded-[5px] bg-[var(--mithra-red-soft)] border border-[var(--status-danger)] text-xs text-[#F4B4B6]">
                {submitError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              {/* Left 8 cols: validated metadata */}
              <div className="md:col-span-8 space-y-3">
                <div>
                  <FieldLabel htmlFor="slate-title">Slate Title *</FieldLabel>
                  <Input
                    id="slate-title"
                    {...register('title')}
                    placeholder="e.g. Midnight Chai Teaser"
                  />
                  {errors.title && (
                    <p className="text-[11px] text-[var(--status-danger)] mt-1">{errors.title.message}</p>
                  )}
                  <div className="text-[10px] font-mono-time text-[var(--text-muted)] mt-1">
                    Folder preview: <span className="text-[var(--text-secondary)]">{initial ? initial.slug : slugPreview(titleWatch)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div>
                    <FieldLabel>Project Type</FieldLabel>
                    <Input {...register('project_type')} placeholder="Short film" />
                  </div>
                  <div>
                    <FieldLabel>Aspect Ratio</FieldLabel>
                    <Select {...register('aspect_ratio')}>
                      {ASPECT_RATIOS.map((ar) => (
                        <option key={ar} value={ar}>
                          {ar}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <FieldLabel>Status</FieldLabel>
                    <Select {...register('status')}>
                      {STATUS_OPTIONS.map((st) => (
                        <option key={st.value} value={st.value}>
                          {st.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div>
                    <FieldLabel>Runtime</FieldLabel>
                    <div className="flex gap-1">
                      <Input
                        type="number"
                        className="flex-1 min-w-0"
                        {...register('duration_value', { valueAsNumber: true })}
                      />
                      <button
                        type="button"
                        onClick={() => setValue('duration_unit', unitWatch === 'min' ? 'sec' : 'min')}
                        className="px-2.5 h-9 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-mono-time text-[var(--mandali-gold-ink)] cursor-pointer shrink-0"
                        title="Toggle minutes / seconds"
                      >
                        {unitWatch}
                      </button>
                    </div>
                    {errors.duration_value && (
                      <p className="text-[11px] text-[var(--status-danger)] mt-1">{errors.duration_value.message}</p>
                    )}
                  </div>

                  <div>
                    <FieldLabel>Language</FieldLabel>
                    {languageChoice !== 'Custom' ? (
                      <Select
                        value={languageChoice}
                        onChange={(e) => {
                          const val = e.target.value;
                          setLanguageChoice(val);
                          if (val !== 'Custom') {
                            setValue('language', val, { shouldValidate: true });
                          } else {
                            setValue('language', '', { shouldValidate: true });
                          }
                        }}
                      >
                        <option value="Tenglish">Tenglish</option>
                        <option value="Telugu">Telugu</option>
                        <option value="English">English</option>
                        <option value="Custom">Custom…</option>
                      </Select>
                    ) : (
                      <div className="flex gap-1">
                        <Input {...register('language')} placeholder="Hindi / Tamil…" />
                        <button
                          type="button"
                          onClick={() => {
                            setLanguageChoice('Tenglish');
                            setValue('language', 'Tenglish');
                          }}
                          className="px-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          title="Reset preset"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    {errors.language && (
                      <p className="text-[11px] text-[var(--status-danger)] mt-1">{errors.language.message}</p>
                    )}
                  </div>

                  <div>
                    <FieldLabel>Genre Tags</FieldLabel>
                    <Input {...register('genre')} placeholder="Comedy, Thriller…" />
                  </div>
                </div>

                <div>
                  <FieldLabel>Short Logline</FieldLabel>
                  <Input
                    {...register('logline_short')}
                    placeholder="One-line dramatic hook for this slate…"
                  />
                  {errors.logline_short && (
                    <p className="text-[11px] text-[var(--status-danger)] mt-1">{errors.logline_short.message}</p>
                  )}
                </div>

                <div>
                  <FieldLabel>Notes / Description</FieldLabel>
                  <Textarea
                    rows={2}
                    {...register('short_description')}
                    placeholder="Visual tone, target platform, or shooting plan…"
                  />
                </div>
              </div>

              {/* Right 4 cols: Accent Color + Poster Drop/Paste Zone */}
              <div className="md:col-span-4 space-y-3">
                <div>
                  <FieldLabel>Clapper Accent</FieldLabel>
                  <div className="flex flex-wrap gap-2">
                    {ACCENT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setValue('accent_color', hex)}
                        className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                          accentWatch === hex ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <FieldLabel>Poster / Key Art</FieldLabel>
                  <div
                    {...getRootProps()}
                    tabIndex={0}
                    className={`rounded-[6px] border border-dashed p-3 text-center cursor-pointer transition-colors focus:outline-none focus:border-[var(--mandali-gold)] ${
                      isDragActive
                        ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]/25'
                        : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[var(--mandali-gold)]'
                    }`}
                  >
                    <input {...getInputProps()} />
                    {posterPreviewUrl ? (
                      <div className="space-y-2">
                        <img
                          src={posterPreviewUrl}
                          alt="Poster preview"
                          className="w-full h-36 object-cover rounded-[4px]"
                        />
                        <div className="text-[10px] text-[var(--text-muted)]">
                          Drop, click, or Ctrl+V to replace
                        </div>
                      </div>
                    ) : (
                      <div className="py-6 space-y-1.5 text-[var(--text-muted)]">
                        <ImageIcon className="w-6 h-6 mx-auto text-[var(--mandali-gold)] opacity-80" />
                        <div className="text-xs text-[var(--text-secondary)] font-medium">
                          Drop poster or Ctrl+V
                        </div>
                        <div className="text-[10px]">PNG, JPG, WEBP up to 5 MB</div>
                      </div>
                    )}
                  </div>
                  {posterPreviewUrl && (
                    <Button
                      size="sm"
                      variant="ghost"
                      type="button"
                      className="w-full mt-1.5"
                      onClick={() => {
                        setPosterFile(null);
                        setRemoveExistingPoster(true);
                      }}
                    >
                      <Upload className="w-3 h-3" /> Revert to Clapperboard Cover
                    </Button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
              {!initial ? (
                <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to Templates
                </Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="ghost" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Saving Slate…' : initial ? 'Save Changes' : 'Create Slate Workspace'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Panel>
    </div>
  );
};
