import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  Lock,
  RefreshCw,
  Scissors,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  ModuleId,
  SceneItem,
  ShotItem,
  TimelineElementItem,
  TimelineTrackItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import { formatExactMs, mapLinkedModule, parseTimecodeToMs } from './timelineUtils';

interface ClipInspectorDrawerProps {
  clip: TimelineElementItem;
  tracks: TimelineTrackItem[];
  scenes: SceneItem[];
  shots: ShotItem[];
  playheadMs: number;
  outOfSyncDurationMs: number | null;
  onClose: () => void;
  onSaveClip: (clipId: string, patch: Partial<TimelineElementItem>) => Promise<void>;
  onSplitClip: (clip: TimelineElementItem) => Promise<void>;
  onDuplicateClip: (clip: TimelineElementItem) => Promise<void>;
  onDeleteClip: (clip: TimelineElementItem) => Promise<void>;
  onNavigate?: (module: ModuleId) => void;
}

const CLIP_COLORS = ['#8F171B', '#D1A75A', '#5A8FD1', '#6FAF8E', '#C96A4A', '#9CA3AF'];

export const ClipInspectorDrawer: React.FC<ClipInspectorDrawerProps> = ({
  clip,
  tracks,
  scenes,
  shots,
  playheadMs,
  outOfSyncDurationMs,
  onClose,
  onSaveClip,
  onSplitClip,
  onDuplicateClip,
  onDeleteClip,
  onNavigate,
}) => {
  const [title, setTitle] = useState(clip.title);
  const [trackId, setTrackId] = useState(clip.track_id);
  const [startStr, setStartStr] = useState(formatExactMs(clip.start_ms));
  const [endStr, setEndStr] = useState(formatExactMs(clip.end_ms));
  const [color, setColor] = useState(clip.color || '#D1A75A');
  const [notes, setNotes] = useState(clip.notes || '');
  const [sceneId, setSceneId] = useState(clip.scene_id || '');
  const [shotId, setShotId] = useState(clip.shot_id || '');
  const [gain, setGain] = useState(clip.gain ?? 1);
  const [opacity, setOpacity] = useState(clip.opacity ?? 1);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTitle(clip.title);
    setTrackId(clip.track_id);
    setStartStr(formatExactMs(clip.start_ms));
    setEndStr(formatExactMs(clip.end_ms));
    setColor(clip.color || '#D1A75A');
    setNotes(clip.notes || '');
    setSceneId(clip.scene_id || '');
    setShotId(clip.shot_id || '');
    setGain(clip.gain ?? 1);
    setOpacity(clip.opacity ?? 1);
  }, [clip]);

  const linkedModule = mapLinkedModule(clip.linked_entity_type);
  const canSplit = playheadMs >= clip.start_ms + 200 && playheadMs <= clip.end_ms - 200 && !clip.locked;

  const commitEdits = async () => {
    const startMs = parseTimecodeToMs(startStr);
    const endMs = Math.max(startMs + 200, parseTimecodeToMs(endStr));
    setSaving(true);
    try {
      await onSaveClip(clip.id, {
        title: title.trim() || clip.title,
        track_id: trackId,
        start_ms: startMs,
        end_ms: endMs,
        color,
        notes,
        scene_id: sceneId || null,
        shot_id: shotId || null,
        gain,
        opacity,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel data-testid="clip-inspector" className="flex flex-col space-y-3 p-3">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Badge tone="gold">{clip.element_type}</Badge>
          <span className="truncate text-xs font-semibold text-[var(--text-primary)]">Clip Inspector</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
          aria-label="Close clip inspector"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {outOfSyncDurationMs !== null && (
        <div className="flex items-center justify-between gap-2 rounded-[5px] border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          <span className="flex items-center gap-1">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Source duration changed to {formatExactMs(outOfSyncDurationMs)}
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              onSaveClip(clip.id, {
                end_ms: clip.start_ms + outOfSyncDurationMs,
                source_snapshot_duration_ms: outOfSyncDurationMs,
              })
            }
          >
            <RefreshCw className="h-3 w-3" />
            Re-sync
          </Button>
        </div>
      )}

      <div className="space-y-2.5 text-xs">
        <div>
          <FieldLabel>Title</FieldLabel>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} className="h-8 text-xs" />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <FieldLabel>Track Lane</FieldLabel>
            <Select value={trackId} onChange={(e) => setTrackId(e.target.value)} className="h-8 text-xs">
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel>Duration</FieldLabel>
            <div className="flex h-8 items-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 font-mono text-xs text-[var(--mandali-gold)]">
              {formatExactMs(Math.max(200, parseTimecodeToMs(endStr) - parseTimecodeToMs(startStr)))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <FieldLabel>Start (mm:ss.ms)</FieldLabel>
            <Input
              value={startStr}
              onChange={(e) => setStartStr(e.target.value)}
              className="h-8 font-mono text-xs"
            />
          </div>
          <div>
            <FieldLabel>End (mm:ss.ms)</FieldLabel>
            <Input
              value={endStr}
              onChange={(e) => setEndStr(e.target.value)}
              className="h-8 font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <FieldLabel>Linked Scene</FieldLabel>
            <Select value={sceneId} onChange={(e) => setSceneId(e.target.value)} className="h-8 text-xs">
              <option value="">None</option>
              {scenes.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  Sc {sc.scene_number}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel>Linked Shot</FieldLabel>
            <Select value={shotId} onChange={(e) => setShotId(e.target.value)} className="h-8 text-xs">
              <option value="">None</option>
              {shots.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.shot_number}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div>
          <FieldLabel>Color Accent</FieldLabel>
          <div className="flex items-center gap-1.5">
            {CLIP_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                style={{ backgroundColor: c }}
                className={`h-5 w-5 rounded-full border-2 ${
                  color === c ? 'border-[#F4F1EA]' : 'border-transparent'
                }`}
                aria-label={`Clip color ${c}`}
              />
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <FieldLabel>Gain ({Math.round(gain * 100)}%)</FieldLabel>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={gain}
              onChange={(e) => setGain(Number(e.target.value))}
              className="w-full accent-[var(--mandali-gold)]"
            />
          </div>
          <div>
            <FieldLabel>Opacity ({Math.round(opacity * 100)}%)</FieldLabel>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              className="w-full accent-[var(--mandali-gold)]"
            />
          </div>
        </div>

        <div>
          <FieldLabel>Notes / Dialogue Subtitle</FieldLabel>
          <Textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-xs"
          />
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1">
          <Button variant="gold" size="sm" onClick={commitEdits} disabled={saving} className="flex-1">
            {saving ? 'Saving...' : 'Apply Timing'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onSaveClip(clip.id, { locked: !clip.locked })}
            title={clip.locked ? 'Unlock Clip' : 'Lock Clip'}
          >
            {clip.locked ? <Lock className="h-3.5 w-3.5 text-[var(--mithra-red)]" /> : <Unlock className="h-3.5 w-3.5" />}
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={!canSplit}
            onClick={() => onSplitClip(clip)}
            title="Split clip at current playhead (S)"
          >
            <Scissors className="h-3.5 w-3.5" />
            Split
          </Button>
          <Button variant="secondary" size="sm" onClick={() => onDuplicateClip(clip)}>
            <Copy className="h-3.5 w-3.5" />
            Duplicate
          </Button>
          {linkedModule && onNavigate && (
            <Button variant="secondary" size="sm" onClick={() => onNavigate(linkedModule)}>
              <ExternalLink className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
              Open Source
            </Button>
          )}
          <Button variant="danger" size="sm" disabled={clip.locked} onClick={() => onDeleteClip(clip)}>
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </Button>
        </div>
      </div>
    </Panel>
  );
};
