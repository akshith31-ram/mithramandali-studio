import React, { useEffect, useRef, useState } from 'react';
import { Camera, Lightbulb, RotateCw, Trash2, User } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

export interface BlockingNode {
  id: string;
  kind: 'camera' | 'subject' | 'key_light' | 'fill_light' | 'rim_light';
  label: string;
  x: number;
  y: number;
  angle: number; // degrees, 0 = up (-Y)
}

interface BlockingDiagramPayload {
  nodes: BlockingNode[];
  showAxis: boolean;
  axisY: number;
}

interface BlockingDiagramEditorProps {
  valueJson: string;
  lensInfo?: string;
  onChange: (nextJson: string) => void;
}

function parseDiagram(raw: string): BlockingDiagramPayload {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed && Array.isArray(parsed.nodes)) {
      return {
        nodes: parsed.nodes,
        showAxis: Boolean(parsed.showAxis ?? true),
        axisY: typeof parsed.axisY === 'number' ? parsed.axisY : 135,
      };
    }
  } catch {
    // ignore
  }
  return { nodes: [], showAxis: true, axisY: 135 };
}

function fovDegreesFromLens(lens = '35mm'): number {
  const num = parseInt(lens.replace(/[^0-9]/g, ''), 10) || 35;
  if (num <= 18) return 82;
  if (num <= 24) return 68;
  if (num <= 35) return 52;
  if (num <= 50) return 38;
  if (num <= 85) return 24;
  return 16;
}

