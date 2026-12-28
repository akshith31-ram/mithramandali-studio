import React, { useMemo } from 'react';
import { Camera, Clapperboard, Film, MessageSquare, Sparkles } from 'lucide-react';
import { mediaUrl } from '@/lib/api';
import {
  Project,
  SceneItem,
  ShotItem,
  StoryboardPanelItem,
  TimelineElementItem,
  TimelineTrackItem,
} from '@/lib/types';
import { formatExactMs } from './timelineUtils';

interface AnimaticMonitorProps {
  project: Project;
  playheadMs: number;
  tracks: TimelineTrackItem[];
  elements: TimelineElementItem[];
  scenes: SceneItem[];
  shots: ShotItem[];
  boards: StoryboardPanelItem[];
}

export const AnimaticMonitor: React.FC<AnimaticMonitorProps> = ({
  project,
  playheadMs,
  tracks,
  elements,
  scenes,
  shots,
  boards,
}) => {
  const activeState = useMemo(() => {
    const tmap = new Map(tracks.map((t) => [t.id, t]));
    const activeClips = elements.filter((el) => {
      const tr = tmap.get(el.track_id);
      if (tr?.is_hidden) return false;
      return playheadMs >= el.start_ms && playheadMs <= el.end_ms;
    });

    const findByKind = (kind: string) =>
      activeClips.find((el) => tmap.get(el.track_id)?.track_kind === kind) || null;

    const vfxClip = findByKind('visual_fx');
    const shotClip = findByKind('shot');
    const sceneClip = findByKind('scene');
    const dialClip = findByKind('dialogue');
    const noteClip = findByKind('notes');

    const activeBoard = vfxClip?.linked_entity_id
      ? boards.find((b) => b.id === vfxClip.linked_entity_id) || null
      : shotClip?.shot_id
        ? boards.find((b) => b.shot_id === shotClip.shot_id) || null
        : null;

    const shotId = shotClip?.linked_entity_id || shotClip?.shot_id || activeBoard?.shot_id || null;
    const activeShot = shotId ? shots.find((s) => s.id === shotId) || null : null;

    const sceneId =
      sceneClip?.linked_entity_id ||
      sceneClip?.scene_id ||
      shotClip?.scene_id ||
      activeBoard?.scene_id ||
      null;
    const activeScene = sceneId ? scenes.find((s) => s.id === sceneId) || null : null;

    return {
      vfxClip,
      shotClip,
      sceneClip,
      dialClip,
      noteClip,
      activeBoard,
      activeShot,
      activeScene,
    };
  }, [playheadMs, tracks, elements, scenes, shots, boards]);

  const visualImg = useMemo(() => {
    const b = activeState.activeBoard;
    if (b?.sketch_data_url) return b.sketch_data_url;
    if (b?.image_path) return mediaUrl(project.slug, b.image_path);
    if (activeState.activeShot?.reference_image_path) {
      return mediaUrl(project.slug, activeState.activeShot.reference_image_path);
    }
    return '';
  }, [activeState, project.slug]);

  return (
    <div
      data-testid="animatic-monitor"
      className="flex flex-col overflow-hidden rounded-[6px] border border-[var(--border-subtle)] bg-[#0A0B0F]"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--mandali-gold)]">
          <Film className="h-3.5 w-3.5" />
          <span>Animatic Monitor</span>
        </div>
        <span className="font-mono text-[11px] text-[var(--text-secondary)]">
          {formatExactMs(playheadMs)}
        </span>
      </div>

      {/* 16:9 Stage Viewport */}
      <div className="relative aspect-video w-full overflow-hidden bg-[#050608] flex items-center justify-center">
        {visualImg ? (
          <img
            src={visualImg}
            alt={activeState.activeBoard?.title || activeState.activeShot?.title || 'Animatic frame'}
            className="h-full w-full object-contain"
          />
        ) : activeState.activeShot || activeState.shotClip ? (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-[#151822] to-[#0B0C10] p-4 text-center">
            <div className="mb-1.5 inline-flex items-center gap-1.5 rounded bg-[var(--mandali-gold-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--mandali-gold)]">
              <Camera className="h-3.5 w-3.5" />
              <span>
                {activeState.activeShot
                  ? `SHOT ${activeState.activeShot.shot_number} • ${activeState.activeShot.shot_size}`
                  : activeState.shotClip?.title}
              </span>
            </div>
            <p className="max-w-xs text-sm font-semibold text-[var(--text-primary)]">
              {activeState.activeShot?.title || activeState.shotClip?.title}
            </p>
            {activeState.activeShot && (
              <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                {activeState.activeShot.camera_angle} • {activeState.activeShot.camera_movement} •{' '}
                {activeState.activeShot.lens_info}
              </p>
            )}
          </div>
        ) : activeState.activeScene || activeState.sceneClip ? (
          <div className="flex h-full w-full flex-col items-center justify-center p-4 text-center">
            <Clapperboard className="mb-1.5 h-6 w-6 text-[var(--mithra-red)]" />
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--mandali-gold)]">
              {activeState.activeScene
                ? `Scene ${activeState.activeScene.scene_number}`
                : 'Scene Block'}
            </p>
            <p className="mt-1 max-w-xs text-sm font-semibold text-[var(--text-primary)]">
              {activeState.activeScene?.slugline || activeState.sceneClip?.title}
            </p>
          </div>
        ) : (
          <div className="p-4 text-center text-xs text-[var(--text-muted)]">
            Scrub or play over clips to preview Storyboards, Shots, and Telugu Dialogue cues live.
          </div>
        )}

        {/* Top-left Scene Slugline Badge */}
        {(activeState.activeScene || activeState.sceneClip) && (
          <div className="absolute left-2 top-2 max-w-[65%] truncate rounded bg-black/75 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--text-primary)] backdrop-blur-[2px]">
            {activeState.activeScene
              ? `SC ${activeState.activeScene.scene_number}: ${activeState.activeScene.slugline}`
              : activeState.sceneClip?.title}
          </div>
        )}

        {/* Top-right VFX / Board Cue Badge */}
        {activeState.vfxClip && (
          <div className="absolute right-2 top-2 inline-flex max-w-[42%] items-center gap-1 truncate rounded bg-emerald-950/85 px-2 py-0.5 text-[10px] font-medium text-emerald-300 backdrop-blur-[2px]">
            <Sparkles className="h-3 w-3 shrink-0" />
            <span className="truncate">{activeState.vfxClip.title}</span>
          </div>
        )}

        {/* Production Note Banner */}
        {activeState.noteClip && (
          <div className="absolute left-2 top-8 inline-flex max-w-[75%] items-center gap-1 truncate rounded bg-amber-950/80 px-2 py-0.5 text-[10px] text-amber-200">
            <MessageSquare className="h-3 w-3 shrink-0" />
            <span className="truncate">{activeState.noteClip.title}</span>
          </div>
        )}

        {/* Bottom Dialogue Subtitle Overlay (Noto Sans Telugu) */}
        {activeState.dialClip && (
          <div className="absolute bottom-2 left-3 right-3 text-center">
            <span className="inline-block rounded bg-black/80 px-3 py-1 font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-xs font-medium text-[var(--text-primary)] shadow">
              {activeState.dialClip.notes || activeState.dialClip.title}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
