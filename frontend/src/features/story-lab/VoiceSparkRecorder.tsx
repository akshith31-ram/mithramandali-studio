import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff, Square, Trash2, Check, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { studioFetch } from '@/lib/api';

interface VoiceSparkRecorderProps {
  disabled?: boolean;
  onAttachAudio: (file: File) => void;
  onDictateTranscript?: (text: string) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function pickSupportedAudioMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'audio/webm', ext: 'webm' };
  }
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

export const VoiceSparkRecorder: React.FC<VoiceSparkRecorderProps> = ({
  disabled = false,
  onAttachAudio,
  onDictateTranscript,
}) => {
  const [recording, setRecording] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levelBars, setLevelBars] = useState<number[]>([0.18, 0.25, 0.2, 0.3, 0.22, 0.28, 0.2, 0.16]);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedExt, setRecordedExt] = useState('webm');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [whisperAvailable, setWhisperAvailable] = useState(false);
  const [transcribing, setTranscribing] = useState(false);

  useEffect(() => {
    studioFetch('/api/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setWhisperAvailable(Boolean(d.whisper));
      })
      .catch(() => setWhisperAvailable(false));
  }, []);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const speechRef = useRef<SpeechRecognitionLike | null>(null);

  const supportsMediaRecorder = useMemo(
    () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined',
    []
  );

  const supportsSpeechDictation = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  const stopMeterAndStream = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopMeterAndStream();
      if (speechRef.current) {
        try {
          speechRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startRecording = async () => {
    setErrorMsg('');
    if (!supportsMediaRecorder) {
      setErrorMsg('Browser microphone recording is unavailable here.');
      return;
    }
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setRecordedBlob(null);
    setSeconds(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const { mimeType, ext } = pickSupportedAudioMime();
      setRecordedExt(ext);
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        setRecordedBlob(blob);
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);
        stopMeterAndStream();
        setRecording(false);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000);

      // Lightweight local Web Audio level meter
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 32;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteFrequencyData(data);
          const bars = Array.from({ length: 8 }, (_, i) => {
            const val = data[i % data.length] || 0;
            return Math.max(0.15, Math.min(1, val / 180));
          });
          setLevelBars(bars);
          rafRef.current = window.requestAnimationFrame(tick);
        };
        rafRef.current = window.requestAnimationFrame(tick);
      }
    } catch (err) {
      stopMeterAndStream();
      setRecording(false);
      setErrorMsg(err instanceof Error ? err.message : 'Microphone access was denied or unavailable.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopMeterAndStream();
      setRecording(false);
    }
  };

  const toggleDictation = () => {
    if (!supportsSpeechDictation || !onDictateTranscript) return;
    setErrorMsg('');
    if (dictating && speechRef.current) {
      try {
        speechRef.current.stop();
      } catch {
        // ignore
      }
      setDictating(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    const recog = new Ctor();
    recog.continuous = true;
    recog.interimResults = false;
    recog.lang = 'en-IN';
    recog.onresult = (ev) => {
      let chunk = '';
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        if (ev.results[i].isFinal) {
          chunk += `${ev.results[i][0].transcript} `;
        }
      }
      if (chunk.trim()) onDictateTranscript(chunk.trim());
    };
    recog.onerror = () => setDictating(false);
    recog.onend = () => setDictating(false);
    speechRef.current = recog;
    recog.start();
    setDictating(true);
  };

  const handleWhisperTranscribe = async () => {
    if (!recordedBlob || !onDictateTranscript) return;
    setTranscribing(true);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('file', recordedBlob, `dictation.${recordedExt}`);
      const resp = await studioFetch('/api/media/transcribe', { method: 'POST', body: fd });
      if (resp.status === 501) {
        const info = await resp.json().catch(() => ({}));
        setErrorMsg(info.hint || 'pip install faster-whisper (requires CUDA 12 + cuDNN 9 for GPU)');
        return;
      }
      if (!resp.ok) throw new Error('Transcription failed');
      const data = await resp.json();
      if (data.text) onDictateTranscript(String(data.text));
      else setErrorMsg('No speech detected.');
    } catch {
      setErrorMsg('Offline transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const commitAudioFile = () => {
    if (!recordedBlob) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const cleanMime = (recordedBlob.type || `audio/${recordedExt}`).split(';')[0];
    const file = new File([recordedBlob], `voice-spark-${stamp}.${recordedExt}`, { type: cleanMime });
    onAttachAudio(file);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setRecordedBlob(null);
    setSeconds(0);
  };

  const discardAudio = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setRecordedBlob(null);
    setSeconds(0);
  };

  const formattedTime = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        {recording && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--mithra-red-soft)] px-2 py-0.5 text-[10px] font-mono-time text-[var(--mithra-red)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--mithra-red)] animate-pulse" />
            REC {formattedTime}
          </span>
        )}

        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {onDictateTranscript && (
            <Button
              type="button"
              size="sm"
              variant={dictating ? 'gold' : 'secondary'}
              disabled={disabled || (!supportsSpeechDictation && !whisperAvailable)}
              onClick={supportsSpeechDictation ? toggleDictation : () => void startRecording()}
              title={
                supportsSpeechDictation
                  ? 'Dictate into notes'
                  : whisperAvailable
                  ? 'Record voice spark then transcribe offline via faster-whisper'
                  : 'pip install faster-whisper (requires CUDA 12 + cuDNN 9 for GPU)'
              }
              data-testid="storylab-dictate-btn"
            >
              {dictating ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
              {dictating ? 'Stop Dictation' : 'Dictate'}
            </Button>
          )}
          {!recording ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={disabled || !supportsMediaRecorder}
              onClick={startRecording}
            >
              <Mic className="w-3 h-3 text-[var(--mithra-red)]" />
              Record Voice Spark
            </Button>
          ) : (
            <Button type="button" size="sm" variant="primary" onClick={stopRecording}>
              <Square className="w-3 h-3" />
              Stop ({formattedTime})
            </Button>
          )}
        </div>
      </div>

      {recording && (
        <div className="flex h-7 items-end gap-1 px-1" aria-label="Recording level meter">
          {levelBars.map((lvl, idx) => (
            <div
              key={idx}
              className="flex-1 rounded-sm bg-[var(--mithra-red)]/80 transition-all duration-75"
              style={{ height: `${Math.round(lvl * 100)}%` }}
            />
          ))}
        </div>
      )}

      {previewUrl && recordedBlob && !recording && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <audio src={previewUrl} controls className="h-8 flex-1 min-w-[180px]" />
          {onDictateTranscript && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!whisperAvailable || transcribing}
              onClick={() => void handleWhisperTranscribe()}
              title={
                whisperAvailable
                  ? 'Transcribe offline using faster-whisper'
                  : 'pip install faster-whisper (requires CUDA 12 + cuDNN 9 for GPU)'
              }
            >
              {transcribing ? 'Transcribing…' : 'Transcribe (Whisper)'}
            </Button>
          )}
          <Button type="button" size="sm" variant="gold" onClick={commitAudioFile}>
            <Check className="w-3 h-3" /> Attach Spark
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={discardAudio}>
            <Trash2 className="w-3 h-3" /> Discard
          </Button>
        </div>
      )}

      {errorMsg && <p className="text-[11px] text-[var(--mithra-red)]">{errorMsg}</p>}
    </div>
  );
};
