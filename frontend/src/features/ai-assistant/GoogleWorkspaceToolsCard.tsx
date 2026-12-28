import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  User,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ApiEnvelope, useProjectWorkspace } from '@/lib/googleWorkspace';
import { Badge, Button, FieldLabel, Panel, Select, Textarea } from '@/components/ui/primitives';

interface WorkspaceToolSpec {
  name: string;
  service: string;
  description: string;
  requires_confirmation: boolean;
  confirmation_reason?: string;
  parameters: {
    type: string;
    properties?: Record<string, { type?: string; description?: string }>;
    required?: string[];
  };
}

interface PlannedToolCall {
  tool_name: string;
  arguments: Record<string, unknown>;
  is_write_action?: boolean;
  requires_confirmation: boolean;
  confirmation_reason?: string;
  executed?: boolean;
  result?: ApiEnvelope<Record<string, unknown>> | null;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tool_calls?: PlannedToolCall[];
}

interface Props {
  projectId: string;
  aiConfigured: boolean;
  onOpenSettings: () => void;
}

function buildStarterArgs(tool?: WorkspaceToolSpec): string {
  if (!tool) return '{}';
  const props = tool.parameters?.properties || {};
  const sample: Record<string, unknown> = {};
  for (const key of tool.parameters?.required || []) {
    const spec = props[key];
    if (spec?.type === 'integer') sample[key] = 10;
    else if (spec?.type === 'boolean') sample[key] = false;
    else if (spec?.type === 'array') sample[key] = [];
    else sample[key] = '';
  }
  return JSON.stringify(sample, null, 2);
}

const QUICK_PROMPTS = [
  'Add 2 pickup shots to my shot sheet and create a Google Task for voiceover by Friday',
  'Check open Google Tasks for this project and list upcoming Calendar shoot blocks',
  'Read my linked Screenplay Google Doc and check Drive References folder',
];

