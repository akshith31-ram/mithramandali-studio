import React, { useState } from 'react';
import { FolderOpen, Link2, StickyNote, Trash2, X } from 'lucide-react';
import { Badge, Button, FieldLabel, Input, Select, Textarea } from '@/components/ui/primitives';
import { BRANCH_PALETTE } from './layout';
import { MindStudioNode, MindStudioNodeData } from './types';

const CATEGORIES = [
  'Main idea',
  'Plot point',
  'Character',
  'Conflict',
  'Scene',
  'Shot',
  'Visual idea',
  'Dialogue',
  'Location',
  'Research',
  'Question',
];

interface Props {
  open: boolean;
  node: MindStudioNode | null;
  onUpdateData: (nodeId: string, patch: Partial<MindStudioNodeData>) => void;
  onOpenDriveAttach: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onClose: () => void;
}

export const NodeInspectorDrawer: React.FC<Props> = ({
  open,
  node,
  onUpdateData,
  onOpenDriveAttach,
  onDeleteNode,
  onClose,
}) => {
  const [tagInput, setTagInput] = useState('');

  if (!open || !node) return null;
  const d = node.data;

  const addTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tagInput.trim().replace(/^#/, '');
    if (!clean) return;
    const next = Array.from(new Set([...(d.tags || []), clean]));
    onUpdateData(node.id, { tags: next });
    setTagInput('');
  };

  return (
    <div
      className="w-72 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col h-full overflow-y-auto p-3.5 space-y-3.5"
      data-testid="mind-node-inspector"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--mandali-gold-ink)]">
          <StickyNote className="w-3.5 h-3.5" />
          <span>Node Notes & Meta</span>
        </div>
        <button type="button" onClick={onClose} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div>
        <FieldLabel>Node Title</FieldLabel>
        <Input
          value={d.label || ''}
          onChange={(e) => onUpdateData(node.id, { label: e.target.value })}
        />
      </div>

      <div>
        <FieldLabel>Category</FieldLabel>
        <Select
          value={d.category || 'Idea'}
          onChange={(e) => onUpdateData(node.id, { category: e.target.value })}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </Select>
      </div>

      <div>
        <FieldLabel>Branch Color</FieldLabel>
        <div className="flex flex-wrap gap-1.5">
          {BRANCH_PALETTE.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => onUpdateData(node.id, { color: hex, branchColor: hex })}
              className={`w-6 h-6 rounded-full border cursor-pointer ${
                (d.branchColor || d.color) === hex ? 'border-white scale-110' : 'border-white/20'
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>
      </div>

      <div>
        <FieldLabel>Rich Story / Direction Notes</FieldLabel>
        <Textarea
          rows={4}
          value={d.notes || ''}
          onChange={(e) => onUpdateData(node.id, { notes: e.target.value })}
          placeholder="Expand conflict, subtext, camera framing, or dialogue ideas..."
        />
      </div>

      <div>
        <FieldLabel>Tags</FieldLabel>
        <form onSubmit={addTag} className="flex gap-1.5 mb-2">
          <Input
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="Add tag..."
            className="h-8 text-xs"
          />
          <Button size="sm" type="submit" variant="secondary">Add</Button>
        </form>
        <div className="flex flex-wrap gap-1">
          {(d.tags || []).map((t) => (
            <Badge key={t} tone="gold" className="gap-1">
              #{t}
              <button
                type="button"
                onClick={() => onUpdateData(node.id, { tags: (d.tags || []).filter((x) => x !== t) })}
                className="hover:text-white cursor-pointer"
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
      </div>

      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
        <Button
          size="sm"
          variant="secondary"
          className="w-full"
          onClick={() => onOpenDriveAttach(node.id)}
        >
          <FolderOpen className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Link Drive Reference
        </Button>

        {d.linkedUrl && (
          <a
            href={d.linkedUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 text-[11px] text-[var(--mandali-gold-ink)] hover:underline"
          >
            <Link2 className="w-3 h-3" /> Open Linked Drive File
          </a>
        )}

        {!d.isRoot && (
          <Button
            size="sm"
            variant="danger"
            className="w-full"
            onClick={() => onDeleteNode(node.id)}
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete Node (Del)
          </Button>
        )}
      </div>
    </div>
  );
};
