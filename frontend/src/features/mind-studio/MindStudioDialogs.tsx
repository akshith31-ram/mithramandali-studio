import React, { useMemo, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Sparkles,
  Upload,
  Users,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Badge, Button, FieldLabel, Panel, Textarea } from '@/components/ui/primitives';
import { markdownOutlineToGraph } from './layout';
import { BraindumpBranch, MindStudioNode, TemplateKey } from './types';

// ── 1. Cold-Start Empty Canvas Blueprint Grid ────────────────────────────

export const StarterBlueprintGrid: React.FC<{
  projectTitle: string;
  onApplyTemplate: (key: TemplateKey) => void;
  onOpenBraindump: () => void;
  onOpenImport: () => void;
}> = ({ projectTitle, onApplyTemplate, onOpenBraindump, onOpenImport }) => {
  const cards: Array<{
    key: TemplateKey;
    title: string;
    desc: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      key: 'blank_root',
      title: `Root Node (${projectTitle})`,
      desc: 'Clean single starting node — press Tab to grow branches fast.',
      icon: <Sparkles className="w-4 h-4 text-[var(--mandali-gold)]" />,
      accent: 'border-[var(--mandali-gold)]/50',
    },
    {
      key: 'short_film_beats',
      title: 'Short Film Beat Web',
      desc: 'Cold Open, Inciting Incident, Midpoint Turn, Climax & Payoff.',
      icon: <Film className="w-4 h-4 text-[var(--mandali-gold)]" />,
      accent: 'border-[var(--border-subtle)]',
    },
    {
      key: 'character_conflict',
      title: 'Character Conflict Map',
      desc: 'Protagonist Want vs Need, Antagonist, Foil & Hidden Friction.',
      icon: <Users className="w-4 h-4 text-[var(--status-success)]" />,
      accent: 'border-[var(--border-subtle)]',
    },
    {
      key: 'visual_scene_breakdown',
      title: 'Visual Scene Breakdown',
      desc: 'Locations, Lighting, Lenses + an embedded Excalidraw SketchNode.',
      icon: <Camera className="w-4 h-4 text-[#22B8CF]" />,
      accent: 'border-[var(--border-subtle)]',
    },
    {
      key: 'teaser_sfx_map',
      title: '30s Teaser & SFX Map',
      desc: '0-5s Hook, SFX Rhythm Hits, Tenglish Punch & Hard Title Drop.',
      icon: <Volume2 className="w-4 h-4 text-[var(--mithra-red)]" />,
      accent: 'border-[var(--border-subtle)]',
    },
  ];

  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center p-6 pointer-events-none"
      data-testid="starter-blueprint-grid"
    >
      <Panel className="pointer-events-auto max-w-2xl w-full p-5 space-y-4 bg-[var(--bg-surface)]/95 backdrop-blur-sm border-[var(--border-strong)] shadow-2xl">
        <div className="space-y-1">
          <Badge tone="gold">Starter Blueprints</Badge>
          <h3 className="text-base font-semibold text-[var(--text-primary)]">
            Start brainstorming for {projectTitle}
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Pick a studio blueprint to seed your canvas, or paste rough notes & Markdown outlines.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {cards.map((c) => (
            <button
              key={c.key}
              type="button"
              data-testid={`blueprint-${c.key}`}
              onClick={() => onApplyTemplate(c.key)}
              className={`text-left rounded-[6px] border ${c.accent} bg-[var(--bg-canvas)] p-3 hover:border-[var(--mandali-gold)] transition-colors cursor-pointer space-y-1.5`}
            >
              <div className="flex items-center gap-1.5">
                {c.icon}
                <span className="text-xs font-semibold text-[var(--text-primary)]">{c.title}</span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)] leading-snug">{c.desc}</p>
            </button>
          ))}

          <button
            type="button"
            onClick={onOpenBraindump}
            className="text-left rounded-[6px] border border-dashed border-[var(--mandali-gold)]/55 bg-[var(--mandali-gold-soft)]/10 p-3 hover:bg-[var(--mandali-gold-soft)]/25 transition-colors cursor-pointer space-y-1.5"
          >
            <div className="flex items-center gap-1.5">
              <Wand2 className="w-4 h-4 text-[var(--mandali-gold)]" />
              <span className="text-xs font-semibold text-[var(--mandali-gold-ink)]">AI Brain-Dump</span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-snug">
              Turn messy Tenglish / Telugu / English thoughts into structured branches.
            </p>
          </button>
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
          <span>Tip: Double-click anywhere on canvas anytime to spawn a node.</span>
          <button
            type="button"
            onClick={onOpenImport}
            className="text-[var(--mandali-gold-ink)] hover:underline cursor-pointer inline-flex items-center gap-1"
          >
            <Upload className="w-3 h-3" /> Paste Markdown Outline
          </button>
        </div>
      </Panel>
    </div>
  );
};

