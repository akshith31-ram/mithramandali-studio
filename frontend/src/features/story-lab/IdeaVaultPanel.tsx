import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DragDropProvider, useDroppable } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import { useDropzone } from 'react-dropzone';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import {
  ArrowRight,
  Brain,
  Check,
  Copy,
  Flame,
  FolderPlus,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  Columns3,
  List as ListIcon,
  Paperclip,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch, mediaUrl } from '@/lib/api';
import {
  IdeaAttachment,
  IdeaItem,
  IdeaPromotedTarget,
  ModuleId,
  Project,
  SaveState,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Textarea } from '@/components/ui/primitives';
import { HighlightMatch, SearchHit, useFuseSearch } from './fuseSearch';
import { TagChipInput, TagStat } from './TagChipInput';
import { CinemaPaletteStrip } from '@/components/shared/CinemaPaletteStrip';
import { VoiceSparkRecorder } from './VoiceSparkRecorder';

const IDEA_CATEGORIES = [
  { id: 'concept', label: 'Concept' },
  { id: 'dialogue', label: 'Dialogue' },
  { id: 'visual', label: 'Visual' },
  { id: 'situation', label: 'Situation' },
  { id: 'audio_sfx', label: 'Audio / SFX' },
  { id: 'twist', label: 'Twist' },
] as const;

const LANGUAGE_OPTIONS = [
  { id: 'english', label: 'EN' },
  { id: 'tenglish', label: 'Tenglish' },
  { id: 'telugu', label: 'తెలుగు' },
  { id: 'mixed', label: 'Mixed' },
] as const;

const STATUS_COLUMNS = [
  { key: 'spark', label: 'Spark', tone: 'gold' as const, hint: 'Raw flashes' },
  { key: 'developing', label: 'Developing', tone: 'default' as const, hint: 'Testing legs' },
  { key: 'parked', label: 'Parked', tone: 'muted' as const, hint: 'For later' },
  { key: 'promoted', label: 'Promoted', tone: 'green' as const, hint: 'Wired into story' },
];

const STARTER_TEMPLATES = [
  {
    name: 'Hostel Situation',
    category: 'situation',
    language_tag: 'tenglish',
    heat_rating: 3,
    tags: ['hostel', 'comedy', 'chaos'],
    title: 'Hostel Corridor Power Cut Panic',
    content: 'Current poyindi at 2 AM — roommate thinks his laptop crashed before submission, turns out charger was unplugged the whole time.',
  },
  {
    name: 'Dialogue Punch',
    category: 'dialogue',
    language_tag: 'mixed',
    heat_rating: 2,
    tags: ['ramana', 'one-liner', 'telugu'],
    title: 'Chai Bench Philosophy Punch',
    content: 'RAM: "Life lo clarity ledu ra..."\nRAMANA: "ఛాయ్ లో కప్పు సగం ఖాళీగా ఉన్నా పర్లేదు, బిస్కెట్ తడిసిపోతేనే అసలు బాధ."',
  },
  {
    name: 'Visual Frame',
    category: 'visual',
    language_tag: 'english',
    heat_rating: 2,
    tags: ['framing', 'neon', 'night'],
    title: 'Rain Reflection Through Cracked Helmet Visor',
    content: 'Low-angle ECU tracking two chai glasses steaming next to a wet footpath scooter headlight.',
  },
  {
    name: 'Twist Hook',
    category: 'twist',
    language_tag: 'tenglish',
    heat_rating: 3,
    tags: ['twist', 'cold-open'],
    title: 'The Delivery Guy Knows the Password',
    content: 'They spend 12 minutes trying to unlock the mystery phone — the late-night tiffin delivery guy casually enters 4 digits and walks away.',
  },
];

type ViewMode = 'grid' | 'board' | 'list';
type SortMode = 'pinned' | 'newest' | 'heat';
type AiSparkMode = 'twist_it' | 'tenglish_dialogue_variants' | 'visual_metaphor' | 'auto_tag';

interface AiSparkResult {
  ok: boolean;
  configured: boolean;
  provider?: string;
  mode: AiSparkMode;
  suggestions: string[];
  rationale: string;
  message: string;
}

interface PendingAttachment {
  id: string;
  kind: 'image' | 'audio';
  file: File;
  previewUrl: string;
}

interface Props {
  project: Project | null;
  onSaveState: (s: SaveState) => void;
  onProjectCreated: (p: Project) => void;
  refreshSignal?: number;
  onPromotedToSnowflake?: (stepNumber: number) => void;
  onPromotedToFoundation?: () => void;
  onNavigate?: (m: ModuleId) => void;
  onEntitiesChanged?: () => void;
}

function detectLanguage(text: string): 'english' | 'tenglish' | 'telugu' | 'mixed' {
  const teluguMatches = text.match(/[\u0C00-\u0C7F]/g) || [];
  const latinMatches = text.match(/[A-Za-z]/g) || [];
  if (teluguMatches.length > 0 && latinMatches.length > 0) return 'mixed';
  if (teluguMatches.length > 0) return 'telugu';
  const tenglishHints = /\b(ra|mava|maams|babai|bro|ipudu|ippudu|em|le|ledu|poyindi|cheyyali|cheppu|avvu|kavali|kadha|kada|chetta|pakkana|choodu|oka|nenu|nuvvu|manam)\b/i;
  if (tenglishHints.test(text)) return 'tenglish';
  return 'english';
}

function normalizeCategoryKey(cat: string): string {
  const low = (cat || '').trim().toLowerCase();
  if (low === 'story concept' || low === 'concept') return 'concept';
  if (low === 'dialogue' || low === 'dialogue idea') return 'dialogue';
  if (low === 'visual' || low === 'visual idea') return 'visual';
  if (low === 'situation') return 'situation';
  if (low === 'audio / sfx' || low === 'audio_sfx' || low === 'audio') return 'audio_sfx';
  if (low === 'twist') return 'twist';
  return low || 'concept';
}

function categoryLabel(cat: string): string {
  const key = normalizeCategoryKey(cat);
  const found = IDEA_CATEGORIES.find((c) => c.id === key);
  return found ? found.label : cat || 'Concept';
}

function languageLabel(lang: string): string {
  const found = LANGUAGE_OPTIONS.find((l) => l.id === (lang || '').toLowerCase());
  return found ? found.label : lang || 'Tenglish';
}

function parseIdeaTags(idea: IdeaItem): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushTag = (raw: string) => {
    const clean = raw.trim().replace(/^#+/, '');
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    out.push(clean);
  };
  try {
    const arr = JSON.parse(idea.tags_json || '[]');
    if (Array.isArray(arr)) arr.forEach((x) => pushTag(String(x)));
  } catch {
    // ignore
  }
  (idea.tags || '').split(',').forEach(pushTag);
  return out;
}

