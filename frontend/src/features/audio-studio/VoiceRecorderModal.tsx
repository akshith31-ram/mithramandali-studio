import React, { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Square, Upload, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { AudioTrackItem, SceneItem } from '@/lib/types';
import { Button, FieldLabel, Input, Select } from '@/components/ui/primitives';
import { StudioVoiceRecorder } from '@/components/ui/StudioVoiceRecorder';
import { AUDIO_ROLES, AudioRoleKey, formatExactMs } from './audioUtils';

interface VoiceRecorderModalProps {
  open: boolean;
  projectId: string;
  scenes: SceneItem[];
  onClose: () => void;
  onUploaded: (track: AudioTrackItem) => void;
}

export const VoiceRecorderModal: React.FC<VoiceRecorderModalProps> = ({
  open,
  projectId,
  scenes,
  onClose,
  onUploaded,
}) => {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [title, setTitle] = useState('Scratch VO Take');
  const [role, setRole] = useState<AudioRoleKey>('dialogue_vo');
  const [sceneId, setSceneId] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);

  const cleanupMedia = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (timerRef.current) window.clearInterval(timerRef.current);
    rafRef.current = null;
    timerRef.current = null;
    try {
      recorderRef.current?.stop();
    } catch {
      // ignore if already stopped
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
  };

  useEffect(() => {
    if (!open) {
      cleanupMedia();
      setRecording(false);
      setLevel(0);
      setError('');
    }
    return () => {
      cleanupMedia();
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!open) return null;

  const startRecording = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is not supported in this browser environment.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const outBlob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
        setBlob(outBlob);
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(URL.createObjectURL(outBlob));
        setLevel(0);
      };

      // Live meter via Web Audio AnalyserNode
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length / 180;
          setLevel(Math.min(1, avg));
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }

      const startAt = Date.now();
      setElapsedMs(0);
      setBlob(null);
      recorder.start(200);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setElapsedMs(Date.now() - startAt);
      }, 80);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Microphone permission denied.');
      cleanupMedia();
    }
  };

  const stopRecording = () => {
    setRecording(false);
    cleanupMedia();
  };

  const handleSave = async () => {
    if (!blob) return;
    setSaving(true);
    setError('');
    try {
      const form = new FormData();
      const safeName = `${(title.trim() || 'scratch_vo').replace(/[^a-zA-Z0-9_-]+/g, '_')}.webm`;
      form.append('file', blob, safeName);
      form.append('title', title.trim() || 'Scratch VO Take');
      form.append('duration_ms', String(Math.max(100, elapsedMs)));
      form.append('role', role);
      form.append('scene_id', sceneId);
      form.append('source_type', 'recording');
      form.append('notes', 'Recorded offline inside Audio Studio');
      const created = await apiFetch<AudioTrackItem>(`/api/audio/${projectId}/tracks`, {
        method: 'POST',
        body: form,
      });
      onUploaded(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save recording.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/42 p-4 backdrop-blur-[6px]">
      <div className="w-full max-w-md lg-modal p-5">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-[5px] bg-[var(--mithra-red-soft)] text-[var(--mithra-red)]">
              <Mic className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Record Scratch VO</h3>
              <p className="text-[11px] text-[var(--text-muted)]">Capture offline guide dialogue or Tenglish temp takes</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            aria-label="Close voice recorder"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <FieldLabel>Take Title</FieldLabel>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Scene 1 - Ram Panic VO" />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <FieldLabel>Audio Role</FieldLabel>
              <Select value={role} onChange={(e) => setRole(e.target.value as AudioRoleKey)}>
                {AUDIO_ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Scene Link (Optional)</FieldLabel>
              <Select value={sceneId} onChange={(e) => setSceneId(e.target.value)}>
                <option value="">Unassigned</option>
                {scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    Sc {sc.scene_number}: {sc.scene_title || sc.slugline}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <StudioVoiceRecorder
            recording={recording}
            elapsedMs={elapsedMs}
            level={level}
            onStart={startRecording}
            onStop={stopRecording}
          />
          <div className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <span className="font-mono-time text-[var(--mandali-gold)]">
                {formatExactMs(elapsedMs)}
              </span>
              <span className="uppercase tracking-wider text-[var(--text-muted)]">
                {recording ? 'Recording Live' : blob ? 'Ready to Save' : 'Standby'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {!recording ? (
                <Button variant="primary" size="sm" onClick={startRecording} className="flex-1">
                  <Mic className="h-3.5 w-3.5" />
                  {blob ? 'Re-Record' : 'Start Recording'}
                </Button>
              ) : (
                <Button variant="danger" size="sm" onClick={stopRecording} className="flex-1">
                  <Square className="h-3.5 w-3.5" />
                  Stop Recording
                </Button>
              )}
              {blob && !recording && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setBlob(null);
                    setElapsedMs(0);
                    if (previewUrl) URL.revokeObjectURL(previewUrl);
                    setPreviewUrl('');
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </Button>
              )}
            </div>

            {previewUrl && !recording && (
              <div className="mt-3">
                <audio controls src={previewUrl} className="h-8 w-full" />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-[5px] border border-[var(--status-danger)]/40 bg-[var(--mithra-red-soft)] px-3 py-2 text-xs text-[var(--text-primary)]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="gold" size="sm" disabled={!blob || recording || saving} onClick={handleSave}>
              <Upload className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save to Studio'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
