import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Columns,
  Lock,
  Save,
  Sparkles,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  ModuleId,
  PlotMatrixData,
  Project,
  SaveState,
  SnowflakeStage,
  StoryEntitiesFeed,
  StoryFoundation,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select } from '@/components/ui/primitives';
import { MentionClickPayload, StoryMentionEditor } from './StoryMentionEditor';

const EMPTY_FOUNDATION: Omit<StoryFoundation, 'id' | 'project_id' | 'updated_at'> = {
  core_idea: '',
  premise: '',
  logline: '',
  theme: '',
  central_conflict: '',
  story_question: '',
  genre: '',
  target_audience: '',
  tone: '',
  emotional_experience: '',
  beginning: '',
  middle: '',
  ending: '',
  synopsis: '',
  full_summary: '',
  stakes: '',
  ending_vision: '',
  rich_json: '{}',
};

type RichFieldKey = 'logline' | 'premise' | 'core_idea' | 'stakes' | 'ending_vision' | 'synopsis';

function parseRichMap(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const EMPTY_ENTITIES: StoryEntitiesFeed = {
  characters: [],
  locations: [],
  world_entries: [],
  ideas: [],
  beats: [],
  scenes: [],
};

export const StoryFoundationPanel: React.FC<{
  project: Project;
  onSaveState: (s: SaveState) => void;
  entities?: StoryEntitiesFeed;
  onMentionClick?: (payload: MentionClickPayload) => void;
}> = ({ project, onSaveState, entities = EMPTY_ENTITIES, onMentionClick }) => {
  const [form, setForm] = useState(EMPTY_FOUNDATION);
  const [richMap, setRichMap] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const timerRef = useRef<number | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [loglinePreview, setLoglinePreview] = useState<{
    original: string;
    suggestion: string;
    rationale: string;
    configured: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoaded(false);
    apiFetch<StoryFoundation>(`/api/projects/${project.id}/foundation`).then((data) => {
      if (!active) return;
      setForm({
        core_idea: data.core_idea || '',
        premise: data.premise || '',
        logline: data.logline || '',
        theme: data.theme || '',
        central_conflict: data.central_conflict || '',
        story_question: data.story_question || '',
        genre: data.genre || '',
        target_audience: data.target_audience || '',
        tone: data.tone || '',
        emotional_experience: data.emotional_experience || '',
        beginning: data.beginning || '',
        middle: data.middle || '',
        ending: data.ending || '',
        synopsis: data.synopsis || '',
        full_summary: data.full_summary || '',
        stakes: data.stakes || '',
        ending_vision: data.ending_vision || '',
        rich_json: data.rich_json || '{}',
      });
      setRichMap(parseRichMap(data.rich_json || '{}'));
      setLoaded(true);
    });
    return () => {
      active = false;
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [project.id]);

  const persistFoundation = async (nextForm: typeof EMPTY_FOUNDATION) => {
    onSaveState('saving');
    try {
      await apiFetch(`/api/projects/${project.id}/foundation`, {
        method: 'PUT',
        body: JSON.stringify(nextForm),
      });
      onSaveState('saved');
    } catch {
      onSaveState('error');
    }
  };

  const scheduleSave = (nextForm: typeof EMPTY_FOUNDATION) => {
    if (!loaded) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => persistFoundation(nextForm), 800);
  };

  const updatePlainField = (key: keyof typeof EMPTY_FOUNDATION, val: string) => {
    const next = { ...form, [key]: val };
    setForm(next);
    scheduleSave(next);
  };

  const updateRichField = (key: RichFieldKey, nextVal: { text: string; json: string }) => {
    const nextMap = { ...richMap, [key]: nextVal.json };
    setRichMap(nextMap);
    const nextForm = {
      ...form,
      [key]: nextVal.text,
      ending: key === 'ending_vision' ? nextVal.text : form.ending,
      rich_json: JSON.stringify(nextMap),
    };
    setForm(nextForm);
    scheduleSave(nextForm);
  };

  const handleSharpenLogline = async () => {
    setAiLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        configured: boolean;
        suggestion: string;
        rationale: string;
        message: string;
      }>(`/api/story-lab/${project.id}/ai-assist`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'sharpen_logline',
          input_text: form.logline || form.premise || form.core_idea,
          prior_context: `Theme: ${form.theme}\nStakes: ${form.stakes}`,
        }),
      });
      setLoglinePreview({
        original: form.logline || form.premise,
        suggestion: res.suggestion,
        rationale: res.rationale,
        configured: res.configured,
        message: res.message,
      });
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[var(--text-secondary)]">
          Type <span className="text-[var(--mandali-gold-ink)] font-semibold">@</span> to link Characters from Tab D or{' '}
          <span className="text-sky-400 font-semibold">#</span> to link Locations & Lore from Tab F. Click any chip to inspect.
        </p>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={handleSharpenLogline} disabled={aiLoading}>
            <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
            {aiLoading ? 'Sharpening…' : 'AI Sharpen Logline'}
          </Button>
          <Button size="sm" variant="gold" onClick={() => persistFoundation(form)}>
            <Save className="w-3.5 h-3.5" /> Save Foundation
          </Button>
        </div>
      </div>

      {loglinePreview && (
        <Panel className="p-4 border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)]/10 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--mandali-gold-ink)]">
              <Sparkles className="w-3.5 h-3.5" /> AI Logline Review (Non-Destructive)
            </div>
            <button
              type="button"
              onClick={() => setLoglinePreview(null)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {!loglinePreview.configured ? (
            <p className="text-xs text-[var(--text-secondary)]">{loglinePreview.message}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                <div className="text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)] mb-1">Original</div>
                <p className="text-[var(--text-secondary)]">{loglinePreview.original || '(Empty)'}</p>
              </div>
              <div className="p-2.5 rounded border border-[var(--mandali-gold)]/40 bg-[var(--bg-canvas)]">
                <div className="text-[10px] uppercase tracking-[0.1em] text-[var(--mandali-gold-ink)] mb-1">Suggested</div>
                <p className="text-[var(--text-primary)] font-medium">{loglinePreview.suggestion}</p>
              </div>
            </div>
          )}
          {loglinePreview.rationale && loglinePreview.configured && (
            <p className="text-[11px] text-[var(--text-secondary)]">{loglinePreview.rationale}</p>
          )}
          {loglinePreview.configured && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="gold"
                onClick={() => {
                  const nextMap = { ...richMap };
                  delete nextMap.logline;
                  setRichMap(nextMap);
                  const next = { ...form, logline: loglinePreview.suggestion, rich_json: JSON.stringify(nextMap) };
                  setForm(next);
                  persistFoundation(next);
                  setLoglinePreview(null);
                  toast.success('Updated Logline.');
                }}
              >
                <Check className="w-3.5 h-3.5" /> Accept Suggestion
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setLoglinePreview(null)}>
                Discard
              </Button>
            </div>
          )}
        </Panel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-4 space-y-3">
          <div>
            <FieldLabel>Logline</FieldLabel>
            <StoryMentionEditor
              editorKey={`${project.id}-foundation-logline`}
              valueText={form.logline}
              valueJson={richMap.logline}
              entities={entities}
              compact
              minHeightClass="min-h-[62px]"
              placeholder="When [@Protagonist] faces [#Catalyst], they must… before…"
              onChange={(next) => updateRichField('logline', next)}
              onMentionClick={onMentionClick}
            />
          </div>
          <div>
            <FieldLabel>Premise</FieldLabel>
            <StoryMentionEditor
              editorKey={`${project.id}-foundation-premise`}
              valueText={form.premise}
              valueJson={richMap.premise}
              entities={entities}
              minHeightClass="min-h-[90px]"
              placeholder="Core dramatic engine and ironic hook…"
              onChange={(next) => updateRichField('premise', next)}
              onMentionClick={onMentionClick}
            />
          </div>
          <div>
            <FieldLabel>Core Idea & Thematic Question</FieldLabel>
            <StoryMentionEditor
              editorKey={`${project.id}-foundation-core`}
              valueText={form.core_idea}
              valueJson={richMap.core_idea}
              entities={entities}
              compact
              minHeightClass="min-h-[68px]"
              onChange={(next) => updateRichField('core_idea', next)}
              onMentionClick={onMentionClick}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div>
              <FieldLabel>Theme</FieldLabel>
              <Input
                value={form.theme}
                onChange={(e) => updatePlainField('theme', e.target.value)}
                placeholder="What truth is tested?"
              />
            </div>
            <div>
              <FieldLabel>Tone / Genre</FieldLabel>
              <Input
                value={form.tone || form.genre}
                onChange={(e) => updatePlainField('tone', e.target.value)}
                placeholder="Tenglish comedy-drama, noir…"
              />
            </div>
          </div>
        </Panel>

        <Panel className="p-4 space-y-3">
          <div>
            <FieldLabel>Stakes & Central Conflict</FieldLabel>
            <StoryMentionEditor
              editorKey={`${project.id}-foundation-stakes`}
              valueText={form.stakes || form.central_conflict}
              valueJson={richMap.stakes}
              entities={entities}
              minHeightClass="min-h-[84px]"
              placeholder="What happens if [@Hero] fails?"
              onChange={(next) => updateRichField('stakes', next)}
              onMentionClick={onMentionClick}
            />
          </div>
          <div>
            <FieldLabel>Ending Vision</FieldLabel>
            <StoryMentionEditor
              editorKey={`${project.id}-foundation-ending`}
              valueText={form.ending_vision || form.ending}
              valueJson={richMap.ending_vision}
              entities={entities}
              minHeightClass="min-h-[84px]"
              placeholder="Final emotional image & resolution…"
              onChange={(next) => updateRichField('ending_vision', next)}
              onMentionClick={onMentionClick}
            />
          </div>
          <div>
            <FieldLabel>Working Synopsis</FieldLabel>
            <StoryMentionEditor
              editorKey={`${project.id}-foundation-synopsis`}
              valueText={form.synopsis}
              valueJson={richMap.synopsis}
              entities={entities}
              minHeightClass="min-h-[110px]"
              placeholder="Beginning -> Turning Point -> Climax -> Aftermath…"
              onChange={(next) => updateRichField('synopsis', next)}
              onMentionClick={onMentionClick}
            />
          </div>
        </Panel>
      </div>
    </div>
  );
};

