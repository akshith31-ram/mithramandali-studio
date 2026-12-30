import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  BlueprintSectionType,
  CLIP_STATUS_META,
  EditBlueprintItem,
  EditClipStatus,
  EditTimelineClip,
  editStudioApi,
  formatTcFrames,
} from '@/lib/editStudioApi';

const CLIP_STATUS_CYCLE: EditClipStatus[] = [
  'planned',
  'lookdev',
  'blocked',
  'rendered',
  'ae_comp',
  'locked',
];

const RAMANA_TEASER_PRESET: Array<Partial<EditTimelineClip>> = [
  {
    track: 'V1',
    shot_code: '1',
    fx_notes: '00:53.0 – 00:55.0',
    start_sec: 53.0,
    duration_sec: 2.0,
    label: 'Dialogue Hook: High-contrast B&W macro jaw — "Aataa choosthava?" (no face reveal)',
    camera_spec: 'Extreme macro, tight crop',
    tool_tag: 'AI + AE',
    fps_mode: '24fps',
    status: 'planned',
    color: '#C41E3A',
    order_index: 1,
  },
  {
    track: 'V1',
    shot_code: '2',
    fx_notes: '00:55.0 – 01:02.0',
    start_sec: 55.0,
    duration_sec: 7.0,
    label: 'The Prep & Launch: Toothpick tuck → Back bandana knot → Cafe Racer rev, headlight flare, rain launch',
    camera_spec: 'Tight macro cuts → low wide launch',
    tool_tag: 'Blender (File 1)',
    fps_mode: '12fps',
    status: 'planned',
    color: '#C41E3A',
    order_index: 2,
  },
  {
    track: 'V1',
    shot_code: '3A',
    fx_notes: '01:02.0 – 01:05.5',
    start_sec: 62.0,
    duration_sec: 3.5,
    label: 'Rain + Train Pass: Cafe Racer full speed in rain, pakkane rail track meedha GP7 Train cross',
    camera_spec: 'Low tracking shot, 24mm, Eevee Motion Blur ON',
    tool_tag: 'Blender (File 2)',
    fps_mode: '24fps',
    status: 'planned',
    color: '#C41E3A',
    order_index: 3,
  },
  {
    track: 'V1',
    shot_code: '3B',
    fx_notes: '~01:06 (4 Drums)',
    start_sec: 65.5,
    duration_sec: 1.0,
    label: '4 Full-Screen Hard Cuts: ① RPM Redline Snap → ② Exhaust Backfire Pop → ③ Down-Angle Bike-Fixed Cam → ④ Side-Mirror Eye Flash',
    camera_spec: 'Bike-parented cam (Ctrl+P) + macros; fire & mirror eye in AE',
    tool_tag: 'Blender (File 1) + AE',
    fps_mode: '24fps',
    status: 'planned',
    color: '#F59E0B',
    order_index: 4,
  },
  {
    track: 'V1',
    shot_code: '4A',
    fx_notes: '01:06.5 – 01:09.0',
    start_sec: 66.5,
    duration_sec: 2.5,
    label: 'Dark Hangar Entry: Wet-floor drift halt inside pitch-black hangar, rain outside gate → headlight OFF',
    camera_spec: 'Low-wide static/push inside hangar',
    tool_tag: 'Blender (File 3)',
    fps_mode: '24fps',
    status: 'planned',
    color: '#C41E3A',
    order_index: 5,
  },
  {
    track: 'V1',
    shot_code: '4B',
    fx_notes: '01:09.0 – 01:10.5 (~01:10 4 Drums)',
    start_sec: 69.0,
    duration_sec: 1.5,
    label: 'Lightning Strobe Walk: ① Dismount wide silhouette → ② Low-angle walk (bandana pop) → ③ Charger & MRAP dark glint → ④ Center boot stop → 2f black → Auto Lights ON',
    camera_spec: 'Overhead Area Light ON/OFF keyframes (no switch pull)',
    tool_tag: 'Blender (File 3) + AE',
    fps_mode: '24fps',
    status: 'planned',
    color: '#F59E0B',
    order_index: 6,
  },
  {
    track: 'V1',
    shot_code: '5A',
    fx_notes: '01:10.5 – 01:13.5',
    start_sec: 70.5,
    duration_sec: 3.0,
    label: 'Domino Lights + Robotic Sweep: 3 ceiling banks *THOOM-THOOM-THOOM* ON; camera glides out from behind Weapons Wall → skims MRAP & Charger → 120° arc to symmetrical wide',
    camera_spec: '18mm Ultra-Wide, Follow Path curve + Track To Ramana Empty',
    tool_tag: 'Blender (File 3)',
    fps_mode: '24fps',
    status: 'planned',
    color: '#C41E3A',
    order_index: 7,
  },
  {
    track: 'V1',
    shot_code: '5B',
    fx_notes: '~01:14 (4 Drums)',
    start_sec: 73.5,
    duration_sec: 1.0,
    label: 'Focal-Length Escalation: ① Gun-Wall Whip-Slide (rack focus) → ② Charger/MRAP + Cranes Titan angle → ③ 90° Top-Down Snap (45° spin) → ④ Masked Ramana eyes lock',
    camera_spec: '① 50mm DoF → ② 16mm 15° Dutch Tilt → ③ 24mm Top-Down → ④ 85mm Telephoto (Ctrl+B cam binds)',
    tool_tag: 'Blender (File 3)',
    fps_mode: '24fps',
    status: 'planned',
    color: '#F59E0B',
    order_index: 8,
  },
  {
    track: 'V1',
    shot_code: '5C',
    fx_notes: '01:14.5 – 01:17.0',
    start_sec: 74.5,
    duration_sec: 2.5,
    label: 'Vertigo Swell Hold: Ramana subtle 12 FPS head-tilt; background weapons, vehicles & cranes massively swell behind him',
    camera_spec: 'Dolly Zoom: pull camera back while Focal Length 50mm → 110mm',
    tool_tag: 'Blender (File 3)',
    fps_mode: '12fps',
    status: 'planned',
    color: '#C41E3A',
    order_index: 9,
  },
  {
    track: 'V1',
    shot_code: '6A',
    fx_notes: '01:17.0 – 01:19.0',
    start_sec: 77.0,
    duration_sec: 2.0,
    label: 'Finale Drum Barrage (5 x 6-frame cuts): Hangar light flare → Gloved hand/gun → Bike headlight → Sky lightning → Narrowed masked eyes (1f white flash)',
    camera_spec: 'Rapid bound cuts + AE strobes',
    tool_tag: 'Blender (File 3) + AE',
    fps_mode: '24fps',
    status: 'planned',
    color: '#38BDF8',
    order_index: 10,
  },
  {
    track: 'V1',
    shot_code: '6B',
    fx_notes: '01:19.0 – 01:21.83',
    start_sec: 79.0,
    duration_sec: 2.83,
    label: 'Title Slam: Pitch black → distressed metallic off-white RAMANA (A MITHRAMANDALI ORIGINAL / COMING SOON), drifting mist & rain → echo fade',
    camera_spec: 'Clean 2D/2.5D comp on 01:19 boom',
    tool_tag: 'AE + Premiere',
    fps_mode: '24fps',
    status: 'planned',
    color: '#D4AF37',
    order_index: 11,
  },
];

