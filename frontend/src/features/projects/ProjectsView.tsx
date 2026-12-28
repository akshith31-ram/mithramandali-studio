import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { formatDistanceToNow } from 'date-fns';
import { useDropzone } from 'react-dropzone';
import { toast } from 'sonner';
import {
  Archive,
  ArchiveRestore,
  Camera,
  Cloud,
  Copy,
  Download,
  Edit3,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  LayoutGrid,
  Lightbulb,
  MoreVertical,
  Plus,
  Search,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, formatBytes, mediaUrl } from '@/lib/api';
import { ModuleId, Project } from '@/lib/types';
import { Badge, Button, Input, Panel, SectionHeader, Select } from '@/components/ui/primitives';
import { FolderSheet, StudioBinderLookbook } from '@/components/ui/StudioBinderLookbook';
import { EmptyState } from '@/components/shared/StudioChrome';
import { HighlightMatch, useFuseSearch } from '@/features/story-lab/fuseSearch';
import { ImportBackupModal } from './ImportBackupModal';
import { ProjectFormModal } from './ProjectFormModal';
import { parseRuntimeSeconds, SlateTable } from './SlateTable';
import { WorkspaceDrawer } from './WorkspaceDrawer';

interface Props {
  activeProjectId: string | null;
  onSelectProject: (project: Project, navigateTo?: ModuleId) => void;
  onProjectsChanged: () => void;
}

type SortKey = 'updated' | 'readiness' | 'runtime' | 'disk' | 'title';

