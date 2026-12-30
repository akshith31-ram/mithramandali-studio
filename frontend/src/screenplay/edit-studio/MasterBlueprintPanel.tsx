import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Clapperboard,
  FileCode2,
  ListChecks,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  BlueprintSectionType,
  CLIP_STATUS_META,
  EditBlueprintItem,
  EditTimelineClip,
  editStudioApi,
  formatTcFrames,
} from '@/lib/editStudioApi';

const SAMPLE_BLUEPRINT = `| Scene | Time | Action | Camera/Lens | Tool |
|---|---|---|---|---|
| SC 1A | 00:53.00–00:54.80 | B&W extreme macro jaw lip-sync "Aataa choosthava?" | 85mm macro, AE 100→108% | Blender 12fps + AI |
| SC 1B | 00:54.80–00:55.00 | 2f jagged comic impact flash + reverse riser | Locked | AE 24fps |
| SC 2A | 00:55.00–00:56.80 | Bass drop Chilli Red #DD5555 toothpick tuck-in | 50→110mm Dolly Zoom | Blender 12fps |

## Assets & Prep
- [ ] Export Ramana lower-jaw B&W still \`ramana_jaw.png\`
- [ ] Prep \`toothpick_pop.blend\` at 12 FPS

## Render Rules
- [ ] Posterize Time 12 FPS on character animation
- [ ] Export final teaser 24 FPS ProRes / H.264

## Execution Order
- [ ] Lock BGM drop markers on A1 first
- [ ] Render SC 1A lip-sync plate`;

const SECTION_META: Array<{ id: BlueprintSectionType; title: string; accent: string }> = [
  { id: 'asset', title: 'Asset Prep & Files', accent: '#38BDF8' },
  { id: 'execution_step', title: 'Execution Order', accent: '#D4AF37' },
  { id: 'render_rule', title: 'Render & Export Rules', accent: '#C41E3A' },
];

interface Props {
  projectId: string;
  fps: number;
  clips: EditTimelineClip[];
  blueprintItems: EditBlueprintItem[];
  onRefresh: () => Promise<void>;
  onJumpToTime: (sec: number, clipId?: string) => void;
}

