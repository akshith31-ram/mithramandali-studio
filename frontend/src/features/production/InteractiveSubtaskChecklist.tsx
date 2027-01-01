import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCheck,
  Copy,
  GripVertical,
  Pencil,
  Plus,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { TaskChecklistItem } from '@/lib/types';

/** Regex matching embedded numbered boundaries like " 4. Stage 4:" or "\n4. " inside a single item. */
const EMBEDDED_NUM_SPLIT_RE = /(?:\s{1,}|\n+)(?=(?:\d{1,2})\.\s+(?:Stage\s+\d+|[A-Z]))/g;

/** Splits text containing multiple numbered steps (e.g. "3. Stage 3... 4. Stage 4...") cleanly. */
function splitEmbeddedSteps(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const byNewline = cleaned
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (byNewline.length > 1) return byNewline;
  // Look for a numbered marker strictly after the start of the string
  const parts: string[] = [];
  let lastIdx = 0;
  const re = new RegExp(EMBEDDED_NUM_SPLIT_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    if (m.index > 10) {
      const seg = cleaned.slice(lastIdx, m.index).trim();
      if (seg) parts.push(seg);
      lastIdx = m.index + m[0].length;
    }
  }
  const tail = cleaned.slice(lastIdx).trim();
  if (tail) parts.push(tail);
  return parts.length > 1 ? parts : [cleaned];
}

function canSplitItem(text: string): boolean {
  return splitEmbeddedSteps(text).length > 1;
}

