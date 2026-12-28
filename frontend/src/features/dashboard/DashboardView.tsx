import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { format, subDays } from 'date-fns';
import {
  Activity,
  ArrowRight,
  Camera,
  CheckCircle2,
  CheckSquare,
  Clapperboard,
  Clock,
  Download,
  FileText,
  FolderOpen,
  Frame,
  Lightbulb,
  MoreHorizontal,
  Music2,
  Network,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch, mediaUrl, readCachedProjects, writeCachedProjects } from '@/lib/api';
import {
  ActivityLogItem,
  DashboardData,
  ModuleId,
  Project,
} from '@/lib/types';
import { Badge, Button } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { GlassTabRail } from '@/components/ui/GlassTabRail';
import { FolderSheet, StudioBinderLookbook } from '@/components/ui/StudioBinderLookbook';
import { ProjectFormModal } from '@/features/projects/ProjectFormModal';

interface Props {
  activeProject: Project | null;
  onSelectProject: (p: Project, module?: ModuleId) => void;
  onNavigate: (module: ModuleId) => void;
  onProjectsChanged: () => void;
  onOpenCommandPalette?: () => void;
  pinNoteFocusSeq?: number;
  cloudWaking?: boolean;
  onRetryWakeup?: () => void;
}

const BINDER_TINTS = [
  'rgba(42, 132, 148, 0.34)', // Frosted Cinema Teal
  'rgba(176, 46, 62, 0.32)',  // Mithra Crimson Frost
  'rgba(196, 152, 58, 0.30)', // Mandali Gold Frost
  'rgba(78, 92, 134, 0.34)',  // Midnight Slate Frost
];

const QUICK_MODULES: Array<{ id: ModuleId; name: string; icon: React.ReactNode }> = [
  { id: 'story-lab', name: 'Story Lab', icon: <Lightbulb className="w-3.5 h-3.5" /> },
  { id: 'mind-maps', name: 'Mind Studio', icon: <Network className="w-3.5 h-3.5" /> },
  { id: 'beat-board', name: 'Beat Board', icon: <Clapperboard className="w-3.5 h-3.5" /> },
  { id: 'screenplay', name: 'Screenplay', icon: <FileText className="w-3.5 h-3.5" /> },
  { id: 'audio-studio', name: 'Audio', icon: <Music2 className="w-3.5 h-3.5" /> },
  { id: 'timeline', name: 'Timeline', icon: <Clock className="w-3.5 h-3.5" /> },
  { id: 'shot-list', name: 'Shot List', icon: <Camera className="w-3.5 h-3.5" /> },
  { id: 'storyboard', name: 'Storyboard', icon: <Frame className="w-3.5 h-3.5" /> },
  { id: 'production', name: 'Production', icon: <CheckSquare className="w-3.5 h-3.5" /> },
  { id: 'assets', name: 'Assets', icon: <FolderOpen className="w-3.5 h-3.5" /> },
  { id: 'export-center', name: 'Export', icon: <Download className="w-3.5 h-3.5" /> },
];

function formatShortType(projectType?: string): string {
  const raw = (projectType || 'SHORT').toUpperCase();
  if (raw.includes('TEASER')) return 'TEASER';
  if (raw.includes('FEATURE')) return 'FEATURE';
  if (raw.includes('SERIES') || raw.includes('WEB')) return 'SERIES';
  if (raw.includes('DOC')) return 'DOC';
  if (raw.includes('REEL')) return 'REEL';
  return 'SHORT';
}

