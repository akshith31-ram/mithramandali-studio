import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  CheckSquare,
  Clapperboard,
  Clock,
  Download,
  FileText,
  FolderOpen,
  Frame,
  Lightbulb,
  Music2,
  Network,
  X,
} from 'lucide-react';
import { apiFetch, mediaUrl } from '@/lib/api';
import { ModuleId, Project } from '@/lib/types';
import { FolderSheet, StudioBinderLookbook } from '@/components/ui/StudioBinderLookbook';
import { Button } from '@/components/ui/primitives';

export const SCRIPT_MODULE_GROUPS: Array<{
  label: string;
  items: Array<{ id: ModuleId; name: string; icon: React.ReactNode }>;
}> = [
  {
    label: 'Develop',
    items: [
      { id: 'story-lab', name: 'Story Lab', icon: <Lightbulb className="w-3.5 h-3.5" /> },
      { id: 'mind-maps', name: 'Mind Studio', icon: <Network className="w-3.5 h-3.5" /> },
      { id: 'beat-board', name: 'Beat Board', icon: <Clapperboard className="w-3.5 h-3.5" /> },
    ],
  },
  {
    label: 'Script & Timing',
    items: [
      { id: 'screenplay', name: 'Screenplay', icon: <FileText className="w-3.5 h-3.5" /> },
      { id: 'audio-studio', name: 'Audio Studio', icon: <Music2 className="w-3.5 h-3.5" /> },
      { id: 'timeline', name: 'Timeline', icon: <Clock className="w-3.5 h-3.5" /> },
    ],
  },
  {
    label: 'Direct & Prep',
    items: [
      { id: 'shot-list', name: 'Shot List', icon: <Camera className="w-3.5 h-3.5" /> },
      { id: 'storyboard', name: 'Storyboard', icon: <Frame className="w-3.5 h-3.5" /> },
      { id: 'production', name: 'Production', icon: <CheckSquare className="w-3.5 h-3.5" /> },
      { id: 'assets', name: 'Assets', icon: <FolderOpen className="w-3.5 h-3.5" /> },
    ],
  },
  {
    label: 'Deliver',
    items: [
      { id: 'export-center', name: 'Export Center', icon: <Download className="w-3.5 h-3.5" /> },
    ],
  },
];

export function formatShortProjectType(projectType?: string): string {
  const raw = (projectType || 'SHORT').toUpperCase();
  if (raw.includes('TEASER')) return 'TEASER';
  if (raw.includes('FEATURE')) return 'FEATURE';
  if (raw.includes('SERIES') || raw.includes('WEB')) return 'SERIES';
  if (raw.includes('DOC')) return 'DOC';
  if (raw.includes('REEL')) return 'REEL';
  return 'SHORT';
}

export interface StudioBinderPortalProps {
  project: Project | null;
  onClose: () => void;
  onEnterModule: (project: Project, module: ModuleId) => void;
}

/**
 * Centered createPortal overlay mounting the exact, unmodified StudioBinderLookbook
 * with generous horizontal space for the binder clip, 180-degree cover swing, and sliding prints.
 */
