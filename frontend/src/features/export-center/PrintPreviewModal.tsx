import React, { useRef, useState } from 'react';
import { Download, Printer, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Badge, Button, Input, Select } from '@/components/ui/primitives';

interface PrintPreviewModalProps {
  open: boolean;
  title: string;
  htmlContent: string;
  paperSize: 'A4' | 'Letter';
  watermark: string;
  loading?: boolean;
  onChangePaperSize: (sz: 'A4' | 'Letter') => void;
  onChangeWatermark: (wm: string) => void;
  onRegenerate: (nextPaper: 'A4' | 'Letter', nextWatermark: string) => void;
  onClose: () => void;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  open,
  title,
  htmlContent,
  paperSize,
  watermark,
  loading = false,
  onChangePaperSize,
  onChangeWatermark,
  onRegenerate,
  onClose,
}) => {
  const [zoom, setZoom] = useState<number>(100);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  if (!open) return null;

  const handlePrint = () => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.focus();
      win.print();
    }
  };

  const handleDownloadHtml = () => {
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.replace(/[^A-Za-z0-9_-]+/g, '_')}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      data-testid="print-preview-modal"
    >
      <div className="w-full max-w-6xl h-[90vh] bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[8px] flex flex-col overflow-hidden shadow-2xl">
        {/* Toolbar */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-[var(--text-primary)] truncate">{title}</span>
            <Badge tone="green">Telugu & Print-Safe</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setZoom((z) => Math.max(60, z - 15))}
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </Button>
              <span className="text-xs font-mono-time w-11 text-center">{zoom}%</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setZoom((z) => Math.min(150, z + 15))}
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </Button>
            </div>

            <Select
              value={paperSize}
              onChange={(e) => {
                const next = e.target.value as 'A4' | 'Letter';
                onChangePaperSize(next);
                onRegenerate(next, watermark);
              }}
              className="h-8 text-xs w-24"
              data-testid="preview-paper-size"
            >
              <option value="A4">A4</option>
              <option value="Letter">Letter</option>
            </Select>

            <Input
              value={watermark}
              onChange={(e) => onChangeWatermark(e.target.value)}
              onBlur={() => onRegenerate(paperSize, watermark)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onRegenerate(paperSize, watermark);
              }}
              placeholder="Draft watermark..."
              className="h-8 text-xs w-36"
              data-testid="preview-watermark-input"
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onRegenerate(paperSize, watermark)}
              disabled={loading}
              data-testid="preview-apply-watermark-btn"
            >
              Apply
            </Button>

            <Button size="sm" variant="secondary" onClick={handleDownloadHtml} data-testid="preview-download-html-btn">
              <Download className="w-3.5 h-3.5" /> HTML
            </Button>
            <Button size="sm" variant="gold" onClick={handlePrint} data-testid="preview-print-btn">
              <Printer className="w-3.5 h-3.5" /> Print / Save as PDF
            </Button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
              data-testid="preview-close-btn"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sandboxed/Styled Document Surface */}
        <div className="flex-1 overflow-auto bg-[var(--lg-input-bg)] p-6 flex justify-center">
          {loading ? (
            <div className="self-center text-sm text-[var(--text-secondary)]">Rendering Print Preview...</div>
          ) : (
            <div
              className="bg-white rounded shadow-2xl overflow-hidden transition-transform origin-top"
              style={{
                width: paperSize === 'Letter' ? '8.5in' : '210mm',
                minHeight: '100%',
                transform: `scale(${zoom / 100})`,
              }}
            >
              <iframe
                ref={iframeRef}
                title={title}
                srcDoc={htmlContent}
                className="w-full h-[78vh] border-0 bg-white"
                data-testid="print-preview-iframe"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
