import React, { useMemo, useRef, useState } from 'react';
import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import {
  columnVisibilityFeature,
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  ArrowUpDown,
  Clapperboard,
  Columns3,
  Copy,
  Edit3,
  ExternalLink,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { ProjectWorkspaceSummary } from '@/lib/googleWorkspace';
import { ShotItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import {
  getNextVfxStage,
  getVfxStageMeta,
  loadVfxStageMap,
  setVfxStage,
  VFX_STAGES,
  VfxStageId,
  vfxSyncKey,
} from '@/lib/vfxPipeline';
import {
  formatPriorityLabel,
  getNextStatus,
  LENS_PRESETS,
  PRIORITY_OPTIONS,
  safeJsonParseArray,
  ShotTakeEntry,
  statusBadgeTone,
} from './shotListUtils';

const shotFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
  },
  columnVisibilityFeature,
});

const columnHelper = createColumnHelper<typeof shotFeatures, ShotItem>();

const TOGGLEABLE_COLS = [
  { id: 'thumb', label: 'Thumbnail' },
  { id: 'movement', label: 'Movement & Support' },
  { id: 'fps', label: 'FPS' },
  { id: 'lighting', label: 'Lighting' },
  { id: 'vfx', label: 'VFX / 3D' },
  { id: 'audio_cue', label: 'Audio Cue' },
  { id: 'timing', label: 'Timing' },
  { id: 'subject_loc', label: 'Subject / Loc' },
  { id: 'setup_day', label: 'Setup / Day' },
  { id: 'priority', label: 'Priority' },
  { id: 'takes', label: 'Takes' },
];

interface SortableShotRowProps {
  id: string;
  index: number;
  cells: React.ReactNode;
}

const SortableShotRow: React.FC<SortableShotRowProps> = ({ id, index, cells }) => {
  const { ref, handleRef, isDragging } = useSortable({ id, index });
  return (
    <tr
      ref={ref}
      style={{ opacity: isDragging ? 0.55 : 1 }}
      className="hover:bg-[var(--bg-elevated)]/45 transition-colors"
    >
      <td className="w-7 px-2 py-2.5 align-middle text-[var(--text-muted)]">
        <StudioTooltip label="Drag to reorder">
          <span
            ref={handleRef}
            className="inline-flex cursor-grab active:cursor-grabbing rounded p-0.5 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>
        </StudioTooltip>
      </td>
      {cells}
    </tr>
  );
};