export const StudioBinderPortal: React.FC<StudioBinderPortalProps> = ({
  project,
  onClose,
  onEnterModule,
}) => {
  const [thumbUrl, setThumbUrl] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!project) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [project, onClose]);

  useEffect(() => {
    if (!project) {
      setThumbUrl(undefined);
      return;
    }
    const posterRel = project.poster_path || project.cover_image_path;
    let cancelled = false;
    apiFetch<Array<{ thumbnail_path?: string; artwork_path?: string }>>(
      `/api/projects/${project.id}/storyboards`
    )
      .then((panels) => {
        if (cancelled) return;
        const hit = (panels || []).find((x) => x.artwork_path || x.thumbnail_path);
        const rel = hit?.artwork_path || hit?.thumbnail_path;
        if (rel) setThumbUrl(mediaUrl(project.slug, rel));
        else if (posterRel) setThumbUrl(mediaUrl(project.slug, posterRel));
        else setThumbUrl(undefined);
      })
      .catch(() => {
        if (!cancelled) setThumbUrl(posterRel ? mediaUrl(project.slug, posterRel) : undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [project?.id, project?.slug, project?.poster_path, project?.cover_image_path]);

  if (!project || typeof document === 'undefined') return null;

  const year = project.created_at ? new Date(project.created_at).getFullYear() : 2026;
  const readiness = project.progress?.readiness_score ?? project.progress?.completion_pct ?? 0;
  const navTargets: ModuleId[] = ['story-lab', 'screenplay', 'storyboard', 'export-center'];

  const sheets: FolderSheet[] = [
    {
      code: '01 · STORY',
      title: 'Story Lab',
      detail: `${project.progress?.characters_count ?? 0} chars · ${project.progress?.mind_maps_count ?? 0} maps`,
    },
    {
      code: '02 · SCRIPT',
      title: 'Screenplay & Beats',
      detail: `${project.progress?.scenes_count ?? 0} scenes · ${project.progress?.beats_count ?? 0} beats`,
    },
    {
      code: '03 · VISUALS',
      title: 'Shots & Storyboard',
      detail: `${project.progress?.shots_count ?? 0} shots · ${project.progress?.storyboard_panels_count ?? 0} frames`,
      image: thumbUrl,
    },
    {
      code: '04 · EXPORT',
      title: 'Deliverables',
      detail: `${project.progress?.tasks_total ?? 0} tasks · ${readiness}% ready`,
    },
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center p-4 sm:p-6 bg-[var(--bg-stage-base)]/85 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`${project.title} pre-production binder`}
      onClick={onClose}
      data-testid="library-binder-portal"
    >
      <div
        className="w-full max-w-5xl flex flex-col gap-3.5 my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="min-w-0">
            <div className="text-[10px] font-mono-time uppercase tracking-[0.16em] text-[var(--mandali-gold-ink)]">
              Pre-Production Archive • {formatShortProjectType(project.project_type)}
            </div>
            <h2 className="font-editorial text-xl font-semibold text-[var(--text-primary)] truncate font-telugu">
              {project.title}
            </h2>
          </div>
          <Button size="sm" variant="secondary" onClick={onClose} data-testid="binder-portal-close-btn">
            <X className="w-3.5 h-3.5" /> Close (Esc)
          </Button>
        </div>

        <StudioBinderLookbook
          title={project.title.toUpperCase()}
          subtitle={`${formatShortProjectType(project.project_type)} · PRE-PRODUCTION BINDER`}
          line={`MITHRAMANDALI STUDIO · ${year}`}
          footer="LOCAL SQLITE ARCHIVE"
          wordmark="MM"
          openLabel="OPEN BINDER"
          closeLabel="CLOSE BINDER"
          height="460px"
          sheets={sheets}
          onSheetClick={(_sheet, idx) => {
            const target = navTargets[idx] || 'screenplay';
            onClose();
            onEnterModule(project, target);
          }}
        />

        <div className="rounded-[18px] border border-[var(--lg-border)] bg-[var(--bg-surface)]/85 backdrop-blur-md p-3.5 space-y-2.5 shadow-xl">
          <div className="text-[10px] font-mono-time uppercase tracking-[0.14em] text-[var(--text-muted)] px-1">
            Open Any Script Module Directly
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {SCRIPT_MODULE_GROUPS.map((grp) => (
              <div key={grp.label} className="flex flex-wrap items-center gap-1.5">
                <span className="text-[9px] font-mono-time uppercase tracking-[0.12em] text-[var(--mandali-gold-ink)] mr-0.5">
                  {grp.label}
                </span>
                {grp.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onEnterModule(project, item.id);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border border-[var(--lg-border)] bg-[var(--bg-canvas)]/70 hover:bg-[var(--mandali-gold-soft)] hover:border-[var(--mandali-gold)] hover:text-[var(--mandali-gold-ink)] text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    {item.icon}
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