/** Highlights Stage labels and makes .blend/.aep/.mp4/.png/etc. filenames clickable copy-chips. */
function renderInteractiveStepText(text: string): React.ReactNode {
  const fileOrStageRe =
    /((?:Stage\s+\d+(?:\s*\([^)]+\))?)|[\w.-]+\.(?:blend|aep|prproj|mp4|mov|webm|wav|mp3|png|jpe?g|psd|exr|fbx|obj|gltf|glb))/gi;
  const chunks = text.split(fileOrStageRe);
  return chunks.map((part, i) => {
    if (!part) return null;
    if (/\.(?:blend|aep|prproj|mp4|mov|webm|wav|mp3|png|jpe?g|psd|exr|fbx|obj|gltf|glb)$/i.test(part)) {
      return (
        <button
          key={i}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void navigator.clipboard?.writeText(part);
            toast.success(`Copied ${part}`);
          }}
          title="Click to copy filename"
          className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0 rounded-md border border-sky-400/35 bg-sky-500/12 font-mono text-[10.5px] text-sky-200 hover:bg-sky-500/22 hover:border-sky-300 cursor-pointer transition-colors align-baseline"
        >
          <Copy className="w-2.5 h-2.5 opacity-75 shrink-0" />
          <span>{part}</span>
        </button>
      );
    }
    if (/^Stage\s+\d+/i.test(part)) {
      return (
        <span
          key={i}
          className="inline-block mr-1 px-1.5 py-0 rounded border border-[#D4AF37]/35 bg-[#D4AF37]/12 font-mono text-[10.5px] font-semibold text-[#FDE68A]"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

interface Props {
  checklist: TaskChecklistItem[];
  onChange: (next: TaskChecklistItem[], persistNow?: boolean) => void;
  savingIndicator?: 'idle' | 'saving' | 'saved';
  currentTaskStatus?: string;
  onMarkTaskCompleted?: () => void;
  compact?: boolean;
  headerTitle?: string;
}

export const InteractiveSubtaskChecklist: React.FC<Props> = ({
  checklist,
  onChange,
  savingIndicator = 'idle',
  currentTaskStatus,
  onMarkTaskCompleted,
  compact = false,
  headerTitle = 'Execution Steps',
}) => {
  const [newText, setNewText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [dragArmedId, setDragArmedId] = useState<string | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const copyAllSteps = () => {
    const plain = checklist
      .map((c, idx) => `${c.done ? '[x]' : '[ ]'} ${idx + 1}. ${c.text}`)
      .join('\n');
    void navigator.clipboard?.writeText(plain);
    toast.success(`Copied ${checklist.length} step${checklist.length === 1 ? '' : 's'}`);
  };

  const doneCount = useMemo(() => checklist.filter((c) => c.done).length, [checklist]);
  const totalCount = checklist.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const allDone = totalCount > 0 && doneCount === totalCount;
  const hasSplittable = useMemo(() => checklist.some((c) => canSplitItem(c.text)), [checklist]);

  const commit = (next: TaskChecklistItem[]) => onChange(next, true);

  const toggleItem = (id: string) => {
    const target = checklist.find((c) => c.id === id);
    const next = checklist.map((c) => (c.id === id ? { ...c, done: !c.done } : c));
    commit(next);
    if (target && !target.done && next.every((c) => c.done)) {
      toast.success('All checklist stages completed!');
    }
  };

  const addItems = (raw: string) => {
    const steps = splitEmbeddedSteps(raw);
    if (steps.length === 0) return;
    const now = Date.now();
    const added: TaskChecklistItem[] = steps.map((txt, i) => ({
      id: `chk_${now}_${i}`,
      text: txt,
      done: false,
    }));
    commit([...checklist, ...added]);
    setNewText('');
    if (added.length > 1) {
      toast.success(`Added ${added.length} separate steps`);
    }
  };

  const saveEdit = (id: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    commit(checklist.map((c) => (c.id === id ? { ...c, text: trimmed } : c)));
    setEditingId(null);
  };

  const splitSingleItem = (id: string) => {
    const idx = checklist.findIndex((c) => c.id === id);
    if (idx === -1) return;
    const item = checklist[idx];
    const parts = splitEmbeddedSteps(item.text);
    if (parts.length <= 1) return;
    const now = Date.now();
    const expanded: TaskChecklistItem[] = parts.map((txt, i) => ({
      id: i === 0 ? item.id : `chk_${now}_${i}`,
      text: txt,
      done: item.done,
    }));
    const next = [...checklist.slice(0, idx), ...expanded, ...checklist.slice(idx + 1)];
    commit(next);
    toast.success(`Split into ${parts.length} separate steps`);
  };

  const splitAllMerged = () => {
    const now = Date.now();
    let splitCount = 0;
    const next: TaskChecklistItem[] = [];
    for (const item of checklist) {
      const parts = splitEmbeddedSteps(item.text);
      if (parts.length > 1) {
        splitCount += parts.length - 1;
        parts.forEach((txt, i) => {
          next.push({
            id: i === 0 ? item.id : `chk_${now}_${next.length}_${i}`,
            text: txt,
            done: item.done,
          });
        });
      } else {
        next.push(item);
      }
    }
    if (splitCount > 0) {
      commit(next);
      toast.success(`Cleanly separated ${splitCount} merged step${splitCount === 1 ? '' : 's'}!`);
    }
  };

  const moveItem = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= checklist.length || to >= checklist.length) return;
    const copy = [...checklist];
    const [moved] = copy.splice(from, 1);
    copy.splice(to, 0, moved);
    commit(copy);
  };

  const deleteItem = (id: string) => {
    commit(checklist.filter((c) => c.id !== id));
    if (editingId === id) setEditingId(null);
  };

  return (
    <div
      className={`${
        compact ? 'p-2.5 space-y-2' : 'p-4 space-y-3'
      } rounded-xl border border-white/[0.09] bg-[#0B0D12] select-text`}
    >
      {/* Header + Progress Count + Bulk Micro-Actions */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-zinc-300">
              {headerTitle}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums border ${
                allDone
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-[#D4AF37]/35 bg-[#D4AF37]/12 text-[#D4AF37]'
              }`}
            >
              {doneCount}/{totalCount} • {pct}%
            </span>
            {savingIndicator === 'saving' && (
              <span className="text-[9.5px] font-mono text-zinc-500">Saving…</span>
            )}
            {savingIndicator === 'saved' && (
              <span className="text-[9.5px] font-mono text-emerald-400/80">Saved</span>
            )}
          </div>

          {totalCount > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={copyAllSteps}
                title="Copy all steps to clipboard"
                className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-white/10 bg-white/[0.04] text-[10px] text-zinc-300 hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
              >
                <Copy className="w-2.5 h-2.5" /> Copy All
              </button>
              {hasSplittable && (
                <button
                  type="button"
                  onClick={splitAllMerged}
                  title="Auto-split merged numbered steps"
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-amber-400/40 bg-amber-400/12 text-[10px] font-medium text-amber-200 hover:bg-amber-400/20 cursor-pointer"
                >
                  <Scissors className="w-2.5 h-2.5" /> Split Merged
                </button>
              )}
              <button
                type="button"
                onClick={() => commit(checklist.map((c) => ({ ...c, done: !allDone })))}
                title={allDone ? 'Reset all steps' : 'Mark all steps done'}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-white/10 bg-white/[0.04] text-[10px] text-zinc-300 hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
              >
                {allDone ? <RotateCcw className="w-2.5 h-2.5" /> : <CheckCheck className="w-2.5 h-2.5" />}
                {allDone ? 'Reset' : 'All'}
              </button>
              {doneCount > 0 && (
                <button
                  type="button"
                  onClick={() => commit(checklist.filter((c) => !c.done))}
                  title="Remove completed steps"
                  className="h-6 px-2 rounded-full border border-white/10 bg-white/[0.03] text-[10px] text-zinc-400 hover:border-rose-500/40 hover:text-rose-300 cursor-pointer"
                >
                  Clear done
                </button>
              )}
            </div>
          )}
        </div>

        {/* Animated Gradient Progress Bar */}
        <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-300 ease-out"
            style={{
              width: `${pct}%`,
              background: allDone
                ? 'linear-gradient(90deg, #10B981 0%, #34D399 100%)'
                : 'linear-gradient(90deg, #C41E3A 0%, #D4AF37 100%)',
            }}
          />
        </div>

        {/* 100% Complete Celebration Prompt */}
        {allDone && currentTaskStatus && currentTaskStatus !== 'Completed' && onMarkTaskCompleted && (
          <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/12 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 text-emerald-200 font-medium">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              All {totalCount} steps complete!
            </span>
            <button
              type="button"
              onClick={onMarkTaskCompleted}
              className="h-6 px-2.5 rounded-full bg-emerald-500 text-[#0B0D12] text-[10.5px] font-semibold hover:bg-emerald-400 cursor-pointer shrink-0"
            >
              Mark Task Completed
            </button>
          </div>
        )}
      </div>

      {/* Tactile Draggable Checklist Cards */}
      <div className="space-y-2">
        {checklist.length === 0 ? (
          <div className="py-4 text-center text-[11px] text-zinc-500 border border-dashed border-white/10 rounded-lg">
            Add stages below — paste multiple numbered lines to auto-split!
          </div>
        ) : (
          checklist.map((item, idx) => {
            const isEditing = editingId === item.id;
            const isDropTarget = overIdx === idx && dragIdx !== null && dragIdx !== idx;
            const itemSplittable = canSplitItem(item.text);

            return (
              <div
                key={item.id}
                draggable={!isEditing && dragArmedId === item.id}
                onDragStart={(e) => {
                  if (dragArmedId !== item.id) {
                    e.preventDefault();
                    return;
                  }
                  setDragIdx(idx);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (dragIdx === null) return;
                  e.preventDefault();
                  if (overIdx !== idx) setOverIdx(idx);
                }}
                onDragLeave={() => {
                  if (overIdx === idx) setOverIdx(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIdx !== null && dragIdx !== idx) moveItem(dragIdx, idx);
                  setDragIdx(null);
                  setOverIdx(null);
                  setDragArmedId(null);
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setOverIdx(null);
                  setDragArmedId(null);
                }}
                className={`group relative rounded-xl border ${
                  compact ? 'p-2' : 'p-3'
                } transition-all ${
                  isDropTarget
                    ? 'border-[#D4AF37] bg-[#D4AF37]/10 ring-1 ring-[#D4AF37]/50'
                    : item.done
                      ? 'border-emerald-500/20 bg-emerald-500/[0.04]'
                      : 'border-white/[0.08] bg-white/[0.025] hover:border-white/[0.16] hover:bg-white/[0.04]'
                } ${dragIdx === idx ? 'opacity-45 scale-[0.99]' : ''}`}
              >
                <div className="flex items-start gap-2.5">
                  {/* Drag Grip (ONLY grabbing this handle enables drag, so text selects & copies freely!) */}
                  <div
                    onMouseDown={() => setDragArmedId(item.id)}
                    onMouseUp={() => setDragArmedId(null)}
                    onMouseLeave={() => {
                      if (dragIdx === null) setDragArmedId(null);
                    }}
                    title="Drag handle to reorder"
                    className="mt-1 text-zinc-600 group-hover:text-zinc-400 cursor-grab active:cursor-grabbing shrink-0 select-none"
                  >
                    <GripVertical className="w-3.5 h-3.5" />
                  </div>

                  {/* Tactile Animated Checkbox */}
                  <button
                    type="button"
                    onClick={() => toggleItem(item.id)}
                    aria-label={item.done ? 'Unmark step' : 'Mark step done'}
                    className={`mt-0.5 h-5 w-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition-all active:scale-90 ${
                      item.done
                        ? 'bg-emerald-500 border-emerald-400 text-[#0B0D12] shadow-[0_0_10px_rgba(16,185,129,0.35)]'
                        : 'border-white/25 bg-black/40 hover:border-[#D4AF37]'
                    }`}
                  >
                    {item.done && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </button>

                  {/* Content or Inline Editor */}
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div className="space-y-1.5">
                        <textarea
                          rows={3}
                          autoFocus
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingId(null);
                            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveEdit(item.id);
                          }}
                          className="w-full rounded-lg border border-[#D4AF37]/50 bg-black/60 p-2 text-xs text-[#F5F2EB] font-telugu leading-relaxed focus:outline-none resize-none"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-zinc-500">Ctrl+Enter to save • Esc to cancel</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="h-6 px-2.5 rounded-full border border-white/15 text-[10.5px] text-zinc-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => saveEdit(item.id)}
                              className="h-6 px-2.5 rounded-full bg-[#D4AF37] text-[#111215] text-[10.5px] font-semibold cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div
                        onDoubleClick={() => {
                          setEditingId(item.id);
                          setEditDraft(item.text);
                        }}
                        title="Select text to copy • Double-click to edit"
                        className={`${
                          compact ? 'text-[11.5px]' : 'text-[13px]'
                        } leading-relaxed font-telugu break-words select-text cursor-text ${
                          item.done ? 'line-through text-zinc-500' : 'text-zinc-100'
                        }`}
                      >
                        <span className="inline-block mr-1.5 font-mono text-[10px] text-zinc-500 tabular-nums select-none">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        {renderInteractiveStepText(item.text)}
                      </div>
                    )}

                    {/* Subtle Contextual Row Footer on Hover or when Splittable */}
                    {!isEditing && (
                      <div className="mt-1.5 flex items-center justify-between gap-1.5">
                        <div>
                          {itemSplittable && (
                            <button
                              type="button"
                              onClick={() => splitSingleItem(item.id)}
                              className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/12 px-2 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-400/22 cursor-pointer"
                            >
                              <Scissors className="w-2.5 h-2.5" /> Split embedded step
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 opacity-65 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(item.text);
                              toast.success('Step copied!');
                            }}
                            title="Copy step text"
                            className="h-6 w-6 rounded-md hover:bg-white/10 text-zinc-400 hover:text-sky-300 flex items-center justify-center cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(item.id);
                              setEditDraft(item.text);
                            }}
                            title="Edit step text"
                            className="h-6 w-6 rounded-md hover:bg-white/10 text-zinc-400 hover:text-[#D4AF37] flex items-center justify-center cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteItem(item.id)}
                            title="Delete step"
                            className="h-6 w-6 rounded-md hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add Step Input (auto-splits multi-line or numbered pastes) */}
      <div className="flex gap-1.5 pt-0.5">
        <input
          type="text"
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData?.getData('text') || '';
            if (splitEmbeddedSteps(pasted).length > 1) {
              e.preventDefault();
              addItems(pasted);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addItems(newText);
            }
          }}
          placeholder="Add step (or paste numbered list to auto-split)…"
          className="flex-1 h-8 rounded-full border border-white/[0.12] bg-black/45 px-3 text-xs font-telugu text-[#F5F2EB] placeholder:text-zinc-500 focus:outline-none focus:border-[#D4AF37]"
        />
        <button
          type="button"
          onClick={() => addItems(newText)}
          disabled={!newText.trim()}
          className="inline-flex items-center gap-1 h-8 px-3 rounded-full border border-white/15 bg-white/[0.06] text-xs font-medium text-[#F5F2EB] hover:border-[#D4AF37] hover:text-[#D4AF37] disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" /> Add
        </button>
      </div>
    </div>
  );
};
