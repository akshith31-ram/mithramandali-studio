import React, { useMemo, useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, ChevronDown, ChevronRight, GripVertical, Plus, Sparkles, X } from 'lucide-react';
import { FxCategory, FxPosition, FxReorderUpdate, SceneFxCue } from './useFxCues';

const POSITIONS: Array<{
  id: FxPosition;
  tag: 'PRE' | 'IN' | 'POST';
  label: string;
  title: string;
  accent: string;
  pillCls: string;
}> = [
  {
    id: 'before',
    tag: 'PRE',
    label: 'Pre',
    title: 'Before (Entry)',
    accent: '#38BDF8',
    pillCls: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
  },
  {
    id: 'during',
    tag: 'IN',
    label: 'In',
    title: 'Inside (During)',
    accent: '#D4AF37',
    pillCls: 'border-[#D4AF37]/40 bg-[#D4AF37]/12 text-[#D4AF37]',
  },
  {
    id: 'after',
    tag: 'POST',
    label: 'Post',
    title: 'After (Exit)',
    accent: '#F43F5E',
    pillCls: 'border-rose-400/35 bg-rose-400/10 text-rose-300',
  },
];

const CATEGORIES: FxCategory[] = ['Transition', 'VFX', 'SFX', 'Grade', 'Speed', 'Title'];

const CATEGORY_DOT: Record<FxCategory, string> = {
  Transition: '#D4AF37',
  VFX: '#A78BFA',
  SFX: '#38BDF8',
  Grade: '#F59E0B',
  Speed: '#F43F5E',
  Title: '#34D399',
};

const QUICK_PRESETS: Array<{ label: string; category: FxCategory }> = [
  { label: 'B&W + Reverb', category: 'Grade' },
  { label: 'Rewind', category: 'Transition' },
  { label: 'Flash Cut', category: 'Transition' },
  { label: 'Pixel Reveal', category: 'VFX' },
  { label: 'Speed Ramp', category: 'Speed' },
  { label: 'Riser + Hit', category: 'SFX' },
  { label: 'Whip Pan', category: 'Transition' },
  { label: 'Hard Cut to Black', category: 'Transition' },
  { label: 'Glitch Out', category: 'VFX' },
];

interface SortableFxChipProps {
  cue: SceneFxCue;
  onToggleDone: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

const SortableFxChip: React.FC<SortableFxChipProps> = ({
  cue,
  onToggleDone,
  onEdit,
  onDelete,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: cue.id,
  });
  const done = cue.is_applied === 1;
  const dot = CATEGORY_DOT[cue.category] || '#A78BFA';

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-testid={`fx-chip-${cue.id}`}
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] transition-colors ${
        done
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
      }`}
      title={cue.notes ? `${cue.category}: ${cue.notes}` : cue.category}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label="Drag FX cue"
        className="cursor-grab active:cursor-grabbing text-[var(--text-muted)] hover:text-[#D4AF37] shrink-0 flex items-center"
      >
        <GripVertical className="w-2.5 h-2.5" />
      </button>
      <button
        type="button"
        onClick={onToggleDone}
        aria-label={done ? 'Mark not done' : 'Mark done'}
        className="cursor-pointer shrink-0 flex items-center justify-center"
      >
        {done ? (
          <Check className="w-2.5 h-2.5 text-emerald-400" />
        ) : (
          <span
            className="w-2 h-2 rounded-full inline-block"
            style={{ backgroundColor: dot }}
          />
        )}
      </button>
      <button
        type="button"
        onClick={onEdit}
        className={`cursor-pointer truncate max-w-[130px] ${
          done ? 'line-through opacity-75' : ''
        }`}
      >
        {cue.label}
      </button>
      <button
        type="button"
        onClick={onDelete}
        aria-label="Delete FX cue"
        className="text-[var(--text-muted)] hover:text-[#E5484D] cursor-pointer"
      >
        <X className="w-2.5 h-2.5" />
      </button>
    </div>
  );
};

interface DroppableFxSlotProps {
  pos: (typeof POSITIONS)[number];
  items: SceneFxCue[];
  draggingActive: boolean;
  onAdd: () => void;
  onToggleDone: (cue: SceneFxCue) => void;
  onEdit: (cue: SceneFxCue) => void;
  onDelete: (cueId: string) => void;
}

const DroppableFxSlot: React.FC<DroppableFxSlotProps> = ({
  pos,
  items,
  draggingActive,
  onAdd,
  onToggleDone,
  onEdit,
  onDelete,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: `slot:${pos.id}`,
  });

  return (
    <div
      ref={setNodeRef}
      data-testid={`fx-slot-${pos.tag.toLowerCase()}`}
      className={`rounded-md border p-2 space-y-1.5 transition-all ${
        isOver
          ? 'border-[#D4AF37] ring-2 ring-[#D4AF37]/45 bg-[#D4AF37]/10'
          : draggingActive
          ? 'border-dashed border-[#D4AF37]/45 bg-[var(--bg-canvas)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#D4AF37]">
          {pos.tag}{' '}
          <span className="text-[var(--text-muted)] normal-case tracking-normal">
            {pos.title.split(' ')[1]}
          </span>
        </span>
        <button
          type="button"
          onClick={onAdd}
          data-testid={`fx-add-${pos.tag.toLowerCase()}`}
          className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
        >
          <Plus className="w-2.5 h-2.5" /> Add FX
        </button>
      </div>

      <SortableContext items={items.map((c) => c.id)} strategy={rectSortingStrategy}>
        {items.length === 0 ? (
          <div className="text-[10px] text-[var(--text-muted)]/60 py-1 min-h-[24px] flex items-center">
            {draggingActive ? 'Drop FX cue here' : 'No cues yet'}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1 min-h-[24px]">
            {items.map((cue) => (
              <SortableFxChip
                key={cue.id}
                cue={cue}
                onToggleDone={() => onToggleDone(cue)}
                onEdit={() => onEdit(cue)}
                onDelete={() => onDelete(cue.id)}
              />
            ))}
          </div>
        )}
      </SortableContext>
    </div>
  );
};

