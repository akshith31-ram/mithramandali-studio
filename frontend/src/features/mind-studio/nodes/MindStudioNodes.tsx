import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Handle, NodeProps, Position } from '@xyflow/react';
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Link2,
  Pencil,
  Sparkles,
  StickyNote,
} from 'lucide-react';
import { MindNodeActionBridge, MindStudioNode, MindStudioNodeData } from '../types';

export const MindBridgeContext = createContext<MindNodeActionBridge | null>(null);

function sanitizeSvgMarkup(svg: string): string {
  return (svg || '').replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
}

const HighlightText: React.FC<{ text: string; query?: string }> = ({ text, query }) => {
  const q = (query || '').trim();
  if (!q || !text) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-[var(--mandali-gold)]/35 text-[var(--mandali-gold-ink)] rounded-[2px] px-0.5">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
};

const BaseHandles: React.FC = () => (
  <>
    <Handle
      type="target"
      position={Position.Left}
      id="t-left"
      className="!w-2.5 !h-2.5 !bg-[var(--mandali-gold)] !border-[var(--bg-canvas)]"
    />
    <Handle
      type="target"
      position={Position.Top}
      id="t-top"
      className="!w-2.5 !h-2.5 !bg-[var(--mandali-gold)] !border-[var(--bg-canvas)]"
    />
    <Handle
      type="source"
      position={Position.Right}
      id="s-right"
      className="!w-2.5 !h-2.5 !bg-[var(--mithra-red)] !border-[var(--bg-canvas)]"
    />
    <Handle
      type="source"
      position={Position.Bottom}
      id="s-bottom"
      className="!w-2.5 !h-2.5 !bg-[var(--mithra-red)] !border-[var(--bg-canvas)]"
    />
  </>
);

const CollapseChip: React.FC<{
  nodeId: string;
  collapsed?: boolean;
  hiddenChildCount?: number;
}> = ({ nodeId, collapsed, hiddenChildCount = 0 }) => {
  const bridge = useContext(MindBridgeContext);
  if (hiddenChildCount <= 0 || !bridge) return null;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        bridge.toggleCollapse(nodeId);
      }}
      title={collapsed ? `Expand ${hiddenChildCount} hidden nodes` : 'Collapse subtree'}
      data-testid={`collapse-btn-${nodeId}`}
      className="nodrag nopan inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[var(--bg-canvas)] border border-[var(--mandali-gold)]/60 text-[var(--mandali-gold-ink)] hover:bg-[var(--mandali-gold)] hover:text-[#111216] transition-colors cursor-pointer"
    >
      {collapsed ? (
        <>
          <ChevronRight className="w-2.5 h-2.5" />+{hiddenChildCount}
        </>
      ) : (
        <ChevronDown className="w-2.5 h-2.5" />
      )}
    </button>
  );
};

// ── 1. IdeaNode (Root & Branch cards with inline editing) ─────────────────

