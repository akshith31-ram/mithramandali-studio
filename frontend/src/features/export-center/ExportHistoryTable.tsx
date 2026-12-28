import React from 'react';
import {
  createColumnHelper,
  createSortedRowModel,
  FlexRender,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { format, formatDistanceToNow } from 'date-fns';
import { CloudUpload, Download, Eye, FolderOpen, Trash2 } from 'lucide-react';
import { formatBytes } from '@/lib/api';
import { ExportRecordItem } from '@/lib/types';
import { Badge, Button } from '@/components/ui/primitives';

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
  },
});

const columnHelper = createColumnHelper<typeof features, ExportRecordItem>();

interface ExportHistoryTableProps {
  records: ExportRecordItem[];
  googleConnected: boolean;
  onPreviewRecord: (rec: ExportRecordItem) => void;
  onPushToDrive: (rec: ExportRecordItem) => void;
  onRevealRecord: (rec: ExportRecordItem) => void;
  onDeleteRecord: (rec: ExportRecordItem) => void;
}

export const ExportHistoryTable: React.FC<ExportHistoryTableProps> = ({
  records,
  googleConnected,
  onPreviewRecord,
  onPushToDrive,
  onRevealRecord,
  onDeleteRecord,
}) => {
  const columns = React.useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('filename', {
        header: 'Filename',
        cell: (info) => (
          <div className="min-w-0">
            <div className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[260px]">
              {info.getValue()}
            </div>
            <div className="text-[10px] font-mono text-[var(--text-muted)]">
              sha256: {info.row.original.sha256_hash.slice(0, 12)}…
            </div>
          </div>
        ),
      }),
      columnHelper.accessor('artifact_type', {
        header: 'Category',
        cell: (info) => (
          <Badge tone="muted">{info.getValue().replace(/_/g, ' ')}</Badge>
        ),
      }),
      columnHelper.accessor('format', {
        header: 'Format',
        cell: (info) => (
          <Badge tone="gold">{info.getValue().toUpperCase()}</Badge>
        ),
      }),
      columnHelper.accessor('file_size_bytes', {
        header: 'Size',
        cell: (info) => (
          <span className="text-xs font-mono-time text-[var(--text-secondary)]">
            {formatBytes(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor('created_at', {
        header: 'Created',
        cell: (info) => {
          const dt = new Date(info.getValue());
          return (
            <span
              className="text-xs text-[var(--text-secondary)]"
              title={Number.isNaN(dt.getTime()) ? '' : format(dt, 'PPpp')}
            >
              {Number.isNaN(dt.getTime()) ? '-' : formatDistanceToNow(dt, { addSuffix: true })}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: 'drive_status',
        header: 'Drive',
        cell: (info) => (
          <Badge tone={info.row.original.drive_file_id ? 'green' : 'muted'}>
            {info.row.original.drive_file_id ? 'Synced' : 'Local'}
          </Badge>
        ),
      }),
      columnHelper.display({
        id: 'actions',
        header: 'Actions',
        cell: (info) => {
          const rec = info.row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              {rec.format === 'pdf_html' && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onPreviewRecord(rec)}
                  title="Preview in Print Modal"
                >
                  <Eye className="w-3.5 h-3.5" />
                </Button>
              )}
              <a href={`/api/exports/download/${rec.id}`}>
                <Button size="sm" variant="ghost" title="Download">
                  <Download className="w-3.5 h-3.5" />
                </Button>
              </a>
              <Button
                size="sm"
                variant="ghost"
                disabled={!googleConnected}
                onClick={() => onPushToDrive(rec)}
                title={googleConnected ? 'Push to Drive Exports/' : 'Connect Google in Settings to push'}
              >
                <CloudUpload className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onRevealRecord(rec)}
                title="Reveal in Explorer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onDeleteRecord(rec)}
                title="Delete artifact"
              >
                <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
              </Button>
            </div>
          );
        },
      }),
      ]),
    [googleConnected, onPreviewRecord, onPushToDrive, onRevealRecord, onDeleteRecord]
  );

  const table = useTable({
    features,
    columns,
    data: records,
    getRowId: (row) => row.id,
  });

  if (records.length === 0) {
    return (
      <div className="p-6 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-subtle)] rounded-[6px]">
        No saved exports or backups in `exports/` or `backups/` yet. Generate a Master Binder, Excel Workbook, or ZIP Backup above to track checksummed history here.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-[6px]" data-testid="export-history-table">
      <table className="w-full text-left border-collapse">
        <thead className="bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)]">
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((header) => (
                <th
                  key={header.id}
                  onClick={header.column.getToggleSortingHandler()}
                  className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] cursor-pointer select-none"
                >
                  <FlexRender header={header} />
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-[var(--border-subtle)]/60">
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className="hover:bg-[var(--bg-hover)]/40">
              {row.getAllCells().map((cell) => (
                <td key={cell.id} className="px-3 py-2 align-middle">
                  <FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
