import React, { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowUpRight, Film, Save } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import { ModuleId, Project } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select } from '@/components/ui/primitives';
import { EmptyState } from '@/components/shared/StudioChrome';

const slateDefaultsSchema = z.object({
  default_fps: z.coerce.number().min(12).max(120),
  aspect_ratio: z.enum(['16:9', '9:16', '2.39:1', '4:3', '1:1']),
  target_duration: z.string().min(1).max(40),
  language: z.string().min(1).max(60),
  status: z.string().min(1).max(40),
});

interface ActiveSlateTabProps {
  activeProject: Project | null;
  onProjectUpdated: (p: Project) => void;
  onNavigate?: (m: ModuleId) => void;
}

const ASPECT_DIMENSIONS: Record<string, { w: number; h: number }> = {
  '16:9': { w: 112, h: 63 },
  '9:16': { w: 46, h: 82 },
  '2.39:1': { w: 120, h: 50 },
  '4:3': { w: 96, h: 72 },
  '1:1': { w: 72, h: 72 },
};

export const ActiveSlateTab: React.FC<ActiveSlateTabProps> = ({
  activeProject,
  onProjectUpdated,
  onNavigate,
}) => {
  const form = useForm({
    resolver: zodResolver(slateDefaultsSchema),
    mode: 'onTouched',
    defaultValues: {
      default_fps: activeProject?.settings?.default_fps || 24,
      aspect_ratio: (['16:9', '9:16', '2.39:1', '4:3', '1:1'].includes(activeProject?.aspect_ratio || '')
        ? activeProject?.aspect_ratio
        : activeProject?.settings?.aspect_ratio || '16:9') as '16:9' | '9:16' | '2.39:1' | '4:3' | '1:1',
      target_duration: activeProject?.target_duration || '10 min',
      language: activeProject?.language || 'Tenglish',
      status: activeProject?.status || 'pre_production',
    },
  });

  useEffect(() => {
    if (!activeProject) return;
    form.reset({
      default_fps: activeProject.settings?.default_fps || 24,
      aspect_ratio: (['16:9', '9:16', '2.39:1', '4:3', '1:1'].includes(activeProject.aspect_ratio || '')
        ? activeProject.aspect_ratio
        : activeProject.settings?.aspect_ratio || '16:9') as '16:9' | '9:16' | '2.39:1' | '4:3' | '1:1',
      target_duration: activeProject.target_duration || '10 min',
      language: activeProject.language || 'Tenglish',
      status: activeProject.status || 'pre_production',
    });
  }, [activeProject?.id, activeProject?.aspect_ratio, activeProject?.settings?.default_fps]);

  if (!activeProject) {
    return (
      <EmptyState
        icon={<Film className="w-6 h-6" />}
        title="No Active Slate Selected"
        description="Select or create a slate in Projects first to configure FPS, Aspect Ratio, and Runtime defaults."
        action={
          onNavigate && (
            <Button variant="primary" onClick={() => onNavigate('projects')}>
              Open Slate Management
            </Button>
          )
        }
      />
    );
  }

  const watchedAspect = form.watch('aspect_ratio');
  const dims = ASPECT_DIMENSIONS[watchedAspect] || ASPECT_DIMENSIONS['16:9'];

  const handleSave = form.handleSubmit(async (vals) => {
    await apiFetch(`/api/projects/${activeProject.id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(vals),
    });
    const refreshed = await apiFetch<Project>(`/api/projects/${activeProject.id}?touch=false`);
    onProjectUpdated(refreshed);
    form.reset(vals);
    toast.success(`Synced '${refreshed.title}' defaults across Shot List, Storyboard & Timeline`);
  });

  return (
    <div className="space-y-5" data-testid="settings-tab-slate">
      <Panel className="p-4 flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-elevated)]/60">
        <div>
          <div className="text-[10px] uppercase tracking-[0.14em] text-[var(--mandali-gold-ink)] font-semibold">
            Editing Active Slate Single Source of Truth
          </div>
          <div className="text-sm font-semibold text-[var(--text-primary)]">{activeProject.title}</div>
        </div>
        {onNavigate && (
          <Button size="sm" variant="secondary" onClick={() => onNavigate('projects')}>
            Slate Management <ArrowUpRight className="w-3.5 h-3.5" />
          </Button>
        )}
      </Panel>

      <Panel className="p-5 space-y-4">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            <div className="md:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <FieldLabel>Default Frame Rate (FPS)</FieldLabel>
                <Select {...form.register('default_fps')} data-testid="slate-fps-select">
                  <option value={23.976}>23.976 fps (Cinema)</option>
                  <option value={24}>24 fps (True Cinema)</option>
                  <option value={25}>25 fps (PAL)</option>
                  <option value={30}>30 fps (Web / Reels)</option>
                  <option value={48}>48 fps (HFR)</option>
                  <option value={60}>60 fps (Slow-Mo Base)</option>
                </Select>
              </div>

              <div>
                <FieldLabel>Target Aspect Ratio</FieldLabel>
                <Select {...form.register('aspect_ratio')} data-testid="slate-aspect-select">
                  <option value="16:9">16:9 (Widescreen HD)</option>
                  <option value="9:16">9:16 (Vertical Reels / Shorts)</option>
                  <option value="2.39:1">2.39:1 (Anamorphic Scope)</option>
                  <option value="4:3">4:3 (Academy)</option>
                  <option value="1:1">1:1 (Square)</option>
                </Select>
              </div>

              <div>
                <FieldLabel>Target Runtime</FieldLabel>
                <Input {...form.register('target_duration')} placeholder="e.g. 10 min" />
              </div>

              <div>
                <FieldLabel>Primary Language</FieldLabel>
                <Input {...form.register('language')} placeholder="Tenglish" />
              </div>

              <div>
                <FieldLabel>Slate Phase / Status</FieldLabel>
                <Select {...form.register('status')}>
                  <option value="developing">Developing</option>
                  <option value="pre_production">Pre-Production</option>
                  <option value="production">Production</option>
                  <option value="post">Post-Production</option>
                  <option value="released">Released</option>
                </Select>
              </div>
            </div>

            {/* Live Aspect Frame Shape Preview */}
            <div className="md:col-span-4 p-4 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex flex-col items-center justify-center gap-2 min-h-[140px]">
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Frame Gate Preview
              </div>
              <div
                className="border-2 border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)] rounded-xs flex items-center justify-center transition-all"
                style={{ width: `${dims.w}px`, height: `${dims.h}px` }}
              >
                <span className="font-mono-time text-xs font-semibold text-[var(--mandali-gold-ink)]">
                  {watchedAspect}
                </span>
              </div>
              <Badge tone="muted">Synced to Storyboard & Shot List</Badge>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Updating FPS or Aspect Ratio propagates immediately to Timeline Planner, Shot List, Storyboard, and Slate Management.
            </span>
            <Button
              type="submit"
              size="sm"
              variant="gold"
              disabled={!form.formState.isDirty || form.formState.isSubmitting}
              data-testid="save-slate-defaults-btn"
            >
              <Save className="w-3.5 h-3.5" /> Save Slate Defaults
            </Button>
          </div>
        </form>
      </Panel>
    </div>
  );
};
