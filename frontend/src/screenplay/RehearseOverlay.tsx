import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Download,
  Gauge,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { studioFetch } from '@/lib/api';
import { countWords, DEFAULT_SPEAKING_RATE } from './timecode';

export interface RehearseLine {
  id: string;
  label?: string;
  text: string;
  /** 'vo' = spoken bright text; 'note' = dimmed non-spoken director cue */
  kind?: 'vo' | 'note';
}

interface RehearseOverlayProps {
  open: boolean;
  title: string;
  lines: RehearseLine[];
  speakingRate: number;
  onSpeakingRateChange: (rate: number) => void;
  onClose: () => void;
}

export const RehearseOverlay: React.FC<RehearseOverlayProps> = ({
  open,
  title,
  lines,
  speakingRate,
  onSpeakingRateChange,
  onClose,
}) => {
  const [fontSize, setFontSize] = useState(40);
  const [speed, setSpeed] = useState(38);
  const [playing, setPlaying] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [lastTakeDurationSec, setLastTakeDurationSec] = useState<number | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [ttsReady, setTtsReady] = useState(false);
  const [ttsVoice, setTtsVoice] = useState<'en' | 'te'>('en');
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [hideNotes, setHideNotes] = useState(false);

  useEffect(() => {
    if (!open) return;
    studioFetch('/api/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setTtsReady(Boolean(d.tts));
      })
      .catch(() => setTtsReady(false));
  }, [open]);

  useEffect(() => {
    return () => {
      if (ttsAudioUrl) URL.revokeObjectURL(ttsAudioUrl);
    };
  }, [ttsAudioUrl]);

  const handleScratchVoice = async () => {
    const joined = nonEmptyLines.map((l) => l.text).join(' ').trim();
    if (!joined) {
      toast.info('Add VO lines first to preview Scratch Voice.');
      return;
    }
    setTtsLoading(true);
    try {
      const resp = await studioFetch('/api/media/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: joined.slice(0, 1200), voice: ttsVoice }),
      });
      if (resp.status === 501) {
        const info = await resp.json().catch(() => ({}));
        toast.info(info.hint || 'Install Piper + local .onnx voice model');
        return;
      }
      if (!resp.ok) throw new Error('TTS failed');
      const blob = await resp.blob();
      if (ttsAudioUrl) URL.revokeObjectURL(ttsAudioUrl);
      setTtsAudioUrl(URL.createObjectURL(blob));
      toast.success('Scratch Voice generated locally via Piper.');
    } catch {
      toast.error('Scratch Voice preview failed.');
    } finally {
      setTtsLoading(false);
    }
  };

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const recStartRef = useRef<number>(0);

  const nonEmptyLines = useMemo(
    () =>
      lines.filter(
        (l) =>
          (l.text || '').trim().length > 0 &&
          (!hideNotes || l.kind !== 'note')
      ),
    [lines, hideNotes]
  );

  // Calibrate Speaking Rate & VO Pace ONLY from spoken kind === 'vo' lines
  const spokenLines = useMemo(
    () => lines.filter((l) => (l.text || '').trim().length > 0 && l.kind !== 'note'),
    [lines]
  );

  const totalWords = useMemo(
    () => spokenLines.reduce((acc, l) => acc + countWords(l.text.replace(/["“”]/g, ' ')), 0),
    [spokenLines]
  );

  const calibratedRate = useMemo(() => {
    if (!lastTakeDurationSec || lastTakeDurationSec < 1 || totalWords <= 0) return null;
    const raw = totalWords / lastTakeDurationSec;
    return Math.round(Math.max(0.8, Math.min(5.0, raw)) * 100) / 100;
  }, [lastTakeDurationSec, totalWords]);

  const stopRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recStartRef.current > 0) {
      const elapsed = Math.max(0.5, (performance.now() - recStartRef.current) / 1000);
      setLastTakeDurationSec(elapsed);
      recStartRef.current = 0;
    }
    const rec = mediaRecRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setRecording(false);
  };

  useEffect(() => {
    if (!open) {
      setPlaying(false);
      setCountdown(null);
      stopRecording();
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      stopRecording();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  // Smooth auto-scroll rAF loop
  useEffect(() => {
    if (!open || !playing) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      const el = scrollerRef.current;
      const dt = Math.min(0.05, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;
      if (el) {
        el.scrollTop += speed * dt;
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
          setPlaying(false);
          return;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [open, playing, speed]);

  // 3-2-1 countdown timer
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      setCountdown(null);
      setPlaying(true);
      return;
    }
    const id = window.setTimeout(() => setCountdown((c) => (c === null ? null : c - 1)), 800);
    return () => window.clearTimeout(id);
  }, [countdown]);

  // Keyboard shortcuts: Space (play/pause), Escape (close)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        if (playing) {
          setPlaying(false);
        } else if (countdown === null) {
          setCountdown(3);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, playing, countdown, onClose]);

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
    } else if (countdown !== null) {
      setCountdown(null);
    } else {
      setCountdown(3);
    }
  };

  const handleReset = () => {
    setPlaying(false);
    setCountdown(null);
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  };

  const handleToggleRecord = async () => {
    setMicError(null);
    if (recording) {
      stopRecording();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicError('Microphone recording is unavailable in this environment.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecRef.current = rec;

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        setAudioUrl(URL.createObjectURL(blob));
        toast.success('VO take captured — calibrate pace or download .webm.');
      };

      rec.start();
      recStartRef.current = performance.now();
      setLastTakeDurationSec(null);
      setRecSeconds(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setMicError('Mic permission denied or no microphone detected.');
    }
  };

  const handleApplyCalibratedRate = () => {
    if (!calibratedRate) return;
    try {
      localStorage.setItem('mm_speaking_rate', String(calibratedRate));
    } catch {
      // ignore quota errors
    }
    onSpeakingRateChange(calibratedRate);
    toast.success(`VO pace updated to ${calibratedRate.toFixed(2)} words/sec.`);
  };

  const formatMmSs = (sec: number) => {
    const mm = Math.floor(sec / 60);
    const ss = sec % 60;
    return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex flex-col bg-[#09090B] text-zinc-100"
      data-testid="rehearse-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Rehearse Teleprompter"
    >
      {/* Top Theater Control Bar (solid dark — ZERO backdrop-blur) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-[#09090B] px-5 py-3">
        <div className="min-w-0">
          <div className="text-xs font-mono uppercase tracking-[0.18em] text-[#D4AF37]">
            Rehearse • Teleprompter
          </div>
          <div className="truncate text-sm font-semibold text-zinc-200">{title}</div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {/* Font Size */}
          <label className="flex items-center gap-1.5 text-zinc-400">
            <span className="font-mono text-[10px] uppercase">Size</span>
            <input
              type="range"
              min={24}
              max={64}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="w-20 accent-[#D4AF37]"
            />
            <span className="w-7 font-mono text-[10px] text-zinc-300">{fontSize}</span>
          </label>

          {/* Speed */}
          <label className="flex items-center gap-1.5 text-zinc-400">
            <span className="font-mono text-[10px] uppercase">Speed</span>
            <input
              type="range"
              min={12}
              max={120}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-20 accent-[#D4AF37]"
            />
            <span className="w-8 font-mono text-[10px] text-zinc-300">{speed}</span>
          </label>

          {/* Hide non-spoken NOTE lines toggle */}
          <label className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[10px] font-mono text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={hideNotes}
              onChange={(e) => setHideNotes(e.target.checked)}
              data-testid="rehearse-hide-notes-toggle"
              className="accent-[#D4AF37]"
            />
            Hide Notes
          </label>

          {/* Current Pace Readout */}
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-[10px] text-zinc-300">
            <Gauge className="h-3 w-3 text-[#D4AF37]" />
            {(speakingRate || DEFAULT_SPEAKING_RATE).toFixed(2)} w/s
          </span>

          {/* Playback Controls */}
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-zinc-700 bg-zinc-900 px-3 text-zinc-200 hover:border-zinc-500 cursor-pointer"
            aria-label="Reset scroll"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleTogglePlay}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#D4AF37] px-4 font-semibold text-[#111215] hover:bg-[#E0BE4C] cursor-pointer"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? 'Pause' : countdown !== null ? `${countdown}…` : 'Play'}
          </button>

          {/* Mic VO Recorder */}
          <button
            type="button"
            onClick={handleToggleRecord}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 font-medium cursor-pointer ${
              recording
                ? 'border-[#C41E3A] bg-[#C41E3A]/20 text-red-200'
                : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-[#D4AF37]'
            }`}
          >
            {recording ? (
              <>
                <Square className="h-3 w-3 fill-current" /> Stop {formatMmSs(recSeconds)}
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5 text-[#D4AF37]" /> Record VO
              </>
            )}
          </button>

          {/* Optional Local Piper Scratch Voice */}
          <div className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-900 p-0.5">
            <select
              value={ttsVoice}
              onChange={(e) => setTtsVoice(e.target.value as 'en' | 'te')}
              aria-label="Scratch voice language"
              className="bg-transparent px-1.5 text-[10px] font-mono text-zinc-300 focus:outline-none cursor-pointer"
            >
              <option value="en" className="bg-zinc-900">EN</option>
              <option value="te" className="bg-zinc-900">TE</option>
            </select>
            <button
              type="button"
              disabled={!ttsReady || ttsLoading}
              onClick={() => void handleScratchVoice()}
              title={ttsReady ? 'Generate offline scratch voice preview via Piper' : 'Install Piper + local .onnx voice model'}
              data-testid="scratch-voice-btn"
              className="inline-flex h-7 items-center gap-1 rounded-full bg-zinc-800 px-2.5 text-[11px] font-medium text-zinc-200 hover:text-[#D4AF37] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              {ttsLoading ? 'Synthesizing…' : 'Scratch Voice'}
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500 cursor-pointer"
            aria-label="Close Rehearse"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Countdown Overlay */}
      {countdown !== null && countdown > 0 && (
        <div className="pointer-events-none fixed inset-0 z-[130] flex items-center justify-center">
          <div className="text-[120px] font-bold font-mono text-[#D4AF37] drop-shadow-2xl">
            {countdown}
          </div>
        </div>
      )}

      {/* Center Eye-Line Guide */}
      <div className="pointer-events-none fixed left-0 right-0 top-[42%] z-10 border-t border-dashed border-[#D4AF37]/30" />

      {/* Teleprompter Scrolling Script */}
      <div
        ref={scrollerRef}
        className="flex-1 overflow-y-auto px-6 py-[24vh] sm:px-16"
        style={{ scrollBehavior: 'auto' }}
      >
        {nonEmptyLines.length === 0 ? (
          <div className="mx-auto max-w-2xl text-center text-zinc-500">
            <p className="text-lg font-medium">No VO lines available to rehearse.</p>
            <p className="mt-1 text-sm">Add VO lines in Edit beats or Dialogue in Write mode first.</p>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-10 pb-[40vh]">
            {nonEmptyLines.map((line) => {
              const isNote = line.kind === 'note';
              return (
                <div
                  key={line.id}
                  className={
                    isNote
                      ? 'space-y-1 pl-4 border-l-2 border-zinc-700 opacity-60'
                      : 'space-y-2 pl-4 border-l-2 border-[#D4AF37]'
                  }
                >
                  <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.18em]">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                        isNote
                          ? 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                          : 'bg-[#D4AF37]/20 text-[#D4AF37] border border-[#D4AF37]/40'
                      }`}
                    >
                      {isNote ? 'NOTE' : 'VO'}
                    </span>
                    {line.label && (
                      <span className={isNote ? 'text-zinc-500' : 'text-[#D4AF37]/80'}>
                        {line.label}
                      </span>
                    )}
                  </div>
                  <p
                    className={`font-telugu whitespace-pre-wrap ${
                      isNote ? 'italic text-zinc-400' : 'text-zinc-100'
                    }`}
                    style={{
                      fontFamily: '"Courier Prime", "Noto Sans Telugu", monospace',
                      fontSize: `${isNote ? Math.max(16, Math.round(fontSize * 0.52)) : fontSize}px`,
                      lineHeight: 1.84,
                    }}
                  >
                    {line.text}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Take & Speaking Rate Calibration Bar */}
      {(micError || audioUrl || ttsAudioUrl || calibratedRate !== null) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 bg-[#0E0F13] px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {micError && <span className="text-red-400">{micError}</span>}
            {ttsAudioUrl && (
              <div className="inline-flex items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-1">
                <span className="font-mono text-[10px] text-[#D4AF37]">Scratch VO</span>
                <audio controls src={ttsAudioUrl} className="h-7 max-w-[200px]" />
              </div>
            )}
            {audioUrl && (
              <>
                <audio controls src={audioUrl} className="h-8 max-w-[260px]" />
                <a
                  href={audioUrl}
                  download={`vo-take-${Date.now()}.webm`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900 px-3 text-zinc-200 hover:border-[#D4AF37]"
                >
                  <Download className="h-3.5 w-3.5" /> Save .webm
                </a>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(audioUrl);
                    setAudioUrl(null);
                    setLastTakeDurationSec(null);
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-zinc-800 px-2.5 text-zinc-400 hover:text-red-400 cursor-pointer"
                  aria-label="Discard take"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>

          {calibratedRate !== null && lastTakeDurationSec !== null && (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-zinc-400">
                Measured: <strong className="text-zinc-100">{totalWords}</strong> words in{' '}
                <strong className="text-zinc-100">{lastTakeDurationSec.toFixed(1)}s</strong> ={' '}
                <strong className="text-[#D4AF37]">{calibratedRate.toFixed(2)} w/s</strong>
              </span>
              <button
                type="button"
                data-testid="apply-vo-pace-btn"
                onClick={handleApplyCalibratedRate}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#D4AF37] px-3.5 font-semibold text-[#111215] hover:bg-[#E0BE4C] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" /> Apply as my VO pace
              </button>
            </div>
          )}
        </div>
      )}
    </div>,
    document.body
  );
};
