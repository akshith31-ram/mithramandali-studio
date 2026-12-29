import React, { useCallback, useEffect, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { formatDistanceToNow } from 'date-fns';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  FolderArchive,
  Music2,
  PackageCheck,
  Settings2,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch, formatBytes, studioFetch } from '@/lib/api';
import { getSyncBadgeInfo, useProjectWorkspace } from '@/lib/googleWorkspace';
import {
  ExportPreflightReport,
  ExportRecordItem,
  ModuleId,
  Project,
  RestoreInspectReport,
} from '@/lib/types';
import { Badge, Button, Input, Panel, ProgressRingButton, ProgressRingStatus, SectionHeader, Select } from '@/components/ui/primitives';
import {
  buildStudioTelemetryCards,
  StudioWarpCarousel,
} from '@/components/ui/StudioWarpCarousel';
import { clearMuseOverride, emitMuseOverride, emitMusePulse } from '@/lib/studioMuse';
import { EmptyState } from '@/components/shared/StudioChrome';
import { ExportHistoryTable } from './ExportHistoryTable';
import { PrintPreviewModal } from './PrintPreviewModal';
import { RestoreDryRunModal } from './RestoreDryRunModal';

interface Props {
  project: Project | null;
  onRestored: (p: Project) => void;
  onGoProjects: () => void;
  onNavigate?: (m: ModuleId) => void;
}

const BINDER_SECTIONS: Array<{ id: string; label: string; countKey?: keyof ExportPreflightReport['counts'] }> = [
  { id: 'cover', label: 'Cover Page' },
  { id: 'story_bible', label: 'Story Bible', countKey: 'characters' },
  { id: 'screenplay', label: 'Screenplay', countKey: 'scenes' },
  { id: 'shot_list', label: 'Shot List', countKey: 'shots' },
  { id: 'storyboard', label: 'Storyboard', countKey: 'storyboards' },
  { id: 'call_sheet', label: 'Shoot-Day Call Sheet', countKey: 'shoot_blocks' },
  { id: 'progress_report', label: 'Progress Report', countKey: 'tasks' },
];

