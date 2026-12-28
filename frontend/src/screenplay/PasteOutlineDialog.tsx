import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Wand2, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import { ScriptBeat } from './useBeats';

interface PasteOutlineDialogProps {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onCommit: (beats: Partial<ScriptBeat>[], requestId: string) => Promise<unknown>;
}

interface ParsedPreview {
  count: number;
  total_tc: string;
  beats: Array<Partial<ScriptBeat> & { start_tc?: string; computed_duration_ms?: number }>;
}

const SAMPLE_OUTLINE = `00:00 — OPENING HOOK
B&W footage + reverb: "This is something I've always imagined..."
REWIND → FLASH → PIXEL REVEAL
Then the actual journey begins.
PART 1 ENDING: "Today, I'm finally bringing him to you."`;

export const PasteOutlineDialog: React.FC<PasteOutlineDialogProps> = ({
  open,
  projectId,
  onClose,
  onCommit,
}) => {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<ParsedPreview | null>(null);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleParse = async () => {
    if (!text.trim()) {
      toast.error('Paste some outline text first.');
      return;
    }
    setParsing(true);
    try {
      const res = await apiFetch<ParsedPreview>(`/api/projects/${projectId}/outline/parse`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      setPreview(res);
    } catch {
      toast.error('Failed to parse outline.');
    } finally {
      setParsing(false);
    }
  };

  const handleCommit = async () => {
    if (!preview || preview.beats.length === 0) return;
    setCommitting(true);
    try {
      const reqId = `outline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await onCommit(preview.beats, reqId);
      if (res) {
        toast.success(`Appended ${preview.beats.length} beats.`);
        setText('');
        setPreview(null);
        onClose();
      }
    } finally {
      setCommitting(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Paste outline"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl flex flex-col gap-4 overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-[#D4AF37]" />
              Paste outline
            </h3>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Offline deterministic preview — parses headers, quoted VO, arrows, SFX &amp; grade cues without saving until you click Append Beats.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <textarea
          rows={6}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={SAMPLE_OUTLINE}
          className="w-full shrink-0 rounded-xl p-3 text-xs font-mono bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[#D4AF37]"
        />

        <div className="flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={handleParse}
            disabled={parsing || !text.trim()}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-medium border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:border-[#D4AF37] disabled:opacity-40 cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5 text-[#D4AF37]" />
            {parsing ? 'Parsing…' : 'Preview Parse'}
          </button>
          {preview && (
            <span className="text-xs font-mono text-[#D4AF37]">
              {preview.count} beats • Total {preview.total_tc}
            </span>
          )}
        </div>

        {/* Live 4-Column Preview Table */}
        {preview && preview.beats.length > 0 && (
          <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] font-mono uppercase text-[var(--text-muted)]">
                  <th className="py-2 px-2.5 w-16">TC</th>
                  <th className="py-2 px-2.5">Visual &amp; VFX</th>
                  <th className="py-2 px-2.5">VO</th>
                  <th className="py-2 px-2.5">SFX / Transition / Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {preview.beats.map((b, i) => (
                  <tr key={i}>
                    <td className="py-2 px-2.5 font-mono text-[#D4AF37] whitespace-nowrap">
                      {b.start_tc}
                    </td>
                    <td className="py-2 px-2.5 text-[var(--text-primary)]">
                      {b.section && (
                        <div className="text-[10px] font-mono uppercase text-[#D4AF37]">
                          {b.section}
                        </div>
                      )}
                      {b.visual || '—'}
                    </td>
                    <td className="py-2 px-2.5 font-telugu text-[var(--text-primary)]">
                      {b.vo || '—'}
                    </td>
                    <td className="py-2 px-2.5 text-[var(--text-secondary)]">
                      {[b.sfx, b.transition, b.grade].filter(Boolean).join(' · ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 shrink-0 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-full text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!preview || preview.beats.length === 0 || committing}
            onClick={handleCommit}
            data-testid="outline-append-beats-btn"
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] disabled:opacity-40 cursor-pointer"
          >
            {committing ? 'Appending…' : 'Append Beats'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
