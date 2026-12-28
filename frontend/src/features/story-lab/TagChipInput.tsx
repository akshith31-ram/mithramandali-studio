import React, { useMemo, useRef, useState } from 'react';
import { Hash, Sparkles, X } from 'lucide-react';

export interface TagStat {
  tag: string;
  count: number;
}

interface TagChipInputProps {
  tags: string[];
  onChange: (next: string[]) => void;
  availableTags?: TagStat[];
  sourceTextForHashExtract?: string;
  placeholder?: string;
}

function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/,+$/, '').trim();
}

export const TagChipInput: React.FC<TagChipInputProps> = ({
  tags,
  onChange,
  availableTags = [],
  sourceTextForHashExtract = '',
  placeholder = 'Type tag + Enter or ,',
}) => {
  const [draft, setDraft] = useState('');
  const [openSuggest, setOpenSuggest] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const addTag = (raw: string) => {
    const clean = normalizeTag(raw);
    if (!clean) return;
    if (tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setDraft('');
      return;
    }
    onChange([...tags, clean]);
    setDraft('');
    setActiveIndex(0);
  };

  const removeTag = (target: string) => {
    onChange(tags.filter((t) => t !== target));
  };

  const suggestions = useMemo(() => {
    const q = normalizeTag(draft).toLowerCase();
    const existingLower = new Set(tags.map((t) => t.toLowerCase()));
    return availableTags
      .filter((item) => !existingLower.has(item.tag.toLowerCase()))
      .filter((item) => !q || item.tag.toLowerCase().includes(q))
      .slice(0, 7);
  }, [availableTags, draft, tags]);

  const inlineHashMatches = useMemo(() => {
    if (!sourceTextForHashExtract) return [];
    const found: string[] = [];
    const regex = /#([A-Za-z0-9_\-\u0C00-\u0C7F]{2,32})/g;
    let match: RegExpExecArray | null;
    const existingLower = new Set(tags.map((t) => t.toLowerCase()));
    while ((match = regex.exec(sourceTextForHashExtract)) !== null) {
      const candidate = match[1].trim();
      if (candidate && !existingLower.has(candidate.toLowerCase()) && !found.some((f) => f.toLowerCase() === candidate.toLowerCase())) {
        found.push(candidate);
      }
    }
    return found;
  }, [sourceTextForHashExtract, tags]);

  const extractInlineHashtags = () => {
    if (inlineHashMatches.length === 0) return;
    onChange([...tags, ...inlineHashMatches]);
  };

  return (
    <div className="relative space-y-1.5">
      <div
        className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 focus-within:border-[var(--mandali-gold)] transition-colors cursor-text"
        onClick={() => inputRef.current?.focus()}
      >
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--mandali-gold)]/30 bg-[var(--mandali-gold-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--mandali-gold-ink)]"
          >
            <span>#{tag}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeTag(tag);
              }}
              aria-label={`Remove tag ${tag}`}
              className="rounded-full p-0.5 hover:bg-black/20 transition-colors"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          </span>
        ))}

        <input
          ref={inputRef}
          type="text"
          value={draft}
          placeholder={tags.length === 0 ? placeholder : 'Add tag...'}
          onFocus={() => setOpenSuggest(true)}
          onBlur={() => {
            window.setTimeout(() => setOpenSuggest(false), 150);
          }}
          onChange={(e) => {
            const val = e.target.value;
            if (val.endsWith(',')) {
              addTag(val.slice(0, -1));
            } else {
              setDraft(val);
              setOpenSuggest(true);
              setActiveIndex(0);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              e.stopPropagation();
              if (openSuggest && suggestions.length > 0 && draft.trim() && suggestions[activeIndex] && suggestions[activeIndex].tag.toLowerCase() !== normalizeTag(draft).toLowerCase()) {
                addTag(draft);
              } else if (draft.trim()) {
                addTag(draft);
              } else if (openSuggest && suggestions[activeIndex]) {
                addTag(suggestions[activeIndex].tag);
              }
            } else if (e.key === 'Tab' && openSuggest && draft.trim() && suggestions.length > 0) {
              e.preventDefault();
              addTag(suggestions[activeIndex]?.tag || draft);
            } else if (e.key === 'Backspace' && !draft && tags.length > 0) {
              e.preventDefault();
              removeTag(tags[tags.length - 1]);
            } else if (e.key === 'ArrowDown' && suggestions.length > 0) {
              e.preventDefault();
              setOpenSuggest(true);
              setActiveIndex((prev) => (prev + 1) % suggestions.length);
            } else if (e.key === 'ArrowUp' && suggestions.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
            } else if (e.key === 'Escape') {
              setOpenSuggest(false);
            }
          }}
          className="min-w-[110px] flex-1 bg-transparent py-0.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none font-telugu"
        />
      </div>

      {inlineHashMatches.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1">
          <span className="text-[11px] text-[var(--text-muted)] truncate">
            Found hashtags in notes: {inlineHashMatches.map((h) => `#${h}`).join(', ')}
          </span>
          <button
            type="button"
            onClick={extractInlineHashtags}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--mandali-gold)] hover:underline shrink-0"
          >
            <Sparkles className="w-3 h-3" /> Extract {inlineHashMatches.length}
          </button>
        </div>
      )}

      {openSuggest && suggestions.length > 0 && (
        <div
          role="listbox"
          aria-label="Project tag suggestions"
          className="absolute left-0 right-0 z-50 mt-1 max-h-44 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-[var(--shadow-panel)]"
        >
          <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
            <Hash className="w-2.5 h-2.5" /> Project Tags
          </div>
          {suggestions.map((s, idx) => (
            <button
              key={s.tag}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                addTag(s.tag);
              }}
              className={`flex w-full items-center justify-between rounded-[var(--radius-sm)] px-2 py-1.5 text-left text-xs transition-colors ${
                idx === activeIndex
                  ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)]'
                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <span>#{s.tag}</span>
              <span className="text-[10px] font-mono-time text-[var(--text-muted)]">{s.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