export const IdeaNode = React.memo<NodeProps<MindStudioNode>>(({ id, data, selected }) => {
  const bridge = useContext(MindBridgeContext);
  const d = data as MindStudioNodeData;
  const accent = d.branchColor || d.color || '#D1A75A';
  const [draft, setDraft] = useState(d.label || '');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(d.label || '');
  }, [d.label]);

  useEffect(() => {
    if (d.editingNow && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [d.editingNow]);

  const commit = () => {
    const clean = draft.trim() || d.label || 'Untitled Node';
    bridge?.commitInlineEdit(id, clean);
  };

  return (
    <div
      data-testid={`mind-node-${id}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        bridge?.startInlineEdit(id);
      }}
      style={{
        borderColor: d.isHighlighted ? '#D1A75A' : selected ? '#D1A75A' : accent,
        boxShadow: d.isHighlighted
          ? '0 0 0 3px rgba(209, 167, 90, 0.55), 0 12px 28px rgba(0,0,0,0.55)'
          : selected
          ? '0 0 0 2px rgba(209, 167, 90, 0.35), 0 12px 24px rgba(0,0,0,0.5)'
          : '0 6px 16px rgba(0,0,0,0.32)',
        opacity: d.dimmed ? 0.2 : 1,
      }}
      className={`group min-w-[205px] max-w-[250px] rounded-[7px] bg-[var(--bg-surface)] border text-left transition-all duration-150 ${
        d.isRoot ? 'ring-1 ring-[#8F171B]/60' : ''
      }`}
    >
      <BaseHandles />

      <div
        className="px-2.5 py-1 flex items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] rounded-t-[6px]"
        style={{ backgroundColor: `${accent}24` }}
      >
        <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider truncate" style={{ color: accent }}>
          <Sparkles className="w-3 h-3 shrink-0" />
          <span className="truncate">{d.isRoot ? 'Central Concept' : d.category || 'Idea'}</span>
        </div>
        <div className="flex items-center gap-1">
          {!d.isRoot && (d.hiddenChildCount || 0) > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                bridge?.focusSubtree(id);
              }}
              title="Focus on this subtree"
              className="nodrag nopan opacity-0 group-hover:opacity-100 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--mandali-gold)] transition-opacity cursor-pointer"
            >
              <Crosshair className="w-3 h-3" />
            </button>
          )}
          <CollapseChip
            nodeId={id}
            collapsed={Boolean(d.collapsed)}
            hiddenChildCount={d.hiddenChildCount || 0}
          />
        </div>
      </div>

      <div className="p-2.5 space-y-1.5">
        {d.editingNow ? (
          <input
            ref={inputRef}
            data-testid={`inline-edit-${id}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                commit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                bridge?.cancelInlineEdit(id);
              }
            }}
            className="nodrag nopan w-full px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--mandali-gold)] text-xs font-semibold text-[var(--text-primary)] focus:outline-none font-telugu"
          />
        ) : (
          <div className="text-xs font-semibold text-[var(--text-primary)] leading-snug break-words font-telugu">
            <HighlightText text={d.label || 'Untitled Idea'} query={d.searchQuery} />
          </div>
        )}

        {((d.tags && d.tags.length > 0) || d.notes) && (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {(d.tags || []).slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="px-1.5 py-0.2 rounded text-[9px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
              >
                #{tag}
              </span>
            ))}
            {d.notes && (
              <span className="inline-flex items-center gap-0.5 text-[9px] text-[var(--text-muted)] font-telugu" title={d.notes}>
                <StickyNote className="w-2.5 h-2.5 text-[var(--mandali-gold)]" />
                note
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
IdeaNode.displayName = 'IdeaNode';

// ── 2. SketchNode (Excalidraw SVG preview + modal trigger) ────────────────

export const SketchNode = React.memo<NodeProps<MindStudioNode>>(({ id, data, selected }) => {
  const bridge = useContext(MindBridgeContext);
  const d = data as MindStudioNodeData;
  const accent = d.branchColor || '#22B8CF';
  const cleanSvg = d.sketchSvg ? sanitizeSvgMarkup(d.sketchSvg) : '';

  return (
    <div
      data-testid={`sketch-node-${id}`}
      style={{
        borderColor: d.isHighlighted ? '#D1A75A' : selected ? '#D1A75A' : accent,
        boxShadow: d.isHighlighted
          ? '0 0 0 3px rgba(209, 167, 90, 0.55)'
          : selected
          ? '0 0 0 2px rgba(209, 167, 90, 0.35)'
          : '0 6px 16px rgba(0,0,0,0.32)',
        opacity: d.dimmed ? 0.2 : 1,
      }}
      className="w-[244px] rounded-[7px] bg-[var(--bg-surface)] border text-left overflow-hidden transition-opacity duration-150"
    >
      <BaseHandles />
      <div
        className="px-2.5 py-1 flex items-center justify-between gap-1.5 border-b border-[var(--border-subtle)]"
        style={{ backgroundColor: `${accent}24` }}
      >
        <span className="text-[10px] font-semibold uppercase tracking-wider truncate" style={{ color: accent }}>
          Excalidraw Sketch
        </span>
        <div className="flex items-center gap-1">
          <CollapseChip nodeId={id} collapsed={Boolean(d.collapsed)} hiddenChildCount={d.hiddenChildCount || 0} />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              bridge?.openSketchModal(id);
            }}
            data-testid={`sketch-edit-btn-${id}`}
            className="nodrag nopan inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--mandali-gold)] text-[#111216] text-[10px] font-semibold hover:brightness-105 cursor-pointer"
          >
            <Pencil className="w-2.5 h-2.5" /> Draw / Edit
          </button>
        </div>
      </div>

      <div
        onClick={(e) => {
          e.stopPropagation();
          bridge?.openSketchModal(id);
        }}
        className="nodrag h-[112px] bg-[var(--lg-input-bg)] flex items-center justify-center p-2 overflow-hidden cursor-pointer hover:bg-[#191b23] transition-colors"
      >
        {cleanSvg ? (
          <div
            className="w-full h-full flex items-center justify-center [&>svg]:max-w-full [&>svg]:max-h-full [&>svg]:w-auto [&>svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: cleanSvg }}
          />
        ) : (
          <div className="text-center text-[11px] text-[var(--text-muted)] space-y-1">
            <Pencil className="w-5 h-5 mx-auto text-[var(--mandali-gold)] opacity-80" />
            <div>Click Draw / Edit to sketch frame</div>
          </div>
        )}
      </div>

      <div className="px-2.5 py-1.5 border-t border-[var(--border-subtle)] text-xs font-semibold truncate font-telugu">
        <HighlightText text={d.sketchTitle || d.label || 'Visual Frame Sketch'} query={d.searchQuery} />
      </div>
    </div>
  );
});
SketchNode.displayName = 'SketchNode';

