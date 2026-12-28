import React, { useEffect, useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import { BookOpen, Lightbulb, MapPin, Plus, Search, Users, X, Film } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Badge, Button, Input } from '@/components/ui/primitives';

export interface StoryLabPullItem {
  id: string;
  entityType: 'idea' | 'character' | 'location' | 'scene';
  title: string;
  subtitle: string;
  notes: string;
}

interface EntitiesResponse {
  characters: Array<{ id: string; name: string; role?: string; archetype?: string; want?: string }>;
  locations: Array<{ id: string; name: string; summary?: string; description?: string }>;
  ideas: Array<{ id: string; title: string; category?: string; status?: string; tags?: string }>;
  scenes: Array<{ id: string; scene_number: number; slugline: string; status?: string }>;
}

interface Props {
  open: boolean;
  projectId: string;
  onDropEntity: (item: StoryLabPullItem) => void;
  onClose: () => void;
}

export const StoryLabPullDrawer: React.FC<Props> = ({ open, projectId, onDropEntity, onClose }) => {
  const [items, setItems] = useState<StoryLabPullItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'idea' | 'character' | 'location' | 'scene'>('all');

  useEffect(() => {
    if (!open || !projectId) return;
    setLoading(true);
    apiFetch<EntitiesResponse>(`/api/story-lab/${projectId}/entities`)
      .then((res) => {
        const merged: StoryLabPullItem[] = [];
        (res.ideas || []).forEach((i) =>
          merged.push({
            id: i.id,
            entityType: 'idea',
            title: i.title,
            subtitle: `${i.category || 'Concept'} • ${i.status || 'spark'}`,
            notes: i.tags ? `Tags: ${i.tags}` : '',
          })
        );
        (res.characters || []).forEach((c) =>
          merged.push({
            id: c.id,
            entityType: 'character',
            title: c.name,
            subtitle: c.role || c.archetype || 'Character',
            notes: c.want || '',
          })
        );
        (res.locations || []).forEach((loc) =>
          merged.push({
            id: loc.id,
            entityType: 'location',
            title: loc.name,
            subtitle: 'Location',
            notes: loc.summary || loc.description || '',
          })
        );
        (res.scenes || []).forEach((sc) =>
          merged.push({
            id: sc.id,
            entityType: 'scene',
            title: `Sc ${sc.scene_number}: ${sc.slugline}`,
            subtitle: sc.status || 'Draft',
            notes: '',
          })
        );
        setItems(merged);
      })
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [open, projectId]);

  const filtered = useMemo(() => {
    const byKind = kindFilter === 'all' ? items : items.filter((i) => i.entityType === kindFilter);
    const q = query.trim();
    if (!q) return byKind;
    const fuse = new Fuse(byKind, {
      keys: ['title', 'subtitle', 'notes'],
      threshold: 0.38,
      ignoreLocation: true,
    });
    return fuse.search(q).map((r) => r.item);
  }, [items, kindFilter, query]);

  if (!open) return null;

  const iconFor = (t: StoryLabPullItem['entityType']) => {
    if (t === 'idea') return <Lightbulb className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />;
    if (t === 'character') return <Users className="w-3.5 h-3.5 text-[var(--status-success)]" />;
    if (t === 'location') return <MapPin className="w-3.5 h-3.5 text-[#22B8CF]" />;
    return <Film className="w-3.5 h-3.5 text-[var(--mithra-red)]" />;
  };

  return (
    <div
      className="w-72 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col h-full overflow-hidden"
      data-testid="story-lab-pull-drawer"
    >
      <div className="px-3 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--mandali-gold-ink)]">
          <BookOpen className="w-3.5 h-3.5" />
          <span>Pull from Story Lab</span>
        </div>
        <button type="button" onClick={onClose} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-2.5 border-b border-[var(--border-subtle)] space-y-2">
        <div className="relative">
          <Search className="w-3 h-3 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ideas, cast, locations…"
            className="h-8 pl-7 text-xs font-telugu"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {(
            [
              ['all', 'All'],
              ['idea', 'Ideas'],
              ['character', 'Cast'],
              ['location', 'Locations'],
              ['scene', 'Scenes'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              className={`px-2 py-0.5 rounded-full text-[10px] border cursor-pointer ${
                kindFilter === k
                  ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                  : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {loading ? (
          <div className="p-4 text-center text-xs text-[var(--text-muted)]">Loading Story Lab entities…</div>
        ) : filtered.length === 0 ? (
          <div className="p-4 text-center text-xs text-[var(--text-muted)]">
            No matching sparks, characters, locations, or scenes found.
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={`${item.entityType}-${item.id}`}
              className="rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 space-y-1.5 hover:border-[var(--border-strong)]"
            >
              <div className="flex items-start justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  {iconFor(item.entityType)}
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate font-telugu">
                    {item.title}
                  </span>
                </div>
                <Badge tone="muted" className="text-[9px] shrink-0">
                  {item.entityType}
                </Badge>
              </div>
              {item.subtitle && <div className="text-[10px] text-[var(--text-muted)] truncate">{item.subtitle}</div>}
              <Button
                size="sm"
                variant="secondary"
                className="w-full h-6 text-[11px]"
                onClick={() => onDropEntity(item)}
              >
                <Plus className="w-3 h-3 text-[var(--mandali-gold)]" /> Drop on Canvas
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