interface SceneFxStripProps {
  sceneId: string;
  beatId?: string | null;
  cues: SceneFxCue[];
  defaultExpanded?: boolean;
  compact?: boolean;
  /** Stack PRE / IN / POST vertically when inside narrow sticky inspectors */
  stacked?: boolean;
  /** Hide the top slim + Pre / + In / + Post bar when each card already shows + Add FX */
  hideHeaderQuickAdd?: boolean;
  onAdd: (payload: {
    scene_id: string;
    beat_id?: string | null;
    position: FxPosition;
    category: FxCategory;
    label: string;
    notes?: string;
  }) => Promise<unknown>;
  onPatch: (
    cueId: string,
    patch: Partial<Pick<SceneFxCue, 'position' | 'category' | 'label' | 'notes' | 'is_applied'>>
  ) => Promise<unknown>;
  onMoveReorder?: (updates: FxReorderUpdate[]) => Promise<unknown>;
  onDelete: (cueId: string) => Promise<unknown>;
}

export const SceneFxStrip: React.FC<SceneFxStripProps> = ({
  sceneId,
  beatId = null,
  cues,
  defaultExpanded = false,
  compact = false,
  stacked = false,
  hideHeaderQuickAdd = false,
  onAdd,
  onPatch,
  onMoveReorder,
  onDelete,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [popoverPos, setPopoverPos] = useState<FxPosition | null>(null);
  const [editingCueId, setEditingCueId] = useState<string | null>(null);
  const [draftPos, setDraftPos] = useState<FxPosition>('during');
  const [draftCategory, setDraftCategory] = useState<FxCategory>('VFX');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftNotes, setDraftNotes] = useState('');
  const [activeDragId, setActiveDragId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    })
  );

  const scopedCues = useMemo(
    () =>
      cues
        .filter((c) => (beatId ? c.beat_id === beatId : c.scene_id === sceneId && !c.beat_id))
        .sort((a, b) => a.sort_order - b.sort_order),
    [cues, sceneId, beatId]
  );

  const grouped = useMemo(
    () => ({
      before: scopedCues.filter((c) => c.position === 'before'),
      during: scopedCues.filter((c) => c.position === 'during'),
      after: scopedCues.filter((c) => c.position === 'after'),
    }),
    [scopedCues]
  );

  const activeDragCue = useMemo(
    () => (activeDragId ? scopedCues.find((c) => c.id === activeDragId) || null : null),
    [activeDragId, scopedCues]
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (!over) return;

    const activeId = String(active.id);
    const overId = String(over.id);
    const activeCue = scopedCues.find((c) => c.id === activeId);
    if (!activeCue) return;

    let targetPos: FxPosition = activeCue.position;
    let overCue: SceneFxCue | undefined;

    if (overId.startsWith('slot:')) {
      targetPos = overId.replace('slot:', '') as FxPosition;
    } else {
      overCue = scopedCues.find((c) => c.id === overId);
      if (!overCue) return;
      targetPos = overCue.position;
    }

    const sourcePos = activeCue.position;
    const updates: FxReorderUpdate[] = [];

    if (sourcePos === targetPos) {
      const list = grouped[sourcePos];
      const oldIdx = list.findIndex((c) => c.id === activeId);
      const newIdx = overCue ? list.findIndex((c) => c.id === overCue!.id) : list.length - 1;
      if (oldIdx === -1 || newIdx === -1 || oldIdx === newIdx) return;
      const reordered = arrayMove(list, oldIdx, newIdx);
      reordered.forEach((c, idx) => {
        if (c.sort_order !== idx) {
          updates.push({ id: c.id, position: sourcePos, sort_order: idx });
        }
      });
    } else {
      // Cross-slot move: remove from source, insert into target
      const nextSource = grouped[sourcePos].filter((c) => c.id !== activeId);
      nextSource.forEach((c, idx) => {
        if (c.sort_order !== idx) {
          updates.push({ id: c.id, position: sourcePos, sort_order: idx });
        }
      });
      const targetList = [...grouped[targetPos]];
      const insertIdx = overCue
        ? Math.max(0, targetList.findIndex((c) => c.id === overCue!.id))
        : targetList.length;
      targetList.splice(insertIdx, 0, { ...activeCue, position: targetPos });
      targetList.forEach((c, idx) => {
        updates.push({ id: c.id, position: targetPos, sort_order: idx });
      });
    }

    if (updates.length === 0) return;
    if (onMoveReorder) {
      void onMoveReorder(updates);
    } else {
      updates.forEach((u) => {
        void onPatch(u.id, { position: u.position });
      });
    }
  };

  const openAdd = (pos: FxPosition) => {
    setEditingCueId(null);
    setDraftPos(pos);
    setDraftCategory(pos === 'during' ? 'VFX' : 'Transition');
    setDraftLabel('');
    setDraftNotes('');
    setPopoverPos(pos);
    // Keep slim popover sleek without forcing 3 empty boxes open
  };

  const openEdit = (cue: SceneFxCue) => {
    setEditingCueId(cue.id);
    setDraftPos(cue.position);
    setDraftCategory(cue.category);
    setDraftLabel(cue.label);
    setDraftNotes(cue.notes || '');
    setPopoverPos(cue.position);
  };

  const closePopover = () => {
    setPopoverPos(null);
    setEditingCueId(null);
    setDraftLabel('');
    setDraftNotes('');
  };

  const handleSave = async () => {
    const clean = draftLabel.trim();
    if (!clean) return;
    if (editingCueId) {
      await onPatch(editingCueId, {
        position: draftPos,
        category: draftCategory,
        label: clean,
        notes: draftNotes.trim(),
      });
    } else {
      await onAdd({
        scene_id: sceneId,
        beat_id: beatId,
        position: draftPos,
        category: draftCategory,
        label: clean,
        notes: draftNotes.trim(),
      });
    }
    closePopover();
  };

  const applyPreset = async (preset: { label: string; category: FxCategory }) => {
    if (!popoverPos) return;
    if (editingCueId) {
      setDraftLabel(preset.label);
      setDraftCategory(preset.category);
      return;
    }
    await onAdd({
      scene_id: sceneId,
      beat_id: beatId,
      position: draftPos,
      category: preset.category,
      label: preset.label,
      notes: draftNotes.trim(),
    });
    closePopover();
  };

  const summaryBadge = `PRE ${grouped.before.length} • IN ${grouped.during.length} • POST ${grouped.after.length}`;

  return (
    <div
      className={`${
        compact
          ? 'border-t border-white/[0.05] bg-transparent text-[10px]'
          : 'rounded-xl border border-white/[0.06] bg-[#111318]/80 text-xs'
      }`}
      data-testid="scene-fx-strip"
    >
      {/* Ultra-Compact Slim 30px Utility Strip (hideHeaderQuickAdd removes redundant bar in FX Dock) */}
      {!hideHeaderQuickAdd && (
      <div className="min-h-[30px] flex flex-wrap items-center justify-between gap-2 px-2.5 py-1">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
            data-testid="scene-fx-toggle"
            title={expanded ? 'Collapse drag-and-drop board' : 'Expand 3-column drag-and-drop FX board'}
          >
            {expanded ? (
              <ChevronDown className="w-3 h-3 text-[#D4AF37]" />
            ) : (
              <ChevronRight className="w-3 h-3 text-[#D4AF37]" />
            )}
            <Sparkles className="w-2.5 h-2.5 text-[#D4AF37]" />
            <span className="font-medium text-[var(--text-secondary)]">FX</span>
          </button>

          {/* When collapsed & cues exist: render compact color-coded inline chips directly on the slim strip */}
          {!expanded && scopedCues.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {POSITIONS.flatMap((posMeta) =>
                grouped[posMeta.id].map((cue) => {
                  const done = cue.is_applied === 1;
                  return (
                    <div
                      key={cue.id}
                      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium transition-colors ${
                        done
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : posMeta.pillCls
                      }`}
                      title={cue.notes ? `${posMeta.tag} • ${cue.category}: ${cue.notes}` : `${posMeta.tag} • ${cue.category}`}
                    >
                      <button
                        type="button"
                        onClick={() => void onPatch(cue.id, { is_applied: done ? 0 : 1 })}
                        aria-label={done ? 'Mark not done' : 'Mark done'}
                        className="cursor-pointer shrink-0"
                      >
                        {done ? (
                          <Check className="w-2.5 h-2.5 text-emerald-400" />
                        ) : (
                          <span className="text-[8px] font-mono font-bold opacity-80">{posMeta.tag}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(cue)}
                        className={`cursor-pointer truncate max-w-[120px] ${done ? 'line-through opacity-75' : ''}`}
                      >
                        {cue.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDelete(cue.id)}
                        aria-label="Delete FX cue"
                        className="opacity-60 hover:opacity-100 hover:text-[#E5484D] cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {expanded && (
            <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[9px] font-mono text-[#D4AF37]">
              {summaryBadge}
            </span>
          )}
        </div>

        {/* Always-accessible inline + Pre / + In / + Post buttons */}
        <div className="flex items-center gap-1 shrink-0">
          {POSITIONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => openAdd(p.id)}
              data-testid={`fx-quick-${p.tag.toLowerCase()}`}
              className="inline-flex items-center gap-0.5 rounded-full border border-transparent hover:border-white/[0.12] hover:bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-mono text-[var(--text-muted)] hover:text-[#D4AF37] transition-colors cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" /> {p.label}
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Expanded 3-Slot DnD Strip: PRE | IN | POST */}
      {expanded && (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setActiveDragId(null)}
        >
          <div className={`border-t border-[var(--border-subtle)] p-2 grid grid-cols-1 gap-2 ${stacked ? '' : 'md:grid-cols-3'}`}>
            {POSITIONS.map((pos) => (
              <DroppableFxSlot
                key={pos.id}
                pos={pos}
                items={grouped[pos.id]}
                draggingActive={Boolean(activeDragId)}
                onAdd={() => openAdd(pos.id)}
                onToggleDone={(cue) =>
                  void onPatch(cue.id, { is_applied: cue.is_applied === 1 ? 0 : 1 })
                }
                onEdit={openEdit}
                onDelete={(id) => void onDelete(id)}
              />
            ))}
          </div>

          <DragOverlay>
            {activeDragCue ? (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37] bg-[#16171D] px-2.5 py-1 text-[10px] font-medium text-zinc-100 shadow-2xl">
                <GripVertical className="w-2.5 h-2.5 text-[#D4AF37]" />
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: CATEGORY_DOT[activeDragCue.category] || '#A78BFA' }}
                />
                <span>{activeDragCue.label}</span>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* Compact Inline Add/Edit FX Popover */}
      {popoverPos && (
        <div className="border-t border-[#D4AF37]/40 bg-[var(--bg-elevated)] p-2.5 space-y-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono uppercase text-[10px] tracking-[0.12em] text-[#D4AF37]">
              {editingCueId ? 'Edit FX Cue' : 'Add FX Cue'}
            </span>
            <button
              type="button"
              onClick={closePopover}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1">
            {QUICK_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => void applyPreset(preset)}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-[#D4AF37] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: CATEGORY_DOT[preset.category] }}
                />
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
            <select
              value={draftPos}
              onChange={(e) => setDraftPos(e.target.value as FxPosition)}
              aria-label="FX Position"
              className="sm:col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
            >
              <option value="before">Before</option>
              <option value="during">In</option>
              <option value="after">After</option>
            </select>

            <select
              value={draftCategory}
              onChange={(e) => setDraftCategory(e.target.value as FxCategory)}
              aria-label="FX Category"
              className="sm:col-span-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>

            <input
              type="text"
              value={draftLabel}
              onChange={(e) => setDraftLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSave();
                }
              }}
              placeholder="Custom FX label…"
              className="sm:col-span-4 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[#D4AF37]"
            />

            <input
              type="text"
              value={draftNotes}
              onChange={(e) => setDraftNotes(e.target.value)}
              placeholder="Timing / notes (e.g. 0.4s ease-out)"
              className="sm:col-span-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={closePopover}
              className="h-6 px-2.5 rounded-full border border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!draftLabel.trim()}
              className="h-6 px-3 rounded-full bg-[#D4AF37] text-[#111215] font-semibold text-[10px] disabled:opacity-45 cursor-pointer"
            >
              {editingCueId ? 'Save Cue' : 'Add Cue'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