const SlateCard: React.FC<{
  project: Project;
  matches?: ReturnType<typeof useFuseSearch<Project>>[number]['matches'];
  isActive: boolean;
  onSelect: (p: Project, mod?: ModuleId) => void;
  onOpenWorkspace: (p: Project) => void;
  onEdit: (p: Project) => void;
  onDuplicate: (p: Project) => void;
  onBackup: (p: Project) => void;
  onOpenFolder: (p: Project) => void;
  onArchiveToggle: (p: Project) => void;
  onDelete: (p: Project) => void;
  onPosterChanged: () => Promise<void>;
}> = ({
  project: p,
  matches,
  isActive,
  onSelect,
  onOpenWorkspace,
  onEdit,
  onDuplicate,
  onBackup,
  onOpenFolder,
  onArchiveToggle,
  onDelete,
  onPosterChanged,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [uploadingPoster, setUploadingPoster] = useState(false);

  const posterRel = p.poster_path || p.cover_image_path;
  const readiness = p.progress?.readiness_score ?? p.progress?.completion_pct ?? 0;
  const diskBytes = p.storage_summary?.total_bytes ?? 0;
  const accent = p.accent_color || '#8F171B';

  const handlePosterUpload = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      setUploadingPoster(true);
      try {
        const fd = new FormData();
        fd.append('file', f);
        await apiFetch(`/api/projects/${p.id}/poster`, { method: 'POST', body: fd });
        toast.success(`Updated poster for "${p.title}"`);
        await onPosterChanged();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Poster upload failed.');
      } finally {
        setUploadingPoster(false);
      }
    },
    [p.id, p.title, onPosterChanged]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'] },
    maxFiles: 1,
    maxSize: 5 * 1024 * 1024,
    noClick: Boolean(posterRel),
    onDropAccepted: handlePosterUpload,
    onDropRejected: (rejs) => {
      toast.error(rejs[0]?.errors[0]?.message || 'Poster must be PNG/JPG/WEBP under 5 MB.');
    },
  });

  const handleRemovePoster = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await apiFetch(`/api/projects/${p.id}/poster`, { method: 'DELETE' });
    toast.success('Reverted to clapperboard cover.');
    await onPosterChanged();
  };

  const handleCopySlug = async () => {
    await navigator.clipboard.writeText(p.slug);
    toast.success(`Copied slug: ${p.slug}`);
  };

  const stageSummaryTitle = p.progress
    ? `Characters: ${p.progress.characters_count} • Mind Maps: ${p.progress.mind_maps_count ?? 0} • Beats: ${p.progress.beats_count} • Scenes: ${p.progress.scenes_count} • Audio: ${p.progress.audio_tracks_count} • Shots: ${p.progress.shots_count} • Boards: ${p.progress.storyboard_panels_count} • Tasks: ${p.progress.tasks_total}`
    : '';

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
    >
      <Panel
        className={`h-full flex flex-col justify-between transition-colors relative ${
          isActive ? 'border-[var(--mandali-gold)] ring-1 ring-[var(--mandali-gold)]/30' : 'hover:border-[var(--border-strong)]'
        }`}
      >
        <div>
          {/* Top Poster / Clapperboard Visual Cover with Drag + Ctrl+V Dropzone */}
          <div
            {...getRootProps()}
            tabIndex={0}
            title="Drag & drop or focus and press Ctrl+V to upload poster"
            className={`h-36 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] relative overflow-hidden flex flex-col justify-between focus:outline-none focus:ring-1 focus:ring-[var(--mandali-gold)] ${
              isDragActive ? 'ring-2 ring-[var(--mandali-gold)]' : ''
            }`}
          >
            <input {...getInputProps()} />
            {posterRel ? (
              <>
                <img
                  src={mediaUrl(p.slug, posterRel)}
                  alt={p.title}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/30 pointer-events-none" />
                <button
                  type="button"
                  onClick={handleRemovePoster}
                  title="Remove poster image"
                  className="absolute top-2 right-2 p-1 rounded bg-black/70 text-white hover:bg-[var(--mithra-red)] cursor-pointer z-10"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <>
                {/* Stylized Clapperboard Header Stripes */}
                <div
                  className="h-4 w-full shrink-0 opacity-90"
                  style={{
                    backgroundImage: `repeating-linear-gradient(-45deg, ${accent}, ${accent} 10px, #111216 10px, #111216 20px)`,
                  }}
                />
                <div className="flex-1 px-4 py-2 flex flex-col justify-center items-start gap-1">
                  <div className="text-[10px] font-mono-time uppercase tracking-[0.16em] text-[var(--mandali-gold-ink)]">
                    {p.project_type} • {p.aspect_ratio || '16:9'} • {p.target_duration}
                  </div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {uploadingPoster ? 'Uploading poster…' : 'Drop poster or Ctrl+V to customize'}
                  </div>
                </div>
              </>
            )}

            <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5 z-10">
              <Badge tone={p.is_archived ? 'muted' : 'red'}>{p.status}</Badge>
              {isActive && <Badge tone="gold">Active Workspace</Badge>}
            </div>

            <div className="absolute bottom-2 right-2.5 z-10 flex items-center gap-1.5">
              <Badge tone={p.drive_linked ? 'green' : 'muted'}>
                <Cloud className="w-2.5 h-2.5 mr-1" />
                {p.drive_linked ? 'Drive Linked' : 'Local-Only'}
              </Badge>
            </div>
          </div>

          {/* Primary Metadata: Title FIRST, demoted copyable slug */}
          <div className="p-4 space-y-2.5">
            <div>
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelect(p, 'dashboard')}
                  className="text-left text-base font-semibold text-[var(--text-primary)] hover:text-[var(--mandali-gold-ink)] leading-snug cursor-pointer"
                >
                  <HighlightMatch text={p.title} matches={matches} fieldKey="title" />
                </button>
                <span className="text-[11px] font-mono-time text-[var(--text-secondary)] shrink-0">
                  {p.target_duration}
                </span>
              </div>

              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-[10px] font-mono-time text-[var(--text-muted)] truncate">
                  <HighlightMatch text={p.slug} matches={matches} fieldKey="slug" />
                </span>
                <button
                  type="button"
                  onClick={handleCopySlug}
                  title="Copy folder slug"
                  className="text-[var(--text-muted)] hover:text-[var(--mandali-gold)] cursor-pointer shrink-0"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="text-xs text-[var(--mandali-gold-ink)]">
              {p.project_type} • <HighlightMatch text={p.language} matches={matches} fieldKey="language" />{' '}
              {p.genre && (
                <>
                  • <HighlightMatch text={p.genre} matches={matches} fieldKey="genre" />
                </>
              )}
            </div>

            {(p.logline_short || p.short_description) && (
              <p className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                {p.logline_short || p.short_description}
              </p>
            )}

            {/* Weighted Readiness & 8-Stage Counts Strip */}
            {p.progress && (
              <div className="pt-1 space-y-1.5" title={stageSummaryTitle}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-secondary)]">Weighted Readiness</span>
                  <span className="font-mono-time font-semibold text-[var(--mandali-gold-ink)]">
                    {readiness}%
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--mandali-gold)] transition-all duration-300"
                    style={{ width: `${readiness}%` }}
                  />
                </div>
                <div className="grid grid-cols-4 gap-1 text-[10px] font-mono-time text-[var(--text-muted)] pt-0.5">
                  <span>{p.progress.characters_count} Chars</span>
                  <span>{p.progress.mind_maps_count ?? 0} Maps</span>
                  <span>{p.progress.beats_count} Beats</span>
                  <span>{p.progress.scenes_count} Scenes</span>
                  <span>{p.progress.audio_tracks_count} Audio</span>
                  <span>{p.progress.shots_count} Shots</span>
                  <span>{p.progress.storyboard_panels_count} Boards</span>
                  <span>{p.progress.tasks_total} Tasks</span>
                </div>
              </div>
            )}

            {/* Storage & Backup Status Row */}
            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-[var(--border-subtle)]/60 text-[var(--text-muted)]">
              <button
                type="button"
                onClick={() => onOpenWorkspace(p)}
                className="inline-flex items-center gap-1 hover:text-[var(--mandali-gold-ink)] cursor-pointer font-mono-time"
              >
                <HardDrive className="w-3 h-3 text-[var(--mandali-gold)]" />
                {formatBytes(diskBytes)}
              </button>
              <span>
                Backup:{' '}
                {p.last_backup_at
                  ? formatDistanceToNow(new Date(p.last_backup_at), { addSuffix: true })
                  : 'Never'}
              </span>
            </div>
          </div>
        </div>

        {/* Footer Actions + Quick Jumps + ••• Menu */}
        <div className="px-3.5 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 flex items-center justify-between gap-1.5 relative">
          <div className="flex items-center gap-1 min-w-0">
            <Button
              size="sm"
              variant={isActive ? 'gold' : 'primary'}
              onClick={() => onSelect(p, 'dashboard')}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {isActive ? 'Active' : 'Set Active'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onSelect(p, 'story-lab')}
              title="Story Lab"
            >
              <Lightbulb className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onSelect(p, 'screenplay')}
              title="Screenplay"
            >
              <FileText className="w-3.5 h-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onSelect(p, 'shot-list')}
              title="Shots"
            >
              <Camera className="w-3.5 h-3.5" />
            </Button>
          </div>

          <div className="relative">
            <Button
              size="sm"
              variant="secondary"
              aria-label={`More actions for ${p.title}`}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </Button>
            {menuOpen && (
              <div className="absolute right-0 bottom-9 z-30 w-52 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 space-y-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenWorkspace(p);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer text-[var(--mandali-gold-ink)] font-medium"
                >
                  <HardDrive className="w-3.5 h-3.5" /> Workspace & Storage
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(p);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit Details
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDuplicate(p);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Duplicate Slate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onBackup(p);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Backup .zip
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenFolder(p);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Open Local Folder
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onArchiveToggle(p);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                >
                  {p.is_archived ? (
                    <>
                      <ArchiveRestore className="w-3.5 h-3.5" /> Restore Slate
                    </>
                  ) : (
                    <>
                      <Archive className="w-3.5 h-3.5" /> Archive Slate
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete(p);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[var(--mithra-red-soft)] text-[var(--status-danger)] flex items-center gap-2 cursor-pointer border-t border-[var(--border-subtle)] mt-1 pt-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Permanently
                </button>
              </div>
            )}
          </div>
        </div>
      </Panel>
    </motion.div>
  );
};

