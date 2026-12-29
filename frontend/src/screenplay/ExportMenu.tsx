import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Film, Loader2, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Button, FieldLabel, Input } from '@/components/ui/primitives';
import { fetchRuntimeHealth, studioFetch } from '@/lib/api';

export interface StudioCapabilities {
  ffmpeg: boolean;
  ffmpeg_path?: string | null;
  otio: boolean;
  whisper: boolean;
  tts: boolean;
  scenedetect: boolean;
}

interface ExportMenuProps {
  projectId: string;
  projectSlug: string;
  partId: string;
  speakingRate: number;
  exportSceneNumbers: boolean;
  exportStudioCues: boolean;
  exportWatermark: string;
  onChangeSceneNumbers: (v: boolean) => void;
  onChangeStudioCues: (v: boolean) => void;
  onChangeWatermark: (v: string) => void;
}

export const ExportMenu: React.FC<ExportMenuProps> = ({
  projectId,
  projectSlug,
  partId,
  speakingRate,
  exportSceneNumbers,
  exportStudioCues,
  exportWatermark,
  onChangeSceneNumbers,
  onChangeStudioCues,
  onChangeWatermark,
}) => {
  const [open, setOpen] = useState(false);
  const [caps, setCaps] = useState<StudioCapabilities | null>(null);
  const [gpuAvailable, setGpuAvailable] = useState(true);
  const [activeJob, setActiveJob] = useState<{
    aspect: '16:9' | '9:16';
    progress: number;
  } | null>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    fetchRuntimeHealth().then((h) => setGpuAvailable(h.gpu_available));
    studioFetch('/api/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setCaps(data as StudioCapabilities);
      })
      .catch(() => {
        // Offline-safe
      });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    return () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    };
  }, []);

  const triggerDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDualExport = async (fmt: 'csv' | 'print' | 'srt' | 'ae_jsx' | 'otio' | 'edl') => {
    setOpen(false);
    try {
      const resp = await studioFetch(`/api/projects/${projectId}/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: fmt, part_id: partId, speaking_rate: speakingRate }),
      });
      if (resp.status === 501) {
        const info = await resp.json().catch(() => ({}));
        toast.info(info.hint || `${fmt.toUpperCase()} is unavailable in this environment.`);
        return;
      }
      if (!resp.ok) throw new Error('Export failed');
      const text = await resp.text();
      if (fmt === 'print') {
        const w = window.open('', '_blank', 'noopener');
        if (w) {
          w.document.open();
          w.document.write(text);
          w.document.close();
        }
        return;
      }
      const extMap: Record<string, { ext: string; mime: string }> = {
        csv: { ext: 'csv', mime: 'text/csv;charset=utf-8' },
        srt: { ext: 'srt', mime: 'text/plain;charset=utf-8' },
        ae_jsx: { ext: 'jsx', mime: 'application/javascript;charset=utf-8' },
        otio: { ext: 'otio', mime: 'application/json;charset=utf-8' },
        edl: { ext: 'edl', mime: 'text/plain;charset=utf-8' },
      };
      const meta = extMap[fmt];
      triggerDownload(text, `${projectSlug || 'project'}-dual-script.${meta.ext}`, meta.mime);
      toast.success(`Exported ${fmt === 'ae_jsx' ? 'After Effects (.jsx)' : fmt.toUpperCase()}`);
    } catch {
      toast.error(`Failed to export ${fmt.toUpperCase()}.`);
    }
  };

  const handleAnimaticExport = async (aspect: '16:9' | '9:16') => {
    if (activeJob) {
      toast.info('An animatic export is already running.');
      return;
    }
    setOpen(false);
    try {
      const resp = await studioFetch(`/api/projects/${projectId}/animatic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aspect, part_id: partId, speaking_rate: speakingRate }),
      });
      if (resp.status === 501) {
        const info = await resp.json().catch(() => ({}));
        toast.info(info.hint || 'Place ffmpeg.exe on PATH to enable Animatic MP4 export.');
        return;
      }
      if (!resp.ok) throw new Error('Could not start animatic job');
      const { job_id } = (await resp.json()) as { job_id: string };
      const toastId = toast.loading(`Rendering Animatic MP4 (${aspect})… 0%`);
      setActiveJob({ aspect, progress: 0 });

      if (pollRef.current !== null) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(async () => {
        try {
          const jr = await studioFetch(`/api/jobs/${job_id}`);
          if (!jr.ok) return;
          const job = (await jr.json()) as {
            status: string;
            progress: number;
            url?: string | null;
            encoder?: string | null;
            error?: string | null;
          };
          setActiveJob({ aspect, progress: job.progress || 0 });
          if (job.status === 'running' || job.status === 'queued') {
            toast.loading(`Rendering Animatic MP4 (${aspect})… ${job.progress || 0}%`, {
              id: toastId,
            });
            return;
          }
          if (pollRef.current !== null) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
          setActiveJob(null);
          if (job.status === 'done' && job.url) {
            toast.success(
              `Animatic MP4 (${aspect}) ready${job.encoder ? ` • ${job.encoder}` : ''}`,
              {
                id: toastId,
                action: {
                  label: 'Download',
                  onClick: () => {
                    const a = document.createElement('a');
                    a.href = job.url!;
                    a.download = '';
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                  },
                },
              }
            );
          } else {
            toast.error(job.error || 'Animatic export failed.', { id: toastId });
          }
        } catch {
          // keep polling briefly
        }
      }, 900);
    } catch {
      toast.error('Failed to start Animatic MP4 export.');
    }
  };

  const buildExportQuery = (fmt: string) => {
    const params = new URLSearchParams({
      format: fmt,
      scene_numbers: String(exportSceneNumbers),
      include_studio_cues: String(exportStudioCues),
    });
    if (exportWatermark.trim()) params.set('watermark', exportWatermark.trim());
    return `/api/projects/${projectId}/screenplay/export?${params.toString()}`;
  };

  const printViewUrl = () => {
    const params = new URLSearchParams({
      scene_numbers: String(exportSceneNumbers),
      include_studio_cues: String(exportStudioCues),
    });
    if (exportWatermark.trim()) params.set('watermark', exportWatermark.trim());
    return `/api/projects/${projectId}/screenplay/print?${params.toString()}`;
  };

  const ffmpegReady = gpuAvailable && (caps ? caps.ffmpeg : true);
  const otioReady = caps ? caps.otio : true;

  return (
    <div className="relative" ref={menuRef}>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => setOpen((v) => !v)}
        data-testid="screenplay-export-btn"
      >
        {activeJob ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />
        ) : (
          <Download className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
        )}
        {activeJob ? `MP4 ${activeJob.progress}%` : 'Export'}
        <ChevronDown className="w-3.5 h-3.5" />
      </Button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-80 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl p-3 z-40 space-y-2.5 text-xs">
          {/* Animatic MP4 (Async FFmpeg) */}
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Animatic &amp; NLE Handoff
          </div>
          <div className="space-y-1">
            {(['16:9', '9:16'] as const).map((aspect) => (
              <button
                key={aspect}
                type="button"
                disabled={!ffmpegReady || Boolean(activeJob)}
                onClick={() => void handleAnimaticExport(aspect)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5 text-[#D4AF37]" /> Animatic MP4 ({aspect})
                </span>
                <span className="text-[10px] font-mono-time text-[var(--text-muted)]">
                  {!gpuAvailable ? 'Desktop GPU Only' : ffmpegReady ? '.mp4' : 'needs ffmpeg'}
                </span>
              </button>
            ))}
            {!gpuAvailable && (
              <div className="px-2.5 text-[10px] text-amber-400/90">
                Desktop GPU Only — render MP4 animatics on your Windows studio laptop.
              </div>
            )}
            {gpuAvailable && !ffmpegReady && (
              <div className="px-2.5 text-[10px] text-amber-400/90">
                Place ffmpeg.exe on PATH to enable Animatic MP4 export.
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleDualExport('ae_jsx')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
            >
              <span>After Effects Markers</span>
              <span className="text-[10px] font-mono-time text-[#D4AF37]">.jsx</span>
            </button>

            <button
              type="button"
              disabled={!otioReady}
              onClick={() => void handleDualExport('otio')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <span>OpenTimelineIO</span>
              <span className="text-[10px] font-mono-time text-[var(--text-muted)]">
                {otioReady ? '.otio' : 'pip install opentimelineio'}
              </span>
            </button>

            <button
              type="button"
              disabled={!otioReady}
              onClick={() => void handleDualExport('edl')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              <span>EDL (CMX 3600)</span>
              <span className="text-[10px] font-mono-time text-[var(--text-muted)]">
                {otioReady ? '.edl' : 'pip install opentimelineio'}
              </span>
            </button>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Dual-Script Cut Sheet
          </div>
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => void handleDualExport('print')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
            >
              <span>Print Cut Sheet</span>
              <span className="text-[10px] font-mono-time text-[var(--text-muted)]">HTML</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDualExport('csv')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
            >
              <span>Edit Beats CSV</span>
              <span className="text-[10px] font-mono-time text-[var(--text-muted)]">.csv</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDualExport('srt')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
            >
              <span>Subtitles (from VO)</span>
              <span className="text-[10px] font-mono-time text-[var(--text-muted)]">.srt</span>
            </button>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Screenplay Export Formats
          </div>
          <div className="space-y-1">
            <a
              href={printViewUrl()}
              target="_blank"
              rel="noreferrer"
              onClick={() => setOpen(false)}
              className="flex items-center justify-between px-2.5 py-1.5 rounded bg-[var(--mandali-gold-soft)]/30 border border-[var(--mandali-gold)]/40 text-[var(--mandali-gold-ink)] font-medium hover:bg-[var(--mandali-gold-soft)]/50"
            >
              <span className="inline-flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5" /> PDF (Telugu-Safe Print View)
              </span>
              <span className="text-[10px]">HTML</span>
            </a>
            {[
              ['pdf', 'PDF (Direct Download)', '.pdf'],
              ['fdx', 'Final Draft', '.fdx'],
              ['docx', 'Word Document', '.docx'],
              ['fountain', 'Fountain Source', '.fountain'],
              ['txt', 'Plain Text', '.txt'],
            ].map(([fmt, label, ext]) => (
              <a
                key={fmt}
                href={buildExportQuery(fmt)}
                onClick={() => setOpen(false)}
                className="flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
              >
                <span>{label}</span>
                <span className="text-[10px] font-mono-time text-[var(--text-muted)]">{ext}</span>
              </a>
            ))}
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
            <label className="flex items-center justify-between cursor-pointer">
              <span>Include Scene Numbers</span>
              <input
                type="checkbox"
                checked={exportSceneNumbers}
                onChange={(e) => onChangeSceneNumbers(e.target.checked)}
                className="accent-[var(--mandali-gold)]"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span>Include Studio Cues (SHOT/SFX)</span>
              <input
                type="checkbox"
                checked={exportStudioCues}
                onChange={(e) => onChangeStudioCues(e.target.checked)}
                className="accent-[var(--mandali-gold)]"
              />
            </label>
            <div>
              <FieldLabel>Draft Watermark (Optional)</FieldLabel>
              <Input
                value={exportWatermark}
                onChange={(e) => onChangeWatermark(e.target.value)}
                placeholder="e.g., TABLE READ DRAFT"
                className="h-7 text-xs"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
