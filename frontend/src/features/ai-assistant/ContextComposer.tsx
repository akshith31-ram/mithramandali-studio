import React, { useState } from 'react';
import {
  AtSign,
  Copy,
  Eye,
  FileText,
  Plus,
  Send,
  Square,
  X,
} from 'lucide-react';
import { AIContextPreview, AIContextScope } from '@/lib/types';
import { Badge, Button, Textarea } from '@/components/ui/primitives';

interface ContextComposerProps {
  scope: AIContextScope;
  onChangeScope: (next: AIContextScope) => void;
  contextPreview: AIContextPreview | null;
  draftMessage: string;
  onChangeDraft: (val: string) => void;
  streaming: boolean;
  onSend: () => void;
  onStop: () => void;
  onCopyGroundedPrompt: () => void;
  dynamicPlaceholder: string;
}

export const ContextComposer: React.FC<ContextComposerProps> = ({
  scope,
  onChangeScope,
  contextPreview,
  draftMessage,
  onChangeDraft,
  streaming,
  onSend,
  onStop,
  onCopyGroundedPrompt,
  dynamicPlaceholder,
}) => {
  const [showContextPicker, setShowContextPicker] = useState(false);
  const [showFactsModal, setShowFactsModal] = useState(false);
  const [showExcerpt, setShowExcerpt] = useState(false);

  const entities = contextPreview?.entities;

  const toggleId = (
    field: 'scene_ids' | 'character_ids' | 'beat_ids' | 'shot_ids' | 'audio_track_ids',
    id: string
  ) => {
    const current = scope[field];
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    onChangeScope({ ...scope, [field]: next });
  };

  const selectedChips: Array<{
    key: string;
    label: string;
    onRemove: () => void;
  }> = [];

  entities?.scenes
    .filter((s) => scope.scene_ids.includes(s.id))
    .forEach((s) =>
      selectedChips.push({
        key: `sc-${s.id}`,
        label: s.label,
        onRemove: () => toggleId('scene_ids', s.id),
      })
    );
  entities?.characters
    .filter((c) => scope.character_ids.includes(c.id))
    .forEach((c) =>
      selectedChips.push({
        key: `ch-${c.id}`,
        label: `@${c.label}`,
        onRemove: () => toggleId('character_ids', c.id),
      })
    );
  entities?.beats
    .filter((b) => scope.beat_ids.includes(b.id))
    .forEach((b) =>
      selectedChips.push({
        key: `bt-${b.id}`,
        label: `Beat: ${b.label}`,
        onRemove: () => toggleId('beat_ids', b.id),
      })
    );
  entities?.shots
    .filter((sh) => scope.shot_ids.includes(sh.id))
    .forEach((sh) =>
      selectedChips.push({
        key: `sh-${sh.id}`,
        label: `Shot ${sh.label}`,
        onRemove: () => toggleId('shot_ids', sh.id),
      })
    );
  entities?.audio_tracks
    .filter((t) => scope.audio_track_ids.includes(t.id))
    .forEach((t) =>
      selectedChips.push({
        key: `au-${t.id}`,
        label: `Audio: ${t.label}`,
        onRemove: () => toggleId('audio_track_ids', t.id),
      })
    );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === '@' && !e.shiftKey) {
      setShowContextPicker(true);
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!streaming && draftMessage.trim()) onSend();
    }
  };

  return (
    <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2.5 relative">
      {/* Context Chips + Token Estimator Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowContextPicker((v) => !v)}
            data-testid="add-context-btn"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-[var(--text-primary)] cursor-pointer"
          >
            <Plus className="w-3 h-3 text-[var(--mandali-gold)]" /> Context
            <AtSign className="w-3 h-3 text-[var(--text-muted)]" />
          </button>

          <button
            type="button"
            onClick={() => setShowExcerpt((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border cursor-pointer ${
              showExcerpt || scope.excerpt
                ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)]/50 text-[var(--mandali-gold-ink)]'
                : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <FileText className="w-3 h-3" /> Excerpt
          </button>

          {selectedChips.map((ch) => (
            <span
              key={ch.key}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--mandali-gold-soft)] border border-[var(--mandali-gold)]/40 text-[var(--mandali-gold-ink)]"
            >
              <span>{ch.label}</span>
              <button
                type="button"
                onClick={ch.onRemove}
                className="hover:text-white cursor-pointer"
                aria-label={`Remove ${ch.label}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}

          {selectedChips.length === 0 && (
            <span className="text-[11px] text-[var(--text-muted)]">
              Auto-grounding full slate (Story Foundation + top scenes/shots)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span data-testid="context-token-badge">
            <Badge tone="muted">
              ~{contextPreview?.estimated_tokens ?? 0} tokens
            </Badge>
          </span>
          <button
            type="button"
            onClick={() => setShowFactsModal((v) => !v)}
            data-testid="preview-facts-btn"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Eye className="w-3 h-3" /> Preview Facts
          </button>
          <button
            type="button"
            onClick={onCopyGroundedPrompt}
            data-testid="copy-grounded-prompt-btn"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--mandali-gold-ink)] hover:border-[var(--mandali-gold)] cursor-pointer"
          >
            <Copy className="w-3 h-3" /> Copy Grounded Prompt
          </button>
        </div>
      </div>

      {/* Collapsible Entity Picker Popover */}
      {showContextPicker && entities && (
        <div
          className="p-3 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-xl space-y-2.5 max-h-64 overflow-y-auto"
          data-testid="context-picker-popover"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Pin Specific SQLite Entities into Context
            </span>
            <button
              type="button"
              onClick={() => setShowContextPicker(false)}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Done
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">Scenes</div>
              <div className="flex flex-wrap gap-1">
                {entities.scenes.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleId('scene_ids', s.id)}
                    data-testid={`ctx-pick-scene-${s.id}`}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      scope.scene_ids.includes(s.id)
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">Characters</div>
              <div className="flex flex-wrap gap-1">
                {entities.characters.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleId('character_ids', c.id)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      scope.character_ids.includes(c.id)
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    @{c.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">Shots</div>
              <div className="flex flex-wrap gap-1">
                {entities.shots.map((sh) => (
                  <button
                    key={sh.id}
                    type="button"
                    onClick={() => toggleId('shot_ids', sh.id)}
                    data-testid={`ctx-pick-shot-${sh.id}`}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      scope.shot_ids.includes(sh.id)
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {sh.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">Beats & Audio</div>
              <div className="flex flex-wrap gap-1">
                {entities.beats.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => toggleId('beat_ids', b.id)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      scope.beat_ids.includes(b.id)
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
                {entities.audio_tracks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleId('audio_track_ids', t.id)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      scope.audio_track_ids.includes(t.id)
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 pt-1 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={scope.include_foundation}
                onChange={(e) => onChangeScope({ ...scope, include_foundation: e.target.checked })}
              />
              Include Story Foundation
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={scope.include_workspace_links}
                onChange={(e) => onChangeScope({ ...scope, include_workspace_links: e.target.checked })}
              />
              Include Linked Google IDs
            </label>
          </div>
        </div>
      )}

      {/* Preview Verified Facts Drawer */}
      {showFactsModal && (
        <div
          className="p-3 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] space-y-2 max-h-56 overflow-y-auto"
          data-testid="verified-facts-drawer"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--mandali-gold-ink)]">
              Verified SQLite Facts Brief ({contextPreview?.facts_summary})
            </span>
            <button
              type="button"
              onClick={() => setShowFactsModal(false)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Close
            </button>
          </div>
          <pre className="text-[11px] font-mono whitespace-pre-wrap text-[var(--text-secondary)]">
            {contextPreview?.verified_facts_markdown || 'Loading context...'}
          </pre>
        </div>
      )}

      {/* Optional Original Excerpt Field */}
      {showExcerpt && (
        <Textarea
          rows={2}
          value={scope.excerpt}
          onChange={(e) => onChangeScope({ ...scope, excerpt: e.target.value })}
          placeholder="Optional beat, dialogue excerpt, or Telugu/Tenglish lines to compare or punch up..."
          className="text-xs font-telugu"
        />
      )}

      {/* Main Prompt Box */}
      <div className="flex items-end gap-2">
        <Textarea
          rows={2}
          value={draftMessage}
          onChange={(e) => onChangeDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={dynamicPlaceholder}
          className="text-xs font-telugu flex-1 resize-none"
          data-testid="copilot-prompt-input"
        />
        {streaming ? (
          <Button type="button" variant="danger" size="md" onClick={onStop} data-testid="copilot-stop-btn">
            <Square className="w-3.5 h-3.5" /> Stop
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={!draftMessage.trim()}
            onClick={onSend}
            data-testid="copilot-send-btn"
          >
            <Send className="w-3.5 h-3.5" /> Send
          </Button>
        )}
      </div>
    </div>
  );
};
