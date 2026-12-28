import React, { useMemo, useRef, useState } from 'react';
import { DragDropProvider } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import { Edge } from '@xyflow/react';
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  FolderTree,
  GripVertical,
  Image as ImageIcon,
  Indent,
  Link2,
  Outdent,
  Pencil,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import { getTreeIndices } from './layout';
import { MindStudioNode } from './types';

interface Props {
  open: boolean;
  nodes: MindStudioNode[];
  edges: Edge[];
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  onRenameNode: (id: string, nextLabel: string) => void;
  onToggleCollapse: (id: string) => void;
  onAddChild: (id: string) => void;
  onAddSibling: (id: string) => void;
  onAddFirstTopic: () => void;
  onReorderNodes: (orderedIds: string[]) => void;
  onIndentNode: (id: string) => void;
  onOutdentNode: (id: string) => void;
  onFocusSubtree: (id: string) => void;
  onClose: () => void;
}

interface FlattenedItem {
  node: MindStudioNode;
  depth: number;
  hasChildren: boolean;
}

function NodeTypeIcon({ type }: { type?: MindStudioNode['type'] }) {
  if (type === 'sketchNode') return <Pencil className="w-3 h-3 text-[#22B8CF] shrink-0" />;
  if (type === 'studioLinkNode') return <Link2 className="w-3 h-3 text-[var(--status-success)] shrink-0" />;
  if (type === 'mediaNode') return <ImageIcon className="w-3 h-3 text-[#E08E45] shrink-0" />;
  return <Sparkles className="w-3 h-3 text-[var(--mandali-gold)] shrink-0" />;
}

const SortableOutlinerRow: React.FC<{
  item: FlattenedItem;
  index: number;
  isSelected: boolean;
  isEditing: boolean;
  draft: string;
  onDraftChange: (v: string) => void;
  onStartEdit: () => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onSelect: () => void;
  onToggleCollapse: () => void;
  onAddChild: () => void;
  onIndent: () => void;
  onOutdent: () => void;
  onFocusSubtree: () => void;
}> = ({
  item,
  index,
  isSelected,
  isEditing,
  draft,
  onDraftChange,
  onStartEdit,
  onCommitEdit,
  onCancelEdit,
  onSelect,
  onToggleCollapse,
  onAddChild,
  onIndent,
  onOutdent,
  onFocusSubtree,
}) => {
  const { node, depth, hasChildren } = item;
  const isRoot = Boolean(node.data.isRoot);
  const { ref, handleRef, isDragging } = useSortable({
    id: node.id,
    index,
    type: 'outliner-item',
    accept: 'outliner-item',
    disabled: isRoot,
  });

  const dotColor = node.data.branchColor || node.data.color || '#D1A75A';
  const isCollapsed = Boolean(node.data.collapsed);

  return (
    <div
      ref={ref}
      style={{ paddingLeft: `${depth * 14 + 4}px` }}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (isEditing) return;
        if (e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey) onOutdent();
          else onIndent();
        }
      }}
      data-testid={`outliner-row-${node.id}`}
      className={`group flex items-center justify-between gap-1 pr-1.5 py-1 rounded-[4px] text-xs cursor-pointer transition-colors focus:outline-none ${
        isDragging
          ? 'opacity-65 bg-[var(--mandali-gold-soft)] border border-[var(--mandali-gold)]'
          : isSelected
          ? 'bg-[var(--bg-elevated)] border border-[var(--mandali-gold)]/55 text-[var(--text-primary)]'
          : 'hover:bg-[var(--bg-elevated)]/60 text-[var(--text-secondary)] border border-transparent'
      }`}
    >
      <div className="flex items-center gap-1 min-w-0 flex-1">
        {!isRoot ? (
          <button
            ref={handleRef}
            type="button"
            title="Drag to reorder"
            onClick={(e) => e.stopPropagation()}
            className="opacity-40 group-hover:opacity-100 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing shrink-0"
          >
            <GripVertical className="w-3 h-3" />
          </button>
        ) : (
          <span className="w-3 shrink-0" />
        )}

        {hasChildren ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse();
            }}
            className="p-0.5 hover:text-[var(--mandali-gold)] cursor-pointer shrink-0"
          >
            {isCollapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        ) : (
          <span className="w-4 inline-block shrink-0" />
        )}

        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: dotColor }} />
        <NodeTypeIcon type={node.type} />

        {isEditing ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onBlur={onCommitEdit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                onCommitEdit();
              } else if (e.key === 'Tab') {
                e.preventDefault();
                onCommitEdit();
                onAddChild();
              } else if (e.key === 'Escape') {
                onCancelEdit();
              }
            }}
            className="w-full px-1 py-0.2 rounded bg-[var(--bg-canvas)] border border-[var(--mandali-gold)] text-xs text-[var(--text-primary)] focus:outline-none font-telugu"
          />
        ) : (
          <span
            onDoubleClick={(e) => {
              e.stopPropagation();
              onStartEdit();
            }}
            className="truncate font-medium font-telugu"
            title={node.data.label}
          >
            {node.data.label || 'Untitled'}
          </span>
        )}
      </div>

      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
        {!isRoot && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOutdent();
              }}
              title="Outdent (Shift+Tab)"
              className="p-0.5 hover:text-[var(--mandali-gold)] cursor-pointer"
            >
              <Outdent className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onIndent();
              }}
              title="Indent under sibling (Tab)"
              className="p-0.5 hover:text-[var(--mandali-gold)] cursor-pointer"
            >
              <Indent className="w-2.5 h-2.5" />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onFocusSubtree();
          }}
          title="Focus Subtree"
          className="p-0.5 hover:text-[var(--mandali-gold)] cursor-pointer"
        >
          <Crosshair className="w-2.5 h-2.5" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onStartEdit();
          }}
          title="Rename"
          className="p-0.5 hover:text-[var(--mandali-gold)] cursor-pointer"
        >
          <Pencil className="w-2.5 h-2.5" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAddChild();
          }}
          title="Add child (Tab)"
          className="p-0.5 hover:text-[var(--mandali-gold)] cursor-pointer"
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};

