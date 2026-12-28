import React, { useEffect, useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import {
  AlertTriangle,
  Check,
  Code2,
  FormInput,
  History,
  Search,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { WorkspaceToolLogItem, WorkspaceToolSchema } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Select, Textarea } from '@/components/ui/primitives';

interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string | null;
  retryable?: boolean;
}

interface ToolInspectorPanelProps {
  projectId: string;
  activeThreadId?: string | null;
  tools: WorkspaceToolSchema[];
  googleConnected: boolean;
  onToolExecuted?: () => void;
}

export const ToolInspectorPanel: React.FC<ToolInspectorPanelProps> = ({
  projectId,
  activeThreadId,
  tools,
  googleConnected,
  onToolExecuted,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [selectedToolName, setSelectedToolName] = useState<string>('');
  const [inputMode, setInputMode] = useState<'form' | 'json'>('form');
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [rawJson, setRawJson] = useState<string>('{}');
  const [executing, setExecuting] = useState(false);
  const [toolError, setToolError] = useState('');
  const [resultOutput, setResultOutput] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{
    tool_name: string;
    arguments: Record<string, unknown>;
    reason: string;
  } | null>(null);
  const [logs, setLogs] = useState<WorkspaceToolLogItem[]>([]);
  const [showLogs, setShowLogs] = useState(false);

  const fuse = useMemo(
    () =>
      new Fuse(tools, {
        keys: [
          { name: 'name', weight: 0.5 },
          { name: 'service', weight: 0.25 },
          { name: 'description', weight: 0.25 },
        ],
        threshold: 0.38,
      }),
    [tools]
  );

  const filteredTools = useMemo(() => {
    const base = searchQuery.trim() ? fuse.search(searchQuery.trim()).map((r) => r.item) : tools;
    if (serviceFilter === 'all') return base;
    return base.filter((t) => t.service === serviceFilter);
  }, [tools, searchQuery, serviceFilter, fuse]);

  useEffect(() => {
    if (!selectedToolName && tools.length > 0) {
      selectTool(tools[0]);
    }
  }, [tools]);

  const loadLogs = async () => {
    try {
      const res = await apiFetch<ApiEnvelope<{ logs: WorkspaceToolLogItem[] }>>(
        `/api/google/tools/logs?project_id=${encodeURIComponent(projectId)}&limit=15`
      );
      if (res.ok && res.data?.logs) {
        setLogs(res.data.logs);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadLogs();
  }, [projectId]);

  const currentSpec = tools.find((t) => t.name === selectedToolName) || filteredTools[0];

  const selectTool = (spec: WorkspaceToolSchema) => {
    setSelectedToolName(spec.name);
    const props = spec.parameters?.properties || {};
    const required = new Set(spec.parameters?.required || []);
    const starter: Record<string, unknown> = {};
    for (const [key, schema] of Object.entries(props)) {
      if (schema.default !== undefined) {
        starter[key] = schema.default;
      } else if (required.has(key)) {
        starter[key] = schema.type === 'integer' || schema.type === 'number' ? 10 : schema.type === 'boolean' ? false : '';
      }
    }
    setFormValues(starter);
    setRawJson(JSON.stringify(starter, null, 2));
    setPendingConfirm(null);
    setToolError('');
  };

  const handleToggleMode = (nextMode: 'form' | 'json') => {
    if (nextMode === 'json') {
      const cleaned: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(formValues)) {
        if (v !== '' && v !== undefined) cleaned[k] = v;
      }
      setRawJson(JSON.stringify(cleaned, null, 2));
      setInputMode('json');
    } else {
      try {
        const parsed = JSON.parse(rawJson || '{}');
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setFormValues(parsed);
        }
        setToolError('');
        setInputMode('form');
      } catch {
        setToolError('Fix invalid JSON before switching to Form view.');
      }
    }
  };

  const runTool = async (toolName: string, argsObj: Record<string, unknown>, confirmed: boolean) => {
    setExecuting(true);
    setToolError('');
    try {
      const res = await apiFetch<ApiEnvelope<Record<string, unknown>>>('/api/google/tools/execute', {
        method: 'POST',
        body: JSON.stringify({
          tool_name: toolName,
          arguments: argsObj,
          confirmed,
          project_id: projectId,
          thread_id: activeThreadId || null,
        }),
      });
      if (!res.ok && res.data && (res.data as { requires_confirmation?: boolean }).requires_confirmation) {
        setPendingConfirm({
          tool_name: toolName,
          arguments: argsObj,
          reason:
            (res.data as { reason?: string }).reason ||
            res.error ||
            'External or destructive action requires explicit approval.',
        });
        return;
      }
      setPendingConfirm(null);
      setResultOutput(JSON.stringify(res, null, 2));
      if (!res.ok && res.error) setToolError(res.error);
      await loadLogs();
      onToolExecuted?.();
    } catch (err) {
      setToolError(err instanceof Error ? err.message : 'Workspace tool execution failed.');
    } finally {
      setExecuting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentSpec) return;
    let payloadArgs: Record<string, unknown> = {};
    if (inputMode === 'json') {
      try {
        payloadArgs = JSON.parse(rawJson || '{}');
      } catch {
        setToolError('Tool arguments must be valid JSON.');
        return;
      }
    } else {
      const props = currentSpec.parameters?.properties || {};
      for (const [k, v] of Object.entries(formValues)) {
        if (v === '' || v === undefined) continue;
        const pType = props[k]?.type;
        if (pType === 'integer') {
          const parsedInt = parseInt(String(v), 10);
          if (!Number.isNaN(parsedInt)) payloadArgs[k] = parsedInt;
        } else if (pType === 'number') {
          const parsedFloat = parseFloat(String(v));
          if (!Number.isNaN(parsedFloat)) payloadArgs[k] = parsedFloat;
        } else if (pType === 'array' && typeof v === 'string') {
          try {
            payloadArgs[k] = JSON.parse(v);
          } catch {
            payloadArgs[k] = v.split(',').map((s) => s.trim()).filter(Boolean);
          }
        } else if (pType === 'object' && typeof v === 'string') {
          try {
            payloadArgs[k] = JSON.parse(v);
          } catch {
            payloadArgs[k] = v;
          }
        } else {
          payloadArgs[k] = v;
        }
      }
    }
    await runTool(currentSpec.name, payloadArgs, false);
  };

  const services = ['all', 'drive', 'docs', 'sheets', 'calendar', 'gmail', 'tasks'];
  const paramEntries = Object.entries(currentSpec?.parameters?.properties || {});
  const requiredSet = new Set(currentSpec?.parameters?.required || []);

  return (
    <div className="space-y-3" data-testid="tool-inspector-panel">
      <div className="flex items-center justify-between gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search 26 Workspace tools..."
            className="pl-8 h-8 text-xs"
            data-testid="tool-inspector-search"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowLogs((v) => !v)}
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded text-[11px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          title="Recent Tool Calls Log"
        >
          <History className="w-3.5 h-3.5" />
          Logs ({logs.length})
        </button>
      </div>

      <div className="flex flex-wrap gap-1">
        {services.map((svc) => (
          <button
            key={svc}
            type="button"
            onClick={() => setServiceFilter(svc)}
            className={`px-2 py-0.5 rounded text-[10px] uppercase tracking-wider border cursor-pointer ${
              serviceFilter === svc
                ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {svc}
          </button>
        ))}
      </div>

      <div className="max-h-40 overflow-y-auto space-y-1 pr-1 border border-[var(--border-subtle)] rounded-[5px] p-1.5 bg-[var(--bg-canvas)]/70">
        {filteredTools.map((t) => {
          const active = currentSpec?.name === t.name;
          return (
            <button
              key={t.name}
              type="button"
              onClick={() => selectTool(t)}
              data-testid={`tool-item-${t.name}`}
              className={`w-full text-left px-2 py-1.5 rounded text-[11px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                active
                  ? 'bg-[var(--bg-elevated)] border border-[var(--mandali-gold)]/50 text-[var(--text-primary)]'
                  : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]'
              }`}
            >
              <span className="truncate font-mono">{t.name}</span>
              <span className="flex items-center gap-1 shrink-0">
                <Badge tone="muted">{t.service}</Badge>
                {t.requires_confirmation && (
                  <ShieldAlert className="w-3 h-3 text-[var(--status-danger)]" aria-label="Requires confirmation" />
                )}
              </span>
            </button>
          );
        })}
        {filteredTools.length === 0 && (
          <div className="text-[11px] text-[var(--text-muted)] p-2 text-center">No tools match "{searchQuery}".</div>
        )}
      </div>

      {currentSpec && (
        <form onSubmit={handleSubmit} className="space-y-2.5 p-3 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-mono font-semibold text-[var(--mandali-gold-ink)]">
                {currentSpec.name}
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">{currentSpec.description}</p>
            </div>
            <div className="inline-flex rounded border border-[var(--border-subtle)] overflow-hidden shrink-0">
              <button
                type="button"
                onClick={() => handleToggleMode('form')}
                data-testid="tool-mode-form"
                className={`px-2 py-1 text-[10px] inline-flex items-center gap-1 cursor-pointer ${
                  inputMode === 'form' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <FormInput className="w-3 h-3" /> Form
              </button>
              <button
                type="button"
                onClick={() => handleToggleMode('json')}
                data-testid="tool-mode-json"
                className={`px-2 py-1 text-[10px] inline-flex items-center gap-1 cursor-pointer ${
                  inputMode === 'json' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
                }`}
              >
                <Code2 className="w-3 h-3" /> Raw JSON
              </button>
            </div>
          </div>

          {currentSpec.requires_confirmation && (
            <div className="text-[11px] text-[var(--status-danger)] flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>Protected write/send tool: requires explicit confirmation before execution.</span>
            </div>
          )}

          {inputMode === 'form' ? (
            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {paramEntries.length === 0 ? (
                <div className="text-[11px] text-[var(--text-muted)]">No parameters required.</div>
              ) : (
                paramEntries.map(([key, schema]) => {
                  const val = formValues[key];
                  const strVal =
                    val === undefined || val === null
                      ? ''
                      : typeof val === 'object'
                        ? JSON.stringify(val)
                        : String(val);
                  return (
                    <div key={key}>
                      <FieldLabel>
                        {key} {requiredSet.has(key) && <span className="text-[var(--status-danger)]">*</span>}
                      </FieldLabel>
                      {schema.type === 'boolean' ? (
                        <Select
                          value={String(Boolean(val))}
                          onChange={(e) =>
                            setFormValues((prev) => ({ ...prev, [key]: e.target.value === 'true' }))
                          }
                          className="h-8 text-xs"
                        >
                          <option value="false">false</option>
                          <option value="true">true</option>
                        </Select>
                      ) : schema.enum && schema.enum.length > 0 ? (
                        <Select
                          value={strVal}
                          onChange={(e) => setFormValues((prev) => ({ ...prev, [key]: e.target.value }))}
                          className="h-8 text-xs"
                        >
                          <option value="">-- select --</option>
                          {schema.enum.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          type={schema.type === 'integer' || schema.type === 'number' ? 'number' : 'text'}
                          value={strVal}
                          onChange={(e) => setFormValues((prev) => ({ ...prev, [key]: e.target.value }))}
                          placeholder={schema.description || key}
                          className="h-8 text-xs"
                          data-testid={`tool-param-${key}`}
                        />
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <Textarea
              rows={5}
              value={rawJson}
              onChange={(e) => setRawJson(e.target.value)}
              className="font-mono text-[11px]"
              data-testid="tool-raw-json-input"
            />
          )}

          {!googleConnected && (
            <div className="text-[11px] text-[var(--text-muted)]">
              Google Workspace is currently disconnected — running will show local connection feedback cleanly.
            </div>
          )}

          <div className="flex justify-end">
            <Button type="submit" size="sm" variant="primary" disabled={executing} data-testid="tool-execute-btn">
              <Terminal className="w-3.5 h-3.5" />
              {executing ? 'Running...' : 'Run Tool'}
            </Button>
          </div>
        </form>
      )}

      {pendingConfirm && (
        <div
          className="p-3 rounded-[5px] bg-[var(--mithra-red-soft)] border border-[var(--mithra-red)] space-y-2"
          data-testid="gw-confirm-dialog"
        >
          <div className="flex items-start gap-2 text-xs text-[var(--status-danger)]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-semibold">Confirm Protected Action — {pendingConfirm.tool_name}</div>
              <div className="text-[11px]">{pendingConfirm.reason}</div>
              <pre className="p-2 rounded bg-black/40 font-mono text-[10px] text-[var(--text-primary)] overflow-x-auto">
                {JSON.stringify(pendingConfirm.arguments, null, 2)}
              </pre>
            </div>
          </div>
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="secondary" onClick={() => setPendingConfirm(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={executing}
              onClick={() => runTool(pendingConfirm.tool_name, pendingConfirm.arguments, true)}
              data-testid="gw-confirm-execute-btn"
            >
              <Check className="w-3.5 h-3.5" /> Confirm & Execute
            </Button>
          </div>
        </div>
      )}

      {toolError && (
        <div className="text-[11px] text-[var(--status-danger)] p-2 rounded bg-[var(--mithra-red-soft)] border border-[var(--mithra-red)]/50">
          {toolError}
        </div>
      )}

      {resultOutput && (
        <div className="space-y-1">
          <FieldLabel>Normalized Response</FieldLabel>
          <pre
            className="p-2.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[10px] font-mono max-h-40 overflow-auto text-[var(--text-primary)]"
            data-testid="tool-result-output"
          >
            {resultOutput}
          </pre>
        </div>
      )}

      {showLogs && (
        <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
          <FieldLabel>Recent Tool Calls Audit</FieldLabel>
          {logs.length === 0 ? (
            <div className="text-[11px] text-[var(--text-muted)]">No tool executions logged for this slate yet.</div>
          ) : (
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {logs.map((lg) => (
                <div
                  key={lg.id}
                  className="p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[var(--text-primary)] truncate">{lg.tool_name}</div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">{lg.summary}</div>
                  </div>
                  <Badge tone={lg.ok ? 'green' : 'red'}>{lg.ok ? 'ok' : 'blocked'}</Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
