import React, { useEffect, useRef } from 'react';
import WaveSurfer from 'wavesurfer.js';
import HoverPlugin from 'wavesurfer.js/dist/plugins/hover.esm.js';
import MinimapPlugin from 'wavesurfer.js/dist/plugins/minimap.esm.js';
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.esm.js';
import SpectrogramPlugin from 'wavesurfer.js/dist/plugins/spectrogram.esm.js';
import TimelinePlugin from 'wavesurfer.js/dist/plugins/timeline.esm.js';
import ZoomPlugin from 'wavesurfer.js/dist/plugins/zoom.esm.js';
import { AudioMarkerItem, AudioSectionItem, AudioTrackItem } from '@/lib/types';
import { clearMuseOverride, emitMuseOverride } from '@/lib/studioMuse';
import { formatExactMs, safeParseJsonArray } from './audioUtils';

function makeRegionBadge(text: string, accentColor = '#D1A75A'): HTMLSpanElement {
  const el = document.createElement('span');
  el.textContent = text;
  el.style.display = 'inline-block';
  el.style.whiteSpace = 'nowrap';
  el.style.maxWidth = '130px';
  el.style.overflow = 'hidden';
  el.style.textOverflow = 'ellipsis';
  el.style.fontSize = '10px';
  el.style.lineHeight = '14px';
  el.style.fontFamily = '"Plus Jakarta Sans", "Noto Sans Telugu", sans-serif';
  el.style.padding = '1px 5px';
  el.style.margin = '2px 3px';
  el.style.borderRadius = '3px';
  el.style.background = 'rgba(17, 18, 22, 0.86)';
  el.style.border = `1px solid ${accentColor}`;
  el.style.color = '#F4F1EA';
  el.style.pointerEvents = 'none';
  return el;
}

export interface WaveformHandle {
  playPause: () => void;
  stop: () => void;
  seekToSec: (sec: number) => void;
  skipSec: (deltaSec: number) => void;
  playRange: (startSec: number, endSec: number) => void;
  getCurrentSec: () => number;
}

interface SilenceSlice {
  start_sec: number;
  end_sec: number;
  duration_sec?: number;
}

interface WaveformStageProps {
  projectId: string;
  track: AudioTrackItem;
  markers: AudioMarkerItem[];
  sections: AudioSectionItem[];
  zoom: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  loopSelection: boolean;
  showBeats: boolean;
  showSilences: boolean;
  showSpectrogram: boolean;
  selectedRegion: { startSec: number; endSec: number } | null;
  onReady: (durationMs: number) => void;
  onTimeUpdate: (currentMs: number) => void;
  onPlayState: (playing: boolean) => void;
  onRegionSelected: (startSec: number, endSec: number) => void;
  onZoomChange: (pxPerSec: number) => void;
  onMarkerClick: (markerId: string) => void;
  onHandleReady: (handle: WaveformHandle | null) => void;
}

