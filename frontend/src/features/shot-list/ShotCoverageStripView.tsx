import React from 'react';
import { Clock, ExternalLink, Minus, Plus } from 'lucide-react';
import { ModuleId, SceneItem, ShotItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { formatMsTimecode, parseTimecodeMs, statusBadgeTone } from './shotListUtils';

interface ShotCoverageStripViewProps {
  shots: ShotItem[];
  scenes: SceneItem[];
  onAdjustDuration: (shot: ShotItem, deltaSec: number) => Promise<void>;
  onEditShot: (shot: ShotItem) => void;
  onNavigate: (m: ModuleId) => void;
}

export const ShotCoverageStripView: React.FC<ShotCoverageStripViewProps> = ({
  shots,
  scenes,
  onAdjustDuration,
  onEditShot,
  onNavigate,
}) => {
  const groups = React.useMemo(() => {
    const out: Array<{ key: string; label: string; budgetSec: number; items: ShotItem[] }> = [];
    scenes.forEach((sc) => {
      const scShots = shots.filter((s) => s.scene_id === sc.id);
      if (scShots.length > 0 || scenes.length <= 3) {
        out.push({
          key: sc.id,
          label: `Scene ${sc.scene_number}: ${sc.scene_title || sc.slugline}`,
          budgetSec: Math.max(4, sc.estimated_duration_sec || 30),
          items: scShots,
        });
      }
    });
    const orphan = shots.filter((s) => !s.scene_id || !scenes.some((sc) => sc.id === s.scene_id));
    if (orphan.length > 0) {
      out.push({ key: 'unlinked', label: 'Unlinked Shots', budgetSec: 30, items: orphan });
    }
    return out;
  }, [shots, scenes]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs">
        <span className="flex items-center gap-2 text-[var(--text-secondary)]">
          <Clock className="h-4 w-4 text-[var(--mandali-gold)]" />
          Visual Shot Coverage Strip — proportional timing synced against each Scene&apos;s target duration.
        </span>
        <Button size="sm" variant="gold" onClick={() => onNavigate('timeline')}>
          <ExternalLink className="h-3.5 w-3.5" />
          Open in Timeline Planner
        </Button>
      </div>

      {groups.map((grp) => {
        const coveredSec = grp.items.reduce((acc, s) => acc + (s.estimated_duration_sec || 4), 0);
        const totalSpanSec = Math.max(grp.budgetSec, coveredSec, 10);
        const remainingGapSec = Math.max(0, grp.budgetSec - coveredSec);

        return (
          <Panel key={grp.key} className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">{grp.label}</h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Covered: <span className="font-mono text-[var(--mandali-gold)]">{coveredSec}s</span> / Budget:{' '}
                  <span className="font-mono">{grp.budgetSec}s</span>
                  {remainingGapSec > 0 ? ` • ${remainingGapSec}s uncovered gap` : ' • Budget covered'}
                </p>
              </div>
              <Badge tone={remainingGapSec === 0 && grp.items.length > 0 ? 'green' : 'gold'}>
                {grp.items.length} shot{grp.items.length === 1 ? '' : 's'}
              </Badge>
            </div>

            {grp.items.length === 0 ? (
              <div className="rounded border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                No shots placed in this scene yet.
              </div>
            ) : (
              <div className="flex w-full items-stretch gap-1.5 overflow-x-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2">
                {grp.items.map((sh) => {
                  const durSec = Math.max(1, sh.estimated_duration_sec || 4);
                  const pct = Math.max(12, Math.round((durSec / totalSpanSec) * 100));
                  const sMs = parseTimecodeMs(sh.start_timestamp);
                  return (
                    <div
                      key={sh.id}
                      style={{ flexBasis: `${pct}%`, minWidth: '145px' }}
                      className="flex flex-col justify-between rounded-[5px] border border-[var(--mandali-gold)]/45 bg-[var(--bg-elevated)] p-2 transition-colors hover:border-[var(--mandali-gold)]"
                    >
                      <div
                        onClick={() => onEditShot(sh)}
                        className="cursor-pointer space-y-1"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[11px] font-semibold text-[var(--mandali-gold)]">
                            {sh.shot_code || sh.shot_number}
                          </span>
                          <Badge tone={statusBadgeTone(sh.status)}>{sh.status}</Badge>
                        </div>
                        {sh.storyboard_thumbnail_url && (
                          <img
                            src={sh.storyboard_thumbnail_url}
                            alt=""
                            className="h-14 w-full rounded border border-[var(--border-subtle)] object-cover bg-black"
                          />
                        )}
                        <p className="truncate text-xs font-semibold text-[var(--text-primary)]">{sh.title}</p>
                        <p className="font-mono text-[10px] text-[var(--text-muted)]">
                          {formatMsTimecode(sMs)} ({durSec}s)
                        </p>
                      </div>

                      <div className="mt-2 flex items-center justify-between border-t border-[var(--border-subtle)]/70 pt-1.5">
                        <span className="text-[10px] text-[var(--text-muted)]">{sh.lens_info}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onAdjustDuration(sh, -1)}
                            disabled={durSec <= 1}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                            title="-1s duration"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onAdjustDuration(sh, 1)}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            title="+1s duration"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {remainingGapSec > 0 && (
                  <div
                    style={{ flexBasis: `${Math.max(10, Math.round((remainingGapSec / totalSpanSec) * 100))}%`, minWidth: '90px' }}
                    className="flex items-center justify-center rounded-[5px] border border-dashed border-[var(--border-subtle)] text-center text-[10px] font-mono text-[var(--text-muted)]"
                  >
                    +{remainingGapSec}s gap
                  </div>
                )}
              </div>
            )}
          </Panel>
        );
      })}
    </div>
  );
};
