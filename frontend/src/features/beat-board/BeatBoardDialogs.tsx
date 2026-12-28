import React, { useEffect, useState } from 'react';
import { Brain, Check, ExternalLink, FileSpreadsheet, Lightbulb, RefreshCw, Sparkles, Upload, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ActItem, IdeaItem } from '@/lib/types';

interface MindBoardLight {
  id: string;
  title: string;
  graph_json: string;
}
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import { STRUCTURE_TEMPLATES } from './beatUtils';

export type ActiveModalKind =
  | null
  | { type: 'act' }
  | { type: 'sequence'; defaultActId?: string }
  | { type: 'template' }
  | { type: 'pull'; defaultActId?: string }
  | { type: 'ai'; focusActId?: string }
  | { type: 'sheets' };

interface AISuggestionBeat {
  title: string;
  act_title: string;
  beat_type: string;
  description: string;
  tension_level: number;
  value_shift: string;
  estimated_duration_sec: number;
  int_ext: string;
  time_of_day: string;
}

interface Props {
  modal: ActiveModalKind;
  projectId: string;
  acts: ActItem[];
  workspaceStatus?: {
    connected: boolean;
    linked: boolean;
    link?: {
      google_resource_id: string;
      google_url: string;
      title: string;
      sync_status: string;
      last_synced_at: string | null;
    } | null;
  };
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onCreateAct: (title: string, targetPct: number, color: string) => Promise<void>;
  onCreateSequence: (actId: string, title: string, goal: string, color: string) => Promise<void>;
  onInsertSuggestedBeat: (sug: AISuggestionBeat) => Promise<void>;
  onPullItemAsBeat: (title: string, description: string, actId: string, tags?: string) => Promise<void>;
  onSheetsSync: (action: 'link' | 'push' | 'pull', existingSheetId?: string) => Promise<void>;
}

