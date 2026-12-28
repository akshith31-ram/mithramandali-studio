import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';

export interface TeleprompterLine {
  id: string;
  label?: string;
  text: string;
}

interface TeleprompterModalProps {
  open: boolean;
  title: string;
  lines: TeleprompterLine[];
  onClose: () => void;
}

export const TeleprompterModal: React.FC<TeleprompterModalProps> = ({
  open,
  title,
  lines,
  onClose,
}) => {
  const [fontSize, setFontSize] = useState(40);
  const [speed, setSpeed] = useState(38); // px/sec
  const [playing, setPlaying] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  const nonEmptyLines = useMemo(
    () => lines.filter((l) => (l.text || '').trim().length > 0),
    [lines]
  );

  // Clean up mic / rAF / object URLs on unmount or close
  const stopRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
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

  // Smooth auto-scroll loop when playing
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

  // 3-2-1 Countdown before rolling
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      setCountdown(null);
      setPlaying(true);
      return;
    }
    const t = window.setTimeout(() => setCountdown((c) => (c !== null ? c - 1 : null)), 800);
    return () => window.clearTimeout(t);
  }, [countdown]);

  // Space = Play/Pause, Esc = Close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.code === 'Space' && (e.target as HTMLElement)?.tagName !== 'INPUT') {
        e.preventDefault();
        if (playing) {
          setPlaying(false);
        } else if (countdown !== null) {
          setCountdown(null);
        } else {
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

  const handleStartRecording = async () => {
    setMicError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setMicError('Mic recording is not supported in this runtime.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType || 'audio/webm' });
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);
        toast.success('VO take captured — ready to preview or download.');
      };
      rec.start();
      setRecording(true);
      setRecSeconds(0);
      timerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      setMicError('Microphone permission denied or unavailable.');
    }
  };

  const handleDownloadTake = () => {
    if (!audioUrl) return;
    const a = document.createElement('a');
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vo-take';
    a.href = audioUrl;
    a.download = `${slug}-vo-${Date.now()}.webm`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success('Downloaded VO take (.webm)');
  };

  if (!open) return null;

  const recLabel = `${String(Math.floor(recSeconds / 60)).padStart(2, '0')}:${String(recSeconds % 60).padStart(2, '0')}`;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-[#09090B] text-[#F5F2EB] flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Director's Teleprompter"
    >
      {/* Top Control Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-white/10 bg-[#0D0E13]">
        <div className="flex items-center gap-3">
          <span className="text-xs font-mono uppercase tracking-[0.16em] text-[#D4AF37]">
            Teleprompter
          </span>
          <span className="text-sm font-semibold truncate max-w-[220px]">{title}</span>
          <span className="hidden md:inline text-[11px] text-white/45">
            Space Play/Pause • Esc Close
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-[11px] text-white/70">
            <span>Size {fontSize}px</span>
            <input
              type="range"
              min={22}
              max={68}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="w-20 accent-[#D4AF37]"
            />
          </label>

          <label className="inline-flex items-center gap-2 text-[11px] text-white/70">
            <span>Speed {speed}</span>
            <input
              type="range"
              min={12}
              max={120}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-20 accent-[#D4AF37]"
            />
          </label>

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>

          <button
            type="button"
            onClick={handleTogglePlay}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] cursor-pointer"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {playing ? 'Pause' : countdown !== null ? `Starting (${countdown})` : 'Roll'}
          </button>

          {!recording ? (
            <button
              type="button"
              onClick={handleStartRecording}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold bg-[#C41E3A] text-white hover:bg-[#D62846] cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5" /> Record VO
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold bg-[#C41E3A] text-white animate-pulse cursor-pointer"
            >
              <Square className="w-3 h-3" /> Stop ({recLabel})
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Teleprompter"
            className="h-8 w-8 rounded-full border border-white/15 bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Captured Take Strip */}
      {(audioUrl || micError) && (
        <div className="shrink-0 flex flex-wrap items-center justify-center gap-3 px-5 py-2 border-b border-white/10 bg-[#121319]">
          {micError && <span className="text-xs text-[#F87171]">{micError}</span>}
          {audioUrl && (
            <>
              <audio src={audioUrl} controls className="h-8 w-72" />
              <button
                type="button"
                onClick={handleDownloadTake}
                className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-semibold bg-[#D4AF37] text-[#111215] cursor-pointer"
              >
                <Download className="w-3 h-3" /> Save .webm
              </button>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(audioUrl);
                  setAudioUrl(null);
                }}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-xs border border-white/15 text-white/65 hover:text-white cursor-pointer"
              >
                <Trash2 className="w-3 h-3" /> Discard
              </button>
            </>
          )}
        </div>
      )}

      {/* Center Eye-Line Guide */}
      <div className="relative flex-1 overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-[30%] h-px bg-[#D4AF37]/30 z-10"
        />

        {/* Countdown Overlay */}
        {countdown !== null && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/45">
            <span className="text-8xl font-mono font-bold text-[#D4AF37] drop-shadow-2xl">
              {countdown}
            </span>
          </div>
        )}

        {/* Scrollable Lines */}
        <div
          ref={scrollerRef}
          className="h-full overflow-y-auto px-8 sm:px-20 md:px-32"
        >
          <div className="max-w-4xl mx-auto pt-[30vh] pb-[60vh] space-y-10 text-center">
            {nonEmptyLines.length === 0 ? (
              <p className="text-lg text-white/45">
                No VO or dialogue lines found yet. Add spoken lines in your script or AV Script first.
              </p>
            ) : (
              nonEmptyLines.map((ln) => (
                <div key={ln.id} className="space-y-2">
                  {ln.label && (
                    <div className="text-xs font-mono uppercase tracking-[0.18em] text-[#D4AF37]/75">
                      {ln.label}
                    </div>
                  )}
                  <p
                    className="font-['Courier_Prime','Noto_Sans_Telugu',monospace] text-[#F5F2EB] whitespace-pre-wrap"
                    style={{ fontSize: `${fontSize}px`, lineHeight: 1.84 }}
                  >
                    {ln.text}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
