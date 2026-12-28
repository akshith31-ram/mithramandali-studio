import React, { useEffect, useMemo, useRef } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import Mention from '@tiptap/extension-mention';
import { PluginKey } from '@tiptap/pm/state';
import { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { computePosition, offset, shift } from '@floating-ui/dom';
import { AtSign, Bold, Hash, Italic, List } from 'lucide-react';
import { StoryEntitiesFeed } from '@/lib/types';

export interface MentionCandidate {
  id: string;
  label: string;
  subtitle: string;
  char: '@' | '#';
  entityType: 'character' | 'world';
  color?: string;
}

export interface MentionClickPayload {
  id: string;
  label: string;
  char: '@' | '#';
}

interface Props {
  valueText: string;
  valueJson?: string;
  onChange: (next: { text: string; json: string }) => void;
  entities: StoryEntitiesFeed;
  placeholder?: string;
  compact?: boolean;
  minHeightClass?: string;
  editorKey?: string;
  onMentionClick?: (payload: MentionClickPayload) => void;
}

function parseDocInitialContent(valueJson?: string, valueText?: string) {
  if (valueJson && valueJson !== '{}' && valueJson.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(valueJson);
      if (parsed && parsed.type === 'doc') {
        return parsed;
      }
    } catch {
      // fall through to plain text conversion
    }
  }
  const clean = valueText || '';
  if (!clean.trim()) return '';
  return {
    type: 'doc',
    content: clean.split('\n').map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  };
}

function createSuggestionRenderer(triggerChar: '@' | '#') {
  return () => {
    let container: HTMLDivElement | null = null;
    let selectedIndex = 0;
    let latestProps: SuggestionProps<MentionCandidate> | null = null;

    const positionPopup = (props: SuggestionProps<MentionCandidate>) => {
      if (!container || !props.clientRect) return;
      const getRect = props.clientRect;
      const virtualRef = {
        getBoundingClientRect: () => getRect() || new DOMRect(0, 0, 0, 0),
      };
      computePosition(virtualRef, container, {
        placement: 'bottom-start',
        strategy: 'fixed',
        middleware: [offset(6), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        if (!container) return;
        container.style.left = `${x}px`;
        container.style.top = `${y}px`;
      });
    };

    const renderList = () => {
      if (!container || !latestProps) return;
      const items = latestProps.items;
      container.innerHTML = '';

      const header = document.createElement('div');
      header.className =
        'px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] border-b border-[var(--border-subtle)] text-[var(--mandali-gold-ink)] flex items-center justify-between';
      header.textContent =
        triggerChar === '@' ? 'Link Character (@)' : 'Link Location / Lore (#)';
      container.appendChild(header);

      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'px-3 py-2 text-xs text-[var(--text-muted)]';
        empty.textContent =
          triggerChar === '@'
            ? 'No matching character in Tab D.'
            : 'No matching location or lore in Tab F.';
        container.appendChild(empty);
        return;
      }

      items.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'w-full text-left px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ' +
          (idx === selectedIndex
            ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]');

        const left = document.createElement('span');
        left.className = 'font-medium truncate';
        left.textContent = `${item.char}${item.label}`;

        const badge = document.createElement('span');
        badge.className =
          'text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-muted)] shrink-0';
        badge.textContent = item.subtitle;

        btn.appendChild(left);
        btn.appendChild(badge);
        btn.onmousedown = (e) => {
          e.preventDefault();
          latestProps?.command({ id: item.id, label: item.label });
        };
        container?.appendChild(btn);
      });
    };

    return {
      onStart: (props: SuggestionProps<MentionCandidate>) => {
        latestProps = props;
        selectedIndex = 0;
        container = document.createElement('div');
        container.className =
          'fixed z-[9999] w-72 max-h-60 overflow-y-auto rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl';
        document.body.appendChild(container);
        renderList();
        positionPopup(props);
      },
      onUpdate: (props: SuggestionProps<MentionCandidate>) => {
        latestProps = props;
        selectedIndex = 0;
        renderList();
        positionPopup(props);
      },
      onKeyDown: (props: SuggestionKeyDownProps) => {
        if (!latestProps || !latestProps.items.length) {
          if (props.event.key === 'Escape') {
            container?.remove();
            container = null;
            return true;
          }
          return false;
        }
        if (props.event.key === 'ArrowDown') {
          selectedIndex = (selectedIndex + 1) % latestProps.items.length;
          renderList();
          return true;
        }
        if (props.event.key === 'ArrowUp') {
          selectedIndex =
            (selectedIndex - 1 + latestProps.items.length) % latestProps.items.length;
          renderList();
          return true;
        }
        if (props.event.key === 'Enter' || props.event.key === 'Tab') {
          const picked = latestProps.items[selectedIndex];
          if (picked) {
            latestProps.command({ id: picked.id, label: picked.label });
          }
          return true;
        }
        if (props.event.key === 'Escape') {
          container?.remove();
          container = null;
          return true;
        }
        return false;
      },
      onExit: () => {
        container?.remove();
        container = null;
        latestProps = null;
      },
    };
  };
}

