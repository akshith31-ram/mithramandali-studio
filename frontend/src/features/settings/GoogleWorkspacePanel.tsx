import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Link2,
  ListChecks,
  Mail,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unplug,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Badge, Button, FieldLabel, Input, Panel } from '@/components/ui/primitives';

export type GoogleServiceName = 'drive' | 'docs' | 'sheets' | 'calendar' | 'gmail' | 'tasks';

interface ServiceStatusInfo {
  label: string;
  enabled: boolean;
  scope_granted: boolean;
  scopes: string[];
}

export interface GoogleWorkspaceStatus {
  configured: boolean;
  config_source: 'env' | 'local_config' | 'none';
  client_id_masked: string;
  has_client_secret: boolean;
  redirect_uri: string;
  frontend_url: string;
  connected: boolean;
  account_email: string;
  account_name: string;
  token_valid: boolean;
  has_refresh_token: boolean;
  enabled_services: Record<GoogleServiceName, boolean> | GoogleServiceName[];
  enabled_service_list?: GoogleServiceName[];
  granted_scopes: string[];
  services: Record<GoogleServiceName, ServiceStatusInfo>;
}

interface HealthCheckItem {
  service: GoogleServiceName;
  label: string;
  scope_granted: boolean;
  ok: boolean;
  detail: string;
  enable_api_url?: string;
}

interface ApiEnvelope<T> {
  ok: boolean;
  data: T | null;
  error: string | null;
  retryable: boolean;
}

const SERVICE_META: Array<{
  key: GoogleServiceName;
  label: string;
  desc: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { key: 'drive', label: 'Google Drive', desc: 'Folders, search, uploads & view links', icon: FolderOpen },
  { key: 'docs', label: 'Google Docs', desc: 'Script drafts, story bibles & batchUpdate', icon: FileText },
  { key: 'sheets', label: 'Google Sheets', desc: 'Shot lists, budgets & USER_ENTERED formulas', icon: FileSpreadsheet },
  { key: 'calendar', label: 'Google Calendar', desc: 'Shoot schedules, call times & free/busy', icon: Calendar },
  { key: 'gmail', label: 'Gmail', desc: 'Thread search, drafts & confirmed send', icon: Mail },
  { key: 'tasks', label: 'Google Tasks', desc: 'Pre-production checklists & deadlines', icon: ListChecks },
];

