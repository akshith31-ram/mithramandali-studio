import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js';
import TimelinePlugin from 'wavesurfer.js/dist/plugins/timeline.esm.js';
import {
  AudioWaveform,
  ChevronLeft,
  ChevronRight,
  Film,
  Flag,
  Layers,
  Magnet,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  SkipBack,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';
import detectBeatsLib from '@audio/beat-detect';
import {
  analyzeAudioBufferBeats,
  BeatSensitivity,
  DetectedBeatMarker,
} from '@/lib/beatDetector';
import {
  CLIP_STATUS_META,
  EditClipStatus,
  EditMarker,
  EditMarkerType,
  EditTimelineClip,
  EditTrack,
  editMediaUrl,
  editStudioApi,
  formatTcFrames,
  MARKER_TYPE_META,
} from '@/lib/editStudioApi';

const TRACK_ORDER: Array<{ id: EditTrack; label: string; sub: string; accent: string }> = [
  { id: 'V1', label: 'V1', sub: 'Video / Shots', accent: '#C41E3A' },
  { id: 'V2', label: 'V2', sub: 'VFX / Overlay', accent: '#D4AF37' },
  { id: 'A1', label: 'A1', sub: 'BGM / Score', accent: '#38BDF8' },
  { id: 'A2', label: 'A2', sub: 'VO / SFX', accent: '#34D399' },
];

const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;
const MARKER_TYPES: EditMarkerType[] = ['drop', 'drum', 'barrage', 'title', 'cut', 'beat', 'note'];
const CLIP_STATUSES: EditClipStatus[] = ['planned', 'lookdev', 'blocked', 'rendered', 'ae_comp', 'locked'];
const TOOL_PRESETS = ['Blender 12fps', 'AE 24fps', 'AI Lip-Sync', 'UE5', 'Live Action', 'SFX'];

interface Props {
  projectId: string;
  fps: number;
  markers: EditMarker[];
  clips: EditTimelineClip[];
  sceneDetectAvailable: boolean;
  onRefresh: () => Promise<void>;
  externalJump?: { sec: number; clipId?: string; nonce: number } | null;
}

function isImagePath(p: string): boolean {
  return /\.(png|jpe?g|webp)$/i.test(p || '');
}

function isVideoPath(p: string): boolean {
  return /\.(mp4|mov|webm)$/i.test(p || '');
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const EditTimelineStudio: React.FC<Props> = ({
  projectId,
  fps,
  markers,
  clips,
  sceneDetectAvailable,
  onRefresh,
  externalJump,
}) => {
  const safeFps = fps > 0 ? fps : 24;

  // Transport & Timeline State
  const [playheadSec, setPlayheadSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [shuttleRate, setShuttleRate] = useState(1);
  const [stepped12Fps, setStepped12Fps] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [pxPerSec, setPxPerSec] = useState(48);
  const [mutedTracks, setMutedTracks] = useState<Partial<Record<EditTrack, boolean>>>({});

  // Selection
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [editingMarkerId, setEditingMarkerId] = useState<string | null>(null);

  // Audio / Wavesurfer
  const [audioFileName, setAudioFileName] = useState('');
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [decodedBuffer, setDecodedBuffer] = useState<AudioBuffer | null>(null);
  const [beatSensitivity, setBeatSensitivity] = useState<BeatSensitivity>('major');
  const [detectingBeats, setDetectingBeats] = useState(false);
  const [detectedBpm, setDetectedBpm] = useState<number>(0);
  const [pendingBeats, setPendingBeats] = useState<DetectedBeatMarker[] | null>(null);
  const [audioObjUrl, setAudioObjUrl] = useState<string | null>(null);

  // Reference scene detect
  const [detectingScenes, setDetectingScenes] = useState(false);

  // Local optimistic clip drag/trim preview
  const [dragPreview, setDragPreview] = useState<{
    id: string;
    start_sec: number;
    duration_sec: number;
  } | null>(null);

  // Refs
  const waveContainerRef = useRef<HTMLDivElement | null>(null);
  const waveSurferRef = useRef<WaveSurfer | null>(null);
  const regionsPluginRef = useRef<ReturnType<typeof RegionsPlugin.create> | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const sceneInputRef = useRef<HTMLInputElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number>(0);
  const last12StepRef = useRef<number>(0);
  const markersRef = useRef<EditMarker[]>(markers);
  useEffect(() => {
    markersRef.current = markers;
  }, [markers]);

  // Inspector drafts synced with selected clip
  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) || null,
    [clips, selectedClipId]
  );
  const [clipDraft, setClipDraft] = useState<Partial<EditTimelineClip>>({});

  useEffect(() => {
    if (!selectedClip) {
      setClipDraft({});
      return;
    }
    setClipDraft({
      label: selectedClip.label,
      shot_code: selectedClip.shot_code,
      track: selectedClip.track,
      start_sec: selectedClip.start_sec,
      duration_sec: selectedClip.duration_sec,
      speed: selectedClip.speed,
      fps_mode: selectedClip.fps_mode,
      tool_tag: selectedClip.tool_tag,
      camera_spec: selectedClip.camera_spec,
      fx_notes: selectedClip.fx_notes,
      status: selectedClip.status,
      source_path: selectedClip.source_path,
      color: selectedClip.color,
    });
  }, [selectedClip?.id, selectedClip?.updated_at]);

  // Keep selected clip valid
  useEffect(() => {
    if (clips.length === 0) {
      setSelectedClipId(null);
    } else if (!selectedClipId || !clips.some((c) => c.id === selectedClipId)) {
      const firstV1 = clips.find((c) => c.track === 'V1') || clips[0];
      setSelectedClipId(firstV1.id);
    }
  }, [clips, selectedClipId]);

  // Respond to Master Blueprint jump clicks
  useEffect(() => {
    if (!externalJump) return;
    setPlayheadSec(Math.max(0, externalJump.sec));
    if (externalJump.clipId) setSelectedClipId(externalJump.clipId);
    const ws = waveSurferRef.current;
    if (ws && audioDurationSec > 0) {
      ws.setTime(clamp(externalJump.sec, 0, audioDurationSec));
    }
    if (timelineScrollRef.current) {
      timelineScrollRef.current.scrollTo({
        left: Math.max(0, externalJump.sec * pxPerSec - 120),
        behavior: 'smooth',
      });
    }
  }, [externalJump?.nonce]);

  // Total timeline span (auto-fits clips, markers, audio, minimum 60s)
  const timelineDurationSec = useMemo(() => {
    let maxEnd = 60;
    if (audioDurationSec > maxEnd) maxEnd = audioDurationSec;
    for (const m of markers) {
      if (m.timecode_sec + 5 > maxEnd) maxEnd = m.timecode_sec + 5;
    }
    for (const c of clips) {
      const end = c.start_sec + c.duration_sec + 5;
      if (end > maxEnd) maxEnd = end;
    }
    return Math.ceil(maxEnd);
  }, [audioDurationSec, markers, clips]);

  // Active clips under playhead
  const activeV1Clip = useMemo(() => {
    if (mutedTracks.V1) return null;
    return (
      clips.find(
        (c) =>
          c.track === 'V1' &&
          playheadSec >= c.start_sec &&
          playheadSec < c.start_sec + c.duration_sec
      ) || null
    );
  }, [clips, playheadSec, mutedTracks.V1]);

  const activeV2Clip = useMemo(() => {
    if (mutedTracks.V2) return null;
    return (
      clips.find(
        (c) =>
          c.track === 'V2' &&
          playheadSec >= c.start_sec &&
          playheadSec < c.start_sec + c.duration_sec
      ) || null
    );
  }, [clips, playheadSec, mutedTracks.V2]);

  const nearbyMarker = useMemo(
    () => markers.find((m) => Math.abs(m.timecode_sec - playheadSec) <= 0.14) || null,
    [markers, playheadSec]
  );

  // Sync V1 preview <video> element to playhead
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeV1Clip || !isVideoPath(activeV1Clip.source_path)) return;
    const localTime = Math.max(
      0,
      (playheadSec - activeV1Clip.start_sec) * (activeV1Clip.speed || 1) +
        (activeV1Clip.trim_in_sec || 0)
    );
    if (Math.abs(vid.currentTime - localTime) > (isPlaying ? 0.18 : 0.04)) {
      try {
        vid.currentTime = localTime;
      } catch {
        // video not yet seekable
      }
    }
    vid.playbackRate = clamp(activeV1Clip.speed || 1, 0.25, 4);
    if (isPlaying && shuttleRate > 0) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [activeV1Clip?.id, activeV1Clip?.source_path, playheadSec, isPlaying, shuttleRate]);

  // Transport playback loop
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (waveSurferRef.current?.isPlaying()) waveSurferRef.current.pause();
      return;
    }

    const ws = waveSurferRef.current;
    if (ws && audioDurationSec > 0 && !mutedTracks.A1 && shuttleRate === 1) {
      ws.setTime(clamp(playheadSec, 0, audioDurationSec));
      void ws.play().catch(() => {});
    }

    lastFrameTsRef.current = performance.now();
    last12StepRef.current = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastFrameTsRef.current) / 1000;
      lastFrameTsRef.current = now;

      if (stepped12Fps) {
        if (now - last12StepRef.current < 1000 / 12) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        const stepDt = (now - last12StepRef.current) / 1000;
        last12StepRef.current = now;
        setPlayheadSec((prev) => {
          const next = clamp(prev + stepDt * shuttleRate, 0, timelineDurationSec);
          if (next >= timelineDurationSec || (shuttleRate < 0 && next <= 0)) {
            setIsPlaying(false);
          }
          return next;
        });
      } else {
        setPlayheadSec((prev) => {
          const next = clamp(prev + dt * shuttleRate, 0, timelineDurationSec);
          if (next >= timelineDurationSec || (shuttleRate < 0 && next <= 0)) {
            setIsPlaying(false);
          }
          return next;
        });
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, shuttleRate, stepped12Fps, timelineDurationSec, mutedTracks.A1, audioDurationSec]);

  // Mount & configure WaveSurfer when audioObjUrl changes
  useEffect(() => {
    if (!audioObjUrl || !waveContainerRef.current) return;

    const regions = RegionsPlugin.create();
    const timeline = TimelinePlugin.create({
      height: 18,
      timeInterval: 5,
      primaryLabelInterval: 10,
      style: {
        fontSize: '10px',
        color: '#94A3B8',
        fontFamily: 'JetBrains Mono, monospace',
      },
    });

    const ws = WaveSurfer.create({
      container: waveContainerRef.current,
      height: 84,
      waveColor: 'rgba(196, 30, 58, 0.55)',
      progressColor: '#D4AF37',
      cursorColor: '#F5F2EB',
      cursorWidth: 2,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      minPxPerSec: pxPerSec,
      plugins: [regions, timeline],
    });

    waveSurferRef.current = ws;
    regionsPluginRef.current = regions;

    ws.on('ready', (dur) => {
      setAudioDurationSec(dur);
    });
    ws.on('interaction', (newTime) => {
      setPlayheadSec(newTime);
    });
    ws.on('audioprocess', (t) => {
      if (ws.isPlaying()) setPlayheadSec(t);
    });
    regions.on('region-clicked', (region, e) => {
      e.stopPropagation();
      const found = markersRef.current.find((m) => m.id === region.id);
      if (found) {
        setPlayheadSec(found.timecode_sec);
        setEditingMarkerId(found.id);
      }
    });

    void ws.load(audioObjUrl);

    return () => {
      ws.destroy();
      waveSurferRef.current = null;
      regionsPluginRef.current = null;
    };
  }, [audioObjUrl]);

  // Sync WaveSurfer zoom when pxPerSec changes
  useEffect(() => {
    if (waveSurferRef.current && audioDurationSec > 0) {
      try {
        waveSurferRef.current.zoom(pxPerSec);
      } catch {
        // ignore if unready
      }
    }
  }, [pxPerSec, audioDurationSec]);

  // Sync WaveSurfer muted state with A1 mute button
  useEffect(() => {
    if (waveSurferRef.current) {
      waveSurferRef.current.setMuted(Boolean(mutedTracks.A1));
    }
  }, [mutedTracks.A1]);

  // Sync SQLite markers onto WaveSurfer RegionsPlugin
  useEffect(() => {
    const regions = regionsPluginRef.current;
    if (!regions) return;
    try {
      regions.clearRegions();
      for (const m of markers) {
        regions.addRegion({
          id: m.id,
          start: m.timecode_sec,
          end: m.timecode_sec,
          content: m.label,
          color: m.color || '#E11D2E',
          drag: false,
          resize: false,
        });
      }
    } catch {
      // ignore region rebuild timing issues
    }
  }, [markers, audioDurationSec]);

  // Cleanup object URL on unmount
  useEffect(() => {
    return () => {
      if (audioObjUrl) URL.revokeObjectURL(audioObjUrl);
    };
  }, [audioObjUrl]);

  // Load local audio file & decode AudioBuffer for offline beat detection
  const handleAudioPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (audioObjUrl) URL.revokeObjectURL(audioObjUrl);
    const url = URL.createObjectURL(file);
    setAudioFileName(file.name);
    setAudioObjUrl(url);
    setPendingBeats(null);
    setDetectedBpm(0);

    try {
      const arr = await file.arrayBuffer();
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arr);
      setDecodedBuffer(decoded);
      setAudioDurationSec(decoded.duration);
      await ctx.close();
      toast.success(`Loaded "${file.name}" (${decoded.duration.toFixed(1)}s)`);
    } catch {
      toast.error('Waveform loaded, but browser could not decode audio buffer for beat detection.');
    }
  };

  // Run 100% offline beat & drop detection (beatDetector.ts + @audio/beat-detect BPM cross-check)
  const handleAutoDetectBeats = async (mode: BeatSensitivity = beatSensitivity) => {
    if (!decodedBuffer) {
      toast.error('Load a local .mp3 or .wav BGM track first.');
      return;
    }
    setDetectingBeats(true);
    try {
      const res = await analyzeAudioBufferBeats(decodedBuffer, mode);
      let refinedBpm = res.bpm;
      try {
        // Cross-check BPM using @audio/beat-detect on first 45s mono slice
        const maxSamples = Math.min(decodedBuffer.length, Math.floor(decodedBuffer.sampleRate * 45));
        const slice = decodedBuffer.getChannelData(0).slice(0, maxSamples);
        const libRes = detectBeatsLib(slice, {
          fs: decodedBuffer.sampleRate,
          minBpm: 65,
          maxBpm: 190,
        });
        if (libRes && Number.isFinite(libRes.bpm) && libRes.confidence >= 0.25) {
          refinedBpm = Math.round(libRes.bpm);
        }
      } catch {
        // fallback cleanly to energy-flux BPM
      }
      setDetectedBpm(refinedBpm);
      setPendingBeats(res.beats);
      toast.success(
        `Detected ${res.beats.length} ${mode === 'major' ? 'major drop' : 'drum/beat'} marker(s)${refinedBpm ? ` • ~${refinedBpm} BPM` : ''}`
      );
    } catch {
      toast.error('Offline beat detection failed on this audio file.');
    } finally {
      setDetectingBeats(false);
    }
  };

  const handleSaveDetectedBeats = async () => {
    if (!pendingBeats || pendingBeats.length === 0) return;
    try {
      await editStudioApi.batchMarkers(
        projectId,
        pendingBeats.map((b) => ({
          timecode_sec: b.timecode_sec,
          label: b.label,
          marker_type: b.marker_type,
          color: b.color,
          notes: detectedBpm ? `Auto-detected (~${detectedBpm} BPM)` : 'Auto-detected',
        })),
        ['drop', 'drum']
      );
      setPendingBeats(null);
      await onRefresh();
      toast.success(`Saved ${pendingBeats.length} beat marker(s) to timeline.`);
    } catch {
      toast.error('Failed to save detected markers.');
    }
  };

  // Actions
  const handleDropMarker = useCallback(async () => {
    const tc = Math.round(playheadSec * 1000) / 1000;
    try {
      const created = await editStudioApi.createMarker(projectId, {
        timecode_sec: tc,
        label: `M @ ${formatTcFrames(tc, safeFps)}`,
        marker_type: 'drop',
        color: MARKER_TYPE_META.drop.color,
      });
      await onRefresh();
      setEditingMarkerId(created.id);
      toast.success(`Marker dropped at ${formatTcFrames(tc, safeFps)}`);
    } catch {
      toast.error('Could not add marker.');
    }
  }, [playheadSec, projectId, safeFps, onRefresh]);

  const handleAddClip = async (track: EditTrack) => {
    const trackMeta = TRACK_ORDER.find((t) => t.id === track)!;
    const count = clips.filter((c) => c.track === track).length + 1;
    try {
      const created = await editStudioApi.createClip(projectId, {
        track,
        label: `${track} Clip ${count}`,
        shot_code: track.startsWith('V') ? `${track}-${count}` : '',
        start_sec: Math.round(playheadSec * 100) / 100,
        duration_sec: 2.0,
        color: trackMeta.accent,
        fps_mode: '24fps',
        status: 'planned',
      });
      await onRefresh();
      setSelectedClipId(created.id);
    } catch {
      toast.error('Could not create clip.');
    }
  };

  const handleSplitSelected = useCallback(async () => {
    if (!selectedClip) return;
    const start = selectedClip.start_sec;
    const end = start + selectedClip.duration_sec;
    if (playheadSec <= start + 0.08 || playheadSec >= end - 0.08) {
      toast.error('Move playhead inside the selected clip to split.');
      return;
    }
    const leftDur = Math.round((playheadSec - start) * 1000) / 1000;
    const rightDur = Math.round((end - playheadSec) * 1000) / 1000;
    try {
      await editStudioApi.patchClip(selectedClip.id, { duration_sec: leftDur });
      await editStudioApi.createClip(projectId, {
        track: selectedClip.track,
        label: `${selectedClip.label} (B)`,
        shot_code: selectedClip.shot_code ? `${selectedClip.shot_code}B` : '',
        source_path: selectedClip.source_path,
        media_type: selectedClip.media_type,
        start_sec: Math.round(playheadSec * 1000) / 1000,
        duration_sec: rightDur,
        trim_in_sec: selectedClip.trim_in_sec + leftDur * (selectedClip.speed || 1),
        speed: selectedClip.speed,
        fps_mode: selectedClip.fps_mode,
        tool_tag: selectedClip.tool_tag,
        camera_spec: selectedClip.camera_spec,
        fx_notes: selectedClip.fx_notes,
        status: selectedClip.status,
        color: selectedClip.color,
      });
      await onRefresh();
      toast.success('Split clip at playhead.');
    } catch {
      toast.error('Failed to split clip.');
    }
  }, [selectedClip, playheadSec, projectId, onRefresh]);

  const handleDeleteSelected = useCallback(async () => {
    if (!selectedClip) return;
    try {
      await editStudioApi.deleteClip(selectedClip.id);
      setSelectedClipId(null);
      await onRefresh();
      toast.success('Removed clip.');
    } catch {
      toast.error('Failed to delete clip.');
    }
  }, [selectedClip, onRefresh]);

  // Reference Video Scene Cut Detection (PySceneDetect)
  const handleSceneDetectPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDetectingScenes(true);
    try {
      const cuts = await editStudioApi.detectScenes(projectId, file);
      if (cuts === null) {
        toast.info('Scene cut detection is Desktop-only (requires local PySceneDetect).');
        return;
      }
      if (cuts.length === 0) {
        toast.info('No distinct scene cuts detected.');
        return;
      }
      await editStudioApi.batchMarkers(
        projectId,
        cuts.slice(0, 80).map((c) => ({
          timecode_sec: c.start_sec,
          label: `Cut ${c.index}`,
          marker_type: 'cut',
          color: MARKER_TYPE_META.cut.color,
          notes: `Ref cut (${c.duration_sec.toFixed(2)}s)`,
        }))
      );
      await editStudioApi.batchClips(
        projectId,
        cuts.slice(0, 40).map((c) => ({
          track: 'V1',
          label: `Ref Shot ${c.index}`,
          shot_code: `REF-${c.index}`,
          start_sec: c.start_sec,
          duration_sec: Math.max(0.2, c.duration_sec),
          tool_tag: 'Ref Edit',
          fps_mode: `${safeFps}fps`,
          status: 'planned',
          color: '#A78BFA',
        }))
      );
      await onRefresh();
      toast.success(`Imported ${cuts.length} reference cut(s) & shot blocks.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Scene detect failed.');
    } finally {
      setDetectingScenes(false);
    }
  };

  // Magnetic snap helper
  const snapTime = useCallback(
    (rawSec: number, excludeClipId: string): number => {
      const clamped = Math.max(0, rawSec);
      if (!snapEnabled) return Math.round(clamped * 100) / 100;
      const threshold = 0.22;
      let best = clamped;
      let bestDist = threshold;
      for (const m of markers) {
        const d = Math.abs(m.timecode_sec - clamped);
        if (d < bestDist) {
          bestDist = d;
          best = m.timecode_sec;
        }
      }
      for (const c of clips) {
        if (c.id === excludeClipId) continue;
        for (const edge of [c.start_sec, c.start_sec + c.duration_sec]) {
          const d = Math.abs(edge - clamped);
          if (d < bestDist) {
            bestDist = d;
            best = edge;
          }
        }
      }
      const dPlayhead = Math.abs(playheadSec - clamped);
      if (dPlayhead < bestDist) best = playheadSec;
      return Math.round(best * 1000) / 1000;
    },
    [snapEnabled, markers, clips, playheadSec]
  );

  // Pointer drag/trim handler for clips
  const startClipPointerOp = (
    e: React.PointerEvent,
    clip: EditTimelineClip,
    mode: 'move' | 'trim-left' | 'trim-right'
  ) => {
    e.stopPropagation();
    setSelectedClipId(clip.id);
    const startX = e.clientX;
    const origStart = clip.start_sec;
    const origDur = clip.duration_sec;
    let latestStart = origStart;
    let latestDur = origDur;

    const onMove = (ev: PointerEvent) => {
      const deltaSec = (ev.clientX - startX) / pxPerSec;
      if (mode === 'move') {
        latestStart = snapTime(origStart + deltaSec, clip.id);
        latestDur = origDur;
      } else if (mode === 'trim-left') {
        const maxStart = origStart + origDur - 0.15;
        latestStart = clamp(snapTime(origStart + deltaSec, clip.id), 0, maxStart);
        latestDur = Math.max(0.15, origStart + origDur - latestStart);
      } else {
        const snappedEnd = snapTime(origStart + origDur + deltaSec, clip.id);
        latestStart = origStart;
        latestDur = Math.max(0.15, snappedEnd - origStart);
      }
      setDragPreview({ id: clip.id, start_sec: latestStart, duration_sec: latestDur });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragPreview(null);
      if (
        Math.abs(latestStart - origStart) > 0.01 ||
        Math.abs(latestDur - origDur) > 0.01
      ) {
        void editStudioApi
          .patchClip(clip.id, {
            start_sec: Math.round(latestStart * 1000) / 1000,
            duration_sec: Math.round(latestDur * 1000) / 1000,
          })
          .then(() => onRefresh())
          .catch(() => toast.error('Failed to update clip timing.'));
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Global keyboard shortcuts when not typing in input/textarea
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setShuttleRate(1);
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setPlayheadSec((p) => Math.max(0, p - 1 / safeFps));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setPlayheadSec((p) => Math.min(timelineDurationSec, p + 1 / safeFps));
      } else if (e.key === 'j' || e.key === 'J') {
        setShuttleRate((r) => (r === -1 ? -2 : -1));
        setIsPlaying(true);
      } else if (e.key === 'k' || e.key === 'K') {
        setIsPlaying(false);
        setShuttleRate(1);
      } else if (e.key === 'l' || e.key === 'L') {
        setShuttleRate((r) => (r === 1 ? 2 : 1));
        setIsPlaying(true);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        void handleDropMarker();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        void handleSplitSelected();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClipId) {
          e.preventDefault();
          void handleDeleteSelected();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [safeFps, timelineDurationSec, handleDropMarker, handleSplitSelected, handleDeleteSelected, selectedClipId]);

  // Save clip inspector field
  const saveClipPatch = async (patch: Partial<EditTimelineClip>) => {
    if (!selectedClip) return;
    try {
      await editStudioApi.patchClip(selectedClip.id, patch);
      await onRefresh();
    } catch {
      toast.error('Failed to save clip update.');
    }
  };

  // Ruler tick marks (every 5s or 1s based on zoom)
  const rulerTicks = useMemo(() => {
    const step = pxPerSec >= 90 ? 1 : pxPerSec >= 40 ? 2 : 5;
    const ticks: number[] = [];
    for (let t = 0; t <= timelineDurationSec; t += step) ticks.push(t);
    return ticks;
  }, [timelineDurationSec, pxPerSec]);

  const editingMarker = useMemo(
    () => markers.find((m) => m.id === editingMarkerId) || null,
    [markers, editingMarkerId]
  );

  const trackWidthPx = timelineDurationSec * pxPerSec;

  return (
    <div className="space-y-3 pb-10 min-w-0" data-testid="edit-timeline-studio">
      {/* Hidden File Pickers */}
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg"
        className="hidden"
        onChange={(e) => void handleAudioPick(e)}
      />
      <input
        ref={sceneInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        className="hidden"
        onChange={(e) => void handleSceneDetectPick(e)}
      />

      {/* TOP ROW: 16:9 Cinema Preview Monitor + Clip/VFX Inspector (stacks on mobile < lg) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)] gap-3 items-start">
        {/* 16:9 Preview Monitor + Pro Transport HUD */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B0D] overflow-hidden flex flex-col">
          {/* Monitor Viewport */}
          <div className="relative aspect-video w-full bg-[#050507] flex items-center justify-center overflow-hidden">
            {activeV1Clip && activeV1Clip.source_path && isVideoPath(activeV1Clip.source_path) ? (
              <video
                ref={videoRef}
                src={editMediaUrl(activeV1Clip.source_path)}
                muted={Boolean(mutedTracks.V1)}
                playsInline
                className="w-full h-full object-contain"
              />
            ) : activeV1Clip && activeV1Clip.source_path && isImagePath(activeV1Clip.source_path) ? (
              <img
                src={editMediaUrl(activeV1Clip.source_path)}
                alt={activeV1Clip.label}
                className="w-full h-full object-contain"
              />
            ) : activeV1Clip ? (
              /* Crisp Cinema Shot Card Slate */
              <div className="w-full h-full p-5 sm:p-8 flex flex-col justify-between bg-[radial-gradient(circle_at_25%_20%,rgba(196,30,58,0.18),transparent_55%),radial-gradient(circle_at_80%_80%,rgba(212,175,55,0.12),transparent_55%),#070709]">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.16em]">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C41E3A]/50 bg-[#C41E3A]/20 px-2.5 py-0.5 text-rose-200">
                    <Film className="w-3 h-3" /> {activeV1Clip.shot_code || activeV1Clip.track}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {activeV1Clip.tool_tag && (
                      <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[#F5F2EB]">
                        {activeV1Clip.tool_tag}
                      </span>
                    )}
                    <span className="rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-2 py-0.5 text-[#D4AF37]">
                      {activeV1Clip.fps_mode}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5 max-w-xl">
                  <div className="text-lg sm:text-2xl font-semibold text-[#F5F2EB] leading-snug">
                    {activeV1Clip.label}
                  </div>
                  {activeV1Clip.camera_spec && (
                    <div className="font-mono text-xs text-[#D4AF37]">
                      CAM: {activeV1Clip.camera_spec}
                    </div>
                  )}
                  {activeV1Clip.fx_notes && (
                    <div className="text-xs text-zinc-300/90 leading-relaxed">
                      FX: {activeV1Clip.fx_notes}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                  <span>
                    {formatTcFrames(activeV1Clip.start_sec, safeFps)} →{' '}
                    {formatTcFrames(activeV1Clip.start_sec + activeV1Clip.duration_sec, safeFps)}
                  </span>
                  <span>{activeV1Clip.duration_sec.toFixed(2)}s • {activeV1Clip.speed}x</span>
                </div>
              </div>
            ) : (
              <div className="text-center space-y-1.5 p-6">
                <Film className="w-7 h-7 text-zinc-600 mx-auto" />
                <div className="text-xs font-mono text-zinc-500">
                  NO V1 SHOT AT {formatTcFrames(playheadSec, safeFps)}
                </div>
                <div className="text-[11px] text-zinc-600">
                  Add a V1 clip below or import a blueprint in Master Blueprint tab.
                </div>
              </div>
            )}

            {/* V2 VFX Overlay Badge */}
            {activeV2Clip && (
              <div className="absolute top-3 left-3 max-w-[75%] rounded-lg border border-[#D4AF37]/60 bg-[#D4AF37]/20 backdrop-blur-sm px-2.5 py-1 text-[10px] font-mono text-[#FDE68A] truncate">
                V2 FX: {activeV2Clip.label}
              </div>
            )}

            {/* Marker Flash Indicator */}
            {nearbyMarker && (
              <div
                className="absolute top-3 right-3 rounded-full px-2.5 py-0.5 text-[10px] font-mono font-semibold text-white shadow-lg"
                style={{ backgroundColor: nearbyMarker.color || '#E11D2E' }}
              >
                {nearbyMarker.label}
              </div>
            )}

            {/* 12 FPS Stepped Mode Tag */}
            {stepped12Fps && (
              <div className="absolute bottom-2.5 left-3 rounded bg-black/75 border border-cyan-400/40 px-2 py-0.5 font-mono text-[9.5px] text-cyan-200">
                12 FPS STEPPED
              </div>
            )}
          </div>

          {/* Pro Transport HUD */}
          <div className="border-t border-white/[0.08] bg-[#101116] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setPlayheadSec(0);
                }}
                title="Jump to start"
                className="h-7 w-7 rounded-full border border-white/10 bg-white/[0.04] hover:border-[#D4AF37] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPlayheadSec((p) => Math.max(0, p - 1 / safeFps))}
                title="Prev frame (←)"
                className="h-7 w-7 rounded-full border border-white/10 bg-white/[0.04] hover:border-[#D4AF37] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShuttleRate(1);
                  setIsPlaying((p) => !p);
                }}
                title="Play / Pause (Space)"
                data-testid="edit-transport-play"
                className="h-8 w-8 rounded-full bg-[#C41E3A] hover:bg-[#D62846] text-white flex items-center justify-center cursor-pointer shadow-sm"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => setPlayheadSec((p) => Math.min(timelineDurationSec, p + 1 / safeFps))}
                title="Next frame (→)"
                className="h-7 w-7 rounded-full border border-white/10 bg-white/[0.04] hover:border-[#D4AF37] text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <div className="ml-1.5 rounded-lg border border-white/10 bg-black/50 px-2.5 py-1 font-mono text-xs text-[#D4AF37] tabular-nums">
                {formatTcFrames(playheadSec, safeFps)}{' '}
                <span className="text-[10px] text-zinc-500">| {safeFps}f</span>
              </div>
              {shuttleRate !== 1 && (
                <span className="font-mono text-[10px] text-rose-300">{shuttleRate}x</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleDropMarker()}
                title="Drop Beat Marker (M)"
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-[#E11D2E]/50 bg-[#E11D2E]/15 text-[10.5px] font-mono text-rose-200 hover:bg-[#E11D2E]/25 cursor-pointer"
              >
                <Flag className="w-3 h-3" /> M
              </button>
              <button
                type="button"
                onClick={() => void handleSplitSelected()}
                title="Split selected clip at playhead (S)"
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-white/12 bg-white/[0.04] text-[10.5px] font-mono text-zinc-200 hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
              >
                <Scissors className="w-3 h-3" /> Split
              </button>
              <button
                type="button"
                onClick={() => setSnapEnabled((s) => !s)}
                title="Magnetic snap to markers & edges"
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border text-[10.5px] font-mono cursor-pointer ${
                  snapEnabled
                    ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[#D4AF37]'
                    : 'border-white/10 bg-white/[0.03] text-zinc-500'
                }`}
              >
                <Magnet className="w-3 h-3" /> Snap
              </button>
              <button
                type="button"
                onClick={() => setStepped12Fps((s) => !s)}
                title="Preview animation at stepped 12 FPS"
                className={`h-7 px-2.5 rounded-full border text-[10.5px] font-mono cursor-pointer ${
                  stepped12Fps
                    ? 'border-cyan-400/50 bg-cyan-400/15 text-cyan-200'
                    : 'border-white/10 bg-white/[0.03] text-zinc-400'
                }`}
              >
                12f
              </button>
            </div>
          </div>
        </div>

        {/* Right-Hand Clip & VFX Inspector */}
        <aside className="rounded-2xl border border-white/[0.08] bg-[#111318]/90 p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
            <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase tracking-[0.12em] text-[#D4AF37]">
              <Sparkles className="w-3.5 h-3.5" /> Clip &amp; VFX Inspector
            </div>
            {selectedClip && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleSplitSelected()}
                  title="Split clip"
                  className="p-1 rounded border border-white/10 bg-white/[0.04] text-zinc-300 hover:border-[#D4AF37] hover:text-[#D4AF37] cursor-pointer"
                >
                  <Scissors className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteSelected()}
                  title="Delete clip"
                  className="p-1 rounded border border-white/10 bg-white/[0.04] text-zinc-400 hover:border-rose-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {!selectedClip ? (
            <div className="py-10 text-center text-[11px] text-[var(--text-muted)]">
              Select a clip on the timeline to inspect &amp; edit camera, lens, VFX, speed, and local media path.
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-[90px_1fr] gap-2">
                <div>
                  <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">Shot Code</label>
                  <input
                    value={clipDraft.shot_code ?? ''}
                    onChange={(e) => setClipDraft((p) => ({ ...p, shot_code: e.target.value }))}
                    onBlur={() => void saveClipPatch({ shot_code: clipDraft.shot_code ?? '' })}
                    placeholder="SC 1A"
                    className="w-full h-7 rounded-lg border border-white/10 bg-black/40 px-2 font-mono text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">Label</label>
                  <input
                    value={clipDraft.label ?? ''}
                    onChange={(e) => setClipDraft((p) => ({ ...p, label: e.target.value }))}
                    onBlur={() => void saveClipPatch({ label: clipDraft.label ?? selectedClip.label })}
                    className="w-full h-7 rounded-lg border border-white/10 bg-black/40 px-2 text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">Start (s)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    value={clipDraft.start_sec ?? 0}
                    onChange={(e) => setClipDraft((p) => ({ ...p, start_sec: Number(e.target.value) }))}
                    onBlur={() =>
                      void saveClipPatch({ start_sec: Math.max(0, Number(clipDraft.start_sec) || 0) })
                    }
                    className="w-full h-7 rounded-lg border border-white/10 bg-black/40 px-2 font-mono text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">Dur (s)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0.1}
                    value={clipDraft.duration_sec ?? 1}
                    onChange={(e) => setClipDraft((p) => ({ ...p, duration_sec: Number(e.target.value) }))}
                    onBlur={() =>
                      void saveClipPatch({ duration_sec: Math.max(0.1, Number(clipDraft.duration_sec) || 1) })
                    }
                    className="w-full h-7 rounded-lg border border-white/10 bg-black/40 px-2 font-mono text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <div>
                  <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">Status</label>
                  <select
                    value={(clipDraft.status as EditClipStatus) || 'planned'}
                    onChange={(e) => {
                      const next = e.target.value as EditClipStatus;
                      setClipDraft((p) => ({ ...p, status: next }));
                      void saveClipPatch({ status: next });
                    }}
                    className="w-full h-7 rounded-lg border border-white/10 bg-black/60 px-1.5 text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    {CLIP_STATUSES.map((st) => (
                      <option key={st} value={st} className="bg-[#111318]">
                        {CLIP_STATUS_META[st].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Speed Presets */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9.5px] font-mono uppercase text-zinc-500">Speed</span>
                <div className="flex items-center gap-1">
                  {SPEED_PRESETS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => {
                        setClipDraft((p) => ({ ...p, speed: sp }));
                        void saveClipPatch({ speed: sp });
                      }}
                      className={`h-6 px-2 rounded-full font-mono text-[10px] border cursor-pointer ${
                        (clipDraft.speed ?? 1) === sp
                          ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#D4AF37]'
                          : 'border-white/10 bg-white/[0.03] text-zinc-400'
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">Tool Tag</label>
                  <select
                    value={clipDraft.tool_tag ?? ''}
                    onChange={(e) => {
                      setClipDraft((p) => ({ ...p, tool_tag: e.target.value }));
                      void saveClipPatch({ tool_tag: e.target.value });
                    }}
                    className="w-full h-7 rounded-lg border border-white/10 bg-black/60 px-1.5 text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    <option value="" className="bg-[#111318]">—</option>
                    {TOOL_PRESETS.map((t) => (
                      <option key={t} value={t} className="bg-[#111318]">
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">FPS Mode</label>
                  <select
                    value={clipDraft.fps_mode ?? '24fps'}
                    onChange={(e) => {
                      setClipDraft((p) => ({ ...p, fps_mode: e.target.value }));
                      void saveClipPatch({ fps_mode: e.target.value });
                    }}
                    className="w-full h-7 rounded-lg border border-white/10 bg-black/60 px-1.5 font-mono text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    <option value="12fps" className="bg-[#111318]">12fps (Stepped)</option>
                    <option value="24fps" className="bg-[#111318]">24fps (Cinema)</option>
                    <option value="30fps" className="bg-[#111318]">30fps</option>
                    <option value="60fps" className="bg-[#111318]">60fps</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">Camera / Lens</label>
                <input
                  value={clipDraft.camera_spec ?? ''}
                  onChange={(e) => setClipDraft((p) => ({ ...p, camera_spec: e.target.value }))}
                  onBlur={() => void saveClipPatch({ camera_spec: clipDraft.camera_spec ?? '' })}
                  placeholder="85mm macro, AE 100→108%"
                  className="w-full h-7 rounded-lg border border-white/10 bg-black/40 px-2 text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">FX / Grade Notes</label>
                <textarea
                  rows={2}
                  value={clipDraft.fx_notes ?? ''}
                  onChange={(e) => setClipDraft((p) => ({ ...p, fx_notes: e.target.value }))}
                  onBlur={() => void saveClipPatch({ fx_notes: clipDraft.fx_notes ?? '' })}
                  placeholder="16mm grain, halftone dots, #DD5555 rim light…"
                  className="w-full rounded-lg border border-white/10 bg-black/40 p-2 text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-[9.5px] font-mono uppercase text-zinc-500 mb-0.5">
                  Local Media Path (Desktop preview)
                </label>
                <input
                  value={clipDraft.source_path ?? ''}
                  onChange={(e) => setClipDraft((p) => ({ ...p, source_path: e.target.value }))}
                  onBlur={() => void saveClipPatch({ source_path: clipDraft.source_path ?? '' })}
                  placeholder="C:\...\shot_1a.mp4 or .png"
                  className="w-full h-7 rounded-lg border border-white/10 bg-black/40 px-2 font-mono text-[10.5px] text-zinc-300 focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* MIDDLE ROW: WaveSurfer BGM Waveform + Offline Auto-Beat Detection */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B0D] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AudioWaveform className="w-4 h-4 text-[#C41E3A] shrink-0" />
            <span className="text-xs font-semibold text-[#F5F2EB] truncate">
              {audioFileName ? `BGM: ${audioFileName}` : 'BGM Waveform & Offline Beat Detector'}
            </span>
            {detectedBpm > 0 && (
              <span className="rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-2 py-0.5 font-mono text-[10px] text-[#D4AF37]">
                ~{detectedBpm} BPM
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-white/15 bg-white/[0.05] text-[11px] text-[#F5F2EB] hover:border-[#D4AF37] cursor-pointer"
            >
              <Music className="w-3 h-3 text-[#D4AF37]" /> Load BGM (.mp3/.wav)
            </button>

            <select
              aria-label="Beat detection sensitivity"
              value={beatSensitivity}
              onChange={(e) => setBeatSensitivity(e.target.value as BeatSensitivity)}
              className="h-7 rounded-full border border-white/12 bg-black/50 px-2 text-[10.5px] text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="major" className="bg-[#111318]">Major Drops Only</option>
              <option value="all" className="bg-[#111318]">All Drum Hits</option>
            </select>

            <button
              type="button"
              disabled={!decodedBuffer || detectingBeats}
              onClick={() => void handleAutoDetectBeats(beatSensitivity)}
              data-testid="auto-detect-beats-btn"
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-[#C41E3A] hover:bg-[#D62846] disabled:opacity-40 text-white text-[11px] font-semibold cursor-pointer"
            >
              <Wand2 className="w-3 h-3" />
              {detectingBeats ? 'Analyzing…' : 'Auto-Detect Beats & Drops'}
            </button>

            {pendingBeats && pendingBeats.length > 0 && (
              <button
                type="button"
                onClick={() => void handleSaveDetectedBeats()}
                className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-[#D4AF37] text-[#111215] text-[11px] font-semibold hover:bg-[#E0BE4C] cursor-pointer"
              >
                Save {pendingBeats.length} Markers
              </button>
            )}
          </div>
        </div>

        {!audioObjUrl ? (
          <div className="h-16 rounded-xl border border-dashed border-white/[0.1] bg-white/[0.015] flex items-center justify-center text-[11px] text-zinc-500">
            Click <strong className="mx-1 text-zinc-300">Load BGM (.mp3/.wav)</strong> to render interactive waveform &amp; auto-detect drops offline (zero API keys).
          </div>
        ) : (
          <div ref={waveContainerRef} className="w-full rounded-xl bg-black/40 p-2 overflow-hidden" />
        )}

        {/* Inline Marker Editor Bar */}
        {editingMarker && (
          <div className="rounded-xl border border-white/[0.1] bg-[#14161D] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10.5px] text-[#D4AF37]">
                {formatTcFrames(editingMarker.timecode_sec, safeFps)}
              </span>
              <input
                defaultValue={editingMarker.label}
                key={editingMarker.id}
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  if (val && val !== editingMarker.label) {
                    void editStudioApi
                      .patchMarker(editingMarker.id, { label: val })
                      .then(() => onRefresh());
                  }
                }}
                className="h-6 rounded-lg border border-white/15 bg-black/50 px-2 text-[11px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
              <select
                value={editingMarker.marker_type}
                onChange={(e) => {
                  const mt = e.target.value as EditMarkerType;
                  void editStudioApi
                    .patchMarker(editingMarker.id, {
                      marker_type: mt,
                      color: MARKER_TYPE_META[mt].color,
                    })
                    .then(() => onRefresh());
                }}
                className="h-6 rounded-lg border border-white/15 bg-black/60 px-1.5 text-[10.5px] text-[#F5F2EB]"
              >
                {MARKER_TYPES.map((t) => (
                  <option key={t} value={t} className="bg-[#111318]">
                    {MARKER_TYPE_META[t].label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void editStudioApi
                    .deleteMarker(editingMarker.id)
                    .then(() => {
                      setEditingMarkerId(null);
                      return onRefresh();
                    });
                }}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-full border border-rose-500/40 bg-rose-500/15 text-[10px] text-rose-300 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" /> Delete
              </button>
              <button
                type="button"
                onClick={() => setEditingMarkerId(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM ROW: 4-Track Interactive NLE Timeline (V1 / V2 / A1 / A2) */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0B0B0D] overflow-hidden">
        {/* Timeline Header Bar */}
        <div className="px-3 py-2 border-b border-white/[0.07] bg-[#101116] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#F5F2EB]">
              Multi-Track Timeline ({clips.length} clips • {markers.length} markers)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={detectingScenes}
              onClick={() => {
                if (!sceneDetectAvailable) {
                  toast.info('Desktop-only feature: requires local PySceneDetect (scenedetect-headless).');
                  return;
                }
                sceneInputRef.current?.click();
              }}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-violet-400/35 bg-violet-500/12 text-[10.5px] font-mono text-violet-200 hover:bg-violet-500/20 disabled:opacity-45 cursor-pointer"
            >
              <Upload className="w-3 h-3" />
              {detectingScenes ? 'Scanning cuts…' : 'Auto-Detect Reference Cuts'}
              {!sceneDetectAvailable && (
                <span className="ml-0.5 rounded bg-black/40 px-1 text-[8.5px] text-zinc-400">
                  Desktop Only
                </span>
              )}
            </button>

            <div className="flex items-center gap-1.5 text-zinc-400">
              <ZoomOut className="w-3 h-3" />
              <input
                type="range"
                min={20}
                max={140}
                value={pxPerSec}
                onChange={(e) => setPxPerSec(Number(e.target.value))}
                aria-label="Timeline zoom"
                className="w-20 accent-[#D4AF37]"
              />
              <ZoomIn className="w-3 h-3" />
            </div>
          </div>
        </div>

        {/* Track Headers + Horizontally Scrollable Lanes */}
        <div className="flex min-w-0">
          {/* Fixed Track Header Column */}
          <div className="w-[116px] shrink-0 border-r border-white/[0.08] bg-[#0F1015] z-10">
            <div className="h-7 border-b border-white/[0.06] px-2 flex items-center text-[9.5px] font-mono text-zinc-500">
              TIME / TRACK
            </div>
            {TRACK_ORDER.map((t) => {
              const muted = Boolean(mutedTracks[t.id]);
              return (
                <div
                  key={t.id}
                  className="h-14 border-b border-white/[0.05] px-2 flex items-center justify-between gap-1"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: t.accent }} />
                      <span className="font-mono text-[11px] font-semibold text-[#F5F2EB]">{t.label}</span>
                    </div>
                    <div className="text-[9px] text-zinc-500 truncate">{t.sub}</div>
                  </div>
                  <div className="flex flex-col gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleAddClip(t.id)}
                      title={`Add clip to ${t.label}`}
                      className="h-5 w-5 rounded border border-white/10 bg-white/[0.04] hover:border-[#D4AF37] text-[#D4AF37] flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-2.5 h-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMutedTracks((m) => ({ ...m, [t.id]: !m[t.id] }))}
                      title={muted ? `Unmute ${t.label}` : `Mute ${t.label}`}
                      className={`h-5 w-5 rounded border flex items-center justify-center cursor-pointer ${
                        muted
                          ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                          : 'border-white/10 bg-white/[0.03] text-zinc-500'
                      }`}
                    >
                      {muted ? <VolumeX className="w-2.5 h-2.5" /> : <Volume2 className="w-2.5 h-2.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Scrollable Tracks Canvas */}
          <div ref={timelineScrollRef} className="flex-1 overflow-x-auto relative select-none">
            <div style={{ width: `${trackWidthPx}px` }} className="relative">
              {/* Time Ruler (click to seek) */}
              <div
                className="h-7 border-b border-white/[0.07] bg-[#13151C] relative cursor-ew-resize"
                onPointerDown={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = e.clientX - rect.left;
                  const t = clamp(x / pxPerSec, 0, timelineDurationSec);
                  setPlayheadSec(t);
                  if (waveSurferRef.current && audioDurationSec > 0) {
                    waveSurferRef.current.setTime(clamp(t, 0, audioDurationSec));
                  }
                }}
              >
                {rulerTicks.map((t) => (
                  <div
                    key={t}
                    style={{ left: `${t * pxPerSec}px` }}
                    className="absolute top-0 bottom-0 border-l border-white/[0.1] pl-1 pt-1 font-mono text-[9px] text-zinc-500 pointer-events-none"
                  >
                    {formatTcFrames(t, safeFps).slice(0, 5)}
                  </div>
                ))}

                {/* Marker Flags on Ruler */}
                {markers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      setPlayheadSec(m.timecode_sec);
                      setEditingMarkerId(m.id);
                    }}
                    style={{ left: `${m.timecode_sec * pxPerSec}px`, backgroundColor: m.color || '#E11D2E' }}
                    title={`${m.label} (${formatTcFrames(m.timecode_sec, safeFps)})`}
                    className="absolute bottom-0.5 -translate-x-1/2 rounded-sm px-1 py-0.5 text-[8.5px] font-mono text-white shadow cursor-pointer max-w-[78px] truncate z-20"
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Vertical Marker Snap Lines Across All Tracks */}
              {markers.map((m) => (
                <div
                  key={`line-${m.id}`}
                  style={{ left: `${m.timecode_sec * pxPerSec}px`, borderColor: `${m.color || '#E11D2E'}44` }}
                  className="pointer-events-none absolute top-7 bottom-0 border-l border-dashed z-10"
                />
              ))}

              {/* Playhead Line */}
              <div
                style={{ left: `${playheadSec * pxPerSec}px` }}
                className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-[#D4AF37] shadow-[0_0_8px_rgba(212,175,55,0.6)] z-30"
              />

              {/* 4 Track Lanes */}
              {TRACK_ORDER.map((t) => {
                const trackClips = clips.filter((c) => c.track === t.id);
                return (
                  <div
                    key={`lane-${t.id}`}
                    className="h-14 border-b border-white/[0.05] relative bg-[repeating-linear-gradient(90deg,transparent,transparent_47px,rgba(255,255,255,0.025)_48px)]"
                  >
                    {trackClips.map((c) => {
                      const preview = dragPreview?.id === c.id ? dragPreview : null;
                      const start = preview ? preview.start_sec : c.start_sec;
                      const dur = preview ? preview.duration_sec : c.duration_sec;
                      const leftPx = start * pxPerSec;
                      const widthPx = Math.max(22, dur * pxPerSec);
                      const isSel = c.id === selectedClipId;
                      return (
                        <div
                          key={c.id}
                          onPointerDown={(e) => startClipPointerOp(e, c, 'move')}
                          style={{
                            left: `${leftPx}px`,
                            width: `${widthPx}px`,
                            borderColor: isSel ? '#D4AF37' : `${c.color || t.accent}99`,
                            backgroundColor: `${c.color || t.accent}28`,
                          }}
                          className={`group absolute top-1.5 bottom-1.5 rounded-lg border px-2 py-1 flex flex-col justify-between cursor-grab active:cursor-grabbing overflow-hidden z-20 ${
                            isSel ? 'ring-1 ring-[#D4AF37]/70 shadow-lg' : 'hover:brightness-110'
                          }`}
                          title={`${c.shot_code ? `${c.shot_code} · ` : ''}${c.label} (${dur.toFixed(2)}s)`}
                        >
                          {/* Left Trim Handle */}
                          <div
                            onPointerDown={(e) => startClipPointerOp(e, c, 'trim-left')}
                            className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30"
                          />
                          {/* Right Trim Handle */}
                          <div
                            onPointerDown={(e) => startClipPointerOp(e, c, 'trim-right')}
                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize bg-white/0 group-hover:bg-white/30"
                          />
                          <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono text-[#F5F2EB] leading-none">
                            <span className="truncate font-semibold">
                              {c.shot_code || c.label}
                            </span>
                            {widthPx > 64 && (
                              <span className="text-[8.5px] text-zinc-300 shrink-0">{dur.toFixed(1)}s</span>
                            )}
                          </div>
                          <div className="text-[9.5px] text-zinc-200/85 truncate leading-none">
                            {c.shot_code ? c.label : c.tool_tag || c.fps_mode}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
