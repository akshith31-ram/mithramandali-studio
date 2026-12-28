import React, { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import Fuse from 'fuse.js';
import {
  ArrowRight,
  Camera,
  CheckSquare,
  Cloud,
  FilePlus2,
  Film,
  FolderPlus,
  Palette,
  Pin,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { PaletteId, STUDIO_PALETTES } from '@/lib/theme';
import { ModuleId, Project, SearchIndexItem } from '@/lib/types';
import { Badge } from '@/components/ui/primitives';

export type PaletteQuickActionId =
  | 'new-scene'
  | 'add-task'
  | 'pin-note'
  | 'new-project'
  | 'init-drive';

interface ModuleCommand {
  id: ModuleId;
  title: string;
  subtitle: string;
  keywords: string;
}

const MODULE_COMMANDS: ModuleCommand[] = [
  { id: 'dashboard', title: 'Production Control (Dashboard)', subtitle: 'Readiness, pipeline, notes & activity', keywords: 'home overview notes activity' },
  { id: 'projects', title: 'Projects & Slates', subtitle: 'Create, duplicate, archive film slates', keywords: 'create duplicate archive' },
  { id: 'story-lab', title: 'Story Lab', subtitle: 'Ideas, Snowflake, Characters, World & Plot', keywords: 'ideas snowflake characters world plot bible' },
  { id: 'mind-maps', title: 'Mind Studio', subtitle: 'Hybrid mind graph & freehand sketches', keywords: 'graph nodes canvas excalidraw diagram' },
  { id: 'beat-board', title: 'Beat Board', subtitle: 'Acts, sequences & story beat cards', keywords: 'acts sequences cards drag' },
  { id: 'screenplay', title: 'Screenplay Writer', subtitle: 'Tiptap Tenglish & Telugu script editor', keywords: 'script dialogue scene fountain' },
  { id: 'audio-studio', title: 'Audio Studio', subtitle: 'WaveSurfer track markers & SFX cues', keywords: 'waveform markers music sound sfx' },
  { id: 'timeline', title: 'Timeline Planner', subtitle: 'Scene & audio track timing grid', keywords: 'tracks blocks sync' },
  { id: 'shot-list', title: 'Shot List', subtitle: 'Camera framing, lens, angle & setup status', keywords: 'camera lens framing lighting shots' },
  { id: 'storyboard', title: 'Storyboard', subtitle: 'Visual shot panels & frame sketches', keywords: 'sketch frames panels draw boards' },
  { id: 'production', title: 'Production Manager', subtitle: 'Department Kanban tasks & calendar', keywords: 'tasks kanban calendar departments' },
  { id: 'assets', title: 'Asset Library', subtitle: 'Local references & Drive media', keywords: 'files uploads references' },
  { id: 'ai-assistant', title: 'AI Assistant', subtitle: 'Optional creative story & sheet assistant', keywords: 'brainstorm gemini ollama' },
  { id: 'export-center', title: 'Export Center', subtitle: 'PDF, DOCX, Fountain, CSV & ZIP backup', keywords: 'pdf docx backup zip export' },
  { id: 'settings', title: 'Settings & Workspace', subtitle: 'Palettes, typography, AI & Google OAuth', keywords: 'theme fonts api key google oauth' },
];

interface QuickActionCommand {
  id: PaletteQuickActionId;
  title: string;
  subtitle: string;
  keywords: string;
  icon: React.ReactNode;
}

const QUICK_ACTIONS: QuickActionCommand[] = [
  {
    id: 'new-scene',
    title: 'New Scene',
    subtitle: 'Create a blank screenplay scene in active slate',
    keywords: 'add screenplay scene slugline script',
    icon: <FilePlus2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />,
  },
  {
    id: 'add-task',
    title: 'Add Task',
    subtitle: 'Open Production Manager to log a crew task',
    keywords: 'production todo task checklist',
    icon: <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />,
  },
  {
    id: 'pin-note',
    title: 'Pin Note',
    subtitle: 'Jump to Production Notes & pin a reminder',
    keywords: 'note sticky pin camera sound schedule',
    icon: <Pin className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />,
  },
  {
    id: 'new-project',
    title: 'New Project',
    subtitle: 'Start a fresh film, short, trailer, or series slate',
    keywords: 'slate film short project create',
    icon: <FolderPlus className="w-3.5 h-3.5 text-[var(--mithra-red)]" />,
  },
  {
    id: 'init-drive',
    title: 'Initialize Drive',
    subtitle: 'Create project folders in Google Drive workspace',
    keywords: 'google drive folders sync workspace',
    icon: <Cloud className="w-3.5 h-3.5 text-sky-400" />,
  },
];

const TYPE_TONE_MAP: Record<string, 'default' | 'red' | 'gold' | 'green' | 'muted'> = {
  scene: 'gold',
  shot: 'red',
  board: 'default',
  character: 'gold',
  beat: 'muted',
  idea: 'gold',
  task: 'green',
  note: 'muted',
  mind_map: 'default',
};

interface Props {
  open: boolean;
  activeProject: Project | null;
  projects: Project[];
  onClose: () => void;
  onNavigate: (module: ModuleId, projectId?: string | null) => void;
  onQuickAction: (action: PaletteQuickActionId) => void;
  onPaletteChange?: (palette: PaletteId) => void;
}

export const CommandPalette: React.FC<Props> = ({
  open,
  activeProject,
  projects,
  onClose,
  onNavigate,
  onQuickAction,
  onPaletteChange,
}) => {
  const [query, setQuery] = useState('');
  const [indexItems, setIndexItems] = useState<SearchIndexItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (!activeProject?.id) {
      setIndexItems([]);
      return;
    }
    let alive = true;
    setLoading(true);
    apiFetch<{ project_id: string; items: SearchIndexItem[] }>(
      `/api/projects/${activeProject.id}/search-index`
    )
      .then((res) => {
        if (alive) setIndexItems(res.items || []);
      })
      .catch(() => {
        if (alive) setIndexItems([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, activeProject?.id]);

  const moduleFuse = useMemo(
    () =>
      new Fuse(MODULE_COMMANDS, {
        keys: [
          { name: 'title', weight: 0.5 },
          { name: 'subtitle', weight: 0.25 },
          { name: 'keywords', weight: 0.25 },
        ],
        threshold: 0.38,
        ignoreLocation: true,
      }),
    []
  );

  const itemsFuse = useMemo(
    () =>
      new Fuse(indexItems, {
        keys: [
          { name: 'title', weight: 0.55 },
          { name: 'subtitle', weight: 0.25 },
          { name: 'type', weight: 0.1 },
          { name: 'status', weight: 0.1 },
        ],
        threshold: 0.38,
        ignoreLocation: true,
      }),
    [indexItems]
  );

  const actionsFuse = useMemo(
    () =>
      new Fuse(QUICK_ACTIONS, {
        keys: [
          { name: 'title', weight: 0.5 },
          { name: 'subtitle', weight: 0.25 },
          { name: 'keywords', weight: 0.25 },
        ],
        threshold: 0.38,
        ignoreLocation: true,
      }),
    []
  );

  const trimmed = query.trim();
  const filteredModules = useMemo(() => {
    if (!trimmed) return MODULE_COMMANDS.slice(0, 7);
    return moduleFuse.search(trimmed).map((r) => r.item).slice(0, 6);
  }, [trimmed, moduleFuse]);

  const filteredItems = useMemo(() => {
    if (!trimmed) return indexItems.slice(0, 8);
    return itemsFuse.search(trimmed).map((r) => r.item).slice(0, 12);
  }, [trimmed, indexItems, itemsFuse]);

  const filteredActions = useMemo(() => {
    if (!trimmed) return QUICK_ACTIONS;
    return actionsFuse.search(trimmed).map((r) => r.item);
  }, [trimmed, actionsFuse]);

  const filteredProjects = useMemo(() => {
    if (!trimmed) return projects.slice(0, 4);
    const q = trimmed.toLowerCase();
    return projects.filter((p) => p.title.toLowerCase().includes(q)).slice(0, 4);
  }, [trimmed, projects]);

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      label="Mithramandali Studio Command Palette"
      shouldFilter={false}
    >
      <div className="px-4 py-3 border-b border-[var(--lg-border)] flex items-center gap-3 bg-transparent">
        <span className="w-7 h-7 rounded-full bg-[var(--lg-nav-active-bg)] border border-[var(--lg-border)] flex items-center justify-center shrink-0">
          <Search className="w-3.5 h-3.5 text-[var(--mandali-gold)]" aria-hidden="true" />
        </span>
        <Command.Input
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder={
            activeProject
              ? `Search ${activeProject.title} (shots, scenes, characters, tasks) or run action…`
              : 'Jump to module or run quick action…'
          }
        />
        <kbd className="text-[10px] font-mono-time px-1.5 py-0.5 rounded-full bg-white/10 text-[var(--text-muted)] shrink-0">
          ESC
        </kbd>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close command palette"
          className="p-1.5 rounded-full hover:bg-[var(--lg-nav-active-bg)] text-[var(--text-secondary)] cursor-pointer shrink-0 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <Command.List>
        {loading && (
          <div className="px-3 py-2 text-[11px] text-[var(--text-muted)]">
            Indexing active slate records…
          </div>
        )}

        {activeProject && filteredItems.length > 0 && (
          <Command.Group heading={`Active Slate Items (${activeProject.title})`}>
            {filteredItems.map((item) => (
              <Command.Item
                key={`${item.type}-${item.id}`}
                value={`${item.type}-${item.id}-${item.title}`}
                onSelect={() => {
                  onNavigate(item.route, item.project_id);
                  onClose();
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {item.type === 'shot' ? (
                    <Camera className="w-3.5 h-3.5 text-[var(--mithra-red)] shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)] shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                      {item.title}
                    </div>
                    {item.subtitle && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {item.subtitle}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Badge tone={TYPE_TONE_MAP[item.type] || 'muted'}>{item.type}</Badge>
                </div>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {filteredActions.length > 0 && (
          <Command.Group heading="Quick Actions">
            {filteredActions.map((act) => (
              <Command.Item
                key={act.id}
                value={`action-${act.id}-${act.title}`}
                onSelect={() => {
                  onQuickAction(act.id);
                  onClose();
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {act.icon}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)]">{act.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{act.subtitle}</div>
                  </div>
                </div>
                <span className="text-[10px] font-mono-time text-[var(--mandali-gold-ink)]">Action</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {filteredModules.length > 0 && (
          <Command.Group heading="Jump to Module">
            {filteredModules.map((mod) => (
              <Command.Item
                key={mod.id}
                value={`mod-${mod.id}-${mod.title}`}
                onSelect={() => {
                  onNavigate(mod.id, activeProject?.id);
                  onClose();
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--mandali-gold)] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)]">{mod.title}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{mod.subtitle}</div>
                  </div>
                </div>
                <span className="text-[10px] font-mono-time text-[var(--text-muted)]">{mod.id}</span>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {filteredProjects.length > 0 && (
          <Command.Group heading="Switch Project Slate">
            {filteredProjects.map((p) => (
              <Command.Item
                key={p.id}
                value={`proj-${p.id}-${p.title}`}
                onSelect={() => {
                  onNavigate('dashboard', p.id);
                  onClose();
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Film className="w-3.5 h-3.5 text-[var(--mandali-gold)] shrink-0" />
                  <span className="text-xs font-medium truncate">{p.title}</span>
                </div>
                <Badge tone={p.id === activeProject?.id ? 'gold' : 'muted'}>{p.status}</Badge>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {onPaletteChange && !trimmed && (
          <Command.Group heading="Studio Palettes">
            {STUDIO_PALETTES.slice(0, 3).map((pal) => (
              <Command.Item
                key={pal.id}
                value={`palette-${pal.id}`}
                onSelect={() => {
                  onPaletteChange(pal.id);
                  onClose();
                }}
              >
                <div className="flex items-center gap-2">
                  <Palette className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                  <span className="text-xs font-medium">{pal.name}</span>
                </div>
                <div className="flex gap-1">
                  {pal.swatches.map((hex) => (
                    <span
                      key={hex}
                      className="w-2.5 h-2.5 rounded-xs border border-white/15"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </Command.Item>
            ))}
          </Command.Group>
        )}

        {trimmed &&
          filteredItems.length === 0 &&
          filteredModules.length === 0 &&
          filteredActions.length === 0 &&
          filteredProjects.length === 0 && (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No matching scenes, shots, tasks, or commands for "{trimmed}".
            </div>
          )}
      </Command.List>

      <div className="px-4 py-2.5 border-t border-[var(--lg-border)] bg-black/15 flex items-center justify-between text-[10px] text-[var(--text-muted)] font-mono-time">
        <span className="flex items-center gap-1.5">
          <kbd className="px-1.5 py-0.5 rounded bg-white/10">↑↓</kbd> Navigate
          <span className="opacity-40">•</span>
          <kbd className="px-1.5 py-0.5 rounded bg-white/10">↵</kbd> Open
          <span className="opacity-40">•</span>
          <kbd className="px-1.5 py-0.5 rounded bg-white/10">Esc</kbd> Close
        </span>
        <span>Fuse.js Fuzzy • Offline Ready</span>
      </div>
    </Command.Dialog>
  );
};