interface ShotTableViewProps {
  projectId: string;
  shots: ShotItem[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  workspace: ProjectWorkspaceSummary | null;
  onSetMode: boolean;
  onPreviewThumb: (url: string, title: string) => void;
  onInlineUpdate: (shotId: string, patch: Partial<ShotItem>) => Promise<void>;
  onQuickTake: (shot: ShotItem, status: 'ok' | 'circle') => Promise<void>;
  onOpenStoryboard: (shotId: string) => Promise<void>;
  onEditShot: (shot: ShotItem) => void;
  onDuplicateShot: (shotId: string) => Promise<void>;
  onDeleteShot: (shot: ShotItem) => Promise<void>;
  onReorderShots: (orderedIds: string[]) => Promise<void>;
}

export const ShotTableView: React.FC<ShotTableViewProps> = ({
  projectId,
  shots,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  workspace,
  onSetMode,
  onPreviewThumb,
  onInlineUpdate,
  onQuickTake,
  onOpenStoryboard,
  onEditShot,
  onDuplicateShot,
  onDeleteShot,
  onReorderShots,
}) => {
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [vfxFilter, setVfxFilter] = useState<'all' | VfxStageId>('all');
  const [vfxMap, setVfxMap] = useState<Record<string, VfxStageId>>(() => loadVfxStageMap(projectId));
  const [orderedShots, setOrderedShots] = useState<ShotItem[]>(shots);
  const snapshotRef = useRef<ShotItem[] | null>(null);
  const orderedRef = useRef<ShotItem[]>(shots);

  React.useEffect(() => {
    setVfxMap(loadVfxStageMap(projectId));
    const onSync = () => setVfxMap(loadVfxStageMap(projectId));
    window.addEventListener('mm:vfx-stages-changed', onSync);
    return () => window.removeEventListener('mm:vfx-stages-changed', onSync);
  }, [projectId]);

  const finalVfxCount = useMemo(
    () => shots.filter((s) => (vfxMap[vfxSyncKey(s.shot_code, s.id)] || 'raw') === 'final').length,
    [shots, vfxMap]
  );

  React.useEffect(() => {
    const base =
      vfxFilter === 'all'
        ? shots
        : shots.filter((s) => (vfxMap[vfxSyncKey(s.shot_code, s.id)] || 'raw') === vfxFilter);
    setOrderedShots(base);
    orderedRef.current = base;
  }, [shots, vfxFilter, vfxMap]);

  const allChecked = orderedShots.length > 0 && selectedIds.length === orderedShots.length;

  const columns = useMemo(
    () =>
      columnHelper.columns([
      columnHelper.display({
        id: 'select',
        header: () => (
          <input
            type="checkbox"
            checked={allChecked}
            onChange={onToggleSelectAll}
            className="accent-[var(--mandali-gold)]"
            aria-label="Select all shots"
          />
        ),
        cell: (ctx) => (
          <input
            type="checkbox"
            checked={selectedIds.includes(ctx.row.original.id)}
            onChange={() => onToggleSelect(ctx.row.original.id)}
            className="accent-[var(--mandali-gold)]"
            aria-label={`Select shot ${ctx.row.original.shot_code || ctx.row.original.shot_number}`}
          />
        ),
      }),
      columnHelper.display({
        id: 'thumb',
        header: () => 'Frame',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return sh.storyboard_thumbnail_url ? (
            <div className="relative group/thumb inline-block">
              <button
                type="button"
                onClick={() => onPreviewThumb(sh.storyboard_thumbnail_url, sh.title)}
                aria-label={`Enlarge frame for ${sh.title}`}
                className="block h-9 w-16 overflow-hidden rounded border border-[var(--border-subtle)] bg-black hover:border-[var(--mandali-gold)] cursor-pointer transition-colors"
              >
                <img src={sh.storyboard_thumbnail_url} alt="" className="h-full w-full object-cover" />
              </button>
              <div
                aria-hidden="true"
                className="pointer-events-none hidden group-hover/thumb:block fixed sm:absolute left-full top-1/2 -translate-y-1/2 ml-2.5 z-40 w-56 rounded-[12px] lg-modal p-1.5 shadow-2xl"
              >
                <img
                  src={sh.storyboard_thumbnail_url}
                  alt=""
                  className="w-full aspect-video rounded-[8px] object-cover bg-black"
                />
                <div className="px-1 pt-1 flex items-center justify-between gap-2 text-[10px] font-mono-time">
                  <span className="text-[var(--mandali-gold-ink)] truncate">
                    Sc {sh.scene_number_label}/{sh.shot_code || sh.shot_number}
                  </span>
                  <span className="text-[var(--text-muted)] shrink-0">{sh.shot_size}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-9 w-16 items-center justify-center rounded border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)]">
              <ImageIcon className="h-3.5 w-3.5" />
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => `${r.scene_number_label}-${r.shot_code || r.shot_number}`, {
        id: 'shot_code',
        header: () => 'Sc / Shot',
        sortFn: 'alphanumeric',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="font-mono text-xs font-semibold whitespace-nowrap text-[var(--mandali-gold)]">
              Sc {sh.scene_number_label} / {sh.shot_code || sh.shot_number}
            </div>
          );
        },
      }),
      columnHelper.accessor('title', {
        id: 'title',
        header: () => 'Title & Action',
        sortFn: 'alphanumeric',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="max-w-[230px]">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-semibold text-[var(--text-primary)]">{sh.title}</span>
                {sh.framing_mismatch_hint && (
                  <StudioTooltip label={sh.framing_mismatch_hint}>
                    <span className="shrink-0 text-amber-400 cursor-help">
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  </StudioTooltip>
                )}
              </div>
              {(sh.action || sh.description) && (
                <div className="line-clamp-1 font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-[11px] text-[var(--text-secondary)]">
                  {sh.action || sh.description}
                </div>
              )}
              {(workspace?.drive_attachments || [])
                .filter((att) => att.metadata?.target_type === 'shot' && att.metadata?.target_id === sh.id)
                .map((att) => (
                  <a
                    key={att.id}
                    href={att.google_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 mr-1 inline-flex items-center gap-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--mandali-gold)] hover:underline"
                  >
                    <FolderOpen className="w-2.5 h-2.5" /> {att.title} <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                ))}
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => `${r.shot_size} ${r.lens_info}`, {
        id: 'framing',
        header: () => 'Framing & Lens',
        sortFn: 'alphanumeric',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="space-y-0.5 whitespace-nowrap">
              <div className="text-xs text-[var(--text-primary)]">
                {sh.shot_size} • {sh.camera_angle}
              </div>
              <select
                value={sh.lens_info || '35mm'}
                onChange={(e) => onInlineUpdate(sh.id, { lens_info: e.target.value })}
                className="h-5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 font-mono text-[10px] text-[var(--text-secondary)] focus:border-[var(--mandali-gold)] focus:outline-none"
                aria-label={`Lens for ${sh.title}`}
              >
                {!LENS_PRESETS.includes(sh.lens_info as never) && (
                  <option value={sh.lens_info}>{sh.lens_info}</option>
                )}
                {LENS_PRESETS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => `${r.camera_movement} ${r.camera_support}`, {
        id: 'movement',
        header: () => 'Movement & Support',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="whitespace-nowrap text-[11px]">
              <div className="text-[var(--text-primary)]">{sh.camera_movement}</div>
              <div className="text-[var(--text-muted)]">{sh.camera_support || 'Tripod'}</div>
            </div>
          );
        },
      }),
      columnHelper.accessor('fps', {
        id: 'fps',
        header: () => 'FPS',
        sortFn: 'basic',
        cell: (ctx) => (
          <span className="font-mono text-xs text-[var(--text-secondary)]">
            {ctx.row.original.fps || 24}fps
          </span>
        ),
      }),
      columnHelper.accessor('lighting', {
        id: 'lighting',
        header: () => 'Lighting',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="max-w-[160px] text-[11px]">
              <div className="truncate text-[var(--text-primary)]">{sh.lighting || sh.lighting_mood || 'Natural'}</div>
              {sh.lighting && <div className="text-[10px] text-[var(--text-muted)]">{sh.lighting_mood}</div>}
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => (r.vfx_required ? 'VFX' : ''), {
        id: 'vfx',
        header: () => 'VFX / 3D',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return sh.vfx_required ? (
            <div className="max-w-[150px]">
              <Badge tone="gold">
                <Sparkles className="mr-0.5 inline h-2.5 w-2.5" /> VFX
              </Badge>
              {(sh.vfx_notes || sh.vfx) && (
                <div className="mt-0.5 truncate text-[10px] text-[var(--text-secondary)]">
                  {sh.vfx_notes || sh.vfx}
                </div>
              )}
            </div>
          ) : (
            <span className="text-[11px] text-[var(--text-muted)]">—</span>
          );
        },
      }),
      columnHelper.accessor((r) => r.audio_cue_note || r.audio_cue || r.audio_marker_label, {
        id: 'audio_cue',
        header: () => 'Audio Cue',
        cell: (ctx) => {
          const sh = ctx.row.original;
          const lbl = sh.audio_cue_note || sh.audio_cue || sh.audio_marker_label;
          return lbl ? (
            <span className="inline-block max-w-[140px] truncate rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--mandali-gold)]">
              {lbl}
            </span>
          ) : (
            <span className="text-[11px] text-[var(--text-muted)]">—</span>
          );
        },
      }),
      columnHelper.accessor('estimated_duration_sec', {
        id: 'timing',
        header: () => 'Timing',
        sortFn: 'basic',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="font-mono text-[11px] whitespace-nowrap">
              <div>
                {sh.start_timestamp} → {sh.end_timestamp}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">{sh.estimated_duration_sec}s</div>
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => `${r.character_name} ${r.location_name}`, {
        id: 'subject_loc',
        header: () => 'Subject / Loc',
        cell: (ctx) => {
          const sh = ctx.row.original;
          const subj = sh.character_names?.length ? sh.character_names.join(', ') : sh.character_name || sh.subject;
          return (
            <div className="max-w-[150px] text-[11px]">
              <div className="truncate text-[var(--text-primary)]">{subj || '—'}</div>
              <div className="truncate text-[var(--text-muted)]">{sh.location_name || '—'}</div>
            </div>
          );
        },
      }),
      columnHelper.accessor((r) => `${r.setup_group} ${r.shoot_day}`, {
        id: 'setup_day',
        header: () => 'Setup / Day',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="text-[11px] whitespace-nowrap">
              <div className="text-[var(--text-primary)]">{sh.setup_group || '—'}</div>
              <div className="text-[var(--text-muted)]">{sh.shoot_day || '—'}</div>
            </div>
          );
        },
      }),
      columnHelper.accessor('priority', {
        id: 'priority',
        header: () => 'Priority',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <select
              value={sh.priority || 'standard'}
              onChange={(e) => onInlineUpdate(sh.id, { priority: e.target.value })}
              className="h-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 text-[11px] text-[var(--text-secondary)]"
              aria-label={`Priority for ${sh.title}`}
            >
              {!PRIORITY_OPTIONS.some((p) => p.value === sh.priority) && (
                <option value={sh.priority}>{sh.priority}</option>
              )}
              {PRIORITY_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          );
        },
      }),
      columnHelper.display({
        id: 'pipeline_stage',
        header: () => 'Pipeline',
        cell: (ctx) => {
          const sh = ctx.row.original;
          const syncId = vfxSyncKey(sh.shot_code, sh.id);
          const stageId = vfxMap[syncId] || 'raw';
          const meta = getVfxStageMeta(stageId);
          return (
            <button
              type="button"
              onClick={() => setVfxMap(setVfxStage(projectId, syncId, getNextVfxStage(stageId)))}
              title="Click to cycle 3D/VFX Pipeline Stage (syncs with Storyboard)"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold border cursor-pointer transition-transform active:scale-95"
              style={{
                color: meta.color,
                backgroundColor: meta.bg,
                borderColor: meta.border,
              }}
            >
              ● {meta.label}
            </button>
          );
        },
      }),
      columnHelper.accessor('status', {
        id: 'status',
        header: () => 'Status',
        sortFn: 'alphanumeric',
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <button
              type="button"
              onClick={() => onInlineUpdate(sh.id, { status: getNextStatus(sh.status) })}
              title="Click to cycle status"
              className="cursor-pointer"
            >
              <Badge tone={statusBadgeTone(sh.status)}>{sh.status}</Badge>
            </button>
          );
        },
      }),
      columnHelper.display({
        id: 'takes',
        header: () => 'Takes',
        cell: (ctx) => {
          const sh = ctx.row.original;
          const takes = safeJsonParseArray<ShotTakeEntry>(sh.takes_json);
          const circles = takes.filter((t) => t.status === 'circle').length;
          return (
            <div className="flex items-center gap-1.5 whitespace-nowrap">
              <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                {takes.length}t{circles > 0 ? ` (${circles}★)` : ''}
              </span>
              {onSetMode && (
                <>
                  <button
                    type="button"
                    onClick={() => onQuickTake(sh, 'ok')}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] hover:border-emerald-400"
                  >
                    +OK
                  </button>
                  <button
                    type="button"
                    onClick={() => onQuickTake(sh, 'circle')}
                    className="rounded border border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)] px-1.5 py-0.5 text-[10px] text-[var(--mandali-gold)]"
                  >
                    +★
                  </button>
                </>
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <span className="block text-right">Actions</span>,
        cell: (ctx) => {
          const sh = ctx.row.original;
          return (
            <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
              <Button size="sm" variant="secondary" onClick={() => onOpenStoryboard(sh.id)}>
                <Clapperboard className="h-3 w-3 text-[var(--mandali-gold)]" />
                Storyboard
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onEditShot(sh)}>
                <Edit3 className="h-3 w-3" />
                Edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onDuplicateShot(sh.id)}
                title="Duplicate shot"
                aria-label={`Duplicate ${sh.title}`}
              >
                <Copy className="h-3 w-3" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onDeleteShot(sh)}
                title="Delete shot"
                aria-label={`Delete ${sh.title}`}
              >
                <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
              </Button>
            </div>
          );
        },
      }),
      ]),
    [allChecked, selectedIds, workspace, onSetMode, onToggleSelectAll, onToggleSelect, vfxMap, projectId]
  );

  const table = useTable(
    {
      features: shotFeatures,
      columns,
      data: orderedShots,
      getRowId: (row) => row.id,
      initialState: {
        columnVisibility: {
          fps: false,
          lighting: false,
          vfx: false,
          audio_cue: false,
          setup_day: false,
          takes: onSetMode,
        },
      },
    },
    (state) => ({
      sorting: state.sorting,
      columnVisibility: state.columnVisibility,
    })
  );

  const visibleCols = table.state.columnVisibility;

  return (
    <Panel className="overflow-hidden">
      {/* 3D / VFX Pipeline Stage Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setVfxFilter('all')}
            className={`rounded-full px-2.5 py-0.5 text-[11px] border cursor-pointer transition-colors ${
              vfxFilter === 'all'
                ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)] font-semibold'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            All ({shots.length})
          </button>
          {VFX_STAGES.map((st) => {
            const active = vfxFilter === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setVfxFilter(st.id)}
                className="rounded-full px-2.5 py-0.5 text-[11px] border cursor-pointer transition-colors"
                style={{
                  color: active ? st.color : 'var(--text-muted)',
                  backgroundColor: active ? st.bg : 'var(--bg-surface)',
                  borderColor: active ? st.border : 'var(--border-subtle)',
                  fontWeight: active ? 600 : 400,
                }}
              >
                {st.label}
              </button>
            );
          })}
        </div>
        <span className="font-mono text-[11px] text-[#34D399]">
          {finalVfxCount} / {shots.length} Final
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-3.5 py-2">
        <span className="text-[11px] font-mono text-[var(--text-muted)]">
          {orderedShots.length} shot{orderedShots.length === 1 ? '' : 's'} • Drag handle to reorder • Click Status to cycle
        </span>
        <div className="relative">
          <Button size="sm" variant="secondary" onClick={() => setColMenuOpen((v) => !v)}>
            <Columns3 className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
            Columns
          </Button>
          {colMenuOpen && (
            <div className="absolute right-0 z-30 mt-1.5 w-48 space-y-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 shadow-xl">
              {TOGGLEABLE_COLS.map((c) => {
                const col = table.getColumn(c.id);
                if (!col) return null;
                const checked = visibleCols?.[c.id] !== false;
                return (
                  <label
                    key={c.id}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={col.getToggleVisibilityHandler()}
                      className="accent-[var(--mandali-gold)]"
                    />
                    {c.label}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <DragDropProvider
        onDragStart={() => {
          snapshotRef.current = orderedRef.current;
        }}
        onDragOver={(event) => {
          setOrderedShots((prev) => {
            const next = move(prev, event);
            orderedRef.current = next;
            return next;
          });
        }}
        onDragEnd={(event) => {
          if (event.canceled) {
            if (snapshotRef.current) {
              orderedRef.current = snapshotRef.current;
              setOrderedShots(snapshotRef.current);
            }
            snapshotRef.current = null;
            return;
          }
          snapshotRef.current = null;
          onReorderShots(orderedRef.current.map((s) => s.id));
        }}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  <th className="w-7 px-2 py-2.5" />
                  {hg.headers.map((header) => {
                    const canSort = header.column.getCanSort();
                    const sortedDir = header.column.getIsSorted();
                    return (
                      <th key={header.id} className="px-3 py-2.5 whitespace-nowrap">
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1 hover:text-[var(--mandali-gold)] cursor-pointer"
                          >
                            <table.FlexRender header={header} />
                            <ArrowUpDown
                              className={`h-3 w-3 ${sortedDir ? 'text-[var(--mandali-gold)]' : 'opacity-40'}`}
                            />
                          </button>
                        ) : (
                          <table.FlexRender header={header} />
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {table.getRowModel().rows.map((row, idx) => (
                <SortableShotRow
                  key={row.id}
                  id={row.id}
                  index={idx}
                  cells={row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-2.5 align-middle">
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                />
              ))}
            </tbody>
          </table>
        </div>
      </DragDropProvider>
    </Panel>
  );
};
