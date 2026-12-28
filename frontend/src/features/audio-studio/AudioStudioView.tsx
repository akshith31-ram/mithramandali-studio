import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import Fuse from 'fuse.js';
import { toast } from 'sonner';
import {
  Activity,
  AlertTriangle,
  AudioWaveform,
  Bookmark,
  Camera,
  ChevronDown,
  CloudUpload,
  Download,
  FolderSearch,
  HelpCircle,
  Link2,
  Link2Off,
  Mic,
  Music2,
  Pause,
  Play,
  Plus,
  Repeat,
  Scissors,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  AudioCapabilities,
  AudioMarkerItem,
  AudioSectionItem,
  AudioTrackItem,
  ModuleId,
  Project,
  SceneItem,
  ScreenplayAudioLockItem,
  ShotItem,
  SpottingCueItem,
  SpottingDialogueLine,
  SpottingQueueData,
} from '@/lib/types';
import { Badge, Button, Input, Panel, ProgressRingButton, Select } from '@/components/ui/primitives';
import { EmptyState } from '@/components/shared/StudioChrome';
import {
  AUDIO_ROLES,
  AudioRoleKey,
  computeTapBpm,
  formatBytesCompact,
  formatExactMs,
  formatSmpte,
  FPS_OPTIONS,
  getRoleMeta,
  MARKER_CATEGORIES,
  safeParseJsonArray,
  SECTION_PRESETS,
} from './audioUtils';
import { VoiceRecorderModal } from './VoiceRecorderModal';
import { WaveformHandle, WaveformStage } from './WaveformStage';

interface Props {
  project: Project | null;
  onGoProjects: () => void;
  onNavigate?: (module: ModuleId) => void;
}

interface SilenceSlice {
  start_sec: number;
  end_sec: number;
  duration_sec: number;
}