export const WaveformStage: React.FC<WaveformStageProps> = ({
  projectId,
  track,
  markers,
  sections,
  zoom,
  playbackRate,
  volume,
  muted,
  loopSelection,
  showBeats,
  showSilences,
  showSpectrogram,
  selectedRegion,
  onReady,
  onTimeUpdate,
  onPlayState,
  onRegionSelected,
  onZoomChange,
  onMarkerClick,
  onHandleReady,
}) => {
  const waveRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);
  const spectroRef = useRef<HTMLDivElement | null>(null);

  const wsRef = useRef<WaveSurfer | null>(null);
  const regionsRef = useRef<RegionsPlugin | null>(null);
  const spectroPluginRef = useRef<SpectrogramPlugin | null>(null);
  const isReadyRef = useRef(false);
  const loopSelectionRef = useRef(loopSelection);
  const playRangeEndRef = useRef<number | null>(null);

  const callbacksRef = useRef({
    onReady,
    onTimeUpdate,
    onPlayState,
    onRegionSelected,
    onZoomChange,
    onMarkerClick,
    onHandleReady,
  });
  callbacksRef.current = {
    onReady,
    onTimeUpdate,
    onPlayState,
    onRegionSelected,
    onZoomChange,
    onMarkerClick,
    onHandleReady,
  };

  useEffect(() => {
    loopSelectionRef.current = loopSelection;
  }, [loopSelection]);

  // Mount & destroy WaveSurfer cleanly on track switch (StrictMode-safe)
  useEffect(() => {
    const waveEl = waveRef.current;
    const timelineEl = timelineRef.current;
    const minimapEl = minimapRef.current;
    if (!waveEl || !timelineEl || !minimapEl) return;

    waveEl.innerHTML = '';
    timelineEl.innerHTML = '';
    minimapEl.innerHTML = '';
    isReadyRef.current = false;
    playRangeEndRef.current = null;

    const regions = RegionsPlugin.create();
    regionsRef.current = regions;

    const rootStyles = getComputedStyle(document.documentElement);
    const tokGold = rootStyles.getPropertyValue('--mandali-gold').trim() || '#D8B064';
    const tokRed = rootStyles.getPropertyValue('--mithra-red').trim() || '#A61C24';
    const tokText = rootStyles.getPropertyValue('--text-primary').trim() || '#F5F3EE';
    const tokMuted = rootStyles.getPropertyValue('--text-muted').trim() || '#7A8191';
    const tokModal = rootStyles.getPropertyValue('--lg-modal-bg').trim() || '#16181F';
    const tokWaveIdle = rootStyles.getPropertyValue('--border-strong').trim() || 'rgba(255,255,255,0.22)';

    const plugins = [
      regions,
      TimelinePlugin.create({
        container: timelineEl,
        height: 22,
        style: {
          color: tokMuted,
          fontSize: '10px',
          fontFamily: '"JetBrains Mono", monospace',
        },
        formatTimeCallback: (secs: number) => {
          const m = Math.floor(secs / 60);
          const s = Math.floor(secs % 60);
          return `${m}:${String(s).padStart(2, '0')}`;
        },
      }),
      MinimapPlugin.create({
        container: minimapEl,
        height: 28,
        waveColor: tokWaveIdle,
        progressColor: tokRed,
        overlayColor: 'rgba(216, 176, 100, 0.20)',
      }),
      HoverPlugin.create({
        lineColor: tokGold,
        lineWidth: 1,
        labelBackground: tokModal,
        labelColor: tokText,
        labelSize: 10,
        formatTimeCallback: (secs: number) => formatExactMs(secs * 1000),
      }),
      ZoomPlugin.create({
        scale: 0.25,
        maxZoom: 320,
        deltaThreshold: 5,
      }),
    ];

    const parsedPeaks = safeParseJsonArray<number>(track.peaks_json);
    const hasPrecomputedPeaks = parsedPeaks.length > 0 && (track.duration_sec || track.duration_ms / 1000) > 0;
    const streamUrl = `/api/audio/${encodeURIComponent(projectId)}/tracks/${encodeURIComponent(track.id)}/stream`;

    const ws = WaveSurfer.create({
      container: waveEl,
      waveColor: tokWaveIdle,
      progressColor: tokGold,
      cursorColor: tokText,
      cursorWidth: 2,
      height: 156,
      minPxPerSec: zoom,
      barWidth: 2.5,
      barGap: 1.5,
      barRadius: 3,
      dragToSeek: true,
      url: streamUrl,
      ...(hasPrecomputedPeaks
        ? {
            peaks: [parsedPeaks],
            duration: track.duration_sec || track.duration_ms / 1000,
          }
        : {}),
      plugins,
    });

    wsRef.current = ws;

    const disableDragSelection = regions.enableDragSelection({
      color: 'rgba(209, 167, 90, 0.18)',
    });

    ws.on('ready', () => {
      isReadyRef.current = true;
      const durMs = Math.round((ws.getDuration() || 0) * 1000);
      ws.setPlaybackRate(playbackRate);
      ws.setVolume(muted ? 0 : volume);
      callbacksRef.current.onReady(durMs);
    });

    ws.on('timeupdate', (sec) => {
      const ms = Math.round(sec * 1000);
      callbacksRef.current.onTimeUpdate(ms);
      if (playRangeEndRef.current !== null && sec >= playRangeEndRef.current) {
        if (loopSelectionRef.current) {
          const sel = regions.getRegions().find((r) => r.id === '__selection__');
          if (sel) {
            ws.setTime(sel.start);
            return;
          }
        }
        playRangeEndRef.current = null;
        ws.pause();
      }
    });

    ws.on('play', () => {
      emitMuseOverride('voice', undefined, 'VOICE • PLAYING');
      callbacksRef.current.onPlayState(true);
    });
    ws.on('pause', () => {
      clearMuseOverride('voice');
      callbacksRef.current.onPlayState(false);
    });
    ws.on('finish', () => {
      playRangeEndRef.current = null;
      clearMuseOverride('voice');
      callbacksRef.current.onPlayState(false);
    });
    ws.on('zoom', (pxPerSec) => {
      callbacksRef.current.onZoomChange(Math.round(pxPerSec));
    });

    regions.on('region-created', (reg: Region) => {
      // Only treat user-created regions (those without a known studio prefix) as the active selection
      if (
        reg.id.startsWith('mk-') ||
        reg.id.startsWith('sec-') ||
        reg.id.startsWith('beat-') ||
        reg.id.startsWith('sil-') ||
        reg.id === '__selection__'
      ) {
        return;
      }
      // Replace any previous active selection region
      regions.getRegions().forEach((existing) => {
        if (existing !== reg && existing.id === '__selection__') {
          existing.remove();
        }
      });
      // Re-tag region id cleanly via selection callback (re-drawn on sync)
      const s = Math.max(0, Number(reg.start.toFixed(3)));
      const e = Math.max(s + 0.05, Number(reg.end.toFixed(3)));
      reg.remove();
      callbacksRef.current.onRegionSelected(s, e);
    });

    regions.on('region-updated', (reg: Region) => {
      if (reg.id === '__selection__') {
        const s = Math.max(0, Number(reg.start.toFixed(3)));
        const e = Math.max(s + 0.05, Number(reg.end.toFixed(3)));
        callbacksRef.current.onRegionSelected(s, e);
      }
    });

    regions.on('region-clicked', (reg: Region, e: MouseEvent) => {
      e.stopPropagation();
      ws.setTime(reg.start);
      if (reg.id.startsWith('mk-')) {
        callbacksRef.current.onMarkerClick(reg.id.slice(3));
      }
    });

    regions.on('region-out', (reg: Region) => {
      if (reg.id === '__selection__' && loopSelectionRef.current && ws.isPlaying()) {
        ws.setTime(reg.start);
      }
    });

    callbacksRef.current.onHandleReady({
      playPause: () => {
        playRangeEndRef.current = null;
        ws.playPause();
      },
      stop: () => {
        playRangeEndRef.current = null;
        ws.pause();
        ws.setTime(0);
      },
      seekToSec: (sec: number) => {
        const dur = ws.getDuration() || 0;
        const target = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec);
        ws.setTime(target);
      },
      skipSec: (deltaSec: number) => {
        const dur = ws.getDuration() || 0;
        const cur = ws.getCurrentTime() || 0;
        const next = Math.max(0, dur > 0 ? Math.min(dur, cur + deltaSec) : cur + deltaSec);
        ws.setTime(next);
      },
      playRange: (startSec: number, endSec: number) => {
        const safeStart = Math.max(0, startSec);
        playRangeEndRef.current = endSec > safeStart ? endSec : null;
        ws.setTime(safeStart);
        ws.play();
      },
      getCurrentSec: () => ws.getCurrentTime() || 0,
    });

    return () => {
      clearMuseOverride('voice');
      callbacksRef.current.onHandleReady(null);
      disableDragSelection();
      if (spectroPluginRef.current) {
        try {
          spectroPluginRef.current.destroy();
        } catch {
          // ignore
        }
        spectroPluginRef.current = null;
      }
      ws.destroy();
      wsRef.current = null;
      regionsRef.current = null;
      waveEl.innerHTML = '';
      timelineEl.innerHTML = '';
      minimapEl.innerHTML = '';
    };
  }, [projectId, track.id]);

  // Sync zoom, playbackRate, volume
  useEffect(() => {
    if (!wsRef.current || !isReadyRef.current) return;
    try {
      wsRef.current.zoom(zoom);
    } catch {
      // ignore if audio still decoding
    }
  }, [zoom]);

  useEffect(() => {
    if (!wsRef.current) return;
    wsRef.current.setPlaybackRate(playbackRate);
  }, [playbackRate]);

  useEffect(() => {
    if (!wsRef.current) return;
    wsRef.current.setVolume(muted ? 0 : volume);
  }, [volume, muted]);

  // Optional Spectrogram toggle without destroying main WaveSurfer
  useEffect(() => {
    const ws = wsRef.current;
    const container = spectroRef.current;
    if (!ws || !container) return;

    if (spectroPluginRef.current) {
      try {
        spectroPluginRef.current.destroy();
      } catch {
        // ignore
      }
      spectroPluginRef.current = null;
      container.innerHTML = '';
    }

    if (showSpectrogram) {
      try {
        const sp = SpectrogramPlugin.create({
          container,
          height: 96,
          labels: true,
          labelsBackground: 'rgba(17, 18, 22, 0.75)',
          labelsColor: '#D1A75A',
          labelsHzColor: '#A1A1AA',
        });
        spectroPluginRef.current = sp;
        ws.registerPlugin(sp);
      } catch {
        // ignore if unsupported format before decode
      }
    }
  }, [showSpectrogram, track.id]);

  // Sync Markers, Sections, Selection, Optional Beats & Silences to RegionsPlugin
  useEffect(() => {
    const regPlugin = regionsRef.current;
    if (!regPlugin) return;
    regPlugin.clearRegions();

    // 1. Persisted Sections
    sections.forEach((sec) => {
      regPlugin.addRegion({
        id: `sec-${sec.id}`,
        start: sec.start_ms / 1000,
        end: sec.end_ms / 1000,
        content: sec.title,
        color: `${sec.color}26`,
        drag: false,
        resize: false,
      });
    });

    // 2. Optional Silence Overlays
    if (showSilences) {
      const silences = safeParseJsonArray<SilenceSlice>(track.silences_json);
      silences.slice(0, 120).forEach((s, idx) => {
        if (s.end_sec > s.start_sec) {
          regPlugin.addRegion({
            id: `sil-${idx}`,
            start: s.start_sec,
            end: s.end_sec,
            content: 'silence',
            color: 'rgba(148, 163, 184, 0.14)',
            drag: false,
            resize: false,
          });
        }
      });
    }

    // 3. Optional Beat / Onset Grid
    if (showBeats) {
      const beats = safeParseJsonArray<number>(track.beats_json);
      beats.slice(0, 200).forEach((sec, idx) => {
        regPlugin.addRegion({
          id: `beat-${idx}`,
          start: sec,
          color: 'rgba(56, 189, 248, 0.55)',
          drag: false,
          resize: false,
        });
      });
    }

    // 4. Persisted Markers (point markers omit end; range/dialogue_lock markers use end_ms)
    markers.forEach((m) => {
      const startSec = (m.timestamp_ms || 0) / 1000;
      const isRange = m.kind === 'section' && m.end_ms !== null && m.end_ms > m.timestamp_ms;
      const badgeColor = m.color || '#D1A75A';
      regPlugin.addRegion({
        id: `mk-${m.id}`,
        start: startSec,
        ...(isRange ? { end: (m.end_ms as number) / 1000 } : {}),
        content: makeRegionBadge(m.title, badgeColor),
        color: isRange ? `${badgeColor}2e` : badgeColor,
        drag: false,
        resize: false,
      });
    });

    // 5. Active Working Selection Region
    if (selectedRegion && selectedRegion.endSec > selectedRegion.startSec) {
      regPlugin.addRegion({
        id: '__selection__',
        start: selectedRegion.startSec,
        end: selectedRegion.endSec,
        content: 'Selected Range',
        color: 'rgba(209, 167, 90, 0.24)',
        drag: true,
        resize: true,
      });
    }
  }, [markers, sections, showBeats, showSilences, selectedRegion, track.id, track.silences_json, track.beats_json]);

  return (
    <div className="space-y-1.5">
      <div
        ref={minimapRef}
        className="w-full overflow-hidden rounded-[5px] border border-[var(--border-subtle)] bg-[#0E1015] px-1 py-0.5"
      />
      <div className="overflow-hidden rounded-[6px] border border-[var(--border-subtle)] bg-[#101218] p-2">
        <div ref={timelineRef} className="mb-1 border-b border-[var(--border-subtle)]/70 pb-1" />
        <div ref={waveRef} data-testid="wavesurfer-canvas-host" className="w-full" />
        <div
          ref={spectroRef}
          className={showSpectrogram ? 'mt-2 border-t border-[var(--border-subtle)] pt-2' : 'hidden'}
        />
      </div>
    </div>
  );
};