export const GoogleWorkspaceToolsCard: React.FC<Props> = ({ projectId, aiConfigured, onOpenSettings }) => {
  const [tools, setTools] = useState<WorkspaceToolSpec[]>([]);
  const { workspace } = useProjectWorkspace(projectId);

  const [chatInput, setChatInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [planning, setPlanning] = useState(false);

  // Advanced manual runner (collapsible, preserves direct 26-tool testing)
  const [showManualRunner, setShowManualRunner] = useState(false);
  const [selectedTool, setSelectedTool] = useState('');
  const [argsText, setArgsText] = useState('{}');
  const [pendingConfirm, setPendingConfirm] = useState<{
    tool_name: string;
    arguments: Record<string, unknown>;
    reason: string;
  } | null>(null);
  const [executing, setExecuting] = useState(false);
  const [resultOutput, setResultOutput] = useState<string>('');
  const [toolError, setToolError] = useState<string>('');

  useEffect(() => {
    apiFetch<ApiEnvelope<{ tools: WorkspaceToolSpec[] }>>('/api/google/tools')
      .then((res) => {
        const list = res.data?.tools || [];
        setTools(list);
        if (list.length > 0) {
          setSelectedTool(list[0].name);
          setArgsText(buildStarterArgs(list[0]));
        }
      })
      .catch(() => {});
  }, []);

  const currentSpec = tools.find((t) => t.name === selectedTool);

  const handleSelectTool = (toolName: string) => {
    setSelectedTool(toolName);
    const spec = tools.find((t) => t.name === toolName);
    setArgsText(buildStarterArgs(spec));
    setPendingConfirm(null);
    setToolError('');
  };

  const executeInlineChatCall = async (msgId: string, callIdx: number, call: PlannedToolCall) => {
    setExecuting(true);
    setToolError('');
    try {
      const res = await apiFetch<ApiEnvelope<Record<string, unknown>>>('/api/google/tools/execute', {
        method: 'POST',
        body: JSON.stringify({ tool_name: call.tool_name, arguments: call.arguments, confirmed: true }),
      });
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== msgId || !m.tool_calls) return m;
          const updatedCalls = m.tool_calls.map((tc, idx) =>
            idx === callIdx ? { ...tc, executed: true, result: res } : tc
          );
          return { ...m, tool_calls: updatedCalls };
        })
      );
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'Execution failed.');
    } finally {
      setExecuting(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = chatInput.trim();
    if (!prompt) return;

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: prompt };
    setMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setPlanning(true);
    setToolError('');

    try {
      const res = await apiFetch<
        ApiEnvelope<{ tool_calls?: PlannedToolCall[]; assistant_message?: string }>
      >('/api/google/tools/ai-plan', {
        method: 'POST',
        body: JSON.stringify({ project_id: projectId, instruction: prompt }),
      });

      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: res.error || 'Could not plan Workspace tools right now.',
          },
        ]);
        return;
      }

      const calls = res.data?.tool_calls || [];
      const autoNote =
        calls.length > 0
          ? res.data?.assistant_message ||
            'Resolved against your active project Google Workspace links. Read actions ran automatically; write actions await your confirmation below:'
          : res.data?.assistant_message || 'No Workspace tool calls needed for this prompt.';

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: autoNote,
          tool_calls: calls,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Workspace assistant error.',
        },
      ]);
    } finally {
      setPlanning(false);
    }
  };

  const executeManualTool = async (toolName: string, argsObj: Record<string, unknown>, confirmed = false) => {
    setExecuting(true);
    setToolError('');
    try {
      const res = await apiFetch<ApiEnvelope<Record<string, unknown>>>('/api/google/tools/execute', {
        method: 'POST',
        body: JSON.stringify({ tool_name: toolName, arguments: argsObj, confirmed }),
      });

      if (!res.ok && res.data && (res.data as { requires_confirmation?: boolean }).requires_confirmation) {
        setPendingConfirm({
          tool_name: toolName,
          arguments: argsObj,
          reason:
            (res.data as { reason?: string }).reason ||
            res.error ||
            'External or destructive action requires your explicit approval.',
        });
        return;
      }

      setPendingConfirm(null);
      setResultOutput(JSON.stringify(res, null, 2));
      if (!res.ok && res.error) setToolError(res.error);
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'Workspace tool execution failed.');
    } finally {
      setExecuting(false);
    }
  };

  const handleManualRun = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(argsText || '{}');
    } catch {
      setToolError('Arguments must be valid JSON.');
      return;
    }
    await executeManualTool(selectedTool, parsed, false);
  };

  return (
    <Panel className="p-5 space-y-4" data-testid="google-workspace-tools-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div className="flex items-center gap-2">
          <Cloud className="w-4 h-4 text-[var(--mandali-gold)]" />
          <span className="text-sm font-semibold">Conversational Google Workspace Assistant</span>
          <Badge tone="gold">{tools.length} Tools Connected</Badge>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={workspace?.connected ? 'green' : 'muted'}>
            {workspace?.connected ? `Google: ${workspace.account_email || 'Connected'}` : 'Google Disconnected'}
          </Badge>
          <Button size="sm" variant="secondary" onClick={onOpenSettings}>
            Configure Google
          </Button>
        </div>
      </div>

      {/* Auto-Injected Linked Resource Context Strip */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid="ai-injected-links-strip">
        <span className="text-[var(--text-muted)] font-semibold uppercase tracking-wider mr-1">
          Auto-Context:
        </span>
        <Badge tone={workspace?.folders?.root ? 'green' : 'muted'}>
          Drive: {workspace?.folders?.root ? workspace.folders.root.title : 'Not Initialized'}
        </Badge>
        <Badge tone={workspace?.screenplay_doc ? 'green' : 'muted'}>
          Doc: {workspace?.screenplay_doc ? workspace.screenplay_doc.title : 'Not Linked'}
        </Badge>
        <Badge tone={workspace?.shots_sheet ? 'green' : 'muted'}>
          Sheet: {workspace?.shots_sheet ? workspace.shots_sheet.title : 'Not Linked'}
        </Badge>
        <Badge tone={workspace?.tasks_list ? 'green' : 'muted'}>
          Tasks: {workspace?.tasks_list ? workspace.tasks_list.title : 'Not Linked'}
        </Badge>
      </div>

      {/* Quick Conversational Prompt Pills */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp}
            type="button"
            onClick={() => setChatInput(qp)}
            className="text-left text-[11px] px-2.5 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            "{qp}"
          </button>
        ))}
      </div>

      {/* Conversational Thread */}
      {messages.length > 0 && (
        <div className="space-y-3 max-h-96 overflow-y-auto p-3 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
          {messages.map((m) => (
            <div key={m.id} className="space-y-2">
              <div className="flex items-start gap-2 text-xs">
                {m.role === 'user' ? (
                  <User className="w-4 h-4 text-[var(--mandali-gold)] shrink-0 mt-0.5" />
                ) : (
                  <Bot className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-2 flex-1 min-w-0">
                  <div className={m.role === 'user' ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)] whitespace-pre-wrap'}>
                    {m.text}
                  </div>

                  {m.tool_calls?.map((tc, idx) => (
                    <div
                      key={idx}
                      className={`p-3 rounded-[5px] border space-y-2 text-xs ${
                        tc.executed
                          ? 'bg-emerald-500/10 border-emerald-500/30'
                          : 'bg-[var(--mithra-red-soft)] border-[var(--mithra-red)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {tc.executed ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <ShieldAlert className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                          )}
                          <span className="font-mono font-semibold">{tc.tool_name}</span>
                          <Badge tone={tc.executed ? (tc.result?.ok ? 'green' : 'red') : 'gold'}>
                            {tc.executed
                              ? tc.result?.ok
                                ? 'Executed'
                                : 'Returned Error'
                              : 'Confirm Write Action'}
                          </Badge>
                        </div>
                        {!tc.executed && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => executeInlineChatCall(m.id, idx, tc)}
                            disabled={executing}
                          >
                            <Play className="w-3 h-3" /> Confirm & Execute
                          </Button>
                        )}
                      </div>

                      {tc.confirmation_reason && !tc.executed && (
                        <div className="text-[11px] text-[var(--status-danger)]">{tc.confirmation_reason}</div>
                      )}

                      <pre className="p-2 rounded bg-black/35 font-mono text-[11px] overflow-x-auto">
                        {JSON.stringify(tc.arguments, null, 2)}
                      </pre>

                      {tc.executed && tc.result && (
                        <pre className="p-2 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[11px] max-h-40 overflow-auto">
                          {JSON.stringify(tc.result, null, 2)}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Chat Composer */}
      <form onSubmit={handleSendChat} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
        <div className="md:col-span-9">
          <FieldLabel>Ask Studio AI to Act on Linked Drive / Docs / Sheets / Calendar / Tasks / Gmail</FieldLabel>
          <Textarea
            rows={2}
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder={
              aiConfigured
                ? 'e.g. "Add 2 pickup shots to my shot sheet and create a Google Task for voiceover by Friday"'
                : 'AI API set to None — configure Gemini/OpenAI in Settings or expand the Manual Tool Runner below.'
            }
          />
        </div>
        <div className="md:col-span-3">
          <Button type="submit" variant="gold" className="w-full" disabled={planning || !chatInput.trim()}>
            <Sparkles className="w-4 h-4" />
            {planning ? 'Resolving Links...' : (
              <span className="inline-flex items-center gap-1"><Send className="w-3.5 h-3.5" /> Ask Workspace AI</span>
            )}
          </Button>
        </div>
      </form>

      {/* Collapsible Direct Manual Tool Runner (preserves full direct access & QA) */}
      <div className="pt-2 border-t border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setShowManualRunner((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          data-testid="toggle-manual-tool-runner"
        >
          {showManualRunner ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          Advanced Manual Tool Runner ({tools.length} Typed Tools)
        </button>

        {showManualRunner && (
          <div className="mt-3 space-y-3">
            <form onSubmit={handleManualRun} className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 space-y-2">
                <FieldLabel>Direct Workspace Tool</FieldLabel>
                <Select value={selectedTool} onChange={(e) => handleSelectTool(e.target.value)} data-testid="gw-tool-select">
                  {tools.map((t) => (
                    <option key={t.name} value={t.name}>
                      [{t.service.toUpperCase()}] {t.name}{t.requires_confirmation ? ' (Requires Confirm)' : ''}
                    </option>
                  ))}
                </Select>
                {currentSpec && (
                  <div className="text-xs text-[var(--text-secondary)] space-y-1">
                    <p>{currentSpec.description}</p>
                    {currentSpec.requires_confirmation && (
                      <div className="inline-flex items-center gap-1 text-[11px] text-[var(--status-danger)]">
                        <ShieldAlert className="w-3.5 h-3.5" /> Protected action: prompts before execution
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="lg:col-span-7 space-y-2">
                <FieldLabel>Tool Arguments (JSON)</FieldLabel>
                <Textarea
                  rows={4}
                  className="font-mono text-xs"
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                />
                <div className="flex justify-end">
                  <Button type="submit" size="sm" variant="primary" disabled={executing || !selectedTool}>
                    <Terminal className="w-3.5 h-3.5" />
                    {executing ? 'Executing...' : 'Execute Workspace Tool'}
                  </Button>
                </div>
              </div>
            </form>

            {pendingConfirm && (
              <div
                className="p-4 rounded-[5px] bg-[var(--mithra-red-soft)] border border-[var(--mithra-red)] space-y-3"
                data-testid="gw-confirm-dialog"
              >
                <div className="flex items-start gap-2 text-xs text-[var(--status-danger)]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-semibold">Explicit User Confirmation Required — {pendingConfirm.tool_name}</div>
                    <div>{pendingConfirm.reason}</div>
                    <pre className="p-2 rounded bg-black/40 font-mono text-[11px] text-[var(--text-primary)] overflow-x-auto">
                      {JSON.stringify(pendingConfirm.arguments, null, 2)}
                    </pre>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setPendingConfirm(null)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => executeManualTool(pendingConfirm.tool_name, pendingConfirm.arguments, true)}
                    disabled={executing}
                    data-testid="gw-confirm-execute-btn"
                  >
                    <Check className="w-3.5 h-3.5" /> Confirm & Execute
                  </Button>
                </div>
              </div>
            )}

            {toolError && (
              <div className="text-xs text-[var(--status-danger)] p-2.5 rounded bg-[var(--mithra-red-soft)] border border-[var(--mithra-red)]/50">
                {toolError}
              </div>
            )}

            {resultOutput && (
              <div className="space-y-1">
                <FieldLabel>Normalized Response</FieldLabel>
                <pre className="p-3 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] font-mono max-h-56 overflow-auto text-[var(--text-primary)]">
                  {resultOutput}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
};