export const GoogleWorkspacePanel: React.FC = () => {
  const [status, setStatus] = useState<GoogleWorkspaceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectUri, setRedirectUri] = useState('http://localhost:8000/api/google/oauth/callback');
  const [selectedServices, setSelectedServices] = useState<GoogleServiceName[]>([
    'drive',
    'docs',
    'sheets',
  ]);
  const [testing, setTesting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [healthChecks, setHealthChecks] = useState<HealthCheckItem[] | null>(null);
  const [bannerError, setBannerError] = useState('');

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<ApiEnvelope<GoogleWorkspaceStatus>>('/api/google/status');
      if (res.ok && res.data) {
        setStatus(res.data);
        setRedirectUri(res.data.redirect_uri || 'http://localhost:8000/api/google/oauth/callback');
        if (Array.isArray(res.data.enabled_service_list) && res.data.enabled_service_list.length) {
          setSelectedServices(res.data.enabled_service_list);
        } else if (Array.isArray(res.data.enabled_services) && res.data.enabled_services.length) {
          setSelectedServices(res.data.enabled_services);
        } else if (res.data.enabled_services && !Array.isArray(res.data.enabled_services)) {
          const active = (Object.keys(res.data.enabled_services) as GoogleServiceName[]).filter(
            (k) => (res.data!.enabled_services as Record<GoogleServiceName, boolean>)[k]
          );
          if (active.length) setSelectedServices(active);
        }
        if (res.data.has_client_secret && !clientSecret) {
          setClientSecret('__KEEP__');
        }
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to load Google Workspace status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
    const params = new URLSearchParams(window.location.search);
    const oauthState = params.get('google_oauth');
    const reason = params.get('reason');
    if (oauthState === 'connected') {
      toast.success('Google Workspace connected successfully');
    } else if (oauthState === 'error') {
      const msg = `Google OAuth failed: ${reason || 'unknown error'}`;
      setBannerError(msg);
      toast.error(msg);
    }
  }, []);

  const toggleService = (svc: GoogleServiceName) => {
    setSelectedServices((prev) => {
      const exists = prev.includes(svc);
      const next = exists ? prev.filter((item) => item !== svc) : [...prev, svc];
      // Docs and Sheets rely on Drive scopes for file listing/placement
      if ((svc === 'docs' || svc === 'sheets') && !exists && !next.includes('drive')) {
        next.push('drive');
      }
      return next.length > 0 ? next : ['drive'];
    });
  };

  const handleSaveConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingConfig(true);
    setBannerError('');
    try {
      const payload: Record<string, unknown> = {
        redirect_uri: redirectUri.trim(),
        enabled_services: selectedServices,
      };
      if (clientId.trim()) payload.client_id = clientId.trim();
      if (clientSecret && clientSecret !== '__KEEP__') {
        payload.client_secret = clientSecret.trim();
      }
      const res = await apiFetch<ApiEnvelope<GoogleWorkspaceStatus>>('/api/google/config', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (res.ok && res.data) {
        setStatus(res.data);
        setClientId('');
        if (res.data.has_client_secret) setClientSecret('__KEEP__');
        toast.success('Google OAuth configuration saved locally');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save Google config';
      setBannerError(msg);
      toast.error(msg);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleConnect = async () => {
    setConnecting(true);
    setBannerError('');
    try {
      await apiFetch('/api/google/config', {
        method: 'PUT',
        body: JSON.stringify({
          redirect_uri: redirectUri.trim(),
          enabled_services: selectedServices,
          ...(clientId.trim() ? { client_id: clientId.trim() } : {}),
          ...(clientSecret && clientSecret !== '__KEEP__' ? { client_secret: clientSecret.trim() } : {}),
        }),
      });
      const res = await apiFetch<ApiEnvelope<{ authorization_url: string }>>('/api/google/oauth/start', {
        method: 'POST',
        body: JSON.stringify({ services: selectedServices }),
      });
      if (!res.ok || !res.data?.authorization_url) {
        const msg = res.error || 'Could not generate Google OAuth URL.';
        setBannerError(msg);
        toast.error(msg);
        return;
      }
      window.location.href = res.data.authorization_url;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth start failed.';
      setBannerError(msg);
      toast.error(msg);
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setBannerError('');
    setHealthChecks(null);
    const res = await apiFetch<ApiEnvelope<{ disconnected: boolean }>>('/api/google/disconnect', {
      method: 'POST',
    });
    if (res.ok) {
      toast.success('Google Workspace disconnected');
      await loadStatus();
    }
  };

  const handleClearCredentials = async () => {
    const res = await apiFetch<ApiEnvelope<GoogleWorkspaceStatus>>('/api/google/credentials', {
      method: 'DELETE',
    });
    if (res.ok && res.data) {
      setStatus(res.data);
      setClientId('');
      setClientSecret('');
      setHealthChecks(null);
      toast.success('Cleared stored OAuth client credentials');
    }
  };

  const handleCopyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      toast.success('Copied OAuth Redirect URI');
    } catch {
      toast.error('Clipboard unavailable');
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setBannerError('');
    try {
      const res = await apiFetch<ApiEnvelope<{ checks: HealthCheckItem[] }>>('/api/google/test-connection', {
        method: 'POST',
      });
      setHealthChecks(res.data?.checks || []);
      if (res.ok) {
        toast.success('Google Workspace API health check passed');
      } else {
        setBannerError(res.error || 'Connection test reported issues below.');
        toast.error(res.error || 'Some Google Workspace APIs need attention');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Health check request failed.';
      setBannerError(msg);
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  };

  if (loading && !status) {
    return (
      <Panel className="p-5">
        <div className="text-xs text-[var(--text-secondary)]">Loading Google Workspace status...</div>
      </Panel>
    );
  }

  return (
    <Panel className="p-5 space-y-5" data-testid="google-workspace-panel">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Cloud className="w-4 h-4 text-[var(--mandali-gold)]" />
            <span>Google Workspace Integration Suite</span>
            <Badge tone={status?.connected ? 'green' : status?.configured ? 'gold' : 'muted'}>
              {status?.connected
                ? `Connected: ${status.account_email || status.account_name || 'Google Account'}`
                : status?.configured
                ? 'OAuth Configured (Ready to Connect)'
                : 'Optional • Not Configured'}
            </Badge>
          </div>
          <p className="text-xs text-[var(--text-secondary)] max-w-2xl">
            Optional local-first cloud bridge for Docs, Sheets, Drive, Calendar, Gmail drafts, and Google Tasks. Tokens stay locally in SQLite/JSON; no cloud account is mandatory.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleTestConnection}
            disabled={testing || !status?.configured}
            title={status?.configured ? 'Verify live Google API access' : 'Save OAuth Client ID & Secret first (Source: Not Set)'}
            data-testid="gw-test-connection-btn"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
            {testing ? 'Testing APIs...' : 'Test Connection'}
          </Button>
          {status?.connected ? (
            <>
              <Button type="button" variant="gold" size="sm" onClick={handleConnect} disabled={connecting}>
                <Link2 className="w-3.5 h-3.5" /> Reconnect / Update Scopes
              </Button>
              <Button type="button" variant="danger" size="sm" onClick={handleDisconnect}>
                <Unplug className="w-3.5 h-3.5" /> Disconnect Account
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleConnect}
              disabled={connecting || !status?.configured}
              title={status?.configured ? 'Start Google OAuth 2.0 consent flow' : 'Save OAuth Client ID & Secret first'}
              data-testid="gw-connect-btn"
            >
              <Link2 className="w-3.5 h-3.5" />
              {connecting ? 'Redirecting...' : 'Connect Google Account'}
            </Button>
          )}
        </div>
      </div>

      {bannerError && (
        <div className="p-3 rounded-[5px] bg-[var(--mithra-red-soft)] border border-[var(--mithra-red)]/50 text-xs text-[var(--status-danger)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{bannerError}</span>
        </div>
      )}

      {/* Incremental Scope Selection & Per-Service Status */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <FieldLabel>1. Select Services & Incremental OAuth Scopes</FieldLabel>
          <span className="text-[11px] text-[var(--text-muted)]">
            Connect Drive/Docs/Sheets first or enable Calendar/Gmail/Tasks anytime
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {SERVICE_META.map(({ key, label, desc, icon: Icon }) => {
            const checked = selectedServices.includes(key);
            const svcState = status?.services?.[key];
            const scopeGranted = Boolean(svcState?.scope_granted);
            const health = healthChecks?.find((h) => h.service === key);
            return (
              <label
                key={key}
                className={`p-3 rounded-[5px] border cursor-pointer transition-colors flex flex-col gap-2 ${
                  checked
                    ? 'bg-[var(--bg-elevated)] border-[var(--mandali-gold)]/55'
                    : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] opacity-80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleService(key)}
                      className="accent-[var(--mandali-gold)]"
                    />
                    <Icon className="w-4 h-4 text-[var(--mandali-gold)] shrink-0" />
                    <span className="text-xs font-semibold truncate">{label}</span>
                  </div>
                  <Badge tone={health ? (health.ok ? 'green' : 'red') : scopeGranted ? 'green' : checked ? 'gold' : 'muted'}>
                    {health ? (health.ok ? 'Healthy' : 'Needs Check') : scopeGranted ? 'Active' : checked ? 'Selected' : 'Off'}
                  </Badge>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] pl-6">{desc}</div>
              </label>
            );
          })}
        </div>
      </div>

      {/* Live API Health Check Results */}
      {healthChecks && healthChecks.length > 0 && (
        <div className="space-y-2 p-3 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--mandali-gold-ink)]">
            Live Service Diagnostics
          </div>
          <div className="space-y-1.5">
            {healthChecks.map((chk) => (
              <div key={chk.service} className="flex flex-wrap items-center justify-between gap-2 text-xs py-1 border-b border-[var(--border-subtle)] last:border-b-0">
                <div className="flex items-center gap-2">
                  {chk.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-danger)] shrink-0" />
                  )}
                  <span className="font-medium">{chk.label}:</span>
                  <span className="text-[var(--text-secondary)]">{chk.detail}</span>
                </div>
                {!chk.ok && chk.enable_api_url && (
                  <a
                    href={chk.enable_api_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--mandali-gold-ink)] hover:underline"
                  >
                    Enable API <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* OAuth 2.0 Client Credentials (.env or Local Config) */}
      <form onSubmit={handleSaveConfig} className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FieldLabel>2. OAuth 2.0 Client Credentials (.env or Local Config)</FieldLabel>
          <span className="text-[11px] text-[var(--text-muted)]">
            Source: {status?.config_source === 'env' ? 'Environment (.env)' : status?.config_source === 'local_config' ? 'Local Config File' : 'Not Set'}
            {status?.client_id_masked ? ` • ID: ${status.client_id_masked}` : ''}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <FieldLabel>Google Client ID</FieldLabel>
            <Input
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={status?.client_id_masked || 'xxxx.apps.googleusercontent.com'}
            />
          </div>
          <div>
            <FieldLabel>Google Client Secret</FieldLabel>
            <div className="flex gap-1.5">
              <Input
                type={showSecret ? 'text' : 'password'}
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder={status?.has_client_secret ? 'Saved locally (enter new to replace)' : 'GOCSPX-...'}
                className="flex-1"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setShowSecret((v) => !v)}
                title={showSecret ? 'Hide secret' : 'Show secret'}
              >
                {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </Button>
            </div>
          </div>
          <div>
            <FieldLabel>Registered OAuth Redirect URI</FieldLabel>
            <div className="flex gap-1.5">
              <Input
                value={redirectUri}
                onChange={(e) => setRedirectUri(e.target.value)}
                placeholder="http://localhost:8000/api/google/oauth/callback"
                className="flex-1"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handleCopyRedirectUri}
                title="Copy Redirect URI"
                data-testid="copy-redirect-uri-btn"
              >
                <Copy className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Credentials & refresh tokens stay in gitignored local storage.
          </span>
          <div className="flex items-center gap-2">
            {status?.configured && status.config_source === 'local_config' && (
              <Button type="button" size="sm" variant="danger" onClick={handleClearCredentials}>
                <Trash2 className="w-3.5 h-3.5" /> Clear Credentials
              </Button>
            )}
            <Button type="submit" size="sm" variant="gold" disabled={savingConfig}>
              {savingConfig ? 'Saving...' : 'Save OAuth Settings'}
            </Button>
          </div>
        </div>
      </form>

      {/* Collapsible 3-Step Google Cloud Setup Guide */}
      <div className="pt-2 border-t border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setShowSetupGuide((v) => !v)}
          data-testid="toggle-google-setup-guide-btn"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--mandali-gold-ink)] hover:underline cursor-pointer"
        >
          {showSetupGuide ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          3-Step Google Cloud Console Setup Guide (Prevent 403 access_denied)
        </button>

        {showSetupGuide && (
          <div
            className="mt-2.5 p-3.5 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs space-y-2 text-[var(--text-secondary)]"
            data-testid="google-setup-guide-panel"
          >
            <div>
              <strong className="text-[var(--text-primary)]">1. Enable All 6 APIs:</strong>{' '}
              Google Drive API, Google Docs API, Google Sheets API, Google Calendar API, Gmail API, and Google Tasks API.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-[var(--text-primary)]">2. Register Exact Authorized Redirect URI:</strong>
              <code className="px-1.5 py-0.5 rounded bg-black/40 font-mono text-[11px] text-[var(--text-primary)]">
                http://localhost:8000/api/google/oauth/callback
              </code>
              <Button type="button" size="sm" variant="secondary" onClick={handleCopyRedirectUri}>
                <Copy className="w-3 h-3" /> Copy
              </Button>
            </div>
            <div>
              <strong className="text-[var(--text-primary)]">3. Add Yourself under Test Users:</strong>{' '}
              In Google Cloud → <em>OAuth consent screen → Audience / Test users</em>, add your Gmail address to prevent <code>403 access_denied</code> while in Testing mode.
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
};