export const BeatBoardDialogs: React.FC<Props> = ({
  modal,
  projectId,
  acts,
  workspaceStatus,
  onClose,
  onRefresh,
  onCreateAct,
  onCreateSequence,
  onInsertSuggestedBeat,
  onPullItemAsBeat,
  onSheetsSync,
}) => {
  // Act state
  const [actTitle, setActTitle] = useState('');
  const [actTargetPct, setActTargetPct] = useState(25);
  const [actColor, setActColor] = useState('#D1A75A');

  // Sequence state
  const [seqActId, setSeqActId] = useState(acts[0]?.id || '');
  const [seqTitle, setSeqTitle] = useState('');
  const [seqGoal, setSeqGoal] = useState('');
  const [seqColor, setSeqColor] = useState('#5A8FD1');

  // Template state
  const [selectedTpl, setSelectedTpl] = useState<typeof STRUCTURE_TEMPLATES[number]['key']>('short_film_10m');
  const [includePlaceholders, setIncludePlaceholders] = useState(true);
  const [busy, setBusy] = useState(false);

  // Pull from Idea Vault / Mind Studio
  const [pullTab, setPullTab] = useState<'ideas' | 'mindmaps'>('ideas');
  const [pullActId, setPullActId] = useState(acts[0]?.id || '');
  const [ideas, setIdeas] = useState<IdeaItem[]>([]);
  const [boards, setBoards] = useState<MindBoardLight[]>([]);

  // AI Beat Coach
  const [aiMode, setAiMode] = useState<'suggest_next_beat' | 'tighten_pacing' | 'check_structure_gaps' | 'tension_audit'>('suggest_next_beat');
  const [aiActId, setAiActId] = useState('');
  const [aiResult, setAiResult] = useState<{
    ok: boolean;
    configured: boolean;
    rationale: string;
    message: string;
    suggestions: AISuggestionBeat[];
  } | null>(null);
  const [insertedIdx, setInsertedIdx] = useState<Set<number>>(new Set());

  // Google Sheets
  const [existingSheetId, setExistingSheetId] = useState('');

  useEffect(() => {
    if (!modal) return;
    if (modal.type === 'sequence') {
      setSeqActId(modal.defaultActId || acts[0]?.id || '');
      setSeqTitle('');
      setSeqGoal('');
    } else if (modal.type === 'pull') {
      setPullActId(modal.defaultActId || acts[0]?.id || '');
      apiFetch<IdeaItem[]>(`/api/story-lab/${projectId}/ideas`).then(setIdeas).catch(() => setIdeas([]));
      apiFetch<MindBoardLight[]>(`/api/mindmaps/project/${projectId}`).then(setBoards).catch(() => setBoards([]));
    } else if (modal.type === 'ai') {
      setAiActId(modal.focusActId || '');
      setAiResult(null);
      setInsertedIdx(new Set());
    }
  }, [modal, acts, projectId]);

  if (!modal) return null;

  const mindNodes = boards.flatMap((b) => {
    try {
      const parsed = JSON.parse(b.graph_json || '{}');
      const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
      return nodes.map((n: { id: string; data?: { label?: string; notes?: string } }) => ({
        id: `${b.id}-${n.id}`,
        boardTitle: b.title,
        label: n.data?.label || 'Untitled Node',
        notes: n.data?.notes || '',
      }));
    } catch {
      return [];
    }
  });

  const runAiCoach = async () => {
    setBusy(true);
    setInsertedIdx(new Set());
    try {
      const res = await apiFetch<typeof aiResult>(`/api/beats/${projectId}/ai-suggest`, {
        method: 'POST',
        body: JSON.stringify({
          mode: aiMode,
          focus_act_id: aiActId || null,
        }),
      });
      setAiResult(res);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={onClose}>
      <Panel
        className="w-full max-w-xl p-5 max-h-[88vh] overflow-y-auto space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <h3 className="text-base font-semibold text-[var(--text-primary)]">
            {modal.type === 'act' && 'Add Custom Act'}
            {modal.type === 'sequence' && 'Add Story Sequence'}
            {modal.type === 'template' && 'Apply Structure Template'}
            {modal.type === 'pull' && 'Pull Sparks from Idea Vault & Mind Studio'}
            {modal.type === 'ai' && 'AI Beat Coach'}
            {modal.type === 'sheets' && 'Google Sheets Beat Sheet Sync'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {modal.type === 'act' && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!actTitle.trim()) return;
              setBusy(true);
              try {
                await onCreateAct(actTitle.trim(), actTargetPct, actColor);
                setActTitle('');
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            <div>
              <FieldLabel>Act Title</FieldLabel>
              <Input
                value={actTitle}
                onChange={(e) => setActTitle(e.target.value)}
                placeholder="e.g., Act 2B — Bad Guys Close In"
                required
                autoFocus
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Target Runtime Share (%)</FieldLabel>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={actTargetPct}
                  onChange={(e) => setActTargetPct(Number(e.target.value) || 0)}
                />
              </div>
              <div>
                <FieldLabel>Color Accent</FieldLabel>
                <input
                  type="color"
                  value={actColor}
                  onChange={(e) => setActColor(e.target.value)}
                  className="h-9 w-full bg-transparent border border-[var(--border-subtle)] rounded cursor-pointer"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>Create Act</Button>
            </div>
          </form>
        )}

        {modal.type === 'sequence' && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!seqTitle.trim() || !seqActId) return;
              setBusy(true);
              try {
                await onCreateSequence(seqActId, seqTitle.trim(), seqGoal.trim(), seqColor);
                onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            <div>
              <FieldLabel>Parent Act</FieldLabel>
              <Select value={seqActId} onChange={(e) => setSeqActId(e.target.value)}>
                {acts.map((a) => (
                  <option key={a.id} value={a.id}>{a.title}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Sequence Name</FieldLabel>
              <Input
                value={seqTitle}
                onChange={(e) => setSeqTitle(e.target.value)}
                placeholder="e.g., Sequence 1: Morning Chaos"
                required
                autoFocus
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-9">
                <FieldLabel>Mini-Arc Goal / Stakes</FieldLabel>
                <Textarea
                  rows={2}
                  value={seqGoal}
                  onChange={(e) => setSeqGoal(e.target.value)}
                  placeholder="What is the character trying to win before this sequence ends?"
                />
              </div>
              <div className="sm:col-span-3">
                <FieldLabel>Color</FieldLabel>
                <input
                  type="color"
                  value={seqColor}
                  onChange={(e) => setSeqColor(e.target.value)}
                  className="h-9 w-full bg-transparent border border-[var(--border-subtle)] rounded cursor-pointer"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>Create Sequence</Button>
            </div>
          </form>
        )}

        {modal.type === 'template' && (
          <div className="space-y-3">
            <p className="text-xs text-[var(--text-secondary)]">
              Updates Act names & target runtime percentages cleanly. <strong>Existing beats are never deleted.</strong>
            </p>
            <div className="space-y-2">
              {STRUCTURE_TEMPLATES.map((tpl) => {
                const active = selectedTpl === tpl.key;
                return (
                  <button
                    key={tpl.key}
                    type="button"
                    onClick={() => setSelectedTpl(tpl.key)}
                    className={`w-full text-left p-3 rounded-[6px] border transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)]/30'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">{tpl.name}</span>
                      <Badge tone="gold">{tpl.badge}</Badge>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] mt-1">{tpl.desc}</p>
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={includePlaceholders}
                onChange={(e) => setIncludePlaceholders(e.target.checked)}
                className="accent-[var(--mandali-gold)]"
              />
              Add starter prompt beats in empty acts (keeps existing beats intact)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
              <Button
                type="button"
                variant="primary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await apiFetch(`/api/beats/${projectId}/apply-template`, {
                      method: 'POST',
                      body: JSON.stringify({
                        template_key: selectedTpl,
                        include_placeholders: includePlaceholders,
                      }),
                    });
                    await onRefresh();
                    onClose();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? 'Applying…' : 'Apply Template'}
              </Button>
            </div>
          </div>
        )}

        {modal.type === 'pull' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant={pullTab === 'ideas' ? 'gold' : 'secondary'}
                  onClick={() => setPullTab('ideas')}
                >
                  <Lightbulb className="w-3.5 h-3.5" /> Idea Vault ({ideas.length})
                </Button>
                <Button
                  size="sm"
                  variant={pullTab === 'mindmaps' ? 'gold' : 'secondary'}
                  onClick={() => setPullTab('mindmaps')}
                >
                  <Brain className="w-3.5 h-3.5" /> Mind Studio ({mindNodes.length})
                </Button>
              </div>
              <Select
                value={pullActId}
                onChange={(e) => setPullActId(e.target.value)}
                className="w-44"
              >
                {acts.map((a) => (
                  <option key={a.id} value={a.id}>Into: {a.title}</option>
                ))}
              </Select>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {pullTab === 'ideas' ? (
                ideas.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-6 text-center">No Idea Vault sparks saved yet.</p>
                ) : (
                  ideas.map((idea) => (
                    <div
                      key={idea.id}
                      className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)] font-telugu truncate">
                          {idea.title}
                        </div>
                        {idea.content && (
                          <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 font-telugu">
                            {idea.content}
                          </p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="gold"
                        onClick={() => onPullItemAsBeat(idea.title, idea.content, pullActId || acts[0]?.id, idea.tags)}
                      >
                        + Beat
                      </Button>
                    </div>
                  ))
                )
              ) : mindNodes.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-6 text-center">No Mind Studio nodes found.</p>
              ) : (
                mindNodes.map((n) => (
                  <div
                    key={n.id}
                    className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] text-[var(--text-muted)]">{n.boardTitle}</div>
                      <div className="text-xs font-semibold text-[var(--text-primary)] font-telugu truncate">
                        {n.label}
                      </div>
                      {n.notes && <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2">{n.notes}</p>}
                    </div>
                    <Button
                      size="sm"
                      variant="gold"
                      onClick={() => onPullItemAsBeat(n.label, n.notes, pullActId || acts[0]?.id)}
                    >
                      + Beat
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {modal.type === 'ai' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Coaching Mode</FieldLabel>
                <Select
                  value={aiMode}
                  onChange={(e) => setAiMode(e.target.value as typeof aiMode)}
                >
                  <option value="suggest_next_beat">Suggest Next Beat</option>
                  <option value="tighten_pacing">Tighten Pacing vs Target Runtime</option>
                  <option value="check_structure_gaps">Check Structure Gaps</option>
                  <option value="tension_audit">Emotional Tension Audit</option>
                </Select>
              </div>
              <div>
                <FieldLabel>Focus Act (optional)</FieldLabel>
                <Select value={aiActId} onChange={(e) => setAiActId(e.target.value)}>
                  <option value="">Whole Film</option>
                  {acts.map((a) => (
                    <option key={a.id} value={a.id}>{a.title}</option>
                  ))}
                </Select>
              </div>
            </div>
            <Button type="button" variant="primary" onClick={runAiCoach} disabled={busy}>
              <Sparkles className="w-3.5 h-3.5" />
              {busy ? 'Analyzing Beat Architecture…' : 'Generate Beat Suggestions'}
            </Button>

            {aiResult && (
              <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
                {!aiResult.ok && (
                  <div className="p-3 rounded border border-[var(--mandali-gold)]/40 bg-[var(--mandali-gold-soft)]/20 text-xs text-[var(--text-secondary)]">
                    {aiResult.message}
                  </div>
                )}
                {aiResult.rationale && (
                  <p className="text-xs text-[var(--text-secondary)]">{aiResult.rationale}</p>
                )}
                {aiResult.suggestions.map((sug, idx) => {
                  const inserted = insertedIdx.has(idx);
                  return (
                    <div
                      key={idx}
                      className="p-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-[var(--text-primary)]">{sug.title}</div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {sug.act_title} • {sug.beat_type} • {sug.estimated_duration_sec}s • Tension {sug.tension_level}/10 • {sug.value_shift}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={inserted ? 'secondary' : 'gold'}
                          disabled={inserted}
                          onClick={async () => {
                            await onInsertSuggestedBeat(sug);
                            setInsertedIdx((prev) => new Set(prev).add(idx));
                          }}
                        >
                          {inserted ? <><Check className="w-3 h-3" /> Inserted</> : 'Insert into Act'}
                        </Button>
                      </div>
                      {sug.description && (
                        <p className="text-[11px] text-[var(--text-secondary)]">{sug.description}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {modal.type === 'sheets' && (
          <div className="space-y-3">
            <div className="p-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  Connection: {workspaceStatus?.connected ? 'Connected' : 'Offline / Local-Only'}
                </span>
                <Badge tone={workspaceStatus?.linked ? 'green' : 'muted'}>
                  {workspaceStatus?.linked ? workspaceStatus.link?.sync_status || 'Linked' : 'Not Linked'}
                </Badge>
              </div>
              {!workspaceStatus?.connected && (
                <p className="text-[11px] text-[var(--text-muted)]">
                  All beats are safely stored offline in SQLite. Connect Google Workspace in Settings whenever you want live Beat Sheet sync.
                </p>
              )}
              {workspaceStatus?.link && (
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-[var(--text-secondary)] truncate">{workspaceStatus.link.title}</span>
                  {workspaceStatus.link.google_url && (
                    <a
                      href={workspaceStatus.link.google_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--mandali-gold-ink)] hover:underline"
                    >
                      Open Sheet <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>

            {!workspaceStatus?.linked && (
              <div>
                <FieldLabel>Optional Existing Spreadsheet ID</FieldLabel>
                <Input
                  value={existingSheetId}
                  onChange={(e) => setExistingSheetId(e.target.value)}
                  placeholder="Leave blank to create a new Beat Sheet in Drive"
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2 justify-end pt-1">
              {!workspaceStatus?.linked ? (
                <Button
                  variant="primary"
                  disabled={!workspaceStatus?.connected}
                  onClick={() => onSheetsSync('link', existingSheetId)}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Create / Link Beat Sheet
                </Button>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    disabled={!workspaceStatus?.connected}
                    onClick={() => onSheetsSync('pull')}
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Pull from Sheet
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!workspaceStatus?.connected}
                    onClick={() => onSheetsSync('push')}
                  >
                    <Upload className="w-3.5 h-3.5" /> Push Changes to Sheet
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
};
