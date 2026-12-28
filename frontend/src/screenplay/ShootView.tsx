import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import { SmoothCaretInput } from '@/components/ui/SmoothCaretField';
import { classifyFieldKind } from '@/utils/screenplayLineParser';
import { CaptureShotItem } from './useBeats';

const SOURCES: Array<{ id: CaptureShotItem['source']; label: string }> = [
  { id: 'camera', label: 'CAMERA' },
  { id: 'blender', label: 'BLENDER' },
  { id: 'ue5', label: 'UE5' },
  { id: 'screen', label: 'SCREEN RECORD' },
];

const STATUSES: Array<{ id: CaptureShotItem['status']; label: string; color: string }> = [
  { id: 'todo', label: 'todo', color: '#94A3B8' },
  { id: 'captured', label: 'captured', color: '#38BDF8' },
  { id: 'comped', label: 'comped', color: '#A78BFA' },
  { id: 'final', label: 'final', color: '#34D399' },
];

interface ShootViewProps {
  projectId: string;
}

export const ShootView: React.FC<ShootViewProps> = ({ projectId }) => {
  const [items, setItems] = useState<CaptureShotItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [groupBy, setGroupBy] = useState<'source' | 'story'>('source');

  const loadCapture = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: CaptureShotItem[] }>(`/api/projects/${projectId}/capture`);
      setItems(res.items || []);
    } catch {
      toast.error('Failed to load capture list.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadCapture();
  }, [loadCapture]);

  const updateCapture = async (shotId: string, patch: Partial<CaptureShotItem>) => {
    setItems((prev) => prev.map((x) => (x.shot_id === shotId ? { ...x, ...patch } : x)));
    try {
      await apiFetch(`/api/shots/${shotId}/capture`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
    } catch {
      toast.error('Failed to save capture metadata.');
      loadCapture();
    }
  };

  const groups = useMemo(() => {
    if (groupBy === 'story') {
      return [
        {
          key: 'story',
          label: 'STORY ORDER',
          rows: [...items].sort((a, b) => a.story_order - b.story_order),
        },
      ];
    }
    return SOURCES.map((src) => ({
      key: src.id,
      label: src.label,
      rows: items.filter((i) => i.source === src.id),
    })).filter((g) => g.rows.length > 0);
  }, [items, groupBy]);

  return (
    <div className="space-y-3 pb-10" data-testid="screenplay-shoot-view">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
        <div className="text-xs font-semibold text-[var(--text-primary)]">
          Capture Matrix ({items.length} shots)
        </div>
        <div className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-xs">
          <span className="px-2 text-[10px] font-mono uppercase text-[var(--text-muted)]">Group by:</span>
          <button
            type="button"
            onClick={() => setGroupBy('source')}
            className={`rounded-full px-3 py-0.5 cursor-pointer ${
              groupBy === 'source'
                ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Source
          </button>
          <button
            type="button"
            onClick={() => setGroupBy('story')}
            className={`rounded-full px-3 py-0.5 cursor-pointer ${
              groupBy === 'story'
                ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                : 'text-[var(--text-muted)]'
            }`}
          >
            Story order
          </button>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div className="p-8 text-center text-xs text-[var(--text-muted)]">Loading shots…</div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-10 text-center text-xs text-[var(--text-muted)]">
          No shots yet. Create shots in Shot List or from Screenplay scenes to track capture here.
        </div>
      ) : (
        groups.map((grp) => (
          <div
            key={grp.key}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
          >
            <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] font-mono uppercase tracking-[0.14em] text-[#D4AF37]">
              {grp.label} ({grp.rows.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[10px] font-mono uppercase text-[var(--text-muted)]">
                    <th className="py-2 px-3 w-28">Shot</th>
                    <th className="py-2 px-3 w-36">Source</th>
                    <th className="py-2 px-3 w-28">Status</th>
                    <th className="py-2 px-3 w-20">FPS</th>
                    <th className="py-2 px-3">Lighting</th>
                    <th className="py-2 px-3">Props</th>
                    <th className="py-2 px-3">Linked Beats</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {grp.rows.map((sh) => {
                    const stMeta = STATUSES.find((x) => x.id === sh.status) || STATUSES[0];
                    return (
                      <tr key={sh.shot_id} className="hover:bg-[var(--bg-elevated)]/30">
                        <td className="py-2 px-3">
                          <div className="font-mono font-semibold text-[var(--text-primary)]">
                            Sc {sh.scene_number_label}/{sh.shot_code}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[140px]">
                            {sh.title}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <select
                            value={sh.source}
                            onChange={(e) =>
                              void updateCapture(sh.shot_id, {
                                source: e.target.value as CaptureShotItem['source'],
                              })
                            }
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-primary)]"
                          >
                            {SOURCES.map((s) => (
                              <option key={s.id} value={s.id}>{s.label}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          <select
                            value={sh.status}
                            onChange={(e) =>
                              void updateCapture(sh.shot_id, {
                                status: e.target.value as CaptureShotItem['status'],
                              })
                            }
                            className="rounded border bg-[var(--bg-canvas)] px-2 py-1 text-xs font-semibold"
                            style={{ color: stMeta.color, borderColor: stMeta.color }}
                          >
                            {STATUSES.map((s) => (
                              <option key={s.id} value={s.id}>{s.label}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            value={sh.fps || 24}
                            onChange={(e) =>
                              void updateCapture(sh.shot_id, { fps: Number(e.target.value) || 24 })
                            }
                            className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-1 text-xs font-mono text-[var(--text-primary)]"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <SmoothCaretInput
                            type="text"
                            defaultValue={sh.lighting}
                            onBlur={(e) => {
                              if (e.target.value !== sh.lighting) {
                                void updateCapture(sh.shot_id, { lighting: e.target.value });
                              }
                            }}
                            placeholder="Lighting…"
                            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#D4AF37]/50"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <SmoothCaretInput
                            type="text"
                            defaultValue={sh.props}
                            onBlur={(e) => {
                              if (e.target.value !== sh.props) {
                                void updateCapture(sh.shot_id, { props: e.target.value });
                              }
                            }}
                            placeholder="Props…"
                            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#D4AF37]/50"
                          />
                        </td>
                        <td className="py-2 px-3">
                          {sh.linked_beats.length === 0 ? (
                            <span className="text-[11px] text-[var(--text-muted)]">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {sh.linked_beats.map((lb) => {
                                const isVo = classifyFieldKind(lb.vo_preview) === 'vo';
                                return (
                                  <span
                                    key={lb.beat_id}
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono ${
                                      isVo
                                        ? 'bg-[var(--mandali-gold-soft)] border-[#D4AF37]/50 text-[#D4AF37]'
                                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] italic'
                                    }`}
                                    title={lb.vo_preview || ''}
                                  >
                                    <span className="text-[8px] font-semibold uppercase">
                                      {isVo ? 'VO' : 'NOTE'}
                                    </span>
                                    #{lb.order + 1} {lb.section || 'Beat'}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
