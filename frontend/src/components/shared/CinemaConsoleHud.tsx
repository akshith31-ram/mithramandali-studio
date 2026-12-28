import React, { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { Project } from '@/lib/types';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import {
  isBootSoundEnabled,
  playClapperBootSound,
  setBootSoundEnabled,
  subscribeBootSound,
} from '@/utils/studioSound';

/** Isolated 1Hz Studio Console Clock — sits cleanly inside unified telemetry capsule. */
export const ConsoleClock: React.FC = React.memo(() => {
  const [timeStr, setTimeStr] = useState(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
      d.getSeconds()
    ).padStart(2, '0')}`;
  });

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setTimeStr(
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
          d.getSeconds()
        ).padStart(2, '0')}`
      );
    };
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <span className="hidden xl:inline-flex items-center font-mono-time text-[11px] tracking-wider text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
      {timeStr}
    </span>
  );
});
ConsoleClock.displayName = 'ConsoleClock';

/** Compact Active Slate Spec text reading live FPS & Aspect Ratio. */
export const SlateSpecPill: React.FC<{ project: Project | null }> = React.memo(({ project }) => {
  if (!project) return null;
  const fps = project.settings?.default_fps ?? 24;
  const ratio = project.aspect_ratio || project.settings?.aspect_ratio || '16:9';
  return (
    <span className="hidden lg:inline-flex items-center gap-1 font-mono-time text-[11px] text-[var(--mandali-gold-ink)] whitespace-nowrap">
      <span>{fps} FPS</span>
      <span className="opacity-40">•</span>
      <span>{ratio}</span>
    </span>
  );
});
SlateSpecPill.displayName = 'SlateSpecPill';

/** Tiny REC / Save Activity Dot driven by apiFetch write mutations. */
export const RecActivityDot: React.FC = React.memo(() => {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const onActivity = (e: Event) => {
      const detail = (e as CustomEvent<{ active?: boolean }>).detail;
      setActive(Boolean(detail?.active));
    };
    window.addEventListener('studio:save-activity', onActivity);
    return () => window.removeEventListener('studio:save-activity', onActivity);
  }, []);

  return (
    <StudioTooltip label={active ? 'Writing to local SQLite vault...' : 'Local vault synced'}>
      <span className="inline-flex items-center gap-1.5 font-mono-time text-[10px] tracking-widest uppercase whitespace-nowrap cursor-default">
        <span
          className={`w-1.5 h-1.5 rounded-full transition-colors ${
            active ? 'bg-[var(--status-danger)] animate-pulse' : 'bg-[var(--text-muted)]/45'
          }`}
        />
        <span className={active ? 'text-[var(--status-danger)]' : 'text-[var(--text-muted)]'}>REC</span>
      </span>
    </StudioTooltip>
  );
});
RecActivityDot.displayName = 'RecActivityDot';

/** Icon-only Boot Sound button inside trailing Liquid Glass capsule group. */
export const BootSoundButton: React.FC = React.memo(() => {
  const [enabled, setEnabled] = useState(() => isBootSoundEnabled());

  useEffect(() => subscribeBootSound(setEnabled), []);

  return (
    <StudioTooltip label={enabled ? 'Boot Sound: On' : 'Boot Sound: Off'}>
      <button
        type="button"
        onClick={() => {
          const next = !enabled;
          setBootSoundEnabled(next);
          setEnabled(next);
          if (next) playClapperBootSound();
        }}
        aria-label={enabled ? 'Mute studio boot sound' : 'Enable studio boot sound'}
        className="studio-icon-btn h-7 w-7 shrink-0 rounded-full hover:bg-[var(--lg-chrome-hover)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors active:scale-[0.94]"
      >
        {enabled ? (
          <Volume2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
        ) : (
          <VolumeX className="w-3.5 h-3.5 opacity-60" />
        )}
      </button>
    </StudioTooltip>
  );
});
BootSoundButton.displayName = 'BootSoundButton';