// ── 3. StudioLinkNode (Linked Scene / Shot / Beat / Story Lab / Drive Ref) ────────────

function linkTargetLabel(entityType?: string): string {
  switch (entityType) {
    case 'shot':
      return 'Shot List';
    case 'beat':
      return 'Beat Board';
    case 'character':
    case 'location':
    case 'idea':
      return 'Story Lab';
    default:
      return 'Screenplay';
  }
}

export const StudioLinkNode = React.memo<NodeProps<MindStudioNode>>(({ id, data, selected }) => {
  const bridge = useContext(MindBridgeContext);
  const d = data as MindStudioNodeData;
  const accent = d.branchColor || '#3EA373';

  return (
    <div
      data-testid={`studio-link-node-${id}`}
      style={{
        borderColor: d.isHighlighted ? '#D1A75A' : selected ? '#D1A75A' : accent,
        boxShadow: d.isHighlighted
          ? '0 0 0 3px rgba(209, 167, 90, 0.55)'
          : selected
          ? '0 0 0 2px rgba(209, 167, 90, 0.35)'
          : '0 6px 16px rgba(0,0,0,0.32)',
        opacity: d.dimmed ? 0.2 : 1,
      }}
      className="w-[236px] rounded-[7px] bg-[var(--bg-surface)] border text-left overflow-hidden transition-opacity duration-150"
    >
      <BaseHandles />
      <div
        className="px-2.5 py-1 flex items-center justify-between gap-1 border-b border-[var(--border-subtle)]"
        style={{ backgroundColor: `${accent}24` }}
      >
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: accent }}>
          <Link2 className="w-3 h-3" />
          Linked {d.linkedEntityType || 'Studio'}
        </span>
        <CollapseChip nodeId={id} collapsed={Boolean(d.collapsed)} hiddenChildCount={d.hiddenChildCount || 0} />
      </div>

      <div className="p-2.5 space-y-2">
        <div className="text-xs font-semibold text-[var(--text-primary)] leading-snug line-clamp-2 font-telugu">
          <HighlightText text={d.label} query={d.searchQuery} />
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            bridge?.quickJumpLink({ id, type: 'studioLinkNode', position: { x: 0, y: 0 }, data: d });
          }}
          className="nodrag nopan w-full inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-[11px] font-medium text-[var(--mandali-gold-ink)] cursor-pointer"
        >
          {d.linkedUrl ? (
            <>
              <ExternalLink className="w-3 h-3" /> Open Drive Ref
            </>
          ) : (
            <>
              <Film className="w-3 h-3" /> Jump to {linkTargetLabel(d.linkedEntityType)}
            </>
          )}
        </button>
      </div>
    </div>
  );
});
StudioLinkNode.displayName = 'StudioLinkNode';

