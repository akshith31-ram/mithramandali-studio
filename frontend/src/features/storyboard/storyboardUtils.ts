import getStroke from 'perfect-freehand';
import { mediaUrl } from '@/lib/api';
import { StoryboardPanelItem } from '@/lib/types';

export type SketchLayerId = 'bg' | 'ink' | 'camera';
export type BrushTool =
  | 'pencil'
  | 'ink'
  | 'marker'
  | 'eraser'
  | 'rect'
  | 'circle'
  | 'line'
  | 'text';

export type CameraStampKind =
  | 'pan-left'
  | 'pan-right'
  | 'tilt-up'
  | 'zoom-in'
  | 'motion-arc';

export interface GuideSettings {
  thirds: boolean;
  crosshair: boolean;
  golden: boolean;
  actionSafe: boolean;
  reelsSafe: boolean;
}

export interface SketchStrokeItem {
  id: string;
  kind: 'stroke';
  layer: SketchLayerId;
  tool: 'pencil' | 'ink' | 'marker' | 'eraser';
  points: Array<[number, number, number]>;
  color: string;
  size: number;
  opacity?: number;
}

export interface SketchShapeItem {
  id: string;
  kind: 'shape';
  layer: SketchLayerId;
  shape: 'rect' | 'circle' | 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  size: number;
}

export interface SketchTextItem {
  id: string;
  kind: 'text';
  layer: SketchLayerId;
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
}

export type SketchElement = SketchStrokeItem | SketchShapeItem | SketchTextItem;

export interface SketchVectorDocument {
  version: 2;
  width: number;
  height: number;
  bgTone: '#111318' | '#F4F1EA';
  layerVisibility: Record<SketchLayerId | 'underlay', boolean>;
  elements: SketchElement[];
}

export interface MindSketchOption {
  id: string;
  board_id: string;
  board_title: string;
  node_id: string;
  title: string;
  preview_data_url: string;
}

export const TRANSITION_OPTIONS = ['Cut', 'Smash Cut', 'Dissolve', 'Whip Pan', 'Fade'] as const;

export const PANEL_STATUS_OPTIONS = [
  { value: 'empty', label: 'Empty' },
  { value: 'rough', label: 'Rough' },
  { value: 'clean', label: 'Clean' },
  { value: 'approved', label: 'Approved' },
] as const;

export function getCanvasSizeForAspect(aspectRatio: string): { width: number; height: number } {
  const ar = (aspectRatio || '16:9').trim();
  if (ar === '9:16') return { width: 540, height: 960 };
  if (ar === '2.39:1') return { width: 1080, height: 452 };
  if (ar === '4:3') return { width: 800, height: 600 };
  if (ar === '1:1') return { width: 720, height: 720 };
  return { width: 960, height: 540 };
}

export function getAspectCssRatio(aspectRatio: string): string {
  const ar = (aspectRatio || '16:9').trim();
  if (ar === '9:16') return '9 / 16';
  if (ar === '2.39:1') return '2.39 / 1';
  if (ar === '4:3') return '4 / 3';
  if (ar === '1:1') return '1 / 1';
  return '16 / 9';
}

export function resolvePanelArtworkSrc(projectSlug: string, panel: Partial<StoryboardPanelItem>): string {
  if (panel.artwork_url) return panel.artwork_url;
  const rel = panel.artwork_path || panel.image_path;
  if (rel) return mediaUrl(projectSlug, rel);
  return panel.sketch_data_url || '';
}

export function resolvePanelReferenceSrc(projectSlug: string, panel: Partial<StoryboardPanelItem>): string {
  if (panel.reference_image_url) return panel.reference_image_url;
  if (panel.reference_image_path) return mediaUrl(projectSlug, panel.reference_image_path);
  return '';
}

export function createEmptySketchDoc(width: number, height: number): SketchVectorDocument {
  return {
    version: 2,
    width,
    height,
    bgTone: '#111318',
    layerVisibility: { underlay: true, bg: true, ink: true, camera: true },
    elements: [],
  };
}

