import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Camera,
  Check,
  Clapperboard,
  Clock,
  FileText,
  Frame,
  LayoutDashboard,
  Lightbulb,
  Loader2,
  Music2,
  Network,
  PanelBottomClose,
} from 'lucide-react';
import { ModuleId } from '@/lib/types';
import { StudioTooltip } from '@/components/ui/StudioTooltip';

export interface QuickDockSlot {
  shortcut: string;
  id: ModuleId;
  label: string;
  icon: React.ReactNode;
}

export const QUICK_DOCK_SLOTS: QuickDockSlot[] = [
  { shortcut: '1', id: 'dashboard', label: 'Library Shelf', icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
  { shortcut: '2', id: 'story-lab', label: 'Story Lab', icon: <Lightbulb className="w-3.5 h-3.5" /> },
  { shortcut: '3', id: 'mind-maps', label: 'Mind Studio', icon: <Network className="w-3.5 h-3.5" /> },
  { shortcut: '4', id: 'beat-board', label: 'Beat Board', icon: <Clapperboard className="w-3.5 h-3.5" /> },
  { shortcut: '5', id: 'screenplay', label: 'Screenplay', icon: <FileText className="w-3.5 h-3.5" /> },
  { shortcut: '6', id: 'audio-studio', label: 'Audio Studio', icon: <Music2 className="w-3.5 h-3.5" /> },
  { shortcut: '7', id: 'timeline', label: 'Timeline', icon: <Clock className="w-3.5 h-3.5" /> },
  { shortcut: '8', id: 'shot-list', label: 'Shot List', icon: <Camera className="w-3.5 h-3.5" /> },
  { shortcut: '9', id: 'storyboard', label: 'Storyboard', icon: <Frame className="w-3.5 h-3.5" /> },
];

interface LiveActivityState {
  label: string;
  tone: 'idle' | 'active' | 'done';
}

interface StudioQuickDockProps {
  activeModule: ModuleId;
  visible: boolean;
  onNavigate: (module: ModuleId) => void;
  onHide: () => void;
}

/**
 * Detached Bottom Floating Quick-Switch Dock (Ctrl+1..9 / Cmd+1..9) paired with
 * a calm Live Activity expanding pill driven by local SQLite save & custom studio events.
 * Auto-hides in Zen Mode and respects Clear / Tinted / Solid appearance modes.
 */
export const StudioQuickDock: React.FC<StudioQuickDockProps> = ({
  activeModule,
  visible,
  onNavigate,
  onHide,
}) => {
  const [activity, setActivity] = useState<LiveActivityState | null>(null);

  useEffect(() => {
    let clearTimer: number | null = null;

    const scheduleClear = (ms: number) => {
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => setActivity(null), ms);
    };

    const onSaveActivity = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      if (detail?.active) {
        if (clearTimer !== null) window.clearTimeout(clearTimer);
        setActivity({ label: 'Syncing local vault...', tone: 'active' });
      } else {
        setActivity({ label: 'Vault saved', tone: 'done' });
        scheduleClear(1400);
      }
    };

    const onLiveActivity = (e: Event) => {
      const detail = (e as CustomEvent<{ label?: string; tone?: 'idle' | 'active' | 'done'; durationMs?: number }>).detail;
      if (!detail?.label) return;
      setActivity({ label: detail.label, tone: detail.tone || 'active' });
      scheduleClear(detail.durationMs ?? 2400);
    };

    window.addEventListener('studio:save-activity', onSaveActivity);
    window.addEventListener('studio:live-activity', onLiveActivity);
    return () => {
      window.removeEventListener('studio:save-activity', onSaveActivity);
      window.removeEventListener('studio:live-activity', onLiveActivity);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
    };
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 pointer-events-none max-w-[calc(100%-1.5rem)]"
          aria-label="Quick switch dock"
        >
          {/* Floating Quick-Switch Capsule */}
          <div className="pointer-events-auto lg-toolbar-capsule h-10 px-1.5 flex items-center gap-0.5">
            {QUICK_DOCK_SLOTS.map((slot) => {
              const isActive = activeModule === slot.id;
              return (
                <StudioTooltip key={slot.id} label={`${slot.label}  (Ctrl+${slot.shortcut})`} side="top">
                  <button
                    type="button"
                    onClick={() => onNavigate(slot.id)}
                    aria-label={`Jump to ${slot.label} (Ctrl+${slot.shortcut})`}
                    aria-current={isActive ? 'page' : undefined}
                    className={`group/dock relative h-7 w-7 rounded-full flex items-center justify-center cursor-pointer transition-colors active:scale-[0.94] ${
                      isActive
                        ? 'text-[var(--mandali-gold)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="quick-dock-active"
                        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-[var(--lg-nav-active-bg)] border border-[var(--lg-border)] shadow-[inset_0_1px_0_0_var(--lg-rim-top)] -z-10"
                      />
                    )}
                    <span className="studio-icon-hover">{slot.icon}</span>
                  </button>
                </StudioTooltip>
              );
            })}

            <span className="w-px h-4 bg-[var(--lg-border)] mx-1 shrink-0" aria-hidden="true" />

            <StudioTooltip label="Hide Quick Dock" side="top">
              <button
                type="button"
                onClick={onHide}
                aria-label="Hide floating quick-switch dock"
                className="studio-icon-btn h-7 w-7 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--lg-chrome-hover)] cursor-pointer transition-colors active:scale-[0.94]"
              >
                <PanelBottomClose className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
          </div>

          {/* Live Activity Expanding Pill */}
          <AnimatePresence>
            {activity && (
              <motion.div
                key="live-activity"
                initial={{ opacity: 0, width: 0, scale: 0.92 }}
                animate={{ opacity: 1, width: 'auto', scale: 1 }}
                exit={{ opacity: 0, width: 0, scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                className="pointer-events-auto overflow-hidden lg-toolbar-capsule h-10 flex items-center"
              >
                <div className="px-3.5 flex items-center gap-2 whitespace-nowrap text-[11px] font-mono-time text-[var(--text-primary)]">
                  {activity.tone === 'active' ? (
                    <Loader2 className="w-3 h-3 animate-spin text-[var(--mandali-gold)] shrink-0" aria-hidden="true" />
                  ) : activity.tone === 'done' ? (
                    <Check className="w-3 h-3 text-[var(--status-success)] shrink-0" aria-hidden="true" />
                  ) : null}
                  <span>{activity.label}</span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