export const MasterBlueprintPanel: React.FC<Props> = ({
  projectId,
  fps,
  clips,
  blueprintItems,
  onRefresh,
  onJumpToTime,
}) => {
  const [importOpen, setImportOpen] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [importing, setImporting] = useState(false);
  const [newTitleBySection, setNewTitleBySection] = useState<Record<BlueprintSectionType, string>>({
    asset: '',
    execution_step: '',
    render_rule: '',
  });

  const v1Clips = useMemo(
    () => [...clips].filter((c) => c.track === 'V1' || c.track === 'V2').sort((a, b) => a.start_sec - b.start_sec),
    [clips]
  );

  const totalItems = blueprintItems.length;
  const doneItems = blueprintItems.filter((i) => i.is_done === 1).length;
  const progressPct = totalItems > 0 ? Math.round((doneItems / totalItems) * 100) : 0;

  const handleToggleItem = async (item: EditBlueprintItem) => {
    try {
      await editStudioApi.patchBlueprintItem(item.id, { is_done: item.is_done === 1 ? 0 : 1 });
      await onRefresh();
    } catch {
      toast.error('Failed to update checklist item.');
    }
  };

  const handleAddItem = async (section: BlueprintSectionType) => {
    const title = (newTitleBySection[section] || '').trim();
    if (!title) return;
    try {
      await editStudioApi.createBlueprintItem(projectId, {
        section_type: section,
        title,
        order_index: blueprintItems.length + 1,
      });
      setNewTitleBySection((prev) => ({ ...prev, [section]: '' }));
      await onRefresh();
    } catch {
      toast.error('Failed to add blueprint item.');
    }
  };

  const handleDeleteItem = async (id: string) => {
    try {
      await editStudioApi.deleteBlueprintItem(id);
      await onRefresh();
    } catch {
      toast.error('Failed to delete item.');
    }
  };

  const handleImport = async () => {
    if (!markdown.trim()) {
      toast.error('Paste a Markdown blueprint table or checklist first.');
      return;
    }
    setImporting(true);
    try {
      const res = await editStudioApi.importBlueprint(projectId, markdown);
      toast.success(
        `Imported ${res.clips_added} shot(s), ${res.markers_added} marker(s), ${res.blueprint_items_added} checklist item(s).`
      );
      setMarkdown('');
      setImportOpen(false);
      await onRefresh();
    } catch {
      toast.error('Blueprint import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4 pb-8" data-testid="master-blueprint-panel">
      {/* Top Action Bar */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#111318]/85 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-[#C41E3A]/20 border border-[#C41E3A]/40 flex items-center justify-center shrink-0">
            <ListChecks className="w-4 h-4 text-[#D4AF37]" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#F5F2EB]">
              Master Post-Production Blueprint
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {v1Clips.length} shot(s) synced with timeline • {doneItems}/{totalItems} checklist ({progressPct}%)
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setImportOpen(true)}
          data-testid="open-import-blueprint-btn"
          className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" /> Paste / Import Blueprint
        </button>
      </div>

      {/* Master Shot & Camera/FX Table (Synced with Timeline V1/V2) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B0D]/90 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-[#D4AF37]">
            <Clapperboard className="w-3.5 h-3.5" /> Master Shot &amp; Camera/FX Sheet ({v1Clips.length})
          </span>
          <span className="text-[10px] font-mono text-[var(--text-muted)]">
            Click any row to jump playhead
          </span>
        </div>

        {v1Clips.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-muted)]">
            No timeline shots yet. Click <strong>Paste / Import Blueprint</strong> above or add clips in Video Timeline.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] bg-white/[0.02] text-[10px] font-mono uppercase tracking-[0.1em] text-[var(--text-muted)]">
                  <th className="py-2 px-3 w-12">Trk</th>
                  <th className="py-2 px-3 w-24">Shot</th>
                  <th className="py-2 px-3 w-36">Timecode ({fps}f)</th>
                  <th className="py-2 px-3">Action / Shot</th>
                  <th className="py-2 px-3 w-44">Camera / Lens</th>
                  <th className="py-2 px-3 w-36">Tool / FPS</th>
                  <th className="py-2 px-3 w-28">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {v1Clips.map((c) => {
                  const st = CLIP_STATUS_META[c.status] || CLIP_STATUS_META.planned;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => onJumpToTime(c.start_sec, c.id)}
                      className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3">
                        <span
                          className="rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold"
                          style={{
                            backgroundColor: c.track === 'V2' ? 'rgba(212,175,55,0.16)' : 'rgba(196,30,58,0.22)',
                            color: c.track === 'V2' ? '#D4AF37' : '#FDA4AF',
                          }}
                        >
                          {c.track}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold text-[#F5F2EB]">
                        {c.shot_code || '—'}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#D4AF37] tabular-nums whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Play className="w-2.5 h-2.5 fill-current" />
                          {formatTcFrames(c.start_sec, fps)}
                        </span>
                        <div className="text-[9.5px] text-[var(--text-muted)]">
                          {c.duration_sec.toFixed(2)}s
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[#F5F2EB]">
                        <div className="font-medium">{c.label}</div>
                        {c.fx_notes && (
                          <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5">{c.fx_notes}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[var(--text-secondary)]">
                        {c.camera_spec || '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          {c.tool_tag && (
                            <span className="rounded-full border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 font-mono text-[9.5px] text-[var(--text-secondary)]">
                              {c.tool_tag}
                            </span>
                          )}
                          <span className="rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2 py-0.5 font-mono text-[9.5px] text-cyan-200">
                            {c.fps_mode}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: st.dot }} />
                          {st.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Checklist Progress Bar */}
      <div className="space-y-1.5 px-0.5">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-mono uppercase tracking-[0.12em] text-[var(--text-muted)]">
            Overall Post-Production Readiness
          </span>
          <span className="font-mono font-semibold text-[#D4AF37]">{progressPct}%</span>
        </div>
        <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${progressPct}%`,
              background: 'linear-gradient(90deg, #C41E3A 0%, #D4AF37 100%)',
            }}
          />
        </div>
      </div>

      {/* 3 Grouped Interactive Checklists */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {SECTION_META.map((sec) => {
          const rows = blueprintItems.filter((i) => i.section_type === sec.id);
          const secDone = rows.filter((i) => i.is_done === 1).length;
          return (
            <div
              key={sec.id}
              className="rounded-2xl border border-white/[0.08] bg-[#111318]/80 p-3.5 flex flex-col gap-2.5"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5F2EB]">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: sec.accent }} />
                  {sec.title}
                </span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {secDone}/{rows.length}
                </span>
              </div>

              <div className="space-y-1.5 flex-1 max-h-[260px] overflow-y-auto pr-0.5">
                {rows.length === 0 ? (
                  <p className="text-[11px] italic text-[var(--text-muted)] py-2">
                    No items yet.
                  </p>
                ) : (
                  rows.map((item) => (
                    <div
                      key={item.id}
                      className="group flex items-start gap-2 rounded-xl border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 text-xs hover:border-white/[0.12]"
                    >
                      <button
                        type="button"
                        onClick={() => void handleToggleItem(item)}
                        className={`mt-0.5 h-4 w-4 shrink-0 rounded flex items-center justify-center border cursor-pointer transition-colors ${
                          item.is_done === 1
                            ? 'bg-emerald-500 border-emerald-400 text-[#0B0B0D]'
                            : 'border-white/25 hover:border-[#D4AF37]'
                        }`}
                      >
                        {item.is_done === 1 && <Check className="w-3 h-3" strokeWidth={3} />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className={item.is_done === 1 ? 'line-through text-[var(--text-muted)]' : 'text-[#F5F2EB]'}>
                          {item.title}
                        </div>
                        {item.file_ref && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-[#D4AF37]">
                            <FileCode2 className="w-2.5 h-2.5" />
                            {item.file_ref}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteItem(item.id)}
                        className="opacity-0 group-hover:opacity-100 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer shrink-0"
                        aria-label="Delete item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={newTitleBySection[sec.id]}
                  onChange={(e) =>
                    setNewTitleBySection((prev) => ({ ...prev, [sec.id]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleAddItem(sec.id);
                  }}
                  placeholder="+ Add item…"
                  className="flex-1 h-7 rounded-full border border-white/[0.1] bg-black/30 px-3 text-[11px] text-[#F5F2EB] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[#D4AF37]"
                />
                <button
                  type="button"
                  onClick={() => void handleAddItem(sec.id)}
                  className="h-7 w-7 rounded-full border border-white/[0.12] bg-white/[0.05] hover:border-[#D4AF37] text-[#D4AF37] flex items-center justify-center cursor-pointer shrink-0"
                  aria-label="Add item"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Paste / Import Blueprint Modal */}
      {importOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setImportOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-2xl border border-[#D4AF37]/30 bg-[#0B0B0D] p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F5F2EB]">
                    Paste / Import Markdown Blueprint
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    Parses Markdown shot tables (`| Scene | Time | Action | Camera/Lens | Tool |`) and `- [ ]` checklists straight into SQLite + Timeline.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="text-[var(--text-muted)] hover:text-[#F5F2EB] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <textarea
                rows={12}
                autoFocus
                value={markdown}
                onChange={(e) => setMarkdown(e.target.value)}
                placeholder={SAMPLE_BLUEPRINT}
                className="w-full rounded-xl border border-white/[0.12] bg-[#12141A] p-3 font-mono text-[11px] text-[#F5F2EB] placeholder:text-[var(--text-muted)]/50 focus:outline-none focus:border-[#D4AF37]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setMarkdown(SAMPLE_BLUEPRINT)}
                  className="text-[11px] font-mono text-[#D4AF37] hover:underline cursor-pointer"
                >
                  Load sample teaser blueprint
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImportOpen(false)}
                    className="h-8 px-4 rounded-full border border-white/15 text-xs text-[#F5F2EB] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={importing || !markdown.trim()}
                    onClick={() => void handleImport()}
                    className="h-8 px-5 rounded-full bg-[#D4AF37] text-[#111215] text-xs font-semibold hover:bg-[#E0BE4C] disabled:opacity-45 cursor-pointer"
                  >
                    {importing ? 'Importing…' : 'Import into Timeline'}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
