import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extensions';
import {
  Camera,
  Check,
  Columns2,
  Music2,
  Redo2,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ModuleId, SceneElementItem, ScreenplayElementType } from '@/lib/types';
import { Button, Input } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { computeWordDiffParts, hasTeluguChars } from './screenplayUtils';

export const ELEMENT_OPTIONS: Array<{ type: ScreenplayElementType; label: string; short: string }> = [
  { type: 'scene_heading', label: 'Scene Heading', short: 'Heading' },
  { type: 'action', label: 'Action', short: 'Action' },
  { type: 'character', label: 'Character', short: 'Char' },
  { type: 'parenthetical', label: 'Parenthetical', short: '(Paren)' },
  { type: 'dialogue', label: 'Dialogue', short: 'Dialogue' },
  { type: 'transition', label: 'Transition', short: 'Transition' },
];

const CYCLE_ORDER: ScreenplayElementType[] = [
  'action',
  'character',
  'dialogue',
  'parenthetical',
  'transition',
  'scene_heading',
];

const EXTENSIONS_LIST = ['V.O.', 'O.S.', "CONT'D"] as const;

const StudioCueBadge = Node.create({
  name: 'studioCue',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      kind: {
        default: 'SHOT',
        parseHTML: (el) => el.getAttribute('data-cue-kind') || 'SHOT',
        renderHTML: (attrs) => ({ 'data-cue-kind': attrs.kind }),
      },
      label: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-cue-label') || '',
        renderHTML: (attrs) => ({ 'data-cue-label': attrs.label }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-studio-cue="true"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const kind = String(node.attrs.kind || 'SHOT');
    const label = String(node.attrs.label || '');
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        'data-studio-cue': 'true',
        contenteditable: 'false',
        class: `sp-inline-cue sp-cue-${kind.toLowerCase()}`,
      }),
      `${kind}: ${label}`,
    ];
  },
});

const ScreenplayBlock = Node.create({
  name: 'paragraph',
  group: 'block',
  content: 'inline*',
  defining: true,

  addAttributes() {
    return {
      elementType: {
        default: 'action' as ScreenplayElementType,
        parseHTML: (element) =>
          (element.getAttribute('data-element-type') as ScreenplayElementType) || 'action',
        renderHTML: (attributes) => ({
          'data-element-type': attributes.elementType,
          class: `sp-block sp-${attributes.elementType}${attributes.dualGroup ? ' sp-dual' : ''}`,
        }),
      },
      extension: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-extension') || '',
        renderHTML: (attributes) =>
          attributes.extension ? { 'data-extension': attributes.extension } : {},
      },
      dualGroup: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-dual-group') || null,
        renderHTML: (attributes) =>
          attributes.dualGroup ? { 'data-dual-group': attributes.dualGroup } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'p[data-element-type]' }, { tag: 'p' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['p', mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const current = (this.editor.getAttributes('paragraph').elementType ||
          'action') as ScreenplayElementType;
        const idx = CYCLE_ORDER.indexOf(current);
        const next = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
        return this.editor.commands.updateAttributes('paragraph', {
          elementType: next,
          extension: next === 'character' ? this.editor.getAttributes('paragraph').extension || '' : '',
        });
      },
      Enter: () => {
        const current = (this.editor.getAttributes('paragraph').elementType ||
          'action') as ScreenplayElementType;
        let nextType: ScreenplayElementType = 'action';
        if (current === 'character' || current === 'vo' || current === 'os' || current === 'parenthetical') {
          nextType = 'dialogue';
        } else if (current === 'dialogue') {
          nextType = 'action';
        }
        return this.editor
          .chain()
          .splitBlock()
          .updateAttributes('paragraph', { elementType: nextType, extension: '', dualGroup: null })
          .run();
      },
    };
  },
});

function parseTextToInlineContent(text: string): Array<Record<string, unknown>> {
  if (!text) return [];
  const regex = /\[\[(SHOT|SFX|BEAT):([^\]]+)\]\]/g;
  const nodes: Array<Record<string, unknown>> = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push({ type: 'text', text: text.slice(lastIdx, match.index) });
    }
    nodes.push({
      type: 'studioCue',
      attrs: { kind: match[1], label: match[2].trim() },
    });
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < text.length) {
    nodes.push({ type: 'text', text: text.slice(lastIdx) });
  }
  return nodes;
}

