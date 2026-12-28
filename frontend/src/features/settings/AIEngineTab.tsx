import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';
import { AITestResult, AppSettings } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';

interface AIEngineTabProps {
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
}

const PROVIDER_CARDS: Array<{
  id: AppSettings['ai']['provider'];
  title: string;
  badge: string;
  desc: string;
}> = [
  {
    id: 'none',
    title: 'Offline / Disabled',
    badge: '100% Free',
    desc: 'Zero external calls. Offline SQLite Audits & Copy Grounded Prompt stay active.',
  },
  {
    id: 'ollama',
    title: 'Ollama / LM Studio',
    badge: 'Local Offline LLM',
    desc: 'Run private local models via http://localhost:11434/v1 with zero API cost.',
  },
  {
    id: 'gemini',
    title: 'Google Gemini API',
    badge: 'Cloud API',
    desc: 'Fast multimodal reasoning (gemini-2.5-flash / gemini-2.5-pro) with local key.',
  },
  {
    id: 'openai_compatible',
    title: 'OpenAI / Compatible',
    badge: 'Cloud / Custom',
    desc: 'OpenAI or any OpenAI-compatible v1 chat endpoint.',
  },
];

export const AIEngineTab: React.FC<AIEngineTabProps> = ({ settings, onSettingsUpdated }) => {
  const [ai, setAi] = useState(settings.ai);
  const [confirmWrites, setConfirmWrites] = useState(settings.ai_confirm_before_writes ?? true);
  const [geminiKey, setGeminiKey] = useState(settings.ai.has_gemini_key ? '__KEEP__' : '');
  const [openaiKey, setOpenaiKey] = useState(settings.ai.has_openai_key ? '__KEEP__' : '');
  const [showKey, setShowKey] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AITestResult | null>(null);
  const [detectingOllama, setDetectingOllama] = useState(false);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [ollamaNote, setOllamaNote] = useState('');

  const updateAi = (patch: Partial<AppSettings['ai']>) => {
    setAi((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await apiFetch<AppSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ai_confirm_before_writes: confirmWrites,
          ai: {
            enabled: ai.enabled,
            provider: ai.provider,
            gemini_api_key: geminiKey,
            gemini_model: ai.gemini_model,
            openai_base_url: ai.openai_base_url,
            openai_api_key: openaiKey,
            openai_model: ai.openai_model,
            ollama_base_url: ai.ollama_base_url,
            ollama_model: ai.ollama_model,
            temperature: ai.temperature ?? 0.7,
            max_context_tokens: ai.max_context_tokens ?? 8000,
          },
        }),
      });
      onSettingsUpdated(updated);
      setAi(updated.ai);
      setGeminiKey(updated.ai.has_gemini_key ? '__KEEP__' : '');
      setOpenaiKey(updated.ai.has_openai_key ? '__KEEP__' : '');
      setDirty(false);
      toast.success('AI Engine settings saved locally');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save AI settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<AITestResult>('/api/settings/ai/test', {
        method: 'POST',
        body: JSON.stringify({
          provider: ai.provider,
          gemini_api_key: geminiKey,
          gemini_model: ai.gemini_model,
          openai_base_url: ai.openai_base_url,
          openai_api_key: openaiKey,
          openai_model: ai.openai_model,
          ollama_base_url: ai.ollama_base_url,
          ollama_model: ai.ollama_model,
        }),
      });
      setTestResult(res);
      if (res.ok) {
        toast.success(`Connected (${res.provider} • ${res.latency_ms}ms)`);
      } else {
        toast.error(res.error || 'AI provider check failed');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Connection probe failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleDetectOllama = async () => {
    setDetectingOllama(true);
    setOllamaNote('');
    try {
      const res = await apiFetch<{ ok: boolean; models: string[]; error: string | null }>(
        `/api/settings/ai/ollama-models?base_url=${encodeURIComponent(ai.ollama_base_url || 'http://127.0.0.1:11434/v1')}`
      );
      if (res.ok && res.models.length > 0) {
        setOllamaModels(res.models);
        if (!res.models.includes(ai.ollama_model)) {
          updateAi({ ollama_model: res.models[0] });
        }
        setOllamaNote(`Detected ${res.models.length} local Ollama model(s).`);
        toast.success(`Found ${res.models.length} Ollama model(s)`);
      } else {
        setOllamaModels([]);
        setOllamaNote(res.error || 'No pulled Ollama models found yet. Run `ollama pull llama3.1`.');
      }
    } catch (err) {
      setOllamaNote(err instanceof Error ? err.message : 'Unable to reach Ollama.');
    } finally {
      setDetectingOllama(false);
    }
  };

  const handleClearKey = async (prov: 'gemini' | 'openai') => {
    const updated = await apiFetch<AppSettings>(`/api/settings/ai/key?provider=${prov}`, { method: 'DELETE' });
    onSettingsUpdated(updated);
    setAi(updated.ai);
    if (prov === 'gemini') setGeminiKey('');
    if (prov === 'openai') setOpenaiKey('');
    toast.success(`Cleared stored ${prov} API key`);
  };

  return (
    <form onSubmit={handleSave} className="space-y-5" data-testid="settings-tab-ai">
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--mandali-gold)]" />
            <h3 className="text-sm font-semibold">Optional AI Co-Pilot Provider</h3>
          </div>
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={ai.enabled}
              onChange={(e) => updateAi({ enabled: e.target.checked })}
              className="accent-[var(--mandali-gold)]"
              data-testid="ai-enable-toggle"
            />
            <span>Enable Optional AI Co-Pilot</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {PROVIDER_CARDS.map((card) => {
            const active = ai.provider === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => updateAi({ provider: card.id })}
                data-testid={`ai-provider-card-${card.id}`}
                className={`p-3 rounded-[6px] border text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{card.title}</span>
                  <Badge tone={card.id === 'none' || card.id === 'ollama' ? 'green' : 'gold'}>
                    {card.badge}
                  </Badge>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">{card.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Provider-Specific Config */}
        {ai.provider === 'ollama' && (
          <div className="p-4 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Ollama / LM Studio Base URL</FieldLabel>
                <Input
                  value={ai.ollama_base_url}
                  onChange={(e) => updateAi({ ollama_base_url: e.target.value })}
                  placeholder="http://localhost:11434/v1"
                  data-testid="ollama-base-url-input"
                />
              </div>
              <div>
                <FieldLabel>Local Model Name</FieldLabel>
                <div className="flex gap-2">
                  {ollamaModels.length > 0 ? (
                    <Select
                      value={ai.ollama_model}
                      onChange={(e) => updateAi({ ollama_model: e.target.value })}
                      className="flex-1"
                    >
                      {ollamaModels.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      value={ai.ollama_model}
                      onChange={(e) => updateAi({ ollama_model: e.target.value })}
                      placeholder="llama3.1"
                    />
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleDetectOllama}
                    disabled={detectingOllama}
                    data-testid="detect-ollama-models-btn"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    {detectingOllama ? 'Checking...' : 'Detect Local Models'}
                  </Button>
                </div>
              </div>
            </div>
            {ollamaNote && (
              <div className="text-[11px] text-[var(--text-secondary)]" data-testid="ollama-detect-note">
                {ollamaNote}
              </div>
            )}
          </div>
        )}

        {ai.provider === 'gemini' && (
          <div className="p-4 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <FieldLabel>
                  Gemini API Key {ai.has_gemini_key ? `(Saved: ${ai.gemini_api_key_masked})` : ''}
                </FieldLabel>
                <Badge tone="muted">Local-only</Badge>
              </div>
              <div className="flex gap-1.5">
                <Input
                  type={showKey ? 'text' : 'password'}
                  value={geminiKey}
                  onChange={(e) => {
                    setGeminiKey(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="AIza..."
                  className="flex-1"
                />
                <StudioTooltip label={showKey ? 'Hide API key' : 'Show API key'}>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label={showKey ? 'Hide Gemini API key' : 'Show Gemini API key'}
                    onClick={() => setShowKey((v) => !v)}
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </Button>
                </StudioTooltip>
                {ai.has_gemini_key && (
                  <StudioTooltip label="Clear stored Gemini key">
                    <Button type="button" size="sm" variant="danger" onClick={() => handleClearKey('gemini')}>
                      <Trash2 className="w-3.5 h-3.5" /> Clear Key
                    </Button>
                  </StudioTooltip>
                )}
              </div>
            </div>
            <div>
              <FieldLabel>Gemini Model Preset</FieldLabel>
              <Select
                value={ai.gemini_model}
                onChange={(e) => updateAi({ gemini_model: e.target.value })}
              >
                <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                <option value="gemini-2.5-pro">gemini-2.5-pro</option>
              </Select>
            </div>
          </div>
        )}

        {ai.provider === 'openai_compatible' && (
          <div className="p-4 rounded-[6px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <FieldLabel>Base URL</FieldLabel>
              <Input
                value={ai.openai_base_url}
                onChange={(e) => updateAi({ openai_base_url: e.target.value })}
                placeholder="https://api.openai.com/v1"
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <FieldLabel>
                  API Key {ai.has_openai_key ? `(Saved: ${ai.openai_api_key_masked})` : ''}
                </FieldLabel>
                <Badge tone="muted">Local-only</Badge>
              </div>
              <div className="flex gap-1.5">
                <Input
                  type={showKey ? 'text' : 'password'}
                  value={openaiKey}
                  onChange={(e) => {
                    setOpenaiKey(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="sk-..."
                  className="flex-1"
                />
                <StudioTooltip label={showKey ? 'Hide API key' : 'Show API key'}>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label={showKey ? 'Hide OpenAI API key' : 'Show OpenAI API key'}
                    onClick={() => setShowKey((v) => !v)}
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </Button>
                </StudioTooltip>
                {ai.has_openai_key && (
                  <StudioTooltip label="Clear stored API key">
                    <Button type="button" size="sm" variant="danger" aria-label="Clear stored API key" onClick={() => handleClearKey('openai')}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </StudioTooltip>
                )}
              </div>
            </div>
            <div>
              <FieldLabel>Model Name</FieldLabel>
              <Input
                value={ai.openai_model}
                onChange={(e) => updateAi({ openai_model: e.target.value })}
                placeholder="gpt-4o-mini"
              />
            </div>
          </div>
        )}

        {/* Temperature & Context Window */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <FieldLabel>Creativity Temperature ({(ai.temperature ?? 0.7).toFixed(1)})</FieldLabel>
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.1}
              value={ai.temperature ?? 0.7}
              onChange={(e) => updateAi({ temperature: parseFloat(e.target.value) })}
              className="w-full accent-[var(--mandali-gold)] mt-2"
            />
          </div>
          <div>
            <FieldLabel>Max Grounded Context Tokens</FieldLabel>
            <Input
              type="number"
              min={500}
              max={128000}
              value={ai.max_context_tokens ?? 8000}
              onChange={(e) => updateAi({ max_context_tokens: Number(e.target.value) || 8000 })}
            />
          </div>
        </div>
      </Panel>

      {/* Safeguards + Actions */}
      <Panel className="p-5 space-y-4">
        <div className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
          <ShieldCheck className="w-4 h-4 text-[var(--status-success)] shrink-0 mt-0.5" />
          <div className="space-y-2 flex-1">
            <div className="font-semibold text-[var(--text-primary)]">Creative & Workspace Safeguards</div>
            <div>• Approved screenplay lines are never silently overwritten — diffs stage with automatic pre-edit snapshots.</div>
            <label className="inline-flex items-center gap-2 cursor-pointer text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={confirmWrites}
                onChange={(e) => {
                  setConfirmWrites(e.target.checked);
                  setDirty(true);
                }}
                className="accent-[var(--mandali-gold)]"
              />
              <span>Always require explicit Confirm & Execute for Google Workspace writes & emails</span>
            </label>
          </div>
        </div>

        {testResult && (
          <div
            className={`p-3 rounded-[5px] border text-xs flex items-center justify-between gap-2 ${
              testResult.ok
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-[var(--mithra-red-soft)] border-[var(--mithra-red)]/50 text-[var(--status-danger)]'
            }`}
            data-testid="ai-test-result-banner"
          >
            <div className="flex items-center gap-2">
              {testResult.ok ? <CheckCircle2 className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
              <span>
                {testResult.ok
                  ? `Connected • ${testResult.provider} (${testResult.model}) • ${testResult.latency_ms}ms`
                  : testResult.error || 'Connection check failed'}
              </span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={handleTest}
            disabled={testing}
            data-testid="test-ai-connection-btn"
          >
            {testing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
            {testing ? 'Testing...' : 'Test Connection'}
          </Button>
          <Button
            type="submit"
            size="sm"
            variant="gold"
            disabled={!dirty || saving}
            data-testid="save-ai-settings-btn"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save AI Settings'}
          </Button>
        </div>
      </Panel>
    </form>
  );
};