export const ExportCenterView: React.FC<Props> = ({ project, onRestored, onGoProjects, onNavigate }) => {
  const [preflight, setPreflight] = useState<ExportPreflightReport | null>(null);
  const [history, setHistory] = useState<ExportRecordItem[]>([]);
  const [showOptions, setShowOptions] = useState(false);

  // Shared Export Options
  const [paperSize, setPaperSize] = useState<'A4' | 'Letter'>('A4');
  const [watermark, setWatermark] = useState('');
  const [includeSceneNumbers, setIncludeSceneNumbers] = useState(true);
  const [includeStudioCues, setIncludeStudioCues] = useState(true);
  const [storyboardLayout, setStoryboardLayout] = useState<'3x2' | '2x2'>('3x2');
  const [saveToExports, setSaveToExports] = useState(true);
  const [selectedSections, setSelectedSections] = useState<string[]>(BINDER_SECTIONS.map((s) => s.id));

  // Backup & Restore State
  const [backupMode, setBackupMode] = useState<'full' | 'metadata_only'>('full');
  const [backingUp, setBackingUp] = useState(false);
  const [inspectingZip, setInspectingZip] = useState(false);
  const [inspectReport, setInspectReport] = useState<RestoreInspectReport | null>(null);
  const [confirmingRestore, setConfirmingRestore] = useState(false);

  // Live Print/PDF Preview Modal
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewTitle, setPreviewTitle] = useState('');
  const [previewHtml, setPreviewHtml] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<{ type: 'binder' } | { type: 'deliverable'; kind: string } | null>(null);

  // Google Sync State
  const [syncingGoogle, setSyncingGoogle] = useState<'doc' | 'sheet' | null>(null);
  const [googleSyncResult, setGoogleSyncResult] = useState<{ ok: boolean; message: string; url?: string } | null>(null);
  const [buildingPack, setBuildingPack] = useState(false);
  const [dlStates, setDlStates] = useState<Record<string, ProgressRingStatus>>({});
  const [showReadinessRing, setShowReadinessRing] = useState(false);

  const flashDownloadState = (key: string, next: ProgressRingStatus, resetMs = 1800) => {
    setDlStates((prev) => ({ ...prev, [key]: next }));
    if (next === 'done') {
      window.setTimeout(() => {
        setDlStates((prev) => ({ ...prev, [key]: 'idle' }));
      }, resetMs);
    }
  };

  const { workspace, reload: reloadWorkspace } = useProjectWorkspace(project?.id);

  const loadCenterData = useCallback(async () => {
    if (!project) return;
    try {
      const [pre, hist] = await Promise.all([
        apiFetch<ExportPreflightReport>(`/api/exports/${project.id}/preflight`),
        apiFetch<ExportRecordItem[]>(`/api/exports/${project.id}/history`),
      ]);
      setPreflight(pre);
      setHistory(hist);
    } catch {
      // ignore offline transient
    }
  }, [project?.id]);

  useEffect(() => {
    loadCenterData();
  }, [loadCenterData]);

  const toggleSection = (id: string) => {
    setSelectedSections((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const fetchPreviewContent = async (
    target: { type: 'binder' } | { type: 'deliverable'; kind: string },
    title: string,
    nextPaper: 'A4' | 'Letter',
    nextWatermark: string
  ) => {
    if (!project) return;
    setPreviewTitle(title);
    setPreviewTarget(target);
    setPreviewOpen(true);
    setPreviewLoading(true);
    try {
      let resp: Response;
      if (target.type === 'binder') {
        resp = await fetch(`/api/exports/${project.id}/master-binder`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sections: selectedSections,
            output_mode: 'print_html',
            paper_size: nextPaper,
            watermark: nextWatermark,
            include_scene_numbers: includeSceneNumbers,
            include_studio_cues: includeStudioCues,
            storyboard_layout: storyboardLayout,
            save_to_exports: saveToExports,
          }),
        });
      } else {
        const qs = new URLSearchParams({
          paper_size: nextPaper,
          watermark: nextWatermark,
          include_scene_numbers: String(includeSceneNumbers),
          include_studio_cues: String(includeStudioCues),
          layout: storyboardLayout,
          save: String(saveToExports),
          download: 'false',
        });
        resp = await fetch(`/api/exports/${project.id}/deliverable/${target.kind}?${qs.toString()}`);
      }
      if (!resp.ok) throw new Error(`Preview failed (${resp.status})`);
      const htmlText = await resp.text();
      setPreviewHtml(htmlText);
      loadCenterData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Preview failed.');
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadDeliverablesZip = async () => {
    if (!project) return;
    setBuildingPack(true);
    flashDownloadState('zip-pack', 'loading');
    emitMuseOverride('streaming', undefined, 'STREAMING • PACK');
    try {
      const resp = await fetch(`/api/exports/${project.id}/master-binder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sections: selectedSections,
          output_mode: 'deliverables_zip',
          paper_size: paperSize,
          watermark,
          include_scene_numbers: includeSceneNumbers,
          include_studio_cues: includeStudioCues,
          storyboard_layout: storyboardLayout,
          save_to_exports: saveToExports,
        }),
      });
      if (!resp.ok) throw new Error(`ZIP pack build failed (${resp.status})`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.slug}_Deliverables.zip`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Downloaded Deliverables Pack (.zip)');
      flashDownloadState('zip-pack', 'done');
      emitMuseOverride('halo', 3500, 'EXPORT COMPLETE', { haloStyle: 2 });
      emitMusePulse();
      loadCenterData();
    } catch (err) {
      flashDownloadState('zip-pack', 'idle');
      clearMuseOverride('streaming');
      emitMuseOverride('error', 1500, 'EXPORT FAILED');
      toast.error(err instanceof Error ? err.message : 'Failed to build deliverables ZIP.');
    } finally {
      setBuildingPack(false);
    }
  };

  const buildDeliverableUrl = (kind: string) => {
    if (!project) return '#';
    const qs = new URLSearchParams({
      paper_size: paperSize,
      watermark,
      include_scene_numbers: String(includeSceneNumbers),
      include_studio_cues: String(includeStudioCues),
      layout: storyboardLayout,
      save: String(saveToExports),
      download: 'true',
    });
    return `/api/exports/${project.id}/deliverable/${kind}?${qs.toString()}`;
  };

  const handleDownloadDeliverable = (kind: string) => {
    flashDownloadState(kind, 'loading');
    window.location.href = buildDeliverableUrl(kind);
    window.setTimeout(() => {
      flashDownloadState(kind, 'done');
      loadCenterData();
    }, 850);
  };

  const handleDownloadWorkbook = () => {
    if (!project) return;
    flashDownloadState('workbook-xlsx', 'loading');
    window.location.href = `/api/exports/${project.id}/production-workbook.xlsx?save=${saveToExports}`;
    window.setTimeout(() => {
      flashDownloadState('workbook-xlsx', 'done');
      loadCenterData();
    }, 900);
  };

  const handleDownloadBackup = async () => {
    if (!project) return;
    setBackingUp(true);
    flashDownloadState('backup-zip', 'loading');
    emitMuseOverride('streaming', undefined, 'STREAMING • BACKUP');
    try {
      const resp = await fetch(`/api/exports/${project.id}/backup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: backupMode, save_copy_in_backups: true }),
      });
      if (!resp.ok) throw new Error(`Backup failed (${resp.status})`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.slug}_${backupMode}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Saved & downloaded ${backupMode === 'full' ? 'Full' : 'Metadata'} ZIP Backup`);
      flashDownloadState('backup-zip', 'done');
      emitMuseOverride('halo', 3500, 'BACKUP COMPLETE', { haloStyle: 2 });
      emitMusePulse();
      loadCenterData();
    } catch (err) {
      flashDownloadState('backup-zip', 'idle');
      clearMuseOverride('streaming');
      emitMuseOverride('error', 1500, 'BACKUP FAILED');
      toast.error(err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setBackingUp(false);
    }
  };

  const handleInspectZip = async (file: File) => {
    setInspectingZip(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await studioFetch('/api/exports/restore/inspect', { method: 'POST', body: fd });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Archive inspection failed (${res.status})`);
      }
      const report: RestoreInspectReport = await res.json();
      setInspectReport(report);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ZIP inspection failed.');
    } finally {
      setInspectingZip(false);
    }
  };

  const handleConfirmRestore = async (restoreToken: string, newTitle: string) => {
    setConfirmingRestore(true);
    try {
      const restored = await apiFetch<Project>('/api/exports/restore/confirm', {
        method: 'POST',
        body: JSON.stringify({ restore_token: restoreToken, new_title: newTitle }),
      });
      setInspectReport(null);
      toast.success(`Restored '${restored.title}' into a fresh slate!`);
      onRestored(restored);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setConfirmingRestore(false);
    }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'application/zip': ['.zip'] },
    maxFiles: 1,
    onDrop: (files) => {
      if (files[0]) handleInspectZip(files[0]);
    },
  });

  const handleGoogleSync = async (kind: 'doc' | 'sheet') => {
    if (!project) return;
    setSyncingGoogle(kind);
    setGoogleSyncResult(null);
    try {
      const endpoint =
        kind === 'doc' ? '/api/google/studio/sync-screenplay-doc' : '/api/google/studio/sync-shots-sheet';
      const res = await apiFetch<{
        ok: boolean;
        data: { webViewLink?: string; spreadsheetUrl?: string } | null;
        error: string | null;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ project_id: project.id }),
      });
      if (!res.ok) {
        setGoogleSyncResult({ ok: false, message: res.error || 'Connect Google in Settings first.' });
        return;
      }
      setGoogleSyncResult({
        ok: true,
        message: kind === 'doc' ? 'Screenplay synced to linked Google Doc.' : 'Shots & Tasks synced to Google Sheets.',
        url: res.data?.webViewLink || res.data?.spreadsheetUrl,
      });
      reloadWorkspace();
      loadCenterData();
    } catch (err) {
      setGoogleSyncResult({ ok: false, message: err instanceof Error ? err.message : 'Google sync error.' });
    } finally {
      setSyncingGoogle(null);
    }
  };

  const handlePreviewHistoryRecord = async (rec: ExportRecordItem) => {
    const resp = await fetch(`/api/exports/download/${rec.id}`);
    if (!resp.ok) {
      toast.error('Could not open artifact preview.');
      return;
    }
    setPreviewTitle(rec.filename);
    setPreviewTarget(null);
    setPreviewHtml(await resp.text());
    setPreviewOpen(true);
  };

  const handlePushHistoryToDrive = async (rec: ExportRecordItem) => {
    const res = await apiFetch<{ ok: boolean; error?: string }>(`/api/exports/${rec.id}/push-to-drive`, {
      method: 'POST',
    });
    if (res.ok) {
      toast.success(`Pushed '${rec.filename}' to Google Drive Exports/`);
      loadCenterData();
    } else {
      toast.error(res.error || 'Google Drive upload failed.');
    }
  };

  const handleRevealHistoryRecord = async (rec: ExportRecordItem) => {
    await apiFetch(`/api/exports/${rec.id}/reveal`, { method: 'POST' });
    toast.success(`Located '${rec.filename}' on disk`);
  };

  const handleDeleteHistoryRecord = async (rec: ExportRecordItem) => {
    await apiFetch(`/api/exports/${rec.id}`, { method: 'DELETE' });
    setHistory((prev) => prev.filter((x) => x.id !== rec.id));
    toast.success(`Deleted '${rec.filename}'`);
  };

  const googleConnected = Boolean(workspace?.connected || preflight?.workspace_links?.connected);

  return (
    <div className="space-y-5" data-testid="export-center-view">
      <SectionHeader
        eyebrow="Milestone 8 • Deliverables & Portability"
        title={`Export Center${project ? ` — ${project.title}` : ''}`}
        subtitle="Build Master Pre-Production Binders, Excel Production Workbooks, NLE handoffs, Telugu-safe Print PDFs, and checksummed ZIP backups."
        actions={
          project && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setShowOptions((v) => !v)}
              data-testid="toggle-export-options-btn"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Export Settings ({paperSize})
              {showOptions ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </Button>
          )
        }
      />

      {!project ? (
        <EmptyState
          icon={<FileText className="w-5 h-5" />}
          title="Select a Project to Export Documents"
          description="You can still drop a portable backup ZIP below to inspect and restore into a fresh slate."
          action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
        />
      ) : (
        <>
          {/* Pre-Flight Readiness Strip */}
          {preflight && (
            <Panel className="p-3.5 space-y-2.5" data-testid="export-preflight-strip">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone="green">
                    <CheckCircle2 className="w-3 h-3 mr-1 inline" />
                    Readiness {preflight.readiness_score}%
                  </Badge>
                  {preflight.telugu_detected && (
                    <Badge tone="gold" data-testid="telugu-safe-badge">
                      Telugu Unicode Safe (Print PDF)
                    </Badge>
                  )}
                  <span className="text-[var(--text-secondary)] font-mono-time">
                    {preflight.counts.scenes} Scene • {preflight.counts.shots} Shot • {preflight.counts.storyboards} Boards • {preflight.counts.tasks} Tasks
                  </span>
                </div>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Media: {formatBytes(preflight.backup_estimate.full_backup_estimate_bytes - preflight.backup_estimate.db_estimate_bytes)}
                </span>
              </div>

              {preflight.warnings.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {preflight.warnings.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => onNavigate?.(w.route)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-[var(--text-secondary)] cursor-pointer"
                    >
                      <AlertTriangle className="w-3 h-3 text-[var(--mandali-gold)]" />
                      <span>{w.label}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="pt-1 border-t border-[var(--border-subtle)]/60 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowReadinessRing((v) => !v)}
                  data-testid="export-readiness-ring-toggle"
                  className="text-[11px] font-mono-time text-[var(--mandali-gold-ink)] hover:underline cursor-pointer inline-flex items-center gap-1"
                >
                  {showReadinessRing ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  <span>Deliverables Readiness Ring</span>
                </button>
              </div>
              {showReadinessRing && (
                <StudioWarpCarousel
                  cards={buildStudioTelemetryCards({
                    readinessPct: preflight.readiness_score,
                    scenes: preflight.counts.scenes,
                    shots: preflight.counts.shots,
                    audioOrBeats: preflight.counts.beats,
                    slateName: project.title,
                  })}
                  onCardClick={(i) => {
                    const routes: ModuleId[] = ['export-center', 'screenplay', 'shot-list', 'beat-board'];
                    onNavigate?.(routes[i] ?? 'export-center');
                  }}
                  className="rounded-2xl border border-border/40"
                  style={{ maxHeight: 380 }}
                />
              )}
            </Panel>
          )}

          {/* Collapsible Export Settings Bar */}
          {showOptions && (
            <Panel className="p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end text-xs" data-testid="export-settings-bar">
              <div>
                <div className="text-[10px] uppercase text-[var(--text-muted)] mb-1">Paper Size</div>
                <Select value={paperSize} onChange={(e) => setPaperSize(e.target.value as 'A4' | 'Letter')} className="h-8 text-xs">
                  <option value="A4">A4 (International)</option>
                  <option value="Letter">US Letter</option>
                </Select>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[var(--text-muted)] mb-1">Draft Watermark</div>
                <Input
                  value={watermark}
                  onChange={(e) => setWatermark(e.target.value)}
                  placeholder="e.g. DRAFT v1"
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <div className="text-[10px] uppercase text-[var(--text-muted)] mb-1">Storyboard Grid</div>
                <Select value={storyboardLayout} onChange={(e) => setStoryboardLayout(e.target.value as '3x2' | '2x2')} className="h-8 text-xs">
                  <option value="3x2">3 × 2 (6 per page)</option>
                  <option value="2x2">2 × 2 (4 per page)</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={includeSceneNumbers} onChange={(e) => setIncludeSceneNumbers(e.target.checked)} />
                  <span>Scene Numbers</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={includeStudioCues} onChange={(e) => setIncludeStudioCues(e.target.checked)} />
                  <span>Include [[SHOT]]/[[SFX]] Cues</span>
                </label>
              </div>
              <div>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={saveToExports} onChange={(e) => setSaveToExports(e.target.checked)} />
                  <span>Save Copy to exports/</span>
                </label>
              </div>
            </Panel>
          )}

          {/* Hero Card: Master Pre-Production Binder & Deliverables Pack */}
          <Panel className="p-5 space-y-4 border-[var(--mandali-gold)]/40" data-testid="master-binder-hero">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-[var(--mandali-gold)]" />
                  <h2 className="font-editorial text-lg font-semibold text-[var(--text-primary)]">
                    Master Pre-Production Binder & Deliverables Pack
                  </h2>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  Assemble your Cover Page, Story Bible, Telugu-safe Screenplay, Shot List, Storyboard, Call Sheet, and Progress Report into one print-ready binder or organized ZIP folder bundle.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="gold"
                  onClick={() =>
                    fetchPreviewContent(
                      { type: 'binder' },
                      `${project.title} — Master Pre-Production Binder`,
                      paperSize,
                      watermark
                    )
                  }
                  data-testid="preview-master-binder-btn"
                >
                  <Eye className="w-4 h-4" /> Preview & Print Binder (PDF)
                </Button>
                <ProgressRingButton
                  size="sm"
                  variant="primary"
                  label="Download Deliverables Pack (.zip)"
                  loadingLabel="Packaging ZIP..."
                  doneLabel="Pack Downloaded"
                  status={buildingPack ? 'loading' : dlStates['zip-pack'] || 'idle'}
                  disabled={buildingPack}
                  icon={<FolderArchive className="w-4 h-4" />}
                  onClick={handleDownloadDeliverablesZip}
                  data-testid="download-deliverables-zip-btn"
                />
                <ProgressRingButton
                  size="sm"
                  variant="secondary"
                  label="Export Animatic (MP4)"
                  loadingLabel="Rendering MP4…"
                  doneLabel="MP4 Exported"
                  status={dlStates['media-animatic'] || 'idle'}
                  disabled={dlStates['media-animatic'] === 'loading'}
                  onClick={async () => {
                    setDlStates((p) => ({ ...p, 'media-animatic': 'loading' }));
                    try {
                      const res = await apiFetch<{
                        ok: boolean;
                        url?: string;
                        message?: string;
                      }>('/api/media/export-animatic', {
                        method: 'POST',
                        body: JSON.stringify({
                          project_id: project.id,
                          aspect_ratio: project.aspect_ratio === '9:16' ? '9:16' : '16:9',
                        }),
                      });
                      if (res.ok && res.url) {
                        setDlStates((p) => ({ ...p, 'media-animatic': 'done' }));
                        toast.success('MP4 Animatic saved to exports/');
                        window.open(res.url, '_blank', 'noopener');
                        window.setTimeout(
                          () => setDlStates((p) => ({ ...p, 'media-animatic': 'idle' })),
                          2600
                        );
                      } else {
                        setDlStates((p) => ({ ...p, 'media-animatic': 'idle' }));
                        toast.info(res.message || 'Animatic export unavailable.');
                      }
                    } catch {
                      setDlStates((p) => ({ ...p, 'media-animatic': 'idle' }));
                      toast.error('Could not export animatic MP4.');
                    }
                  }}
                  data-testid="export-center-animatic-btn"
                />
              </div>
            </div>

            {(buildingPack || backingUp || inspectingZip) && (
              <div className="rounded-[14px] border border-[var(--mandali-gold)]/35 bg-[var(--mandali-gold-soft)]/50 px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-primary)]">
                    {buildingPack
                      ? 'Packaging Deliverables Pack (.zip)...'
                      : backingUp
                      ? `Creating ${backupMode === 'full' ? 'Full' : 'Metadata'} Checksummed Backup...`
                      : 'Inspecting Backup Archive Integrity...'}
                  </span>
                  <span className="font-mono-time text-[11px] text-[var(--mandali-gold-ink)]">
                    LOCAL I/O
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/25">
                  <div className="h-full w-2/3 rounded-full bg-gradient-to-r from-[var(--mithra-red)] via-[var(--mandali-gold)] to-[var(--mithra-red)] animate-pulse" />
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {BINDER_SECTIONS.map((sec) => {
                const active = selectedSections.includes(sec.id);
                const count = sec.countKey && preflight ? preflight.counts[sec.countKey] : null;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => toggleSection(sec.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                    }`}
                  >
                    {active ? '✓ ' : ''}
                    {sec.label}
                    {count !== null ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>
          </Panel>

          {/* 4 Organized Deliverable Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1. Story & Development Bible */}
            <Panel id="export-card-story" className="p-4 space-y-3 transition-all">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--mandali-gold-ink)]">Story & Development Bible</h3>
                <Badge tone="muted">{preflight?.counts.characters ?? 0} Chars • {preflight?.counts.beats ?? 0} Beats</Badge>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Foundation, Characters, World Building, Beat Architecture, and Mind Studio outlines.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="gold"
                  onClick={() => fetchPreviewContent({ type: 'deliverable', kind: 'story-print' }, `${project.title} — Story Bible`, paperSize, watermark)}
                >
                  <Eye className="w-3.5 h-3.5" /> Preview / Print PDF
                </Button>
                <ProgressRingButton size="sm" variant="secondary" label="DOCX" status={dlStates['story-docx'] || 'idle'} onClick={() => handleDownloadDeliverable('story-docx')} />
                <ProgressRingButton size="sm" variant="secondary" label="Markdown" status={dlStates['story-md'] || 'idle'} onClick={() => handleDownloadDeliverable('story-md')} />
                <ProgressRingButton size="sm" variant="secondary" label="Mind Map (.md)" status={dlStates['mindmap-md'] || 'idle'} onClick={() => handleDownloadDeliverable('mindmap-md')} />
              </div>
            </Panel>

            {/* 2. Screenplay Documents */}
            <Panel id="export-card-screenplay" className="p-4 space-y-3 transition-all">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--mandali-gold-ink)]">Screenplay Documents</h3>
                <Badge tone="muted">{preflight?.counts.scenes ?? 0} Scene(s)</Badge>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Industry-standard screenplay layouts with Courier Prime + Noto Sans Telugu shaping.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="gold"
                  onClick={() => fetchPreviewContent({ type: 'deliverable', kind: 'screenplay-print' }, `${project.title} — Screenplay`, paperSize, watermark)}
                >
                  <Eye className="w-3.5 h-3.5" /> Preview / Print PDF
                </Button>
                <ProgressRingButton size="sm" variant="primary" label="Final Draft (.fdx)" status={dlStates['screenplay-fdx'] || 'idle'} onClick={() => handleDownloadDeliverable('screenplay-fdx')} data-testid="export-fdx-btn" />
                <ProgressRingButton size="sm" variant="secondary" label="DOCX" status={dlStates['screenplay-docx'] || 'idle'} onClick={() => handleDownloadDeliverable('screenplay-docx')} />
                <ProgressRingButton size="sm" variant="secondary" label="Fountain" status={dlStates['screenplay-fountain'] || 'idle'} onClick={() => handleDownloadDeliverable('screenplay-fountain')} />
                <ProgressRingButton size="sm" variant="secondary" label="TXT" status={dlStates['screenplay-txt'] || 'idle'} onClick={() => handleDownloadDeliverable('screenplay-txt')} />
              </div>
            </Panel>

            {/* 3. Production & Shoot Pack */}
            <Panel id="export-card-production" className="p-4 space-y-3 transition-all">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--mandali-gold-ink)]">Production & Shoot Pack</h3>
                <Badge tone="muted">{preflight?.counts.shots ?? 0} Shots • {preflight?.counts.shoot_blocks ?? 0} Shoot Days</Badge>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Multi-sheet Excel Production Workbook (live formulas), Shot Lists, Storyboard sheets, Call Sheets, and iCal schedules.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <ProgressRingButton size="sm" variant="gold" label="Production Workbook (.xlsx)" status={dlStates['workbook-xlsx'] || 'idle'} icon={<FileSpreadsheet className="w-3.5 h-3.5" />} onClick={handleDownloadWorkbook} data-testid="export-xlsx-btn" />
                <Button size="sm" variant="secondary" onClick={() => fetchPreviewContent({ type: 'deliverable', kind: 'shots-print' }, `${project.title} — Shot List`, paperSize, watermark)}>
                  <Eye className="w-3.5 h-3.5" /> Shots Print
                </Button>
                <ProgressRingButton size="sm" variant="secondary" label="Shots CSV" status={dlStates['shots-csv'] || 'idle'} onClick={() => handleDownloadDeliverable('shots-csv')} />
                <Button size="sm" variant="secondary" onClick={() => fetchPreviewContent({ type: 'deliverable', kind: 'storyboard-print' }, `${project.title} — Storyboard`, paperSize, watermark)}>
                  <Eye className="w-3.5 h-3.5" /> Storyboard Print
                </Button>
                <Button size="sm" variant="secondary" onClick={() => fetchPreviewContent({ type: 'deliverable', kind: 'call-sheet-print' }, `${project.title} — Call Sheet`, paperSize, watermark)}>
                  <Eye className="w-3.5 h-3.5" /> Call Sheet Print
                </Button>
                <ProgressRingButton size="sm" variant="secondary" label="Schedule (.ics)" status={dlStates['shoot-ics'] || 'idle'} icon={<Calendar className="w-3.5 h-3.5" />} onClick={() => handleDownloadDeliverable('shoot-ics')} />
                <Button size="sm" variant="secondary" onClick={() => fetchPreviewContent({ type: 'deliverable', kind: 'progress-print' }, `${project.title} — Progress Report`, paperSize, watermark)}>
                  <Eye className="w-3.5 h-3.5" /> Progress PDF
                </Button>
              </div>
            </Panel>

            {/* 4. Post-Production & NLE Handoff */}
            <Panel id="export-card-nle" className="p-4 space-y-3 transition-all" data-testid="nle-handoff-card">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--mandali-gold-ink)]">Post-Production & NLE Handoff</h3>
                <Badge tone={preflight?.ffmpeg_available ? 'green' : 'muted'}>
                  {preflight?.ffmpeg_available ? 'ffmpeg Ready' : 'ffmpeg Optional'}
                </Badge>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                DaVinci Resolve / Premiere / Final Cut XML & EDL timelines, audio cue labels, UTF-8 subtitles, and storyboard animatics.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="primary" onClick={() => handleDownloadDeliverable('nle-fcpxml')} data-testid="export-fcpxml-btn">
                  <Film className="w-3.5 h-3.5" /> FCPXML
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleDownloadDeliverable('nle-edl')}>
                  <Download className="w-3.5 h-3.5" /> CMX 3600 EDL
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleDownloadDeliverable('nle-markers-csv')}>
                  <Music2 className="w-3.5 h-3.5" /> Markers CSV
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleDownloadDeliverable('nle-audacity')}>
                  <Download className="w-3.5 h-3.5" /> Audacity Labels
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleDownloadDeliverable('nle-srt')}>
                  <Download className="w-3.5 h-3.5" /> Subtitles (.srt)
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleDownloadDeliverable('nle-vtt')}>
                  <Download className="w-3.5 h-3.5" /> WebVTT
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!preflight?.ffmpeg_available}
                  title={preflight?.ffmpeg_available ? 'Render Storyboard Animatic (.mp4)' : 'Install ffmpeg on PATH to render MP4 animatics'}
                  onClick={() => handleDownloadDeliverable('animatic-mp4')}
                >
                  <Film className="w-3.5 h-3.5" /> Animatic (.mp4)
                </Button>
              </div>
            </Panel>
          </div>
        </>
      )}

      {/* Portable Project Backup & Dry-Run Restore */}
      <Panel className="p-5 space-y-4" data-testid="portable-backup-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-base font-semibold">
            <Archive className="w-5 h-5 text-[var(--mandali-gold)]" />
            Portable Project Backup & Dry-Run Restore
          </div>
          {preflight?.backup_estimate.last_backup_at && (
            <span className="text-[11px] text-[var(--text-muted)]">
              Last backup:{' '}
              {formatDistanceToNow(new Date(preflight.backup_estimate.last_backup_at), { addSuffix: true })}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-6 space-y-3">
            {project && (
              <div className="flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setBackupMode('full')}
                  className={`px-3 py-1.5 rounded border cursor-pointer ${
                    backupMode === 'full'
                      ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                      : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  Full Backup (DB + Media •{' '}
                  {preflight ? formatBytes(preflight.backup_estimate.full_backup_estimate_bytes) : '—'})
                </button>
                <button
                  type="button"
                  onClick={() => setBackupMode('metadata_only')}
                  className={`px-3 py-1.5 rounded border cursor-pointer ${
                    backupMode === 'metadata_only'
                      ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                      : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  Lightweight (SQLite Only •{' '}
                  {preflight ? formatBytes(preflight.backup_estimate.metadata_backup_estimate_bytes) : '—'})
                </button>
              </div>
            )}

            {project && (
              <ProgressRingButton
                variant="gold"
                size="md"
                label={`Download ${backupMode === 'full' ? 'Full' : 'Metadata'} Backup (.zip)`}
                loadingLabel="Creating Checksummed Backup..."
                doneLabel="Backup Saved"
                status={backingUp ? 'loading' : dlStates['backup-zip'] || 'idle'}
                disabled={backingUp}
                onClick={handleDownloadBackup}
                data-testid="download-backup-zip-btn"
              />
            )}
          </div>

          <div className="lg:col-span-6">
            <div
              {...getRootProps()}
              data-testid="restore-zip-dropzone"
              className={`p-4 rounded-[6px] border-2 border-dashed text-center cursor-pointer transition-colors ${
                isDragActive
                  ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]'
                  : 'border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-[var(--mandali-gold)]/70'
              }`}
            >
              <input {...getInputProps()} data-testid="restore-zip-input" />
              <div className="flex items-center justify-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                <Upload className="w-4 h-4 text-[var(--mandali-gold)]" />
                {inspectingZip ? 'Inspecting ZIP & Checksums...' : 'Drop Backup .zip Here (or Click) for Dry-Run Restore'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-1">
                Validates Zip Slip paths & SHA-256 checksums before importing as a new slate.
              </div>
            </div>
          </div>
        </div>
      </Panel>

      {/* Compact Unified Google Workspace Bridge */}
      {project && (
        <Panel className="p-4 space-y-3" data-testid="export-google-sync-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Cloud className="w-4 h-4 text-[var(--mandali-gold)]" />
              Google Workspace Deliverables Bridge
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <Badge tone={preflight?.workspace_links.drive_folder.linked ? 'green' : 'muted'}>
                Drive: {preflight?.workspace_links.drive_folder.linked ? 'Linked' : 'Local-Only'}
              </Badge>
              <Badge tone={getSyncBadgeInfo(workspace?.screenplay_doc, googleConnected).tone}>
                Doc: {getSyncBadgeInfo(workspace?.screenplay_doc, googleConnected).label}
              </Badge>
              <Badge tone={getSyncBadgeInfo(workspace?.shots_sheet, googleConnected).tone}>
                Sheet: {getSyncBadgeInfo(workspace?.shots_sheet, googleConnected).label}
              </Badge>
              <Badge tone={preflight?.workspace_links.tasks_list.linked ? 'green' : 'muted'}>
                Tasks: {preflight?.workspace_links.tasks_list.linked ? 'Linked' : 'Local-Only'}
              </Badge>
              <Badge tone={preflight?.workspace_links.calendar_blocks.linked ? 'green' : 'muted'}>
                Cal: {preflight?.workspace_links.calendar_blocks.linked ? 'Linked' : 'Local-Only'}
              </Badge>
            </div>
          </div>

          {googleSyncResult && (
            <div
              className={`p-2.5 rounded text-xs flex flex-wrap items-center justify-between gap-2 border ${
                googleSyncResult.ok
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-[var(--mithra-red-soft)] border-[var(--mithra-red)]/50 text-[var(--status-danger)]'
              }`}
            >
              <span>{googleSyncResult.message}</span>
              {googleSyncResult.url && (
                <a href={googleSyncResult.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!googleConnected || syncingGoogle !== null}
              title={googleConnected ? 'Push Screenplay to bound Google Doc' : 'Connect Google Workspace in Settings first'}
              onClick={() => handleGoogleSync('doc')}
              data-testid="google-push-doc-btn"
            >
              <FileText className="w-3.5 h-3.5" />
              {syncingGoogle === 'doc' ? 'Syncing...' : 'Push Screenplay -> Bound Doc'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!googleConnected || syncingGoogle !== null}
              title={googleConnected ? 'Push Shots & Tasks to bound Google Sheet' : 'Connect Google Workspace in Settings first'}
              onClick={() => handleGoogleSync('sheet')}
              data-testid="google-push-sheet-btn"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {syncingGoogle === 'sheet' ? 'Syncing...' : 'Push Shots & Tasks -> Bound Sheet'}
            </Button>
            {!googleConnected && (
              <Button size="sm" variant="ghost" onClick={() => onNavigate?.('settings')}>
                <Settings2 className="w-3.5 h-3.5" /> Configure in Settings
              </Button>
            )}
          </div>
        </Panel>
      )}

      {/* Export & Backup History Table */}
      {project && (
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <PackageCheck className="w-4 h-4 text-[var(--mandali-gold)]" />
              Export & Backup History ({history.length})
            </div>
          </div>
          <ExportHistoryTable
            records={history}
            googleConnected={googleConnected}
            onPreviewRecord={handlePreviewHistoryRecord}
            onPushToDrive={handlePushHistoryToDrive}
            onRevealRecord={handleRevealHistoryRecord}
            onDeleteRecord={handleDeleteHistoryRecord}
          />
        </Panel>
      )}

      <PrintPreviewModal
        open={previewOpen}
        title={previewTitle}
        htmlContent={previewHtml}
        paperSize={paperSize}
        watermark={watermark}
        loading={previewLoading}
        onChangePaperSize={setPaperSize}
        onChangeWatermark={setWatermark}
        onRegenerate={(nextPaper, nextWm) => {
          if (previewTarget) {
            fetchPreviewContent(previewTarget, previewTitle, nextPaper, nextWm);
          }
        }}
        onClose={() => setPreviewOpen(false)}
      />

      <RestoreDryRunModal
        report={inspectReport}
        confirming={confirmingRestore}
        onConfirm={handleConfirmRestore}
        onCancel={() => setInspectReport(null)}
      />
    </div>
  );
};
