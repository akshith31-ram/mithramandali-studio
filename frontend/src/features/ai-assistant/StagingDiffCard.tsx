import React, { useMemo, useState } from 'react';
import { diffLines } from 'diff';
import { Check, FileDiff, BookmarkPlus, ShieldCheck, X } from 'lucide-react';
import { AIContextEntitiesCatalog, AIStagingActionItem } from '@/lib/types';
import { Badge, Button, Select } from '@/components/ui/primitives';

interface StagingDiffCardProps {
  action: AIStagingActionItem;
  scenes?: AIContextEntitiesCatalog['scenes'];
  onApply: (actionId: string, decision: 'apply' | 'reject', targetSceneId?: string) => Promise<void>;
  onSaveToStaging?: (action: AIStagingActionItem) => Promise<void>;
}

const ACTION_TARGET_LABELS: Record<string, string> = {
  idea_vault: 'Apply -> Idea Vault',
  beat_board: 'Apply -> Beat Board',
  screenplay_scene_diff: 'Apply -> Screenplay (Snapshot First)',
  shot_list: 'Apply -> Shot List',
  production_task: 'Apply -> Production Task',
  project_note: 'Apply -> Project Note',
};

export const StagingDiffCard: React.FC<StagingDiffCardProps> = ({
  action,
  scenes = [],
  onApply,
  onSaveToStaging,
}) => {
  const [targetSceneId, setTargetSceneId] = useState<string>(
    action.target_entity_id || scenes[0]?.id || ''
  );
  const [busy, setBusy] = useState(false);

  const lineDiffs = useMemo(() => {
    if (!action.original_text && action.action_type !== 'screenplay_scene_diff') return [];
    return diffLines(action.original_text || '', action.proposed_text || '');
  }, [action.original_text, action.proposed_text, action.action_type]);

  const handleDecision = async (decision: 'apply' | 'reject') => {
    setBusy(true);
    try {
      await onApply(
        action.id,
        decision,
        action.action_type === 'screenplay_scene_diff' ? targetSceneId : undefined
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-[14px] border border-dashed border-[var(--mandali-gold)]/60 bg-[var(--mandali-gold-soft)]/10 p-3.5 space-y-2.5"
      data-testid={`staging-card-${action.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileDiff className="w-3.5 h-3.5 text-[var(--mandali-gold)] shrink-0" />
          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">{action.title}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {action.status === 'pending' && (
            <Badge tone="gold" dot>Advisory • Not in SQLite</Badge>
          )}
          <Badge tone="muted">{action.action_type.replace(/_/g, ' ')}</Badge>
          <Badge tone={action.status === 'applied' ? 'green' : action.status === 'rejected' ? 'red' : 'muted'}>
            {action.status}
          </Badge>
        </div>
      </div>

      {action.rationale && (
        <div className="text-[11px] text-[var(--text-secondary)]">{action.rationale}</div>
      )}

      {lineDiffs.length > 0 ? (
        <div className="rounded bg-black/40 border border-[var(--border-subtle)] p-2 font-mono text-[11px] space-y-0.5 max-h-44 overflow-auto">
          {lineDiffs.map((part, i) => (
            <div
              key={i}
              className={
                part.added
                  ? 'bg-emerald-500/15 text-emerald-300 px-1 rounded whitespace-pre-wrap'
                  : part.removed
                    ? 'bg-rose-500/15 text-rose-300 line-through px-1 rounded whitespace-pre-wrap'
                    : 'text-[var(--text-secondary)] px-1 whitespace-pre-wrap'
              }
            >
              {part.added ? '+ ' : part.removed ? '- ' : '  '}
              {part.value.trimEnd()}
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2.5 text-xs font-telugu whitespace-pre-wrap max-h-44 overflow-auto text-[var(--text-primary)]">
          {action.proposed_text}
        </div>
      )}

      {action.action_type === 'screenplay_scene_diff' && scenes.length > 0 && action.status === 'pending' && (
        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-[var(--text-muted)] shrink-0">Target Scene:</span>
          <Select
            value={targetSceneId}
            onChange={(e) => setTargetSceneId(e.target.value)}
            className="h-7 text-[11px]"
          >
            {scenes.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.label}
              </option>
            ))}
          </Select>
        </div>
      )}

      {action.applied_snapshot_id && (
        <div className="flex items-center gap-1.5 text-[11px] text-[var(--status-success)]">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Safety snapshot saved automatically before edit ({action.applied_snapshot_id.slice(0, 8)}).</span>
        </div>
      )}

      {action.status === 'pending' && (
        <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
          {onSaveToStaging && !action.created_at && (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSaveToStaging(action)}>
              <BookmarkPlus className="w-3.5 h-3.5" /> Save to Staging
            </Button>
          )}
          <Button size="sm" variant="danger" disabled={busy} onClick={() => handleDecision('reject')}>
            <X className="w-3.5 h-3.5" /> Dismiss
          </Button>
          <Button
            size="sm"
            variant="gold"
            disabled={busy}
            onClick={() => handleDecision('apply')}
            data-testid={`staging-apply-${action.id}`}
          >
            <Check className="w-3.5 h-3.5" />
            {ACTION_TARGET_LABELS[action.action_type] || 'Apply to Studio'}
          </Button>
        </div>
      )}
    </div>
  );
};
