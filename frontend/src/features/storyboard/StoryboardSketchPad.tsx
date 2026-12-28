import React, { useEffect, useRef, useState } from 'react';
import getStroke from 'perfect-freehand';
import { Eraser, Redo2, RotateCcw, Undo2 } from 'lucide-react';
import { Button, Select } from '@/components/ui/primitives';

interface StrokeRecord {
  points: Array<[number, number, number]>;
  color: string;
  size: number;
}

type GuideMode = '16:9' | '2.39:1' | '9:16';

function getSvgPathFromStroke(stroke: number[][]): Path2D {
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

interface Props {
  onApplySketch: (dataUrl: string) => void;
}

export const StoryboardSketchPad: React.FC<Props> = ({ onApplySketch }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const activePointsRef = useRef<Array<[number, number, number]>>([]);
  const [strokes, setStrokes] = useState<StrokeRecord[]>([]);
  const [redoStrokes, setRedoStrokes] = useState<StrokeRecord[]>([]);
  const [activePoints, setActivePoints] = useState<Array<[number, number, number]>>([]);
  const [brushColor, setBrushColor] = useState('#F4F1EA');
  const [brushSize, setBrushSize] = useState(5);
  const [guideMode, setGuideMode] = useState<GuideMode>('16:9');
  const [eraser, setEraser] = useState(false);

  const renderCanvas = (allStrokes: StrokeRecord[], livePoints: Array<[number, number, number]>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#111318';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle film framing guides
    ctx.save();
    ctx.strokeStyle = 'rgba(209, 167, 90, 0.22)';
    ctx.lineWidth = 1;
    for (const frac of [1 / 3, 2 / 3]) {
      ctx.beginPath();
      ctx.moveTo(canvas.width * frac, 0);
      ctx.lineTo(canvas.width * frac, canvas.height);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, canvas.height * frac);
      ctx.lineTo(canvas.width, canvas.height * frac);
      ctx.stroke();
    }
    if (guideMode === '2.39:1') {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.fillRect(0, 0, canvas.width, 46);
      ctx.fillRect(0, canvas.height - 46, canvas.width, 46);
    } else if (guideMode === '9:16') {
      const boxW = (canvas.height * 9) / 16;
      const x0 = (canvas.width - boxW) / 2;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
      ctx.fillRect(0, 0, x0, canvas.height);
      ctx.fillRect(x0 + boxW, 0, x0, canvas.height);
      ctx.strokeStyle = 'rgba(143, 23, 27, 0.7)';
      ctx.strokeRect(x0, 2, boxW, canvas.height - 4);
    }
    ctx.restore();

    const drawList: StrokeRecord[] = livePoints.length
      ? [...allStrokes, { points: livePoints, color: eraser ? '#111318' : brushColor, size: brushSize }]
      : allStrokes;

    for (const st of drawList) {
      const outline = getStroke(st.points, {
        size: st.size,
        thinning: 0.55,
        smoothing: 0.6,
        streamline: 0.5,
      });
      ctx.fillStyle = st.color;
      ctx.fill(getSvgPathFromStroke(outline));
    }
  };

  useEffect(() => {
    renderCanvas(strokes, activePoints);
  }, [strokes, activePoints, guideMode, brushColor, brushSize, eraser]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): [number, number, number] | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    return [x, y, e.pressure || 0.5];
  };

  const addCameraStamp = (kind: 'pan-right' | 'pan-left' | 'push-in') => {
    const stampColor = '#D1A75A';
    const next: StrokeRecord[] = [];
    if (kind === 'pan-right') {
      next.push(
        { points: [[180, 180, 0.6], [440, 180, 0.6]], color: stampColor, size: 6 },
        { points: [[410, 155, 0.6], [445, 180, 0.6], [410, 205, 0.6]], color: stampColor, size: 6 }
      );
    } else if (kind === 'pan-left') {
      next.push(
        { points: [[460, 180, 0.6], [200, 180, 0.6]], color: stampColor, size: 6 },
        { points: [[230, 155, 0.6], [195, 180, 0.6], [230, 205, 0.6]], color: stampColor, size: 6 }
      );
    } else {
      next.push(
        { points: [[140, 90, 0.6], [260, 150, 0.6]], color: stampColor, size: 5 },
        { points: [[500, 90, 0.6], [380, 150, 0.6]], color: stampColor, size: 5 },
        { points: [[140, 270, 0.6], [260, 210, 0.6]], color: stampColor, size: 5 },
        { points: [[500, 270, 0.6], [380, 210, 0.6]], color: stampColor, size: 5 }
      );
    }
    setStrokes((prev) => [...prev, ...next]);
    setRedoStrokes([]);
  };

  return (
    <div className="p-3 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="color"
            value={brushColor}
            onChange={(e) => {
              setEraser(false);
              setBrushColor(e.target.value);
            }}
            title="Ink color"
            className="h-7 w-8 bg-transparent border border-[var(--border-subtle)] rounded cursor-pointer"
          />
          {['#F4F1EA', '#D1A75A', '#8F171B', '#5CA4E6'].map((swatch) => (
            <button
              key={swatch}
              type="button"
              onClick={() => {
                setEraser(false);
                setBrushColor(swatch);
              }}
              style={{ backgroundColor: swatch }}
              className="w-5 h-5 rounded-full border border-white/25 cursor-pointer"
              aria-label={`Ink ${swatch}`}
            />
          ))}
          <input
            type="range"
            min={2}
            max={16}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            title="Stroke thickness"
            className="w-20"
          />
          <Button size="sm" type="button" variant={eraser ? 'primary' : 'secondary'} onClick={() => setEraser((v) => !v)}>
            <Eraser className="w-3.5 h-3.5" />
          </Button>
          <Select className="w-28 h-7 text-xs" value={guideMode} onChange={(e) => setGuideMode(e.target.value as GuideMode)}>
            <option value="16:9">16:9 Guide</option>
            <option value="2.39:1">2.39:1 Scope</option>
            <option value="9:16">9:16 Reels</option>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" type="button" variant="ghost" onClick={() => addCameraStamp('pan-left')}>← Pan</Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => addCameraStamp('pan-right')}>Pan →</Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => addCameraStamp('push-in')}>⊕ Push</Button>
          <Button
            size="sm"
            type="button"
            variant="secondary"
            disabled={!strokes.length}
            onClick={() => {
              const last = strokes[strokes.length - 1];
              setStrokes((s) => s.slice(0, -1));
              if (last) setRedoStrokes((r) => [...r, last]);
            }}
          >
            <Undo2 className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            type="button"
            variant="secondary"
            disabled={!redoStrokes.length}
            onClick={() => {
              const last = redoStrokes[redoStrokes.length - 1];
              setRedoStrokes((r) => r.slice(0, -1));
              if (last) setStrokes((s) => [...s, last]);
            }}
          >
            <Redo2 className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => {
              setStrokes([]);
              setRedoStrokes([]);
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="gold"
            onClick={() => {
              if (canvasRef.current) onApplySketch(canvasRef.current.toDataURL('image/png'));
            }}
          >
            Use Sketch
          </Button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        width={640}
        height={360}
        onPointerDown={(e) => {
          drawingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic pointer without active pointerId
          }
          const pt = toCanvasPoint(e);
          if (pt) {
            activePointsRef.current = [pt];
            setActivePoints([pt]);
          }
        }}
        onPointerMove={(e) => {
          if (!drawingRef.current) return;
          const pt = toCanvasPoint(e);
          if (pt) {
            activePointsRef.current = [...activePointsRef.current, pt];
            setActivePoints(activePointsRef.current);
          }
        }}
        onPointerUp={() => {
          drawingRef.current = false;
          const pts = activePointsRef.current;
          activePointsRef.current = [];
          setActivePoints([]);
          if (pts.length > 0) {
            setStrokes((prev) => [
              ...prev,
              { points: pts, color: eraser ? '#111318' : brushColor, size: brushSize },
            ]);
            setRedoStrokes([]);
          }
        }}
        onPointerCancel={() => {
          drawingRef.current = false;
          activePointsRef.current = [];
          setActivePoints([]);
        }}
        className="w-full aspect-video rounded border border-[var(--border-strong)] cursor-crosshair touch-none"
      />
    </div>
  );
};
