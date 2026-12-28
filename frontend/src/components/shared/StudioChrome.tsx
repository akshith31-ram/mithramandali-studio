import React, { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Palette,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { PaletteId, STUDIO_PALETTES } from '@/lib/theme';
import { GlobalSearchResult, ModuleId, Project, SaveState } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';

export const AutosaveBadge: React.FC<{ state: SaveState; label?: string; inline?: boolean }> = ({
  state,
  label,
  inline = false,
}) => {
  const wrapClass = inline
    ? 'inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap shrink-0'
    : 'inline-flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0 px-2.5 py-1 rounded-full glass-pill';
  if (state === 'saving') {
    return (
      <span className={`${wrapClass} text-[var(--mandali-gold-ink)]`}>
        <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
        Saving...
      </span>
    );
  }
  if (state === 'error') {
    return (
      <span className={`${wrapClass} text-[var(--status-danger)]`}>
        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
        Save error
      </span>
    );
  }
  return (
    <span className={`${wrapClass} text-[var(--text-secondary)]`}>
      <CheckCircle2 className="w-3 h-3 text-[var(--status-success)] shrink-0" aria-hidden="true" />
      {label || (state === 'saved' ? 'Saved locally' : 'Local SQLite ready')}
    </span>
  );
};

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <Panel className="p-8 text-center flex flex-col items-center justify-center gap-3 border-dashed">
    <div className="w-10 h-10 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--mandali-gold)]">
      {icon}
    </div>
    <div className="max-w-md">
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">{description}</p>
    </div>
    {action && <div className="mt-1">{action}</div>}
  </Panel>
);

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ open, title, message, confirmLabel = 'Confirm Delete', onConfirm, onCancel }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/38 backdrop-blur-[6px] p-4">
      <div className="lg-modal w-full max-w-md p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-[5px] bg-[var(--mithra-red-soft)] text-[var(--status-danger)] flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-[var(--text-primary)]">{title}</h3>
            <p className="text-sm text-[var(--text-secondary)] mt-1 leading-relaxed">{message}</p>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};

const MODULE_COMMANDS: Array<{ id: ModuleId; label: string; keywords: string }> = [
  { id: 'dashboard', label: 'Go to Dashboard', keywords: 'home overview notes activity' },
  { id: 'projects', label: 'Go to Projects & Slates', keywords: 'create duplicate archive' },
  { id: 'story-lab', label: 'Go to Story Lab', keywords: 'ideas snowflake characters world plot' },
  { id: 'mind-maps', label: 'Go to Mind Maps', keywords: 'graph nodes canvas diagram' },
  { id: 'beat-board', label: 'Go to Beat Board', keywords: 'acts sequences cards drag' },
  { id: 'screenplay', label: 'Go to Screenplay Writer', keywords: 'script dialogue scene fountain' },
  { id: 'audio-studio', label: 'Go to Audio Studio', keywords: 'waveform markers music sound' },
  { id: 'timeline', label: 'Go to Timeline Planner', keywords: 'tracks blocks sync' },
  { id: 'shot-list', label: 'Go to Shot List', keywords: 'camera lens framing lighting' },
  { id: 'storyboard', label: 'Go to Storyboard', keywords: 'sketch frames panels draw' },
  { id: 'production', label: 'Go to Production Manager', keywords: 'tasks kanban calendar departments' },
  { id: 'assets', label: 'Go to Asset Library', keywords: 'files uploads references' },
  { id: 'ai-assistant', label: 'Go to AI Assistant', keywords: 'brainstorm gemini ollama' },
  { id: 'export-center', label: 'Go to Export Center', keywords: 'pdf docx backup zip' },
  { id: 'settings', label: 'Go to Settings & Palettes', keywords: 'theme fonts api key' },
];