export const SnowflakeMethodPanel: React.FC<{
  project: Project;
  onSaveState: (s: SaveState) => void;
  entities?: StoryEntitiesFeed;
  onMentionClick?: (payload: MentionClickPayload) => void;
  onNavigate?: (m: ModuleId) => void;
  initialStep?: number;
}> = ({ project, onSaveState, entities = EMPTY_ENTITIES, onMentionClick, onNavigate, initialStep }) => {
  const [stages, setStages] = useState<SnowflakeStage[]>([]);
  const [activeStep, setActiveStep] = useState(initialStep || 1);
  const [showPriorRef, setShowPriorRef] = useState(true);
  const [expandedListMode, setExpandedListMode] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<{
    mode: 'expand_snowflake_step' | 'critique_snowflake_step';
    suggestion: string;
    rationale: string;
    configured: boolean;
    message: string;
  } | null>(null);
  const saveTimersRef = useRef<Record<number, number>>({});

  useEffect(() => {
    if (initialStep && initialStep >= 1 && initialStep <= 10) {
      setActiveStep(initialStep);
    }
  }, [initialStep]);

  const loadStages = async () => {
    const data = await apiFetch<SnowflakeStage[]>(`/api/projects/${project.id}/snowflake`);
    setStages(data);
  };

  useEffect(() => {
    loadStages();
  }, [project.id]);

  const currentStage = useMemo(
    () => stages.find((s) => s.stage_number === activeStep),
    [stages, activeStep]
  );
  const priorStage = useMemo(
    () => (activeStep > 1 ? stages.find((s) => s.stage_number === activeStep - 1) : undefined),
    [stages, activeStep]
  );

  const saveStage = async (st: SnowflakeStage) => {
    onSaveState('saving');
    try {
      const updated = await apiFetch<SnowflakeStage>(
        `/api/projects/${project.id}/snowflake/${st.stage_number}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            title: st.title,
            content: st.content,
            notes: st.notes,
            content_json: st.content_json || '{}',
            status: st.status || (st.is_completed ? 'locked' : st.content.trim() ? 'draft' : 'not_started'),
            is_completed: st.status === 'locked' || st.is_completed,
          }),
        }
      );
      setStages((prev) => prev.map((x) => (x.stage_number === updated.stage_number ? updated : x)));
      onSaveState('saved');
    } catch {
      onSaveState('error');
    }
  };

  const updateLocalStage = (stageNum: number, patch: Partial<SnowflakeStage>, immediate = false) => {
    let updatedRef: SnowflakeStage | undefined;
    setStages((prev) =>
      prev.map((s) => {
        if (s.stage_number !== stageNum) return s;
        updatedRef = { ...s, ...patch };
        return updatedRef;
      })
    );
    if (!updatedRef) return;
    if (saveTimersRef.current[stageNum]) {
      window.clearTimeout(saveTimersRef.current[stageNum]);
    }
    if (immediate) {
      saveStage(updatedRef);
    } else {
      const snapshot = updatedRef;
      saveTimersRef.current[stageNum] = window.setTimeout(() => saveStage(snapshot), 800);
    }
  };

  const handlePullCharacters = () => {
    if (!currentStage) return;
    if (!entities.characters.length) {
      toast.info('Add characters in Tab D first.');
      return;
    }
    const block = entities.characters
      .map((c) => `- ${c.name} (${c.role}${c.archetype ? `, ${c.archetype}` : ''}) — Want: ${c.want || '-'}`)
      .join('\n');
    const merged = currentStage.content.trim() ? `${currentStage.content.trim()}\n\n${block}` : block;
    updateLocalStage(currentStage.stage_number, { content: merged, content_json: '{}', status: 'draft' }, true);
    toast.success(`Pulled ${entities.characters.length} characters into Step ${currentStage.stage_number}.`);
  };

  const handlePullBeats = async () => {
    if (!currentStage) return;
    const matrix = await apiFetch<PlotMatrixData>(`/api/story-lab/${project.id}/plot-matrix`);
    if (!matrix.beats.length) {
      toast.info('No beat cards yet in Tab G Storylines & Plot.');
      return;
    }
    const threadMap = new Map(matrix.threads.map((t) => [t.id, t.title]));
    const lines = matrix.beats.map(
      (b) => `- [${b.column_key} • ${threadMap.get(b.thread_id) || 'Thread'}] ${b.title}${b.summary ? `: ${b.summary}` : ''}`
    );
    const merged = currentStage.content.trim()
      ? `${currentStage.content.trim()}\n\n${lines.join('\n')}`
      : lines.join('\n');
    updateLocalStage(currentStage.stage_number, { content: merged, content_json: '{}', status: 'draft' }, true);
    toast.success(`Pulled ${matrix.beats.length} plot beats from Tab G.`);
  };

  const handlePushScenesToScreenplay = async () => {
    if (!currentStage) return;
    onSaveState('saving');
    try {
      const res = await apiFetch<{ created_count: number }>(
        `/api/story-lab/${project.id}/promote/snowflake-to-screenplay`,
        {
          method: 'POST',
          body: JSON.stringify({ stage_number: currentStage.stage_number }),
        }
      );
      onSaveState('saved');
      toast.success(
        res.created_count
          ? `Pushed ${res.created_count} new scenes to Screenplay!`
          : 'All parsed scenes already exist in Screenplay.',
        {
          action: onNavigate ? { label: 'Open Screenplay', onClick: () => onNavigate('screenplay') } : undefined,
        }
      );
    } catch {
      onSaveState('error');
    }
  };

  const runSnowflakeAi = async (mode: 'expand_snowflake_step' | 'critique_snowflake_step') => {
    if (!currentStage) return;
    setAiLoading(true);
    try {
      const res = await apiFetch<{
        configured: boolean;
        suggestion: string;
        rationale: string;
        message: string;
      }>(`/api/story-lab/${project.id}/ai-assist`, {
        method: 'POST',
        body: JSON.stringify({
          mode,
          step_title: `Step ${currentStage.stage_number}: ${currentStage.title}`,
          input_text: currentStage.content,
          prior_context: priorStage ? `Step ${priorStage.stage_number} (${priorStage.title}):\n${priorStage.content}` : '',
        }),
      });
      setAiSuggestion({ mode, ...res });
    } finally {
      setAiLoading(false);
    }
  };

  const lockedCount = stages.filter((s) => s.status === 'locked' || s.is_completed).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="gold">{lockedCount} / 10 Steps Locked</Badge>
          <span className="text-xs text-[var(--text-secondary)]">
            Interactive 10-step progression with Step N-1 context & Screenplay push.
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setShowPriorRef((v) => !v)}>
            <Columns className="w-3.5 h-3.5" /> {showPriorRef ? 'Hide' : 'Show'} Step N-1 Ref
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setExpandedListMode((v) => !v)}>
            {expandedListMode ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {expandedListMode ? 'Stepper View' : 'Accordion All'}
          </Button>
        </div>
      </div>

      {/* Horizontal 10-Step Progress Stepper */}
      <div className="grid grid-cols-2 sm:grid-cols-5 xl:grid-cols-10 gap-1.5">
        {stages.map((st) => {
          const isCurrent = st.stage_number === activeStep;
          const stStatus = st.status || (st.is_completed ? 'locked' : 'not_started');
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                setActiveStep(st.stage_number);
                setAiSuggestion(null);
              }}
              className={`text-left p-2 rounded-[5px] border transition-colors cursor-pointer ${
                isCurrent
                  ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]/30'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-mono-time font-semibold text-[var(--mandali-gold-ink)]">
                  #{st.stage_number}
                </span>
                {stStatus === 'locked' && <Lock className="w-2.5 h-2.5 text-emerald-400" />}
                {stStatus === 'draft' && <span className="w-1.5 h-1.5 rounded-full bg-[var(--mandali-gold)]" />}
              </div>
              <div className="text-[11px] font-medium text-[var(--text-primary)] truncate mt-0.5">
                {st.title}
              </div>
            </button>
          );
        })}
      </div>

      {/* Focused Step Workspace (+ Optional Reference Step N-1 Side Pane) */}
      {!expandedListMode && currentStage && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {showPriorRef && activeStep > 1 && (
            <Panel className="lg:col-span-4 p-4 space-y-2 bg-[var(--bg-elevated)]/30 h-fit">
              <div className="flex items-center justify-between">
                <Badge tone="muted">Reference: Step {activeStep - 1}</Badge>
                <span className="text-[11px] text-[var(--text-muted)]">{priorStage?.title}</span>
              </div>
              <div className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed max-h-[380px] overflow-y-auto p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                {priorStage?.content.trim() || 'Prior step is currently blank.'}
              </div>
            </Panel>
          )}

          <Panel className={`${showPriorRef && activeStep > 1 ? 'lg:col-span-8' : 'lg:col-span-12'} p-4 space-y-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
              <div>
                <div className="text-[11px] font-mono-time uppercase tracking-[0.12em] text-[var(--mandali-gold-ink)]">
                  Step {currentStage.stage_number} of 10
                </div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">{currentStage.title}</h3>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Select
                  className="w-32 h-7 text-xs"
                  value={currentStage.status || (currentStage.is_completed ? 'locked' : 'not_started')}
                  onChange={(e) => {
                    const nextStatus = e.target.value;
                    updateLocalStage(
                      currentStage.stage_number,
                      { status: nextStatus, is_completed: nextStatus === 'locked' },
                      true
                    );
                  }}
                >
                  <option value="not_started">Not Started</option>
                  <option value="draft">Draft</option>
                  <option value="locked">Locked</option>
                </Select>
                <Button size="sm" variant="secondary" onClick={handlePullCharacters}>
                  <Users className="w-3 h-3" /> Pull Characters
                </Button>
                <Button size="sm" variant="secondary" onClick={handlePullBeats}>
                  Pull Beats
                </Button>
                {currentStage.stage_number >= 8 && (
                  <Button size="sm" variant="primary" onClick={handlePushScenesToScreenplay}>
                    <Clapperboard className="w-3 h-3" /> Push Scenes to Screenplay
                  </Button>
                )}
              </div>
            </div>

            <StoryMentionEditor
              editorKey={`${project.id}-snowflake-${currentStage.stage_number}`}
              valueText={currentStage.content}
              valueJson={currentStage.content_json}
              entities={entities}
              minHeightClass="min-h-[190px]"
              placeholder={`Write Step ${currentStage.stage_number}: ${currentStage.title}… Type @Char or #Lore`}
              onChange={(next) =>
                updateLocalStage(currentStage.stage_number, {
                  content: next.text,
                  content_json: next.json,
                  status: currentStage.status === 'locked' ? 'locked' : next.text.trim() ? 'draft' : 'not_started',
                })
              }
              onMentionClick={onMentionClick}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={aiLoading}
                  onClick={() => runSnowflakeAi('expand_snowflake_step')}
                >
                  <Wand2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                  {aiLoading ? 'Working…' : 'AI Expand Step'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={aiLoading}
                  onClick={() => runSnowflakeAi('critique_snowflake_step')}
                >
                  <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> AI Critique
                </Button>
              </div>
              <Button size="sm" variant="gold" onClick={() => saveStage(currentStage)}>
                <Save className="w-3.5 h-3.5" /> Save Step {currentStage.stage_number}
              </Button>
            </div>

            {aiSuggestion && (
              <Panel className="p-3.5 border-[var(--mandali-gold)]/50 bg-[var(--mandali-gold-soft)]/10 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--mandali-gold-ink)]">
                    {aiSuggestion.mode === 'expand_snowflake_step' ? 'AI Step Expansion Preview' : 'AI Story-Doctor Critique'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAiSuggestion(null)}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {!aiSuggestion.configured ? (
                  <p className="text-xs text-[var(--text-secondary)]">{aiSuggestion.message}</p>
                ) : (
                  <>
                    <div className="text-xs text-[var(--text-primary)] whitespace-pre-wrap p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                      {aiSuggestion.suggestion}
                    </div>
                    {aiSuggestion.rationale && (
                      <p className="text-[11px] text-[var(--text-secondary)]">{aiSuggestion.rationale}</p>
                    )}
                    {aiSuggestion.mode === 'expand_snowflake_step' && (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="gold"
                          onClick={() => {
                            const merged = currentStage.content.trim()
                              ? `${currentStage.content.trim()}\n\n${aiSuggestion.suggestion}`
                              : aiSuggestion.suggestion;
                            updateLocalStage(
                              currentStage.stage_number,
                              { content: merged, content_json: '{}', status: 'draft' },
                              true
                            );
                            setAiSuggestion(null);
                          }}
                        >
                          Append to Step {currentStage.stage_number}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setAiSuggestion(null)}>
                          Discard
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </Panel>
            )}
          </Panel>
        </div>
      )}

      {/* Accordion All Overview */}
      {expandedListMode && (
        <div className="space-y-2.5">
          {stages.map((st) => (
            <Panel key={st.id} className="p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone={st.status === 'locked' || st.is_completed ? 'green' : 'gold'}>
                    Step {st.stage_number}
                  </Badge>
                  <span className="text-sm font-semibold text-[var(--text-primary)]">{st.title}</span>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setActiveStep(st.stage_number);
                    setExpandedListMode(false);
                  }}
                >
                  Focus Editor
                </Button>
              </div>
              <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap">
                {st.content || '(Not started yet)'}
              </p>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
};
