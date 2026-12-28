import React from 'react';
import {
  AlertTriangle,
  Camera,
  Clapperboard,
  Copy,
  Edit3,
  Lightbulb,
  Music2,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { ShotItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import {
  getNextStatus,
  safeJsonParseArray,
  ShotTakeEntry,
  statusBadgeTone,
} from './shotListUtils';

interface ShotContactSheetViewProps {
  shots: ShotItem[];
  onSetMode: boolean;
  onPreviewThumb: (url: string, title: string) => void;
  onInlineUpdate: (shotId: string, patch: Partial<ShotItem>) => Promise<void>;
  onQuickTake: (shot: ShotItem, status: 'ok' | 'circle') => Promise<void>;
  onOpenStoryboard: (shotId: string) => Promise<void>;
  onEditShot: (shot: ShotItem) => void;
  onDuplicateShot: (shotId: string) => Promise<void>;
  onDeleteShot: (shot: ShotItem) => Promise<void>;
}

export const ShotContactSheetView: React.FC<ShotContactSheetViewProps> = ({
  shots,
  onSetMode,
  onPreviewThumb,
  onInlineUpdate,
  onQuickTake,
  onOpenStoryboard,
  onEditShot,
  onDuplicateShot,
  onDeleteShot,
}) => {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {shots.map((sh) => {
        const takes = safeJsonParseArray<ShotTakeEntry>(sh.takes_json);
        const circles = takes.filter((t) => t.status === 'circle').length;
        const subjects = sh.character_names?.length
          ? sh.character_names.join(', ')
          : sh.character_name || sh.subject;
        const audioLbl = sh.audio_cue_note || sh.audio_cue || sh.audio_marker_label;

        return (
          <Panel key={sh.id} className="overflow-hidden flex flex-col">
            {/* 16:9 Visual Frame Header */}
            <div className="relative aspect-video w-full overflow-hidden border-b border-[var(--border-subtle)] bg-[#0A0B0F]">
              {sh.storyboard_thumbnail_url ? (
                <button
                  type="button"
                  onClick={() => onPreviewThumb(sh.storyboard_thumbnail_url, sh.title)}
                  className="h-full w-full block cursor-zoom-in"
                >
                  <img
                    src={sh.storyboard_thumbnail_url}
                    alt={sh.title}
                    className="h-full w-full object-cover"
                  />
                </button>
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#171A24] to-[#0B0C10] p-4 text-center">
                  <Camera className="mb-1.5 h-5 w-5 text-[var(--mandali-gold)]" />
                  <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                    {sh.shot_size} • {sh.lens_info}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {sh.camera_angle} • {sh.camera_movement}
                  </span>
                </div>
              )}

              <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
                <span className="rounded bg-black/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--mandali-gold)] backdrop-blur-[2px]">
                  Sc {sh.scene_number_label} / {sh.shot_code || sh.shot_number}
                </span>
                {sh.vfx_required && (
                  <Badge tone="gold">
                    <Sparkles className="mr-0.5 inline h-2.5 w-2.5" /> VFX
                  </Badge>
                )}
              </div>

              <div className="absolute right-2.5 top-2.5">
                <button
                  type="button"
                  onClick={() => onInlineUpdate(sh.id, { status: getNextStatus(sh.status) })}
                  title="Click to cycle status"
                >
                  <Badge tone={statusBadgeTone(sh.status)}>{sh.status}</Badge>
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex flex-1 flex-col justify-between space-y-2.5 p-3.5">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">{sh.title}</h3>
                  {sh.framing_mismatch_hint && (
                    <span title={sh.framing_mismatch_hint} className="text-amber-400 shrink-0">
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  )}
                </div>

                {(sh.action || sh.description) && (
                  <p className="line-clamp-2 font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-xs text-[var(--text-secondary)]">
                    {sh.action || sh.description}
                  </p>
                )}

                <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px] text-[var(--text-secondary)]">
                  <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono">
                    {sh.lens_info} · {sh.fps || 24}fps · {sh.camera_support || 'Tripod'}
                  </span>
                  <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono">
                    {sh.start_timestamp} → {sh.end_timestamp} ({sh.estimated_duration_sec}s)
                  </span>
                  {(sh.lighting || sh.lighting_mood) && (
                    <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5">
                      <Lightbulb className="h-2.5 w-2.5 text-[var(--mandali-gold)]" />
                      {sh.lighting || sh.lighting_mood}
                    </span>
                  )}
                  {audioLbl && (
                    <span className="inline-flex items-center gap-1 rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[var(--mandali-gold)]">
                      <Music2 className="h-2.5 w-2.5" />
                      {audioLbl}
                    </span>
                  )}
                </div>

                {(subjects || sh.location_name) && (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {subjects || '—'} {sh.location_name ? `• ${sh.location_name}` : ''}
                  </p>
                )}
              </div>

              {onSetMode && (
                <div className="flex items-center justify-between rounded bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs">
                  <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                    Takes: {takes.length} {circles > 0 ? `(${circles}★)` : ''}
                  </span>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => onQuickTake(sh, 'ok')}>
                      + OK
                    </Button>
                    <Button size="sm" variant="gold" onClick={() => onQuickTake(sh, 'circle')}>
                      <Star className="h-3 w-3" /> ★ Circle
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                <Button size="sm" variant="secondary" onClick={() => onOpenStoryboard(sh.id)}>
                  <Clapperboard className="h-3 w-3 text-[var(--mandali-gold)]" />
                  Storyboard
                </Button>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" onClick={() => onEditShot(sh)}>
                    <Edit3 className="h-3 w-3" />
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onDuplicateShot(sh.id)}
                    aria-label={`Duplicate ${sh.title}`}
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onDeleteShot(sh)}
                    aria-label={`Delete ${sh.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                  </Button>
                </div>
              </div>
            </div>
          </Panel>
        );
      })}
    </div>
  );
};
