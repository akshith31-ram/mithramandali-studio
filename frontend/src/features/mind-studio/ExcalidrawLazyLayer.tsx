import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Excalidraw,
  exportToSvg,
  getNonDeletedElements,
  getSceneVersion,
} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { ArrowRight, Check, Pencil, X } from 'lucide-react';
import { Button, Input, Panel } from '@/components/ui/primitives';

export interface SketchSavePayload {
  title: string;
  scene_json: string;
  svg_preview: string;
}

function parseExcalidrawScene(rawJson: string | undefined, studioTheme: 'dark' | 'light') {
  try {
    const parsed = JSON.parse(rawJson || '{}');
    return {
      elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      appState: {
        ...(parsed.appState || {}),
        theme: studioTheme,
        viewBackgroundColor:
          parsed.appState?.viewBackgroundColor || (studioTheme === 'dark' ? '#13141a' : '#f7f4ec'),
        currentItemStrokeColor:
          parsed.appState?.currentItemStrokeColor || (studioTheme === 'dark' ? '#D1A75A' : '#8F171B'),
      },
      files: parsed.files || undefined,
    };
  } catch {
    return {
      elements: [],
      appState: {
        theme: studioTheme,
        viewBackgroundColor: studioTheme === 'dark' ? '#13141a' : '#f7f4ec',
        currentItemStrokeColor: studioTheme === 'dark' ? '#D1A75A' : '#8F171B',
      },
    };
  }
}

async function renderSceneSvg(
  api: ExcalidrawImperativeAPI,
  onlySelected = false
): Promise<{ svg: string; elements: unknown[]; files: BinaryFiles; appState: Partial<AppState> }> {
  const all = getNonDeletedElements(api.getSceneElements());
  const appState = api.getAppState();
  const files = api.getFiles();

  let target = all;
  if (onlySelected && appState.selectedElementIds) {
    const sel = all.filter((el) => appState.selectedElementIds[el.id]);
    if (sel.length > 0) target = sel;
  }

  if (target.length === 0) {
    return { svg: '', elements: [], files, appState };
  }

  const svgNode = await exportToSvg({
    elements: target,
    appState: {
      ...appState,
      exportBackground: true,
      exportWithDarkMode: appState.theme === 'dark',
    },
    files,
    exportPadding: 14,
    skipInliningFonts: true,
  });

  return {
    svg: svgNode.outerHTML,
    elements: [...target],
    files,
    appState: { viewBackgroundColor: appState.viewBackgroundColor },
  };
}

// ── 1. Inline SketchNode Modal ────────────────────────────────────────────

interface SketchModalProps {
  nodeId: string;
  initialTitle: string;
  initialSceneJson: string;
  studioTheme: 'dark' | 'light';
  onSave: (payload: SketchSavePayload) => Promise<void> | void;
  onClose: () => void;
}

