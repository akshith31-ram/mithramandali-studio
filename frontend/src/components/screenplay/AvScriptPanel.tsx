import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Copy,
  Download,
  Film,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { TeleprompterModal } from '@/components/screenplay/TeleprompterModal';
import {
  addProjectPart,
  deleteProjectPart,
  loadProjectParts,
  ProjectPart,
  renameProjectPart,
} from '@/lib/projectParts';
import { toast } from 'sonner';

export interface AvScriptRow {
  id: string;
  section?: string;
  visual: string;
  vo: string;
  sfx: string;
  durationSec: number;
  manualDuration?: boolean;
}

interface AvScriptPanelProps {
  projectId: string;
  projectTitle: string;
  activePartId?: string;
}

type CueChip = {
  label: string;
  target: 'visual' | 'sfx';
};

const CINEMA_CUE_CHIPS: CueChip[] = [
  { label: 'Reverb', target: 'sfx' },
  { label: 'Rewind', target: 'sfx' },
  { label: 'Flash', target: 'visual' },
  { label: 'Pixel Reveal', target: 'visual' },
  { label: 'Glitch', target: 'visual' },
  { label: 'Silence Drop', target: 'sfx' },
  { label: 'Bass Hit', target: 'sfx' },
  { label: 'Riser', target: 'sfx' },
  { label: 'Match Cut', target: 'visual' },
  { label: 'B&W -> Color', target: 'visual' },
];

const DEFAULT_OUTLINE_SAMPLE = `00:00 — OPENING HOOK
B&W footage + reverb:
"This is something I've always imagined..."
REWIND -> FLASH -> PIXEL REVEAL
PART 1 ENDING
"Today, I'm finally bringing him to you."`;