export const AudioStudioView: React.FC<Props> = ({ project, onGoProjects, onNavigate }) => {
  const [tracks, setTracks] = useState<AudioTrackItem[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [markers, setMarkers] = useState<AudioMarkerItem[]>([]);
  const [sections, setSections] = useState<AudioSectionItem[]>([]);
  const [locks, setLocks] = useState<ScreenplayAudioLockItem[]>([]);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [shots, setShots] = useState<ShotItem[]>([]);
  const [spotting, setSpotting] = useState<SpottingQueueData>({ dialogue_lines: [], cues: [] });
  const [caps, setCaps] = useState<AudioCapabilities>({
    ffmpeg: false,
    ffprobe: false,
    librosa: false,
    faster_whisper: false,
  });

  // Playback & Transport state
  const wsHandleRef = useRef<WaveformHandle | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(0.95);
  const [muted, setMuted] = useState(false);
  const [loopSelection, setLoopSelection] = useState(false);
  const [zoom, setZoom] = useState(40);
  const [fps, setFps] = useState<number>(24);
  const [selectedRegion, setSelectedRegion] = useState<{ startSec: number; endSec: number } | null>(null);

  // Overlays & View tabs
  const [showBeats, setShowBeats] = useState(false);
  const [showSilences, setShowSilences] = useState(false);
  const [showSpectrogram, setShowSpectrogram] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'markers' | 'sections' | 'analysis'>('markers');
  const [queueTab, setQueueTab] = useState<'dialogue' | 'cues'>('dialogue');

  // Search & Filters
  const [trackSearch, setTrackSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [markerSearch, setMarkerSearch] = useState('');
  const [selectedQueueRef, setSelectedQueueRef] = useState<string | null>(null);

  // Popovers & Modals
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [showAnalyzeMenu, setShowAnalyzeMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [silenceDb, setSilenceDb] = useState(-35);
  const [minSilenceSec, setMinSilenceSec] = useState(0.45);

  // Quick Marker Drop inputs
  const [mTitle, setMTitle] = useState('');
  const [mCategory, setMCategory] = useState('hit');
  const [mSceneId, setMSceneId] = useState('');
  const [editingMarkerId, setEditingMarkerId] = useState<string | null>(null);
  const [editingMarkerTitle, setEditingMarkerTitle] = useState('');
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editingTrackTitle, setEditingTrackTitle] = useState('');

  // Tap Tempo
  const tapTimesRef = useRef<number[]>([]);
  const [tapBpmDisplay, setTapBpmDisplay] = useState<number | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeTrack = useMemo(
    () => tracks.find((t) => t.id === activeTrackId) || tracks[0] || null,
    [tracks, activeTrackId]
  );

  const trackMarkers = useMemo(
    () => markers.filter((m) => m.audio_track_id === activeTrack?.id),
    [markers, activeTrack?.id]
  );
  const trackSections = useMemo(
    () => sections.filter((s) => s.audio_track_id === activeTrack?.id),
    [sections, activeTrack?.id]
  );

  const loadAll = useCallback(
    async (preferTrackId?: string) => {
      if (!project) return;
      try {
        const [audioData, scList, shList, spotData, capData] = await Promise.all([
          apiFetch<{
            tracks: AudioTrackItem[];
            markers: AudioMarkerItem[];
            sections: AudioSectionItem[];
            locks?: ScreenplayAudioLockItem[];
          }>(`/api/projects/${project.id}/audio`),
          apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
          apiFetch<ShotItem[]>(`/api/projects/${project.id}/shots`),
          apiFetch<SpottingQueueData>(`/api/audio/${project.id}/spotting-queue`),
          apiFetch<AudioCapabilities>('/api/audio/capabilities'),
        ]);
        setTracks(audioData.tracks);
        setMarkers(audioData.markers);
        setSections(audioData.sections);
        setLocks(audioData.locks || []);
        setScenes(scList);
        setShots(shList);
        setSpotting(spotData);
        setCaps(capData);

        setActiveTrackId((prev) => {
          if (preferTrackId && audioData.tracks.some((t) => t.id === preferTrackId)) {
            return preferTrackId;
          }
          if (prev && audioData.tracks.some((t) => t.id === prev)) {
            return prev;
          }
          return audioData.tracks[0]?.id || null;
        });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load Audio Studio workspace.');
      }
    },
    [project]
  );

  useEffect(() => {
    setActiveTrackId(null);
    setSelectedRegion(null);
    setCurrentMs(0);
    setDurationMs(0);
    loadAll();
  }, [project?.id, loadAll]);

  useEffect(() => {
    setTapBpmDisplay(activeTrack?.bpm ?? null);
    setSelectedRegion(null);
  }, [activeTrack?.id, activeTrack?.bpm]);

  const uploadFiles = useCallback(
    async (acceptedFiles: File[]) => {
      if (!project || acceptedFiles.length === 0) return;
      setUploading(true);
      let lastId: string | undefined;
      try {
        for (const file of acceptedFiles) {
          const form = new FormData();
          form.append('file', file);
          form.append('title', file.name.replace(/\.[^/.]+$/, ''));
          form.append('role', 'bgm_score');
          const created = await apiFetch<AudioTrackItem>(`/api/audio/${project.id}/tracks`, {
            method: 'POST',
            body: form,
          });
          lastId = created.id;
        }
        toast.success(
          acceptedFiles.length === 1 ? 'Audio track uploaded & waveform probed.' : `Uploaded ${acceptedFiles.length} audio tracks.`
        );
        await loadAll(lastId);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Audio upload failed.');
      } finally {
        setUploading(false);
      }
    },
    [project, loadAll]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: uploadFiles,
    multiple: true,
    accept: {
      'audio/*': ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.webm'],
    },
    noClick: tracks.length > 0,
  });

  const handleScanLocal = async () => {
    if (!project) return;
    setScanning(true);
    try {
      const res = await apiFetch<{ imported_count: number; tracks: AudioTrackItem[] }>(
        `/api/audio/${project.id}/scan-local`,
        { method: 'POST' }
      );
      if (res.imported_count > 0) {
        toast.success(`Imported ${res.imported_count} clip(s) from project audio/ folder.`);
        await loadAll(res.tracks[0]?.id);
      } else {
        toast.info('No unindexed audio clips found in project audio/ folder.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleRoleChange = async (trackId: string, newRole: AudioRoleKey) => {
    try {
      await apiFetch(`/api/audio/tracks/${trackId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: newRole }),
      });
      setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, role: newRole } : t)));
      toast.success(`Track role updated to ${getRoleMeta(newRole).label}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  const handleRenameTrack = async (trackId: string) => {
    const clean = editingTrackTitle.trim();
    setEditingTrackId(null);
    if (!clean) return;
    try {
      await apiFetch(`/api/audio/tracks/${trackId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: clean }),
      });
      setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, title: clean } : t)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to rename track.');
    }
  };

  const handleDeleteTrack = async (track: AudioTrackItem) => {
    try {
      await apiFetch(`/api/audio/tracks/${track.id}`, { method: 'DELETE' });
      toast.success(`Deleted '${track.title}'.`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleAnalyze = async (mode: 'all' | 'loudness' | 'beats' | 'transcribe') => {
    if (!project || !activeTrack) return;
    setAnalyzing(true);
    setShowAnalyzeMenu(false);
    try {
      const res = await apiFetch<{
        track: AudioTrackItem;
        results: Record<string, { ok?: boolean; available?: boolean; hint?: string }>;
      }>(`/api/audio/${project.id}/tracks/${activeTrack.id}/analyze`, {
        method: 'POST',
        body: JSON.stringify({
          mode,
          silence_db: silenceDb,
          min_silence_sec: minSilenceSec,
          language: 'auto',
        }),
      });
      setTracks((prev) => prev.map((t) => (t.id === res.track.id ? res.track : t)));
      if (res.results.loudness?.ok) {
        toast.success(res.results.loudness.hint || 'Loudness & silence analysis complete.');
        setShowSilences(true);
      }
      if (mode === 'beats' && res.results.beats) {
        if (res.results.beats.ok) {
          toast.success(res.results.beats.hint || 'Beats detected.');
          setShowBeats(true);
        } else {
          toast.info(res.results.beats.hint || 'librosa not available — use Tap Tempo.');
        }
      }
      if (mode === 'transcribe' && res.results.transcribe) {
        if (res.results.transcribe.ok) {
          toast.success(res.results.transcribe.hint || 'Transcript generated.');
        } else {
          toast.info(res.results.transcribe.hint || 'faster-whisper not installed.');
        }
      }
      setInspectorTab('analysis');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Audio analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleTapTempo = async () => {
    if (!activeTrack) return;
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 2400);
    recent.push(now);
    tapTimesRef.current = recent.slice(-8);
    const bpm = computeTapBpm(tapTimesRef.current);
    if (bpm !== null) {
      setTapBpmDisplay(bpm);
      try {
        await apiFetch(`/api/audio/tracks/${activeTrack.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ bpm }),
        });
        setTracks((prev) => prev.map((t) => (t.id === activeTrack.id ? { ...t, bpm } : t)));
      } catch {
        // non-blocking
      }
    }
  };

  const handleDropMarker = useCallback(
    async (opts?: { title?: string; category?: string; timestampMs?: number; endMs?: number | null }) => {
      if (!activeTrack) return;
      const cat = opts?.category || mCategory || 'hit';
      const catMeta = MARKER_CATEGORIES.find((c) => c.value === cat) || MARKER_CATEGORIES[0];
      const tsMs =
        opts?.timestampMs !== undefined
          ? opts.timestampMs
          : Math.round((wsHandleRef.current?.getCurrentSec() ?? currentMs / 1000) * 1000);
      const title = (opts?.title ?? mTitle).trim() || `${catMeta.label} @ ${formatExactMs(tsMs)}`;
      const isRange = opts?.endMs !== undefined && opts.endMs !== null && opts.endMs > tsMs;

      try {
        const created = await apiFetch<AudioMarkerItem>(`/api/audio/tracks/${activeTrack.id}/markers`, {
          method: 'POST',
          body: JSON.stringify({
            kind: isRange ? 'section' : 'marker',
            timestamp_ms: Math.max(0, tsMs),
            end_ms: isRange ? opts?.endMs : null,
            title,
            category: cat,
            color: catMeta.color,
            scene_id: mSceneId || null,
          }),
        });
        setMarkers((prev) => [...prev, created].sort((a, b) => a.timestamp_ms - b.timestamp_ms));
        if (!opts?.title) setMTitle('');
        toast.success(`Marker '${created.title}' added.`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to drop marker.');
      }
    },
    [activeTrack, mCategory, mTitle, mSceneId, currentMs]
  );

  const handleDeleteMarker = async (mk: AudioMarkerItem) => {
    try {
      await apiFetch(`/api/audio/markers/${mk.id}`, { method: 'DELETE' });
      setMarkers((prev) => prev.filter((item) => item.id !== mk.id));
      toast.success(`Removed '${mk.title}'`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              const restored = await apiFetch<AudioMarkerItem>(
                `/api/audio/tracks/${mk.audio_track_id}/markers`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    kind: mk.kind || 'marker',
                    timestamp_ms: mk.timestamp_ms,
                    end_ms: mk.end_ms,
                    title: mk.title,
                    description: mk.description,
                    category: mk.category,
                    color: mk.color,
                    scene_id: mk.scene_id,
                    linked_line_ref: mk.linked_line_ref,
                    shot_id: mk.shot_id,
                    notes: mk.notes,
                  }),
                }
              );
              setMarkers((prev) => [...prev, restored].sort((a, b) => a.timestamp_ms - b.timestamp_ms));
            } catch {
              toast.error('Could not undo marker deletion.');
            }
          },
        },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete marker.');
    }
  };

  const handleSaveMarkerEdit = async (markerId: string) => {
    const clean = editingMarkerTitle.trim();
    setEditingMarkerId(null);
    if (!clean) return;
    try {
      const updated = await apiFetch<AudioMarkerItem>(`/api/audio/markers/${markerId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: clean }),
      });
      setMarkers((prev) => prev.map((m) => (m.id === markerId ? updated : m)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update marker.');
    }
  };

  const handleSpawnShot = async (mk: AudioMarkerItem) => {
    if (!project) return;
    try {
      const res = await apiFetch<{ shot_id: string; shot_number: string; title: string; marker: AudioMarkerItem }>(
        `/api/audio/${project.id}/markers/${mk.id}/spawn-shot`,
        { method: 'POST' }
      );
      setMarkers((prev) => prev.map((m) => (m.id === mk.id ? res.marker : m)));
      toast.success(`Spawned Shot ${res.shot_number}`, {
        action: onNavigate
          ? {
              label: 'Open Shot List',
              onClick: () => onNavigate('shot-list'),
            }
          : undefined,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to spawn shot.');
    }
  };

  const handleSaveSelectionAsSection = async (presetTitle?: string, presetColor?: string) => {
    if (!activeTrack || !selectedRegion || selectedRegion.endSec <= selectedRegion.startSec) {
      toast.info('Drag across the waveform or use I / O keys to select a range first.');
      return;
    }
    const startMs = Math.round(selectedRegion.startSec * 1000);
    const endMs = Math.round(selectedRegion.endSec * 1000);
    const title = presetTitle || `Section ${trackSections.length + 1}`;
    const color = presetColor || '#8F171B';
    try {
      const sec = await apiFetch<AudioSectionItem>(`/api/audio/tracks/${activeTrack.id}/sections`, {
        method: 'POST',
        body: JSON.stringify({ title, start_ms: startMs, end_ms: endMs, color }),
      });
      setSections((prev) => [...prev, sec].sort((a, b) => a.start_ms - b.start_ms));
      setInspectorTab('sections');
      toast.success(`Saved section '${sec.title}'.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save section.');
    }
  };

  const handleDeleteSection = async (sec: AudioSectionItem) => {
    try {
      await apiFetch(`/api/audio/sections/${sec.id}`, { method: 'DELETE' });
      setSections((prev) => prev.filter((s) => s.id !== sec.id));
      toast.success(`Deleted section '${sec.title}'.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete section.');
    }
  };

  const handleLockSpottingItem = async (item: SpottingDialogueLine | SpottingCueItem) => {
    if (!project || !activeTrack) return;
    let startSec = selectedRegion?.startSec ?? 0;
    let endSec = selectedRegion?.endSec ?? 0;
    if (endSec <= startSec) {
      // Convenience fallback: lock starting at playhead using item's estimated duration
      const cur = wsHandleRef.current?.getCurrentSec() ?? currentMs / 1000;
      const est = 'est_sec' in item ? Math.max(1.2, item.est_sec) : 2.5;
      startSec = Number(cur.toFixed(3));
      endSec = Number((cur + est).toFixed(3));
    }

    try {
      await apiFetch<ScreenplayAudioLockItem>(`/api/audio/${project.id}/locks`, {
        method: 'POST',
        body: JSON.stringify({
          track_id: activeTrack.id,
          scene_id: item.scene_id,
          line_ref: item.line_ref,
          character_name: 'character' in item ? item.character : item.cue_type,
          line_text: item.text,
          start_sec: startSec,
          end_sec: endSec,
        }),
      });
      toast.success('Timing locked to Screenplay!');
      await loadAll(activeTrack.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to lock timing.');
    }
  };

  const handleUnlockSpotting = async (lockId: string) => {
    try {
      await apiFetch(`/api/audio/locks/${lockId}`, { method: 'DELETE' });
      toast.success('Unlocked dialogue timing.');
      await loadAll(activeTrack?.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to unlock.');
    }
  };

  const handleExport = (fmt: 'csv' | 'edl' | 'audacity' | 'srt' | 'vtt' | 'json') => {
    if (!project || !activeTrack) return;
    setShowExportMenu(false);
    const url = `/api/audio/${project.id}/tracks/${activeTrack.id}/export?format=${fmt}&fps=${fps}&download=true`;
    const link = document.createElement('a');
    link.href = url;
    link.download = `${activeTrack.title || 'audio_cues'}.${fmt === 'audacity' ? 'txt' : fmt}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast.success(`Downloading ${fmt.toUpperCase()} export...`);
  };

  const handleSaveToDrive = async () => {
    if (!project || !activeTrack) return;
    setShowExportMenu(false);
    try {
      const res = await apiFetch<{ ok: boolean; offline?: boolean; detail?: string; error?: string }>(
        `/api/audio/${project.id}/tracks/${activeTrack.id}/save-drive?fps=${fps}`,
        { method: 'POST' }
      );
      if (res.offline) {
        toast.info(res.detail || 'Google Workspace is disconnected.');
      } else if (res.ok) {
        toast.success('Audio Cue Sheet CSV saved to Google Drive!');
      } else {
        toast.error(res.error || 'Drive upload failed.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Drive upload failed.');
    }
  };

  // Global Studio keyboard shortcuts when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) {
        return;
      }
      if (!activeTrack) return;

      if (e.code === 'Space') {
        e.preventDefault();
        wsHandleRef.current?.playPause();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        wsHandleRef.current?.skipSec(e.shiftKey ? -5 : -1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        wsHandleRef.current?.skipSec(e.shiftKey ? 5 : 1);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleDropMarker();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoopSelection((v) => !v);
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        const cur = Number((wsHandleRef.current?.getCurrentSec() ?? currentMs / 1000).toFixed(3));
        setSelectedRegion((prev) => {
          const end = prev && prev.endSec > cur ? prev.endSec : Number((cur + 2.0).toFixed(3));
          return { startSec: cur, endSec: end };
        });
      } else if (e.key === 'o' || e.key === 'O') {
        e.preventDefault();
        const cur = Number((wsHandleRef.current?.getCurrentSec() ?? currentMs / 1000).toFixed(3));
        setSelectedRegion((prev) => {
          const start = prev && prev.startSec < cur ? prev.startSec : Math.max(0, Number((cur - 2.0).toFixed(3)));
          return { startSec: start, endSec: Math.max(start + 0.1, cur) };
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTrack, currentMs, handleDropMarker]);

  // Fuzzy filters using fuse.js
  const filteredTracks = useMemo(() => {
    let base = tracks;
    if (roleFilter !== 'all') {
      base = base.filter((t) => t.role === roleFilter);
    }
    if (!trackSearch.trim()) return base;
    const fuse = new Fuse(base, { keys: ['title', 'role', 'original_filename', 'notes'], threshold: 0.35 });
    return fuse.search(trackSearch.trim()).map((r) => r.item);
  }, [tracks, roleFilter, trackSearch]);

  const filteredMarkers = useMemo(() => {
    if (!markerSearch.trim()) return trackMarkers;
    const fuse = new Fuse(trackMarkers, { keys: ['title', 'category', 'notes'], threshold: 0.35 });
    return fuse.search(markerSearch.trim()).map((r) => r.item);
  }, [trackMarkers, markerSearch]);

  const parsedBeats = useMemo(() => safeParseJsonArray<number>(activeTrack?.beats_json), [activeTrack?.beats_json]);
  const parsedSilences = useMemo(
    () => safeParseJsonArray<SilenceSlice>(activeTrack?.silences_json),
    [activeTrack?.silences_json]
  );
  const parsedTranscript = useMemo(
    () => safeParseJsonArray<{ start_sec: number; end_sec: number; text: string }>(activeTrack?.transcript_json),
    [activeTrack?.transcript_json]
  );

  if (!project) {
    return (
      <EmptyState
        icon={<Music2 className="h-6 w-6" />}
        title="No Project Selected"
        description="Select or create a slate first to unlock offline Audio Analysis & Spotting."
        action={
          <Button variant="primary" size="sm" onClick={onGoProjects}>
            Go to Slates
          </Button>
        }
      />
    );
  }

  return (
    <div {...getRootProps()} className="relative space-y-4 outline-none">
      <input {...getInputProps()} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".mp3,.wav,.ogg,.m4a,.aac,.flac,.webm,audio/*"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) uploadFiles(files);
          e.target.value = '';
        }}
      />

      {isDragActive && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-[2px]">
          <div className="rounded-[10px] border-2 border-dashed border-[var(--mandali-gold)] bg-[var(--bg-surface)] px-10 py-8 text-center shadow-2xl">
            <Upload className="mx-auto mb-2 h-8 w-8 text-[var(--mandali-gold)]" />
            <p className="text-sm font-semibold text-[var(--text-primary)]">Drop audio files to import into {project.title}</p>
            <p className="text-xs text-[var(--text-muted)]">MP3, WAV, OGG, M4A, AAC, FLAC, WebM</p>
          </div>
        </div>
      )}

      {/* Fixed Zero-Jump Header */}
      <div className="min-h-[44px] flex items-center justify-between gap-3 flex-nowrap border-b border-[var(--border-subtle)] pb-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--mandali-gold)] truncate">
              Milestone 5 • Audio Analysis &amp; Spotting
            </span>
            {caps.ffmpeg ? (
              <Badge tone="green">ffmpeg ready</Badge>
            ) : (
              <Badge tone="muted">browser waveform</Badge>
            )}
          </div>
          <h1 className="mt-0.5 font-['Space_Grotesk',sans-serif] text-xl font-bold tracking-tight text-[var(--text-primary)] truncate">
            Audio Studio — {project.title}
          </h1>
        </div>

        <div className="shrink-0 flex items-center gap-2 flex-nowrap">
          <Button variant="secondary" size="sm" onClick={() => setRecorderOpen(true)}>
            <Mic className="h-3.5 w-3.5 text-[var(--mithra-red)]" />
            Record Scratch VO
          </Button>
          <Button variant="secondary" size="sm" onClick={handleScanLocal} disabled={scanning}>
            <FolderSearch className="h-3.5 w-3.5" />
            {scanning ? 'Scanning...' : 'Scan audio/'}
          </Button>
          <ProgressRingButton
            variant="primary"
            size="sm"
            label="Upload Audio"
            loadingLabel="Importing..."
            status={uploading ? 'loading' : 'idle'}
            icon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          />

          {/* Export Dropdown */}
          {activeTrack && (
            <div className="relative">
              <Button
                variant="gold"
                size="sm"
                onClick={() => {
                  setShowExportMenu((v) => !v);
                  setShowAnalyzeMenu(false);
                  setShowShortcuts(false);
                }}
              >
                <Download className="h-3.5 w-3.5" />
                Export
                <ChevronDown className="h-3 w-3" />
              </Button>
              {showExportMenu && (
                <div className="absolute right-0 z-30 mt-1.5 w-56 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 shadow-xl">
                  <button
                    type="button"
                    onClick={() => handleExport('csv')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Markers &amp; Sections CSV</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.csv</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('edl')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Premiere / Resolve EDL</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.edl</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('audacity')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Audacity Label Track</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.txt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('srt')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Telugu / English Subtitles</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.srt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('vtt')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>WebVTT Captions</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.vtt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('json')}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span>Complete Track JSON</span>
                    <span className="font-mono text-[10px] text-[var(--text-muted)]">.json</span>
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    onClick={handleSaveToDrive}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-[var(--mandali-gold)] hover:bg-[var(--bg-hover)]"
                  >
                    <CloudUpload className="h-3.5 w-3.5" />
                    Save Cue Sheet to Drive
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Shortcuts Popover */}
          <div className="relative">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Keyboard shortcuts"
              onClick={() => {
                setShowShortcuts((v) => !v);
                setShowExportMenu(false);
                setShowAnalyzeMenu(false);
              }}
            >
              <HelpCircle className="h-4 w-4" />
            </Button>
            {showShortcuts && (
              <div className="absolute right-0 z-30 mt-1.5 w-64 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs shadow-xl">
                <p className="mb-2 font-semibold text-[var(--mandali-gold)]">Studio Keyboard Shortcuts</p>
                <div className="space-y-1.5 text-[var(--text-secondary)]">
                  <div className="flex justify-between"><span>Play / Pause</span><kbd className="rounded bg-[var(--bg-canvas)] px-1.5 font-mono">Space</kbd></div>
                  <div className="flex justify-between"><span>Nudge ±1s (±5s)</span><kbd className="rounded bg-[var(--bg-canvas)] px-1.5 font-mono">← / →</kbd></div>
                  <div className="flex justify-between"><span>Drop Marker</span><kbd className="rounded bg-[var(--bg-canvas)] px-1.5 font-mono">M</kbd></div>
                  <div className="flex justify-between"><span>Set Selection In / Out</span><kbd className="rounded bg-[var(--bg-canvas)] px-1.5 font-mono">I / O</kbd></div>
                  <div className="flex justify-between"><span>Toggle Loop Range</span><kbd className="rounded bg-[var(--bg-canvas)] px-1.5 font-mono">L</kbd></div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Cold-start Smart Empty State */}
      {tracks.length === 0 ? (
        <Panel className="border-dashed p-10 text-center">
          <div className="mx-auto max-w-lg space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold)]">
              <AudioWaveform className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Bring Your Soundstage Offline
              </h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Drop a BGM track, dialogue take, or SFX stem anywhere here — or record a scratch Tenglish VO take right from your laptop mic to spot against your screenplay.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <Button variant="primary" size="md" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
                <Upload className="h-4 w-4" />
                Choose Audio File
              </Button>
              <Button variant="gold" size="md" onClick={() => setRecorderOpen(true)}>
                <Mic className="h-4 w-4" />
                Record Scratch VO
              </Button>
              <Button variant="secondary" size="md" onClick={handleScanLocal} disabled={scanning}>
                <FolderSearch className="h-4 w-4" />
                Scan Project audio/ Folder
              </Button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Supports WAV, MP3, OGG, M4A, AAC, FLAC &amp; WebM • Local-first storage inside {project.slug}/audio/
            </p>
          </div>
        </Panel>
      ) : (
        /* 3-Pane Spotting Workspace */
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* LEFT PANE: Track Library */}
          <Panel className="flex flex-col p-3 lg:col-span-3 xl:col-span-2">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Tracks ({tracks.length})
              </span>
              <button
                type="button"
                onClick={handleScanLocal}
                className="text-[11px] text-[var(--mandali-gold)] hover:underline"
                title="Scan local audio/ folder for Idea Vault voice sparks"
              >
                + Scan
              </button>
            </div>

            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <Input
                value={trackSearch}
                onChange={(e) => setTrackSearch(e.target.value)}
                placeholder="Filter tracks..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            <div className="mb-2.5 flex flex-wrap gap-1">
              {[
                { key: 'all', label: 'All' },
                { key: 'dialogue_vo', label: 'VO' },
                { key: 'bgm_score', label: 'BGM' },
                { key: 'sfx', label: 'SFX' },
                { key: 'voice_spark', label: 'Spark' },
              ].map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setRoleFilter(pill.key)}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                    roleFilter === pill.key
                      ? 'bg-[var(--mandali-gold)] text-[#111216]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="max-h-[540px] space-y-1.5 overflow-y-auto pr-0.5">
              {filteredTracks.map((tr) => {
                const roleMeta = getRoleMeta(tr.role);
                const selected = tr.id === activeTrack?.id;
                return (
                  <div
                    key={tr.id}
                    onClick={() => setActiveTrackId(tr.id)}
                    className={`group relative cursor-pointer rounded-[5px] border p-2 transition-colors ${
                      selected
                        ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)]/60'
                    }`}
                  >
                    <div
                      className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r"
                      style={{ backgroundColor: roleMeta.color }}
                    />
                    <div className="pl-2">
                      {editingTrackId === tr.id ? (
                        <input
                          autoFocus
                          value={editingTrackTitle}
                          onChange={(e) => setEditingTrackTitle(e.target.value)}
                          onBlur={() => handleRenameTrack(tr.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleRenameTrack(tr.id);
                            if (e.key === 'Escape') setEditingTrackId(null);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="w-full rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] outline-none ring-1 ring-[var(--mandali-gold)]"
                        />
                      ) : (
                        <div className="flex items-start justify-between gap-1">
                          <p
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setEditingTrackId(tr.id);
                              setEditingTrackTitle(tr.title);
                            }}
                            className="truncate text-xs font-medium text-[var(--text-primary)]"
                            title={`${tr.title} (double-click to rename)`}
                          >
                            {tr.title}
                          </p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteTrack(tr);
                            }}
                            className="opacity-0 transition-opacity group-hover:opacity-100 text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                            aria-label={`Delete ${tr.title}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                      <div className="mt-1 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                        <span style={{ color: roleMeta.color }} className="font-semibold">
                          {roleMeta.shortLabel}
                        </span>
                        <span className="font-mono">
                          {tr.duration_ms > 0 ? formatExactMs(tr.duration_ms) : '--:--'}
                        </span>
                      </div>
                      {(tr.bpm || tr.lufs_integrated !== null || tr.file_size_bytes > 0) && (
                        <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] text-[var(--text-muted)]">
                          {tr.bpm ? <span>{tr.bpm} BPM</span> : null}
                          {tr.lufs_integrated !== null && tr.lufs_integrated !== undefined ? (
                            <span>{tr.lufs_integrated.toFixed(1)} LUFS</span>
                          ) : null}
                          <span>{formatBytesCompact(tr.file_size_bytes)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>

          {/* CENTER PANE: Waveform Stage + Transport + Markers / Analysis */}
          <div className="space-y-3 lg:col-span-5 xl:col-span-6">
            {activeTrack && (
              <>
                <Panel className="p-3">
                  {/* Track Metadata & Analyzer Strip */}
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                        {activeTrack.title}
                      </h2>
                      <select
                        value={activeTrack.role || 'bgm_score'}
                        onChange={(e) => handleRoleChange(activeTrack.id, e.target.value as AudioRoleKey)}
                        className="h-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-[11px] font-medium text-[var(--text-primary)] focus:border-[var(--mandali-gold)] focus:outline-none"
                        aria-label="Track Role"
                      >
                        {AUDIO_ROLES.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </select>

                      {activeTrack.lufs_integrated !== null && activeTrack.lufs_integrated !== undefined && (
                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] font-medium ${
                            activeTrack.true_peak_db !== null && activeTrack.true_peak_db >= -0.3
                              ? 'bg-[var(--mithra-red-soft)] text-[var(--status-danger)]'
                              : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                          }`}
                          title="Measured via ffmpeg ebur128 (Streaming loudness target ~ -14 LUFS)"
                        >
                          {activeTrack.true_peak_db !== null && activeTrack.true_peak_db >= -0.3 && (
                            <AlertTriangle className="h-3 w-3" />
                          )}
                          {activeTrack.lufs_integrated.toFixed(1)} LUFS
                          {activeTrack.true_peak_db !== null ? ` • ${activeTrack.true_peak_db.toFixed(1)} dBTP` : ''}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button variant="secondary" size="sm" onClick={handleTapTempo} title="Tap repeatedly to detect BPM">
                        <Activity className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
                        {tapBpmDisplay ? `${tapBpmDisplay} BPM` : 'Tap BPM'}
                      </Button>

                      {/* Analyze Popover */}
                      <div className="relative">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={analyzing}
                          onClick={() => {
                            setShowAnalyzeMenu((v) => !v);
                            setShowExportMenu(false);
                            setShowShortcuts(false);
                          }}
                        >
                          <Sparkles className="h-3.5 w-3.5 text-[var(--mandali-gold)]" />
                          {analyzing ? 'Analyzing...' : 'Analyze'}
                          <ChevronDown className="h-3 w-3" />
                        </Button>
                        {showAnalyzeMenu && (
                          <div className="absolute right-0 z-30 mt-1.5 w-64 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 shadow-xl">
                            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--mandali-gold)]">
                              Local Audio Analyzers
                            </p>
                            <div className="mb-2 grid grid-cols-2 gap-1.5 text-[10px]">
                              <div>
                                <span className="text-[var(--text-muted)]">Silence dB</span>
                                <Input
                                  type="number"
                                  value={silenceDb}
                                  onChange={(e) => setSilenceDb(Number(e.target.value) || -35)}
                                  className="mt-0.5 h-7 text-xs"
                                />
                              </div>
                              <div>
                                <span className="text-[var(--text-muted)]">Min Dur (s)</span>
                                <Input
                                  type="number"
                                  step="0.1"
                                  value={minSilenceSec}
                                  onChange={(e) => setMinSilenceSec(Number(e.target.value) || 0.45)}
                                  className="mt-0.5 h-7 text-xs"
                                />
                              </div>
                            </div>
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => handleAnalyze('loudness')}
                                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                              >
                                <span>Loudness &amp; Silences</span>
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  {caps.ffmpeg ? 'ffmpeg' : 'no ffmpeg'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAnalyze('beats')}
                                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                              >
                                <span>Beats &amp; Impact Hits</span>
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  {caps.librosa ? 'librosa' : 'optional'}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={!caps.faster_whisper || analyzing}
                                onClick={() => handleAnalyze('transcribe')}
                                title={
                                  caps.faster_whisper
                                    ? 'Generate Auto-SRT captions offline via faster-whisper'
                                    : 'pip install faster-whisper (requires CUDA 12 + cuDNN 9 for GPU)'
                                }
                                data-testid="audio-auto-srt-btn"
                                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45 disabled:cursor-not-allowed"
                              >
                                <span>Auto-SRT (Whisper)</span>
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  {caps.faster_whisper ? 'whisper' : 'needs whisper'}
                                </span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* WaveSurfer v7 Stage */}
                  <WaveformStage
                    projectId={project.id}
                    track={activeTrack}
                    markers={trackMarkers}
                    sections={trackSections}
                    zoom={zoom}
                    playbackRate={playbackRate}
                    volume={volume}
                    muted={muted}
                    loopSelection={loopSelection}
                    showBeats={showBeats}
                    showSilences={showSilences}
                    showSpectrogram={showSpectrogram}
                    selectedRegion={selectedRegion}
                    onReady={(durMs) => {
                      if (durMs > 0) setDurationMs(durMs);
                    }}
                    onTimeUpdate={(ms) => setCurrentMs(ms)}
                    onPlayState={(playing) => setIsPlaying(playing)}
                    onRegionSelected={(startSec, endSec) => setSelectedRegion({ startSec, endSec })}
                    onZoomChange={(px) => setZoom(px)}
                    onMarkerClick={(id) => {
                      setEditingMarkerId(id);
                      const found = trackMarkers.find((m) => m.id === id);
                      if (found) setEditingMarkerTitle(found.title);
                    }}
                    onHandleReady={(h) => {
                      wsHandleRef.current = h;
                    }}
                  />

                  {/* Transport Bar */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="gold"
                        size="sm"
                        onClick={() => wsHandleRef.current?.playPause()}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                      >
                        {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        {isPlaying ? 'Pause' : 'Play'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => wsHandleRef.current?.stop()}
                        aria-label="Stop"
                      >
                        <Square className="h-3 w-3" />
                      </Button>
                      <Button
                        variant={loopSelection ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => setLoopSelection((v) => !v)}
                        title="Loop active selection (L)"
                      >
                        <Repeat className="h-3.5 w-3.5" />
                      </Button>

                      <select
                        value={playbackRate}
                        onChange={(e) => setPlaybackRate(Number(e.target.value))}
                        className="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 font-mono text-[11px] text-[var(--text-primary)]"
                        aria-label="Playback speed"
                      >
                        {[0.75, 1, 1.25, 1.5].map((r) => (
                          <option key={r} value={r}>
                            {r}x
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => setMuted((m) => !m)}
                        className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        aria-label={muted ? 'Unmute' : 'Mute'}
                      >
                        {muted || volume === 0 ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => {
                          setMuted(false);
                          setVolume(Number(e.target.value));
                        }}
                        className="w-16 accent-[var(--mandali-gold)]"
                        aria-label="Volume"
                      />
                    </div>

                    {/* Dual Timecode + FPS */}
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                      <span className="font-semibold text-[var(--mandali-gold)]">
                        {formatExactMs(currentMs)}
                      </span>
                      <span className="text-[var(--text-muted)]">/</span>
                      <span className="text-[var(--text-secondary)]">
                        {formatExactMs(durationMs || activeTrack.duration_ms)}
                      </span>
                      <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                        {formatSmpte(currentMs / 1000, fps)}
                      </span>
                      <select
                        value={fps}
                        onChange={(e) => setFps(Number(e.target.value))}
                        className="h-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1 text-[10px] text-[var(--text-muted)]"
                        aria-label="Timecode FPS"
                      >
                        {FPS_OPTIONS.map((f) => (
                          <option key={f} value={f}>
                            {f} fps
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Zoom & Overlay Toggles */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)]/70 pt-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowBeats((v) => !v)}
                        className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                          showBeats
                            ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Beats ({parsedBeats.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSilences((v) => !v)}
                        className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                          showSilences
                            ? 'bg-[var(--bg-hover)] text-[var(--text-primary)] ring-1 ring-white/25'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Silences ({parsedSilences.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSpectrogram((v) => !v)}
                        className={`rounded px-2 py-0.5 text-[11px] transition-colors ${
                          showSpectrogram
                            ? 'bg-[var(--mithra-red-soft)] text-[var(--text-primary)] ring-1 ring-[var(--mithra-red)]'
                            : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Spectrogram
                      </button>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <span>Zoom</span>
                      <input
                        type="range"
                        min={10}
                        max={280}
                        value={zoom}
                        onChange={(e) => setZoom(Number(e.target.value))}
                        className="w-24 accent-[var(--mandali-gold)]"
                        aria-label="Waveform Zoom"
                      />
                    </div>
                  </div>

                  {/* Active Selection Strip */}
                  {selectedRegion && selectedRegion.endSec > selectedRegion.startSec && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[var(--mandali-gold)]/40 bg-[var(--mandali-gold-soft)] px-2.5 py-1.5 text-xs">
                      <span className="font-mono text-[11px] text-[var(--text-primary)]">
                        Range: {formatExactMs(selectedRegion.startSec * 1000)} → {formatExactMs(selectedRegion.endSec * 1000)} (
                        {(selectedRegion.endSec - selectedRegion.startSec).toFixed(2)}s)
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            wsHandleRef.current?.playRange(selectedRegion.startSec, selectedRegion.endSec)
                          }
                        >
                          <Play className="h-3 w-3" />
                          Play Range
                        </Button>
                        {SECTION_PRESETS.slice(0, 3).map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => handleSaveSelectionAsSection(p.label, p.color)}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--mandali-gold)]"
                          >
                            + {p.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setSelectedRegion(null)}
                          className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Quick Marker Drop Bar */}
                  <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] pt-2.5 sm:grid-cols-[120px_1fr_104px_auto] sm:items-center">
                    <Select
                      value={mCategory}
                      onChange={(e) => setMCategory(e.target.value)}
                      className="h-8 text-xs"
                      aria-label="Marker category"
                    >
                      {MARKER_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </Select>
                    <Input
                      value={mTitle}
                      onChange={(e) => setMTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleDropMarker();
                      }}
                      placeholder="Marker label (or press M at playhead)..."
                      className="h-8 text-xs"
                    />
                    <Select
                      value={mSceneId}
                      onChange={(e) => setMSceneId(e.target.value)}
                      className="h-8 text-xs"
                      aria-label="Marker scene link"
                    >
                      <option value="">Any Scene</option>
                      {scenes.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          Sc {sc.scene_number}
                        </option>
                      ))}
                    </Select>
                    <Button variant="primary" size="sm" onClick={() => handleDropMarker()}>
                      <Bookmark className="h-3.5 w-3.5" />
                      Drop Marker
                    </Button>
                  </div>
                </Panel>

                {/* Markers / Sections / Analysis Inspector */}
                <Panel className="p-3">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                    <div className="flex items-center gap-1">
                      {[
                        { key: 'markers' as const, label: `Markers (${trackMarkers.length})` },
                        { key: 'sections' as const, label: `Sections (${trackSections.length})` },
                        {
                          key: 'analysis' as const,
                          label: `Analysis (${parsedBeats.length + parsedSilences.length})`,
                        },
                      ].map((tab) => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setInspectorTab(tab.key)}
                          className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                            inspectorTab === tab.key
                              ? 'bg-[var(--mandali-gold)] text-[#111216]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {inspectorTab === 'markers' && (
                      <Input
                        value={markerSearch}
                        onChange={(e) => setMarkerSearch(e.target.value)}
                        placeholder="Search markers..."
                        className="h-7 w-44 text-xs"
                      />
                    )}
                  </div>

                  {inspectorTab === 'markers' && (
                    <div className="max-h-[260px] space-y-1.5 overflow-y-auto">
                      {filteredMarkers.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                          No markers spotted yet. Play the track and press <kbd className="rounded bg-[var(--bg-canvas)] px-1 font-mono">M</kbd> to stamp a cue.
                        </p>
                      ) : (
                        filteredMarkers.map((mk) => {
                          const linkedShot = shots.find((s) => s.id === mk.shot_id);
                          return (
                            <div
                              key={mk.id}
                              className="flex items-center justify-between gap-2 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 hover:border-[var(--mandali-gold)]/50"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: mk.color || '#D1A75A' }}
                                />
                                <button
                                  type="button"
                                  onClick={() => wsHandleRef.current?.seekToSec((mk.timestamp_ms || 0) / 1000)}
                                  className="shrink-0 font-mono text-[11px] font-semibold text-[var(--mandali-gold)] hover:underline"
                                >
                                  {formatExactMs(mk.timestamp_ms)}
                                </button>
                                <Badge tone="muted">{mk.category}</Badge>

                                {editingMarkerId === mk.id ? (
                                  <input
                                    autoFocus
                                    value={editingMarkerTitle}
                                    onChange={(e) => setEditingMarkerTitle(e.target.value)}
                                    onBlur={() => handleSaveMarkerEdit(mk.id)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleSaveMarkerEdit(mk.id);
                                      if (e.key === 'Escape') setEditingMarkerId(null);
                                    }}
                                    className="flex-1 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] outline-none ring-1 ring-[var(--mandali-gold)]"
                                  />
                                ) : (
                                  <span
                                    onDoubleClick={() => {
                                      setEditingMarkerId(mk.id);
                                      setEditingMarkerTitle(mk.title);
                                    }}
                                    className="truncate text-xs text-[var(--text-primary)]"
                                    title="Double-click to rename"
                                  >
                                    {mk.title}
                                  </span>
                                )}
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5">
                                {mk.shot_id ? (
                                  <button
                                    type="button"
                                    onClick={() => onNavigate?.('shot-list')}
                                    className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                                  >
                                    <Camera className="h-3 w-3" />
                                    {linkedShot ? `Shot ${linkedShot.shot_number}` : 'Shot Linked'}
                                  </button>
                                ) : (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => handleSpawnShot(mk)}
                                    title="Create a Shot List entry at this audio cue"
                                  >
                                    <Plus className="h-3 w-3" />
                                    Spawn Shot
                                  </Button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMarker(mk)}
                                  className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                                  aria-label={`Delete marker ${mk.title}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {inspectorTab === 'sections' && (
                    <div className="max-h-[260px] space-y-1.5 overflow-y-auto">
                      {trackSections.length === 0 ? (
                        <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                          Drag across the waveform to select a span, then click a section preset (+ Intro / + Buildup / + Drop).
                        </p>
                      ) : (
                        trackSections.map((sec) => (
                          <div
                            key={sec.id}
                            className="flex items-center justify-between gap-2 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
                          >
                            <div className="flex items-center gap-2">
                              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: sec.color }} />
                              <span className="text-xs font-medium text-[var(--text-primary)]">{sec.title}</span>
                              <button
                                type="button"
                                onClick={() => wsHandleRef.current?.playRange(sec.start_ms / 1000, sec.end_ms / 1000)}
                                className="font-mono text-[11px] text-[var(--mandali-gold)] hover:underline"
                              >
                                {formatExactMs(sec.start_ms)} – {formatExactMs(sec.end_ms)}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteSection(sec)}
                              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                              aria-label={`Delete section ${sec.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {inspectorTab === 'analysis' && (
                    <div className="max-h-[260px] space-y-3 overflow-y-auto text-xs">
                      <div className="grid grid-cols-3 gap-2 rounded bg-[var(--bg-canvas)] p-2.5">
                        <div>
                          <span className="text-[10px] text-[var(--text-muted)]">Integrated Loudness</span>
                          <p className="font-mono font-semibold text-[var(--text-primary)]">
                            {activeTrack.lufs_integrated !== null && activeTrack.lufs_integrated !== undefined
                              ? `${activeTrack.lufs_integrated.toFixed(1)} LUFS`
                              : 'Not analyzed'}
                          </p>
                        </div>
                        <div>
                          <span className="text-[10px] text-[var(--text-muted)]">True Peak</span>
                          <p className="font-mono font-semibold text-[var(--text-primary)]">
                            {activeTrack.true_peak_db !== null && activeTrack.true_peak_db !== undefined
                              ? `${activeTrack.true_peak_db.toFixed(1)} dBTP`
                              : 'Not analyzed'}
                          </p>
                        </div>
                        <div>
                          <span className="text-[10px] text-[var(--text-muted)]">Tempo / Spec</span>
                          <p className="font-mono font-semibold text-[var(--text-primary)]">
                            {activeTrack.bpm ? `${activeTrack.bpm} BPM` : '—'} •{' '}
                            {activeTrack.sample_rate ? `${Math.round(activeTrack.sample_rate / 1000)}kHz` : '—'}
                          </p>
                        </div>
                      </div>

                      {parsedSilences.length > 0 && (
                        <div>
                          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                            Detected Silences ({parsedSilences.length})
                          </p>
                          <div className="space-y-1">
                            {parsedSilences.slice(0, 25).map((sil, i) => (
                              <div
                                key={`${sil.start_sec}-${i}`}
                                className="flex items-center justify-between rounded bg-[var(--bg-canvas)] px-2 py-1"
                              >
                                <button
                                  type="button"
                                  onClick={() => wsHandleRef.current?.seekToSec(sil.start_sec)}
                                  className="font-mono text-[11px] text-[var(--mandali-gold)] hover:underline"
                                >
                                  {formatExactMs(sil.start_sec * 1000)} → {formatExactMs(sil.end_sec * 1000)} ({sil.duration_sec}s)
                                </button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    handleDropMarker({
                                      title: `Cut @ Silence (${sil.duration_sec}s)`,
                                      category: 'cut',
                                      timestampMs: Math.round(sil.start_sec * 1000),
                                    })
                                  }
                                >
                                  <Scissors className="h-3 w-3" />
                                  Cut Marker
                                </Button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {parsedTranscript.length > 0 && (
                        <div>
                          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                            Local Whisper Transcript ({parsedTranscript.length})
                          </p>
                          <div className="space-y-1">
                            {parsedTranscript.map((seg, i) => (
                              <div
                                key={`${seg.start_sec}-${i}`}
                                onClick={() => wsHandleRef.current?.seekToSec(seg.start_sec)}
                                className="cursor-pointer rounded bg-[var(--bg-canvas)] px-2 py-1.5 hover:bg-[var(--bg-elevated)]"
                              >
                                <span className="mr-2 font-mono text-[10px] text-[var(--mandali-gold)]">
                                  {formatExactMs(seg.start_sec * 1000)}
                                </span>
                                <span className="font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-xs text-[var(--text-primary)]">
                                  {seg.text}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </Panel>
              </>
            )}
          </div>

          {/* RIGHT PANE: Screenplay Spotting Queue */}
          <Panel className="flex flex-col p-3 lg:col-span-4">
            <div className="mb-2.5 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--mandali-gold)]">
                  Screenplay Spotting Queue
                </h3>
                <p className="text-[10px] text-[var(--text-muted)]">
                  Press <kbd className="rounded bg-[var(--bg-canvas)] px-1 font-mono">I</kbd>/<kbd className="rounded bg-[var(--bg-canvas)] px-1 font-mono">O</kbd> or drag waveform to lock audio timing
                </p>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const cur = Number((wsHandleRef.current?.getCurrentSec() ?? currentMs / 1000).toFixed(3));
                    setSelectedRegion((prev) => ({
                      startSec: cur,
                      endSec: prev && prev.endSec > cur ? prev.endSec : Number((cur + 2).toFixed(3)),
                    }));
                  }}
                  title="Stamp In point at playhead (I)"
                >
                  In
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const cur = Number((wsHandleRef.current?.getCurrentSec() ?? currentMs / 1000).toFixed(3));
                    setSelectedRegion((prev) => {
                      const s = prev && prev.startSec < cur ? prev.startSec : Math.max(0, Number((cur - 2).toFixed(3)));
                      return { startSec: s, endSec: Math.max(s + 0.1, cur) };
                    });
                  }}
                  title="Stamp Out point at playhead (O)"
                >
                  Out
                </Button>
              </div>
            </div>

            <div className="mb-2.5 flex gap-1">
              <button
                type="button"
                onClick={() => setQueueTab('dialogue')}
                className={`flex-1 rounded py-1 text-xs font-medium transition-colors ${
                  queueTab === 'dialogue'
                    ? 'bg-[var(--bg-elevated)] text-[var(--mandali-gold)] ring-1 ring-[var(--mandali-gold)]/40'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Dialogue Lines ({spotting.dialogue_lines.length})
              </button>
              <button
                type="button"
                onClick={() => setQueueTab('cues')}
                className={`flex-1 rounded py-1 text-xs font-medium transition-colors ${
                  queueTab === 'cues'
                    ? 'bg-[var(--bg-elevated)] text-[var(--mandali-gold)] ring-1 ring-[var(--mandali-gold)]/40'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                SFX / BGM Cues ({spotting.cues.length})
              </button>
            </div>

            <div className="max-h-[540px] space-y-2 overflow-y-auto pr-0.5">
              {queueTab === 'dialogue' ? (
                spotting.dialogue_lines.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                    No Screenplay dialogue lines yet. Write dialogue in Screenplay to spot recordings here.
                  </p>
                ) : (
                  spotting.dialogue_lines.map((line) => {
                    const locked = line.lock || locks.find((l) => l.line_ref === line.line_ref) || null;
                    const isFocused = selectedQueueRef === line.line_ref;
                    return (
                      <div
                        key={line.line_ref}
                        onClick={() => setSelectedQueueRef(line.line_ref)}
                        className={`rounded-[6px] border p-2.5 transition-colors ${
                          isFocused
                            ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)]'
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                              Sc {line.scene_number}
                            </span>
                            <span className="text-xs font-semibold text-[var(--mandali-gold)]">
                              {line.character}
                              {line.extension ? ` (${line.extension})` : ''}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[var(--text-muted)]">
                            est ~{line.est_sec}s
                          </span>
                        </div>

                        <p className="font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-xs leading-relaxed text-[var(--text-primary)]">
                          {line.text}
                        </p>

                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                          {locked ? (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  wsHandleRef.current?.playRange(locked.start_sec, locked.end_sec);
                                }}
                                className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                              >
                                <Play className="h-2.5 w-2.5" />
                                Locked {formatExactMs(locked.start_sec * 1000)}–{formatExactMs(locked.end_sec * 1000)}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleUnlockSpotting(locked.id);
                                }}
                                className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                              >
                                <Link2Off className="h-3 w-3" />
                                Unlock
                              </button>
                            </>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleLockSpottingItem(line);
                              }}
                            >
                              <Link2 className="h-3 w-3 text-[var(--mandali-gold)]" />
                              Lock Selected Region
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )
              ) : spotting.cues.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Add inline <code className="rounded bg-[var(--bg-canvas)] px-1 font-mono">[[SFX: alarm buzz]]</code> or{' '}
                  <code className="rounded bg-[var(--bg-canvas)] px-1 font-mono">[[BGM: tension pulse]]</code> cues in Screenplay to spot them here.
                </p>
              ) : (
                spotting.cues.map((cue) => {
                  const locked = cue.lock || locks.find((l) => l.line_ref === cue.line_ref) || null;
                  return (
                    <div
                      key={cue.line_ref}
                      className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5"
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <Badge tone="gold">{cue.cue_type}</Badge>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">Sc {cue.scene_number}</span>
                      </div>
                      <p className="font-['Noto_Sans_Telugu','Plus_Jakarta_Sans',sans-serif] text-xs text-[var(--text-primary)]">
                        {cue.text}
                      </p>
                      <div className="mt-2 flex items-center justify-between">
                        {locked ? (
                          <>
                            <button
                              type="button"
                              onClick={() => wsHandleRef.current?.playRange(locked.start_sec, locked.end_sec)}
                              className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300"
                            >
                              <Play className="h-2.5 w-2.5" />
                              {formatExactMs(locked.start_sec * 1000)}–{formatExactMs(locked.end_sec * 1000)}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUnlockSpotting(locked.id)}
                              className="text-[10px] text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                            >
                              Unlock
                            </button>
                          </>
                        ) : (
                          <Button variant="secondary" size="sm" onClick={() => handleLockSpottingItem(cue)}>
                            <Link2 className="h-3 w-3 text-[var(--mandali-gold)]" />
                            Lock Selected Region
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Panel>
        </div>
      )}

      <VoiceRecorderModal
        open={recorderOpen}
        projectId={project.id}
        scenes={scenes}
        onClose={() => setRecorderOpen(false)}
        onUploaded={(tr) => {
          toast.success(`Saved recording '${tr.title}'.`);
          loadAll(tr.id);
        }}
      />
    </div>
  );
};
