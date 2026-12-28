import React, { useEffect, useRef } from 'react';

interface ClipWaveformProps {
  peaks: number[];
  color?: string;
  widthPx: number;
  heightPx?: number;
}

export const ClipWaveform: React.FC<ClipWaveformProps> = ({
  peaks,
  color = '#D1A75A',
  widthPx,
  heightPx = 22,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = Math.max(24, Math.min(2000, Math.round(widthPx)));
    const h = heightPx;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const bars = Math.max(8, Math.floor(w / 3));
    const mid = h / 2;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.65;

    for (let i = 0; i < bars; i += 1) {
      let amp = 0.28;
      if (peaks.length > 0) {
        const idx = Math.min(peaks.length - 1, Math.floor((i / bars) * peaks.length));
        amp = Math.max(0.12, Math.min(1, peaks[idx] || 0.2));
      } else {
        // Stylized subtle waveform fallback when track peaks aren't probed yet
        amp = 0.22 + 0.52 * Math.abs(Math.sin(i * 0.48) * Math.cos(i * 0.17));
      }
      const barH = Math.max(2, amp * (h - 4));
      ctx.fillRect(i * 3, mid - barH / 2, 2, barH);
    }
  }, [peaks, color, widthPx, heightPx]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: '100%', height: `${heightPx}px` }}
      className="pointer-events-none block opacity-85"
    />
  );
};
