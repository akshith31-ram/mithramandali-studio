import React, { useEffect, useState } from 'react';
import { Cloud, Cpu, Film, Palette, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { FontPairingId, GlassMode, PaletteId } from '@/lib/theme';
import { AppSettings, ModuleId, Project, SystemDiagnosticsReport } from '@/lib/types';
import { Badge, SectionHeader } from '@/components/ui/primitives';
import { AnimatedSegmentedTabs } from '@/components/ui/AnimatedSegmentedTabs';
import { ActiveSlateTab } from './ActiveSlateTab';
import { AIEngineTab } from './AIEngineTab';
import { AppearanceEditorTab } from './AppearanceEditorTab';
import { GoogleWorkspacePanel } from './GoogleWorkspacePanel';
import { SystemDiagnosticsTab } from './SystemDiagnosticsTab';

type SettingsTabId = 'appearance' | 'ai' | 'slate' | 'google' | 'system';

interface Props {
  activeProject: Project | null;
  theme: 'dark' | 'light';
  palette: PaletteId;
  fontPairing: FontPairingId;
  glassMode: GlassMode;
  onThemeChange: (t: 'dark' | 'light') => void;
  onPaletteChange: (p: PaletteId) => void;
  onFontPairingChange: (f: FontPairingId) => void;
  onGlassModeChange: (g: GlassMode) => void;
  onProjectUpdated: (p: Project) => void;
  onNavigate?: (m: ModuleId) => void;
}

export const SettingsView: React.FC<Props> = ({
  activeProject,
  theme,
  palette,
  fontPairing,
  glassMode,
  onThemeChange,
  onPaletteChange,
  onFontPairingChange,
  onGlassModeChange,
  onProjectUpdated,
  onNavigate,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('appearance');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [googleBadge, setGoogleBadge] = useState<string>('Not Configured');
  const [ffmpegReady, setFfmpegReady] = useState<boolean | null>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('google_oauth')) {
      setActiveTab('google');
    }
    apiFetch<AppSettings>('/api/settings').then(setSettings).catch(() => {});
    apiFetch<{ ok: boolean; data?: { connected?: boolean; configured?: boolean } }>('/api/google/status')
      .then((res) => {
        if (res.ok && res.data) {
          setGoogleBadge(
            res.data.connected ? 'Connected' : res.data.configured ? 'Configured' : 'Not Configured'
          );
        }
      })
      .catch(() => {});
    apiFetch<SystemDiagnosticsReport>('/api/settings/diagnostics')
      .then((d) => {
        const ff = d.capabilities.find((c) => c.key === 'ffmpeg');
        setFfmpegReady(ff ? ff.ready : null);
      })
      .catch(() => {});
  }, []);

  if (!settings) {
    return <div className="text-sm text-[var(--text-secondary)]">Loading Studio configuration...</div>;
  }

  const aiBadge = settings.ai.enabled && settings.ai.provider !== 'none' ? settings.ai.provider : 'Offline';

  const navItems: Array<{
    id: SettingsTabId;
    label: string;
    icon: React.FC<{ className?: string }>;
    badge?: string;
    tone?: 'green' | 'gold' | 'muted';
  }> = [
    { id: 'appearance', label: 'Appearance & Editor', icon: Palette },
    { id: 'ai', label: 'AI Engine', icon: Cpu, badge: aiBadge, tone: aiBadge === 'Offline' ? 'muted' : 'green' },
    {
      id: 'slate',
      label: 'Active Slate Defaults',
      icon: Film,
      badge: activeProject ? activeProject.aspect_ratio : 'None',
      tone: activeProject ? 'gold' : 'muted',
    },
    {
      id: 'google',
      label: 'Google Workspace',
      icon: Cloud,
      badge: googleBadge,
      tone: googleBadge === 'Connected' ? 'green' : googleBadge === 'Configured' ? 'gold' : 'muted',
    },
    {
      id: 'system',
      label: 'System & Shortcuts',
      icon: ShieldCheck,
      badge: ffmpegReady === null ? undefined : ffmpegReady ? 'FFmpeg Ready' : 'FFmpeg Optional',
      tone: ffmpegReady ? 'green' : 'muted',
    },
  ];

  return (
    <div className="space-y-5" data-testid="settings-control-center">
      <SectionHeader
        eyebrow="Studio Configuration"
        title="Settings & Optional AI Providers"
        subtitle="Tabbed local-first control center for filmmaker palettes, offline typography, AI engines, active slate specs, Google Workspace OAuth, and SQLite diagnostics."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Sub-Tab Navigation Rail (Animated Liquid Glass active pill) */}
        <div className="lg:col-span-3" data-testid="settings-tab-nav">
          <AnimatedSegmentedTabs
            groupId="settings-nav"
            layout="vertical"
            value={activeTab}
            onChange={(next) => setActiveTab(next as SettingsTabId)}
            items={navItems.map((item) => {
              const Icon = item.icon;
              return {
                id: item.id,
                label: item.label,
                icon: <Icon className="w-4 h-4" />,
                badge: item.badge ? (
                  <Badge tone={item.tone || 'muted'} dot={item.tone === 'green'}>
                    {item.badge}
                  </Badge>
                ) : undefined,
                testId: `settings-nav-${item.id}`,
              };
            })}
          />
        </div>

        {/* Active Tab Workspace */}
        <div className="lg:col-span-9 min-w-0">
          {activeTab === 'appearance' && (
            <AppearanceEditorTab
              settings={settings}
              theme={theme}
              palette={palette}
              fontPairing={fontPairing}
              glassMode={glassMode}
              onThemeChange={onThemeChange}
              onPaletteChange={onPaletteChange}
              onFontPairingChange={onFontPairingChange}
              onGlassModeChange={onGlassModeChange}
              onSettingsUpdated={setSettings}
            />
          )}

          {activeTab === 'ai' && (
            <AIEngineTab settings={settings} onSettingsUpdated={setSettings} />
          )}

          {activeTab === 'slate' && (
            <ActiveSlateTab
              activeProject={activeProject}
              onProjectUpdated={onProjectUpdated}
              onNavigate={onNavigate}
            />
          )}

          {activeTab === 'google' && <GoogleWorkspacePanel />}

          {activeTab === 'system' && (
            <SystemDiagnosticsTab
              onSettingsImported={(next) => {
                setSettings(next);
                if (next.palette) onPaletteChange(next.palette as PaletteId);
                if (next.font_pairing) onFontPairingChange(next.font_pairing as FontPairingId);
              }}
              onDiagnosticsLoaded={(d) => {
                const ff = d.capabilities.find((c) => c.key === 'ffmpeg');
                setFfmpegReady(ff ? ff.ready : null);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