// ── 4. MediaNode (Pasted / Attached Local or Drive Reference Image) ───────

export const MediaNode = React.memo<NodeProps<MindStudioNode>>(({ id, data, selected }) => {
  const bridge = useContext(MindBridgeContext);
  const d = data as MindStudioNodeData;
  const accent = d.branchColor || '#E08E45';

  return (
    <div
      data-testid={`media-node-${id}`}
      style={{
        borderColor: d.isHighlighted ? '#D1A75A' : selected ? '#D1A75A' : accent,
        boxShadow: d.isHighlighted
          ? '0 0 0 3px rgba(209, 167, 90, 0.55)'
          : selected
          ? '0 0 0 2px rgba(209, 167, 90, 0.35)'
          : '0 6px 16px rgba(0,0,0,0.32)',
        opacity: d.dimmed ? 0.2 : 1,
      }}
      className="w-[236px] rounded-[7px] bg-[var(--bg-surface)] border text-left overflow-hidden transition-opacity duration-150"
    >
      <BaseHandles />
      <div
        className="px-2.5 py-1 flex items-center justify-between gap-1 border-b border-[var(--border-subtle)]"
        style={{ backgroundColor: `${accent}24` }}
      >
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: accent }}>
          <ImageIcon className="w-3 h-3" /> Media / Ref
        </span>
        <div className="flex items-center gap-1">
          <CollapseChip nodeId={id} collapsed={Boolean(d.collapsed)} hiddenChildCount={d.hiddenChildCount || 0} />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              bridge?.openMediaAttach(id);
            }}
            className="nodrag nopan px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[10px] hover:border-[var(--mandali-gold)] cursor-pointer"
          >
            Attach
          </button>
        </div>
      </div>

      <div className="h-[112px] bg-[var(--lg-input-bg)] flex items-center justify-center overflow-hidden">
        {d.mediaUrl ? (
          <img src={d.mediaUrl} alt={d.label} className="w-full h-full object-cover" />
        ) : d.linkedUrl ? (
          <a href={d.linkedUrl} target="_blank" rel="noreferrer" className="nodrag text-[11px] text-[var(--mandali-gold-ink)] underline flex items-center gap-1 px-3 text-center">
            <ExternalLink className="w-3.5 h-3.5 shrink-0" /> Open Attached Drive Reference
          </a>
        ) : (
          <button
            type="button"
            onClick={() => bridge?.openMediaAttach(id)}
            className="nodrag nopan text-[11px] text-[var(--text-muted)] hover:text-[var(--mandali-gold-ink)] flex flex-col items-center gap-1 cursor-pointer"
          >
            <ImageIcon className="w-5 h-5" />
            <span>Attach Local or Drive Media</span>
          </button>
        )}
      </div>

      <div className="px-2.5 py-1.5 border-t border-[var(--border-subtle)] text-xs font-semibold truncate font-telugu">
        <HighlightText text={d.label || 'Visual Reference'} query={d.searchQuery} />
      </div>
    </div>
  );
});
MediaNode.displayName = 'MediaNode';

export const mindStudioNodeTypes = {
  ideaNode: IdeaNode,
  sketchNode: SketchNode,
  studioLinkNode: StudioLinkNode,
  mediaNode: MediaNode,
};
