import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getVfxStageMeta,
  loadVfxStageMap,
  QUICK_SFX_CHIPS,
  setVfxStage,
  VFX_STAGES,
  VfxStageId,
  vfxSyncKey,
} from '@/lib/vfxPipeline';
import {
  ArrowRight,
  Brush,
  Circle,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Highlighter,
  History,
  ImagePlus,
  Layers,
  Minus,
  PenTool,
  Redo2,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import { Project, ShotItem, StoryboardPanelItem } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import {
  BrushTool,
  buildCameraStampElements,
  CameraStampKind,
  drawElementToContext,
  drawGuidesOverlay,
  flipElementsHorizontal,
  getAspectCssRatio,
  getCanvasSizeForAspect,
  GuideSettings,
  MindSketchOption,
  PANEL_STATUS_OPTIONS,
  parseSketchVectorJson,
  resolvePanelArtworkSrc,
  resolvePanelReferenceSrc,
  SketchElement,
  SketchLayerId,
  SketchVectorDocument,
  TRANSITION_OPTIONS,
} from './storyboardUtils';

interface Props {
  project: Project;
  panel: Partial<StoryboardPanelItem>;
  allPanels: StoryboardPanelItem[];
  shots: ShotItem[];
  onClose: () => void;
  onSaved: (saved: StoryboardPanelItem, advanceNext: boolean) => void;
}

const SWATCHES = ['#F4F1EA', '#111318', '#D1A75A', '#8F171B', '#5CA4E6', '#3EA373'];

export const StoryboardSketchStudio: React.FC<Props> = ({
  project,
  panel,
  allPanels,
  shots,
  onClose,
  onSaved,
}) => {
  const [form, setForm] = useState<Partial<StoryboardPanelItem>>(() => ({
    ...panel,
    duration_sec: panel.duration_sec ?? 3.0,
    transition_out: panel.transition_out || 'Cut',
    status: panel.status || 'empty',
    reference_opacity: panel.reference_opacity ?? 0.35,
    action_notes: panel.action_notes ?? panel.description ?? '',
    dialogue_snippet: panel.dialogue_snippet ?? panel.audio_or_dialogue_cue ?? '',
    camera_note: panel.camera_note ?? panel.camera_movement ?? '',
  }));

  useEffect(() => {
    setForm({
      ...panel,
      duration_sec: panel.duration_sec ?? 3.0,
      transition_out: panel.transition_out || 'Cut',
      status: panel.status || 'empty',
      reference_opacity: panel.reference_opacity ?? 0.35,
      action_notes: panel.action_notes ?? panel.description ?? '',
      dialogue_snippet: panel.dialogue_snippet ?? panel.audio_or_dialogue_cue ?? '',
      camera_note: panel.camera_note ?? panel.camera_movement ?? '',
    });
  }, [panel]);

  const effectiveAspect = (form.aspect_ratio_override || '').trim() || project.aspect_ratio || '16:9';
  const canvasSize = useMemo(() => getCanvasSizeForAspect(effectiveAspect), [effectiveAspect]);

  const [doc, setDoc] = useState<SketchVectorDocument>(() =>
    parseSketchVectorJson(panel.sketch_vector_json, canvasSize.width, canvasSize.height)
  );
  const [undoStack, setUndoStack] = useState<SketchElement[][]>([]);
  const [redoStack, setRedoStack] = useState<SketchElement[][]>([]);
  const [activeLayer, setActiveLayer] = useState<SketchLayerId>('ink');
  const [tool, setTool] = useState<BrushTool>('ink');
  const [color, setColor] = useState('#F4F1EA');
  const [brushSize, setBrushSize] = useState(5);
  const [onionSkin, setOnionSkin] = useState(false);
  const [onionOpacity, setOnionOpacity] = useState(0.24);
  const [guides, setGuides] = useState<GuideSettings>({
    thirds: true,
    crosshair: false,
    golden: false,
    actionSafe: false,
    reelsSafe: effectiveAspect === '16:9' || effectiveAspect === '2.39:1',
  });
  const [textDraft, setTextDraft] = useState<{ x: number; y: number; value: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [mindModalOpen, setMindModalOpen] = useState(false);
  const [mindSketches, setMindSketches] = useState<MindSketchOption[]>([]);
  const [livePreviewEl, setLivePreviewEl] = useState<SketchElement | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const livePointsRef = useRef<Array<[number, number, number]>>([]);
  const loadedImgsRef = useRef<Record<string, HTMLImageElement>>({});
  const [imgTick, setImgTick] = useState(0);

  // Sync doc when switching panels via "Save & Next"
  useEffect(() => {
    const nextSize = getCanvasSizeForAspect((panel.aspect_ratio_override || '').trim() || project.aspect_ratio || '16:9');
    setDoc(parseSketchVectorJson(panel.sketch_vector_json, nextSize.width, nextSize.height));
    setUndoStack([]);
    setRedoStack([]);
  }, [panel.id, panel.sketch_vector_json, panel.aspect_ratio_override, project.aspect_ratio]);

  // Preload underlay + existing flattened bitmap (for panels uploaded as raster images without vector JSON) + onion skin neighbors
  const currentIdx = useMemo(() => allPanels.findIndex((p) => p.id === form.id), [allPanels, form.id]);
  const prevPanel = currentIdx > 0 ? allPanels[currentIdx - 1] : null;
  const nextPanel = currentIdx >= 0 && currentIdx < allPanels.length - 1 ? allPanels[currentIdx + 1] : null;

  const refSrc = useMemo(() => resolvePanelReferenceSrc(project.slug, form), [project.slug, form]);
  const rasterBgSrc = useMemo(() => {
    if (doc.elements.length > 0) return '';
    return resolvePanelArtworkSrc(project.slug, form);
  }, [doc.elements.length, project.slug, form]);
  const prevSrc = useMemo(
    () => (prevPanel ? resolvePanelArtworkSrc(project.slug, prevPanel) : ''),
    [project.slug, prevPanel]
  );
  const nextSrc = useMemo(
    () => (nextPanel ? resolvePanelArtworkSrc(project.slug, nextPanel) : ''),
    [project.slug, nextPanel]
  );

  useEffect(() => {
    const srcs = [refSrc, rasterBgSrc, prevSrc, nextSrc].filter(Boolean);
    srcs.forEach((src) => {
      if (loadedImgsRef.current[src]) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        loadedImgsRef.current[src] = img;
        setImgTick((t) => t + 1);
      };
      img.src = src;
    });
  }, [refSrc, rasterBgSrc, prevSrc, nextSrc]);

  const drawFrameToCanvas = useCallback(
    (canvas: HTMLCanvasElement, includeWorkspaceOverlays: boolean) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = doc.bgTone;
      ctx.fillRect(0, 0, w, h);

      // Raster uploaded artwork if panel has image but no vector elements yet
      if (rasterBgSrc && loadedImgsRef.current[rasterBgSrc]) {
        const img = loadedImgsRef.current[rasterBgSrc];
        const scale = Math.min(w / img.width, h / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }

      // Layer 1: Reference Underlay
      if (doc.layerVisibility.underlay && refSrc && loadedImgsRef.current[refSrc]) {
        const img = loadedImgsRef.current[refSrc];
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(form.reference_opacity ?? 0.35)));
        const scale = Math.min(w / img.width, h / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        ctx.restore();
      }

      // Onion skinning (workspace overlay only, never baked into exported PNG)
      if (includeWorkspaceOverlays && onionSkin) {
        if (prevSrc && loadedImgsRef.current[prevSrc]) {
          ctx.save();
          ctx.globalAlpha = onionOpacity;
          ctx.filter = 'sepia(1) hue-rotate(-30deg) saturate(2.5)';
          ctx.drawImage(loadedImgsRef.current[prevSrc], 0, 0, w, h);
          ctx.restore();
        }
        if (nextSrc && loadedImgsRef.current[nextSrc]) {
          ctx.save();
          ctx.globalAlpha = onionOpacity;
          ctx.filter = 'sepia(1) hue-rotate(155deg) saturate(2.2)';
          ctx.drawImage(loadedImgsRef.current[nextSrc], 0, 0, w, h);
          ctx.restore();
        }
      }

      // Vector layers in order: bg -> ink -> camera
      const layers: SketchLayerId[] = ['bg', 'ink', 'camera'];
      for (const layerId of layers) {
        if (!doc.layerVisibility[layerId]) continue;
        for (const el of doc.elements) {
          if (el.layer === layerId) {
            drawElementToContext(ctx, el, doc.bgTone);
          }
        }
      }

      if (includeWorkspaceOverlays && livePreviewEl) {
        drawElementToContext(ctx, livePreviewEl, doc.bgTone);
      }

      if (includeWorkspaceOverlays) {
        drawGuidesOverlay(ctx, w, h, guides);
      }
    },
    [doc, form.reference_opacity, guides, livePreviewEl, nextSrc, onionOpacity, onionSkin, prevSrc, rasterBgSrc, refSrc, imgTick]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawFrameToCanvas(canvas, true);
  }, [drawFrameToCanvas, canvasSize]);

  const commitElements = useCallback((updater: (prev: SketchElement[]) => SketchElement[]) => {
    setDoc((prevDoc) => {
      setUndoStack((u) => [...u.slice(-39), prevDoc.elements]);
      setRedoStack([]);
      return {
        ...prevDoc,
        width: canvasSize.width,
        height: canvasSize.height,
        elements: updater(prevDoc.elements),
      };
    });
  }, [canvasSize.height, canvasSize.width]);

  const handleUndo = useCallback(() => {
    if (!undoStack.length) return;
    const prevEls = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, doc.elements]);
    setDoc((d) => ({ ...d, elements: prevEls }));
  }, [doc.elements, undoStack]);

  const handleRedo = useCallback(() => {
    if (!redoStack.length) return;
    const nextEls = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, doc.elements]);
    setDoc((d) => ({ ...d, elements: nextEls }));
  }, [doc.elements, redoStack]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (e.key === 'Escape') {
        if (textDraft) {
          setTextDraft(null);
        } else {
          onClose();
        }
        return;
      }
      if (inInput) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && e.shiftKey) {
        e.preventDefault();
        handleRedo();
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setOnionSkin((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRedo, handleUndo, onClose, textDraft]);

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): [number, number, number] | null => {
    const c = canvasRef.current;
    if (!c) return null;
    const r = c.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return [
      ((e.clientX - r.left) / r.width) * c.width,
      ((e.clientY - r.top) / r.height) * c.height,
      e.pressure || 0.5,
    ];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasCoords(e);
    if (!pt) return;
    if (tool === 'text') {
      setTextDraft({ x: pt[0], y: pt[1], value: '' });
      return;
    }
    drawingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointers
    }
    pointerStartRef.current = { x: pt[0], y: pt[1] };
    if (tool === 'rect' || tool === 'circle' || tool === 'line') {
      setLivePreviewEl({
        id: 'live',
        kind: 'shape',
        layer: activeLayer,
        shape: tool,
        x1: pt[0],
        y1: pt[1],
        x2: pt[0],
        y2: pt[1],
        color,
        size: brushSize,
      });
    } else {
      const brushTool = tool as 'pencil' | 'ink' | 'marker' | 'eraser';
      livePointsRef.current = [pt];
      setLivePreviewEl({
        id: 'live',
        kind: 'stroke',
        layer: activeLayer,
        tool: brushTool,
        points: [pt],
        color,
        size: brushSize,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const pt = toCanvasCoords(e);
    if (!pt) return;
    if ((tool === 'rect' || tool === 'circle' || tool === 'line') && pointerStartRef.current) {
      setLivePreviewEl({
        id: 'live',
        kind: 'shape',
        layer: activeLayer,
        shape: tool,
        x1: pointerStartRef.current.x,
        y1: pointerStartRef.current.y,
        x2: pt[0],
        y2: pt[1],
        color,
        size: brushSize,
      });
    } else if (tool !== 'text') {
      const brushTool = tool as 'pencil' | 'ink' | 'marker' | 'eraser';
      livePointsRef.current = [...livePointsRef.current, pt];
      setLivePreviewEl({
        id: 'live',
        kind: 'stroke',
        layer: activeLayer,
        tool: brushTool,
        points: livePointsRef.current,
        color,
        size: brushSize,
      });
    }
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const finalized = livePreviewEl;
    livePointsRef.current = [];
    pointerStartRef.current = null;
    setLivePreviewEl(null);
    if (!finalized) return;
    const realEl: SketchElement = {
      ...finalized,
      id: `el_${Math.random().toString(36).slice(2, 9)}`,
    };
    commitElements((prev) => [...prev, realEl]);
  };

  const exportFlattenedDataUrl = (): string => {
    const offscreen = document.createElement('canvas');
    offscreen.width = canvasSize.width;
    offscreen.height = canvasSize.height;
    drawFrameToCanvas(offscreen, false);
    return offscreen.toDataURL('image/png');
  };

  const handleSave = async (advanceNext: boolean, saveVersionSnapshot = false) => {
    if (!form.title?.trim()) {
      toast.error('Enter a panel title before saving.');
      return;
    }
    setSaving(true);
    try {
      const hasDrawnArtwork = doc.elements.length > 0 || Boolean(rasterBgSrc);
      const vectorStr = JSON.stringify({ ...doc, width: canvasSize.width, height: canvasSize.height });
      const patchBody = {
        ...form,
        description: form.action_notes || form.description || '',
        action_notes: form.action_notes || form.description || '',
        camera_movement: form.camera_note || form.camera_movement || '',
        camera_note: form.camera_note || form.camera_movement || '',
        audio_or_dialogue_cue: form.dialogue_snippet || form.audio_or_dialogue_cue || '',
        dialogue_snippet: form.dialogue_snippet || form.audio_or_dialogue_cue || '',
        sketch_vector_json: vectorStr,
      };

      let savedPanel: StoryboardPanelItem;
      if (form.id) {
        savedPanel = await apiFetch<StoryboardPanelItem>(`/api/storyboards/${form.id}`, {
          method: 'PATCH',
          body: JSON.stringify(patchBody),
        });
      } else {
        savedPanel = await apiFetch<StoryboardPanelItem>(`/api/projects/${project.id}/storyboards`, {
          method: 'POST',
          body: JSON.stringify({ ...patchBody, panel_number: allPanels.length + 1 }),
        });
      }

      if (hasDrawnArtwork || saveVersionSnapshot || form.reference_image_path !== panel.reference_image_path) {
        const flatUrl = doc.elements.length > 0 ? exportFlattenedDataUrl() : undefined;
        savedPanel = await apiFetch<StoryboardPanelItem>(
          `/api/storyboards/${project.id}/panels/${savedPanel.id}/sketch`,
          {
            method: 'POST',
            body: JSON.stringify({
              ...(flatUrl ? { sketch_data_url: flatUrl } : {}),
              sketch_vector_json: vectorStr,
              reference_image_path: form.reference_image_path ?? '',
              reference_opacity: form.reference_opacity ?? 0.35,
              status:
                form.status === 'empty' && (flatUrl || savedPanel.artwork_url)
                  ? 'rough'
                  : form.status || savedPanel.status,
              save_version_snapshot: saveVersionSnapshot,
            }),
          }
        );
      }

      toast.success(saveVersionSnapshot ? 'Saved pass snapshot & artwork' : `Saved Panel ${savedPanel.panel_number}`);
      onSaved(savedPanel, advanceNext);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save storyboard panel.');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadFile = async (f: File, role: 'artwork' | 'underlay') => {
    if (!form.id) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setForm((prev) => ({
            ...prev,
            ...(role === 'underlay' ? {} : { sketch_data_url: reader.result as string }),
          }));
          toast.info('Loaded image locally — click Save to persist.');
        }
      };
      reader.readAsDataURL(f);
      return;
    }
    const fd = new FormData();
    fd.append('file', f);
    const updated = await apiFetch<StoryboardPanelItem>(
      `/api/storyboards/${project.id}/panels/${form.id}/artwork?role=${role}`,
      { method: 'POST', body: fd }
    );
    setForm(updated);
    toast.success(role === 'underlay' ? 'Reference underlay attached' : 'Panel artwork uploaded');
  };

  const openMindSketches = async () => {
    setMindModalOpen(true);
    try {
      const rows = await apiFetch<MindSketchOption[]>(`/api/storyboards/${project.id}/mind-sketches`);
      setMindSketches(rows);
    } catch {
      setMindSketches([]);
    }
  };

  const importMindSketch = async (sk: MindSketchOption, asUnderlay: boolean) => {
    if (!form.id) {
      toast.error('Save the panel first before attaching a Mind Studio sketch.');
      return;
    }
    try {
      const body = asUnderlay
        ? { reference_data_url: sk.preview_data_url, reference_opacity: 0.45 }
        : { sketch_data_url: sk.preview_data_url };
      const updated = await apiFetch<StoryboardPanelItem>(
        `/api/storyboards/${project.id}/panels/${form.id}/sketch`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      setForm(updated);
      setMindModalOpen(false);
      toast.success(`Imported '${sk.title}' from Mind Studio`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Mind Studio import failed');
    }
  };

  const versionHistory = useMemo(() => {
    try {
      const arr = JSON.parse(form.version_history_json || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }, [form.version_history_json]);

  return createPortal(
    <div className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[1480px] h-[94vh] rounded-2xl bg-[#0B0C10] border border-white/12 shadow-2xl flex flex-col overflow-hidden">
        {/* Top Studio Bar */}
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Badge tone="gold">
              {form.id ? `Panel ${form.panel_number}` : 'New Panel'}
            </Badge>
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              {form.title || 'Untitled Beat'}
            </span>
            <Badge tone="muted">{effectiveAspect}</Badge>
            <span className="text-[11px] text-[var(--text-muted)]">
              Shortcuts: Ctrl+Z Undo • O Onion Skin • Esc Close
            </span>
          </div>
          <div className="flex items-center gap-2">
            {form.id && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={saving}
                onClick={() => handleSave(false, true)}
              >
                <History className="w-3.5 h-3.5" /> Save Version Pass
              </Button>
            )}
            <Button type="button" size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" size="sm" variant="gold" disabled={saving} onClick={() => handleSave(false)}>
              <Save className="w-3.5 h-3.5" /> Save Panel
            </Button>
            {nextPanel && (
              <Button type="button" size="sm" variant="primary" disabled={saving} onClick={() => handleSave(true)}>
                Save &amp; Next <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            )}
            <button type="button" onClick={onClose} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Studio Split: Toolbar + Canvas + Layers | Right Inspector */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px]">
          {/* Left Canvas Workspace */}
          <div className="flex flex-col min-h-0 bg-[var(--bg-canvas)] border-r border-[var(--border-subtle)]">
            {/* Drawing Controls Toolbar */}
            <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center gap-1 pr-2 border-r border-[var(--border-subtle)]">
                {([
                  { id: 'pencil', icon: PenTool, label: 'Pencil' },
                  { id: 'ink', icon: Brush, label: 'Ink Pen' },
                  { id: 'marker', icon: Highlighter, label: 'Shading Marker' },
                  { id: 'eraser', icon: Eraser, label: 'Eraser' },
                  { id: 'rect', icon: Square, label: 'Rectangle' },
                  { id: 'circle', icon: Circle, label: 'Circle' },
                  { id: 'line', icon: Minus, label: 'Line' },
                  { id: 'text', icon: Type, label: 'Telugu / Text Callout' },
                ] as const).map((t) => {
                  const Icon = t.icon;
                  return (
                    <Button
                      key={t.id}
                      type="button"
                      size="sm"
                      variant={tool === t.id ? 'gold' : 'ghost'}
                      onClick={() => setTool(t.id)}
                      title={t.label}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </Button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 pr-2 border-r border-[var(--border-subtle)]">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-6 h-6 bg-transparent border border-[var(--border-subtle)] rounded cursor-pointer"
                  title="Custom color"
                />
                {SWATCHES.map((sw) => (
                  <button
                    key={sw}
                    type="button"
                    onClick={() => setColor(sw)}
                    style={{ backgroundColor: sw }}
                    className={`w-4 h-4 rounded-full border cursor-pointer ${
                      color === sw ? 'border-[var(--mandali-gold)] ring-2 ring-[var(--mandali-gold)]/40' : 'border-white/25'
                    }`}
                    aria-label={`Color ${sw}`}
                  />
                ))}
                <input
                  type="range"
                  min={2}
                  max={22}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-16"
                  title={`Brush Size ${brushSize}px`}
                />
              </div>

              {/* Camera & Action Arrow Stamps */}
              <div className="flex items-center gap-1 pr-2 border-r border-[var(--border-subtle)]">
                {(
                  [
                    ['pan-left', '← Pan'],
                    ['pan-right', 'Pan →'],
                    ['tilt-up', '↑ Tilt'],
                    ['zoom-in', '⊕ Zoom'],
                    ['motion-arc', '➔ Arc'],
                  ] as Array<[CameraStampKind, string]>
                ).map(([kind, label]) => (
                  <Button
                    key={kind}
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const items = buildCameraStampElements(kind, canvasSize.width, canvasSize.height);
                      commitElements((prev) => [...prev, ...items]);
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              {/* Canvas Actions: Undo, Redo, Flip, Bg Tone */}
              <div className="flex items-center gap-1 ml-auto">
                <Button type="button" size="sm" variant="secondary" disabled={!undoStack.length} onClick={handleUndo} title="Undo (Ctrl+Z)">
                  <Undo2 className="w-3.5 h-3.5" />
                </Button>
                <Button type="button" size="sm" variant="secondary" disabled={!redoStack.length} onClick={handleRedo} title="Redo (Ctrl+Shift+Z)">
                  <Redo2 className="w-3.5 h-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => commitElements((prev) => flipElementsHorizontal(prev, canvasSize.width))}
                  title="Flip Horizontal"
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setDoc((d) => ({ ...d, bgTone: d.bgTone === '#111318' ? '#F4F1EA' : '#111318' }))
                  }
                  title="Toggle Paper Dark / Paper Light"
                >
                  {doc.bgTone === '#111318' ? 'Dark Paper' : 'Light Paper'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => commitElements((prev) => prev.filter((el) => el.layer !== activeLayer))}
                  title="Clear Active Layer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            {/* Guides + Onion Skin + Underlay Quick Strip */}
            <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/30 flex flex-wrap items-center gap-3 text-[11px]">
              <button
                type="button"
                onClick={() => setOnionSkin((v) => !v)}
                className={`px-2 py-0.5 rounded border cursor-pointer flex items-center gap-1 ${
                  onionSkin
                    ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold)]/15 text-[var(--mandali-gold-ink)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                <Layers className="w-3 h-3" /> Onion Skin (O)
              </button>
              {onionSkin && (
                <div className="flex items-center gap-1.5">
                  <span className="text-[var(--text-muted)]">Opacity</span>
                  <input
                    type="range"
                    min={0.1}
                    max={0.6}
                    step={0.05}
                    value={onionOpacity}
                    onChange={(e) => setOnionOpacity(Number(e.target.value))}
                    className="w-16"
                  />
                </div>
              )}

              <div className="flex items-center gap-1.5 border-l border-[var(--border-subtle)] pl-3">
                <span className="text-[var(--text-muted)]">Guides:</span>
                {(
                  [
                    ['thirds', 'Thirds'],
                    ['crosshair', 'Crosshair'],
                    ['golden', 'Diagonals'],
                    ['actionSafe', 'Safe Area'],
                    ['reelsSafe', '9:16 Safe'],
                  ] as Array<[keyof GuideSettings, string]>
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setGuides((g) => ({ ...g, [k]: !g[k] }))}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      guides[k]
                        ? 'border-[var(--mandali-gold)]/60 bg-[var(--mandali-gold)]/10 text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 ml-auto">
                <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] cursor-pointer text-[var(--text-secondary)]">
                  <Upload className="w-3 h-3 text-[var(--mandali-gold)]" /> Reference Underlay
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadFile(f, 'underlay');
                    }}
                  />
                </label>
                <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] cursor-pointer text-[var(--text-secondary)]">
                  <ImagePlus className="w-3 h-3 text-[var(--mandali-gold)]" /> Upload Frame
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadFile(f, 'artwork');
                    }}
                  />
                </label>
                <Button type="button" size="sm" variant="ghost" onClick={openMindSketches}>
                  <Sparkles className="w-3 h-3 text-[var(--mandali-gold)]" /> Mind Sketch
                </Button>
              </div>
            </div>

            {/* Canvas Viewport + Bottom Layer Bar */}
            <div className="flex-1 min-h-0 p-4 flex items-center justify-center overflow-auto relative">
              <div
                style={{ aspectRatio: getAspectCssRatio(effectiveAspect) }}
                className="relative max-h-full max-w-full w-full flex items-center justify-center"
              >
                <canvas
                  ref={canvasRef}
                  width={canvasSize.width}
                  height={canvasSize.height}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  style={{ aspectRatio: getAspectCssRatio(effectiveAspect) }}
                  className="max-h-full max-w-full rounded border border-[var(--border-strong)] shadow-2xl cursor-crosshair touch-none"
                />
                {textDraft && (
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-[var(--bg-surface)] border border-[var(--mandali-gold)] rounded p-2 flex items-center gap-2 shadow-xl">
                    <Input
                      autoFocus
                      placeholder="Telugu / Tenglish callout..."
                      value={textDraft.value}
                      onChange={(e) => setTextDraft((d) => (d ? { ...d, value: e.target.value } : null))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && textDraft.value.trim()) {
                          commitElements((prev) => [
                            ...prev,
                            {
                              id: `txt_${Math.random().toString(36).slice(2, 9)}`,
                              kind: 'text',
                              layer: activeLayer,
                              x: textDraft.x,
                              y: textDraft.y,
                              text: textDraft.value.trim(),
                              color,
                              fontSize: Math.max(18, brushSize * 3.5),
                            },
                          ]);
                          setTextDraft(null);
                        }
                      }}
                      className="w-60 h-8 text-xs font-telugu"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="gold"
                      onClick={() => {
                        if (textDraft.value.trim()) {
                          commitElements((prev) => [
                            ...prev,
                            {
                              id: `txt_${Math.random().toString(36).slice(2, 9)}`,
                              kind: 'text',
                              layer: activeLayer,
                              x: textDraft.x,
                              y: textDraft.y,
                              text: textDraft.value.trim(),
                              color,
                              fontSize: Math.max(18, brushSize * 3.5),
                            },
                          ]);
                        }
                        setTextDraft(null);
                      }}
                    >
                      Place
                    </Button>
                  </div>
                )}
              </div>
            </div>

            {/* 4-Layer Dock */}
            <div className="px-3 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center gap-3 text-[11px]">
              <span className="font-semibold text-[var(--text-muted)] uppercase tracking-wider">Layers:</span>
              <div className="flex items-center gap-1.5 px-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                <button
                  type="button"
                  onClick={() =>
                    setDoc((d) => ({
                      ...d,
                      layerVisibility: { ...d.layerVisibility, underlay: !d.layerVisibility.underlay },
                    }))
                  }
                  className="cursor-pointer"
                >
                  {doc.layerVisibility.underlay ? <Eye className="w-3 h-3 text-[var(--mandali-gold)]" /> : <EyeOff className="w-3 h-3 text-[var(--text-muted)]" />}
                </button>
                <span>Underlay</span>
                {refSrc && (
                  <input
                    type="range"
                    min={0.05}
                    max={0.95}
                    step={0.05}
                    value={form.reference_opacity ?? 0.35}
                    onChange={(e) => setForm((f) => ({ ...f, reference_opacity: Number(e.target.value) }))}
                    className="w-14"
                    title="Underlay Opacity"
                  />
                )}
              </div>

              {(
                [
                  ['bg', 'BG Sketch'],
                  ['ink', 'Ink'],
                  ['camera', 'Camera & Notes'],
                ] as Array<[SketchLayerId, string]>
              ).map(([layerId, label]) => (
                <div
                  key={layerId}
                  className={`flex items-center gap-1.5 px-2 py-1 rounded border cursor-pointer ${
                    activeLayer === layerId
                      ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold)]/12 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                  onClick={() => setActiveLayer(layerId)}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDoc((d) => ({
                        ...d,
                        layerVisibility: { ...d.layerVisibility, [layerId]: !d.layerVisibility[layerId] },
                      }));
                    }}
                    className="cursor-pointer"
                  >
                    {doc.layerVisibility[layerId] ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[var(--text-muted)]" />}
                  </button>
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Right Inspector: Shot Metadata, Dialogue/Action/SFX, Version Passes */}
          <div className="p-4 overflow-y-auto space-y-3 bg-[var(--bg-surface)]">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <FieldLabel>Scene #</FieldLabel>
                <Input
                  value={form.scene_number_label || ''}
                  onChange={(e) => setForm((f) => ({ ...f, scene_number_label: e.target.value }))}
                />
              </div>
              <div>
                <FieldLabel>Shot Code</FieldLabel>
                <Input
                  value={form.shot_number_label || ''}
                  onChange={(e) => setForm((f) => ({ ...f, shot_number_label: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <FieldLabel>Panel Title</FieldLabel>
              <Input
                value={form.title || ''}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>

            <div>
              <FieldLabel>Link Shot List Entry</FieldLabel>
              <Select
                value={form.shot_id || ''}
                onChange={(e) => {
                  const sh = shots.find((s) => s.id === e.target.value);
                  if (sh) {
                    setForm((f) => ({
                      ...f,
                      shot_id: sh.id,
                      scene_id: sh.scene_id,
                      shot_number_label: sh.shot_code || sh.shot_number,
                      scene_number_label: sh.scene_number_label,
                      title: f.title || sh.title,
                      duration_sec: sh.estimated_duration_sec || f.duration_sec || 3,
                      camera_note: f.camera_note || `${sh.shot_size} / ${sh.camera_movement}`,
                    }));
                  } else {
                    setForm((f) => ({ ...f, shot_id: null }));
                  }
                }}
              >
                <option value="">Standalone Panel (Unlinked)</option>
                {shots.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    Sc {sh.scene_number_label}/{sh.shot_code || sh.shot_number}: {sh.title}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={form.status || 'empty'}
                  onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                >
                  {PANEL_STATUS_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Duration (s)</FieldLabel>
                <Input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={form.duration_sec ?? 3}
                  onChange={(e) => setForm((f) => ({ ...f, duration_sec: Math.max(0.5, Number(e.target.value) || 0.5) }))}
                />
              </div>
              <div>
                <FieldLabel>Transition</FieldLabel>
                <Select
                  value={form.transition_out || 'Cut'}
                  onChange={(e) => setForm((f) => ({ ...f, transition_out: e.target.value }))}
                >
                  {TRANSITION_OPTIONS.map((tr) => (
                    <option key={tr} value={tr}>{tr}</option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>Aspect Override</FieldLabel>
                <Select
                  value={form.aspect_ratio_override || ''}
                  onChange={(e) => setForm((f) => ({ ...f, aspect_ratio_override: e.target.value }))}
                >
                  <option value="">Slate ({project.aspect_ratio || '16:9'})</option>
                  <option value="16:9">16:9 HD</option>
                  <option value="9:16">9:16 Reels</option>
                  <option value="2.39:1">2.39:1 Scope</option>
                  <option value="4:3">4:3 Academy</option>
                  <option value="1:1">1:1 Square</option>
                </Select>
              </div>
              <div>
                <FieldLabel>Camera Note</FieldLabel>
                <Input
                  value={form.camera_note || ''}
                  placeholder="CU • Push-in"
                  onChange={(e) => setForm((f) => ({ ...f, camera_note: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <FieldLabel>Action / Blocking Notes</FieldLabel>
              <Textarea
                rows={3}
                className="font-telugu"
                value={form.action_notes || ''}
                placeholder="Character blocking, prop beat, emotional shift..."
                onChange={(e) => setForm((f) => ({ ...f, action_notes: e.target.value }))}
              />
            </div>

            <div>
              <FieldLabel>Dialogue Snippet (EN / Tenglish / తెలుగు)</FieldLabel>
              <Textarea
                rows={2}
                className="font-telugu"
                value={form.dialogue_snippet || ''}
                placeholder="Spoken beat or voiceover line..."
                onChange={(e) => setForm((f) => ({ ...f, dialogue_snippet: e.target.value }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>3D / VFX Pipeline Stage</FieldLabel>
                <Select
                  value={loadVfxStageMap(project.id)[vfxSyncKey(form.shot_code, form.id)] || 'raw'}
                  onChange={(e) => {
                    const nextStage = e.target.value as VfxStageId;
                    setVfxStage(project.id, vfxSyncKey(form.shot_code, form.id), nextStage);
                    setForm((f) => ({ ...f }));
                  }}
                >
                  {VFX_STAGES.map((st) => (
                    <option key={st.id} value={st.id}>{st.label}</option>
                  ))}
                </Select>
              </div>
              <div className="flex items-end pb-1">
                {(() => {
                  const meta = getVfxStageMeta(loadVfxStageMap(project.id)[vfxSyncKey(form.shot_code, form.id)]);
                  return (
                    <span
                      className="inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-semibold border"
                      style={{ color: meta.color, backgroundColor: meta.bg, borderColor: meta.border }}
                    >
                      ● {meta.label}
                    </span>
                  );
                })()}
              </div>
            </div>

            <div>
              <FieldLabel>SFX / Score Cue</FieldLabel>
              <Input
                value={form.sfx_notes || ''}
                placeholder="Alarm ring + teacup clink..."
                onChange={(e) => setForm((f) => ({ ...f, sfx_notes: e.target.value }))}
              />
              <div className="flex flex-wrap gap-1 mt-1.5">
                {QUICK_SFX_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() =>
                      setForm((f) => {
                        const cur = (f.sfx_notes || '').trim();
                        if (cur.toLowerCase().includes(chip.toLowerCase())) return f;
                        return { ...f, sfx_notes: cur ? `${cur} · ${chip}` : chip };
                      })
                    }
                    className="rounded-full px-2 py-0.5 text-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[#D4AF37] hover:border-[#D4AF37]/50 cursor-pointer transition-colors"
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            </div>

            {versionHistory.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                <FieldLabel>Saved Passes ({versionHistory.length})</FieldLabel>
                <div className="space-y-1">
                  {versionHistory.map((v: { label?: string; status?: string; saved_at?: string }, i: number) => (
                    <div key={i} className="text-[11px] flex items-center justify-between px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                      <span>{v.label || `Pass ${i + 1}`}</span>
                      <Badge tone="muted">{v.status || 'rough'}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mind Studio Sketch Import Modal */}
      {mindModalOpen && (
        <div className="fixed inset-0 z-[130] bg-black/75 flex items-center justify-center p-4">
          <Panel className="w-full max-w-xl p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h4 className="text-sm font-semibold">Import Sketch from Mind Studio</h4>
              <button type="button" onClick={() => setMindModalOpen(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {mindSketches.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                No Excalidraw SketchNodes found in this slate&apos;s Mind Studio boards yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto">
                {mindSketches.map((sk) => (
                  <div key={sk.id} className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2">
                    <img src={sk.preview_data_url} alt={sk.title} className="w-full h-24 object-contain bg-white/5 rounded" />
                    <div className="text-xs font-medium truncate">{sk.title}</div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">{sk.board_title}</div>
                    <div className="flex gap-1.5">
                      <Button type="button" size="sm" variant="gold" onClick={() => importMindSketch(sk, true)}>
                        As Underlay
                      </Button>
                      <Button type="button" size="sm" variant="secondary" onClick={() => importMindSketch(sk, false)}>
                        As Artwork
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>,
    document.body
  );
};