const SAMPLE_PASTE_TABLE = `Scene\tTime\tAction & Visual Beat\tCamera / Lens / Setup\tTool
1\t00:53.0 – 00:55.0\tDialogue Hook: B&W macro jaw — "Aataa choosthava?"\tExtreme macro, tight crop\tAI + AE
2\t00:55.0 – 01:02.0\tThe Prep & Launch: Toothpick tuck → Bandana knot → Rain launch\tTight macro cuts → low wide launch\tBlender (File 1)`;

const SECTION_META: Array<{ id: BlueprintSectionType; title: string; accent: string }> = [
  { id: 'asset', title: 'Asset Prep & Files', accent: '#38BDF8' },
  { id: 'execution_step', title: 'Execution Order', accent: '#D4AF37' },
  { id: 'render_rule', title: 'Render & Export Rules', accent: '#C41E3A' },
];

function toolBadgeStyle(tool: string): { bg: string; border: string; text: string } {
  const low = (tool || '').toLowerCase();
  if (low.includes('file 1')) return { bg: 'rgba(249,115,22,0.14)', border: 'rgba(249,115,22,0.38)', text: '#FDBA74' };
  if (low.includes('file 2')) return { bg: 'rgba(56,189,248,0.14)', border: 'rgba(56,189,248,0.38)', text: '#7DD3FC' };
  if (low.includes('file 3')) return { bg: 'rgba(167,139,250,0.15)', border: 'rgba(167,139,250,0.40)', text: '#DDD6FE' };
  if (low.includes('premiere')) return { bg: 'rgba(212,175,55,0.15)', border: 'rgba(212,175,55,0.40)', text: '#FDE68A' };
  if (low.includes('ai')) return { bg: 'rgba(244,63,94,0.15)', border: 'rgba(244,63,94,0.40)', text: '#FDA4AF' };
  if (low.includes('ae')) return { bg: 'rgba(99,102,241,0.15)', border: 'rgba(99,102,241,0.40)', text: '#C7D2FE' };
  if (low.includes('blender')) return { bg: 'rgba(251,146,60,0.14)', border: 'rgba(251,146,60,0.38)', text: '#FED7AA' };
  return { bg: 'rgba(255,255,255,0.06)', border: 'rgba(255,255,255,0.14)', text: '#E2E8F0' };
}