function newId(): string {
  return `av-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function estimateVoDuration(voText: string): number {
  const words = voText
    .replace(/["'“”‘’]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (words === 0) return 3;
  const raw = words / 2.3;
  return Math.max(2, Math.round(raw * 2) / 2);
}

function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mm = Math.floor(safe / 60);
  const ss = safe % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function storageKey(projectId: string, partId: string): string {
  return `mm_av_script_${projectId}_${partId}`;
}

function loadRows(projectId: string, partId: string): AvScriptRow[] {
  try {
    const raw = localStorage.getItem(storageKey(projectId, partId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((r) => ({
      id: typeof r.id === 'string' ? r.id : newId(),
      section: typeof r.section === 'string' ? r.section : '',
      visual: typeof r.visual === 'string' ? r.visual : '',
      vo: typeof r.vo === 'string' ? r.vo : '',
      sfx: typeof r.sfx === 'string' ? r.sfx : '',
      durationSec:
        typeof r.durationSec === 'number' && Number.isFinite(r.durationSec) && r.durationSec > 0
          ? r.durationSec
          : 3,
      manualDuration: Boolean(r.manualDuration),
    }));
  } catch {
    return [];
  }
}

function appendUniqueCue(current: string, cue: string): string {
  const trimmed = current.trim();
  if (!trimmed) return cue;
  if (trimmed.toLowerCase().includes(cue.toLowerCase())) return trimmed;
  return `${trimmed} · ${cue}`;
}

const SFX_KEYWORD_RE =
  /\b(reverb|rewind|silence|silence drop|bass|bass hit|riser|whoosh|boom|hit|bgm|sfx|music|heartbeat|echo|chime|drone|tick|breath)\b/i;
const VISUAL_KEYWORD_RE =
  /\b(b&w|bw|footage|flash|pixel|reveal|glitch|wireframe|clay|blender|grade|color|match cut|cut|zoom|pan|tilt|fade|dissolve|close-up|wide|montage|slow-mo|frame|shot|title card)\b/i;

/**
 * Deterministic 100% offline parser: turns rough director outline notes into structured AV rows.
 */
function parseOutlineToAvRows(input: string): AvScriptRow[] {
  // Split lines, also splitting on standalone ` / ` delimiters outside quotes
  const rawLines: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes(' / ') && !/^["“].*["”]$/.test(trimmed)) {
      for (const seg of trimmed.split(/\s+\/\s+/)) {
        if (seg.trim()) rawLines.push(seg.trim());
      }
    } else {
      rawLines.push(trimmed);
    }
  }

  const rows: AvScriptRow[] = [];
  let pendingSection = '';
  let pendingVisual = '';
  let pendingSfx = '';

  const flushPending = (vo = '') => {
    if (!pendingSection && !pendingVisual && !pendingSfx && !vo) return;
    const durationSec = vo ? estimateVoDuration(vo) : pendingVisual.includes('->') || pendingVisual.includes('→') ? 3 : 3;
    rows.push({
      id: newId(),
      section: pendingSection,
      visual: pendingVisual,
      vo,
      sfx: pendingSfx,
      durationSec,
      manualDuration: false,
    });
    pendingSection = '';
    pendingVisual = '';
    pendingSfx = '';
  };

  for (const line of rawLines) {
    // 1. Check quoted VO/Dialogue line ("..." or “...”)
    const quoteMatch = line.match(/["“]([^"”]+)["”]/);
    if (quoteMatch && quoteMatch[1].trim()) {
      const voText = quoteMatch[1].trim();
      const outside = line.replace(quoteMatch[0], '').replace(/^[:\s—–-]+|[:\s—–-]+$/g, '').trim();
      if (outside) {
        if (SFX_KEYWORD_RE.test(outside)) pendingSfx = appendUniqueCue(pendingSfx, outside);
        if (VISUAL_KEYWORD_RE.test(outside) || outside.includes('->') || outside.includes('→')) {
          pendingVisual = appendUniqueCue(pendingVisual, outside);
        }
      }
      flushPending(voText);
      continue;
    }

    // 2. Check MM:SS — SECTION HEADER
    const tcHeader = line.match(/^(\d{1,2}:\d{2})\s*[—–-]\s*(.+)$/);
    if (tcHeader) {
      flushPending();
      pendingSection = tcHeader[2].trim();
      continue;
    }

    // 3. Check PART X / ALL CAPS section header (excluding arrow transitions)
    const hasArrow = line.includes('->') || line.includes('→');
    const isPartLine = /^PART\s+\d+/i.test(line);
    const lettersOnly = line.replace(/[^A-Za-z]/g, '');
    const isAllCapsHeader =
      !hasArrow &&
      lettersOnly.length >= 3 &&
      lettersOnly === lettersOnly.toUpperCase() &&
      line.length <= 42 &&
      !SFX_KEYWORD_RE.test(line) &&
      !VISUAL_KEYWORD_RE.test(line);

    if (isPartLine || isAllCapsHeader) {
      flushPending();
      pendingSection = line.replace(/[:]+$/, '').trim();
      continue;
    }

    // 4. Arrow transition / VFX / SFX line
    if (hasArrow) {
      if (pendingVisual && !pendingSfx) {
        flushPending();
      }
      pendingVisual = appendUniqueCue(pendingVisual, line.replace(/[:]+$/, '').trim());
      if (SFX_KEYWORD_RE.test(line)) {
        const matched = line.match(SFX_KEYWORD_RE);
        if (matched) pendingSfx = appendUniqueCue(pendingSfx, matched[0]);
      }
      continue;
    }

    // 5. Split inline `A + B` clauses into visual vs sfx
    const subParts = line.replace(/[:]+$/, '').split(/\s+\+\s+/);
    let handled = false;
    for (const part of subParts) {
      const p = part.trim();
      if (!p) continue;
      const isSfx = SFX_KEYWORD_RE.test(p);
      const isVis = VISUAL_KEYWORD_RE.test(p);
      if (isSfx && !isVis) {
        pendingSfx = appendUniqueCue(pendingSfx, p);
        handled = true;
      } else if (isVis) {
        pendingVisual = appendUniqueCue(pendingVisual, p);
        if (isSfx) {
          const m = p.match(SFX_KEYWORD_RE);
          if (m) pendingSfx = appendUniqueCue(pendingSfx, m[0]);
        }
        handled = true;
      }
    }
    if (!handled) {
      pendingVisual = appendUniqueCue(pendingVisual, line.replace(/[:]+$/, '').trim());
    }
  }

  flushPending();
  return rows;
}

function escapeMdCell(s: string): string {
  return (s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br/>').trim();
}

export const AvScriptPanel: React.FC<AvScriptPanelProps> = ({
  projectId,
  projectTitle,
  activePartId,
}) => {
  const [parts, setParts] = useState<ProjectPart[]>(() => loadProjectParts(projectId));
  const [partId, setPartId] = useState<string>(
    () => activePartId || loadProjectParts(projectId)[0]?.id || 'part-1'
  );
  const [renamingPartId, setRenamingPartId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [rows, setRows] = useState<AvScriptRow[]>(() =>
    loadRows(projectId, activePartId || loadProjectParts(projectId)[0]?.id || 'part-1')
  );
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [teaserMode, setTeaserMode] = useState(false);
  const [outlineText, setOutlineText] = useState('');
  const [pasteMode, setPasteMode] = useState<'replace' | 'append'>('replace');

  // Reload when project changes or parts sync event fires
  useEffect(() => {
    const loadedParts = loadProjectParts(projectId);
    const nextPart =
      activePartId && loadedParts.some((p) => p.id === activePartId)
        ? activePartId
        : loadedParts[0]?.id || 'part-1';
    setParts(loadedParts);
    setPartId(nextPart);
    setRows(loadRows(projectId, nextPart));
    setActiveRowId(null);
  }, [projectId, activePartId]);

  useEffect(() => {
    const onPartsChanged = () => setParts(loadProjectParts(projectId));
    window.addEventListener('mm:project-parts-changed', onPartsChanged);
    return () => window.removeEventListener('mm:project-parts-changed', onPartsChanged);
  }, [projectId]);

  // Persist rows to localStorage on change
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(projectId, partId), JSON.stringify(rows));
    } catch {
      // ignore quota errors
    }
  }, [projectId, partId, rows]);

  // Close Paste modal on Escape
  useEffect(() => {
    if (!pasteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPasteOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pasteOpen]);

  const switchPart = (nextPart: string) => {
    setPartId(nextPart);
    setRows(loadRows(projectId, nextPart));
    setActiveRowId(null);
  };

  const addPart = () => {
    const updated = addProjectPart(projectId);
    const created = updated[updated.length - 1];
    setParts(updated);
    if (created) {
      setPartId(created.id);
      setRows([]);
      setActiveRowId(null);
    }
  };

  const commitRenamePart = (id: string) => {
    const updated = renameProjectPart(projectId, id, renameDraft);
    setParts(updated);
    setRenamingPartId(null);
    setRenameDraft('');
  };

  const handleDeletePart = (id: string) => {
    if (parts.length <= 1) return;
    const updated = deleteProjectPart(projectId, id);
    setParts(updated);
    if (partId === id && updated[0]) {
      setPartId(updated[0].id);
      setRows(loadRows(projectId, updated[0].id));
      setActiveRowId(null);
    }
  };

  const timedRows = useMemo(() => {
    let cursor = 0;
    return rows.map((row) => {
      const start = cursor;
      cursor += Math.max(0.5, Number(row.durationSec) || 0);
      return { ...row, timecode: formatTimecode(start) };
    });
  }, [rows]);

  const totalDurationSec = useMemo(
    () => rows.reduce((sum, r) => sum + Math.max(0.5, Number(r.durationSec) || 0), 0),
    [rows]
  );

  const avgShotSec = rows.length > 0 ? totalDurationSec / rows.length : 0;

  const addRow = useCallback(() => {
    const r: AvScriptRow = {
      id: newId(),
      section: '',
      visual: '',
      vo: '',
      sfx: '',
      durationSec: 3,
      manualDuration: false,
    };
    setRows((prev) => [...prev, r]);
    setActiveRowId(r.id);
  }, []);

  const updateRow = useCallback((id: string, patch: Partial<AvScriptRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next: AvScriptRow = { ...row, ...patch };
        if (patch.vo !== undefined && !row.manualDuration && patch.durationSec === undefined) {
          next.durationSec = estimateVoDuration(patch.vo);
        }
        return next;
      })
    );
  }, []);

  const moveRow = useCallback((index: number, delta: -1 | 1) => {
    setRows((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  }, []);

  const duplicateRow = useCallback((index: number) => {
    setRows((prev) => {
      const src = prev[index];
      if (!src) return prev;
      const dup: AvScriptRow = { ...src, id: newId() };
      const copy = [...prev];
      copy.splice(index + 1, 0, dup);
      return copy;
    });
  }, []);

  const deleteRow = useCallback((id: string) => {
    setRows((prev) => prev.filter((r) => r.id !== id));
    setActiveRowId((cur) => (cur === id ? null : cur));
  }, []);

  const handleChipClick = (chip: CueChip) => {
    const targetId = activeRowId && rows.some((r) => r.id === activeRowId) ? activeRowId : rows[rows.length - 1]?.id;
    if (!targetId) {
      const created: AvScriptRow = {
        id: newId(),
        section: '',
        visual: chip.target === 'visual' ? chip.label : '',
        vo: '',
        sfx: chip.target === 'sfx' ? chip.label : '',
        durationSec: 3,
        manualDuration: false,
      };
      setRows([created]);
      setActiveRowId(created.id);
      return;
    }
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== targetId) return row;
        if (chip.target === 'visual') {
          return { ...row, visual: appendUniqueCue(row.visual, chip.label) };
        }
        return { ...row, sfx: appendUniqueCue(row.sfx, chip.label) };
      })
    );
    setActiveRowId(targetId);
  };

  const handleBuildFromOutline = () => {
    const parsed = parseOutlineToAvRows(outlineText);
    if (parsed.length === 0) {
      toast.error('Paste at least one line to build the AV script.');
      return;
    }
    if (pasteMode === 'replace') {
      setRows(parsed);
      setActiveRowId(parsed[0].id);
    } else {
      setRows((prev) => [...prev, ...parsed]);
      setActiveRowId(parsed[0].id);
    }
    setPasteOpen(false);
    setOutlineText('');
    toast.success(`${pasteMode === 'replace' ? 'Built' : 'Appended'} ${parsed.length} AV script row${parsed.length === 1 ? '' : 's'}.`);
  };

  const handleExportMarkdown = () => {
    const partLabel = partId.replace('-', ' ').toUpperCase();
    const lines = [
      `# ${projectTitle} — AV Script (${partLabel})`,
      '',
      `**Total Cut Duration:** ${formatTimecode(totalDurationSec)} • **Rows:** ${timedRows.length}`,
      '',
      '| Timecode | Section | Visual / VFX / Grade | VO / Dialogue | SFX / BGM / Transition | Duration (s) |',
      '|---|---|---|---|---|---|',
      ...timedRows.map(
        (r) =>
          `| \`${r.timecode}\` | ${escapeMdCell(r.section || '')} | ${escapeMdCell(r.visual)} | ${escapeMdCell(r.vo)} | ${escapeMdCell(r.sfx)} | ${r.durationSec.toFixed(1)}s |`
      ),
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = projectTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    a.href = url;
    a.download = `${slug}-${partId}-av-script.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success('Exported AV Script Markdown (.md)');
  };

  return (
    <div className="space-y-3 pb-10" data-testid="av-script-panel">
      {/* Top Summary & Actions Bar */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Film className="w-4 h-4 text-[#D4AF37]" />
            <span>AV Split-Script</span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1 text-[11px] font-mono-time">
            <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span className="text-[var(--text-muted)]">Total Cut:</span>
            <strong className="text-[var(--text-primary)]">{formatTimecode(totalDurationSec)}</strong>
            <span className="opacity-40">•</span>
            <span className="text-[var(--text-secondary)]">Avg Shot: {avgShotSec.toFixed(1)}s</span>
            <span className="opacity-40">•</span>
            <span className="text-[var(--text-secondary)]">{rows.length} rows</span>
          </div>

          <button
            type="button"
            onClick={() => setTeaserMode((v) => !v)}
            data-testid="av-teaser-mode-toggle"
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium border cursor-pointer transition-colors ${
              teaserMode
                ? 'bg-amber-500/18 border-amber-400/60 text-amber-300'
                : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Teaser / Reel Mode
          </button>

          {/* Shared Multi-Part Switcher (double-click to rename, × to delete when >1 part) */}
          <div className="inline-flex flex-wrap items-center gap-1">
            {parts.map((p) =>
              renamingPartId === p.id ? (
                <input
                  key={p.id}
                  type="text"
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => commitRenamePart(p.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRenamePart(p.id);
                    if (e.key === 'Escape') {
                      setRenamingPartId(null);
                      setRenameDraft('');
                    }
                  }}
                  className="h-6 w-24 rounded-full px-2 text-[11px] bg-[var(--bg-canvas)] border border-[#D4AF37] text-[var(--text-primary)] focus:outline-none"
                />
              ) : (
                <div
                  key={p.id}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                    partId === p.id
                      ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                      : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => switchPart(p.id)}
                    onDoubleClick={() => {
                      setRenamingPartId(p.id);
                      setRenameDraft(p.name);
                    }}
                    title="Click to switch • Double-click to rename"
                    className="cursor-pointer"
                  >
                    {p.name}
                  </button>
                  {parts.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeletePart(p.id);
                      }}
                      title={`Remove ${p.name}`}
                      className="opacity-55 hover:opacity-100 hover:text-[#E5484D] cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              )
            )}
            <button
              type="button"
              onClick={addPart}
              title="Add new Part (e.g., Part 2, Teaser)"
              className="rounded-full px-2 py-1 text-[11px] border border-dashed border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--mandali-gold)] cursor-pointer"
            >
              + Part
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTeleprompterOpen(true)}
            data-testid="av-teleprompter-btn"
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium backdrop-blur-md bg-white/[0.06] border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-white/[0.11] cursor-pointer transition-colors"
          >
            <Film className="w-3.5 h-3.5 text-[#D4AF37]" />
            Teleprompter
          </button>

          <button
            type="button"
            onClick={() => setPasteOpen(true)}
            data-testid="av-paste-outline-btn"
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium backdrop-blur-md bg-white/[0.06] border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-white/[0.11] cursor-pointer transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5 text-[#D4AF37]" />
            Paste Outline
          </button>

          <button
            type="button"
            onClick={addRow}
            data-testid="av-add-row-btn"
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] active:scale-[0.98] shadow-sm cursor-pointer transition-all"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Row
          </button>

          <button
            type="button"
            onClick={handleExportMarkdown}
            disabled={rows.length === 0}
            data-testid="av-export-md-btn"
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export .MD
          </button>
        </div>
      </div>

      {/* Inline Quick Cinema Cue Chips Bar */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3 py-2 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[10px] font-mono-time uppercase tracking-[0.12em] text-[var(--mandali-gold-ink)] mr-1">
          <Sparkles className="w-3 h-3 text-[#D4AF37]" />
          Quick Cues:
        </span>
        {CINEMA_CUE_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => handleChipClick(chip)}
            title={`Append "${chip.label}" to active row's ${chip.target === 'visual' ? 'Visual' : 'SFX / Transition'} column`}
            className="rounded-full px-2.5 py-0.5 text-[11px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[#D4AF37]/60 hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* 5-Column Director's AV Script Table */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        {timedRows.length === 0 ? (
          <div className="p-10 flex flex-col items-center justify-center text-center gap-2.5">
            <Film className="w-6 h-6 text-[#D4AF37] opacity-80" />
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              No AV script rows yet
            </div>
            <p className="text-xs text-[var(--text-muted)] max-w-md">
              Add a row manually or click <strong className="text-[var(--text-secondary)]">Paste Outline</strong> to auto-build timecoded Visual, VO, and SFX rows offline.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 text-[10px] font-mono-time uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  <th className="py-2.5 px-3 w-[112px]">Timecode</th>
                  <th className="py-2.5 px-3 w-[26%]">Visual / VFX / Grade</th>
                  <th className="py-2.5 px-3 w-[32%]">VO / Dialogue</th>
                  <th className="py-2.5 px-3 w-[22%]">SFX / BGM / Transition</th>
                  <th className="py-2.5 px-3 w-[116px]">Duration (s)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {timedRows.map((row, idx) => {
                  const isActive = activeRowId === row.id;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => setActiveRowId(row.id)}
                      className={`align-top transition-colors ${
                        isActive ? 'bg-[var(--mandali-gold-soft)]/12' : 'hover:bg-[var(--bg-elevated)]/30'
                      }`}
                      style={{
                        borderLeft: isActive ? '3px solid #D4AF37' : '3px solid transparent',
                      }}
                    >
                      {/* 1. Timecode + Section Marker + Row Controls */}
                      <td className="p-2.5 space-y-1.5">
                        <div className="font-mono-time text-xs font-semibold text-[#D4AF37]">
                          {row.timecode}
                        </div>
                        <input
                          type="text"
                          value={row.section || ''}
                          onChange={(e) => updateRow(row.id, { section: e.target.value })}
                          placeholder="Section…"
                          aria-label="Section marker"
                          className="w-full rounded px-1.5 py-0.5 text-[10px] font-mono-time uppercase tracking-wider bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[#D4AF37]"
                        />
                        <div className="flex items-center gap-0.5 pt-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveRow(idx, -1);
                            }}
                            title="Move up"
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === timedRows.length - 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              moveRow(idx, 1);
                            }}
                            title="Move down"
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              duplicateRow(idx);
                            }}
                            title="Duplicate row"
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteRow(row.id);
                            }}
                            title="Delete row"
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[#E5484D] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>

                      {/* 2. Visual / VFX / Grade */}
                      <td className="p-2.5">
                        <textarea
                          rows={3}
                          value={row.visual}
                          onFocus={() => setActiveRowId(row.id)}
                          onChange={(e) => updateRow(row.id, { visual: e.target.value })}
                          placeholder="e.g., B&W footage -> Flash -> Pixel Reveal"
                          className="w-full rounded-lg px-2.5 py-2 text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 focus:outline-none focus:border-[#D4AF37] resize-y"
                        />
                      </td>

                      {/* 3. VO / Dialogue (Telugu-safe line-height 1.84) */}
                      <td className="p-2.5">
                        <textarea
                          rows={3}
                          value={row.vo}
                          onFocus={() => setActiveRowId(row.id)}
                          onChange={(e) => updateRow(row.id, { vo: e.target.value })}
                          placeholder="Write VO / dialogue (EN, Tenglish, తెలుగు)…"
                          className="w-full rounded-lg px-2.5 py-2 text-xs font-telugu bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 focus:outline-none focus:border-[#D4AF37] resize-y"
                          style={{ lineHeight: 1.84 }}
                        />
                      </td>

                      {/* 4. SFX / BGM / Transition */}
                      <td className="p-2.5">
                        <textarea
                          rows={3}
                          value={row.sfx}
                          onFocus={() => setActiveRowId(row.id)}
                          onChange={(e) => updateRow(row.id, { sfx: e.target.value })}
                          placeholder="e.g., Reverb · Silence Drop · Bass Hit"
                          className="w-full rounded-lg px-2.5 py-2 text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 focus:outline-none focus:border-[#D4AF37] resize-y"
                        />
                      </td>

                      {/* 5. Duration (s) + Auto VO Timer */}
                      <td className="p-2.5 space-y-1.5">
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={row.durationSec}
                          onFocus={() => setActiveRowId(row.id)}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            updateRow(row.id, {
                              durationSec: Number.isFinite(val) && val > 0 ? val : 0.5,
                              manualDuration: true,
                            });
                          }}
                          aria-label="Duration in seconds"
                          className="w-full rounded-lg px-2 py-1.5 text-xs font-mono-time bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[#D4AF37]"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            updateRow(row.id, {
                              durationSec: estimateVoDuration(row.vo),
                              manualDuration: false,
                            });
                          }}
                          title="Auto-calculate from VO word count (~2.3 words/sec, min 2.0s)"
                          className="w-full rounded-full px-2 py-0.5 text-[10px] font-mono-time border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[#D4AF37] hover:border-[#D4AF37]/50 cursor-pointer transition-colors"
                        >
                          {row.manualDuration ? 'Reset Auto' : 'Auto VO'}
                        </button>
                        {teaserMode && row.durationSec > 4.5 && (
                          <div className="rounded-md border border-amber-400/45 bg-amber-500/14 px-1.5 py-0.5 text-[9px] font-medium text-amber-300 leading-tight">
                            Long hold — add cut/SFX
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 1-Click Offline "Paste Outline -> Auto-Build" Portal Modal */}
      {pasteOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Paste Outline to Build AV Script"
            onClick={() => setPasteOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                    <Wand2 className="w-4 h-4 text-[#D4AF37]" />
                    Paste Outline → Auto-Build AV Script
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    100% offline deterministic parser — detects section markers, quoted VO lines (auto-timed), arrow transitions, and VFX/SFX cues.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPasteOpen(false)}
                  aria-label="Close"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <textarea
                rows={8}
                autoFocus
                value={outlineText}
                onChange={(e) => setOutlineText(e.target.value)}
                placeholder={DEFAULT_OUTLINE_SAMPLE}
                className="w-full rounded-xl p-3 text-xs font-mono-time bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[#D4AF37] resize-y"
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPasteMode('replace')}
                    className={`rounded-full px-3 py-1 text-xs cursor-pointer transition-colors ${
                      pasteMode === 'replace'
                        ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Replace Rows
                  </button>
                  <button
                    type="button"
                    onClick={() => setPasteMode('append')}
                    className={`rounded-full px-3 py-1 text-xs cursor-pointer transition-colors ${
                      pasteMode === 'append'
                        ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Append Rows
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPasteOpen(false)}
                    className="h-8 px-4 rounded-full text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleBuildFromOutline}
                    data-testid="av-build-script-btn"
                    className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] cursor-pointer shadow-sm"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    Build AV Script
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      <TeleprompterModal
        open={teleprompterOpen}
        title={`${projectTitle} • ${parts.find((p) => p.id === partId)?.name || partId}`}
        lines={timedRows
          .filter((r) => r.vo.trim().length > 0)
          .map((r) => ({
            id: r.id,
            label: r.section ? `${r.timecode} • ${r.section}` : r.timecode,
            text: r.vo,
          }))}
        onClose={() => setTeleprompterOpen(false)}
      />
    </div>
  );
};
