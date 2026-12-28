import React, { useEffect, useMemo, useRef, useState } from 'react';
import Fuse from 'fuse.js';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import {
  AICopilotModeId,
  AIContextPreview,
  AIContextScope,
  AILocalAuditFinding,
  AILocalAuditReport,
  AIMessageItem,
  AIStagingActionItem,
  AIThreadItem,
  AppSettings,
  ModuleId,
  Project,
  WorkspaceToolSchema,
} from '@/lib/types';
import { Badge, Button, Input, Panel } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { StudioParticleMuse } from '@/components/ui/StudioParticleMuse';
import {
  isAiMuseStageExpanded,
  setAiMuseStageExpanded,
  useStudioMuse,
  useStudioMuseEnabled,
} from '@/lib/studioMuse';
import { EmptyState } from '@/components/shared/StudioChrome';
import { ContextComposer } from './ContextComposer';
import { MarkdownStreamBlock } from './MarkdownStreamBlock';
import { StagingDiffCard } from './StagingDiffCard';
import { ToolInspectorPanel } from './ToolInspectorPanel';

interface Props {
  project: Project | null;
  onNavigate: (m: ModuleId) => void;
  onGoProjects: () => void;
}

interface WorkspaceStatusSummary {
  connected: boolean;
  account_email?: string;
  folders?: { root?: { title: string } };
  screenplay_doc?: { title: string };
  shots_sheet?: { title: string };
  tasks_list?: { title: string };
}

const MODE_OPTIONS: Array<{ id: AICopilotModeId; label: string; hint: string }> = [
  { id: 'story_doctor', label: 'Story Doctor', hint: 'Stakes, reversals & structural gaps' },
  { id: 'dialogue_punchup', label: 'Dialogue & Tenglish', hint: 'Subtext, Telugu/Tenglish voice rhythm' },
  { id: 'cinematography', label: 'Shot & Visual Co-Pilot', hint: 'Framing, lenses, lighting & setups' },
  { id: 'pacing_audio', label: 'Pacing & Audio', hint: 'Read time vs shot & SFX timing' },
  { id: 'workspace_ops', label: 'Workspace Ops', hint: 'Drive, Docs, Sheets, Calendar & Tasks' },
  { id: 'general', label: 'General Studio', hint: 'Open pre-production brainstorming' },
];

const DEFAULT_SCOPE: AIContextScope = {
  scene_ids: [],
  character_ids: [],
  beat_ids: [],
  shot_ids: [],
  audio_track_ids: [],
  include_foundation: true,
  include_workspace_links: true,
  excerpt: '',
};

