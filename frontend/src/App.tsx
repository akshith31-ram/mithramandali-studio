import React, { Suspense, useEffect, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { Toaster, toast } from 'sonner';
import {
  ArrowLeft,
  Camera,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Download,
  FileText,
  FolderOpen,
  Frame,
  LayoutDashboard,
  Lightbulb,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  Music2,
  Network,
  Palette,
  PanelBottom,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import {
  apiFetch,
  fetchRuntimeHealth,
  getStudioPin,
  readCachedProjects,
  writeCachedProjects,
} from '@/lib/api';
import {
  applyGlassMode,
  applyThemeTokens,
  FontPairingId,
  getSavedGlassMode,
  GlassMode,
  PaletteId,
  STUDIO_PALETTES,
} from '@/lib/theme';
import { AppSettings, ModuleId, Project, SaveState } from '@/lib/types';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { StudioParticleMuse } from '@/components/ui/StudioParticleMuse';
import { StudioAmbientBackdrop } from '@/components/ui/StudioAmbientBackdrop';
import { StudioSplashScreen } from '@/components/ui/StudioSplashScreen';
import { StudioBinderPortal } from '@/components/ui/StudioBinderPortal';
import { LiquidButton, LiquidGlassFilterDefs } from '@/components/ui/LiquidGlassButton';
import { GlobalSmoothCaretOverlay } from '@/components/ui/GlobalSmoothCaretOverlay';
import { StudioPinLock } from '@/components/StudioPinLock';
import { CloudSyncPill } from '@/components/CloudSyncPill';
import { ModuleErrorBoundary } from '@/components/ModuleErrorBoundary';
import { LimelightNav } from '@/components/ui/LimelightNav';
import {
  emitMusePulse,
  emitMuseRipple,
  getModuleMuseState,
  MusePlacement,
  useStudioMuse,
  useStudioMusePlacement,
} from '@/lib/studioMuse';
import { LiquidGlassFilters } from '@/components/LiquidGlassFilters';
import { AutosaveBadge } from '@/components/shared/StudioChrome';
import {
  BootSoundButton,
  ConsoleClock,
  RecActivityDot,
  SlateSpecPill,
} from '@/components/shared/CinemaConsoleHud';
import { playBootSoundOnce } from '@/utils/studioSound';
import { CommandPalette, PaletteQuickActionId } from '@/components/shared/CommandPalette';
import { QUICK_DOCK_SLOTS, StudioQuickDock } from '@/components/shared/StudioQuickDock';
import { ProjectFormModal } from '@/features/projects/ProjectFormModal';
import { DashboardView } from '@/features/dashboard/DashboardView';

const ProjectsView = React.lazy(() => import('@/features/projects/ProjectsView').then((m) => ({ default: m.ProjectsView })));
const StoryLabView = React.lazy(() => import('@/features/story-lab/StoryLabView').then((m) => ({ default: m.StoryLabView })));
const MindStudioView = React.lazy(() => import('@/features/mind-studio/MindStudioView').then((m) => ({ default: m.MindStudioView })));
const BeatBoardView = React.lazy(() => import('@/features/beat-board/BeatBoardView').then((m) => ({ default: m.BeatBoardView })));
const ScreenplayView = React.lazy(() => import('@/features/screenplay/ScreenplayView').then((m) => ({ default: m.ScreenplayView })));
const AudioStudioView = React.lazy(() => import('@/features/audio-studio/AudioStudioView').then((m) => ({ default: m.AudioStudioView })));
const TimelineView = React.lazy(() => import('@/features/timeline/TimelineView').then((m) => ({ default: m.TimelineView })));
const ShotListView = React.lazy(() => import('@/features/shot-list/ShotListView').then((m) => ({ default: m.ShotListView })));
const StoryboardView = React.lazy(() => import('@/features/storyboard/StoryboardView').then((m) => ({ default: m.StoryboardView })));
const ProductionView = React.lazy(() => import('@/features/production/ProductionView').then((m) => ({ default: m.ProductionView })));
const AssetsView = React.lazy(() => import('@/features/assets/AssetsView').then((m) => ({ default: m.AssetsView })));
const AIAssistantView = React.lazy(() => import('@/features/ai-assistant/AIAssistantView').then((m) => ({ default: m.AIAssistantView })));
const ExportCenterView = React.lazy(() => import('@/features/export-center/ExportCenterView').then((m) => ({ default: m.ExportCenterView })));
const SettingsView = React.lazy(() => import('@/features/settings/SettingsView').then((m) => ({ default: m.SettingsView })));

// Global Studio-Level Left Sidebar (zero duplication of project-scoped script modules)
const STUDIO_NAV_ITEMS: Array<{ id: ModuleId; name: string; icon: React.ReactNode }> = [
  { id: 'dashboard', name: 'Library Shelf', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'ai-assistant', name: 'AI Assistant', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'settings', name: 'Settings', icon: <SettingsIcon className="w-4 h-4" /> },
];

// Project chapter tabs for TOP LimelightNav "Drop of Ink" glass dock (11 active project modules only)
const PROJECT_CHAPTER_TABS: Array<{
  id: ModuleId;
  name: string;
  accentColor: string;
  icon: React.ReactElement<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'story-lab', name: 'Story Lab', accentColor: '#D4AF37', icon: <Lightbulb className="w-3.5 h-3.5" /> },
  { id: 'mind-maps', name: 'Mind Studio', accentColor: '#C084FC', icon: <Network className="w-3.5 h-3.5" /> },
  { id: 'beat-board', name: 'Beat Board', accentColor: '#F59E0B', icon: <Clapperboard className="w-3.5 h-3.5" /> },
  { id: 'screenplay', name: 'Screenplay', accentColor: '#E2E8F0', icon: <FileText className="w-3.5 h-3.5" /> },
  { id: 'audio-studio', name: 'Audio', accentColor: '#2DD4BF', icon: <Music2 className="w-3.5 h-3.5" /> },
  { id: 'timeline', name: 'Timeline', accentColor: '#38BDF8', icon: <Clock className="w-3.5 h-3.5" /> },
  { id: 'shot-list', name: 'Shot List', accentColor: '#FB923C', icon: <Camera className="w-3.5 h-3.5" /> },
  { id: 'storyboard', name: 'Storyboard', accentColor: '#A78BFA', icon: <Frame className="w-3.5 h-3.5" /> },
  { id: 'production', name: 'Production', accentColor: '#34D399', icon: <CheckSquare className="w-3.5 h-3.5" /> },
  { id: 'assets', name: 'Assets', accentColor: '#F472B6', icon: <FolderOpen className="w-3.5 h-3.5" /> },
  { id: 'export-center', name: 'Export', accentColor: '#E11D48', icon: <Download className="w-3.5 h-3.5" /> },
];

const PROJECT_SCOPED_MODULES = new Set<ModuleId>([
  ...PROJECT_CHAPTER_TABS.map((t) => t.id),
  'projects',
]);

export const App: React.FC = () => {
  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [projects, setProjects] = useState<Project[]>(() => readCachedProjects<Project>());
  const [activeProject, setActiveProject] = useState<Project | null>(() => {
    const cached = readCachedProjects<Project>();
    if (cached.length === 0) return null;
    try {
      const savedId = localStorage.getItem('mm_active_project_id');
      return cached.find((p) => p.id === savedId) || cached[0] || null;
    } catch {
      return cached[0] || null;
    }
  });
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 960 : false
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [pinLocked, setPinLocked] = useState(false);
  const [cloudWakeState, setCloudWakeState] = useState<'ok' | 'waking'>('ok');
  const [retryingWake, setRetryingWake] = useState(false);

  useEffect(() => {
    const onPinReq = () => setPinLocked(true);
    window.addEventListener('mm:pin-required', onPinReq);
    return () => window.removeEventListener('mm:pin-required', onPinReq);
  }, []);
  const [searchOpen, setSearchOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [binderQuickOpen, setBinderQuickOpen] = useState(false);
  const [pinNoteFocusSeq, setPinNoteFocusSeq] = useState(0);
  const [paletteMenuOpen, setPaletteMenuOpen] = useState(false);
  const [palette, setPalette] = useState<PaletteId>(() => {
    try {
      return (localStorage.getItem('mm_palette') as PaletteId) || 'mithra-obsidian';
    } catch {
      return 'mithra-obsidian';
    }
  });
  const [fontPairing, setFontPairing] = useState<FontPairingId>(() => {
    try {
      return (localStorage.getItem('mm_fonts') as FontPairingId) || 'editorial-cinema';
    } catch {
      return 'editorial-cinema';
    }
  });
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    palette === 'archival-paper' ? 'light' : 'dark'
  );
  const [glassMode, setGlassMode] = useState<GlassMode>(() => getSavedGlassMode());
  const [quickDockEnabled, setQuickDockEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('mm_quick_dock_enabled');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const [bootReady, setBootReady] = useState(false);
  const [bootStatus, setBootStatus] = useState('Initializing studio workspace…');

  const [musePlacement, setMusePlacement] = useStudioMusePlacement();
  const studioMuseEnabled = musePlacement !== 'off';
  const lastActiveMusePlacementRef = React.useRef<Exclude<MusePlacement, 'off'>>(
    musePlacement === 'sidebar' ? 'sidebar' : 'ambient-bg'
  );
  useEffect(() => {
    if (musePlacement !== 'off') lastActiveMusePlacementRef.current = musePlacement;
  }, [musePlacement]);
  const baseMuse = React.useMemo(() => getModuleMuseState(activeModule), [activeModule]);
  const liveMuse = useStudioMuse(baseMuse.state, baseMuse.label);

  const toggleQuickDock = (next?: boolean) => {
    setQuickDockEnabled((prev) => {
      const value = typeof next === 'boolean' ? next : !prev;
      try {
        localStorage.setItem('mm_quick_dock_enabled', String(value));
      } catch {
        // ignore storage errors
      }
      return value;
    });
  };

  const shortcutByModule = React.useMemo(() => {
    const map = new Map<ModuleId, string>();
    for (const slot of QUICK_DOCK_SLOTS) map.set(slot.id, slot.shortcut);
    return map;
  }, []);

  const loadProjects = async (preferredId?: string | null) => {
    const list = await apiFetch<Project[]>('/api/projects?archived=active');
    setProjects(list);
    writeCachedProjects(list);
    setCloudWakeState('ok');
    const savedId = preferredId || localStorage.getItem('mm_active_project_id');
    const chosen = list.find((p) => p.id === savedId) || list[0] || null;
    setActiveProject(chosen);
    if (chosen) localStorage.setItem('mm_active_project_id', chosen.id);
  };

  const retryCloudLoad = React.useCallback(async () => {
    setRetryingWake(true);
    try {
      const health = await fetchRuntimeHealth(true);
      if (health.pin_required && !getStudioPin()) {
        setPinLocked(true);
        return;
      }
      await loadProjects();
      setBootStatus('Local SQLite ready');
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && (err as { status?: number }).status === 401) {
        setPinLocked(true);
        return;
      }
      setCloudWakeState('waking');
    } finally {
      setRetryingWake(false);
    }
  }, []);

  useEffect(() => {
    if (cloudWakeState !== 'waking' || pinLocked) return;
    const timer = window.setInterval(() => {
      void retryCloudLoad();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [cloudWakeState, pinLocked, retryCloudLoad]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('google_oauth')) {
      setActiveModule('settings');
    }
    let settled = 0;
    const markSettled = (hasSqlOk?: boolean) => {
      settled += 1;
      if (hasSqlOk) setBootStatus('Local SQLite ready');
      if (settled >= 2) {
        setBootStatus('Local SQLite ready');
        setBootReady(true);
      }
    };
    fetchRuntimeHealth(true)
      .then((health) => {
        if (health.pin_required && !getStudioPin()) {
          setPinLocked(true);
        }
      })
      .catch(() => {});
    loadProjects()
      .then(() => markSettled(true))
      .catch((err) => {
        if (err && typeof err === 'object' && 'status' in err && (err as { status?: number }).status === 401) {
          setPinLocked(true);
        } else {
          setCloudWakeState('waking');
        }
        markSettled(false);
      });
    apiFetch<AppSettings>('/api/settings')
      .then((cfg) => {
        const pal = (cfg.palette as PaletteId) || (cfg.theme === 'light' ? 'archival-paper' : 'mithra-obsidian');
        const fp = (cfg.font_pairing as FontPairingId) || 'editorial-cinema';
        setPalette(pal);
        setFontPairing(fp);
        setTheme(applyThemeTokens(pal, fp));
        markSettled(true);
      })
      .catch(() => markSettled(false));
    apiFetch<{ warning?: string | null; notice?: string | null }>('/api/backup/status')
      .then((bk) => {
        if (bk?.warning) toast.warning(bk.warning);
        else if (bk?.notice) toast.info(bk.notice);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setTheme(applyThemeTokens(palette, fontPairing));
  }, [palette, fontPairing]);

  useEffect(() => {
    applyGlassMode(glassMode);
  }, [glassMode]);

  useEffect(() => {
    return playBootSoundOnce();
  }, []);

  // Route real SQLite save activity events to subtle golden Muse ripple
  useEffect(() => {
    const onSave = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      if (detail?.active === false) {
        emitMuseRipple(0.85);
      }
    };
    window.addEventListener('studio:save-activity', onSave);
    return () => window.removeEventListener('studio:save-activity', onSave);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setZenMode((z) => !z);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
          return;
        }
        const slot = QUICK_DOCK_SLOTS.find((s) => s.shortcut === e.key);
        if (slot) {
          e.preventDefault();
          setActiveModule(slot.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handlePaletteQuickAction = async (action: PaletteQuickActionId) => {
    if (action === 'new-project') {
      setNewProjectOpen(true);
      return;
    }
    if (!activeProject) {
      toast.info('Select or create a project slate first.');
      setActiveModule('projects');
      return;
    }
    if (action === 'new-scene') {
      try {
        const sc = await apiFetch<{ scene_number: number; slugline: string }>(
          `/api/projects/${activeProject.id}/scenes`,
          {
            method: 'POST',
            body: JSON.stringify({
              slugline: 'INT. NEW LOCATION - DAY',
              int_ext: 'INT.',
              location_text: 'NEW LOCATION',
              time_of_day: 'DAY',
              act_label: 'Act 1',
            }),
          }
        );
        toast.success(`Created Scene ${sc.scene_number}: ${sc.slugline}`);
        setActiveModule('screenplay');
      } catch {
        toast.error('Could not create scene.');
      }
      return;
    }
    if (action === 'add-task') {
      setActiveModule('production');
      toast.info('Ready to add task in Production Manager.');
      return;
    }
    if (action === 'pin-note') {
      setActiveModule('dashboard');
      setPinNoteFocusSeq((n) => n + 1);
      return;
    }
    if (action === 'init-drive') {
      try {
        const res = await apiFetch<{ ok: boolean; error?: string }>(
          `/api/google/projects/${activeProject.id}/drive/init`,
          { method: 'POST' }
        );
        if (!res.ok) {
          toast.error(res.error || 'Connect Google Workspace in Settings first.');
          return;
        }
        toast.success('Initialized Google Drive workspace folders.');
        setActiveModule('dashboard');
      } catch {
        toast.error('Connect Google Workspace in Settings -> Google Workspace first.');
      }
    }
  };

  const selectProject = async (proj: Project, goTo?: ModuleId) => {
    const fresh = await apiFetch<Project>(`/api/projects/${proj.id}`);
    setActiveProject(fresh);
    localStorage.setItem('mm_active_project_id', fresh.id);
    emitMusePulse();
    if (goTo) setActiveModule(goTo);
  };

  const changePalette = async (nextPalette: PaletteId) => {
    setPalette(nextPalette);
    const mode = applyThemeTokens(nextPalette, fontPairing);
    setTheme(mode);
    setPaletteMenuOpen(false);
    const spec = STUDIO_PALETTES.find((p) => p.id === nextPalette);
    if (spec) toast.success(`Palette: ${spec.name}`);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ theme: mode, palette: nextPalette }),
      });
    } catch {
      // ignore offline error
    }
  };

  const toggleTheme = async (nextTheme?: 'dark' | 'light') => {
    const target = nextTheme || (theme === 'dark' ? 'light' : 'dark');
    const nextPal: PaletteId =
      target === 'light'
        ? 'archival-paper'
        : palette === 'archival-paper'
        ? 'mithra-obsidian'
        : palette;
    await changePalette(nextPal);
  };

  const changeFontPairing = async (nextFp: FontPairingId) => {
    setFontPairing(nextFp);
    applyThemeTokens(palette, nextFp);
    toast.success('Updated studio typography');
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ font_pairing: nextFp }),
      });
    } catch {
      // ignore
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative h-screen w-screen overflow-hidden flex bg-[var(--bg-stage-base)] text-[var(--text-primary)] p-3 gap-3">
        <StudioSplashScreen ready={bootReady} statusText={bootStatus} theme={theme} />
        <LiquidGlassFilterDefs />
        <GlobalSmoothCaretOverlay />
        {pinLocked && (
          <StudioPinLock
            onUnlocked={() => {
              setPinLocked(false);
              window.location.reload();
            }}
          />
        )}
        <LiquidGlassFilters />
        <Toaster position="bottom-right" theme={theme} richColors />

        {/* Calm Cinema Tonal Backdrop (backgroundExtensionEffect behind floating sidebar) */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none fixed inset-0 z-0"
          style={{ background: 'var(--lg-stage-gradient)' }}
        />

        {/* Non-destructive Ambient WebGL Particle Muse Backdrop (max 1 active WebGL canvas) */}
        {musePlacement === 'ambient-bg' && (
          <StudioAmbientBackdrop
            activeModule={activeModule}
            zenMode={zenMode}
            state={liveMuse.state}
            haloStyle={liveMuse.haloStyle}
            level={liveMuse.level}
            pulseSeq={liveMuse.pulseSeq}
            rippleEvent={liveMuse.rippleEvent}
          />
        )}

        {/* Clean Centered Brand Watermark (50% strength on Dashboard only, hidden on workspace views) */}
        {activeModule === 'dashboard' && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none fixed inset-0 flex items-center justify-center z-[1]"
            style={{
              paddingLeft: zenMode ? '0px' : sidebarCollapsed ? '5rem' : '16.5rem',
              paddingTop: zenMode ? '0px' : '4rem',
            }}
          >
            <img
              src="/brand_logo.png"
              alt=""
              draggable={false}
              className="object-contain transition-opacity duration-300"
              style={{
                width: 'clamp(320px, 44vw, 620px)',
                height: 'auto',
                opacity: 'calc(var(--lg-watermark-opacity) * 0.5)' as unknown as number,
              }}
            />
          </div>
        )}

        {/* Ultra-lightweight static 35mm Film Grain (zero JS loops) */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none fixed inset-0 z-[2]"
          style={{
            opacity: 0.022,
            mixBlendMode: 'overlay',
            backgroundImage:
              "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")",
          }}
        />

        {/* Mobile Drawer Backdrop */}
        {mobileNavOpen && (
          <div
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
            className="md:hidden fixed inset-0 z-40 bg-black/65 backdrop-blur-[2px]"
          />
        )}

        {/* Floating Detached Liquid Glass Sidebar (slide-over drawer on < md, static rail on md+) */}
        {!zenMode && (
        <aside
          className={`shrink-0 h-full lg-sidebar flex flex-col justify-between transition-transform md:transition-all duration-200 overflow-hidden fixed md:relative inset-y-0 left-0 z-50 md:z-30 ${
            mobileNavOpen ? 'translate-x-0 w-[256px]' : '-translate-x-full md:translate-x-0'
          } ${sidebarCollapsed ? 'md:w-[68px]' : 'md:w-[244px]'}`}
        >
          <div className="flex flex-col min-h-0 flex-1">
            <div className="h-16 px-3.5 border-b border-[var(--lg-border)] flex items-center justify-between gap-2 shrink-0">
              {sidebarCollapsed ? (
                <img
                  src="/brand_logo.png"
                  alt="MITHRAMANDALI STUDIO"
                  className="w-8 h-8 object-contain shrink-0 mx-auto"
                  draggable={false}
                />
              ) : (
                <div className="min-w-0 flex-1 flex items-center">
                  <img
                    src="/brand_logo.png"
                    alt="MITHRAMANDALI STUDIO"
                    className="h-10 w-auto max-w-[168px] object-contain"
                    draggable={false}
                  />
                </div>
              )}
              {!sidebarCollapsed && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    aria-label="Close navigation menu"
                    className="md:hidden studio-icon-btn p-1.5 rounded-full hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <StudioTooltip label="Collapse sidebar" side="right">
                    <button
                      type="button"
                      onClick={() => setSidebarCollapsed(true)}
                      aria-label="Toggle navigation sidebar"
                      className="hidden md:inline-flex studio-icon-btn p-1.5 rounded-full hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </StudioTooltip>
                </div>
              )}
            </div>
            {sidebarCollapsed && (
              <div className="px-2 pt-2 flex justify-center">
                <StudioTooltip label="Expand sidebar" side="right">
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed(false)}
                    aria-label="Expand navigation sidebar"
                    className="studio-icon-btn p-1.5 rounded-full hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </StudioTooltip>
              </div>
            )}

            <nav className="flex-1 overflow-y-auto py-4 px-2 space-y-4">
              <div className="space-y-1">
                {!sidebarCollapsed && (
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                    Studio
                  </div>
                )}
                {STUDIO_NAV_ITEMS.map((item) => {
                  const active = activeModule === item.id;
                  const shortcut = shortcutByModule.get(item.id);
                  const navBtn = (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveModule(item.id)}
                      data-testid={`studio-nav-${item.id}`}
                      className={`group/nav relative w-full flex items-center gap-2.5 px-3 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--lg-nav-active-bg)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="active-nav-liquid"
                          transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                          className="absolute inset-0 rounded-full bg-[var(--lg-nav-active-bg)] border border-[var(--lg-border)] shadow-[inset_0_1px_0_0_var(--lg-rim-top)] -z-10"
                        />
                      )}
                      <span className={`studio-icon-hover shrink-0 ${active ? 'text-[var(--mandali-gold)]' : ''}`}>
                        {item.icon}
                      </span>
                      {!sidebarCollapsed && <span className="truncate flex-1 text-left">{item.name}</span>}
                      {!sidebarCollapsed && shortcut && (
                        <kbd
                          className={`text-[9px] font-mono-time px-1 py-0 rounded shrink-0 transition-opacity ${
                            active
                              ? 'text-[var(--mandali-gold-ink)] opacity-90'
                              : 'text-[var(--text-muted)] opacity-0 group-hover/nav:opacity-75'
                          }`}
                        >
                          ^{shortcut}
                        </kbd>
                      )}
                    </button>
                  );
                  return sidebarCollapsed ? (
                    <StudioTooltip
                      key={item.id}
                      label={shortcut ? `${item.name} (Ctrl+${shortcut})` : item.name}
                      side="right"
                    >
                      {navBtn}
                    </StudioTooltip>
                  ) : (
                    navBtn
                  );
                })}
              </div>

              {/* Quick + New Script Action */}
              <div className="pt-2 border-t border-[var(--lg-border)]/60 space-y-2 px-1">
                {sidebarCollapsed ? (
                  <StudioTooltip label="New Script" side="right">
                    <button
                      type="button"
                      onClick={() => setNewProjectOpen(true)}
                      aria-label="New Script"
                      className="w-full h-9 rounded-full border border-[var(--mandali-gold)]/40 bg-[var(--mandali-gold-soft)]/50 hover:bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </StudioTooltip>
                ) : (
                  <LiquidButton
                    size="sm"
                    variant="outline"
                    onClick={() => setNewProjectOpen(true)}
                    data-testid="sidebar-new-script-btn"
                    className="w-full"
                  >
                    <Plus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                    <span>New Script</span>
                  </LiquidButton>
                )}

                {/* Active Project Indicator Pill (click to re-open its binder) */}
                {activeProject &&
                  (sidebarCollapsed ? (
                    <StudioTooltip label={`Open Binder: ${activeProject.title}`} side="right">
                      <button
                        type="button"
                        onClick={() => setBinderQuickOpen(true)}
                        aria-label={`Open ${activeProject.title} binder`}
                        className="w-full h-9 rounded-full border border-[var(--lg-border)] bg-[var(--lg-input-bg)] flex items-center justify-center cursor-pointer hover:border-[var(--mandali-gold)]"
                      >
                        <span className="w-2 h-2 rounded-full bg-[var(--mandali-gold)]" />
                      </button>
                    </StudioTooltip>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBinderQuickOpen(true)}
                      data-testid="sidebar-active-binder-pill"
                      className="w-full px-3 py-2 rounded-[14px] border border-[var(--lg-border)] bg-[var(--lg-input-bg)]/80 hover:border-[var(--mandali-gold)] text-left cursor-pointer transition-colors space-y-0.5"
                    >
                      <div className="flex items-center gap-1.5 text-[9px] font-mono-time uppercase tracking-[0.14em] text-[var(--mandali-gold-ink)]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--mandali-gold)] shrink-0" />
                        <span>Active Binder</span>
                      </div>
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate font-telugu">
                        {activeProject.title}
                      </div>
                    </button>
                  ))}
              </div>
            </nav>
          </div>

          {/* Strict Max-1-Active-WebGL-Canvas Rule: sidebar mini-pod renders only in 'sidebar' mode and yields to AI Assistant stage & Zen Mode */}
          {musePlacement === 'sidebar' && !zenMode && (
            sidebarCollapsed ? (
              <div className="px-2 pb-2 flex justify-center">
                <StudioTooltip label={`Studio Muse: ${liveMuse.label || baseMuse.label}`} side="right">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      liveMuse.state === 'error'
                        ? 'bg-[var(--status-danger)]'
                        : liveMuse.state === 'asleep'
                          ? 'bg-[var(--text-muted)]'
                          : 'bg-[var(--mandali-gold)] animate-pulse'
                    }`}
                  />
                </StudioTooltip>
              </div>
            ) : activeModule !== 'ai-assistant' ? (
              <div className="px-2.5 pb-2.5 shrink-0">
                <StudioParticleMuse
                  variant="mini"
                  state={liveMuse.state}
                  haloStyle={liveMuse.haloStyle}
                  level={liveMuse.level}
                  pulseSeq={liveMuse.pulseSeq}
                  rippleEvent={liveMuse.rippleEvent}
                  label={liveMuse.label}
                />
              </div>
            ) : (
              <div className="px-3 pb-2 shrink-0">
                <div className="px-2.5 py-1.5 rounded-full border border-[var(--lg-border)] bg-[var(--lg-input-bg)] flex items-center justify-center gap-1.5 text-[9px] font-mono-time uppercase tracking-[0.12em] text-[var(--mandali-gold-ink)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--mandali-gold)]" aria-hidden="true" />
                  <span>Muse Active on Stage</span>
                </div>
              </div>
            )
          )}

          {!sidebarCollapsed && (
            <div className="p-3.5 border-t border-[var(--lg-border)] text-[10px] text-[var(--text-muted)]">
              <div className="font-mono-time text-[var(--text-secondary)]">LOCAL-FIRST • SQLITE WAL</div>
              <div>Liquid Glass • Offline Fonts</div>
            </div>
          )}
        </aside>
        )}

        {/* Main Content Column (Edge-to-Edge Content Scrolls Underneath Separated Floating Capsules) */}
        <div className="relative flex-1 flex flex-col min-w-0 h-full overflow-hidden z-10">
          {/* Progressive Soft Scroll Edge Blur Strip (scrollEdgeEffectStyle .soft) */}
          {!zenMode && <div aria-hidden="true" className="lg-scroll-edge-top" />}

          {zenMode && (
            <StudioTooltip label="Exit Zen Mode (Ctrl+Shift+F)" side="left">
              <button
                type="button"
                onClick={() => setZenMode(false)}
                className="fixed top-4 right-4 z-50 h-8 px-3.5 rounded-full lg-modal text-[11px] font-mono-time text-[var(--text-secondary)] opacity-45 hover:opacity-100 transition-opacity flex items-center gap-1.5 cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                <span>Zen Mode • Ctrl+Shift+F</span>
              </button>
            </StudioTooltip>
          )}

          {!zenMode && (
          <header className="relative md:absolute md:top-0 md:left-0 md:right-0 z-30 flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2 md:gap-2.5 px-1 pt-0.5 pb-1.5 md:py-0.5 shrink-0 pointer-events-auto md:pointer-events-none">
            {/* Row 1 on mobile: Hamburger + Active Slate Selector (leading) */}
            <div className="pointer-events-auto flex items-center gap-2 w-full md:w-auto min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                data-testid="mobile-nav-hamburger"
                className="md:hidden shrink-0 h-10 w-10 rounded-full border border-[var(--lg-border)] bg-[var(--lg-sidebar-bg)] backdrop-blur-md flex items-center justify-center text-[var(--text-primary)] shadow-lg cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="lg-toolbar-capsule h-10 pl-3.5 pr-1.5 flex items-center gap-2 flex-1 md:flex-none min-w-0 md:max-w-xs">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)] hidden lg:inline shrink-0">
                  Slate
                </span>
                <select
                  aria-label="Active Project Slate"
                  className="h-7 w-full min-w-[110px] md:min-w-[130px] max-w-[220px] bg-transparent text-xs font-medium text-[var(--text-primary)] truncate focus:outline-none cursor-pointer pr-1"
                  value={activeProject?.id || ''}
                  onChange={(e) => {
                    const found = projects.find((p) => p.id === e.target.value);
                    if (found) selectProject(found);
                  }}
                >
                  {projects.length === 0 ? (
                    <option value="">{cloudWakeState === 'waking' ? 'Waking Cloud Studio…' : 'No active projects'}</option>
                  ) : (
                    projects.map((p) => (
                      <option
                        key={p.id}
                        value={p.id}
                        className={theme === 'light' ? 'bg-[#faf7f0] text-[#17181c]' : 'bg-[var(--bg-surface)] text-[#f5f3ef]'}
                      >
                        {p.title} ({p.project_type})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {/* Flexible Spacer + Right Capsule Groups (dedicated non-overlapping scrollable row on < md) */}
            <div className="pointer-events-auto flex items-center gap-2 md:gap-2.5 w-full md:w-auto overflow-x-auto no-scrollbar md:overflow-visible shrink-0 flex-nowrap md:flex-wrap pb-0.5 md:pb-0">
              {/* Capsule Group 2: Command / Search */}
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="lg-toolbar-capsule h-10 px-3.5 flex items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap cursor-pointer transition-colors active:scale-[0.97]"
              >
                <Search className="w-3.5 h-3.5 text-[var(--mandali-gold)] shrink-0" />
                <span className="hidden md:inline">Search...</span>
                <kbd className="text-[10px] font-mono-time px-1.5 py-0.5 rounded-full bg-white/10 hidden sm:inline">
                  Ctrl+K
                </kbd>
              </button>

              {/* Capsule Group 3: Monospace Telemetry (borderless inline cluster) */}
              <div className="lg-toolbar-capsule h-10 px-3.5 hidden sm:flex items-center gap-2.5">
                <AutosaveBadge state={saveState} inline />
                <CloudSyncPill />
                <span className="w-px h-3.5 bg-[var(--lg-border)] hidden lg:inline-block" aria-hidden="true" />
                <SlateSpecPill project={activeProject} />
                <span className="w-px h-3.5 bg-[var(--lg-border)]" aria-hidden="true" />
                <RecActivityDot />
                <span className="w-px h-3.5 bg-[var(--lg-border)] hidden xl:inline-block" aria-hidden="true" />
                <ConsoleClock />
              </div>

              {/* Capsule Group 4: Icon-Only Actions (strictly icon-only circular cluster) */}
              <div className="lg-toolbar-capsule h-10 px-1.5 flex items-center gap-0.5">
                <BootSoundButton />

                <StudioTooltip label={studioMuseEnabled ? 'Hide Studio Muse' : 'Show Studio Muse'}>
                  <button
                    type="button"
                    onClick={() =>
                      setMusePlacement(
                        studioMuseEnabled ? 'off' : lastActiveMusePlacementRef.current
                      )
                    }
                    aria-label={studioMuseEnabled ? 'Disable Studio Particle Muse' : 'Enable Studio Particle Muse'}
                    aria-pressed={studioMuseEnabled}
                    className={`studio-icon-btn h-7 w-7 shrink-0 rounded-full hover:bg-[var(--lg-chrome-hover)] flex items-center justify-center cursor-pointer transition-colors active:scale-[0.94] ${
                      studioMuseEnabled ? 'text-[var(--mandali-gold)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                  </button>
                </StudioTooltip>

                <StudioTooltip label={quickDockEnabled ? 'Hide Quick Dock' : 'Show Quick Dock'}>
                  <button
                    type="button"
                    onClick={() => toggleQuickDock()}
                    aria-label={quickDockEnabled ? 'Hide Quick-Switch Dock' : 'Show Quick-Switch Dock'}
                    aria-pressed={quickDockEnabled}
                    className={`studio-icon-btn h-7 w-7 shrink-0 rounded-full hover:bg-[var(--lg-chrome-hover)] flex items-center justify-center cursor-pointer transition-colors active:scale-[0.94] ${
                      quickDockEnabled ? 'text-[var(--mandali-gold)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <PanelBottom className="w-3.5 h-3.5" />
                  </button>
                </StudioTooltip>

                <StudioTooltip label="Zen Mode (Ctrl+Shift+F)">
                  <button
                    type="button"
                    onClick={() => setZenMode(true)}
                    aria-label="Enter Director's Zen Mode"
                    className="studio-icon-btn h-7 w-7 shrink-0 rounded-full hover:bg-[var(--lg-chrome-hover)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors active:scale-[0.94]"
                  >
                    <Maximize2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                  </button>
                </StudioTooltip>

                <div className="relative">
                  <StudioTooltip label="Studio Palette">
                    <button
                      type="button"
                      onClick={() => setPaletteMenuOpen((v) => !v)}
                      aria-label="Choose studio color palette"
                      className="studio-icon-btn h-7 w-7 shrink-0 rounded-full hover:bg-[var(--lg-chrome-hover)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors active:scale-[0.94]"
                    >
                      <Palette className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                    </button>
                  </StudioTooltip>
                  {paletteMenuOpen && (
                    <div className="absolute right-0 mt-3 w-64 lg-modal p-2 space-y-1 z-50">
                      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Studio Color Palettes
                      </div>
                      {STUDIO_PALETTES.map((pal) => (
                        <button
                          key={pal.id}
                          type="button"
                          onClick={() => changePalette(pal.id)}
                          className={`w-full px-2.5 py-1.5 rounded-[12px] text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                            palette === pal.id
                              ? 'bg-[var(--lg-nav-active-bg)] text-[var(--text-primary)]'
                              : 'hover:bg-[var(--lg-nav-active-bg)]/60 text-[var(--text-secondary)]'
                          }`}
                        >
                          <span className="truncate font-medium">{pal.name}</span>
                          <div className="flex gap-0.5 shrink-0">
                            {pal.swatches.map((hex) => (
                              <span key={hex} className="w-2.5 h-2.5 rounded-full border border-white/20" style={{ backgroundColor: hex }} />
                            ))}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <StudioTooltip label={theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}>
                  <button
                    type="button"
                    onClick={() => toggleTheme()}
                    aria-label="Toggle dark/light theme"
                    className="studio-icon-btn h-7 w-7 shrink-0 rounded-full hover:bg-[var(--lg-chrome-hover)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors active:scale-[0.94]"
                  >
                    {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> : <Moon className="w-3.5 h-3.5" />}
                  </button>
                </StudioTooltip>
              </div>
            </div>
          </header>
          )}

          {/* TOP LimelightNav "Drop of Ink" Glass Dock (11 active project modules only) */}
          {!zenMode && PROJECT_SCOPED_MODULES.has(activeModule) && activeModule !== 'projects' && (
            <div className="relative z-30 mt-0 md:mt-[56px] pt-2 pb-2 px-3 flex justify-center shrink-0">
              <div className="max-w-full overflow-x-auto no-scrollbar pb-1">
                <LimelightNav
                  activeIndex={Math.max(
                    0,
                    PROJECT_CHAPTER_TABS.findIndex((t) => t.id === activeModule)
                  )}
                  onTabChange={(idx) => {
                    const target = PROJECT_CHAPTER_TABS[idx];
                    if (target) setActiveModule(target.id);
                  }}
                  leftSlot={
                    <button
                      type="button"
                      onClick={() => setActiveModule('dashboard')}
                      data-testid="limelight-back-library"
                      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/8 cursor-pointer transition-colors"
                    >
                      <ArrowLeft className="w-3.5 h-3.5 text-[#D4AF37]" />
                      <span className="hidden sm:inline">Library</span>
                    </button>
                  }
                  items={PROJECT_CHAPTER_TABS.map((tab) => ({
                    id: tab.id,
                    label: tab.name,
                    accentColor: tab.accentColor,
                    icon: tab.icon,
                  }))}
                />
              </div>
            </div>
          )}

          {/* Edge-to-Edge Scrollable Viewport (stable scrollbar gutter prevents horizontal header jitter) */}
          <main
            style={{ scrollbarGutter: 'stable' }}
            className={`relative z-10 flex-1 overflow-y-auto px-2 lg:px-4 ${
              zenMode
                ? 'pt-4 pb-6'
                : PROJECT_SCOPED_MODULES.has(activeModule) && activeModule !== 'projects'
                  ? 'pt-2 pb-6'
                  : quickDockEnabled
                    ? 'pt-2 md:pt-[58px] pb-20'
                    : 'pt-2 md:pt-[58px] pb-6'
            }`}
          >
            {cloudWakeState === 'waking' && activeModule !== 'dashboard' && (
              projects.length > 0 ? (
                <div
                  data-testid="cloud-reconnecting-pill"
                  className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/30 bg-[#12141A]/85 px-3 py-1 text-[11px] text-[#D4AF37] backdrop-blur-sm"
                >
                  <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                  <span>Reconnecting… showing cached studio data</span>
                </div>
              ) : (
                <div
                  data-testid="cloud-wakeup-banner"
                  className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/35 bg-[#12141A]/90 px-4 py-2.5 text-xs text-[#F5F2EB] shadow-lg backdrop-blur-md"
                >
                  <div className="flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 text-[#D4AF37] animate-spin shrink-0" />
                    <span>Waking up Cloud Studio… Connecting to backend (~30–60s on free tier).</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void retryCloudLoad()}
                    disabled={retryingWake}
                    className="rounded-full border border-[#D4AF37]/45 bg-[#D4AF37]/15 px-3 py-1 text-[11px] font-medium text-[#D4AF37] hover:bg-[#D4AF37]/25 disabled:opacity-50 cursor-pointer"
                  >
                    {retryingWake ? 'Checking…' : 'Retry'}
                  </button>
                </div>
              )
            )}
            <motion.div
              key={activeModule}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
            >
              {activeModule === 'dashboard' && (
                <DashboardView
                  activeProject={activeProject}
                  onSelectProject={(p, mod) => selectProject(p, mod)}
                  onNavigate={setActiveModule}
                  onProjectsChanged={() => loadProjects(activeProject?.id)}
                  onOpenCommandPalette={() => setSearchOpen(true)}
                  pinNoteFocusSeq={pinNoteFocusSeq}
                  cloudWaking={cloudWakeState === 'waking'}
                  onRetryWakeup={() => void retryCloudLoad()}
                />
              )}
              <ModuleErrorBoundary moduleKey={activeModule}>
              <Suspense fallback={null}>
              {activeModule === 'projects' && (
                <ProjectsView
                  activeProjectId={activeProject?.id || null}
                  onSelectProject={(p, mod) => selectProject(p, mod)}
                  onProjectsChanged={() => loadProjects(activeProject?.id)}
                />
              )}
              {activeModule === 'story-lab' && (
                <StoryLabView
                  project={activeProject}
                  onSaveState={setSaveState}
                  onProjectCreated={(p) => {
                    loadProjects(p.id);
                    setActiveProject(p);
                  }}
                  onGoProjects={() => setActiveModule('projects')}
                  onNavigate={(m) => setActiveModule(m)}
                />
              )}
              {activeModule === 'mind-maps' && (
                <MindStudioView
                  project={activeProject}
                  theme={theme}
                  onSaveState={setSaveState}
                  onGoProjects={() => setActiveModule('projects')}
                  onNavigate={setActiveModule}
                />
              )}
              {activeModule === 'beat-board' && (
                <BeatBoardView
                  project={activeProject}
                  onNavigate={setActiveModule}
                  onGoProjects={() => setActiveModule('projects')}
                />
              )}
              {activeModule === 'screenplay' && (
                <ScreenplayView
                  project={activeProject}
                  onSaveState={setSaveState}
                  onGoProjects={() => setActiveModule('projects')}
                  onNavigate={setActiveModule}
                />
              )}
              {activeModule === 'audio-studio' && (
                <AudioStudioView
                  project={activeProject}
                  onGoProjects={() => setActiveModule('projects')}
                  onNavigate={setActiveModule}
                />
              )}
              {activeModule === 'timeline' && (
                <TimelineView
                  project={activeProject}
                  onGoProjects={() => setActiveModule('projects')}
                  onNavigate={setActiveModule}
                />
              )}
              {activeModule === 'shot-list' && (
                <ShotListView
                  project={activeProject}
                  onNavigate={setActiveModule}
                  onGoProjects={() => setActiveModule('projects')}
                />
              )}
              {activeModule === 'storyboard' && (
                <StoryboardView
                  project={activeProject}
                  onNavigate={setActiveModule}
                  onGoProjects={() => setActiveModule('projects')}
                />
              )}
              {activeModule === 'production' && (
                <ProductionView
                  project={activeProject}
                  onNavigate={setActiveModule}
                  onGoProjects={() => setActiveModule('projects')}
                />
              )}
              {activeModule === 'assets' && (
                <AssetsView
                  project={activeProject}
                  onNavigate={setActiveModule}
                  onGoProjects={() => setActiveModule('projects')}
                />
              )}
              {activeModule === 'ai-assistant' && (
                <AIAssistantView
                  project={activeProject}
                  onNavigate={setActiveModule}
                  onGoProjects={() => setActiveModule('projects')}
                />
              )}
              {activeModule === 'export-center' && (
                <ExportCenterView
                  project={activeProject}
                  onRestored={(p) => {
                    loadProjects(p.id);
                    setActiveProject(p);
                  }}
                  onGoProjects={() => setActiveModule('projects')}
                  onNavigate={setActiveModule}
                />
              )}
              {activeModule === 'settings' && (
                <SettingsView
                  activeProject={activeProject}
                  theme={theme}
                  palette={palette}
                  fontPairing={fontPairing}
                  glassMode={glassMode}
                  onGlassModeChange={(gm) => {
                    setGlassMode(gm);
                    applyGlassMode(gm);
                  }}
                  onThemeChange={toggleTheme}
                  onPaletteChange={changePalette}
                  onFontPairingChange={changeFontPairing}
                  onProjectUpdated={(p) => {
                    setActiveProject(p);
                    loadProjects(p.id);
                  }}
                  onNavigate={setActiveModule}
                />
              )}
              </Suspense>
              </ModuleErrorBoundary>
            </motion.div>
          </main>

          <StudioQuickDock
            activeModule={activeModule}
            visible={!zenMode && quickDockEnabled && !(PROJECT_SCOPED_MODULES.has(activeModule) && activeModule !== 'projects')}
            onNavigate={setActiveModule}
            onHide={() => toggleQuickDock(false)}
          />
        </div>

        <CommandPalette
          open={searchOpen}
          activeProject={activeProject}
          projects={projects}
          onClose={() => setSearchOpen(false)}
          onPaletteChange={changePalette}
          onQuickAction={handlePaletteQuickAction}
          onNavigate={async (mod, pid) => {
            if (pid && pid !== activeProject?.id) {
              const target = projects.find((x) => x.id === pid);
              if (target) await selectProject(target);
            }
            setActiveModule(mod);
          }}
        />

        <StudioBinderPortal
          project={binderQuickOpen ? activeProject : null}
          onClose={() => setBinderQuickOpen(false)}
          onEnterModule={(proj, mod) => selectProject(proj, mod)}
        />

        {newProjectOpen && (
          <ProjectFormModal
            open={newProjectOpen}
            onClose={() => setNewProjectOpen(false)}
            onSaved={(saved) => {
              setNewProjectOpen(false);
              loadProjects(saved.id);
              setActiveProject(saved);
              setActiveModule('dashboard');
            }}
          />
        )}
      </div>
    </MotionConfig>
  );
};
