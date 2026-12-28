import React, { useMemo, useState } from 'react';
import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_includesString,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { formatDistanceToNow } from 'date-fns';
import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  Columns3,
  Edit3,
  Film,
  FolderOpen,
  HardDrive,
  Trash2,
} from 'lucide-react';
import { formatBytes, mediaUrl } from '@/lib/api';
import { ModuleId, Project } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';

export function parseRuntimeSeconds(duration: string): number {
  const txt = (duration || '').trim().toLowerCase();
  const num = parseFloat(txt) || 0;
  if (txt.includes('hr') || txt.includes('hour')) return num * 3600;
  if (txt.includes('sec') || txt.endsWith('s')) return num;
  return num * 60;
}

const slateFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
  },
  columnFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
  },
  columnVisibilityFeature,
});

const columnHelper = createColumnHelper<typeof slateFeatures, Project>();

interface Props {
  data: Project[];
  activeProjectId: string | null;
  onSelectProject: (p: Project, mod?: ModuleId) => void;
  onOpenWorkspace: (p: Project) => void;
  onEdit: (p: Project) => void;
  onArchiveToggle: (p: Project) => void;
  onDelete: (p: Project) => void;
}

const TOGGLEABLE_COLS = [
  { id: 'status', label: 'Status' },
  { id: 'format', label: 'Format / Aspect' },
  { id: 'language', label: 'Language' },
  { id: 'runtime', label: 'Runtime' },
  { id: 'readiness', label: 'Readiness' },
  { id: 'stages', label: '8-Stage Counts' },
  { id: 'disk', label: 'Disk Size' },
  { id: 'backup', label: 'Last Backup' },
  { id: 'drive', label: 'Drive Status' },
  { id: 'updated', label: 'Updated' },
];