export const ProjectsView: React.FC<Props> = ({
  activeProjectId,
  onSelectProject,
  onProjectsChanged,
}) => {
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [filter, setFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [formatFilter, setFormatFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('updated');
  const [viewMode, setViewMode] = useState<'binder' | 'cards' | 'table'>(() => {
    try {
      const saved = localStorage.getItem('mm_projects_view');
      if (saved === 'folders') return 'binder';
      if (saved === 'binder' || saved === 'cards' || saved === 'table') return saved;
    } catch {
      // ignore
    }
    return 'binder';
  });
  const [selectedBinderId, setSelectedBinderId] = useState<string | null>(activeProjectId);
  const [binderThumb, setBinderThumb] = useState<string | undefined>(undefined);

  const changeViewMode = (mode: 'binder' | 'cards' | 'table') => {
    setViewMode(mode);
    try {
      localStorage.setItem('mm_projects_view', mode);
    } catch {
      // ignore
    }
  };
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [drawerProject, setDrawerProject] = useState<Project | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [confirmSlugInput, setConfirmSlugInput] = useState('');

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const list = await apiFetch<Project[]>('/api/projects?archived=all');
      setAllProjects(list);
      setDrawerProject((cur) => (cur ? list.find((x) => x.id === cur.id) || null : null));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const activeCount = useMemo(() => allProjects.filter((p) => !p.is_archived).length, [allProjects]);
  const archivedCount = useMemo(() => allProjects.filter((p) => p.is_archived).length, [allProjects]);

  const tabFiltered = useMemo(() => {
    return allProjects.filter((p) => {
      if (filter === 'active' && p.is_archived) return false;
      if (filter === 'archived' && !p.is_archived) return false;
      if (formatFilter && (p.format_preset || p.project_type) !== formatFilter) return false;
      if (statusFilter && p.status.toLowerCase() !== statusFilter.toLowerCase()) return false;
      return true;
    });
  }, [allProjects, filter, formatFilter, statusFilter]);

  const fuseKeys = useMemo(
    () => [
      { name: 'title', weight: 0.45 },
      { name: 'genre', weight: 0.2 },
      { name: 'language', weight: 0.15 },
      { name: 'slug', weight: 0.1 },
      { name: 'logline_short', weight: 0.1 },
    ],
    []
  );

  const searchHits = useFuseSearch(tabFiltered, fuseKeys, query);

  const sortedHits = useMemo(() => {
    if (query.trim()) return searchHits;
    const copy = [...searchHits];
    copy.sort((a, b) => {
      const pa = a.item;
      const pb = b.item;
      if (sortBy === 'readiness') {
        return (
          (pb.progress?.readiness_score ?? pb.progress?.completion_pct ?? 0) -
          (pa.progress?.readiness_score ?? pa.progress?.completion_pct ?? 0)
        );
      }
      if (sortBy === 'runtime') {
        return parseRuntimeSeconds(pb.target_duration) - parseRuntimeSeconds(pa.target_duration);
      }
      if (sortBy === 'disk') {
        return (pb.storage_summary?.total_bytes ?? 0) - (pa.storage_summary?.total_bytes ?? 0);
      }
      if (sortBy === 'title') {
        return pa.title.localeCompare(pb.title);
      }
      return (
        new Date(pb.last_activity_at || pb.updated_at).getTime() -
        new Date(pa.last_activity_at || pa.updated_at).getTime()
      );
    });
    return copy;
  }, [searchHits, sortBy, query]);

  const selectedBinderProject = useMemo(() => {
    if (sortedHits.length === 0) return null;
    return (
      sortedHits.find((h) => h.item.id === selectedBinderId)?.item ||
      sortedHits.find((h) => h.item.id === activeProjectId)?.item ||
      sortedHits[0].item
    );
  }, [sortedHits, selectedBinderId, activeProjectId]);

  useEffect(() => {
    if (activeProjectId) setSelectedBinderId((cur) => cur || activeProjectId);
  }, [activeProjectId]);

  useEffect(() => {
    if (!selectedBinderProject) {
      setBinderThumb(undefined);
      return;
    }
    const posterRel = selectedBinderProject.poster_path || selectedBinderProject.cover_image_path;
    let cancelled = false;
    apiFetch<Array<{ thumbnail_path?: string; artwork_path?: string }>>(
      `/api/projects/${selectedBinderProject.id}/storyboards`
    )
      .then((panels) => {
        if (cancelled) return;
        const hit = (panels || []).find((x) => x.artwork_path || x.thumbnail_path);
        const rel = hit?.artwork_path || hit?.thumbnail_path;
        if (rel) {
          setBinderThumb(mediaUrl(selectedBinderProject.slug, rel));
        } else if (posterRel) {
          setBinderThumb(mediaUrl(selectedBinderProject.slug, posterRel));
        } else {
          setBinderThumb(undefined);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBinderThumb(posterRel ? mediaUrl(selectedBinderProject.slug, posterRel) : undefined);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBinderProject?.id, selectedBinderProject?.slug, selectedBinderProject?.poster_path, selectedBinderProject?.cover_image_path]);

  const handleDuplicate = async (p: Project) => {
    const dup = await apiFetch<Project>(`/api/projects/${p.id}/duplicate`, { method: 'POST' });
    toast.success(`Duplicated as "${dup.title}"`);
    await loadProjects();
    onProjectsChanged();
    onSelectProject(dup);
  };

  const handleBackup = async (p: Project) => {
    const res = await apiFetch<{ filename: string; bytes: number }>(
      `/api/projects/${p.id}/backup`,
      { method: 'POST' }
    );
    toast.success(`Backup saved: ${res.filename} (${formatBytes(res.bytes)})`);
    await loadProjects();
  };

  const handleOpenFolder = async (p: Project) => {
    const res = await apiFetch<{ opened: boolean; path: string }>(
      `/api/projects/${p.id}/open-folder`,
      { method: 'POST' }
    );
    toast.info(res.opened ? `Opened ${res.path}` : `Workspace path: ${res.path}`);
  };

  const handleArchiveToggle = async (p: Project) => {
    const updated = await apiFetch<Project>(`/api/projects/${p.id}/archive`, {
      method: 'PATCH',
      body: JSON.stringify({ is_archived: !p.is_archived }),
    });
    toast.success(updated.is_archived ? `Archived "${updated.title}"` : `Restored "${updated.title}"`);
    await loadProjects();
    onProjectsChanged();
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || confirmSlugInput.trim() !== deleteTarget.slug) return;
    await apiFetch(
      `/api/projects/${deleteTarget.id}?confirm_slug=${encodeURIComponent(confirmSlugInput.trim())}`,
      { method: 'DELETE' }
    );
    toast.success(`Deleted "${deleteTarget.title}" permanently.`);
    setDeleteTarget(null);
    setConfirmSlugInput('');
    await loadProjects();
    onProjectsChanged();
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        eyebrow="Slate Management"
        title="Projects & Independent Workspaces"
        subtitle="Each slate isolates its own SQLite story graph, screenplay, audio, shots, assets, backups, and Drive links."
        actions={
          <>
            <Button variant="secondary" onClick={() => setRestoreOpen(true)}>
              <Upload className="w-4 h-4 text-[var(--mandali-gold)]" /> Import Backup (.zip)
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              New Slate
            </Button>
          </>
        }
      />

      {/* Filter & View Toolbar */}
      <Panel className="p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={filter === 'active' ? 'gold' : 'secondary'}
              onClick={() => setFilter('active')}
            >
              Active Slates ({activeCount})
            </Button>
            <Button
              size="sm"
              variant={filter === 'archived' ? 'gold' : 'secondary'}
              onClick={() => setFilter('archived')}
            >
              Archived ({archivedCount})
            </Button>
            <Button
              size="sm"
              variant={filter === 'all' ? 'gold' : 'secondary'}
              onClick={() => setFilter('all')}
            >
              All Projects ({allProjects.length})
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56 sm:w-64">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, genre, language, slug…"
                className="pl-8"
              />
            </div>

            <div className="w-36">
              <Select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortKey)}>
                <option value="updated">Recently Updated</option>
                <option value="readiness">Readiness %</option>
                <option value="runtime">Runtime</option>
                <option value="disk">Disk Size</option>
                <option value="title">Title (A–Z)</option>
              </Select>
            </div>

            <div className="flex items-center gap-1 border border-[var(--border-subtle)] rounded-[5px] p-0.5 bg-[var(--bg-canvas)]">
              <Button
                size="sm"
                variant={viewMode === 'binder' ? 'gold' : 'ghost'}
                onClick={() => changeViewMode('binder')}
                data-testid="projects-view-binder-btn"
              >
                <FolderOpen className="w-3.5 h-3.5" /> Binder
              </Button>
              <Button
                size="sm"
                variant={viewMode === 'cards' ? 'gold' : 'ghost'}
                onClick={() => changeViewMode('cards')}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Cards
              </Button>
              <Button
                size="sm"
                variant={viewMode === 'table' ? 'gold' : 'ghost'}
                onClick={() => changeViewMode('table')}
              >
                <Table2 className="w-3.5 h-3.5" /> Table
              </Button>
            </div>
          </div>
        </div>

        {/* Format & Status Quick Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]/60">
          <span className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)] mr-1">
            Format:
          </span>
          {[
            { id: '', label: 'All' },
            { id: 'short_film', label: 'Short Film' },
            { id: 'teaser', label: 'Teaser' },
            { id: 'reel', label: 'Reel' },
            { id: 'youtube', label: 'YouTube' },
            { id: 'feature', label: 'Feature' },
          ].map((f) => (
            <button
              key={f.id || 'all-fmt'}
              type="button"
              onClick={() => setFormatFilter(formatFilter === f.id ? '' : f.id)}
              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                formatFilter === f.id
                  ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {f.label}
            </button>
          ))}

          <span className="h-3 w-px bg-[var(--border-subtle)] mx-1" />
          <span className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)] mr-1">
            Status:
          </span>
          {['', 'developing', 'pre_production', 'production', 'post', 'released'].map((st) => (
            <button
              key={st || 'all-st'}
              type="button"
              onClick={() => setStatusFilter(statusFilter === st ? '' : st)}
              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                statusFilter === st
                  ? 'bg-[var(--mithra-red-soft)] border-[var(--mithra-red)] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {st ? st.replace('_', ' ') : 'All'}
            </button>
          ))}
        </div>
      </Panel>

      {loading ? (
        <div className="text-sm text-[var(--text-secondary)] py-10 text-center">
          Loading studio slates…
        </div>
      ) : sortedHits.length === 0 ? (
        <EmptyState
          icon={<Film className="w-5 h-5" />}
          title="No slates match this view"
          description="Create a new filmmaking slate using a starter template or import an existing portable .zip backup."
          action={
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setRestoreOpen(true)}>
                <Upload className="w-4 h-4" /> Import Backup
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setModalOpen(true);
                }}
              >
                <Plus className="w-4 h-4" /> New Slate
              </Button>
            </div>
          }
        />
      ) : viewMode === 'binder' && selectedBinderProject ? (
        <div className="space-y-3" data-testid="projects-binder-hero">
          {/* Slate Selector Strip + Quick Actions */}
          <Panel className="p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {sortedHits.map(({ item: p }) => {
                const isSelected = p.id === selectedBinderProject.id;
                const isActive = p.id === activeProjectId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedBinderId(p.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="font-telugu truncate max-w-[180px]">{p.title}</span>
                    {isActive && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[var(--mandali-gold)] shrink-0"
                        aria-label="Active slate"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <Button
                size="sm"
                variant={selectedBinderProject.id === activeProjectId ? 'gold' : 'primary'}
                onClick={() => onSelectProject(selectedBinderProject, 'dashboard')}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {selectedBinderProject.id === activeProjectId ? 'Active Slate' : 'Set Active'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setEditing(selectedBinderProject);
                  setModalOpen(true);
                }}
              >
                <Edit3 className="w-3.5 h-3.5" /> Edit
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleArchiveToggle(selectedBinderProject)}
              >
                {selectedBinderProject.is_archived ? (
                  <>
                    <ArchiveRestore className="w-3.5 h-3.5" /> Restore
                  </>
                ) : (
                  <>
                    <Archive className="w-3.5 h-3.5" /> Archive
                  </>
                )}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDeleteTarget(selectedBinderProject);
                  setConfirmSlugInput('');
                }}
              >
                <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
              </Button>
            </div>
          </Panel>

          {/* Hero Physical Pre-Production Binder (exact untouched StudioBinderLookbook) */}
          {(() => {
            const p = selectedBinderProject;
            const year = p.created_at ? new Date(p.created_at).getFullYear() : 2026;
            const readiness = p.progress?.readiness_score ?? p.progress?.completion_pct ?? 0;
            const navTargets: ModuleId[] = ['story-lab', 'screenplay', 'storyboard', 'export-center'];
            const binderSheets: FolderSheet[] = [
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
                image: binderThumb,
              },
              {
                code: '04 · EXPORT',
                title: 'Deliverables',
                detail: `${p.progress?.tasks_total ?? 0} tasks · ${readiness}% ready`,
              },
            ];
            return (
              <StudioBinderLookbook
                title={p.title.toUpperCase()}
                subtitle={`${(p.project_type || 'SHORT FILM').toUpperCase()} · PRE-PRODUCTION BINDER`}
                line={`MITHRAMANDALI STUDIO · ${year}`}
                footer="LOCAL SQLITE ARCHIVE"
                wordmark="MM"
                openLabel="OPEN BINDER"
                closeLabel="CLOSE BINDER"
                height="490px"
                sheets={binderSheets}
                onSheetClick={(_sheet, idx) =>
                  onSelectProject(p, navTargets[idx] || 'dashboard')
                }
              />
            );
          })()}
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {sortedHits.map((hit) => (
            <SlateCard
              key={hit.item.id}
              project={hit.item}
              matches={hit.matches}
              isActive={hit.item.id === activeProjectId}
              onSelect={onSelectProject}
              onOpenWorkspace={setDrawerProject}
              onEdit={(p) => {
                setEditing(p);
                setModalOpen(true);
              }}
              onDuplicate={handleDuplicate}
              onBackup={handleBackup}
              onOpenFolder={handleOpenFolder}
              onArchiveToggle={handleArchiveToggle}
              onDelete={(p) => {
                setDeleteTarget(p);
                setConfirmSlugInput('');
              }}
              onPosterChanged={async () => {
                await loadProjects();
                onProjectsChanged();
              }}
            />
          ))}
        </div>
      ) : (
        <SlateTable
          data={sortedHits.map((h) => h.item)}
          activeProjectId={activeProjectId}
          onSelectProject={onSelectProject}
          onOpenWorkspace={setDrawerProject}
          onEdit={(p) => {
            setEditing(p);
            setModalOpen(true);
          }}
          onArchiveToggle={handleArchiveToggle}
          onDelete={(p) => {
            setDeleteTarget(p);
            setConfirmSlugInput('');
          }}
        />
      )}

      {modalOpen && (
        <ProjectFormModal
          open={modalOpen}
          initial={editing}
          onClose={() => setModalOpen(false)}
          onSaved={async (saved) => {
            await loadProjects();
            onProjectsChanged();
            onSelectProject(saved);
          }}
        />
      )}

      <ImportBackupModal
        open={restoreOpen}
        onClose={() => setRestoreOpen(false)}
        onRestored={async (restored) => {
          await loadProjects();
          onProjectsChanged();
          onSelectProject(restored);
        }}
      />

      <WorkspaceDrawer
        project={drawerProject}
        onClose={() => setDrawerProject(null)}
        onRefresh={async () => {
          await loadProjects();
          onProjectsChanged();
        }}
        onOpenRestoreModal={() => setRestoreOpen(true)}
        onNavigate={(mod) => {
          if (drawerProject) onSelectProject(drawerProject, mod);
        }}
        onDeleted={async () => {
          await loadProjects();
          onProjectsChanged();
        }}
      />

      {/* Guarded Type-Slug-To-Delete Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <Panel
            className="w-full max-w-md p-5 space-y-4 border-[var(--status-danger)]/50"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  Delete Slate Permanently?
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  This permanently deletes <strong>{deleteTarget.title}</strong> and its local workspace folder. Archive instead if you want to keep files.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Type exact slug{' '}
                <code className="font-mono-time text-[var(--mandali-gold-ink)]">
                  {deleteTarget.slug}
                </code>{' '}
                to confirm:
              </div>
              <Input
                value={confirmSlugInput}
                onChange={(e) => setConfirmSlugInput(e.target.value)}
                placeholder={deleteTarget.slug}
                className="font-mono-time text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={confirmSlugInput.trim() !== deleteTarget.slug}
                onClick={handleDeleteConfirm}
              >
                Delete Permanently
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