export const GlobalSearchModal: React.FC<{
  open: boolean;
  activeProjectId: string | null;
  projects?: Project[];
  onClose: () => void;
  onNavigate: (module: ModuleId, projectId?: string | null) => void;
  onPaletteChange?: (palette: PaletteId) => void;
}> = ({ open, activeProjectId, projects = [], onClose, onNavigate, onPaletteChange }) => {
  const [query, setQuery] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [scopeCurrent, setScopeCurrent] = useState(false);
  const [results, setResults] = useState<GlobalSearchResult[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ q: query.trim() });
        if (scopeCurrent && activeProjectId) params.set('project_id', activeProjectId);
        if (entityFilter) params.set('entity_type', entityFilter);
        const res = await apiFetch<{ results: GlobalSearchResult[] }>(`/api/search?${params}`);
        setResults(res.results);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [open, query, entityFilter, scopeCurrent, activeProjectId]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-14 bg-black/70 backdrop-blur-[3px] p-4"
      onClick={onClose}
    >
      <Panel
        className="w-full max-w-2xl overflow-hidden shadow-[var(--shadow-panel)] border-[var(--border-strong)]"
        onClick={(e) => e.stopPropagation()}
      >
        <Command label="Mithramandali Studio Command Palette" shouldFilter={false}>
          <div className="p-3 border-b border-[var(--border-subtle)] flex items-center gap-2.5">
            <Search className="w-4 h-4 text-[var(--mandali-gold)] shrink-0" aria-hidden="true" />
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="Search projects, characters, Tenglish dialogue, beats, shots, or jump to module..."
              className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none h-8"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close command palette"
              className="p-1.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap gap-1">
              {['', 'project', 'idea', 'character', 'beat', 'scene', 'dialogue', 'shot', 'asset', 'task', 'note'].map((t) => (
                <button
                  key={t || 'all'}
                  type="button"
                  onClick={() => setEntityFilter(t)}
                  className={`px-2 py-0.5 rounded-[4px] border cursor-pointer transition-colors ${
                    entityFilter === t
                      ? 'bg-[var(--mithra-red)] text-white border-transparent'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                  }`}
                >
                  {t || 'All'}
                </button>
              ))}
            </div>
            {activeProjectId && (
              <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={scopeCurrent}
                  onChange={(e) => setScopeCurrent(e.target.checked)}
                />
                Active project only
              </label>
            )}
          </div>

          <Command.List className="max-h-[420px] overflow-y-auto p-2 space-y-2">
            {loading && (
              <div className="p-4 text-center text-xs text-[var(--text-secondary)]">Searching workspace...</div>
            )}

            {query.trim() && (
              <Command.Group
                heading={`Studio Search Results (${results.length})`}
                className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] px-1"
              >
                {!loading && results.length === 0 && (
                  <div className="p-4 text-center text-xs normal-case tracking-normal text-[var(--text-secondary)]">
                    No database records matched "{query}".
                  </div>
                )}
                {results.map((item) => (
                  <Command.Item
                    key={`${item.type}-${item.id}`}
                    value={`${item.title} ${item.subtitle}`}
                    onSelect={() => {
                      onNavigate(item.module, item.project_id);
                      onClose();
                    }}
                    className="mt-1 px-3 py-2 rounded-[5px] hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] flex items-center justify-between gap-3 cursor-pointer normal-case tracking-normal"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[var(--text-primary)] truncate">{item.title}</div>
                      <div className="text-xs text-[var(--text-secondary)] truncate">{item.subtitle}</div>
                    </div>
                    <Badge tone="gold">{item.type}</Badge>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            <Command.Group
              heading="Jump to Studio Module"
              className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] px-1 pt-1"
            >
              {MODULE_COMMANDS.filter(
                (m) =>
                  !query.trim() ||
                  m.label.toLowerCase().includes(query.toLowerCase()) ||
                  m.keywords.includes(query.toLowerCase())
              )
                .slice(0, query.trim() ? 5 : 8)
                .map((m) => (
                  <Command.Item
                    key={m.id}
                    value={m.label}
                    onSelect={() => {
                      onNavigate(m.id, activeProjectId);
                      onClose();
                    }}
                    className="mt-1 px-3 py-2 rounded-[5px] hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 text-xs text-[var(--text-primary)] cursor-pointer normal-case tracking-normal"
                  >
                    <span className="inline-flex items-center gap-2 font-medium">
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                      {m.label}
                    </span>
                    <span className="text-[10px] font-mono-time text-[var(--text-muted)]">{m.id}</span>
                  </Command.Item>
                ))}
            </Command.Group>

            {onPaletteChange && !query.trim() && (
              <Command.Group
                heading="Switch Studio Palette"
                className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] px-1 pt-1"
              >
                {STUDIO_PALETTES.map((pal) => (
                  <Command.Item
                    key={pal.id}
                    value={pal.name}
                    onSelect={() => {
                      onPaletteChange(pal.id);
                      onClose();
                    }}
                    className="mt-1 px-3 py-2 rounded-[5px] hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 text-xs text-[var(--text-primary)] cursor-pointer normal-case tracking-normal"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Palette className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                      <span className="font-medium">{pal.name}</span>
                      <span className="text-[11px] text-[var(--text-muted)]">{pal.subtitle}</span>
                    </span>
                    <div className="flex gap-1">
                      {pal.swatches.map((hex) => (
                        <span key={hex} className="w-3 h-3 rounded-xs border border-white/15" style={{ backgroundColor: hex }} />
                      ))}
                    </div>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {projects.length > 0 && !query.trim() && (
              <Command.Group
                heading="Switch Active Project Slate"
                className="text-[11px] uppercase tracking-wider text-[var(--text-muted)] px-1 pt-1"
              >
                {projects.slice(0, 5).map((p) => (
                  <Command.Item
                    key={p.id}
                    value={p.title}
                    onSelect={() => {
                      onNavigate('story-lab', p.id);
                      onClose();
                    }}
                    className="mt-1 px-3 py-2 rounded-[5px] hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 text-xs text-[var(--text-primary)] cursor-pointer normal-case tracking-normal"
                  >
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Sparkles className="w-3.5 h-3.5 text-[var(--mithra-red)]" />
                      {p.title}
                    </span>
                    <Badge tone="muted">{p.status}</Badge>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </Panel>
    </div>
  );
};