export function parseSketchVectorJson(raw: string | undefined | null, width: number, height: number): SketchVectorDocument {
  if (!raw) return createEmptySketchDoc(width, height);
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.version === 2 && Array.isArray(parsed.elements)) {
      return {
        version: 2,
        width: Number(parsed.width) || width,
        height: Number(parsed.height) || height,
        bgTone: parsed.bgTone === '#F4F1EA' ? '#F4F1EA' : '#111318',
        layerVisibility: {
          underlay: parsed.layerVisibility?.underlay ?? true,
          bg: parsed.layerVisibility?.bg ?? true,
          ink: parsed.layerVisibility?.ink ?? true,
          camera: parsed.layerVisibility?.camera ?? true,
        },
        elements: parsed.elements,
      };
    }
  } catch {
    // ignore malformed json
  }
  return createEmptySketchDoc(width, height);
}

export function getSvgPathFromStroke(stroke: number[][]): Path2D {
  if (!stroke.length) return new Path2D();
  const d = stroke.reduce<Array<string | number>>(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ['M', ...stroke[0], 'Q']
  );
  d.push('Z');
  return new Path2D(d.join(' '));
}

export function drawElementToContext(
  ctx: CanvasRenderingContext2D,
  el: SketchElement,
  bgTone: string
) {
  ctx.save();
  if (el.kind === 'stroke') {
    const isMarker = el.tool === 'marker';
    const isPencil = el.tool === 'pencil';
    const isEraser = el.tool === 'eraser';
    ctx.globalAlpha = isMarker ? (el.opacity ?? 0.3) : isPencil ? 0.85 : 1;
    const outline = getStroke(el.points, {
      size: isMarker ? el.size * 2.4 : isPencil ? Math.max(1.8, el.size * 0.72) : el.size,
      thinning: isMarker ? 0.1 : isPencil ? 0.65 : 0.55,
      smoothing: isMarker ? 0.75 : 0.6,
      streamline: isMarker ? 0.65 : 0.5,
    });
    ctx.fillStyle = isEraser ? bgTone : el.color;
    ctx.fill(getSvgPathFromStroke(outline));
  } else if (el.kind === 'shape') {
    ctx.strokeStyle = el.color;
    ctx.lineWidth = Math.max(2, el.size * 0.7);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const x = Math.min(el.x1, el.x2);
    const y = Math.min(el.y1, el.y2);
    const w = Math.abs(el.x2 - el.x1);
    const h = Math.abs(el.y2 - el.y1);
    if (el.shape === 'rect') {
      ctx.strokeRect(x, y, w, h);
    } else if (el.shape === 'circle') {
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, Math.max(2, w / 2), Math.max(2, h / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(el.x1, el.y1);
      ctx.lineTo(el.x2, el.y2);
      ctx.stroke();
    }
  } else if (el.kind === 'text') {
    ctx.fillStyle = el.color;
    ctx.font = `600 ${el.fontSize}px "Noto Sans Telugu", "Inter", system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    const lines = el.text.split('\n');
    lines.forEach((line, idx) => {
      ctx.fillText(line, el.x, el.y + idx * (el.fontSize * 1.25));
    });
  }
  ctx.restore();
}

export function drawGuidesOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  guides: GuideSettings
) {
  ctx.save();
  ctx.lineWidth = 1;
  if (guides.thirds) {
    ctx.strokeStyle = 'rgba(209, 167, 90, 0.28)';
    for (const f of [1 / 3, 2 / 3]) {
      ctx.beginPath();
      ctx.moveTo(w * f, 0);
      ctx.lineTo(w * f, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, h * f);
      ctx.lineTo(w, h * f);
      ctx.stroke();
    }
  }
  if (guides.crosshair) {
    ctx.strokeStyle = 'rgba(244, 241, 234, 0.25)';
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (guides.golden) {
    ctx.strokeStyle = 'rgba(92, 164, 230, 0.24)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, h);
    ctx.moveTo(w, 0);
    ctx.lineTo(0, h);
    ctx.stroke();
  }
  if (guides.actionSafe) {
    ctx.strokeStyle = 'rgba(62, 163, 115, 0.35)';
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
    ctx.strokeStyle = 'rgba(209, 167, 90, 0.28)';
    ctx.strokeRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8);
    ctx.setLineDash([]);
  }
  if (guides.reelsSafe && w > h) {
    const boxW = (h * 9) / 16;
    const x0 = (w - boxW) / 2;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, 0, x0, h);
    ctx.fillRect(x0 + boxW, 0, x0, h);
    ctx.strokeStyle = 'rgba(143, 23, 27, 0.78)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0, 2, boxW, h - 4);
  }
  ctx.restore();
}

export function buildCameraStampElements(
  kind: CameraStampKind,
  w: number,
  h: number
): SketchElement[] {
  const mkId = () => `st_${Math.random().toString(36).slice(2, 9)}`;
  const gold = '#D1A75A';
  const red = '#C83E43';
  if (kind === 'pan-right') {
    return [
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 7, points: [[w * 0.26, h * 0.5, 0.6], [w * 0.72, h * 0.5, 0.6]] },
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 7, points: [[w * 0.66, h * 0.43, 0.6], [w * 0.73, h * 0.5, 0.6], [w * 0.66, h * 0.57, 0.6]] },
    ];
  }
  if (kind === 'pan-left') {
    return [
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 7, points: [[w * 0.74, h * 0.5, 0.6], [w * 0.28, h * 0.5, 0.6]] },
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 7, points: [[w * 0.34, h * 0.43, 0.6], [w * 0.27, h * 0.5, 0.6], [w * 0.34, h * 0.57, 0.6]] },
    ];
  }
  if (kind === 'tilt-up') {
    return [
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 7, points: [[w * 0.5, h * 0.74, 0.6], [w * 0.5, h * 0.26, 0.6]] },
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 7, points: [[w * 0.44, h * 0.34, 0.6], [w * 0.5, h * 0.25, 0.6], [w * 0.56, h * 0.34, 0.6]] },
    ];
  }
  if (kind === 'zoom-in') {
    return [
      { id: mkId(), kind: 'shape', layer: 'camera', shape: 'rect', color: gold, size: 5, x1: w * 0.28, y1: h * 0.28, x2: w * 0.72, y2: h * 0.72 },
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 5, points: [[w * 0.14, h * 0.14, 0.6], [w * 0.27, h * 0.27, 0.6]] },
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 5, points: [[w * 0.86, h * 0.14, 0.6], [w * 0.73, h * 0.27, 0.6]] },
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 5, points: [[w * 0.14, h * 0.86, 0.6], [w * 0.27, h * 0.73, 0.6]] },
      { id: mkId(), kind: 'stroke', layer: 'camera', tool: 'ink', color: gold, size: 5, points: [[w * 0.86, h * 0.86, 0.6], [w * 0.73, h * 0.73, 0.6]] },
    ];
  }
  // motion-arc
  return [
    {
      id: mkId(),
      kind: 'stroke',
      layer: 'camera',
      tool: 'ink',
      color: red,
      size: 6,
      points: [
        [w * 0.22, h * 0.68, 0.6],
        [w * 0.44, h * 0.42, 0.6],
        [w * 0.72, h * 0.36, 0.6],
      ],
    },
    {
      id: mkId(),
      kind: 'stroke',
      layer: 'camera',
      tool: 'ink',
      color: red,
      size: 6,
      points: [[w * 0.66, h * 0.31, 0.6], [w * 0.73, h * 0.36, 0.6], [w * 0.67, h * 0.43, 0.6]],
    },
  ];
}

export function flipElementsHorizontal(elements: SketchElement[], width: number): SketchElement[] {
  return elements.map((el) => {
    if (el.kind === 'stroke') {
      return {
        ...el,
        points: el.points.map(([x, y, p]) => [width - x, y, p]),
      };
    }
    if (el.kind === 'shape') {
      return {
        ...el,
        x1: width - el.x1,
        x2: width - el.x2,
      };
    }
    return {
      ...el,
      x: Math.max(12, width - el.x - el.text.length * el.fontSize * 0.45),
    };
  });
}