function normalizeLegacyElement(el: SceneElementItem): {
  elementType: ScreenplayElementType;
  extension: string;
  content: string;
} {
  let etype = (el.element_type || 'action') as ScreenplayElementType;
  let ext = (el.extension || '').trim().toUpperCase();
  let content = el.content || '';
  if (etype === 'vo') {
    etype = 'character';
    if (!ext) ext = 'V.O.';
  } else if (etype === 'os') {
    etype = 'character';
    if (!ext) ext = 'O.S.';
  }
  if (etype === 'character') {
    const m = content.match(/\s*\((V\.O\.|O\.S\.|CONT'D)\)\s*$/i);
    if (m) {
      if (!ext) ext = m[1].toUpperCase();
      content = content.replace(/\s*\((V\.O\.|O\.S\.|CONT'D)\)\s*$/i, '').trim();
    }
  }
  return { elementType: etype, extension: ext, content };
}

function elementsToDoc(elements: SceneElementItem[]) {
  const safe =
    elements.length > 0
      ? elements
      : [{ element_type: 'action' as ScreenplayElementType, content: '' }];
  return {
    type: 'doc',
    content: safe.map((el) => {
      const norm = normalizeLegacyElement(el);
      return {
        type: 'paragraph',
        attrs: {
          elementType: norm.elementType,
          extension: norm.extension,
          dualGroup: el.dual_group || null,
        },
        content: parseTextToInlineContent(norm.content),
      };
    }),
  };
}

interface JsonInlineNode {
  type?: string;
  text?: string;
  attrs?: { kind?: string; label?: string };
}

interface JsonParagraphNode {
  attrs?: { elementType?: string; extension?: string; dualGroup?: string | null };
  content?: JsonInlineNode[];
}

function docToElements(jsonDoc: { content?: JsonParagraphNode[] }): SceneElementItem[] {
  const blocks = jsonDoc.content || [];
  return blocks.map((b, idx) => {
    const inlineParts = (b.content || []).map((node) => {
      if (node.type === 'studioCue') {
        const k = node.attrs?.kind || 'SHOT';
        const l = node.attrs?.label || '';
        return `[[${k}:${l}]]`;
      }
      return node.text || '';
    });
    return {
      element_type: (b.attrs?.elementType || 'action') as ScreenplayElementType,
      content: inlineParts.join(''),
      extension: b.attrs?.extension || '',
      dual_group: b.attrs?.dualGroup || null,
      sort_order: idx,
    };
  });
}

interface AIRewritePreview {
  mode: string;
  original_text: string;
  rewritten_text: string;
  rationale: string;
  message: string;
  configured: boolean;
  from: number;
  to: number;
}

interface Props {
  projectId: string;
  sceneId: string;
  sceneKey: string;
  elements: SceneElementItem[];
  fontSizePx?: number;
  paperTheme: 'dark' | 'light';
  characterNames: string[];
  onChange: (nextElements: SceneElementItem[]) => void;
  onSpawnShot: (selectedText: string) => Promise<{ shot_number: string; title: string } | null>;
  onNavigateModule?: (m: ModuleId) => void;
  externalInsertCueRef?: React.MutableRefObject<((name: string) => void) | null>;
}

export const ScreenplayEditorCanvas: React.FC<Props> = ({
  projectId,
  sceneId,
  sceneKey,
  elements,
  fontSizePx = 14,
  paperTheme,
  characterNames,
  onChange,
  onSpawnShot,
  onNavigateModule,
  externalInsertCueRef,
}) => {
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [customInstr, setCustomInstr] = useState('');
  const [aiPreview, setAiPreview] = useState<AIRewritePreview | null>(null);
  const [cuePromptKind, setCuePromptKind] = useState<'SFX' | 'BEAT' | null>(null);
  const [cueInput, setCueInput] = useState('');
  const lastSceneKeyRef = useRef<string>(sceneKey);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        paragraph: false,
        heading: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        codeBlock: false,
        horizontalRule: false,
      }),
      StudioCueBadge,
      ScreenplayBlock,
      Placeholder.configure({
        placeholder:
          'Write scene action or dialogue (English, Tenglish, Telugu Unicode)... Tab switches element type; INT./EXT. auto-formats headings.',
      }),
    ],
    content: elementsToDoc(elements),
    onUpdate: ({ editor: ed }) => {
      // Auto-detect INT./EXT. prefix on an action line
      const attrs = ed.getAttributes('paragraph');
      if (attrs.elementType === 'action') {
        const $from = ed.state.selection.$from;
        const blockText = $from.parent.textContent || '';
        if (/^(INT\.\/EXT\.|I\/E\.|INT\.|EXT\.)\s+\S+/i.test(blockText)) {
          ed.commands.updateAttributes('paragraph', { elementType: 'scene_heading' });
        }
      }
      onChange(docToElements(ed.getJSON() as { content?: JsonParagraphNode[] }));
    },
  });

  useEffect(() => {
    if (!editor) return;
    if (lastSceneKeyRef.current !== sceneKey) {
      lastSceneKeyRef.current = sceneKey;
      editor.commands.setContent(elementsToDoc(elements), { emitUpdate: false });
      setAiPreview(null);
    }
  }, [sceneKey, editor, elements]);

  // Also allow external reset when scene elements reload from snapshot/search-replace/docs pull
  const elementsHash = useMemo(
    () => elements.map((e) => `${e.element_type}:${e.extension || ''}:${e.content}`).join('|'),
    [elements]
  );
  const internalSyncRef = useRef(false);
  useEffect(() => {
    if (!editor) return;
    const currentHash = docToElements(editor.getJSON() as { content?: JsonParagraphNode[] })
      .map((e) => `${e.element_type}:${e.extension || ''}:${e.content}`)
      .join('|');
    if (currentHash !== elementsHash && !internalSyncRef.current) {
      editor.commands.setContent(elementsToDoc(elements), { emitUpdate: false });
    }
    internalSyncRef.current = false;
  }, [elementsHash, editor]);

  // Expose quick cue insertion cleanly into live editor cursor/end
  useEffect(() => {
    if (!externalInsertCueRef || !editor) return;
    externalInsertCueRef.current = (charName: string) => {
      editor
        .chain()
        .focus('end')
        .insertContent([
          {
            type: 'paragraph',
            attrs: { elementType: 'character', extension: '' },
            content: [{ type: 'text', text: charName.toUpperCase() }],
          },
          {
            type: 'paragraph',
            attrs: { elementType: 'dialogue', extension: '' },
            content: [],
          },
        ])
        .run();
    };
  }, [editor, externalInsertCueRef]);

  const editorState = useEditorState({
    editor,
    selector: (ctx) => {
      if (!ctx.editor) {
        return {
          elementType: 'action' as ScreenplayElementType,
          extension: '',
          dualGroup: null as string | null,
          blockText: '',
          selectionText: '',
          hasSelection: false,
          canUndo: false,
          canRedo: false,
          hasTelugu: false,
        };
      }
      const attrs = ctx.editor.getAttributes('paragraph') || {};
      const { from, to } = ctx.editor.state.selection;
      const selTxt = from < to ? ctx.editor.state.doc.textBetween(from, to, ' ') : '';
      const blkTxt = ctx.editor.state.selection.$from.parent.textContent || '';
      return {
        elementType: (attrs.elementType || 'action') as ScreenplayElementType,
        extension: String(attrs.extension || ''),
        dualGroup: (attrs.dualGroup as string | null) || null,
        blockText: blkTxt,
        selectionText: selTxt,
        hasSelection: from < to && selTxt.trim().length > 0,
        canUndo: ctx.editor.can().undo(),
        canRedo: ctx.editor.can().redo(),
        hasTelugu: hasTeluguChars(ctx.editor.getText()),
      };
    },
  });

  const currentType = editorState?.elementType || 'action';
  const currentExt = editorState?.extension || '';

  const matchingChars = useMemo(() => {
    if (currentType !== 'character') return [];
    const typed = (editorState?.blockText || '').trim().toLowerCase();
    const list = characterNames.filter((nm) => {
      const low = nm.toLowerCase();
      if (!typed) return true;
      return low.includes(typed) && low !== typed;
    });
    return list.slice(0, 6);
  }, [currentType, editorState?.blockText, characterNames]);

  const setType = (t: ScreenplayElementType) => {
    editor
      ?.chain()
      .focus()
      .updateAttributes('paragraph', {
        elementType: t,
        extension: t === 'character' ? currentExt : '',
      })
      .run();
  };

  const toggleExtension = (ext: string) => {
    if (!editor) return;
    const nextExt = currentExt === ext ? '' : ext;
    editor
      .chain()
      .focus()
      .updateAttributes('paragraph', {
        elementType: 'character',
        extension: nextExt,
      })
      .run();
  };

  const toggleDualDialogue = () => {
    if (!editor) return;
    const nextDual = editorState?.dualGroup ? null : `dual-${Date.now().toString(36)}`;
    editor.chain().focus().updateAttributes('paragraph', { dualGroup: nextDual }).run();
  };

  const handleTriggerAIRewrite = async (
    mode: 'punch_up_tenglish' | 'natural_telugu_flow' | 'tighten_action' | 'comedy_tag' | 'custom_instruction',
    custom = ''
  ) => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const selected = editor.state.doc.textBetween(from, to, '\n').trim();
    if (!selected) return;
    setAiBusy(true);
    setAiMenuOpen(false);
    try {
      const res = await apiFetch<{
        ok: boolean;
        configured: boolean;
        mode: string;
        original_text: string;
        rewritten_text: string;
        rationale: string;
        message: string;
      }>(`/api/screenplay/${projectId}/ai-rewrite`, {
        method: 'POST',
        body: JSON.stringify({
          scene_id: sceneId,
          selected_text: selected,
          element_type: currentType,
          mode,
          custom_instruction: custom,
        }),
      });
      setAiPreview({
        ...res,
        from,
        to,
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleSpawnShotClick = async () => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const selected = editor.state.doc.textBetween(from, to, ' ').trim();
    if (!selected) return;
    const shot = await onSpawnShot(selected);
    if (shot) {
      editor
        .chain()
        .focus()
        .setTextSelection(to)
        .insertContent([
          { type: 'text', text: ' ' },
          { type: 'studioCue', attrs: { kind: 'SHOT', label: `${shot.shot_number} • ${shot.title.slice(0, 26)}` } },
        ])
        .run();
    }
  };

  const insertStudioCue = (kind: 'SFX' | 'BEAT', label: string) => {
    if (!editor || !label.trim()) return;
    const { to } = editor.state.selection;
    editor
      .chain()
      .focus()
      .setTextSelection(to)
      .insertContent([
        { type: 'text', text: ' ' },
        { type: 'studioCue', attrs: { kind, label: label.trim() } },
      ])
      .run();
    setCuePromptKind(null);
    setCueInput('');
  };

  const isLightPaper = paperTheme === 'light';

  return (
    <div className="space-y-2.5">
      <style>{`
        .sp-editor-surface .ProseMirror {
          outline: none;
          min-height: 480px;
          font-family: "Courier Prime", "Noto Sans Telugu", "JetBrains Mono", monospace;
          font-size: ${fontSizePx}px;
          line-height: ${editorState?.hasTelugu ? '1.84' : '1.56'};
          padding-block: 0.1em;
          overflow-y: visible;
        }
        .sp-block {
          margin: 0.44rem 0;
          padding-block: 0.04em;
        }
        .sp-scene_heading {
          text-transform: uppercase;
          font-weight: 700;
          color: ${isLightPaper ? '#7c5812' : 'var(--mandali-gold-ink)'};
          margin-top: 1.15rem;
          letter-spacing: 0.02em;
        }
        .sp-action { color: ${isLightPaper ? '#18181b' : 'var(--text-primary)'}; }
        .sp-character {
          text-transform: uppercase;
          font-weight: 700;
          margin-left: 28%;
          margin-top: 0.9rem;
          margin-bottom: 0.08rem;
          color: ${isLightPaper ? '#111827' : 'var(--text-primary)'};
        }
        .sp-character[data-extension]::after {
          content: " (" attr(data-extension) ")";
          opacity: 0.78;
          font-weight: 500;
        }
        .sp-parenthetical {
          margin-left: 22%;
          margin-right: 22%;
          font-style: italic;
          color: ${isLightPaper ? '#52525b' : 'var(--text-secondary)'};
        }
        .sp-dialogue {
          margin-left: 14%;
          margin-right: 14%;
          color: ${isLightPaper ? '#18181b' : 'var(--text-primary)'};
        }
        .sp-transition {
          text-align: right;
          text-transform: uppercase;
          font-weight: 700;
          color: ${isLightPaper ? '#8f171b' : 'var(--mithra-red-ink)'};
          margin-top: 0.9rem;
        }
        .sp-dual {
          border-left: 2px solid var(--mandali-gold);
          padding-left: 8px;
          background: rgba(209, 167, 90, 0.06);
        }
        .sp-inline-cue {
          display: inline-flex;
          align-items: center;
          padding: 1px 6px;
          margin: 0 3px;
          border-radius: 4px;
          font-family: "JetBrains Mono", monospace;
          font-size: 11px;
          font-weight: 600;
          vertical-align: baseline;
          cursor: pointer;
          user-select: none;
        }
        .sp-cue-shot {
          background: rgba(209, 167, 90, 0.22);
          border: 1px solid rgba(209, 167, 90, 0.65);
          color: ${isLightPaper ? '#6b4a0d' : '#f1d28d'};
        }
        .sp-cue-sfx {
          background: rgba(90, 143, 209, 0.2);
          border: 1px solid rgba(90, 143, 209, 0.6);
          color: ${isLightPaper ? '#1d4ed8' : '#93c5fd'};
        }
        .sp-cue-beat {
          background: rgba(111, 175, 142, 0.2);
          border: 1px solid rgba(111, 175, 142, 0.6);
          color: ${isLightPaper ? '#166534' : '#86efac'};
        }
        .sp-editor-surface .ProseMirror p.is-editor-empty:first-child::before {
          content: attr(data-placeholder);
          float: left;
          color: ${isLightPaper ? '#9ca3af' : 'var(--text-muted)'};
          pointer-events: none;
          height: 0;
        }
      `}</style>

      {/* Streamlined Screenplay Element & Extension Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[14px] lg-modal">
        <div className="flex flex-wrap items-center gap-1">
          {ELEMENT_OPTIONS.map((opt) => (
            <button
              key={opt.type}
              type="button"
              onClick={() => setType(opt.type)}
              className={`px-2.5 py-1 rounded-[4px] text-xs font-medium cursor-pointer transition-colors ${
                currentType === opt.type
                  ? 'bg-[var(--mandali-gold)] text-[#111315] font-semibold'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
              title={`${opt.label} (Press Tab to cycle)`}
            >
              {opt.short}
            </button>
          ))}

          {/* Contextual Character Extension Chips (V.O. / O.S. / CONT'D) */}
          {currentType === 'character' && (
            <div className="flex items-center gap-1 pl-2 ml-1 border-l border-[var(--border-subtle)]">
              {EXTENSIONS_LIST.map((ext) => {
                const active = currentExt === ext;
                return (
                  <button
                    key={ext}
                    type="button"
                    onClick={() => toggleExtension(ext)}
                    className={`px-2 py-0.5 rounded text-[11px] font-mono-time border cursor-pointer transition-colors ${
                      active
                        ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {ext}
                  </button>
                );
              })}
            </div>
          )}

          {(currentType === 'character' || currentType === 'dialogue' || currentType === 'parenthetical') && (
            <button
              type="button"
              onClick={toggleDualDialogue}
              title="Mark line as Dual Dialogue (overlapping comedy timing)"
              className={`ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                editorState?.dualGroup
                  ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Columns2 className="w-3 h-3" /> Dual
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <StudioTooltip label="Undo (Ctrl+Z)">
            <Button
              size="sm"
              variant="ghost"
              aria-label="Undo"
              onClick={() => editor?.chain().focus().undo().run()}
              disabled={!editorState?.canUndo}
            >
              <Undo2 className="w-3.5 h-3.5" />
            </Button>
          </StudioTooltip>
          <StudioTooltip label="Redo (Ctrl+Y)">
            <Button
              size="sm"
              variant="ghost"
              aria-label="Redo"
              onClick={() => editor?.chain().focus().redo().run()}
              disabled={!editorState?.canRedo}
            >
              <Redo2 className="w-3.5 h-3.5" />
            </Button>
          </StudioTooltip>
        </div>
      </div>

      {/* Live Character Autocomplete Strip when typing a Character Cue */}
      {matchingChars.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 rounded-[5px] border border-[var(--mandali-gold)]/35 bg-[var(--bg-surface)] text-xs">
          <span className="text-[10px] uppercase tracking-wider text-[var(--mandali-gold-ink)]">Character Match:</span>
          {matchingChars.map((nm) => (
            <button
              key={nm}
              type="button"
              onClick={() => {
                if (!editor) return;
                const { $from } = editor.state.selection;
                const start = $from.start();
                const end = $from.end();
                editor
                  .chain()
                  .focus()
                  .insertContentAt({ from: start, to: end }, nm.toUpperCase())
                  .run();
              }}
              className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] font-screenplay uppercase text-[11px] text-[var(--text-primary)] cursor-pointer"
            >
              {nm}
            </button>
          ))}
        </div>
      )}

      {/* AI Rewrite Diff Preview Panel (Non-Destructive) */}
      {aiPreview && (
        <div className="p-3.5 rounded-[6px] border border-[var(--mandali-gold)]/60 bg-[var(--bg-surface)] shadow-lg space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-semibold text-[var(--mandali-gold-ink)]">
              <Sparkles className="w-3.5 h-3.5" />
              AI Rewrite Preview ({aiPreview.mode.replace(/_/g, ' ')})
            </div>
            <button type="button" onClick={() => setAiPreview(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {!aiPreview.configured ? (
            <p className="text-[var(--text-secondary)]">{aiPreview.message}</p>
          ) : (
            <>
              {aiPreview.rationale && (
                <p className="text-[11px] text-[var(--text-muted)]">{aiPreview.rationale}</p>
              )}
              <div className="p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-screenplay text-xs leading-relaxed whitespace-pre-wrap">
                {computeWordDiffParts(aiPreview.original_text, aiPreview.rewritten_text).map((part, idx) => (
                  <span
                    key={idx}
                    className={
                      part.added
                        ? 'bg-[var(--status-success)]/25 text-[var(--status-success)] px-0.5 rounded'
                        : part.removed
                        ? 'bg-[var(--status-danger)]/20 text-[var(--status-danger)] line-through px-0.5 rounded'
                        : 'text-[var(--text-primary)]'
                    }
                  >
                    {part.value}
                  </span>
                ))}
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setAiPreview(null)}>
                  Discard
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (!editor) return;
                    editor
                      .chain()
                      .focus()
                      .setTextSelection(aiPreview.to)
                      .splitBlock()
                      .insertContent(aiPreview.rewritten_text)
                      .run();
                    setAiPreview(null);
                  }}
                >
                  Insert Below
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    if (!editor) return;
                    editor
                      .chain()
                      .focus()
                      .insertContentAt({ from: aiPreview.from, to: aiPreview.to }, aiPreview.rewritten_text)
                      .run();
                    setAiPreview(null);
                  }}
                >
                  <Check className="w-3.5 h-3.5" /> Accept Replace
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tiptap v3 Floating Bubble Menu */}
      {editor && (
        <BubbleMenu
          editor={editor}
          options={{ placement: 'top', offset: 8, flip: true, shift: true }}
          shouldShow={({ from, to }) => from < to}
        >
          <div
            className="flex flex-wrap items-center gap-1 p-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl text-xs"
            data-testid="screenplay-bubble-menu"
          >
            <button
              type="button"
              onClick={handleSpawnShotClick}
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--bg-hover)] text-[var(--mandali-gold-ink)] font-medium cursor-pointer"
            >
              <Camera className="w-3 h-3" /> Spawn Shot
            </button>
            <button
              type="button"
              onClick={() => {
                setCuePromptKind('SFX');
                setCueInput('Kettle Whistle');
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--bg-hover)] text-sky-300 cursor-pointer"
            >
              <Music2 className="w-3 h-3" /> + SFX
            </button>
            <div className="relative">
              <button
                type="button"
                onClick={() => setAiMenuOpen((v) => !v)}
                disabled={aiBusy}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-medium cursor-pointer"
              >
                <Sparkles className="w-3 h-3" /> {aiBusy ? 'Thinking…' : 'AI Rewrite'}
              </button>
              {aiMenuOpen && (
                <div className="absolute left-0 top-full mt-1 w-56 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-1.5 z-50 space-y-1">
                  {(
                    [
                      ['punch_up_tenglish', 'Punch Up Tenglish'],
                      ['natural_telugu_flow', 'Natural Telugu Flow'],
                      ['tighten_action', 'Tighten Action'],
                      ['comedy_tag', 'Add Comedy Tag'],
                    ] as const
                  ).map(([modeKey, label]) => (
                    <button
                      key={modeKey}
                      type="button"
                      onClick={() => handleTriggerAIRewrite(modeKey)}
                      className="w-full text-left px-2 py-1 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                    >
                      {label}
                    </button>
                  ))}
                  <div className="pt-1 border-t border-[var(--border-subtle)] flex gap-1">
                    <Input
                      value={customInstr}
                      onChange={(e) => setCustomInstr(e.target.value)}
                      placeholder="Custom instruction…"
                      className="h-7 text-[11px]"
                    />
                    <Button
                      size="sm"
                      variant="gold"
                      onClick={() => handleTriggerAIRewrite('custom_instruction', customInstr)}
                    >
                      Go
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </BubbleMenu>
      )}

      {/* Quick Inline Cue Input Bar (when + SFX / + BEAT clicked from BubbleMenu) */}
      {cuePromptKind && (
        <div className="flex items-center gap-2 p-2 rounded-[5px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs">
          <span className="font-mono-time font-semibold text-[var(--mandali-gold-ink)]">
            Insert {cuePromptKind} Cue:
          </span>
          <Input
            value={cueInput}
            onChange={(e) => setCueInput(e.target.value)}
            className="h-7 max-w-xs text-xs"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                insertStudioCue(cuePromptKind, cueInput);
              } else if (e.key === 'Escape') {
                setCuePromptKind(null);
              }
            }}
          />
          <Button size="sm" variant="primary" onClick={() => insertStudioCue(cuePromptKind, cueInput)}>
            Insert
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCuePromptKind(null)}>
            Cancel
          </Button>
        </div>
      )}

      {/* Script Page Canvas */}
      <div
        onClick={(e) => {
          const target = e.target as HTMLElement | null;
          const cueEl = target?.closest?.('[data-studio-cue="true"]') as HTMLElement | null;
          if (cueEl && onNavigateModule) {
            const kind = cueEl.getAttribute('data-cue-kind');
            if (kind === 'SHOT') onNavigateModule('shot-list');
            else if (kind === 'SFX') onNavigateModule('audio-studio');
            else if (kind === 'BEAT') onNavigateModule('beat-board');
          }
        }}
        className={`sp-editor-surface rounded-[14px] border p-6 md:p-10 lg:px-12 transition-colors ${
          isLightPaper
            ? 'bg-[#faf7ef] border-[#d6cfc1] text-[#18181b] shadow-[0_10px_28px_-12px_rgba(32,24,14,0.22)]'
            : 'bg-[#101216] border-[var(--border-strong)] text-[var(--text-primary)] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.04),0_12px_32px_-12px_rgba(0,0,0,0.55)]'
        }`}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
};