export const SlateTable: React.FC<Props> = ({
  data,
  activeProjectId,
  onSelectProject,
  onOpenWorkspace,
  onEdit,
  onArchiveToggle,
  onDelete,
}) => {
  const [colMenuOpen, setColMenuOpen] = useState(false);

  const columns = useMemo(
    () =>
      columnHelper.columns([
      columnHelper.accessor('title', {
        id: 'title',
        header: 'Slate & Folder Slug',
        sortFn: 'alphanumeric',
        cell: (ctx) => {
          const p = ctx.row.original;
          const img = p.poster_path || p.cover_image_path;
          const isActive = p.id === activeProjectId;
          return (
            <div className="flex items-center gap-2.5 min-w-[200px]">
              <div
                className="w-10 h-10 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden shrink-0 flex items-center justify-center"
                style={{ borderTopWidth: '3px', borderTopColor: p.accent_color || '#8F171B' }}
              >
                {img ? (
                  <img src={mediaUrl(p.slug, img)} alt={p.title} className="w-full h-full object-cover" />
                ) : (
                  <Film className="w-4 h-4 text-[var(--mandali-gold)] opacity-80" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectProject(p, 'dashboard')}
                    className="text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--mandali-gold-ink)] truncate cursor-pointer text-left"
                  >
                    {p.title}
                  </button>
                  {isActive && <Badge tone="gold">Active</Badge>}
                </div>
                <div className="text-[10px] font-mono-time text-[var(--text-muted)] truncate">
                  {p.slug}
                </div>
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('status', {
        id: 'status',
        header: 'Status',
        sortFn: 'alphanumeric',
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <Badge tone={p.is_archived ? 'muted' : 'red'}>
              {p.status}
            </Badge>
          );
        },
      }),
      columnHelper.accessor((row) => `${row.project_type} ${row.aspect_ratio || '16:9'}`, {
        id: 'format',
        header: 'Format / Aspect',
        sortFn: 'alphanumeric',
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div className="text-xs whitespace-nowrap">
              <span className="text-[var(--text-primary)]">{p.project_type}</span>
              <span className="text-[var(--text-muted)] ml-1.5 font-mono-time text-[11px]">
                {p.aspect_ratio || '16:9'}
              </span>
            </div>
          );
        },
      }),
      columnHelper.accessor('language', {
        id: 'language',
        header: 'Language',
        sortFn: 'alphanumeric',
        cell: (ctx) => <span className="text-xs text-[var(--text-secondary)]">{ctx.getValue()}</span>,
      }),
      columnHelper.accessor((row) => parseRuntimeSeconds(row.target_duration), {
        id: 'runtime',
        header: 'Runtime',
        sortFn: 'basic',
        cell: (ctx) => (
          <span className="text-xs font-mono-time text-[var(--text-secondary)] whitespace-nowrap">
            {ctx.row.original.target_duration}
          </span>
        ),
      }),
      columnHelper.accessor(
        (row) => row.progress?.readiness_score ?? row.progress?.completion_pct ?? 0,
        {
          id: 'readiness',
          header: 'Readiness',
          sortFn: 'basic',
          cell: (ctx) => {
            const pct = ctx.getValue();
            return (
              <div className="w-24 space-y-1">
                <div className="flex justify-between text-[10px] font-mono-time">
                  <span className="text-[var(--mandali-gold-ink)] font-semibold">{pct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--mandali-gold)]"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          },
        }
      ),
      columnHelper.display({
        id: 'stages',
        header: '8-Stage Counts',
        cell: (ctx) => {
          const pr = ctx.row.original.progress;
          if (!pr) return <span className="text-xs text-[var(--text-muted)]">—</span>;
          return (
            <div
              className="text-[10px] font-mono-time text-[var(--text-secondary)] whitespace-nowrap"
              title={`Chars: ${pr.characters_count}, MindMaps: ${pr.mind_maps_count ?? 0}, Beats: ${pr.beats_count}, Scenes: ${pr.scenes_count}, Audio: ${pr.audio_tracks_count}, Shots: ${pr.shots_count}, Boards: ${pr.storyboard_panels_count}, Tasks: ${pr.tasks_total}`}
            >
              C:{pr.characters_count} · M:{pr.mind_maps_count ?? 0} · B:{pr.beats_count} · Sc:{pr.scenes_count}
              <br />
              Au:{pr.audio_tracks_count} · Sh:{pr.shots_count} · Bd:{pr.storyboard_panels_count} · T:{pr.tasks_total}
            </div>
          );
        },
      }),
      columnHelper.accessor((row) => row.storage_summary?.total_bytes ?? 0, {
        id: 'disk',
        header: 'Disk Size',
        sortFn: 'basic',
        cell: (ctx) => (
          <span className="text-xs font-mono-time text-[var(--text-secondary)] whitespace-nowrap">
            {formatBytes(ctx.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor((row) => (row.last_backup_at ? new Date(row.last_backup_at).getTime() : 0), {
        id: 'backup',
        header: 'Last Backup',
        sortFn: 'basic',
        cell: (ctx) => {
          const ts = ctx.row.original.last_backup_at;
          return (
            <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
              {ts ? formatDistanceToNow(new Date(ts), { addSuffix: true }) : 'Never'}
            </span>
          );
        },
      }),
      columnHelper.accessor((row) => (row.drive_linked ? 1 : 0), {
        id: 'drive',
        header: 'Drive Status',
        sortFn: 'basic',
        cell: (ctx) => (
          <Badge tone={ctx.row.original.drive_linked ? 'green' : 'muted'}>
            {ctx.row.original.drive_linked ? 'Drive Linked' : 'Local-Only'}
          </Badge>
        ),
      }),
      columnHelper.accessor(
        (row) => new Date(row.last_activity_at || row.updated_at).getTime(),
        {
          id: 'updated',
          header: 'Updated',
          sortFn: 'basic',
          cell: (ctx) => {
            const ts = ctx.row.original.last_activity_at || ctx.row.original.updated_at;
            return (
              <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                {formatDistanceToNow(new Date(ts), { addSuffix: true })}
              </span>
            );
          },
        }
      ),
      columnHelper.display({
        id: 'actions',
        header: 'Actions',
        cell: (ctx) => {
          const p = ctx.row.original;
          return (
            <div className="flex items-center gap-1 whitespace-nowrap">
              <Button size="sm" variant="secondary" onClick={() => onSelectProject(p, 'dashboard')} title="Open workspace">
                <FolderOpen className="w-3 h-3" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onOpenWorkspace(p)} title="Storage & Backup Drawer">
                <HardDrive className="w-3 h-3 text-[var(--mandali-gold)]" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onEdit(p)} title="Edit details">
                <Edit3 className="w-3 h-3" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onArchiveToggle(p)} title={p.is_archived ? 'Restore' : 'Archive'}>
                {p.is_archived ? <ArchiveRestore className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onDelete(p)} title="Delete permanently">
                <Trash2 className="w-3 h-3 text-[var(--status-danger)]" />
              </Button>
            </div>
          );
        },
      }),
    ]),
    [activeProjectId, onSelectProject, onOpenWorkspace, onEdit, onArchiveToggle, onDelete]
  );

  const table = useTable(
    {
      features: slateFeatures,
      columns,
      data,
      getRowId: (row) => row.id,
      initialState: {
        sorting: [{ id: 'updated', desc: true }],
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
      <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 flex items-center justify-between gap-2 relative">
        <span className="text-[11px] font-mono-time text-[var(--text-muted)]">
          TanStack Table v9 • Click column headers to multi-sort (Shift+Click)
        </span>
        <div className="relative">
          <Button size="sm" variant="secondary" onClick={() => setColMenuOpen((v) => !v)}>
            <Columns3 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Columns
          </Button>
          {colMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-48 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl p-2 z-30 space-y-1">
              {TOGGLEABLE_COLS.map((c) => {
                const col = table.getColumn(c.id);
                if (!col) return null;
                const checked = visibleCols?.[c.id] !== false;
                return (
                  <label
                    key={c.id}
                    className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[var(--bg-elevated)] text-xs text-[var(--text-primary)] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={col.getToggleVisibilityHandler()}
                    />
                    {c.label}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="overflow-x-auto max-h-[620px]">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)]">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sortedDir = header.column.getIsSorted();
                  return (
                    <th
                      key={header.id}
                      className="px-3 py-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)] whitespace-nowrap"
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex items-center gap-1 hover:text-[var(--mandali-gold-ink)] cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--mandali-gold)] rounded px-0.5"
                        >
                          <table.FlexRender header={header} />
                          <ArrowUpDown
                            className={`w-3 h-3 ${
                              sortedDir ? 'text-[var(--mandali-gold)]' : 'opacity-40'
                            }`}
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
            {table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                className={`hover:bg-[var(--bg-elevated)]/45 transition-colors ${
                  row.original.id === activeProjectId ? 'bg-[var(--mandali-gold-soft)]/10' : ''
                }`}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-3 py-2.5 align-middle">
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
};