function parseAttachments(idea: IdeaItem): IdeaAttachment[] {
  try {
    const arr = JSON.parse(idea.attachments_json || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function parsePromotedTargets(idea: IdeaItem): IdeaPromotedTarget[] {
  const out: IdeaPromotedTarget[] = [];
  try {
    const arr = JSON.parse(idea.promoted_targets_json || '[]');
    if (Array.isArray(arr)) {
      arr.forEach((item) => {
        if (item && typeof item === 'object') out.push(item as IdeaPromotedTarget);
      });
    }
  } catch {
    // ignore
  }
  if (out.length === 0 && idea.promoted_target_json && idea.promoted_target_json !== '{}') {
    try {
      const obj = JSON.parse(idea.promoted_target_json);
      if (obj.snowflake_step) out.push({ target: 'snowflake', label: `Snowflake #${obj.snowflake_step}` });
      if (obj.mindmap_node_id) out.push({ target: 'mind_map', label: 'Mind Studio' });
      if (obj.foundation_field) out.push({ target: 'foundation', label: `Foundation:${obj.foundation_field}` });
    } catch {
      // ignore
    }
  }
  return out;
}

interface IdeaCardActions {
  onTogglePin: (idea: IdeaItem) => void;
  onEdit: (idea: IdeaItem) => void;
  onDuplicate: (idea: IdeaItem) => void;
  onDelete: (idea: IdeaItem) => void;
  onFilterTag: (tag: string) => void;
  onPromoteUnified: (idea: IdeaItem, target: 'foundation' | 'snowflake' | 'beat_board' | 'screenplay_scene' | 'mind_map') => void;
  onConvertProject: (idea: IdeaItem) => void;
  onRunAiSpark: (idea: IdeaItem, mode: AiSparkMode) => void;
  onNavigatePromoted: (target: string) => void;
}

const HeatBadge: React.FC<{ heat: number }> = ({ heat }) => {
  const count = Math.max(1, Math.min(3, heat || 1));
  return (
    <span
      title={`Heat Priority ${count}/3`}
      className="inline-flex items-center gap-0.5 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px]"
    >
      {[1, 2, 3].map((idx) => (
        <Flame
          key={idx}
          className={`w-2.5 h-2.5 ${
            idx <= count ? 'fill-[var(--mithra-red)] text-[var(--mithra-red)]' : 'text-[var(--text-muted)]/30'
          }`}
        />
      ))}
    </span>
  );
};

const IdeaCardContent: React.FC<{
  hit: SearchHit<IdeaItem>;
  project: Project | null;
  actions: IdeaCardActions;
  dragHandleRef?: React.Ref<HTMLButtonElement>;
  compact?: boolean;
}> = ({ hit, project, actions, dragHandleRef, compact = false }) => {
  const { item: idea, matches } = hit;
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);

  const tags = useMemo(() => parseIdeaTags(idea), [idea]);
  const attachments = useMemo(() => parseAttachments(idea), [idea]);
  const promotedTargets = useMemo(() => parsePromotedTargets(idea), [idea]);
  const imageAtts = attachments.filter((a) => a.kind === 'image');
  const audioAtts = attachments.filter((a) => a.kind === 'audio');
  const pinned = Boolean(idea.is_pinned || idea.is_favorite);

  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          {dragHandleRef && (
            <button
              ref={dragHandleRef}
              type="button"
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing mt-0.5"
              title="Drag to move column"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </button>
          )}
          <Badge tone="gold">{categoryLabel(idea.category)}</Badge>
          <Badge tone="muted">{languageLabel(idea.language_tag)}</Badge>
          <HeatBadge heat={idea.heat_rating || 1} />
          {idea.variant_of_id && <Badge tone="default">Variant</Badge>}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => actions.onTogglePin(idea)}
            title={pinned ? 'Unpin spark' : 'Pin spark to top'}
            className="rounded p-1 hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            <Pin
              className={`w-3.5 h-3.5 ${
                pinned ? 'fill-[var(--mandali-gold)] text-[var(--mandali-gold)]' : 'text-[var(--text-muted)]'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => actions.onDuplicate(idea)}
            title="Duplicate spark"
            className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => actions.onDelete(idea)}
            title="Delete spark"
            className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => actions.onEdit(idea)}
        className="block text-left text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--mandali-gold-ink)] cursor-pointer leading-snug font-telugu w-full"
      >
        <HighlightMatch text={idea.title} matches={matches} fieldKey="title" />
      </button>

      {idea.content && (
        <p
          className={`text-xs text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed font-telugu ${
            compact ? 'line-clamp-3' : 'line-clamp-4'
          }`}
        >
          <HighlightMatch text={idea.content} matches={matches} fieldKey="content" />
        </p>
      )}

      {/* Image attachments strip */}
      {project && imageAtts.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {imageAtts.slice(0, compact ? 2 : 3).map((att) => (
            <button
              key={att.id}
              type="button"
              onClick={() => actions.onEdit(idea)}
              className="group relative h-16 w-24 overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
            >
              <img
                src={mediaUrl(project.slug, att.rel_path)}
                alt={att.filename}
                className="h-full w-full object-cover group-hover:scale-105 transition-transform"
              />
            </button>
          ))}
        </div>
      )}

      {/* Audio voice spark players */}
      {project && audioAtts.length > 0 && (
        <div className="space-y-1">
          {audioAtts.slice(0, 1).map((att) => (
            <audio
              key={att.id}
              src={mediaUrl(project.slug, att.rel_path)}
              controls
              className="h-8 w-full"
            />
          ))}
        </div>
      )}

      {/* Tags */}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {tags.slice(0, 6).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => actions.onFilterTag(t)}
              className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:border-[var(--mandali-gold)] hover:text-[var(--mandali-gold-ink)] transition-colors cursor-pointer"
            >
              #{t}
            </button>
          ))}
        </div>
      )}

      {/* Promoted target pills */}
      {promotedTargets.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {promotedTargets.map((p, i) => (
            <button
              key={`${p.target}-${i}`}
              type="button"
              onClick={() => actions.onNavigatePromoted(p.target)}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--status-success)]/15 border border-[var(--status-success)]/30 px-2 py-0.5 text-[10px] font-medium text-[var(--status-success)] hover:bg-[var(--status-success)]/25 cursor-pointer"
            >
              <Check className="w-2.5 h-2.5" />
              <span>{p.label || p.target}</span>
            </button>
          ))}
        </div>
      )}

      {/* Footer Actions */}
      <div className="relative flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-[var(--border-subtle)]">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => actions.onEdit(idea)} className="h-6 px-2 text-[11px]">
            Open / Edit
          </Button>
          <div className="relative">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAiOpen((v) => !v);
                setPromoteOpen(false);
              }}
              className="h-6 px-2 text-[11px] text-[var(--mandali-gold-ink)]"
            >
              <Sparkles className="w-3 h-3 text-[var(--mandali-gold)]" />
              AI Spark
            </Button>
            {aiOpen && (
              <div className="absolute left-0 bottom-8 z-30 w-52 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl p-1.5 space-y-0.5">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                  AI Creative Spark
                </div>
                {(
                  [
                    ['twist_it', 'Twist It (3 Hooks)'],
                    ['tenglish_dialogue_variants', '3 Tenglish Variants'],
                    ['visual_metaphor', 'Visual Metaphor'],
                    ['auto_tag', 'Auto-Tag Suggestions'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setAiOpen(false);
                      actions.onRunAiSpark(idea, mode);
                    }}
                    className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer flex items-center justify-between"
                  >
                    <span>{label}</span>
                    <Wand2 className="w-3 h-3 text-[var(--mandali-gold)]" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="relative">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setPromoteOpen((v) => !v);
              setAiOpen(false);
            }}
            className="h-6 px-2 text-[11px]"
          >
            Promote <ArrowRight className="w-3 h-3" />
          </Button>
          {promoteOpen && (
            <div className="absolute right-0 bottom-8 z-30 w-56 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl p-1.5 space-y-0.5">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                Promote Spark To…
              </div>
              {project ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setPromoteOpen(false);
                      actions.onPromoteUnified(idea, 'foundation');
                    }}
                    className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    Story Foundation (Premise)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPromoteOpen(false);
                      actions.onPromoteUnified(idea, 'snowflake');
                    }}
                    className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    Snowflake Step 1
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPromoteOpen(false);
                      actions.onPromoteUnified(idea, 'beat_board');
                    }}
                    className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    Beat Board Card
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPromoteOpen(false);
                      actions.onPromoteUnified(idea, 'screenplay_scene');
                    }}
                    className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer"
                  >
                    Screenplay Scene
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPromoteOpen(false);
                      actions.onPromoteUnified(idea, 'mind_map');
                    }}
                    className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--text-primary)] cursor-pointer flex items-center justify-between"
                  >
                    <span>Mind Studio Node</span>
                    <Brain className="w-3 h-3 text-[var(--mandali-gold)]" />
                  </button>
                </>
              ) : (
                <div className="px-2 py-1.5 text-[11px] text-[var(--text-muted)]">
                  Select a slate to promote into project modules.
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setPromoteOpen(false);
                  actions.onConvertProject(idea);
                }}
                className="w-full text-left px-2 py-1.5 text-xs rounded hover:bg-[var(--bg-hover)] text-[var(--mandali-gold-ink)] cursor-pointer border-t border-[var(--border-subtle)] mt-1 pt-1.5 flex items-center justify-between"
              >
                <span>Convert to New Slate</span>
                <FolderPlus className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const SortableBoardCard: React.FC<{
  hit: SearchHit<IdeaItem>;
  index: number;
  columnKey: string;
  project: Project | null;
  actions: IdeaCardActions;
}> = ({ hit, index, columnKey, project, actions }) => {
  const { ref, handleRef, isDragging } = useSortable({
    id: hit.item.id,
    index,
    type: 'idea',
    accept: 'idea',
    group: columnKey,
  });

  return (
    <div
      ref={ref}
      className={`rounded-[14px] border p-3.5 transition-all duration-150 ${
        isDragging
          ? 'opacity-75 border-[var(--mandali-gold)] bg-[var(--bg-surface)] shadow-xl scale-[1.01]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--mandali-gold)]/55 hover:-translate-y-[1px] hover:shadow-[var(--shadow-panel)]'
      }`}
    >
      <IdeaCardContent hit={hit} project={project} actions={actions} dragHandleRef={handleRef} compact />
    </div>
  );
};

const KanbanColumn: React.FC<{
  columnKey: string;
  label: string;
  hint: string;
  tone: 'gold' | 'default' | 'muted' | 'green';
  hits: SearchHit<IdeaItem>[];
  children: React.ReactNode;
}> = ({ columnKey, label, hint, tone, hits, children }) => {
  const { ref, isDropTarget } = useDroppable({
    id: columnKey,
    type: 'column',
    accept: 'idea',
  });

  return (
    <div
      ref={ref}
      data-column-key={columnKey}
      className={`rounded-[16px] border p-3 flex flex-col gap-2.5 min-h-[260px] transition-colors ${
        isDropTarget
          ? 'bg-[var(--mandali-gold-soft)]/25 border-[var(--mandali-gold)]'
          : 'bg-[var(--bg-elevated)]/40 border-[var(--border-subtle)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
        <div>
          <div className="flex items-center gap-1.5">
            <Badge tone={tone}>{label}</Badge>
            <span className="text-[11px] font-mono-time text-[var(--text-muted)]">{hits.length}</span>
          </div>
          <p className="text-[10px] text-[var(--text-muted)] mt-0.5">{hint}</p>
        </div>
      </div>
      <div className="flex-1 space-y-2.5 min-h-[180px]">
        {children}
        {hits.length === 0 && (
          <div className="h-24 rounded-[5px] border border-dashed border-[var(--border-subtle)] flex items-center justify-center text-[11px] text-[var(--text-muted)]">
            Drop card here
          </div>
        )}
      </div>
    </div>
  );
};

export const IdeaVaultPanel: React.FC<Props> = ({
  project,
  onSaveState,
  onProjectCreated,
  refreshSignal,
  onPromotedToSnowflake,
  onPromotedToFoundation,
  onNavigate,
  onEntitiesChanged,
}) => {
  const [ideas, setIdeas] = useState<IdeaItem[]>([]);
  const [tagStats, setTagStats] = useState<TagStat[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sortMode, setSortMode] = useState<SortMode>('pinned');
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [filterLang, setFilterLang] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [captureDrawerOpen, setCaptureDrawerOpen] = useState(false);

  // Full capture form state
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>('concept');
  const [languageTag, setLanguageTag] = useState<'english' | 'tenglish' | 'telugu' | 'mixed'>('tenglish');
  const [langOverridden, setLangOverridden] = useState(false);
  const [tagsList, setTagsList] = useState<string[]>([]);
  const [heatRating, setHeatRating] = useState<number>(2);
  const [isPinned, setIsPinned] = useState<boolean>(false);
  const [content, setContent] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [savingCapture, setSavingCapture] = useState(false);

  // Slim top inline quick-capture state (visible when 1+ ideas exist)
  const [quickTitle, setQuickTitle] = useState('');
  const [quickCategory, setQuickCategory] = useState<string>('concept');
  const [quickNotes, setQuickNotes] = useState('');

  // Slide-over edit drawer state
  const [editingIdea, setEditingIdea] = useState<IdeaItem | null>(null);
  const [editingTags, setEditingTags] = useState<string[]>([]);
  const [uploadingEditAtt, setUploadingEditAtt] = useState(false);

  // AI Spark preview card state
  const [aiPreview, setAiPreview] = useState<{
    idea: IdeaItem;
    result: AiSparkResult;
    selectedIdx: number;
  } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  const captureTitleRef = useRef<HTMLInputElement | null>(null);
  const captureNotesRef = useRef<HTMLTextAreaElement | null>(null);
  const initializedDrawerForProjectRef = useRef<string>('__init__');

  const loadIdeas = useCallback(async () => {
    try {
      const qs = project ? `?project_id=${encodeURIComponent(project.id)}` : '';
      const data = await apiFetch<IdeaItem[]>(`/api/ideas${qs}`);
      setIdeas(data);
      const projKey = project?.id || '__global__';
      if (initializedDrawerForProjectRef.current !== projKey) {
        initializedDrawerForProjectRef.current = projKey;
        setCaptureDrawerOpen(data.length === 0);
      } else if (data.length === 0) {
        setCaptureDrawerOpen(true);
      }
      if (project) {
        try {
          const tagResp = await apiFetch<{ tags: TagStat[] }>(`/api/story-lab/${project.id}/ideas/tags`);
          setTagStats(tagResp.tags || []);
        } catch {
          // ignore
        }
      } else {
        const counts = new Map<string, number>();
        data.forEach((row) => {
          parseIdeaTags(row).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
        });
        setTagStats(
          Array.from(counts.entries())
            .map(([tag, count]) => ({ tag, count }))
            .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
        );
      }
    } catch {
      // keep UI safe
    }
  }, [project]);

  useEffect(() => {
    loadIdeas();
  }, [loadIdeas, refreshSignal]);

  // Keyboard shortcut N / Alt+N to toggle Quick Capture Drawer when not typing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setCaptureDrawerOpen((prev) => !prev);
        window.setTimeout(() => captureTitleRef.current?.focus(), 60);
      } else if (!isTyping && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setCaptureDrawerOpen((prev) => !prev);
        window.setTimeout(() => captureTitleRef.current?.focus(), 60);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auto-grow capture notes textarea + auto-detect language
  useEffect(() => {
    const el = captureNotesRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(260, Math.max(92, el.scrollHeight))}px`;
    }
    if (!langOverridden && (title.trim() || content.trim())) {
      setLanguageTag(detectLanguage(`${title} ${content}`));
    }
  }, [title, content, langOverridden]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      pendingAttachments.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addPendingFiles = useCallback((files: File[]) => {
    const additions: PendingAttachment[] = [];
    for (const file of files) {
      const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
      const isAudio = file.type.startsWith('audio/') || /\.(webm|ogg|mp3|wav|m4a)$/i.test(file.name);
      if (!isImg && !isAudio) {
        toast.error(`Unsupported file "${file.name}". Use PNG/JPG/WEBP/GIF or WEBM/OGG/MP3/WAV/M4A.`);
        continue;
      }
      additions.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: isImg ? 'image' : 'audio',
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (additions.length > 0) {
      setPendingAttachments((prev) => [...prev, ...additions]);
    }
  }, []);

  const removePendingAttachment = (attId: string) => {
    setPendingAttachments((prev) => {
      const target = prev.find((x) => x.id === attId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((x) => x.id !== attId);
    });
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: addPendingFiles,
    accept: {
      'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
      'audio/*': ['.webm', '.ogg', '.mp3', '.wav', '.m4a'],
    },
    multiple: true,
  });

  const handlePasteMedia = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (it.kind === 'file') {
        const file = it.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      addPendingFiles(files);
      toast.success(`Pasted ${files.length} media attachment(s) ready to save.`);
    }
  };

  const fuseKeys = useMemo(
    () => [
      { name: 'title', weight: 0.45 },
      { name: 'tags', weight: 0.25 },
      { name: 'content', weight: 0.22 },
      { name: 'category', weight: 0.08 },
    ],
    []
  );

  const facetedIdeas = useMemo(() => {
    const filtered = ideas.filter((i) => {
      if (filterCat && normalizeCategoryKey(i.category) !== normalizeCategoryKey(filterCat)) return false;
      if (filterLang && (i.language_tag || 'tenglish').toLowerCase() !== filterLang.toLowerCase()) return false;
      if (filterTag) {
        const iTags = parseIdeaTags(i).map((t) => t.toLowerCase());
        if (!iTags.includes(filterTag.toLowerCase())) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'heat') {
        const hd = (b.heat_rating || 1) - (a.heat_rating || 1);
        if (hd !== 0) return hd;
      } else if (sortMode === 'pinned') {
        const pa = a.is_pinned || a.is_favorite ? 1 : 0;
        const pb = b.is_pinned || b.is_favorite ? 1 : 0;
        if (pb !== pa) return pb - pa;
      }
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });
  }, [ideas, filterCat, filterLang, filterTag, sortMode]);

  const searchHits = useFuseSearch(facetedIdeas, fuseKeys, search, 0.36);
  const hitById = useMemo(() => new Map(searchHits.map((h) => [h.item.id, h])), [searchHits]);

  // Kanban columns state
  const buildColumnRecord = useCallback((hits: SearchHit<IdeaItem>[]) => {
    const record: Record<string, IdeaItem[]> = {
      spark: [],
      developing: [],
      parked: [],
      promoted: [],
    };
    for (const h of hits) {
      const key = record[h.item.status] ? h.item.status : 'spark';
      record[key].push(h.item);
    }
    return record;
  }, []);

  const [columnsState, setColumnsState] = useState<Record<string, IdeaItem[]>>(() => buildColumnRecord(searchHits));
  const columnsRef = useRef(columnsState);
  const snapshotRef = useRef<Record<string, IdeaItem[]> | null>(null);

  useEffect(() => {
    const next = buildColumnRecord(searchHits);
    columnsRef.current = next;
    setColumnsState(next);
  }, [searchHits, buildColumnRecord]);

  const uploadAttachmentForIdea = async (ideaId: string, file: File): Promise<IdeaItem | null> => {
    if (!project) return null;
    const form = new FormData();
    form.append('file', file);
    return apiFetch<IdeaItem>(`/api/story-lab/${project.id}/ideas/${ideaId}/attachments`, {
      method: 'POST',
      body: form,
    });
  };

  const resetCaptureForm = () => {
    setTitle('');
    setContent('');
    setTagsList([]);
    setHeatRating(2);
    setIsPinned(false);
    setLangOverridden(false);
    setLanguageTag('tenglish');
    pendingAttachments.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setPendingAttachments([]);
  };

  const handleCaptureSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!title.trim()) return;
    setSavingCapture(true);
    onSaveState('saving');
    try {
      let created = await apiFetch<IdeaItem>('/api/ideas', {
        method: 'POST',
        body: JSON.stringify({
          project_id: project?.id || null,
          title: title.trim(),
          category,
          content,
          tags: tagsList.join(', '),
          tags_json: JSON.stringify(tagsList),
          language_tag: languageTag,
          heat_rating: heatRating,
          is_pinned: isPinned,
          is_favorite: isPinned,
          status: 'spark',
          sort_order: ideas.length,
        }),
      });

      if (project && pendingAttachments.length > 0) {
        for (const att of pendingAttachments) {
          const updated = await uploadAttachmentForIdea(created.id, att.file);
          if (updated) created = updated;
        }
      }

      resetCaptureForm();
      setCaptureDrawerOpen(false);
      await loadIdeas();
      onEntitiesChanged?.();
      onSaveState('saved');
      toast.success(`Captured spark "${created.title}"`);
    } catch (err) {
      onSaveState('error');
      toast.error(err instanceof Error ? err.message : 'Failed to save idea.');
    } finally {
      setSavingCapture(false);
    }
  };

  const handleInlineQuickCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTitle.trim()) return;
    onSaveState('saving');
    try {
      const detectedLang = detectLanguage(`${quickTitle} ${quickNotes}`);
      const created = await apiFetch<IdeaItem>('/api/ideas', {
        method: 'POST',
        body: JSON.stringify({
          project_id: project?.id || null,
          title: quickTitle.trim(),
          category: quickCategory,
          content: quickNotes.trim(),
          language_tag: detectedLang,
          heat_rating: 2,
          status: 'spark',
          sort_order: ideas.length,
        }),
      });
      setQuickTitle('');
      setQuickNotes('');
      await loadIdeas();
      onEntitiesChanged?.();
      onSaveState('saved');
      toast.success(`Quick-saved "${created.title}"`);
    } catch (err) {
      onSaveState('error');
      toast.error(err instanceof Error ? err.message : 'Quick capture failed.');
    }
  };

  const applyStarterTemplate = (tpl: (typeof STARTER_TEMPLATES)[number]) => {
    setTitle(tpl.title);
    setCategory(tpl.category);
    setLanguageTag(tpl.language_tag as 'english' | 'tenglish' | 'telugu' | 'mixed');
    setLangOverridden(true);
    setHeatRating(tpl.heat_rating);
    setTagsList(tpl.tags);
    setContent(tpl.content);
    setCaptureDrawerOpen(true);
    window.setTimeout(() => captureTitleRef.current?.focus(), 40);
  };

  const persistColumnMove = async (nextCols: Record<string, IdeaItem[]>) => {
    if (!project) return;
    const moves: Array<{ id: string; status: string; sort_order: number }> = [];
    Object.entries(nextCols).forEach(([colKey, list]) => {
      list.forEach((item, idx) => {
        moves.push({ id: item.id, status: colKey, sort_order: idx });
      });
    });
    onSaveState('saving');
    try {
      await apiFetch(`/api/story-lab/${project.id}/ideas/reorder`, {
        method: 'POST',
        body: JSON.stringify({ moves }),
      });
      onSaveState('saved');
    } catch {
      onSaveState('error');
    }
  };

  const togglePin = async (idea: IdeaItem) => {
    const nextPinned = !(idea.is_pinned || idea.is_favorite);
    onSaveState('saving');
    try {
      await apiFetch(`/api/ideas/${idea.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_pinned: nextPinned, is_favorite: nextPinned }),
      });
      await loadIdeas();
      onSaveState('saved');
    } catch {
      onSaveState('error');
    }
  };

  const duplicateIdea = async (idea: IdeaItem) => {
    onSaveState('saving');
    try {
      const parsedTags = parseIdeaTags(idea);
      await apiFetch<IdeaItem>('/api/ideas', {
        method: 'POST',
        body: JSON.stringify({
          project_id: project?.id || idea.project_id,
          title: `${idea.title} (Copy)`,
          category: idea.category,
          content: idea.content,
          tags: parsedTags.join(', '),
          tags_json: JSON.stringify(parsedTags),
          language_tag: idea.language_tag || 'tenglish',
          heat_rating: idea.heat_rating || 2,
          is_pinned: false,
          status: 'spark',
          variant_of_id: idea.id,
        }),
      });
      await loadIdeas();
      onEntitiesChanged?.();
      onSaveState('saved');
      toast.success(`Duplicated "${idea.title}"`);
    } catch (err) {
      onSaveState('error');
      toast.error(err instanceof Error ? err.message : 'Failed to duplicate.');
    }
  };

  const deleteIdea = async (idea: IdeaItem) => {
    const snapshot = { ...idea };
    onSaveState('saving');
    try {
      await apiFetch(`/api/ideas/${idea.id}`, { method: 'DELETE' });
      await loadIdeas();
      onEntitiesChanged?.();
      onSaveState('saved');
      toast.success(`Deleted "${idea.title}"`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            try {
              await apiFetch('/api/ideas', {
                method: 'POST',
                body: JSON.stringify({
                  project_id: snapshot.project_id,
                  title: snapshot.title,
                  category: snapshot.category,
                  content: snapshot.content,
                  tags: snapshot.tags,
                  tags_json: snapshot.tags_json || '[]',
                  language_tag: snapshot.language_tag || 'tenglish',
                  heat_rating: snapshot.heat_rating || 2,
                  is_pinned: Boolean(snapshot.is_pinned),
                  is_favorite: Boolean(snapshot.is_favorite),
                  status: snapshot.status || 'spark',
                  promoted_targets_json: snapshot.promoted_targets_json || '[]',
                }),
              });
              await loadIdeas();
              onEntitiesChanged?.();
              toast.success(`Restored "${snapshot.title}"`);
            } catch {
              toast.error('Could not undo delete.');
            }
          },
        },
      });
    } catch {
      onSaveState('error');
      toast.error('Failed to delete spark.');
    }
  };

  const promoteUnified = async (
    idea: IdeaItem,
    target: 'foundation' | 'snowflake' | 'beat_board' | 'screenplay_scene' | 'mind_map'
  ) => {
    if (!project) return;
    onSaveState('saving');
    try {
      const res = await apiFetch<{
        ok: boolean;
        idea: IdeaItem;
        promoted_target: IdeaPromotedTarget;
      }>(`/api/story-lab/${project.id}/ideas/${idea.id}/promote`, {
        method: 'POST',
        body: JSON.stringify({ target, step_number: 1, target_field: 'premise' }),
      });
      await loadIdeas();
      onEntitiesChanged?.();
      onSaveState('saved');
      toast.success(`Promoted to ${res.promoted_target?.label || target}`);
    } catch (err) {
      onSaveState('error');
      toast.error(err instanceof Error ? err.message : 'Promote failed.');
    }
  };

  const convertToProject = async (idea: IdeaItem) => {
    try {
      const proj = await apiFetch<Project>(`/api/ideas/${idea.id}/convert-to-project`, { method: 'POST' });
      onProjectCreated(proj);
      toast.success(`Created project "${proj.title}" from spark.`);
    } catch {
      toast.error('Could not convert spark into a new project.');
    }
  };

  const runAiSpark = async (idea: IdeaItem, mode: AiSparkMode) => {
    if (!project) {
      toast.info('Select a project slate to run AI Spark with story context.');
      return;
    }
    setAiBusy(true);
    try {
      const res = await apiFetch<AiSparkResult>(`/api/story-lab/${project.id}/ideas/${idea.id}/ai-spark`, {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      setAiPreview({ idea, result: res, selectedIdx: 0 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI Spark failed.');
    } finally {
      setAiBusy(false);
    }
  };

  const applyAiSaveVariant = async () => {
    if (!aiPreview) return;
    const { idea, result, selectedIdx } = aiPreview;
    const chosen = result.suggestions[selectedIdx] || result.suggestions[0] || '';
    if (!chosen) return;
    onSaveState('saving');
    try {
      if (result.mode === 'auto_tag') {
        const merged = Array.from(new Set([...parseIdeaTags(idea), ...result.suggestions.map((s) => s.replace(/^#+/, '').trim()).filter(Boolean)]));
        await apiFetch(`/api/ideas/${idea.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ tags: merged.join(', '), tags_json: JSON.stringify(merged) }),
        });
        toast.success('Applied suggested tags to spark.');
      } else {
        await apiFetch('/api/ideas', {
          method: 'POST',
          body: JSON.stringify({
            project_id: project?.id || idea.project_id,
            title: `${idea.title} (Variant)`,
            category: result.mode === 'visual_metaphor' ? 'visual' : idea.category,
            content: chosen,
            tags: idea.tags,
            tags_json: idea.tags_json || '[]',
            language_tag: result.mode === 'tenglish_dialogue_variants' ? 'tenglish' : idea.language_tag || 'tenglish',
            heat_rating: idea.heat_rating || 2,
            status: 'spark',
            variant_of_id: idea.id,
          }),
        });
        toast.success('Saved AI suggestion as linked Variant.');
      }
      setAiPreview(null);
      await loadIdeas();
      onEntitiesChanged?.();
      onSaveState('saved');
    } catch {
      onSaveState('error');
    }
  };

  const applyAiAppend = async () => {
    if (!aiPreview) return;
    const { idea, result, selectedIdx } = aiPreview;
    const chosen = result.suggestions[selectedIdx] || result.suggestions[0] || '';
    if (!chosen) return;
    onSaveState('saving');
    try {
      if (result.mode === 'auto_tag') {
        const merged = Array.from(new Set([...parseIdeaTags(idea), ...chosen.split(',').map((s) => s.replace(/^#+/, '').trim()).filter(Boolean)]));
        await apiFetch(`/api/ideas/${idea.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ tags: merged.join(', '), tags_json: JSON.stringify(merged) }),
        });
      } else {
        const nextContent = idea.content.trim() ? `${idea.content.trim()}\n\n---\n${chosen}` : chosen;
        await apiFetch(`/api/ideas/${idea.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ content: nextContent }),
        });
      }
      setAiPreview(null);
      await loadIdeas();
      onSaveState('saved');
      toast.success('Appended suggestion to spark.');
    } catch {
      onSaveState('error');
    }
  };

  const openEditDrawer = (idea: IdeaItem) => {
    setEditingIdea(idea);
    setEditingTags(parseIdeaTags(idea));
  };

  const handleSaveEdit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editingIdea) return;
    onSaveState('saving');
    try {
      const updated = await apiFetch<IdeaItem>(`/api/ideas/${editingIdea.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editingIdea.title,
          category: editingIdea.category,
          content: editingIdea.content,
          tags: editingTags.join(', '),
          tags_json: JSON.stringify(editingTags),
          status: editingIdea.status,
          language_tag: editingIdea.language_tag || detectLanguage(`${editingIdea.title} ${editingIdea.content}`),
          heat_rating: editingIdea.heat_rating || 2,
          is_pinned: Boolean(editingIdea.is_pinned),
          is_favorite: Boolean(editingIdea.is_pinned),
        }),
      });
      setEditingIdea(null);
      await loadIdeas();
      onEntitiesChanged?.();
      onSaveState('saved');
      toast.success(`Updated "${updated.title}"`);
    } catch {
      onSaveState('error');
    }
  };

  const handleEditAttachmentUpload = async (file: File) => {
    if (!editingIdea || !project) return;
    setUploadingEditAtt(true);
    try {
      const updated = await uploadAttachmentForIdea(editingIdea.id, file);
      if (updated) {
        setEditingIdea(updated);
        await loadIdeas();
        toast.success(`Attached "${file.name}"`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingEditAtt(false);
    }
  };

  const handleEditAttachmentDelete = async (attachmentId: string) => {
    if (!editingIdea || !project) return;
    try {
      const updated = await apiFetch<IdeaItem>(
        `/api/story-lab/${project.id}/ideas/${editingIdea.id}/attachments/${attachmentId}`,
        { method: 'DELETE' }
      );
      setEditingIdea(updated);
      await loadIdeas();
      toast.success('Removed attachment');
    } catch {
      toast.error('Failed to remove attachment.');
    }
  };

  const editDropzone = useDropzone({
    onDrop: (files) => {
      files.forEach((f) => handleEditAttachmentUpload(f));
    },
    accept: {
      'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
      'audio/*': ['.webm', '.ogg', '.mp3', '.wav', '.m4a'],
    },
    disabled: !project || !editingIdea,
  });

  const handleNavigatePromoted = (target: string) => {
    if (target === 'foundation') onPromotedToFoundation?.();
    else if (target === 'snowflake') onPromotedToSnowflake?.(1);
    else if (target === 'beat_board') onNavigate?.('beat-board');
    else if (target === 'screenplay_scene') onNavigate?.('screenplay');
    else if (target === 'mind_map') onNavigate?.('mind-maps');
  };

  const cardActions: IdeaCardActions = {
    onTogglePin: togglePin,
    onEdit: openEditDrawer,
    onDuplicate: duplicateIdea,
    onDelete: deleteIdea,
    onFilterTag: (tag) => setFilterTag((curr) => (curr.toLowerCase() === tag.toLowerCase() ? '' : tag)),
    onPromoteUnified: promoteUnified,
    onConvertProject: convertToProject,
    onRunAiSpark: runAiSpark,
    onNavigatePromoted: handleNavigatePromoted,
  };

  const hasActiveFilters = Boolean(search.trim() || filterCat || filterLang || filterTag);
  const resetFilters = () => {
    setSearch('');
    setFilterCat('');
    setFilterLang('');
    setFilterTag('');
  };

  return (
    <div className="space-y-4">
      {/* Slim Inline Quick-Capture Bar when 1+ ideas exist */}
      {ideas.length > 0 && (
        <Panel className="p-2.5">
          <form onSubmit={handleInlineQuickCapture} className="flex flex-wrap items-center gap-2">
            <Input
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder="Flash spark title… (EN / Tenglish / తెలుగు)"
              className="flex-1 min-w-[200px] font-telugu"
            />
            <div className="flex items-center gap-1 flex-wrap">
              {IDEA_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setQuickCategory(c.id)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                    quickCategory === c.id
                      ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                      : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <Input
              value={quickNotes}
              onChange={(e) => setQuickNotes(e.target.value)}
              placeholder="Quick line / #tag (optional)"
              className="w-48 font-telugu"
            />
            <Button type="submit" size="sm" variant="primary" disabled={!quickTitle.trim()}>
              <Plus className="w-3.5 h-3.5" /> Quick Spark
            </Button>
            <Button
              type="button"
              size="sm"
              variant={captureDrawerOpen ? 'gold' : 'secondary'}
              onClick={() => setCaptureDrawerOpen((v) => !v)}
              title="Toggle full capture drawer (Shortcut: N)"
            >
              <Paperclip className="w-3.5 h-3.5" />
              {captureDrawerOpen ? 'Hide Studio Form' : 'New Spark + Media (N)'}
            </Button>
          </form>
        </Panel>
      )}

      {/* Search + Facets + View Switcher Bar */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ideas..."
                className="pl-8 pr-7 font-telugu"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Sort sparks"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="pinned">Sort: Pinned First</option>
              <option value="newest">Sort: Newest</option>
              <option value="heat">Sort: Heat Priority</option>
            </select>

            {hasActiveFilters && (
              <Button size="sm" variant="ghost" onClick={resetFilters}>
                <RotateCcw className="w-3 h-3" /> Reset
              </Button>
            )}
          </div>

          <div className="flex items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Grid
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ListIcon className="w-3.5 h-3.5" /> List
            </button>
          </div>
        </div>

        {/* Category & Top Tag Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilterCat('')}
            className={`rounded-full px-2.5 py-0.5 text-[11px] border cursor-pointer transition-colors ${
              !filterCat
                ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            All Categories ({ideas.length})
          </button>
          {IDEA_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilterCat((curr) => (curr === c.id ? '' : c.id))}
              className={`rounded-full px-2.5 py-0.5 text-[11px] border cursor-pointer transition-colors ${
                filterCat === c.id
                  ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                  : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {c.label}
            </button>
          ))}
          {tagStats.slice(0, 8).map((ts) => (
            <button
              key={ts.tag}
              type="button"
              onClick={() => setFilterTag((curr) => (curr.toLowerCase() === ts.tag.toLowerCase() ? '' : ts.tag))}
              className={`rounded-full px-2 py-0.5 text-[11px] border cursor-pointer transition-colors ${
                filterTag.toLowerCase() === ts.tag.toLowerCase()
                  ? 'bg-[var(--mithra-red-soft)] border-[var(--mithra-red)] text-[var(--mithra-red)] font-medium'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--mandali-gold)]'
              }`}
            >
              #{ts.tag} <span className="opacity-60 font-mono-time">{ts.count}</span>
            </button>
          ))}
        </div>
      </div>

      {/* AI Spark Preview Banner */}
      {aiBusy && (
        <Panel className="p-3 border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)]/15 flex items-center gap-2 text-xs text-[var(--mandali-gold-ink)]">
          <Sparkles className="w-4 h-4 animate-spin text-[var(--mandali-gold)]" />
          <span>Running AI Spark creativity pass…</span>
        </Panel>
      )}
      {aiPreview && (
        <Panel className="p-4 border-[var(--mandali-gold)]/60 bg-[var(--bg-surface)] space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--mandali-gold)]" />
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--mandali-gold)]">
                  AI Spark Preview • {aiPreview.result.mode.replace(/_/g, ' ')}
                </span>
                {!aiPreview.result.configured && <Badge tone="muted">Offline Hint</Badge>}
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-1">{aiPreview.result.rationale || aiPreview.result.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setAiPreview(null)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {aiPreview.result.suggestions.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {aiPreview.result.suggestions.map((sug, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setAiPreview({ ...aiPreview, selectedIdx: idx })}
                  className={`text-left rounded-[var(--radius-md)] border p-2.5 text-xs font-telugu transition-colors cursor-pointer ${
                    aiPreview.selectedIdx === idx
                      ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]/25 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {sug}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button size="sm" variant="ghost" onClick={() => setAiPreview(null)}>
              Discard
            </Button>
            {aiPreview.result.suggestions.length > 0 && (
              <>
                <Button size="sm" variant="secondary" onClick={applyAiAppend}>
                  Append to Spark
                </Button>
                <Button size="sm" variant="gold" onClick={applyAiSaveVariant}>
                  Save as Variant
                </Button>
              </>
            )}
          </div>
        </Panel>
      )}

      {/* Main Content + Responsive Capture Drawer */}
      <div className={`grid grid-cols-1 gap-5 ${captureDrawerOpen ? 'lg:grid-cols-12' : ''}`}>
        {/* Left/Main Showcase */}
        <div className={captureDrawerOpen ? 'lg:col-span-7 xl:col-span-8 space-y-3' : 'space-y-3'}>
          {ideas.length === 0 ? (
            /* Clean minimal empty state */
            <Panel className="p-10 flex flex-col items-center justify-center text-center space-y-2">
              <Sparkles className="w-6 h-6 text-[var(--mandali-gold)] opacity-80" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                No ideas yet
              </h3>
              <p className="text-xs text-[var(--text-muted)] max-w-sm">
                Jot down a scene, dialogue, or visual note on the right.
              </p>
            </Panel>
          ) : searchHits.length === 0 ? (
            /* Filtered Empty State */
            <Panel className="p-8 text-center space-y-3">
              <div className="text-sm font-medium text-[var(--text-primary)]">
                No sparks match{' '}
                <span className="text-[var(--mandali-gold-ink)]">
                  {[
                    search.trim() && `"${search.trim()}"`,
                    filterCat && `Category: ${categoryLabel(filterCat)}`,
                    filterLang && `Language: ${languageLabel(filterLang)}`,
                    filterTag && `#${filterTag}`,
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Try clearing a filter pill or broadening your search terms.
              </p>
              <Button size="sm" variant="gold" onClick={resetFilters}>
                <RotateCcw className="w-3.5 h-3.5" /> Reset Filters
              </Button>
            </Panel>
          ) : viewMode === 'grid' ? (
            <div
              className={`grid grid-cols-1 gap-3 ${
                captureDrawerOpen ? 'md:grid-cols-2' : 'md:grid-cols-2 xl:grid-cols-3'
              }`}
            >
              {searchHits.map((hit) => (
                <Panel key={hit.item.id} className="p-3.5 flex flex-col justify-between">
                  <IdeaCardContent hit={hit} project={project} actions={cardActions} />
                </Panel>
              ))}
            </div>
          ) : viewMode === 'board' ? (
            <DragDropProvider
              onDragStart={() => {
                snapshotRef.current = columnsRef.current;
              }}
              onDragOver={(event) => {
                setColumnsState((prev) => {
                  const next = move(prev, event);
                  columnsRef.current = next;
                  return next;
                });
              }}
              onDragEnd={(event) => {
                if (event.canceled) {
                  if (snapshotRef.current) {
                    columnsRef.current = snapshotRef.current;
                    setColumnsState(snapshotRef.current);
                  }
                  snapshotRef.current = null;
                  return;
                }
                const next = columnsRef.current;
                snapshotRef.current = null;
                persistColumnMove(next);
              }}
            >
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {STATUS_COLUMNS.map((col) => {
                  const colIdeas = columnsState[col.key] || [];
                  const colHits = colIdeas.map((it) => hitById.get(it.id) || { item: it });
                  return (
                    <KanbanColumn
                      key={col.key}
                      columnKey={col.key}
                      label={col.label}
                      hint={col.hint}
                      tone={col.tone}
                      hits={colHits}
                    >
                      {colHits.map((hit, idx) => (
                        <SortableBoardCard
                          key={hit.item.id}
                          hit={hit}
                          index={idx}
                          columnKey={col.key}
                          project={project}
                          actions={cardActions}
                        />
                      ))}
                    </KanbanColumn>
                  );
                })}
              </div>
            </DragDropProvider>
          ) : (
            /* List View */
            <div className="space-y-2">
              {searchHits.map((hit) => {
                const idea = hit.item;
                const tags = parseIdeaTags(idea);
                const attachments = parseAttachments(idea);
                const promotedTargets = parsePromotedTargets(idea);
                const pinned = Boolean(idea.is_pinned || idea.is_favorite);
                return (
                  <Panel key={idea.id} className="p-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="gold">{categoryLabel(idea.category)}</Badge>
                        <Badge tone={idea.status === 'promoted' ? 'green' : 'muted'}>{idea.status || 'spark'}</Badge>
                        <Badge tone="muted">{languageLabel(idea.language_tag)}</Badge>
                        <HeatBadge heat={idea.heat_rating || 1} />
                        {attachments.length > 0 && (
                          <Badge tone="muted">
                            <Paperclip className="w-2.5 h-2.5 inline mr-0.5" />
                            {attachments.length}
                          </Badge>
                        )}
                        {promotedTargets.map((p, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleNavigatePromoted(p.target)}
                            className="rounded-full bg-[var(--status-success)]/15 px-2 py-0.5 text-[10px] text-[var(--status-success)] cursor-pointer"
                          >
                            {p.label || p.target}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditDrawer(idea)}
                        className="text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--mandali-gold-ink)] cursor-pointer text-left font-telugu"
                      >
                        <HighlightMatch text={idea.title} matches={hit.matches} fieldKey="title" />
                      </button>
                      {idea.content && (
                        <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap line-clamp-2 font-telugu">
                          <HighlightMatch text={idea.content} matches={hit.matches} fieldKey="content" />
                        </p>
                      )}
                      {tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {tags.map((t) => (
                            <span key={t} className="text-[10px] text-[var(--text-muted)]">
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button size="sm" variant="ghost" onClick={() => togglePin(idea)}>
                        <Pin className={`w-3.5 h-3.5 ${pinned ? 'fill-[var(--mandali-gold)] text-[var(--mandali-gold)]' : ''}`} />
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => openEditDrawer(idea)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => deleteIdea(idea)}>
                        <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  </Panel>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Quick Capture Drawer (open automatically at 0 ideas, toggleable at 1+) */}
        <AnimatePresence>
          {captureDrawerOpen && (
            <motion.div
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 14 }}
              transition={{ duration: 0.16 }}
              className="lg:col-span-5 xl:col-span-4"
            >
              <Panel className="p-3.5 space-y-2.5 border-[var(--mandali-gold)]/30" onPaste={handlePasteMedia}>
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--mandali-gold)]">
                    New Idea
                  </div>
                  {ideas.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCaptureDrawerOpen(false)}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      aria-label="Close capture drawer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
                      e.preventDefault();
                    }
                  }}
                  className="space-y-3"
                >
                  <div>
                    <FieldLabel>Title *</FieldLabel>
                    <Input
                      ref={captureTitleRef}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="Title"
                      className="font-telugu"
                      required
                    />
                  </div>

                  {/* 1-Tap Category Pills */}
                  <div>
                    <FieldLabel>Category</FieldLabel>
                    <div className="flex flex-wrap gap-1.5">
                      {IDEA_CATEGORIES.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setCategory(c.id)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                            category === c.id
                              ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                              : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Notes */}
                  <div>
                    <FieldLabel>Notes</FieldLabel>
                    <Textarea
                      ref={captureNotesRef}
                      rows={3}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      placeholder="Write your idea..."
                      className="font-telugu resize-none overflow-hidden"
                    />
                  </div>

                  {/* Interactive Tag Chip Input */}
                  <div>
                    <FieldLabel>Tags</FieldLabel>
                    <TagChipInput
                      tags={tagsList}
                      onChange={setTagsList}
                      availableTags={tagStats}
                      sourceTextForHashExtract={`${title} ${content}`}
                    />
                  </div>

                  {/* Pin toggle only (heat defaults silently in state) */}
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => setIsPinned((p) => !p)}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] border cursor-pointer ${
                        isPinned
                          ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      <Pin className="w-3 h-3" /> {isPinned ? 'Pinned' : 'Pin Top'}
                    </button>
                  </div>

                  {/* Compact single-row media + voice bar (Ctrl+V paste still works silently) */}
                  {project ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <div
                          {...getRootProps()}
                          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-full border px-3 h-8 text-[11px] cursor-pointer transition-colors ${
                            isDragActive
                              ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]/20 text-[var(--text-primary)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <input {...getInputProps()} aria-label="Upload idea attachment" />
                          <ImagePlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                          <span className="truncate">Attach Image/Audio</span>
                        </div>

                        <div className="shrink-0">
                          <VoiceSparkRecorder
                            onAttachAudio={(file) => addPendingFiles([file])}
                            onDictateTranscript={(txt) =>
                              setContent((prev) => (prev.trim() ? `${prev.trim()} ${txt}` : txt))
                            }
                          />
                        </div>
                      </div>

                      {pendingAttachments.length > 0 && (
                        <div className="space-y-1.5">
                          {pendingAttachments.map((att) => (
                            <div
                              key={att.id}
                              className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-1.5"
                            >
                              {att.kind === 'image' ? (
                                <img
                                  src={att.previewUrl}
                                  alt={att.file.name}
                                  className="h-10 w-14 rounded object-cover"
                                />
                              ) : (
                                <audio src={att.previewUrl} controls className="h-8 flex-1" />
                              )}
                              <span className="text-[11px] text-[var(--text-secondary)] truncate flex-1">
                                {att.file.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => removePendingAttachment(att.id)}
                                className="p-1 text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
                      Open a slate to attach reference frames or voice sparks locally.
                    </div>
                  )}

                  <Button
                    type="button"
                    variant="primary"
                    className="w-full"
                    disabled={savingCapture || !title.trim()}
                    onClick={() => void handleCaptureSubmit()}
                  >
                    <Plus className="w-3.5 h-3.5" /> {savingCapture ? 'Saving…' : 'Save Idea'}
                  </Button>
                </form>
              </Panel>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Edit / Detail Slide-Over Drawer */}
      {editingIdea &&
        createPortal(
          <AnimatePresence>
            <div className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex justify-end">
              <motion.div
                initial={{ opacity: 0, x: 32 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 32 }}
                transition={{ duration: 0.16 }}
                className="h-full w-full max-w-xl bg-[#101218] [.light_&]:bg-[#FAF7F2] border-l border-[var(--border-strong)] p-5 overflow-y-auto space-y-4 shadow-2xl"
              onPaste={(e) => {
                if (!project || !editingIdea) return;
                const items = e.clipboardData?.items;
                if (!items) return;
                for (let i = 0; i < items.length; i += 1) {
                  if (items[i].kind === 'file') {
                    const file = items[i].getAsFile();
                    if (file) {
                      e.preventDefault();
                      handleEditAttachmentUpload(file);
                    }
                  }
                }
              }}
            >
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
                <div>
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--mandali-gold)] font-semibold">
                    Spark Detail & Media
                  </span>
                  <h3 className="text-base font-semibold text-[var(--text-primary)] font-telugu">
                    {editingIdea.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingIdea(null)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
                    e.preventDefault();
                  }
                }}
                className="space-y-3.5"
              >
                <div>
                  <FieldLabel>Title</FieldLabel>
                  <Input
                    value={editingIdea.title}
                    onChange={(e) => setEditingIdea({ ...editingIdea, title: e.target.value })}
                    className="font-telugu"
                    required
                  />
                </div>

                <div>
                  <FieldLabel>Category</FieldLabel>
                  <div className="flex flex-wrap gap-1.5">
                    {IDEA_CATEGORIES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setEditingIdea({ ...editingIdea, category: c.id })}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium border cursor-pointer ${
                          normalizeCategoryKey(editingIdea.category) === c.id
                            ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                            : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <FieldLabel>Stage</FieldLabel>
                    <select
                      value={editingIdea.status || 'spark'}
                      onChange={(e) => setEditingIdea({ ...editingIdea, status: e.target.value })}
                      className="w-full rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      {STATUS_COLUMNS.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Language</FieldLabel>
                    <select
                      value={editingIdea.language_tag || 'tenglish'}
                      onChange={(e) => setEditingIdea({ ...editingIdea, language_tag: e.target.value })}
                      className="w-full rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      {LANGUAGE_OPTIONS.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[var(--text-muted)]">Heat:</span>
                    {[1, 2, 3].map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setEditingIdea({ ...editingIdea, heat_rating: lvl })}
                        className={`inline-flex items-center gap-0.5 rounded px-2 py-1 text-[11px] border cursor-pointer ${
                          (editingIdea.heat_rating || 1) === lvl
                            ? 'bg-[var(--mithra-red-soft)] border-[var(--mithra-red)] text-[var(--mithra-red)]'
                            : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                        }`}
                      >
                        <Flame className="w-3 h-3" /> {lvl}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingIdea({
                        ...editingIdea,
                        is_pinned: !(editingIdea.is_pinned || editingIdea.is_favorite),
                      })
                    }
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] border cursor-pointer ${
                      editingIdea.is_pinned || editingIdea.is_favorite
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                    }`}
                  >
                    <Pin className="w-3 h-3" /> {editingIdea.is_pinned || editingIdea.is_favorite ? 'Pinned' : 'Pin Top'}
                  </button>
                </div>

                <div>
                  <FieldLabel>Tags</FieldLabel>
                  <TagChipInput
                    tags={editingTags}
                    onChange={setEditingTags}
                    availableTags={tagStats}
                    sourceTextForHashExtract={`${editingIdea.title} ${editingIdea.content}`}
                  />
                </div>

                <div>
                  <FieldLabel>Notes / Script Fragment</FieldLabel>
                  <Textarea
                    rows={6}
                    value={editingIdea.content}
                    onChange={(e) => setEditingIdea({ ...editingIdea, content: e.target.value })}
                    className="font-telugu"
                  />
                </div>

                {/* Attachments inside detail drawer */}
                {project && (
                  <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                    <FieldLabel>Attached Frames & Voice Sparks</FieldLabel>
                    <div
                      {...editDropzone.getRootProps()}
                      className="rounded-[var(--radius-md)] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-center text-[11px] text-[var(--text-muted)] hover:border-[var(--mandali-gold)] cursor-pointer"
                    >
                      <input {...editDropzone.getInputProps()} aria-label="Upload attachment to spark" />
                      {uploadingEditAtt
                        ? 'Uploading attachment…'
                        : 'Drop image/audio here, click to pick, or paste (Ctrl+V)'}
                    </div>
                    <VoiceSparkRecorder onAttachAudio={handleEditAttachmentUpload} />
                    {parseAttachments(editingIdea).map((att) => (
                      <div
                        key={att.id}
                        className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          {att.kind === 'image' ? (
                            <img
                              src={mediaUrl(project.slug, att.rel_path)}
                              alt={att.filename}
                              className="h-12 w-16 rounded object-cover"
                            />
                          ) : (
                            <audio src={mediaUrl(project.slug, att.rel_path)} controls className="h-8 flex-1" />
                          )}
                          <span className="text-[11px] text-[var(--text-secondary)] truncate flex-1">{att.filename}</span>
                          <button
                            type="button"
                            onClick={() => handleEditAttachmentDelete(att.id)}
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                            title="Delete attachment"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {att.kind === 'image' && (
                          <CinemaPaletteStrip imageUrl={mediaUrl(project.slug, att.rel_path)} />
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <Button type="button" variant="ghost" onClick={() => setEditingIdea(null)}>
                    Cancel
                  </Button>
                  <Button type="button" variant="gold" onClick={() => void handleSaveEdit()}>
                    Save Changes
                  </Button>
                </div>
              </form>
              </motion.div>
            </div>
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
};