export const OutlinerDrawer: React.FC<Props> = ({
  open,
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  onRenameNode,
  onToggleCollapse,
  onAddChild,
  onAddSibling,
  onAddFirstTopic,
  onReorderNodes,
  onIndentNode,
  onOutdentNode,
  onFocusSubtree,
  onClose,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const flattened = useMemo(() => {
    const { childrenMap, parentMap, nodeMap } = getTreeIndices(nodes, edges);
    const roots = nodes.filter((n) => n.data.isRoot || !parentMap.has(n.id));
    const visited = new Set<string>();
    const list: FlattenedItem[] = [];

    const walk = (nodeId: string, depth: number) => {
      if (visited.has(nodeId)) return;
      visited.add(nodeId);
      const node = nodeMap.get(nodeId);
      if (!node) return;
      const kids = childrenMap.get(nodeId) || [];
      list.push({ node, depth, hasChildren: kids.length > 0 });
      if (!node.data.collapsed) {
        kids.forEach((cid) => walk(cid, depth + 1));
      }
    };

    roots.forEach((r) => walk(r.id, 0));
    nodes.forEach((n) => {
      if (!visited.has(n.id)) walk(n.id, 0);
    });
    return list;
  }, [nodes, edges]);

  const [orderedIds, setOrderedIds] = useState<string[]>(() => flattened.map((f) => f.node.id));
  const orderedIdsRef = useRef<string[]>(orderedIds);
  const snapshotRef = useRef<string[] | null>(null);

  React.useEffect(() => {
    const ids = flattened.map((f) => f.node.id);
    orderedIdsRef.current = ids;
    setOrderedIds(ids);
  }, [flattened]);

  const itemById = useMemo(() => new Map(flattened.map((f) => [f.node.id, f])), [flattened]);

  if (!open) return null;

  return (
    <div
      className="w-64 lg:w-72 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col h-full overflow-hidden"
      data-testid="mind-outliner-drawer"
    >
      <div className="px-3 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--mandali-gold-ink)]">
          <FolderTree className="w-3.5 h-3.5" />
          <span>Synced Outliner</span>
        </div>
        <button type="button" onClick={onClose} className="p-1 hover:text-[var(--text-primary)] text-[var(--text-muted)] cursor-pointer">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {nodes.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-4 text-center space-y-3">
          <p className="text-xs text-[var(--text-muted)]">
            Your canvas has no topics yet. Pick a Starter Blueprint or start from a root card.
          </p>
          <button
            type="button"
            onClick={onAddFirstTopic}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] bg-[var(--mandali-gold)] text-[#111216] text-xs font-semibold hover:brightness-105 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add First Topic
          </button>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            <DragDropProvider
              onDragStart={() => {
                snapshotRef.current = orderedIdsRef.current;
              }}
              onDragOver={(event) => {
                setOrderedIds((prev) => {
                  const next = move(prev, event);
                  orderedIdsRef.current = next;
                  return next;
                });
              }}
              onDragEnd={(event) => {
                if (event.canceled) {
                  if (snapshotRef.current) {
                    orderedIdsRef.current = snapshotRef.current;
                    setOrderedIds(snapshotRef.current);
                  }
                  snapshotRef.current = null;
                  return;
                }
                const next = orderedIdsRef.current;
                snapshotRef.current = null;
                onReorderNodes(next);
              }}
            >
              {orderedIds.map((nid, idx) => {
                const item = itemById.get(nid);
                if (!item) return null;
                return (
                  <SortableOutlinerRow
                    key={nid}
                    item={item}
                    index={idx}
                    isSelected={selectedNodeId === nid}
                    isEditing={editingId === nid}
                    draft={draft}
                    onDraftChange={setDraft}
                    onStartEdit={() => {
                      setEditingId(nid);
                      setDraft(item.node.data.label || '');
                    }}
                    onCommitEdit={() => {
                      if (draft.trim()) onRenameNode(nid, draft.trim());
                      setEditingId(null);
                    }}
                    onCancelEdit={() => setEditingId(null)}
                    onSelect={() => onSelectNode(nid)}
                    onToggleCollapse={() => onToggleCollapse(nid)}
                    onAddChild={() => onAddChild(nid)}
                    onIndent={() => onIndentNode(nid)}
                    onOutdent={() => onOutdentNode(nid)}
                    onFocusSubtree={() => onFocusSubtree(nid)}
                  />
                );
              })}
            </DragDropProvider>
          </div>

          <div className="px-3 py-2 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)] flex items-center justify-between">
            <span>{nodes.length} nodes</span>
            <div className="flex gap-2">
              {selectedNodeId && (
                <button
                  type="button"
                  onClick={() => onAddSibling(selectedNodeId)}
                  className="text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
                >
                  + Sibling
                </button>
              )}
              <span>Drag · Tab/Shift+Tab</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