export const DashboardView: React.FC<Props> = ({
  activeProject,
  onSelectProject,
  onNavigate,
  onProjectsChanged,
  cloudWaking = false,
  onRetryWakeup,
}) => {
  const [projects, setProjects] = useState<Project[]>(() => readCachedProjects<Project>());
  const [activities, setActivities] = useState<ActivityLogItem[]>([]);
  const [thumbsByProject, setThumbsByProject] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active'>('all');
  const [loading, setLoading] = useState(() => readCachedProjects<Project>().length === 0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [expandedBinderId, setExpandedBinderId] = useState<string | null>(null);
  const [openBinderId, setOpenBinderId] = useState<string | null>(null);
  const [menuProjectId, setMenuProjectId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [confirmDeleteInput, setConfirmDeleteInput] = useState('');
  const [deleting, setDeleting] = useState(false);
  const binderSectionRef = useRef<HTMLElement | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const selectTimerRef = useRef<number | null>(null);

  const clearBinderTimers = useCallback(() => {
    if (raf1Ref.current !== null) {
      window.cancelAnimationFrame(raf1Ref.current);
      raf1Ref.current = null;
    }
    if (raf2Ref.current !== null) {
      window.cancelAnimationFrame(raf2Ref.current);
      raf2Ref.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (selectTimerRef.current !== null) {
      window.clearTimeout(selectTimerRef.current);
      selectTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearBinderTimers(), [clearBinderTimers]);

  const requestOpenBinder = useCallback(
    (proj: Project) => {
      clearBinderTimers();
      setExpandedBinderId(proj.id);
      raf1Ref.current = window.requestAnimationFrame(() => {
        raf2Ref.current = window.requestAnimationFrame(() => {
          setOpenBinderId(proj.id);
        });
      });
      if (proj.id !== activeProject?.id) {
        selectTimerRef.current = window.setTimeout(() => {
          onSelectProject(proj);
        }, 100);
      }
    },
    [activeProject?.id, clearBinderTimers, onSelectProject]
  );

  const requestCloseBinder = useCallback(() => {
    clearBinderTimers();
    setOpenBinderId(null);
    closeTimerRef.current = window.setTimeout(() => {
      setExpandedBinderId(null);
    }, 650);
  }, [clearBinderTimers]);

  // Close binder options dropdown on outside click or Escape
  useEffect(() => {
    if (!menuProjectId) return;
    const onDocClick = () => setMenuProjectId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuProjectId(null);
    };
    window.addEventListener('click', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuProjectId]);

  // 2-way sync: keep open binder synced if user switches active slate from top dropdown while a binder is open
  useEffect(() => {
    if (expandedBinderId !== null && activeProject?.id && expandedBinderId !== activeProject.id) {
      clearBinderTimers();
      setExpandedBinderId(activeProject.id);
      raf1Ref.current = window.requestAnimationFrame(() => {
        raf2Ref.current = window.requestAnimationFrame(() => {
          setOpenBinderId(activeProject.id);
        });
      });
    }
  }, [activeProject?.id, expandedBinderId, clearBinderTimers]);

  const loadLibrary = useCallback(async () => {
    setLoading((prev) => (readCachedProjects<Project>().length > 0 ? false : prev));
    try {
      const [projList, dash] = await Promise.all([
        apiFetch<Project[]>('/api/projects?archived=active'),
        apiFetch<DashboardData>('/api/dashboard').catch(() => null),
      ]);
      const list = projList || [];
      setProjects(list);
      writeCachedProjects(list);
      setLoadFailed(false);
      setActivities(dash?.activities || []);

      // Load optional local storyboard/poster thumbnail for each project's VISUALS sheet
      const entries = await Promise.all(
        list.map(async (p) => {
          const posterRel = p.poster_path || p.cover_image_path;
          try {
            const panels = await apiFetch<Array<{ thumbnail_path?: string; artwork_path?: string }>>(
              `/api/projects/${p.id}/storyboards`
            );
            const hit = (panels || []).find((x) => x.artwork_path || x.thumbnail_path);
            const rel = hit?.artwork_path || hit?.thumbnail_path || posterRel;
            return rel ? ([p.id, mediaUrl(p.slug, rel)] as const) : null;
          } catch {
            return posterRel ? ([p.id, mediaUrl(p.slug, posterRel)] as const) : null;
          }
        })
      );
      const nextThumbs: Record<string, string> = {};
      for (const item of entries) {
        if (item) nextThumbs[item[0]] = item[1];
      }
      setThumbsByProject(nextThumbs);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLibrary();
  }, [loadLibrary]);

  useEffect(() => {
    if (!loadFailed && !cloudWaking) return;
    const timer = window.setInterval(() => {
      void loadLibrary();
    }, 9000);
    return () => window.clearInterval(timer);
  }, [loadFailed, cloudWaking, loadLibrary]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (filterMode === 'active' && p.id !== activeProject?.id) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.genre || '').toLowerCase().includes(q) ||
        (p.project_type || '').toLowerCase().includes(q) ||
        (p.language || '').toLowerCase().includes(q)
      );
    });
  }, [projects, searchQuery, filterMode, activeProject?.id]);

  // Real 14-day writing dots + current streak powered by real SQLite activity timestamps
  const { streakDays, currentStreak, hasAnyRecentActivity } = useMemo(() => {
    const countMap = new Map<string, number>();
    const seen = new Set<string>();
    for (const a of activities) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      const dayKey = format(new Date(a.created_at), 'yyyy-MM-dd');
      countMap.set(dayKey, (countMap.get(dayKey) || 0) + (a.repeat_count ?? 1));
    }
    const today = new Date();
    const days = Array.from({ length: 14 }, (_, idx) => {
      const dt = subDays(today, 13 - idx);
      const key = format(dt, 'yyyy-MM-dd');
      return {
        key,
        label: format(dt, 'MMM d, yyyy'),
        count: countMap.get(key) || 0,
      };
    });

    // Consecutive-day streak ending today (or yesterday if nothing logged yet today)
    let streak = 0;
    let cursor = today;
    if ((countMap.get(format(cursor, 'yyyy-MM-dd')) || 0) === 0) {
      cursor = subDays(today, 1);
    }
    for (let i = 0; i < 365; i++) {
      const key = format(cursor, 'yyyy-MM-dd');
      if ((countMap.get(key) || 0) > 0) {
        streak += 1;
        cursor = subDays(cursor, 1);
      } else {
        break;
      }
    }

    const anyRecent = days.some((d) => d.count > 0);
    return { streakDays: days, currentStreak: streak, hasAnyRecentActivity: anyRecent };
  }, [activities]);

  const activeReadiness =
    activeProject?.progress?.readiness_score ??
    activeProject?.progress?.completion_pct ??
    0;

  const buildProjectBinderSheets = useCallback(
    (p: Project): FolderSheet[] => {
      const readiness = p.progress?.readiness_score ?? p.progress?.completion_pct ?? 0;
      return [
        {
          code: '01 · STORY',
          title: 'Story Lab',
          detail: `${p.progress?.characters_count ?? 0} chars · ${p.progress?.mind_maps_count ?? 0} maps`,
        },
        {
          code: '02 · SCRIPT',
          title: 'Screenplay & Beats',
          detail: `${p.progress?.scenes_count ?? 0} scenes · ${p.progress?.beats_count ?? 0} beats`,
        },
        {
          code: '03 · VISUALS',
          title: 'Shots & Storyboard',
          detail: `${p.progress?.shots_count ?? 0} shots · ${p.progress?.storyboard_panels_count ?? 0} frames`,
          image: thumbsByProject[p.id],
        },
        {
          code: '04 · EXPORT',
          title: 'Deliverables',
          detail: `${p.progress?.tasks_total ?? 0} tasks · ${readiness}% ready`,
        },
      ];
    },
    [thumbsByProject]
  );

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (confirmDeleteInput.trim() !== deleteTarget.title.trim()) return;
    setDeleting(true);
    try {
      await apiFetch(
        `/api/projects/${deleteTarget.id}?confirm_slug=${encodeURIComponent(deleteTarget.slug)}`,
        { method: 'DELETE' }
      );
      const deletedId = deleteTarget.id;
      const deletedTitle = deleteTarget.title;
      const remaining = projects.filter((p) => p.id !== deletedId);

      toast.success(`Deleted "${deletedTitle}" permanently.`);
      setDeleteTarget(null);
      setConfirmDeleteInput('');
      setMenuProjectId(null);

      if (expandedBinderId === deletedId || openBinderId === deletedId) {
        clearBinderTimers();
        setOpenBinderId(null);
        setExpandedBinderId(null);
      }
      if (activeProject?.id === deletedId && remaining.length > 0) {
        onSelectProject(remaining[0]);
      }

      await loadLibrary();
      onProjectsChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setDeleting(false);
    }
  };

  const navTargets: ModuleId[] = ['story-lab', 'screenplay', 'storyboard', 'export-center'];

  return (
    <div className="space-y-5" data-testid="script-library-shelf-home">
      {/* Clean Top Library Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="space-y-0.5 min-w-0">
          <div className="text-[10px] font-mono-time uppercase tracking-[0.18em] text-[var(--mandali-gold-ink)]">
            Director&apos;s Script Archive
          </div>
          <h1 className="font-editorial text-2xl sm:text-[26px] font-semibold tracking-[0.06em] text-[var(--text-primary)] uppercase">
            Mithramandali Script Library
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter scripts…"
              aria-label="Filter scripts on library shelf"
              className="h-8 w-44 sm:w-52 pl-8 pr-7 rounded-full text-xs bg-[var(--lg-input-bg)] border border-[var(--lg-border)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--mandali-gold)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter"
                className="absolute right-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <GlassTabRail
            layoutId="dashboard-filter"
            size="sm"
            activeId={filterMode}
            onChange={(id) => setFilterMode(id as 'all' | 'active')}
            items={[
              { id: 'all', label: 'All', count: projects.length },
              { id: 'active', label: 'Active' },
            ]}
          />

          {activeProject && (
            <Button
              size="sm"
              variant="gold"
              onClick={() => onSelectProject(activeProject, 'screenplay')}
              data-testid="library-resume-writing-btn"
            >
              Resume Writing <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* === SCRIPT LIBRARY SHELF: SINGLE STABLE DOM LIST MULTI-BINDER STAGE === */}
      <section
        ref={binderSectionRef}
        className="relative flex flex-col items-center gap-5"
        data-testid="inline-binder-shelf"
      >
        {(cloudWaking || loadFailed) && projects.length > 0 && (
          <div
            data-testid="dashboard-reconnecting-pill"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/30 bg-[#12141A]/85 px-3 py-1 text-[11px] text-[#D4AF37] backdrop-blur-sm"
          >
            <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
            <span>Reconnecting… showing cached binders</span>
            <button
              type="button"
              onClick={() => {
                void loadLibrary();
                onRetryWakeup?.();
              }}
              className="ml-1 underline underline-offset-2 hover:text-[#F5F2EB] cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
        {loading ? (
          <div className="flex min-h-[400px] items-center justify-center text-xs font-mono-time text-[var(--text-muted)]">
            Loading script binders…
          </div>
        ) : filteredProjects.length > 0 ? (
          <>
            <div className="relative flex w-full flex-wrap items-center justify-center gap-6 py-2">
              {filteredProjects.map((proj, idx) => {
                const isExpanded = expandedBinderId === proj.id;
                const isOpened = openBinderId === proj.id;
                const anotherIsExpanded = expandedBinderId !== null && !isExpanded;
                const isActive = proj.id === activeProject?.id;

                return (
                  <div
                    key={proj.id}
                    data-testid={`inline-binder-${proj.slug}`}
                    style={{
                      order: isExpanded ? -1 : idx,
                      flex: isExpanded
                        ? '1 1 100%'
                        : anotherIsExpanded
                          ? '0 0 280px'
                          : '0 0 320px',
                    }}
                    className={`group relative flex flex-col items-center transition-[opacity,transform] duration-500 ease-out ${
                      anotherIsExpanded
                        ? 'scale-[0.84] opacity-75 hover:scale-[0.9] hover:opacity-100'
                        : 'scale-100 opacity-100'
                    }`}
                  >
                    {/* Subtle top-right binder options trigger (never triggers OPEN BINDER) */}
                    <div
                      className={`absolute top-2 right-2 z-30 transition-opacity duration-200 ${
                        menuProjectId === proj.id
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                      }`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        aria-label={`Options for ${proj.title}`}
                        data-testid={`binder-options-${proj.slug}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuProjectId((cur) => (cur === proj.id ? null : proj.id));
                        }}
                        className="h-7 w-7 rounded-full border border-[var(--lg-border)] backdrop-blur-sm flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--mandali-gold)]/50 cursor-pointer shadow-sm"
                        style={{
                          backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 82%, transparent)',
                        }}
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>

                      {menuProjectId === proj.id && (
                        <div
                          role="menu"
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-0 mt-1.5 w-44 rounded-xl border border-[var(--lg-border)] p-1 backdrop-blur-sm shadow-xl z-40"
                          style={{
                            backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 94%, transparent)',
                          }}
                        >
                          {!isActive && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectProject(proj);
                                setMenuProjectId(null);
                              }}
                              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer transition-colors"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                              <span>Set as Active Slate</span>
                            </button>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            data-testid={`binder-delete-${proj.slug}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuProjectId(null);
                              setConfirmDeleteInput('');
                              setDeleteTarget(proj);
                            }}
                            className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[#E5484D] hover:bg-[#E5484D]/12 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete Project…</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <StudioBinderLookbook
                      title={proj.title.toUpperCase()}
                      subtitle={`${formatShortType(proj.project_type)}${isActive ? ' · ACTIVE' : ''} BINDER`}
                      line={`MITHRAMANDALI STUDIO · ${new Date(proj.updated_at || Date.now()).getFullYear()}`}
                      footer="LOCAL SQLITE ARCHIVE"
                      wordmark="MM"
                      openLabel="OPEN BINDER"
                      closeLabel="CLOSE BINDER"
                      tint={BINDER_TINTS[idx % BINDER_TINTS.length]}
                      background="transparent"
                      height={isExpanded ? '460px' : '400px'}
                      open={isOpened}
                      onOpenChange={(nextOpen) => {
                        if (nextOpen) {
                          requestOpenBinder(proj);
                        } else {
                          requestCloseBinder();
                        }
                      }}
                      sheets={buildProjectBinderSheets(proj)}
                      onSheetClick={(_sheet, sheetIdx) => {
                        const target = navTargets[sheetIdx] ?? 'story-lab';
                        onSelectProject(proj, target);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </>
        ) : cloudWaking || loadFailed ? (
          <div
            data-testid="dashboard-cloud-wakeup"
            className="flex min-h-[280px] flex-col items-center justify-center gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#12141A]/75 px-6 py-8 text-center backdrop-blur-sm"
          >
            <RefreshCw className="w-6 h-6 text-[#D4AF37] animate-spin" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#F5F2EB]">Waking up Cloud Studio…</p>
              <p className="text-xs text-[var(--text-muted)] max-w-sm">
                Connecting to the studio server and syncing your latest projects from Turso. Free-tier instances can take 30–60s to wake up.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                void loadLibrary();
                onRetryWakeup?.();
              }}
              className="rounded-full border border-[#D4AF37]/45 bg-[#D4AF37]/15 px-4 py-1.5 text-xs font-medium text-[#D4AF37] hover:bg-[#D4AF37]/25 cursor-pointer"
            >
              Retry Now
            </button>
          </div>
        ) : (
          <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center">
            <p className="text-sm text-[var(--text-muted)]">No script binders yet.</p>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="rounded-full bg-[var(--mithra-red)] px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              + Create First Script Binder
            </button>
          </div>
        )}
      </section>

      {/* Slim Always-Visible Lower Status Strip (max 110px tall, shields faint particle/watermark behind it) */}
      <section
        data-testid="dashboard-slim-status-card"
        className="relative z-10 w-full max-h-[110px] rounded-2xl border border-[var(--lg-border)] px-4 sm:px-5 py-3.5 backdrop-blur-sm shadow-[0_8px_32px_rgba(0,0,0,0.22)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-4"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 90%, transparent)',
        }}
      >
        {/* Left: Project name, readiness %, scenes, beats, shots */}
        <div className="min-w-0 flex-1 sm:max-w-[34%]">
          {activeProject ? (
            <div className="flex flex-col gap-0.5 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm sm:text-[15px] font-semibold text-[var(--text-primary)] truncate font-telugu">
                  {activeProject.title}
                </span>
                <Badge tone="gold">{activeReadiness}% ready</Badge>
              </div>
              <div className="text-[11px] font-mono-time text-[var(--text-muted)] truncate">
                {activeProject.progress?.scenes_count ?? 0} scenes •{' '}
                {activeProject.progress?.beats_count ?? 0} beats •{' '}
                {activeProject.progress?.shots_count ?? 0} shots
              </div>
            </div>
          ) : (
            <div className="text-xs text-[var(--text-secondary)]">
              No active slate yet.
            </div>
          )}
        </div>

        {/* Middle: 14 small dots for last 14 days of writing + current streak count */}
        <div className="flex flex-col items-center justify-center gap-1.5 shrink-0">
          <div className="flex items-center gap-1.5" aria-label="Last 14 days of writing activity">
            {streakDays.map((d) => {
              const bg =
                d.count === 0
                  ? 'var(--bg-elevated)'
                  : d.count <= 2
                    ? 'var(--mandali-gold-soft)'
                    : d.count <= 5
                      ? 'var(--mandali-gold)'
                      : 'var(--status-success)';
              return (
                <StudioTooltip
                  key={d.key}
                  label={`${d.label}: ${d.count} action${d.count === 1 ? '' : 's'}`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-[var(--border-subtle)] block transition-transform hover:scale-125 cursor-default"
                    style={{ backgroundColor: bg }}
                    aria-label={`${d.label}: ${d.count} actions`}
                  />
                </StudioTooltip>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5 text-[10px] font-mono-time text-[var(--text-muted)]">
            <Activity className="w-3 h-3 text-[var(--mandali-gold)]" />
            {currentStreak > 0 ? (
              <span className="text-[var(--text-secondary)]">
                {currentStreak}-day streak
              </span>
            ) : hasAnyRecentActivity ? (
              <span>0-day streak</span>
            ) : (
              <span>Start your streak today</span>
            )}
          </div>
        </div>

        {/* Right: Co-Pilot button */}
        <div className="flex items-center justify-end shrink-0">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onNavigate('ai-assistant')}
            data-testid="dashboard-copilot-btn"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Co-Pilot
          </Button>
        </div>
      </section>

      {deleteTarget && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-project-title"
          onClick={() => {
            if (!deleting) {
              setDeleteTarget(null);
              setConfirmDeleteInput('');
            }
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            data-testid="dashboard-delete-project-modal"
            className="w-full max-w-md rounded-2xl border border-[var(--lg-border)] p-5 backdrop-blur-sm shadow-2xl space-y-4"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 94%, transparent)',
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h2
                  id="delete-project-title"
                  className="text-base font-semibold text-[var(--text-primary)] font-telugu"
                >
                  Permanently delete &lsquo;{deleteTarget.title}&rsquo;?
                </h2>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  This removes the project and its scenes, beats, shots, and linked workspace records from local SQLite. Type the exact project name below to confirm.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                disabled={deleting}
                onClick={() => {
                  setDeleteTarget(null);
                  setConfirmDeleteInput('');
                }}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="confirm-delete-project-input"
                className="block text-[11px] font-mono-time text-[var(--text-secondary)]"
              >
                Type <span className="text-[var(--text-primary)] font-semibold">{deleteTarget.title}</span> to unlock deletion:
              </label>
              <input
                id="confirm-delete-project-input"
                type="text"
                autoFocus
                value={confirmDeleteInput}
                onChange={(e) => setConfirmDeleteInput(e.target.value)}
                placeholder={deleteTarget.title}
                className="w-full h-9 px-3 rounded-xl text-xs bg-[var(--lg-input-bg)] border border-[var(--lg-border)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#E5484D]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={deleting}
                onClick={() => {
                  setDeleteTarget(null);
                  setConfirmDeleteInput('');
                }}
              >
                Cancel
              </Button>
              <button
                type="button"
                disabled={deleting || confirmDeleteInput.trim() !== deleteTarget.title.trim()}
                onClick={handleConfirmDelete}
                data-testid="dashboard-confirm-delete-btn"
                className="inline-flex items-center gap-1.5 rounded-full px-4 h-8 text-xs font-semibold text-white bg-[#C43038] hover:bg-[#a9262d] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleting ? 'Deleting…' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalOpen && (
        <ProjectFormModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          onSaved={(saved) => {
            setModalOpen(false);
            loadLibrary();
            onProjectsChanged();
            onSelectProject(saved);
          }}
        />
      )}
    </div>
  );
};
