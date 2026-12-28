import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  Captions,
  Frame,
  Info,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Timer,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import { AudioTrackItem, Project, StoryboardPanelItem } from '@/lib/types';
import { Badge, Button, Select } from '@/components/ui/primitives';
import { getAspectCssRatio, resolvePanelArtworkSrc } from './storyboardUtils';

interface Props {
  project: Project;
  panels: StoryboardPanelItem[];
  initialIndex: number;
  onClose: () => void;
  onPanelUpdated: (updated: StoryboardPanelItem) => void;
}

export const StoryboardAnimaticPlayer: React.FC<Props> = ({
  project,
  panels,
  initialIndex,
  onClose,
  onPanelUpdated,
}) => {
  const [idx, setIdx] = useState(Math.max(0, Math.min(panels.length - 1, initialIndex)));
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [showCaptions, setShowCaptions] = useState(true);
  const [showMeta, setShowMeta] = useState(true);
  const [frameGuide, setFrameGuide] = useState<'none' | '16:9' | '9:16' | '1:1'>('none');
  const [dockVisible, setDockVisible] = useState(true);
  const [tapToTime, setTapToTime] = useState(false);
  const [tracks, setTracks] = useState<AudioTrackItem[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState('');
  const [elapsedInPanel, setElapsedInPanel] = useState(0);
  const idleTimerRef = useRef<number | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const panelStartRef = useRef<number>(performance.now());
  const current = panels[idx];

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  useEffect(() => {
    apiFetch<AudioTrackItem[]>(`/api/projects/${project.id}/audio`)
      .then((rows) => setTracks(rows))
      .catch(() => setTracks([]));
  }, [project.id]);

  const startTimes = useMemo(() => {
    let acc = 0;
    return panels.map((p) => {
      const start = acc;
      acc += Math.max(0.5, p.duration_sec || 3);
      return start;
    });
  }, [panels]);

  const totalDuration = useMemo(
    () => panels.reduce((sum, p) => sum + Math.max(0.5, p.duration_sec || 3), 0),
    [panels]
  );

  // Sync Audio Studio playback
  useEffect(() => {
    const a = audioRef.current;
    if (!a || !selectedTrackId) return;
    if (playing) {
      const offset = startTimes[idx] ?? 0;
      if (Math.abs(a.currentTime - offset) > 0.6) {
        a.currentTime = offset;
      }
      a.play().catch(() => {});
    } else {
      a.pause();
    }
  }, [playing, selectedTrackId, idx, startTimes]);

  // Timed playback ticker
  useEffect(() => {
    if (!playing || !current) return;
    panelStartRef.current = performance.now();
    setElapsedInPanel(0);
    const durMs = Math.max(500, (current.duration_sec || 3) * 1000);

    const interval = window.setInterval(() => {
      const elapsed = performance.now() - panelStartRef.current;
      setElapsedInPanel(elapsed / 1000);
      if (!tapToTime && elapsed >= durMs) {
        if (idx < panels.length - 1) {
          setIdx((i) => i + 1);
        } else if (loop) {
          setIdx(0);
        } else {
          setPlaying(false);
        }
      }
    }, 80);

    return () => window.clearInterval(interval);
  }, [playing, idx, current, panels.length, loop, tapToTime]);

  const markCutTap = async () => {
    if (!current) return;
    const rawSec = Math.max(0.5, Number(((performance.now() - panelStartRef.current) / 1000).toFixed(1)));
    try {
      const updated = await apiFetch<StoryboardPanelItem>(`/api/storyboards/${current.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ duration_sec: rawSec }),
      });
      onPanelUpdated(updated);
      toast.success(`P${current.panel_number} timed at ${rawSec}s`);
    } catch {
      // ignore offline transient error
    }
    if (idx < panels.length - 1) {
      setIdx((i) => i + 1);
      panelStartRef.current = performance.now();
    } else {
      setPlaying(false);
      setTapToTime(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT') return;
      setDockVisible(true);
      if (e.key === 'Escape') onClose();
      else if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowRight') {
        setIdx((i) => Math.min(panels.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setIdx((i) => Math.max(0, i - 1));
      } else if (e.key.toLowerCase() === 'c') {
        setShowCaptions((v) => !v);
      } else if (e.key.toLowerCase() === 'm') {
        setShowMeta((v) => !v);
      } else if (e.key === 'Enter' && tapToTime && playing) {
        e.preventDefault();
        markCutTap();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, panels.length, playing, tapToTime, idx, current]);

  // Auto-hide bottom dock while playing after 2.6s idle; wake on pointer move
  useEffect(() => {
    if (!playing) {
      setDockVisible(true);
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      return;
    }
    idleTimerRef.current = window.setTimeout(() => setDockVisible(false), 2600);
    return () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    };
  }, [playing]);

  const wakeDock = () => {
    setDockVisible(true);
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    if (playing) {
      idleTimerRef.current = window.setTimeout(() => setDockVisible(false), 2600);
    }
  };

  if (!current) return null;
  const imgSrc = resolvePanelArtworkSrc(project.slug, current);
  const arCss = getAspectCssRatio(current.effective_aspect_ratio || project.aspect_ratio || '16:9');

  return createPortal(
    <div
      ref={rootRef}
      tabIndex={-1}
      onMouseMove={wakeDock}
      className="fixed inset-0 z-[120] bg-[#08090C] text-[#F4F1EA] flex flex-col justify-between p-5 outline-none"
    >
      {/* Top Bar (auto-fades with dock during active playback) */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 transition-opacity duration-300 ${
          dockVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-2.5">
          {showMeta && (
            <>
              <Badge tone="gold">P{current.panel_number} / {panels.length}</Badge>
              <Badge tone="red">Sc {current.scene_number_label} / {current.shot_code || current.shot_number_label}</Badge>
              <span className="font-semibold text-sm font-telugu">{current.title}</span>
              <Badge tone="muted">{(current.duration_sec || 3).toFixed(1)}s • {current.transition_out || 'Cut'}</Badge>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Aspect Ratio Frame Guide Overlay Toggle */}
          <div className="inline-flex items-center rounded-full border border-white/15 bg-black/55 p-0.5 text-[10px] font-mono-time">
            {(['none', '16:9', '9:16', '1:1'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => setFrameGuide(ratio)}
                className={`px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                  frameGuide === ratio
                    ? 'bg-[var(--mandali-gold)] text-[#121318] font-semibold'
                    : 'text-[#A8AEB9] hover:text-white'
                }`}
              >
                {ratio === 'none' ? 'Full' : ratio}
              </button>
            ))}
          </div>
          {tracks.length > 0 && (
            <div className="flex items-center gap-1.5 w-48">
              <Volume2 className="w-3.5 h-3.5 text-[var(--mandali-gold)] shrink-0" />
              <Select
                className="h-8 text-xs"
                value={selectedTrackId}
                onChange={(e) => setSelectedTrackId(e.target.value)}
              >
                <option value="">No Synced Audio</option>
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </Select>
            </div>
          )}
          <Button
            size="sm"
            variant={tapToTime ? 'gold' : 'secondary'}
            onClick={() => {
              setTapToTime((v) => !v);
              if (!tapToTime) {
                setPlaying(true);
                panelStartRef.current = performance.now();
              }
            }}
          >
            <Timer className="w-3.5 h-3.5" /> {tapToTime ? 'Tap Enter to Cut' : 'Tap to Time'}
          </Button>
          <Button size="sm" variant={showMeta ? 'gold' : 'secondary'} onClick={() => setShowMeta((v) => !v)}>
            <Info className="w-3.5 h-3.5" /> Meta (M)
          </Button>
          <Button size="sm" variant={showCaptions ? 'gold' : 'secondary'} onClick={() => setShowCaptions((v) => !v)}>
            <Captions className="w-3.5 h-3.5" /> Captions
          </Button>
          <Button size="sm" variant={loop ? 'gold' : 'secondary'} onClick={() => setLoop((v) => !v)}>
            <Repeat className="w-3.5 h-3.5" />
          </Button>
          <Button size="sm" variant="secondary" onClick={onClose}>
            <Minimize2 className="w-4 h-4" /> Exit (ESC)
          </Button>
        </div>
      </div>

      {selectedTrackId && (
        <audio
          ref={audioRef}
          src={`/api/audio/${project.id}/tracks/${selectedTrackId}/stream`}
          preload="auto"
          className="hidden"
        />
      )}

      {/* Stage Frame */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center my-3 gap-3">
        <div
          style={{ aspectRatio: arCss }}
          className="relative max-h-full max-w-full w-full flex items-center justify-center bg-[#111318] rounded border border-white/12 overflow-hidden shadow-2xl"
        >
          {imgSrc ? (
            <img src={imgSrc} alt={current.title} className="w-full h-full object-contain" />
          ) : (
            <div className="text-center text-[#9AA0AA] text-sm">
              <Frame className="w-8 h-8 mx-auto mb-2 opacity-50" />
              No artwork sketched for P{current.panel_number}
            </div>
          )}

          {/* Optional Remotion-style Aspect Frame Guide Overlay */}
          {frameGuide !== 'none' && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <div
                style={{ aspectRatio: frameGuide === '16:9' ? '16 / 9' : frameGuide === '9:16' ? '9 / 16' : '1 / 1' }}
                className="relative max-w-full max-h-full h-full border-2 border-[var(--mandali-gold)]/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]"
              >
                <span className="absolute top-1.5 left-2 text-[10px] font-mono-time px-1.5 py-0.5 rounded bg-black/75 text-[var(--mandali-gold-ink)]">
                  {frameGuide} SAFE
                </span>
                <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-30">
                  {Array.from({ length: 9 }, (_, idxCell) => (
                    <span key={idxCell} className="border border-white/40" />
                  ))}
                </div>
              </div>
            </div>
          )}

          {showCaptions && (current.action_notes || current.dialogue_snippet || current.sfx_notes) && (
            <div className="absolute bottom-3 left-3 right-3 bg-black/80 backdrop-blur-sm border border-white/10 rounded px-4 py-2.5 text-center space-y-1">
              {(current.action_notes || current.description) && (
                <p className="text-xs text-[#E4E7ED] font-telugu">{current.action_notes || current.description}</p>
              )}
              {(current.dialogue_snippet || current.audio_or_dialogue_cue) && (
                <p className="text-sm font-semibold text-[var(--mandali-gold)] font-telugu">
                  “{current.dialogue_snippet || current.audio_or_dialogue_cue}”
                </p>
              )}
              {current.sfx_notes && (
                <p className="text-[11px] text-[#9AA0AA]">SFX: {current.sfx_notes}</p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Auto-Hiding Floating Liquid Glass Bottom Control Dock */}
      <div
          className={`space-y-2.5 rounded-[20px] px-4 py-3 bg-[#12141a]/88 border border-white/14 backdrop-blur-sm shadow-2xl transition-all duration-300 ${
          dockVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3 pointer-events-none'
        }`}
      >
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {panels.map((p, i) => {
            const thumb = resolvePanelArtworkSrc(project.slug, p);
            const pct = Math.max(8, Math.round(((p.duration_sec || 3) / Math.max(1, totalDuration)) * 100));
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setIdx(i)}
                style={{ minWidth: `${Math.max(86, pct * 3)}px` }}
                className={`h-14 rounded border overflow-hidden relative text-left cursor-pointer transition ${
                  i === idx ? 'border-[var(--mandali-gold)] ring-2 ring-[#D1A75A]/40' : 'border-[var(--border-subtle)] opacity-70 hover:opacity-100'
                }`}
              >
                {thumb ? (
                  <img src={thumb} alt={p.title} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full bg-[#151821]" />
                )}
                <span className="absolute top-1 left-1 px-1 rounded bg-black/75 text-[10px] font-semibold text-[var(--mandali-gold)]">
                  P{p.panel_number}
                </span>
                <span className="absolute bottom-1 right-1 px-1 rounded bg-black/75 text-[9px]">
                  {(p.duration_sec || 3).toFixed(1)}s
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="text-xs text-[#A8AEB9] tabular-nums">
            {playing && current ? `${elapsedInPanel.toFixed(1)}s / ` : ''}
            {(current.duration_sec || 3).toFixed(1)}s panel • {totalDuration.toFixed(1)}s total
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={idx === 0}
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
            >
              <ArrowLeft className="w-4 h-4" /> Prev
            </Button>
            <Button
              size="sm"
              variant="gold"
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {playing ? 'Pause (Space)' : 'Play Animatic'}
            </Button>
            {tapToTime && playing && (
              <Button size="sm" variant="primary" onClick={markCutTap}>
                Mark Cut &amp; Next (Enter)
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              disabled={idx === panels.length - 1}
              onClick={() => setIdx((i) => Math.min(panels.length - 1, i + 1))}
            >
              Next <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
          <div className="text-[11px] text-[#A8AEB9] hidden sm:block">
            Space Play • M Meta • C Captions • ←/→ Step
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
