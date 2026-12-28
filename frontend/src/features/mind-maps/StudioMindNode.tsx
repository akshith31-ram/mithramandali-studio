import React from 'react';
import { Handle, NodeProps, Position } from '@xyflow/react';
import {
  AlertTriangle,
  BookOpen,
  Clapperboard,
  Eye,
  HelpCircle,
  Link2,
  MapPin,
  MessageSquare,
  Sparkles,
  User,
  Zap,
} from 'lucide-react';
import { MindMapNodeData } from '@/lib/types';

function categoryIcon(cat: string) {
  switch (cat) {
    case 'Character':
      return <User className="w-3.5 h-3.5" />;
    case 'Event':
      return <Zap className="w-3.5 h-3.5" />;
    case 'Plot point':
      return <Clapperboard className="w-3.5 h-3.5" />;
    case 'Conflict':
      return <AlertTriangle className="w-3.5 h-3.5" />;
    case 'Location':
      return <MapPin className="w-3.5 h-3.5" />;
    case 'Dialogue':
      return <MessageSquare className="w-3.5 h-3.5" />;
    case 'Research':
      return <BookOpen className="w-3.5 h-3.5" />;
    case 'Question':
      return <HelpCircle className="w-3.5 h-3.5" />;
    case 'Visual idea':
      return <Eye className="w-3.5 h-3.5" />;
    default:
      return <Sparkles className="w-3.5 h-3.5" />;
  }
}

export type StudioFlowNodeData = {
  label: string;
  meta: MindMapNodeData;
  dimmed?: boolean;
};

export const StudioMindNode: React.FC<NodeProps> = ({ data, selected }) => {
  const typed = data as StudioFlowNodeData;
  const meta = typed.meta;
  const accent = meta?.color || '#D1A75A';

  return (
    <div
      style={{
        borderColor: selected ? '#D1A75A' : accent,
        boxShadow: selected ? '0 0 0 2px rgba(209, 167, 90, 0.35), 0 12px 24px rgba(0,0,0,0.45)' : '0 6px 18px rgba(0,0,0,0.3)',
        opacity: typed.dimmed ? 0.3 : 1,
      }}
      className="w-[215px] rounded-[6px] bg-[var(--bg-surface)] border text-left transition-opacity duration-150 overflow-hidden"
    >
      <Handle type="target" position={Position.Top} id="t-top" className="!w-2.5 !h-2.5 !bg-[var(--mandali-gold)] !border-[var(--bg-canvas)]" />
      <Handle type="target" position={Position.Left} id="t-left" className="!w-2.5 !h-2.5 !bg-[var(--mandali-gold)] !border-[var(--bg-canvas)]" />
      <Handle type="source" position={Position.Right} id="s-right" className="!w-2.5 !h-2.5 !bg-[var(--mithra-red)] !border-[var(--bg-canvas)]" />
      <Handle type="source" position={Position.Bottom} id="s-bottom" className="!w-2.5 !h-2.5 !bg-[var(--mithra-red)] !border-[var(--bg-canvas)]" />

      <div
        className="px-2.5 py-1.5 flex items-center justify-between gap-1.5 border-b border-[var(--border-subtle)]"
        style={{ backgroundColor: `${accent}22` }}
      >
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider" style={{ color: accent }}>
          {categoryIcon(meta?.category || 'Main idea')}
          <span className="truncate">{meta?.category || 'Main idea'}</span>
        </div>
        {meta?.linked_entity_type && (
          <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] text-[var(--mandali-gold-ink)] border border-[var(--border-subtle)]">
            <Link2 className="w-2.5 h-2.5" />
            {meta.linked_entity_type}
          </span>
        )}
      </div>

      <div className="p-2.5 space-y-1">
        <div className="text-xs font-semibold text-[var(--text-primary)] leading-snug break-words">
          {typed.label || meta?.label || 'Untitled Node'}
        </div>
        {meta?.description && (
          <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
            {meta.description}
          </p>
        )}
        {meta?.notes && (
          <div className="text-[10px] text-[var(--text-muted)] italic truncate">
            Note: {meta.notes}
          </div>
        )}
      </div>
    </div>
  );
};