// ── 2. AI Brain-Dump Modal ────────────────────────────────────────────────

const BranchPreviewTree: React.FC<{ branches: BraindumpBranch[]; depth?: number }> = ({ branches, depth = 0 }) => (
  <ul className={depth > 0 ? 'pl-4 border-l border-[var(--border-subtle)] space-y-1 mt-1' : 'space-y-1.5'}>
    {branches.map((b, i) => (
      <li key={`${depth}-${i}`} className="text-xs">
        <div className="flex items-center gap-1.5">
          <Badge tone="muted" className="text-[9px]">{b.category || 'Idea'}</Badge>
          <span className="font-semibold text-[var(--text-primary)] font-telugu">{b.title}</span>
        </div>
        {b.notes && <p className="text-[11px] text-[var(--text-muted)] pl-1 font-telugu">{b.notes}</p>}
        {b.children && b.children.length > 0 && <BranchPreviewTree branches={b.children} depth={depth + 1} />}
      </li>
    ))}
  </ul>
);

export const AiBraindumpModal: React.FC<{
  open: boolean;
  boardId: string;
  targetParentLabel: string;
  onInsertBranches: (rootLabel: string, branches: BraindumpBranch[]) => void;
  onClose: () => void;
}> = ({ open, boardId, targetParentLabel, onInsertBranches, onClose }) => {
  const [rawNotes, setRawNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{
    ok: boolean;
    configured: boolean;
    root_label: string;
    branches: BraindumpBranch[];
    message: string;
  } | null>(null);

  if (!open) return null;

  const handleGenerate = async () => {
    if (!rawNotes.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        configured: boolean;
        root_label: string;
        branches: BraindumpBranch[];
        message: string;
      }>(`/api/mindmaps/${boardId}/ai-braindump`, {
        method: 'POST',
        body: JSON.stringify({
          raw_notes: rawNotes,
          target_parent_label: targetParentLabel,
        }),
      });
      setPreview(res);
    } catch (err) {
      setPreview({
        ok: false,
        configured: false,
        root_label: '',
        branches: [],
        message: err instanceof Error ? err.message : 'AI Brain-Dump request failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" data-testid="ai-braindump-modal">
      <Panel className="w-full max-w-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
          <div className="flex items-center gap-2">
            <Wand2 className="w-4 h-4 text-[var(--mandali-gold)]" />
            <h3 className="text-sm font-semibold">AI Brain-Dump → Structured Subtree</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          <FieldLabel>Paste Rough Thoughts (EN / Tenglish / తెలుగు)</FieldLabel>
          <Textarea
            rows={5}
            value={rawNotes}
            onChange={(e) => setRawNotes(e.target.value)}
            placeholder="e.g., Hostel corridor lo midnight power cut. Ram panics about assignment, Ramana finds cold chai flask near warden door, then security flashlight reveals..."
            className="font-telugu"
          />
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Attaches under: <strong className="text-[var(--text-primary)]">{targetParentLabel || 'Root Topic'}</strong></span>
            <Button size="sm" variant="gold" onClick={handleGenerate} disabled={busy || !rawNotes.trim()}>
              <Sparkles className="w-3.5 h-3.5" /> {busy ? 'Structuring…' : 'Generate Tree Preview'}
            </Button>
          </div>
        </div>

        {preview && (
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 max-h-64 overflow-y-auto space-y-2">
            {!preview.ok || preview.branches.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)] space-y-1">
                <Badge tone="muted">{preview.configured ? 'Notice' : 'Offline Hint'}</Badge>
                <p>{preview.message || 'No branches generated.'}</p>
              </div>
            ) : (
              <>
                <div className="text-xs font-semibold text-[var(--mandali-gold-ink)]">
                  Preview: {preview.root_label} ({preview.branches.length} top branches)
                </div>
                <BranchPreviewTree branches={preview.branches} />
              </>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {preview?.ok && preview.branches.length > 0 && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                onInsertBranches(preview.root_label, preview.branches);
                onClose();
              }}
            >
              <Check className="w-3.5 h-3.5" /> Insert onto Canvas
            </Button>
          )}
        </div>
      </Panel>
    </div>
  );
};

// ── 3. Import Markdown / JSON / Excalidraw Modal ─────────────────────────

export const ImportMindModal: React.FC<{
  open: boolean;
  onImportMarkdown: (md: string, replaceCanvas: boolean) => void;
  onImportRawBackend: (format: 'json' | 'excalidraw', raw: string) => Promise<void>;
  onClose: () => void;
}> = ({ open, onImportMarkdown, onImportRawBackend, onClose }) => {
  const [fmt, setFmt] = useState<'markdown_tree' | 'json' | 'excalidraw'>('markdown_tree');
  const [raw, setRaw] = useState('');
  const [replaceCanvas, setReplaceCanvas] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const mdPreviewCount = useMemo(() => {
    if (fmt !== 'markdown_tree' || !raw.trim()) return 0;
    try {
      return markdownOutlineToGraph(raw).nodes.length;
    } catch {
      return 0;
    }
  }, [fmt, raw]);

  if (!open) return null;

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRaw(text);
    if (file.name.endsWith('.excalidraw')) setFmt('excalidraw');
    else if (file.name.endsWith('.json')) setFmt('json');
    else setFmt('markdown_tree');
  };

  const handleApply = async () => {
    setErrorMsg('');
    if (!raw.trim()) return;
    if (fmt === 'markdown_tree') {
      onImportMarkdown(raw, replaceCanvas);
      onClose();
      return;
    }
    setBusy(true);
    try {
      await onImportRawBackend(fmt, raw);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid import payload.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" data-testid="import-mind-modal">
      <Panel className="w-full max-w-xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[var(--mandali-gold)]" />
            <h3 className="text-sm font-semibold">Import Outline / JSON / Excalidraw</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {(
              [
                ['markdown_tree', 'Markdown Outline'],
                ['json', 'Mind JSON'],
                ['excalidraw', '.excalidraw'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFmt(k)}
                className={`px-2.5 py-1 rounded text-xs border cursor-pointer ${
                  fmt === k
                    ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                    : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="text-xs text-[var(--mandali-gold-ink)] hover:underline cursor-pointer inline-flex items-center gap-1">
            <Upload className="w-3.5 h-3.5" /> Load File
            <input type="file" accept=".md,.txt,.json,.excalidraw" onChange={handleFilePick} className="hidden" />
          </label>
        </div>

        <Textarea
          rows={8}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder={
            fmt === 'markdown_tree'
              ? '# Midnight Chai Short\n- Cold Open — Corridor lights flicker\n  - Ram checks laptop battery\n- Chai Turn — Warden arrives'
              : 'Paste valid JSON...'
          }
          className="font-mono text-xs"
        />

        {fmt === 'markdown_tree' && (
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceCanvas}
                onChange={(e) => setReplaceCanvas(e.target.checked)}
              />
              <span>Replace current canvas (unchecked appends to selected node)</span>
            </label>
            <Badge tone="gold">{mdPreviewCount} nodes parsed</Badge>
          </div>
        )}

        {errorMsg && <p className="text-xs text-[var(--status-danger)]">{errorMsg}</p>}

        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="gold" disabled={busy || !raw.trim()} onClick={handleApply}>
            <Check className="w-3.5 h-3.5" /> {busy ? 'Importing…' : 'Import to Board'}
          </Button>
        </div>
      </Panel>
    </div>
  );
};

// ── 4. Pitch / Presentation Mode Floating Controller ──────────────────────

export const PresentationModeOverlay: React.FC<{
  slides: MindStudioNode[];
  slideIndex: number;
  onPrev: () => void;
  onNext: () => void;
  onExit: () => void;
}> = ({ slides, slideIndex, onPrev, onNext, onExit }) => {
  const current = slides[slideIndex];
  if (!current) return null;

  return (
    <div
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 w-[92vw] max-w-2xl"
      data-testid="mind-presentation-overlay"
    >
      <Panel className="p-4 border-[var(--mandali-gold)]/60 bg-[var(--bg-surface)]/95 backdrop-blur-md shadow-2xl space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Badge tone="gold">
              Pitch Slide {slideIndex + 1} / {slides.length}
            </Badge>
            <Badge tone="muted">{current.data.category || (current.data.isRoot ? 'Root' : 'Branch')}</Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="secondary" onClick={onPrev} disabled={slideIndex <= 0} data-testid="present-prev-btn">
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </Button>
            <Button size="sm" variant="gold" onClick={onNext} disabled={slideIndex >= slides.length - 1} data-testid="present-next-btn">
              Next <ChevronRight className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={onExit} data-testid="present-exit-btn">
              <X className="w-3.5 h-3.5" /> Esc
            </Button>
          </div>
        </div>

        <div className="text-base font-semibold text-[var(--text-primary)] font-telugu">
          {current.data.label}
        </div>
        {current.type === 'sketchNode' && current.data.sketchSvg && (
          <div
            className="h-32 rounded-[14px] border border-[var(--lg-border)] bg-[var(--lg-input-bg)] p-2 flex items-center justify-center overflow-hidden [&>svg]:max-w-full [&>svg]:max-h-full [&>svg]:w-auto [&>svg]:h-auto"
            dangerouslySetInnerHTML={{
              __html: String(current.data.sketchSvg).replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, ''),
            }}
          />
        )}
        {current.data.notes && (
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed font-telugu">
            {current.data.notes}
          </p>
        )}
      </Panel>
    </div>
  );
};