export const StoryMentionEditor: React.FC<Props> = ({
  valueText,
  valueJson,
  onChange,
  entities,
  placeholder = 'Write here… Type @ to link Characters, # to link Locations & Lore',
  compact = false,
  minHeightClass = 'min-h-[84px]',
  editorKey = 'default',
  onMentionClick,
}) => {
  const entitiesRef = useRef<StoryEntitiesFeed>(entities);
  entitiesRef.current = entities;
  const lastLoadedKeyRef = useRef<string>(editorKey);

  const extensions = useMemo(
    () => [
      StarterKit.configure(
        compact
          ? {
              heading: false,
              bulletList: false,
              orderedList: false,
              blockquote: false,
              codeBlock: false,
            }
          : { heading: { levels: [2, 3] } }
      ),
      Placeholder.configure({ placeholder }),
      CharacterCount,
      Mention.configure({
        HTMLAttributes: { class: 'story-mention-chip' },
        renderText: ({ node }) =>
          `${node.attrs.mentionSuggestionChar ?? '@'}${node.attrs.label ?? node.attrs.id ?? ''}`,
        renderHTML: ({ node }) => [
          'span',
          {
            class: 'story-mention-chip',
            'data-type': 'mention',
            'data-id': node.attrs.id,
            'data-label': node.attrs.label,
            'data-mention-suggestion-char': node.attrs.mentionSuggestionChar || '@',
          },
          `${node.attrs.mentionSuggestionChar || '@'}${node.attrs.label ?? node.attrs.id ?? ''}`,
        ],
        suggestions: [
          {
            char: '@',
            pluginKey: new PluginKey('storyCharMention'),
            allowSpaces: true,
            items: ({ query }): MentionCandidate[] => {
              const q = query.toLowerCase();
              return entitiesRef.current.characters
                .filter((c) => !q || c.name.toLowerCase().includes(q) || c.role.toLowerCase().includes(q))
                .slice(0, 8)
                .map((c) => ({
                  id: c.id,
                  label: c.name,
                  subtitle: c.role || 'Character',
                  char: '@',
                  entityType: 'character',
                  color: c.color,
                }));
            },
            render: createSuggestionRenderer('@'),
          },
          {
            char: '#',
            pluginKey: new PluginKey('storyWorldMention'),
            allowSpaces: true,
            items: ({ query }): MentionCandidate[] => {
              const q = query.toLowerCase();
              const merged = new Map<string, MentionCandidate>();
              for (const loc of entitiesRef.current.locations) {
                merged.set(loc.id, {
                  id: loc.id,
                  label: loc.name,
                  subtitle: 'Location',
                  char: '#',
                  entityType: 'world',
                });
              }
              for (const w of entitiesRef.current.world_entries) {
                if (!merged.has(w.id)) {
                  merged.set(w.id, {
                    id: w.id,
                    label: w.name,
                    subtitle: w.item_type || 'Lore',
                    char: '#',
                    entityType: 'world',
                  });
                }
              }
              return Array.from(merged.values())
                .filter((item) => !q || item.label.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q))
                .slice(0, 8);
            },
            render: createSuggestionRenderer('#'),
          },
        ],
      }),
    ],
    [compact, placeholder]
  );

  const editor = useEditor({
    extensions,
    content: parseDocInitialContent(valueJson, valueText),
    onUpdate: ({ editor: ed }) => {
      onChange({
        text: ed.getText({ blockSeparator: '\n' }),
        json: JSON.stringify(ed.getJSON()),
      });
    },
  });

  useEffect(() => {
    if (!editor) return;
    if (lastLoadedKeyRef.current !== editorKey) {
      lastLoadedKeyRef.current = editorKey;
      editor.commands.setContent(parseDocInitialContent(valueJson, valueText), {
        emitUpdate: false,
      });
    } else if (!editor.isFocused) {
      const incoming = valueText || '';
      const current = editor.getText({ blockSeparator: '\n' });
      if (incoming !== current && (!valueJson || valueJson === '{}')) {
        editor.commands.setContent(parseDocInitialContent(valueJson, valueText), {
          emitUpdate: false,
        });
      }
    }
  }, [editor, editorKey, valueJson, valueText]);

  const editorState = useEditorState({
    editor,
    selector: (ctx) => {
      if (!ctx.editor) {
        return { isBold: false, isItalic: false, isBullet: false, words: 0 };
      }
      return {
        isBold: ctx.editor.isActive('bold'),
        isItalic: ctx.editor.isActive('italic'),
        isBullet: ctx.editor.isActive('bulletList'),
        words: ctx.editor.storage.characterCount?.words() ?? 0,
      };
    },
  });

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement)?.closest('[data-type="mention"]') as HTMLElement | null;
    if (!target || !onMentionClick) return;
    const id = target.getAttribute('data-id') || '';
    const label = target.getAttribute('data-label') || '';
    const ch = (target.getAttribute('data-mention-suggestion-char') === '#' ? '#' : '@') as '@' | '#';
    if (id) {
      onMentionClick({ id, label, char: ch });
    }
  };

  return (
    <div className="rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] focus-within:border-[var(--mandali-gold)] transition-colors">
      <div className="flex items-center justify-between gap-2 px-2 py-1 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              editor?.chain().focus().toggleBold().run();
            }}
            className={`p-1 rounded text-xs cursor-pointer ${
              editorState?.isBold
                ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            title="Bold"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              editor?.chain().focus().toggleItalic().run();
            }}
            className={`p-1 rounded text-xs cursor-pointer ${
              editorState?.isItalic
                ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            title="Italic"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          {!compact && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                editor?.chain().focus().toggleBulletList().run();
              }}
              className={`p-1 rounded text-xs cursor-pointer ${
                editorState?.isBullet
                  ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
              title="Bullet list"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="h-3 w-px bg-[var(--border-subtle)] mx-1" />
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              editor?.chain().focus().insertContent('@').run();
            }}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] text-[var(--mandali-gold-ink)] hover:bg-[var(--mandali-gold-soft)] cursor-pointer"
            title="Insert Character mention"
          >
            <AtSign className="w-3 h-3" /> Char
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              editor?.chain().focus().insertContent('#').run();
            }}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] text-sky-400 hover:bg-sky-500/15 cursor-pointer"
            title="Insert Location or Lore mention"
          >
            <Hash className="w-3 h-3" /> Lore
          </button>
        </div>
        <span className="text-[10px] font-mono-time text-[var(--text-muted)]">
          {editorState?.words ?? 0}w
        </span>
      </div>
      <div
        onClick={handleContainerClick}
        className={`story-tiptap px-3 py-2 ${minHeightClass}`}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
};