export const BlockingDiagramEditor: React.FC<BlockingDiagramEditorProps> = ({
  valueJson,
  lensInfo = '35mm',
  onChange,
}) => {
  const [data, setData] = useState<BlockingDiagramPayload>(() => parseDiagram(valueJson));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setData(parseDiagram(valueJson));
  }, [valueJson]);

  const commit = (next: BlockingDiagramPayload) => {
    setData(next);
    onChange(JSON.stringify(next));
  };

  const addNode = (kind: BlockingNode['kind']) => {
    const defaults: Record<BlockingNode['kind'], { label: string; x: number; y: number; angle: number }> = {
      camera: { label: `CAM ${data.nodes.filter((n) => n.kind === 'camera').length + 1}`, x: 210, y: 210, angle: 0 },
      subject: { label: `SUBJ ${data.nodes.filter((n) => n.kind === 'subject').length + 1}`, x: 210, y: 95, angle: 180 },
      key_light: { label: 'KEY', x: 115, y: 120, angle: 45 },
      fill_light: { label: 'FILL', x: 305, y: 155, angle: -45 },
      rim_light: { label: 'RIM', x: 270, y: 48, angle: -135 },
    };
    const d = defaults[kind];
    const node: BlockingNode = {
      id: `${kind}_${Date.now().toString(36)}`,
      kind,
      label: d.label,
      x: d.x,
      y: d.y,
      angle: d.angle,
    };
    setSelectedId(node.id);
    commit({ ...data, nodes: [...data.nodes, node] });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingId || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const x = Math.max(20, Math.min(400, ((e.clientX - rect.left) / rect.width) * 420));
    const y = Math.max(20, Math.min(240, ((e.clientY - rect.top) / rect.height) * 260));
    const updated = data.nodes.map((n) => (n.id === draggingId ? { ...n, x: Math.round(x), y: Math.round(y) } : n));
    setData((prev) => ({ ...prev, nodes: updated }));
  };

  const handlePointerUp = () => {
    if (!draggingId) return;
    setDraggingId(null);
    onChange(JSON.stringify(data));
  };

  const selected = data.nodes.find((n) => n.id === selectedId) || null;
  const fovDeg = fovDegreesFromLens(lensInfo);

  return (
    <div data-testid="blocking-diagram-editor" className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="sm" variant="secondary" onClick={() => addNode('camera')}>
          <Camera className="h-3 w-3 text-[var(--mithra-red)]" />+ Camera
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => addNode('subject')}>
          <User className="h-3 w-3 text-sky-400" />+ Subject
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => addNode('key_light')}>
          <Lightbulb className="h-3 w-3 text-[var(--mandali-gold)]" />+ Key Light
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => addNode('fill_light')}>
          + Fill
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => addNode('rim_light')}>
          + Rim
        </Button>
        <button
          type="button"
          onClick={() => commit({ ...data, showAxis: !data.showAxis })}
          className={`ml-auto rounded px-2 py-1 text-[10px] font-medium ${
            data.showAxis
              ? 'bg-[var(--mithra-red-soft)] text-[var(--text-primary)] ring-1 ring-[var(--mithra-red)]'
              : 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
          }`}
        >
          180° Axis
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox="0 0 420 260"
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className="w-full select-none rounded-[6px] border border-[var(--border-subtle)] bg-[#0C0E13] touch-none"
      >
        {/* Subtle floorplan grid */}
        <defs>
          <pattern id="blockingGrid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1E222D" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="420" height="260" fill="url(#blockingGrid)" />

        {/* 180-degree line of action */}
        {data.showAxis && (
          <g>
            <line
              x1="20"
              y1={data.axisY}
              x2="400"
              y2={data.axisY}
              stroke="#8F171B"
              strokeWidth="1.5"
              strokeDasharray="6 4"
            />
            <text x="26" y={data.axisY - 5} fill="#8F171B" fontSize="9" fontFamily="monospace">
              180° AXIS LINE
            </text>
          </g>
        )}

        {data.nodes.length === 0 && (
          <text x="210" y="130" textAnchor="middle" fill="#64748B" fontSize="11">
            Click + Camera, + Subject, or + Key Light to plot overhead set blocking
          </text>
        )}

        {data.nodes.map((node) => {
          const isSel = node.id === selectedId;
          const radHalf = ((fovDeg / 2) * Math.PI) / 180;
          const coneLen = 115;
          const dx = Math.sin(radHalf) * coneLen;
          const dy = -Math.cos(radHalf) * coneLen;

          return (
            <g
              key={node.id}
              transform={`translate(${node.x}, ${node.y})`}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSelectedId(node.id);
                setDraggingId(node.id);
              }}
              className="cursor-grab active:cursor-grabbing"
            >
              {node.kind === 'camera' && (
                <g transform={`rotate(${node.angle})`}>
                  <polygon
                    points={`0,0 ${-dx},${dy} ${dx},${dy}`}
                    fill="rgba(209, 167, 90, 0.16)"
                    stroke="#D1A75A"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <rect
                    x="-11"
                    y="-8"
                    width="22"
                    height="16"
                    rx="3"
                    fill="#8F171B"
                    stroke={isSel ? '#F4F1EA' : '#D1A75A'}
                    strokeWidth={isSel ? 2 : 1.2}
                  />
                  <polygon points="-5,-8 5,-8 3,-14 -3,-14" fill="#D1A75A" />
                </g>
              )}

              {node.kind === 'subject' && (
                <g transform={`rotate(${node.angle})`}>
                  <circle
                    r="13"
                    fill="#1D4ED8"
                    fillOpacity="0.35"
                    stroke={isSel ? '#F4F1EA' : '#60A5FA'}
                    strokeWidth={isSel ? 2 : 1.5}
                  />
                  <polygon points="0,-16 -4,-10 4,-10" fill="#60A5FA" />
                </g>
              )}

              {(node.kind === 'key_light' || node.kind === 'fill_light' || node.kind === 'rim_light') && (
                <g transform={`rotate(${node.angle})`}>
                  <polygon
                    points="0,0 -22,-52 22,-52"
                    fill={node.kind === 'key_light' ? 'rgba(250, 204, 21, 0.18)' : 'rgba(148, 163, 184, 0.14)'}
                  />
                  <circle
                    r="9"
                    fill={node.kind === 'key_light' ? '#D1A75A' : node.kind === 'fill_light' ? '#94A3B8' : '#38BDF8'}
                    stroke={isSel ? '#F4F1EA' : '#111216'}
                    strokeWidth={isSel ? 2 : 1}
                  />
                </g>
              )}

              <text
                y="24"
                textAnchor="middle"
                fill="#E5E7EB"
                fontSize="9"
                fontFamily="monospace"
                fontWeight="600"
              >
                {node.label}
              </text>
            </g>
          );
        })}
      </svg>

      {selected && (
        <div className="flex flex-wrap items-center gap-2 rounded bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs">
          <span className="font-mono font-semibold text-[var(--mandali-gold)]">{selected.label}</span>
          <RotateCw className="h-3 w-3 text-[var(--text-muted)]" />
          <input
            type="range"
            min={-180}
            max={180}
            step={5}
            value={selected.angle}
            onChange={(e) => {
              const ang = Number(e.target.value);
              commit({
                ...data,
                nodes: data.nodes.map((n) => (n.id === selected.id ? { ...n, angle: ang } : n)),
              });
            }}
            className="w-28 accent-[var(--mandali-gold)]"
            aria-label="Rotate blocking item"
          />
          <span className="font-mono text-[10px] text-[var(--text-muted)]">{selected.angle}°</span>
          <button
            type="button"
            onClick={() => {
              commit({ ...data, nodes: data.nodes.filter((n) => n.id !== selected.id) });
              setSelectedId(null);
            }}
            className="ml-auto inline-flex items-center gap-1 text-[11px] text-[var(--status-danger)] hover:underline"
          >
            <Trash2 className="h-3 w-3" />
            Remove
          </button>
        </div>
      )}
    </div>
  );
};