export const AIAssistantView: React.FC<Props> = ({ project, onNavigate, onGoProjects }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceStatusSummary | null>(null);
  const [tools, setTools] = useState<WorkspaceToolSchema[]>([]);
  const [threads, setThreads] = useState<AIThreadItem[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AIMessageItem[]>([]);
  const [stagingItems, setStagingItems] = useState<AIStagingActionItem[]>([]);
  const [contextPreview, setContextPreview] = useState<AIContextPreview | null>(null);
  const [auditReport, setAuditReport] = useState<AILocalAuditReport | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const [mode, setMode] = useState<AICopilotModeId>('story_doctor');
  const [scope, setScope] = useState<AIContextScope>(DEFAULT_SCOPE);
  const [draftMessage, setDraftMessage] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamBuffer, setStreamBuffer] = useState('');
  const [streamTools, setStreamTools] = useState<Array<Record<string, unknown>>>([]);
  const [streamStaging, setStreamStaging] = useState<AIStagingActionItem[]>([]);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<'staging' | 'tools'>('staging');
  const [museEnabled] = useStudioMuseEnabled();
  const [museStageOpen, setMuseStageOpen] = useState<boolean>(() => isAiMuseStageExpanded());
  const [threadSearch, setThreadSearch] = useState('');
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [showGooglePopover, setShowGooglePopover] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const loadWorkspaceAndTools = async () => {
    try {
      const cfg = await apiFetch<AppSettings>('/api/settings');
      setSettings(cfg);
    } catch {
      // ignore
    }
    try {
      const res = await apiFetch<{ ok: boolean; data?: { tools: WorkspaceToolSchema[] } }>(
        '/api/google/tools/schema'
      );
      if (res.ok && res.data?.tools) setTools(res.data.tools);
    } catch {
      // ignore
    }
  };

  const loadProjectData = async (pid: string) => {
    const [thList, stList] = await Promise.all([
      apiFetch<AIThreadItem[]>(`/api/ai/${pid}/threads`),
      apiFetch<AIStagingActionItem[]>(`/api/ai/${pid}/staging`),
    ]);
    setThreads(thList);
    setStagingItems(stList);

    if (thList.length > 0) {
      setActiveThreadId((prev) => (prev && thList.some((t) => t.id === prev) ? prev : thList[0].id));
    } else {
      setActiveThreadId(null);
      setMessages([]);
    }

    try {
      const wsRes = await apiFetch<{ ok: boolean; data?: WorkspaceStatusSummary }>(
        `/api/google/projects/${pid}/workspace`
      );
      if (wsRes.ok && wsRes.data) setWorkspaceStatus(wsRes.data);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadWorkspaceAndTools();
  }, []);

  useEffect(() => {
    if (!project) return;
    setAuditReport(null);
    setScope(DEFAULT_SCOPE);
    loadProjectData(project.id);
  }, [project?.id]);

  useEffect(() => {
    if (!project || !activeThreadId) {
      setMessages([]);
      return;
    }
    apiFetch<AIMessageItem[]>(`/api/ai/${project.id}/threads/${activeThreadId}/messages`)
      .then((list) => setMessages(list))
      .catch(() => {});
  }, [project?.id, activeThreadId]);

  useEffect(() => {
    if (!project) return;
    const handle = window.setTimeout(() => {
      apiFetch<AIContextPreview>(`/api/ai/${project.id}/context-preview`, {
        method: 'POST',
        body: JSON.stringify({ ...scope, mode, user_prompt: draftMessage }),
      })
        .then((res) => setContextPreview(res))
        .catch(() => {});
    }, 180);
    return () => window.clearTimeout(handle);
  }, [project?.id, scope, mode, draftMessage]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamBuffer]);

  const threadFuse = useMemo(
    () =>
      new Fuse(threads, {
        keys: [
          { name: 'title', weight: 0.7 },
          { name: 'last_message_preview', weight: 0.3 },
        ],
        threshold: 0.38,
      }),
    [threads]
  );

  const visibleThreads = useMemo(() => {
    if (!threadSearch.trim()) return threads;
    return threadFuse.search(threadSearch.trim()).map((r) => r.item);
  }, [threads, threadSearch, threadFuse]);

  if (!project) {
    return (
      <EmptyState
        icon={<Sparkles className="w-7 h-7" />}
        title="No Active Slate"
        description="Open or create a filmmaking project first to launch the AI Creative & Workspace Co-Pilot."
        action={
          <Button variant="primary" onClick={onGoProjects}>
            Open Slates
          </Button>
        }
      />
    );
  }

  const isConfigured = Boolean(settings?.ai.enabled && settings?.ai.provider !== 'none');
  const providerLabel = isConfigured ? `${settings?.ai.provider}` : 'Offline';

  const aiStageFallback = !isConfigured
    ? { state: 'asleep' as const, label: 'ASLEEP • OFFLINE' }
    : streaming
      ? { state: 'streaming' as const, label: 'STREAMING • REPLY' }
      : auditLoading
        ? { state: 'review' as const, label: 'REVIEW • AUDIT' }
        : draftMessage.trim().length > 0
          ? { state: 'listening' as const, label: 'LISTENING' }
          : { state: 'idle' as const, label: 'READY • CO-PILOT' };

  const aiMuse = useStudioMuse(aiStageFallback.state, aiStageFallback.label);

  const ensureActiveThread = async (): Promise<string> => {
    if (activeThreadId) return activeThreadId;
    const created = await apiFetch<AIThreadItem>(`/api/ai/${project.id}/threads`, {
      method: 'POST',
      body: JSON.stringify({
        title: `${project.title} Co-Pilot`,
        mode,
        pinned_context: scope,
      }),
    });
    setThreads((prev) => [created, ...prev]);
    setActiveThreadId(created.id);
    return created.id;
  };

  const handleCreateThread = async () => {
    const created = await apiFetch<AIThreadItem>(`/api/ai/${project.id}/threads`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'New Co-Pilot Session',
        mode,
        pinned_context: scope,
      }),
    });
    setThreads((prev) => [created, ...prev]);
    setActiveThreadId(created.id);
    setMessages([]);
    toast.success('Started a new Co-Pilot thread');
  };

  const handleDeleteThread = async (threadId: string) => {
    await apiFetch(`/api/ai/${project.id}/threads/${threadId}`, { method: 'DELETE' });
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (activeThreadId === threadId) {
      const remaining = threads.filter((t) => t.id !== threadId);
      setActiveThreadId(remaining[0]?.id || null);
    }
    toast.success('Deleted thread');
  };

  const handleSaveRename = async (threadId: string) => {
    if (!renameText.trim()) {
      setRenamingThreadId(null);
      return;
    }
    const updated = await apiFetch<AIThreadItem>(`/api/ai/${project.id}/threads/${threadId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: renameText.trim() }),
    });
    setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
    setRenamingThreadId(null);
  };

  const handleRunLocalAudit = async () => {
    setAuditLoading(true);
    try {
      const tid = activeThreadId || (await ensureActiveThread());
      const report = await apiFetch<AILocalAuditReport>(`/api/ai/${project.id}/local-audit`, {
        method: 'POST',
        body: JSON.stringify({ thread_id: tid, save_to_thread: true }),
      });
      setAuditReport(report);
      if (report.saved_message) {
        setMessages((prev) => [...prev, report.saved_message!]);
      }
      toast.success(`Offline Slate Audit finished (${report.finding_count} finding${report.finding_count === 1 ? '' : 's'})`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Local audit failed.');
    } finally {
      setAuditLoading(false);
    }
  };

  const handleCreateTaskFromFinding = async (finding: AILocalAuditFinding) => {
    if (!finding.suggested_task) return;
    await apiFetch(`/api/ai/${project.id}/local-audit/create-task`, {
      method: 'POST',
      body: JSON.stringify(finding.suggested_task),
    });
    toast.success(`Created Production Task: ${finding.suggested_task.title}`, {
      action: {
        label: 'Open Tasks',
        onClick: () => onNavigate('production'),
      },
    });
  };

  const handleCopyGroundedPrompt = async () => {
    if (!contextPreview?.copyable_prompt) return;
    try {
      await navigator.clipboard.writeText(contextPreview.copyable_prompt);
      toast.success(`Copied Grounded Prompt (~${contextPreview.estimated_tokens} tokens)`);
    } catch {
      toast.error('Clipboard write unavailable in this browser context.');
    }
  };

  const handleSendStream = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? draftMessage).trim();
    if (!promptText || streaming) return;

    const tid = await ensureActiveThread();
    if (!overridePrompt) setDraftMessage('');

    const optimisticUser: AIMessageItem = {
      id: `local-u-${Date.now()}`,
      thread_id: tid,
      project_id: project.id,
      role: 'user',
      content_markdown: promptText,
      verified_facts: { facts_summary: contextPreview?.facts_summary || '' },
      proposed_actions: [],
      provider_used: 'user',
      model_used: '',
      usage: {},
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    setStreaming(true);
    setStreamBuffer('');
    setStreamTools([]);
    setStreamStaging([]);

    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const resp = await fetch(`/api/ai/${project.id}/threads/${tid}/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: promptText,
          mode,
          scope,
          include_workspace_tools: true,
          save_user_message: true,
        }),
        signal: ctrl.signal,
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`Stream request failed (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = 'message';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const rawData = line.slice(5).trim();
            if (!rawData) continue;
            try {
              const payload = JSON.parse(rawData);
              if (currentEvent === 'delta' && payload.text) {
                setStreamBuffer((prev) => prev + payload.text);
              } else if (currentEvent === 'tool_call_proposed' && payload.tool_call) {
                setStreamTools((prev) => [...prev, payload.tool_call]);
              } else if (currentEvent === 'staging_card' && payload.action) {
                setStreamStaging((prev) => [...prev, payload.action]);
                setStagingItems((prev) => [payload.action, ...prev]);
              } else if (currentEvent === 'done' && payload.message) {
                setMessages((prev) => [...prev, payload.message]);
                setStreamBuffer('');
                setStreamTools([]);
                setStreamStaging([]);
              }
            } catch {
              // skip malformed frame
            }
          }
        }
      }
      const refreshedThreads = await apiFetch<AIThreadItem[]>(`/api/ai/${project.id}/threads`);
      setThreads(refreshedThreads);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast.error(err instanceof Error ? err.message : 'Streaming failed.');
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleStopStream = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleApplyStaging = async (
    actionId: string,
    decision: 'apply' | 'reject',
    targetSceneId?: string
  ) => {
    const updated = await apiFetch<AIStagingActionItem>(`/api/ai/${project.id}/staging/${actionId}/apply`, {
      method: 'POST',
      body: JSON.stringify({ decision, target_scene_id: targetSceneId || null }),
    });
    setStagingItems((prev) => prev.map((it) => (it.id === actionId ? updated : it)));
    setMessages((prev) =>
      prev.map((m) => ({
        ...m,
        proposed_actions: m.proposed_actions.map((pa) =>
          pa.id === actionId
            ? { ...pa, status: updated.status, applied_snapshot_id: updated.applied_snapshot_id }
            : pa
        ),
      }))
    );
    toast.success(
      decision === 'apply'
        ? updated.applied_snapshot_id
          ? `Applied to Screenplay safely (Snapshot ${updated.applied_snapshot_id.slice(0, 8)} saved)`
          : `Applied '${updated.title}' to Studio`
        : 'Rejected staged proposal'
    );
  };

  const handleSaveAssistantMessageToStaging = async (msg: AIMessageItem) => {
    const created = await apiFetch<AIStagingActionItem>(`/api/ai/${project.id}/staging`, {
      method: 'POST',
      body: JSON.stringify({
        thread_id: msg.thread_id,
        message_id: msg.id,
        action_type: 'idea_vault',
        title: `Co-Pilot Note (${project.title})`,
        proposed_text: msg.content_markdown,
        rationale: `Saved from ${msg.provider_used} response`,
      }),
    });
    setStagingItems((prev) => [created, ...prev]);
    setRightTab('staging');
    setRightOpen(true);
    toast.success('Saved response to Staging Queue');
  };

  const executeInlineWorkspaceTool = async (
    msgId: string,
    callIdx: number,
    tc: Record<string, unknown>,
    confirmed: boolean
  ) => {
    const res = await apiFetch<{ ok: boolean; data?: Record<string, unknown>; error?: string }>(
      '/api/google/tools/execute',
      {
        method: 'POST',
        body: JSON.stringify({
          tool_name: tc.tool_name,
          arguments: tc.arguments || {},
          confirmed,
          project_id: project.id,
          thread_id: activeThreadId,
        }),
      }
    );
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== msgId) return m;
        return {
          ...m,
          proposed_actions: m.proposed_actions.map((pa, idx) =>
            idx === callIdx ? { ...pa, executed: true, result: res } : pa
          ),
        };
      })
    );
    toast[res.ok ? 'success' : 'error'](res.ok ? `Executed ${String(tc.tool_name)}` : res.error || 'Blocked');
  };

  const dynamicPlaceholder = contextPreview?.entities?.scenes?.[0]
    ? `Ask Co-Pilot about ${contextPreview.entities.scenes[0].label}, Tenglish dialogue rhythm, or shot coverage...`
    : `Ask Co-Pilot about ${project.title}, characters, beats, or Google Workspace links...`;

  const pendingStagingCount = stagingItems.filter((s) => s.status === 'pending').length;

  return (
    <div className="space-y-3" data-testid="ai-assistant-workspace">
      {/* Fixed Zero-Jump Header */}
      <div className="min-h-[44px] flex items-center justify-between gap-3 flex-nowrap pb-2 border-b border-[var(--border-subtle)] relative">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-[0.14em] text-[var(--mandali-gold-ink)] font-semibold truncate">
              Milestone 9 • Optional Creative Co-Pilot
            </div>
            <h1 className="font-editorial text-xl font-semibold text-[var(--text-primary)] truncate">
              AI Co-Pilot — {project.title}
            </h1>
          </div>
        </div>

        <div className="shrink-0 flex items-center gap-2 flex-nowrap">
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            data-testid="header-ai-engine-pill"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--mandali-gold)] text-[var(--text-primary)] cursor-pointer"
          >
            <Cpu className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
            <span>AI Engine: {providerLabel}</span>
            <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowGooglePopover((v) => !v)}
              data-testid="header-google-status-pill"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--mandali-gold)] text-[var(--text-primary)] cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
              <span>
                Google: {workspaceStatus?.connected ? 'Connected' : 'Disconnected'} ({tools.length || 26} Tools Ready)
              </span>
              <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" />
            </button>

            {showGooglePopover && (
              <div
                className="absolute right-0 mt-1.5 w-72 p-3 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-xl z-40 space-y-2 text-xs"
                data-testid="google-status-popover"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Workspace Links ({project.title})</span>
                  <Badge tone={workspaceStatus?.connected ? 'green' : 'muted'}>
                    {workspaceStatus?.connected ? workspaceStatus.account_email || 'Connected' : 'Local-Only'}
                  </Badge>
                </div>
                <div className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                  <div>Drive: {workspaceStatus?.folders?.root?.title || 'Not initialized'}</div>
                  <div>Doc: {workspaceStatus?.screenplay_doc?.title || 'Not linked'}</div>
                  <div>Sheet: {workspaceStatus?.shots_sheet?.title || 'Not linked'}</div>
                  <div>Tasks: {workspaceStatus?.tasks_list?.title || 'Not linked'}</div>
                </div>
                <div className="flex justify-between pt-1 border-t border-[var(--border-subtle)]">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setShowGooglePopover(false);
                      setRightTab('tools');
                      setRightOpen(true);
                    }}
                  >
                    Open Tool Inspector
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setShowGooglePopover(false);
                      onNavigate('settings');
                    }}
                  >
                    Settings
                  </Button>
                </div>
              </div>
            )}
          </div>

          <Badge tone="green">
            <ShieldCheck className="w-3 h-3 mr-1 inline" /> Safeguards Active
          </Badge>

          <StudioTooltip label="Toggle Threads & Modes sidebar">
            <button
              type="button"
              onClick={() => setLeftOpen((v) => !v)}
              aria-label="Toggle Threads & Modes sidebar"
              className="studio-icon-btn p-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {leftOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
            </button>
          </StudioTooltip>
          <StudioTooltip label="Toggle Staging & Tool Inspector">
            <button
              type="button"
              onClick={() => setRightOpen((v) => !v)}
              aria-label="Toggle Staging & Tool Inspector"
              className="studio-icon-btn p-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {rightOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
            </button>
          </StudioTooltip>
        </div>
      </div>

      {/* Calm Non-Blocking Offline Mode Pill Banner (never an alarming red error wall) */}
      {!isConfigured && (
        <div
          className="px-3.5 py-2 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2 text-xs"
          data-testid="ai-offline-banner"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Badge tone="gold" dot>Offline Local Mode</Badge>
            <span className="text-[var(--text-secondary)] truncate">
              No API key configured — deterministic Offline SQLite Audits & Copy Grounded Prompt remain 100% active.
            </span>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onNavigate('settings')}>
            Configure Optional AI
          </Button>
        </div>
      )}

      {/* 3-Pane Co-Pilot Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch h-[calc(100vh-190px)] min-h-[540px]">
        {/* LEFT PANE: Threads, Modes & Offline Slate Audit */}
        {leftOpen && (
          <Panel className="lg:col-span-3 p-3 flex flex-col gap-3 h-full overflow-hidden" data-testid="copilot-left-pane">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Sessions & Modes
              </span>
              <Button size="sm" variant="gold" onClick={handleCreateThread} data-testid="new-thread-btn">
                <MessageSquarePlus className="w-3.5 h-3.5" /> New
              </Button>
            </div>

            <Button
              size="sm"
              variant="secondary"
              onClick={handleRunLocalAudit}
              disabled={auditLoading}
              className="w-full justify-center"
              data-testid="run-local-audit-btn"
            >
              <Activity className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
              {auditLoading ? 'Auditing SQLite...' : 'Run Offline Slate Audit'}
            </Button>

            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Co-Pilot Mode</div>
              <div className="grid grid-cols-1 gap-1">
                {MODE_OPTIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    data-testid={`mode-btn-${m.id}`}
                    className={`text-left px-2.5 py-1.5 rounded-[5px] border text-xs cursor-pointer transition-colors ${
                      mode === m.id
                        ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--text-primary)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="font-medium text-[11px]">{m.label}</div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">{m.hint}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
              <Input
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder="Search threads..."
                className="pl-8 h-8 text-xs"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
              {visibleThreads.map((th) => {
                const active = th.id === activeThreadId;
                return (
                  <div
                    key={th.id}
                    className={`p-2 rounded-[5px] border text-xs transition-colors ${
                      active
                        ? 'bg-[var(--bg-elevated)] border-[var(--mandali-gold)]/60'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {renamingThreadId === th.id ? (
                      <div className="flex items-center gap-1">
                        <Input
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSaveRename(th.id)}
                          className="h-7 text-xs"
                          autoFocus
                        />
                        <Button size="sm" variant="gold" onClick={() => handleSaveRename(th.id)}>
                          <Check className="w-3 h-3" />
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => setActiveThreadId(th.id)}
                          className="text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <div className="font-medium text-[var(--text-primary)] truncate">{th.title}</div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate">
                            {th.message_count} msgs • {th.mode.replace(/_/g, ' ')}
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <StudioTooltip label="Rename thread">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingThreadId(th.id);
                                setRenameText(th.title);
                              }}
                              aria-label="Rename thread"
                              className="studio-icon-btn text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          </StudioTooltip>
                          <StudioTooltip label="Delete thread">
                            <button
                              type="button"
                              onClick={() => handleDeleteThread(th.id)}
                              aria-label="Delete thread"
                              className="studio-icon-btn text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </StudioTooltip>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {visibleThreads.length === 0 && (
                <div className="text-[11px] text-[var(--text-muted)] text-center py-4">
                  No saved threads yet. Pick a starter prompt or send a message.
                </div>
              )}
            </div>
          </Panel>
        )}

        {/* CENTER PANE: Streaming Co-Pilot & Offline Diagnostics */}
        <Panel
          className={`${
            leftOpen && rightOpen
              ? 'lg:col-span-5'
              : leftOpen || rightOpen
                ? 'lg:col-span-9'
                : 'lg:col-span-12'
          } flex flex-col h-full overflow-hidden`}
          data-testid="copilot-center-pane"
        >
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Collapsible Cinema Hero Stage for StudioParticleMuse (sole active WebGL canvas) */}
            {museEnabled && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-mono-time uppercase tracking-[0.12em] text-[var(--text-muted)] px-1">
                  <span>Studio Muse • {aiMuse.label}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !museStageOpen;
                      setMuseStageOpen(next);
                      setAiMuseStageExpanded(next);
                    }}
                    className="text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
                  >
                    {museStageOpen ? 'Collapse Stage' : 'Expand Stage'}
                  </button>
                </div>
                {museStageOpen && (
                  <StudioParticleMuse
                    variant="stage"
                    state={aiMuse.state}
                    haloStyle={aiMuse.haloStyle}
                    level={aiMuse.level}
                    pulseSeq={aiMuse.pulseSeq}
                    rippleEvent={aiMuse.rippleEvent}
                    label={aiMuse.label}
                  />
                )}
              </div>
            )}

            {/* Offline Slate Audit Interactive Panel */}
            {auditReport && (
              <div
                className="p-3.5 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--mandali-gold)]/40 space-y-2.5"
                data-testid="local-audit-panel"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[var(--mandali-gold)]" />
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      Offline Slate Audit — {auditReport.project_title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={auditReport.warnings_count > 0 ? 'gold' : 'green'}>
                      {auditReport.finding_count} findings
                    </Badge>
                    <button
                      type="button"
                      onClick={() => setAuditReport(null)}
                      className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {auditReport.findings.map((f) => (
                    <div
                      key={f.id}
                      className="p-2.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={f.severity === 'warning' ? 'red' : 'muted'}>{f.module}</Badge>
                          <span className="font-medium text-[var(--text-primary)]">{f.title}</span>
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{f.detail}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button size="sm" variant="secondary" onClick={() => onNavigate(f.route)}>
                          Open <ArrowUpRight className="w-3 h-3" />
                        </Button>
                        {f.suggested_task && (
                          <Button
                            size="sm"
                            variant="gold"
                            onClick={() => handleCreateTaskFromFinding(f)}
                            data-testid={`audit-create-task-${f.id}`}
                          >
                            <Plus className="w-3 h-3" /> Task
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Dynamic Starter Cards when Thread Empty */}
            {messages.length === 0 && !streaming && (
              <div className="space-y-3 py-4" data-testid="dynamic-starter-prompts">
                <div className="text-center space-y-1">
                  <Sparkles className="w-6 h-6 text-[var(--mandali-gold)] mx-auto" />
                  <h2 className="font-editorial text-lg font-semibold">
                    Creative & Production Co-Pilot for {project.title}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                    Grounded directly in your SQLite story bible, scenes, shots, audio markers, and linked Workspace resources.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(contextPreview?.starter_prompts || []).map((sp, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        setMode(sp.mode);
                        setDraftMessage(sp.prompt);
                      }}
                      className="text-left p-3 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] transition-colors cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-[var(--mandali-gold-ink)]">{sp.title}</span>
                        <Badge tone="muted">{sp.mode.replace(/_/g, ' ')}</Badge>
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2">{sp.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Conversation History */}
            {messages.map((m) => (
              <div
                key={m.id}
                className={`space-y-2 ${
                  m.role === 'user' ? 'ml-8' : m.role === 'system_audit' ? '' : 'mr-4'
                }`}
              >
                <div
                  className={`rounded-[14px] p-3 border ${
                    m.role === 'user'
                      ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
                      : m.role === 'system_audit'
                        ? 'bg-[var(--bg-canvas)] border-[var(--mandali-gold)]/45'
                        : 'bg-[var(--mandali-gold-soft)]/8 border-dashed border-[var(--mandali-gold)]/45'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    <span>
                      {m.role === 'user'
                        ? 'Filmmaker'
                        : m.role === 'system_audit'
                          ? 'Offline SQLite Audit'
                          : `Co-Pilot (${m.provider_used}${m.model_used ? ` • ${m.model_used}` : ''})`}
                    </span>
                    <div className="flex items-center gap-2">
                      {typeof m.verified_facts?.facts_summary === 'string' && m.verified_facts.facts_summary && (
                        <span className="normal-case text-[10px] text-[var(--text-muted)]">
                          {m.verified_facts.facts_summary}
                        </span>
                      )}
                      {m.role === 'assistant' && (
                        <button
                          type="button"
                          onClick={() => handleSaveAssistantMessageToStaging(m)}
                          className="inline-flex items-center gap-1 text-[var(--mandali-gold-ink)] hover:underline cursor-pointer normal-case"
                        >
                          <BookmarkPlus className="w-3 h-3" /> Stage
                        </button>
                      )}
                    </div>
                  </div>

                  <MarkdownStreamBlock content={m.content_markdown} />
                </div>

                {/* Inline Staging Diff Cards & Workspace Tool Cards */}
                {m.proposed_actions.map((pa, idx) => {
                  if (pa.kind === 'workspace_tool') {
                    const needsConfirm = Boolean(pa.requires_confirmation) && !pa.executed;
                    return (
                      <details
                        key={idx}
                        open={needsConfirm}
                        className="group rounded-[14px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] overflow-hidden text-xs"
                      >
                        <summary className="px-3 py-2 flex items-center justify-between gap-2 cursor-pointer list-none hover:bg-[var(--bg-elevated)]/60 transition-colors">
                          <div className="flex items-center gap-2 font-mono font-semibold min-w-0">
                            <span className="w-5 h-5 rounded-full bg-[var(--mandali-gold-soft)] flex items-center justify-center shrink-0">
                              <Wrench className="w-3 h-3 text-[var(--mandali-gold)]" />
                            </span>
                            <span className="truncate">{String(pa.tool_name)}</span>
                            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] transition-transform group-open:rotate-180 shrink-0" />
                          </div>
                          <Badge tone={pa.executed ? 'green' : needsConfirm ? 'red' : 'gold'} dot>
                            {pa.executed ? 'Executed' : needsConfirm ? 'Approval Required' : 'Ready'}
                          </Badge>
                        </summary>
                        <div className="px-3 pb-3 pt-1 space-y-2 border-t border-[var(--border-subtle)]">
                        <pre className="p-2 rounded-[8px] bg-black/40 text-[10px] font-mono overflow-x-auto">
                          {JSON.stringify(pa.arguments || {}, null, 2)}
                        </pre>
                        {!pa.executed && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {Boolean(pa.confirmation_reason) && (
                              <span className="text-[11px] text-[var(--status-danger)] flex items-center gap-1">
                                <ShieldAlert className="w-3.5 h-3.5 shrink-0" /> {String(pa.confirmation_reason)}
                              </span>
                            )}
                            <div className="flex items-center gap-1.5 ml-auto">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setMessages((prev) =>
                                    prev.map((msg) =>
                                      msg.id !== m.id
                                        ? msg
                                        : {
                                            ...msg,
                                            proposed_actions: msg.proposed_actions.filter((_, i) => i !== idx),
                                          }
                                    )
                                  );
                                  toast.info(`Cancelled ${String(pa.tool_name)}`);
                                }}
                              >
                                Cancel
                              </Button>
                              <Button
                                size="sm"
                                variant={needsConfirm ? 'danger' : 'gold'}
                                onClick={() => executeInlineWorkspaceTool(m.id, idx, pa, needsConfirm)}
                              >
                                <Check className="w-3.5 h-3.5" /> {needsConfirm ? 'Approve & Execute' : 'Run Tool'}
                              </Button>
                            </div>
                          </div>
                        )}
                        {Boolean(pa.result) && (
                          <pre className="p-2 rounded bg-black/50 text-[10px] font-mono max-h-32 overflow-auto">
                            {JSON.stringify(pa.result, null, 2)}
                          </pre>
                        )}
                        </div>
                      </details>
                    );
                  }

                  return (
                    <StagingDiffCard
                      key={String(pa.id || idx)}
                      action={pa as unknown as AIStagingActionItem}
                      scenes={contextPreview?.entities?.scenes}
                      onApply={handleApplyStaging}
                    />
                  );
                })}
              </div>
            ))}

            {/* Active Streaming Turn */}
            {streaming && (
              <div className="rounded-[6px] p-3 border border-[var(--mandali-gold)]/45 bg-[var(--bg-canvas)] space-y-2 mr-4">
                <div className="text-[10px] uppercase tracking-wider text-[var(--mandali-gold-ink)]">
                  Streaming Co-Pilot...
                </div>
                <MarkdownStreamBlock content={streamBuffer || 'Inspecting verified SQLite context...'} isStreaming={true} />
                {streamTools.map((tc, i) => (
                  <div key={i} className="text-[11px] font-mono text-[var(--text-secondary)]">
                    Planned tool: {String(tc.tool_name)}
                  </div>
                ))}
                {streamStaging.map((st, i) => (
                  <div key={i} className="text-[11px] text-[var(--mandali-gold-ink)]">
                    Staged action: {st.title}
                  </div>
                ))}
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>

          <ContextComposer
            scope={scope}
            onChangeScope={setScope}
            contextPreview={contextPreview}
            draftMessage={draftMessage}
            onChangeDraft={setDraftMessage}
            streaming={streaming}
            onSend={() => handleSendStream()}
            onStop={handleStopStream}
            onCopyGroundedPrompt={handleCopyGroundedPrompt}
            dynamicPlaceholder={dynamicPlaceholder}
          />
        </Panel>

        {/* RIGHT PANE: Saved Staging | Tool Inspector (26) */}
        {rightOpen && (
          <Panel className="lg:col-span-4 p-3 flex flex-col gap-3 h-full overflow-hidden" data-testid="copilot-right-pane">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setRightTab('staging')}
                data-testid="right-tab-staging"
                className={`py-1.5 px-2 rounded text-xs font-medium cursor-pointer transition-colors ${
                  rightTab === 'staging'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Saved Staging ({pendingStagingCount})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('tools')}
                data-testid="right-tab-tools"
                className={`py-1.5 px-2 rounded text-xs font-medium cursor-pointer transition-colors ${
                  rightTab === 'tools'
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Tool Inspector ({tools.length || 26})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-0.5 space-y-2.5">
              {rightTab === 'staging' ? (
                stagingItems.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--text-muted)] space-y-1">
                    <AlertTriangle className="w-5 h-5 mx-auto text-[var(--text-muted)]" />
                    <div>No staged suggestions yet.</div>
                    <div>Co-Pilot proposals and diffs appear here before touching your project data.</div>
                  </div>
                ) : (
                  stagingItems.map((item) => (
                    <StagingDiffCard
                      key={item.id}
                      action={item}
                      scenes={contextPreview?.entities?.scenes}
                      onApply={handleApplyStaging}
                    />
                  ))
                )
              ) : (
                <ToolInspectorPanel
                  projectId={project.id}
                  activeThreadId={activeThreadId}
                  tools={tools}
                  googleConnected={Boolean(workspaceStatus?.connected)}
                />
              )}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
};
