import React, { useMemo, useRef } from 'react';
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowUpDown,
  Eye,
  File as FileIcon,
  Star,
  Trash2,
} from 'lucide-react';
import { formatBytes } from '@/lib/api';
import { AssetItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { getCategoryLabel, resolveAssetThumbUrl } from './assetUtils';

const assetTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
  },
});

const columnHelper = createColumnHelper<typeof assetTableFeatures, AssetItem>();

interface Props {
  assets: AssetItem[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  onToggleStar: (asset: AssetItem) => void;
  onInspect: (asset: AssetItem) => void;
  onDelete: (asset: AssetItem) => void;
}

export const AssetTableView: React.FC<Props> = ({
  assets,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onToggleStar,
  onInspect,
  onDelete,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const allChecked = assets.length > 0 && selectedIds.length === assets.length;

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
              aria-label="Select all assets"
            />
          ),
          cell: (ctx) => (
            <input
              type="checkbox"
              checked={selectedIds.includes(ctx.row.original.id)}
              onChange={() => onToggleSelect(ctx.row.original.id)}
              className="accent-[var(--mandali-gold)]"
              aria-label={`Select ${ctx.row.original.title}`}
            />
          ),
        }),
        columnHelper.display({
          id: 'thumb',
          header: () => 'Preview',
          cell: (ctx) => {
            const a = ctx.row.original;
            const thumb = resolveAssetThumbUrl(a);
            return thumb ? (
              <img src={thumb} alt="" className="w-10 h-8 object-cover rounded border border-[var(--border-subtle)]" />
            ) : (
              <div className="w-10 h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-center">
                <FileIcon className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
              </div>
            );
          },
        }),
        columnHelper.accessor('title', {
          id: 'title',
          header: () => 'Title',
          sortFn: 'alphanumeric',
          cell: (ctx) => {
            const a = ctx.row.original;
            return (
              <button
                type="button"
                onClick={() => onInspect(a)}
                className="text-left font-semibold hover:text-[var(--mandali-gold-ink)] cursor-pointer max-w-[220px] truncate block font-telugu"
              >
                {a.title}
              </button>
            );
          },
        }),
        columnHelper.accessor('category', {
          id: 'category',
          header: () => 'Category',
          sortFn: 'alphanumeric',
          cell: (ctx) => <Badge tone="gold">{getCategoryLabel(ctx.row.original.category)}</Badge>,
        }),
        columnHelper.accessor('folder', {
          id: 'folder',
          header: () => 'Folder',
          sortFn: 'alphanumeric',
          cell: (ctx) => <Badge tone="muted">{ctx.row.original.folder || 'General'}</Badge>,
        }),
        columnHelper.accessor('source_type', {
          id: 'source',
          header: () => 'Source',
          sortFn: 'alphanumeric',
          cell: (ctx) => (
            <Badge tone={ctx.row.original.source_type === 'google_drive' ? 'green' : 'muted'}>
              {ctx.row.original.source_type === 'google_drive' ? 'Drive' : 'Local'}
            </Badge>
          ),
        }),
        columnHelper.accessor('file_size_bytes', {
          id: 'size',
          header: () => 'Size',
          sortFn: 'basic',
          cell: (ctx) => (
            <span className="font-mono text-[11px] whitespace-nowrap">
              {ctx.row.original.file_size_bytes ? formatBytes(ctx.row.original.file_size_bytes) : 'Cloud'}
            </span>
          ),
        }),
        columnHelper.display({
          id: 'links',
          header: () => 'Used In',
          cell: (ctx) => {
            const count = ctx.row.original.backlinks?.length || ctx.row.original.links?.length || 0;
            return <span className="tabular-nums">{count}</span>;
          },
        }),
        columnHelper.display({
          id: 'actions',
          header: () => <span className="block text-right">Actions</span>,
          cell: (ctx) => {
            const a = ctx.row.original;
            return (
              <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                <Button size="sm" variant="ghost" onClick={() => onToggleStar(a)} title="Star asset">
                  <Star className={`w-3.5 h-3.5 ${a.is_starred ? 'fill-[var(--mandali-gold)] text-[var(--mandali-gold)]' : 'text-[var(--text-muted)]'}`} />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onInspect(a)} title="Inspect">
                  <Eye className="w-3.5 h-3.5" />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onDelete(a)} title="Delete">
                  <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                </Button>
              </div>
            );
          },
        }),
      ]),
    [allChecked, selectedIds, onToggleSelect, onToggleSelectAll, onToggleStar, onInspect, onDelete]
  );

  const table = useTable(
    {
      features: assetTableFeatures,
      columns,
      data: assets,
      getRowId: (r) => r.id,
    },
    (state) => ({ sorting: state.sorting })
  );

  const rows = table.getRowModel().rows;
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 52,
    overscan: 8,
  });

  const vItems = rowVirtualizer.getVirtualItems();
  const padTop = vItems.length > 0 ? vItems[0].start : 0;
  const padBottom = vItems.length > 0 ? rowVirtualizer.getTotalSize() - vItems[vItems.length - 1].end : 0;

  return (
    <Panel className="overflow-hidden">
      <div ref={scrollRef} className="max-h-[640px] overflow-auto">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[10px] uppercase text-[var(--text-secondary)]">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => {
                  const sortable = header.column.getCanSort();
                  return (
                    <th
                      key={header.id}
                      onClick={sortable ? header.column.getToggleSortingHandler() : undefined}
                      className={`p-3 whitespace-nowrap ${sortable ? 'cursor-pointer select-none hover:text-[var(--text-primary)]' : ''}`}
                    >
                      <span className="inline-flex items-center gap-1">
                        <table.FlexRender header={header} />
                        {sortable && <ArrowUpDown className="w-3 h-3 opacity-50" />}
                      </span>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {padTop > 0 && (
              <tr>
                <td colSpan={columns.length} style={{ height: padTop }} />
              </tr>
            )}
            {vItems.map((vr) => {
              const row = rows[vr.index];
              return (
                <tr key={row.id} className="hover:bg-[var(--bg-elevated)]/40">
                  {row.getAllCells().map((cell) => (
                    <td key={cell.id} className="p-2.5 align-middle">
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              );
            })}
            {padBottom > 0 && (
              <tr>
                <td colSpan={columns.length} style={{ height: padBottom }} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
};