export const ExcalidrawSketchModal: React.FC<SketchModalProps> = ({
  nodeId,
  initialTitle,
  initialSceneJson,
  studioTheme,
  onSave,
  onClose,
}) => {
  const [title, setTitle] = useState(initialTitle || 'Visual Sketch');
  const [saving, setSaving] = useState(false);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);

  const initialData = useMemo(
    () => parseExcalidrawScene(initialSceneJson, studioTheme),
    [nodeId, initialSceneJson, studioTheme]
  );

  const handleSave = async () => {
    if (!apiRef.current) return;
    setSaving(true);
    try {
      const { svg, elements, files, appState } = await renderSceneSvg(apiRef.current, false);
      const scene_json = JSON.stringify({ elements, appState, files });
      await onSave({
        title: title.trim() || 'Visual Sketch',
        scene_json,
        svg_preview: svg,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5"
      data-testid="excalidraw-sketch-modal"
    >
      <Panel className="w-full max-w-6xl h-[86vh] flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-1 min-w-[200px]">
            <Pencil className="w-4 h-4 text-[var(--mandali-gold)] shrink-0" />
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="max-w-xs h-8 text-xs font-semibold"
              placeholder="Sketch title..."
            />
            <span className="text-[11px] text-[var(--text-muted)] hidden md:inline">
              Draw framing, blocking, or concept diagrams — updates node SVG live on save
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={onClose}>
              <X className="w-3.5 h-3.5" /> Cancel
            </Button>
            <Button
              size="sm"
              variant="gold"
              onClick={handleSave}
              disabled={saving}
              data-testid="excalidraw-sketch-save-btn"
            >
              <Check className="w-3.5 h-3.5" />
              {saving ? 'Rendering SVG...' : 'Save Sketch to Node'}
            </Button>
          </div>
        </div>

        <div className="flex-1 min-h-0 relative">
          <Excalidraw
            key={nodeId}
            excalidrawAPI={(api) => {
              apiRef.current = api;
            }}
            theme={studioTheme}
            initialData={initialData}
          />
        </div>
      </Panel>
    </div>
  );
};

// ── 2. Full Freehand Board Canvas ─────────────────────────────────────────

interface FreehandBoardProps {
  boardId: string;
  initialWhiteboardJson: string;
  studioTheme: 'dark' | 'light';
  onDebouncedSave: (whiteboardJson: string) => void;
  onSendToMindGraph: (payload: SketchSavePayload) => Promise<void> | void;
}

export const ExcalidrawFreehandBoard: React.FC<FreehandBoardProps> = ({
  boardId,
  initialWhiteboardJson,
  studioTheme,
  onDebouncedSave,
  onSendToMindGraph,
}) => {
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const lastVersionRef = useRef<number>(-1);
  const timerRef = useRef<number | null>(null);
  const [sketchTitle, setSketchTitle] = useState('Board Sketch');
  const [sending, setSending] = useState(false);

  const initialData = useMemo(
    () => parseExcalidrawScene(initialWhiteboardJson, studioTheme),
    [boardId]
  );

  useEffect(() => {
    lastVersionRef.current = getSceneVersion(initialData.elements || []);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [boardId]);

  const handleSceneChange = (elements: readonly any[], appState: AppState, files: BinaryFiles) => {
    const version = getSceneVersion(elements);
    if (version === lastVersionRef.current) return;
    lastVersionRef.current = version;

    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const payload = JSON.stringify({
        elements,
        appState: { viewBackgroundColor: appState.viewBackgroundColor },
        files,
      });
      onDebouncedSave(payload);
    }, 800);
  };

  const handleSendToGraph = async () => {
    if (!apiRef.current) return;
    setSending(true);
    try {
      const { svg, elements, files, appState } = await renderSceneSvg(apiRef.current, true);
      if (!svg || elements.length === 0) {
        return;
      }
      await onSendToMindGraph({
        title: sketchTitle.trim() || 'Freehand Sketch',
        scene_json: JSON.stringify({ elements, appState, files }),
        svg_preview: svg,
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-220px)] min-h-[560px] rounded-[7px] border border-[var(--border-subtle)] overflow-hidden bg-[var(--bg-surface)]" data-testid="freehand-board-canvas">
      <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[var(--mandali-gold-ink)]">Freehand Whiteboard</span>
          <span className="text-[var(--text-muted)] hidden sm:inline">
            • Auto-saves offline to SQLite • Select elements or leave unselected for full canvas
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Input
            value={sketchTitle}
            onChange={(e) => setSketchTitle(e.target.value)}
            className="w-40 h-7 text-xs"
            placeholder="Sketch node title..."
          />
          <Button
            size="sm"
            variant="gold"
            onClick={handleSendToGraph}
            disabled={sending}
            data-testid="send-canvas-to-graph-btn"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            {sending ? 'Sending...' : 'Send Canvas / Selection to Mind Graph'}
          </Button>
        </div>
      </div>

      <div className="flex-1 min-h-0 relative">
        <Excalidraw
          key={boardId}
          excalidrawAPI={(api) => {
            apiRef.current = api;
          }}
          theme={studioTheme}
          initialData={initialData}
          onChange={handleSceneChange}
        />
      </div>
    </div>
  );
};
