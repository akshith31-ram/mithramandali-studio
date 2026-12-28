import React, { useMemo, useState } from 'react';
import { useDraggable } from '@dnd-kit/react';
import Fuse from 'fuse.js';
import { GripVertical, Plus, Search, X } from 'lucide-react';
import { mediaUrl } from '@/lib/api';
import { Project, StudioBinData, StudioBinItem } from '@/lib/types';
import { Badge, Input } from '@/components/ui/primitives';
import { formatExactMs } from './timelineUtils';

type BinTabKey = 'scenes' | 'beats' | 'shots' | 'boards' | 'audio' | 'dialogue';

interface DraggableBinCardProps {
  project: Project;
  item: StudioBinItem;
  onPlaceAtPlayhead: (item: StudioBinItem) => void;
}

const DraggableBinCard: React.FC<DraggableBinCardProps> = ({
  project,
  item,
  onPlaceAtPlayhead,
}) => {
  const { ref, isDragging } = useDraggable({
    id: `bin::${item.entity_type}::${item.id}`,
    data: { binItem: item },
  });

  const thumbUrl = item.sketch_data_url
    ? item.sketch_data_url
    : item.image_path
      ? mediaUrl(project.slug, item.image_path)
      : item.reference_image_path
        ? mediaUrl(project.slug, item.reference_image_path)
        : '';

  return (
    <div
      ref={ref}
      style={{ opacity: isDragging ? 0.55 : 1 }}
      className="group relative rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 hover:border-[var(--mandali-gold)]/60 transition-colors cursor-grab active:cursor-grabbing"
    >
      <div
        className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r"
        style={{ backgroundColor: item.color || '#D1A75A' }}
      />
      <div className="flex items-start gap-2 pl-2">
        <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        {thumbUrl && (
          <img
            src={thumbUrl}
            alt={item.title}
            className="h-9 w-14 shrink-0 rounded border border-[var(--border-subtle)] object-cover bg-black"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <p className="truncate font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-xs font-medium text-[var(--text-primary)]">
              {item.title}
            </p>
            <span className="shrink-0 font-mono text-[10px] text-[var(--mandali-gold)]">
              {Math.round(item.duration_ms / 1000)}s
            </span>
          </div>
          {item.subtitle && (
            <p className="mt-0.5 truncate font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-[10px] text-[var(--text-muted)]">
              {item.subtitle}
            </p>
          )}
          <div className="mt-1.5 flex items-center justify-between gap-1">
            {item.placed_count > 0 ? (
              <Badge tone="green">Placed · {item.placed_count}</Badge>
            ) : (
              <Badge tone="muted">Unplaced</Badge>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlaceAtPlayhead(item);
              }}
              title={`Place at playhead (${formatExactMs(item.duration_ms)})`}
              className="inline-flex shrink-0 items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--mandali-gold)] hover:text-[var(--mandali-gold)]"
            >
              <Plus className="h-2.5 w-2.5" />
              Place
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface StudioBinDrawerProps {
  project: Project;
  bin: StudioBinData;
  onPlaceAtPlayhead: (item: StudioBinItem) => void;
  onClose: () => void;
}

export const StudioBinDrawer: React.FC<StudioBinDrawerProps> = ({
  project,
  bin,
  onPlaceAtPlayhead,
  onClose,
}) => {
  const [tab, setTab] = useState<BinTabKey>('scenes');
  const [query, setQuery] = useState('');

  const tabs: Array<{ key: BinTabKey; label: string; count: number }> = [
    { key: 'scenes', label: 'Scenes', count: bin.scenes.length },
    { key: 'beats', label: 'Beats', count: bin.beats.length },
    { key: 'shots', label: 'Shots', count: bin.shots.length },
    { key: 'boards', label: 'Boards', count: bin.boards.length },
    { key: 'audio', label: 'Audio', count: bin.audio.length },
    { key: 'dialogue', label: 'Dialogue', count: bin.dialogue.length },
  ];

  const items = bin[tab] || [];
  const filtered = useMemo(() => {
    if (!query.trim()) return items;
    const fuse = new Fuse(items, { keys: ['title', 'subtitle', 'entity_type'], threshold: 0.35 });
    return fuse.search(query.trim()).map((r) => r.item);
  }, [items, query]);

  return (
    <div
      data-testid="studio-bin-drawer"
      className="flex h-full flex-col rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
    >
      <div className="mb-2 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--mandali-gold)]">
            Studio Bin
          </h3>
          <p className="text-[10px] text-[var(--text-muted)]">Drag onto lane or click Place</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          aria-label="Collapse Studio Bin"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search slate bin..."
          className="h-7 pl-7 text-xs"
        />
      </div>

      <div className="mb-2 grid grid-cols-3 gap-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded px-1.5 py-1 text-[10px] font-medium transition-colors ${
              tab === t.key
                ? 'bg-[var(--mandali-gold)] text-[#111216]'
                : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>

      <div className="max-h-[460px] flex-1 space-y-1.5 overflow-y-auto pr-0.5">
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-[11px] text-[var(--text-muted)]">
            No {tab} items available yet.
          </p>
        ) : (
          filtered.map((item) => (
            <DraggableBinCard
              key={`${item.entity_type}-${item.id}`}
              project={project}
              item={item}
              onPlaceAtPlayhead={onPlaceAtPlayhead}
            />
          ))
        )}
      </div>
    </div>
  );
};