/** Highlights ① ② ③ ④ sub-beat tokens, *SFX*, and quoted "VO" inline without clutter. */
function renderRichBeat(text: string): React.ReactNode {
  if (!text) return '—';
  const parts = text.split(/([①②③④⑤]|\*[^*]+\*|"[^"]+"|“[^”]+”|→)/g);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^[①②③④⑤]$/.test(part)) {
      return (
        <span key={idx} className="inline-block text-[#D4AF37] font-semibold mr-0.5">
          {part}
        </span>
      );
    }
    if (part === '→') {
      return (
        <span key={idx} className="text-zinc-500 mx-0.5">
          →
        </span>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <span
          key={idx}
          className="inline-block rounded bg-rose-500/18 border border-rose-500/35 px-1 py-0 font-mono text-[10.5px] text-rose-200 mx-0.5"
        >
          {part.slice(1, -1)}
        </span>
      );
    }
    if ((part.startsWith('"') && part.endsWith('"')) || (part.startsWith('“') && part.endsWith('”'))) {
      return (
        <span key={idx} className="text-[#FDE68A] font-medium italic">
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function parseTimeStartForSort(timeText: string): number {
  const m = (timeText || '').match(/(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?/);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) / 1000 : 0);
}

interface Props {
  projectId: string;
  fps: number;
  clips: EditTimelineClip[];
  blueprintItems: EditBlueprintItem[];
  onRefresh: () => Promise<void>;
  onOpenTimeline?: () => void;
}

export const MasterBlueprintPanel: React.FC<Props> = ({
  projectId,
  fps,
  clips,
  blueprintItems,
  onRefresh,
  onOpenTimeline,
}) => {
  const [importOpen, setImportOpen] = useState(false);
  const [markdown, setMarkdown] = useState('');
  const [importing, setImporting] = useState(false);
  const [loadingPreset, setLoadingPreset] = useState(false);
  const [search, setSearch] = useState('');
  const [toolFilter, setToolFilter] = useState<string>('ALL');
  const [checklistOpen, setChecklistOpen] = useState(() => blueprintItems.length > 0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    shot_code: '',
    fx_notes: '',
    label: '',
    camera_spec: '',
    tool_tag: '',
    status: 'planned' as EditClipStatus,
  });
  const [addingRow, setAddingRow] = useState(false);
  const [newRow, setNewRow] = useState({
    shot_code: '',
    fx_notes: '',
    label: '',
    camera_spec: '',
    tool_tag: 'Blender (File 1)',
  });
  const [newTitleBySection, setNewTitleBySection] = useState<Record<BlueprintSectionType, string>>({
    asset: '',
    execution_step: '',
    render_rule: '',
  });

  const allRows = useMemo(
    () =>
      [...clips].sort((a, b) => {
        if ((a.order_index || 0) !== (b.order_index || 0)) return (a.order_index || 0) - (b.order_index || 0);
        return a.start_sec - b.start_sec;
      }),
    [clips]
  );

  // Dynamic tool filter tags from existing rows
  const toolOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRows) {
      if ((r.tool_tag || '').trim()) set.add(r.tool_tag.trim());
    }
    return Array.from(set);
  }, [allRows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((r) => {
      if (toolFilter !== 'ALL' && (r.tool_tag || '').trim() !== toolFilter) return false;
      if (!q) return true;
      return `${r.shot_code} ${r.fx_notes} ${r.label} ${r.camera_spec} ${r.tool_tag}`
        .toLowerCase()
        .includes(q);
    });
  }, [allRows, search, toolFilter]);

  const totalItems = blueprintItems.length;
  const doneItems = blueprintItems.filter((i) => i.is_done === 1).length;
  const progressPct = totalItems > 0 ? Math.round((doneItems / totalItems) * 100) : 0;

  const startEdit = (row: EditTimelineClip) => {
    setEditingId(row.id);
    setEditDraft({
      shot_code: row.shot_code || '',
      fx_notes: row.fx_notes || `${formatTcFrames(row.start_sec, fps)}`,
      label: row.label || '',
      camera_spec: row.camera_spec || '',
      tool_tag: row.tool_tag || '',
      status: row.status || 'planned',
    });
  };

  const saveEdit = async (row: EditTimelineClip) => {
    try {
      await editStudioApi.patchClip(row.id, {
        shot_code: editDraft.shot_code.trim(),
        fx_notes: editDraft.fx_notes.trim(),
        label: editDraft.label.trim() || row.label,
        camera_spec: editDraft.camera_spec.trim(),
        tool_tag: editDraft.tool_tag.trim(),
        status: editDraft.status,
      });
      setEditingId(null);
      await onRefresh();
      toast.success(`Updated Scene ${editDraft.shot_code || row.shot_code}`);
    } catch {
      toast.error('Failed to save row.');
    }
  };

  const cycleStatus = async (row: EditTimelineClip) => {
    const idx = CLIP_STATUS_CYCLE.indexOf(row.status);
    const next = CLIP_STATUS_CYCLE[(idx + 1) % CLIP_STATUS_CYCLE.length];
    try {
      await editStudioApi.patchClip(row.id, { status: next });
      await onRefresh();
    } catch {
      toast.error('Could not update status.');
    }
  };

  const handleAddRow = async () => {
    if (!newRow.label.trim() && !newRow.shot_code.trim()) {
      toast.error('Enter at least a Scene or Action description.');
      return;
    }
    const maxOrd = allRows.reduce((m, r) => Math.max(m, r.order_index || 0), 0);
    const startSec = parseTimeStartForSort(newRow.fx_notes);
    try {
      await editStudioApi.createClip(projectId, {
        track: 'V1',
        shot_code: newRow.shot_code.trim() || String(allRows.length + 1),
        fx_notes: newRow.fx_notes.trim(),
        label: newRow.label.trim(),
        camera_spec: newRow.camera_spec.trim(),
        tool_tag: newRow.tool_tag.trim(),
        start_sec: startSec,
        duration_sec: 2.0,
        fps_mode: newRow.tool_tag.toLowerCase().includes('12') || newRow.label.includes('12 FPS') ? '12fps' : '24fps',
        status: 'planned',
        color: '#C41E3A',
        order_index: maxOrd + 1,
      });
      setNewRow({ shot_code: '', fx_notes: '', label: '', camera_spec: '', tool_tag: newRow.tool_tag });
      setAddingRow(false);
      await onRefresh();
      toast.success('Added row to Edit Sheet.');
    } catch {
      toast.error('Failed to add row.');
    }
  };

  const handleMoveRow = async (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= allRows.length) return;
    const a = allRows[idx];
    const b = allRows[target];
    try {
      await Promise.all([
        editStudioApi.patchClip(a.id, { order_index: b.order_index ?? target }),
        editStudioApi.patchClip(b.id, { order_index: a.order_index ?? idx }),
      ]);
      await onRefresh();
    } catch {
      toast.error('Failed to reorder rows.');
    }
  };

  const handleDeleteRow = async (row: EditTimelineClip) => {
    try {
      await editStudioApi.deleteClip(row.id);
      if (editingId === row.id) setEditingId(null);
      await onRefresh();
      toast.success(`Removed Scene ${row.shot_code || row.label}`);
    } catch {
      toast.error('Failed to delete row.');
    }
  };

  const handleLoadRamanaPreset = async () => {
    setLoadingPreset(true);
    try {
      await editStudioApi.batchClips(projectId, RAMANA_TEASER_PRESET);
      await onRefresh();
      toast.success('Loaded all 11 Ramana Teaser scenes into Edit Sheet!');
    } catch {
      toast.error('Failed to load teaser preset.');
    } finally {
      setLoadingPreset(false);
    }
  };

  const handleImport = async () => {
    if (!markdown.trim()) {
      toast.error('Paste a Markdown or Google Docs/Notion table first.');
      return;
    }
    setImporting(true);
    try {
      const res = await editStudioApi.importBlueprint(projectId, markdown);
      toast.success(
        `Imported ${res.clips_added} scene row(s)${res.blueprint_items_added ? ` & ${res.blueprint_items_added} checklist item(s)` : ''}.`
      );
      setMarkdown('');
      setImportOpen(false);
      await onRefresh();
    } catch {
      toast.error('Import failed — check table format.');
    } finally {
      setImporting(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const header = '| Scene | Time | Action & Visual Beat | Camera / Lens / Setup | Tool | Status |\n|---|---|---|---|---|---|';
    const body = filteredRows.map((r) => {
      const tc = r.fx_notes || `${formatTcFrames(r.start_sec, fps)} (${r.duration_sec.toFixed(1)}s)`;
      return `| ${r.shot_code || '—'} | ${tc} | ${r.label} | ${r.camera_spec || '—'} | ${r.tool_tag || '—'} | ${CLIP_STATUS_META[r.status]?.label || r.status} |`;
    });
    try {
      await navigator.clipboard.writeText(`${header}\n${body.join('\n')}`);
      toast.success('Copied Edit Sheet as Markdown table!');
    } catch {
      toast.error('Clipboard blocked.');
    }
  };

  const handleExportCsv = () => {
    const esc = (v: string) => `"${(v || '').replace(/"/g, '""')}"`;
    const rows = [
      ['Scene', 'Time', 'Action & Visual Beat', 'Camera / Lens / Setup', 'Tool', 'Status'].map(esc).join(','),
      ...filteredRows.map((r) =>
        [
          r.shot_code || '',
          r.fx_notes || `${formatTcFrames(r.start_sec, fps)}`,
          r.label || '',
          r.camera_spec || '',
          r.tool_tag || '',
          CLIP_STATUS_META[r.status]?.label || r.status,
        ]
          .map(esc)
          .join(',')
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'edit_sheet.csv';
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Exported edit_sheet.csv');
  };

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
      toast.error('Failed to add checklist item.');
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

  return (
    <div className="space-y-3 pb-10" data-testid="edit-sheet-panel">
      {/* Compact Header Toolbar */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#111318]/92 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-xl bg-[#C41E3A]/20 border border-[#C41E3A]/40 flex items-center justify-center shrink-0">
            <Table2 className="w-4 h-4 text-[#D4AF37]" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#F5F2EB] leading-tight">
              Teaser &amp; Edit Shot Sheet
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {allRows.length} scene row{allRows.length === 1 ? '' : 's'} • Saved to SQLite &amp; synced
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAddingRow((v) => !v)}
            data-testid="edit-sheet-add-row-btn"
            className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-[#D4AF37] text-[#111215] text-xs font-semibold hover:bg-[#E0BE4C] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Row
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            data-testid="open-import-blueprint-btn"
            className="inline-flex items-center gap-1 h-7 px-3 rounded-full border border-white/15 bg-white/[0.04] text-xs text-[#F5F2EB] hover:border-[#D4AF37] cursor-pointer"
          >
            <Upload className="w-3 h-3 text-[#D4AF37]" /> Paste Table
          </button>
          {allRows.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => void handleCopyMarkdown()}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-white/12 bg-white/[0.03] text-[11px] text-zinc-200 hover:border-[#D4AF37] cursor-pointer"
                title="Copy as Markdown table"
              >
                <Copy className="w-3 h-3" /> Copy
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-white/12 bg-white/[0.03] text-[11px] text-zinc-200 hover:border-[#D4AF37] cursor-pointer"
                title="Download CSV"
              >
                <Download className="w-3 h-3" /> CSV
              </button>
            </>
          )}
          {onOpenTimeline && (
            <button
              type="button"
              onClick={onOpenTimeline}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-sky-400/30 bg-sky-400/10 text-[11px] text-sky-200 hover:bg-sky-400/20 cursor-pointer"
              title="Open dedicated Timeline module"
            >
              Timeline <ExternalLink className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Search + Dynamic Tool Filters (shown when rows exist) */}
      {allRows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search scene, camera, lens, tool…"
              className="w-full h-7 rounded-full border border-white/10 bg-[#0D0F14] pl-8 pr-3 text-[11.5px] text-[#F5F2EB] placeholder:text-zinc-500 focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setToolFilter('ALL')}
              className={`h-6 px-2.5 rounded-full text-[10.5px] font-mono border cursor-pointer transition-colors ${
                toolFilter === 'ALL'
                  ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#D4AF37]'
                  : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white'
              }`}
            >
              All ({allRows.length})
            </button>
            {toolOptions.map((tool) => {
              const active = toolFilter === tool;
              const style = toolBadgeStyle(tool);
              return (
                <button
                  key={tool}
                  type="button"
                  onClick={() => setToolFilter(active ? 'ALL' : tool)}
                  style={
                    active
                      ? { backgroundColor: style.bg, borderColor: style.border, color: style.text }
                      : undefined
                  }
                  className={`h-6 px-2.5 rounded-full text-[10.5px] font-mono border cursor-pointer transition-colors ${
                    active ? 'font-semibold' : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white'
                  }`}
                >
                  {tool}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Inline Add Row Composer */}
      {addingRow && (
        <div className="rounded-2xl border border-[#D4AF37]/35 bg-[#12141B] p-3 grid grid-cols-1 md:grid-cols-[82px_150px_1.8fr_1.1fr_140px_auto] gap-2 items-center">
          <input
            value={newRow.shot_code}
            onChange={(e) => setNewRow((p) => ({ ...p, shot_code: e.target.value }))}
            placeholder="Scene (3A)"
            className="h-8 rounded-lg border border-white/12 bg-black/40 px-2 font-mono text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
          />
          <input
            value={newRow.fx_notes}
            onChange={(e) => setNewRow((p) => ({ ...p, fx_notes: e.target.value }))}
            placeholder="00:55.0 – 01:02.0"
            className="h-8 rounded-lg border border-white/12 bg-black/40 px-2 font-mono text-xs text-[#D4AF37] focus:outline-none focus:border-[#D4AF37]"
          />
          <input
            value={newRow.label}
            onChange={(e) => setNewRow((p) => ({ ...p, label: e.target.value }))}
            placeholder="Action & Visual Beat…"
            className="h-8 rounded-lg border border-white/12 bg-black/40 px-2.5 text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
          />
          <input
            value={newRow.camera_spec}
            onChange={(e) => setNewRow((p) => ({ ...p, camera_spec: e.target.value }))}
            placeholder="Camera / Lens / Setup…"
            className="h-8 rounded-lg border border-white/12 bg-black/40 px-2.5 text-xs text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
          />
          <input
            value={newRow.tool_tag}
            onChange={(e) => setNewRow((p) => ({ ...p, tool_tag: e.target.value }))}
            placeholder="Blender (File 1)"
            className="h-8 rounded-lg border border-white/12 bg-black/40 px-2 font-mono text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
          />
          <div className="flex items-center gap-1 justify-end">
            <button
              type="button"
              onClick={() => void handleAddRow()}
              className="h-8 px-3 rounded-full bg-[#D4AF37] text-[#111215] text-xs font-semibold cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setAddingRow(false)}
              className="h-8 w-8 rounded-full border border-white/12 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* MAIN CLEAN EDIT SHOT TABLE */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0B0C10]/95 overflow-hidden shadow-xl">
        {allRows.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <div className="h-11 w-11 rounded-2xl border border-[#D4AF37]/30 bg-[#D4AF37]/10 mx-auto flex items-center justify-center">
              <Table2 className="w-5 h-5 text-[#D4AF37]" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#F5F2EB]">
                Clean Teaser &amp; Editing Shot Sheet
              </p>
              <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                Keep your <strong className="text-zinc-200">Scene • Time • Action &amp; Visual Beat • Camera / Lens / Setup • Tool</strong> table neatly organized right here — zero video-editor clutter.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                disabled={loadingPreset}
                onClick={() => void handleLoadRamanaPreset()}
                data-testid="load-ramana-preset-btn"
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-[#C41E3A] hover:bg-[#D62846] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {loadingPreset ? 'Loading…' : 'Load Ramana Teaser (11 Scenes)'}
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full border border-white/15 bg-white/[0.05] text-xs text-[#F5F2EB] hover:border-[#D4AF37] cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#D4AF37]" /> Paste Custom Table
              </button>
              <button
                type="button"
                onClick={() => setAddingRow(true)}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full border border-white/15 bg-white/[0.05] text-xs text-[#F5F2EB] hover:border-[#D4AF37] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Blank Row
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-white/[0.03] text-[10px] font-mono uppercase tracking-[0.11em] text-zinc-400">
                  <th className="py-2.5 px-3 w-[72px]">Scene</th>
                  <th className="py-2.5 px-3 w-[165px]">Time</th>
                  <th className="py-2.5 px-3">Action &amp; Visual Beat</th>
                  <th className="py-2.5 px-3 w-[250px]">Camera / Lens / Setup</th>
                  <th className="py-2.5 px-3 w-[168px]">Tool</th>
                  <th className="py-2.5 px-3 w-[108px]">Status</th>
                  <th className="py-2.5 px-2 w-[86px] text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredRows.map((row, idx) => {
                  const isEditing = editingId === row.id;
                  const tStyle = toolBadgeStyle(row.tool_tag);
                  const st = CLIP_STATUS_META[row.status] || CLIP_STATUS_META.planned;
                  const timeDisplay =
                    row.fx_notes || `${formatTcFrames(row.start_sec, fps)} (${row.duration_sec.toFixed(1)}s)`;

                  if (isEditing) {
                    return (
                      <tr key={row.id} className="bg-[#151822]">
                        <td className="p-2 align-top">
                          <input
                            value={editDraft.shot_code}
                            onChange={(e) => setEditDraft((p) => ({ ...p, shot_code: e.target.value }))}
                            className="w-full h-7 rounded border border-white/15 bg-black/50 px-1.5 font-mono text-[11px] text-[#F5F2EB]"
                          />
                        </td>
                        <td className="p-2 align-top">
                          <input
                            value={editDraft.fx_notes}
                            onChange={(e) => setEditDraft((p) => ({ ...p, fx_notes: e.target.value }))}
                            className="w-full h-7 rounded border border-white/15 bg-black/50 px-1.5 font-mono text-[11px] text-[#D4AF37]"
                          />
                        </td>
                        <td className="p-2 align-top">
                          <textarea
                            rows={3}
                            value={editDraft.label}
                            onChange={(e) => setEditDraft((p) => ({ ...p, label: e.target.value }))}
                            className="w-full rounded border border-white/15 bg-black/50 p-1.5 text-[11.5px] text-[#F5F2EB] leading-relaxed"
                          />
                        </td>
                        <td className="p-2 align-top">
                          <textarea
                            rows={2}
                            value={editDraft.camera_spec}
                            onChange={(e) => setEditDraft((p) => ({ ...p, camera_spec: e.target.value }))}
                            className="w-full rounded border border-white/15 bg-black/50 p-1.5 text-[11px] text-[#F5F2EB] leading-relaxed"
                          />
                        </td>
                        <td className="p-2 align-top">
                          <input
                            value={editDraft.tool_tag}
                            onChange={(e) => setEditDraft((p) => ({ ...p, tool_tag: e.target.value }))}
                            className="w-full h-7 rounded border border-white/15 bg-black/50 px-1.5 font-mono text-[11px] text-[#F5F2EB]"
                          />
                        </td>
                        <td className="p-2 align-top">
                          <select
                            value={editDraft.status}
                            onChange={(e) =>
                              setEditDraft((p) => ({ ...p, status: e.target.value as EditClipStatus }))
                            }
                            className="w-full h-7 rounded border border-white/15 bg-black/60 px-1 text-[11px] text-[#F5F2EB]"
                          >
                            {CLIP_STATUS_CYCLE.map((s) => (
                              <option key={s} value={s} className="bg-[#111318]">
                                {CLIP_STATUS_META[s].label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-2 align-top text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void saveEdit(row)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#D4AF37] text-[#111215] mr-1 cursor-pointer"
                            title="Save"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/15 text-zinc-300 cursor-pointer"
                            title="Cancel"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr
                      key={row.id}
                      onDoubleClick={() => startEdit(row)}
                      className="group hover:bg-white/[0.03] transition-colors align-top"
                    >
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center justify-center min-w-[34px] rounded-md border border-[#C41E3A]/40 bg-[#C41E3A]/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#F5F2EB]">
                          {row.shot_code || idx + 1}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-[#D4AF37] tabular-nums leading-snug">
                        {timeDisplay}
                      </td>
                      <td className="py-3 px-3 text-[12px] text-[#F5F2EB] leading-relaxed">
                        {renderRichBeat(row.label)}
                      </td>
                      <td className="py-3 px-3 text-[11.5px] text-zinc-300 leading-relaxed">
                        {row.camera_spec ? renderRichBeat(row.camera_spec) : <span className="text-zinc-600">—</span>}
                      </td>
                      <td className="py-3 px-3">
                        {row.tool_tag ? (
                          <span
                            style={{
                              backgroundColor: tStyle.bg,
                              borderColor: tStyle.border,
                              color: tStyle.text,
                            }}
                            className="inline-block rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-medium whitespace-nowrap"
                          >
                            {row.tool_tag}
                          </span>
                        ) : (
                          <span className="text-zinc-600">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => void cycleStatus(row)}
                          title="Click to cycle status"
                          className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] hover:border-white/25 px-2.5 py-0.5 text-[10.5px] text-zinc-200 cursor-pointer whitespace-nowrap"
                        >
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: st.dot }} />
                          {st.label}
                        </button>
                      </td>
                      <td className="py-3 px-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => void handleMoveRow(idx, -1)}
                            disabled={idx === 0 || search !== '' || toolFilter !== 'ALL'}
                            className="p-1 text-zinc-400 hover:text-white disabled:opacity-25 cursor-pointer"
                            title="Move up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMoveRow(idx, 1)}
                            disabled={idx === allRows.length - 1 || search !== '' || toolFilter !== 'ALL'}
                            className="p-1 text-zinc-400 hover:text-white disabled:opacity-25 cursor-pointer"
                            title="Move down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEdit(row)}
                            className="p-1 text-zinc-400 hover:text-[#D4AF37] cursor-pointer"
                            title="Edit row"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteRow(row)}
                            className="p-1 text-zinc-400 hover:text-rose-400 cursor-pointer"
                            title="Delete row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Collapsible Prep Checklists & Render Rules */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#111318]/75 overflow-hidden">
        <button
          type="button"
          onClick={() => setChecklistOpen((v) => !v)}
          className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.03] cursor-pointer"
        >
          <span className="inline-flex items-center gap-2 font-semibold text-[#F5F2EB]">
            {checklistOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#D4AF37]" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
            )}
            <ListChecks className="w-3.5 h-3.5 text-[#D4AF37]" />
            Prep Checklist &amp; Render Rules
          </span>
          <span className="font-mono text-[10.5px] text-zinc-400">
            {doneItems}/{totalItems} done {totalItems > 0 ? `(${progressPct}%)` : ''}
          </span>
        </button>

        {checklistOpen && (
          <div className="p-3.5 pt-1 border-t border-white/[0.06] grid grid-cols-1 lg:grid-cols-3 gap-3">
            {SECTION_META.map((sec) => {
              const rows = blueprintItems.filter((i) => i.section_type === sec.id);
              const secDone = rows.filter((i) => i.is_done === 1).length;
              return (
                <div
                  key={sec.id}
                  className="rounded-xl border border-white/[0.07] bg-black/25 p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.06]">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5F2EB]">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: sec.accent }} />
                      {sec.title}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400">
                      {secDone}/{rows.length}
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-0.5">
                    {rows.length === 0 ? (
                      <p className="text-[11px] italic text-zinc-500 py-1">No items yet.</p>
                    ) : (
                      rows.map((item) => (
                        <div
                          key={item.id}
                          className="group flex items-start gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => void handleToggleItem(item)}
                            className={`mt-0.5 h-4 w-4 shrink-0 rounded flex items-center justify-center border cursor-pointer ${
                              item.is_done === 1
                                ? 'bg-emerald-500 border-emerald-400 text-[#0B0B0D]'
                                : 'border-white/25 hover:border-[#D4AF37]'
                            }`}
                          >
                            {item.is_done === 1 && <Check className="w-3 h-3" strokeWidth={3} />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className={item.is_done === 1 ? 'line-through text-zinc-500' : 'text-[#F5F2EB]'}>
                              {item.title}
                            </div>
                            {item.file_ref && (
                              <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-[#D4AF37]">
                                <FileCode2 className="w-2.5 h-2.5" />
                                {item.file_ref}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteItem(item.id)}
                            className="opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-rose-400 cursor-pointer shrink-0"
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
                      className="flex-1 h-7 rounded-full border border-white/[0.1] bg-black/40 px-3 text-[11px] text-[#F5F2EB] placeholder:text-zinc-500 focus:outline-none focus:border-[#D4AF37]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddItem(sec.id)}
                      className="h-7 w-7 rounded-full border border-white/[0.12] bg-white/[0.05] hover:border-[#D4AF37] text-[#D4AF37] flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Paste Table Modal */}
      {importOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setImportOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-2xl border border-[#D4AF37]/30 bg-[#0B0C10] p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#F5F2EB]">
                    Paste Edit Sheet Table
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    Copy-paste directly from <strong>Google Docs / Notion / Excel</strong> (tab-separated) or <strong>Markdown</strong> (`| Scene | Time | Action | Camera | Tool |`).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <textarea
                rows={11}
                autoFocus
                value={markdown}
                onChange={(e) => setMarkdown(e.target.value)}
                placeholder={SAMPLE_PASTE_TABLE}
                className="w-full rounded-xl border border-white/[0.12] bg-[#12141A] p-3 font-mono text-[11px] text-[#F5F2EB] placeholder:text-zinc-500 focus:outline-none focus:border-[#D4AF37]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setMarkdown(SAMPLE_PASTE_TABLE)}
                  className="text-[11px] font-mono text-[#D4AF37] hover:underline cursor-pointer"
                >
                  Insert sample format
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
                    {importing ? 'Importing…' : 'Import Rows'}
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
