import { useEffect, useState } from 'react';
import { ModuleId } from '@/lib/types';

export type StudioMuseState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'research'
  | 'review'
  | 'analyse'
  | 'voice'
  | 'reading'
  | 'halo'
  | 'speaking'
  | 'error'
  | 'asleep'
  | 'streaming';

export interface MuseOverridePayload {
  state: StudioMuseState;
  label?: string;
  durationMs?: number;
  haloStyle?: 0 | 1 | 2 | 3;
  level?: number;
}

export type MusePlacement = 'ambient-bg' | 'sidebar' | 'off';

const STORAGE_ENABLED_KEY = 'mm_studio_muse_enabled';
const STORAGE_PLACEMENT_KEY = 'mm_muse_placement';
const STORAGE_AI_STAGE_KEY = 'mm_ai_muse_stage';

export function getStudioMusePlacement(): MusePlacement {
  try {
    const raw = localStorage.getItem(STORAGE_PLACEMENT_KEY);
    if (raw === 'ambient-bg' || raw === 'sidebar' || raw === 'off') return raw;
    // Migrate legacy boolean toggle if present
    const legacy = localStorage.getItem(STORAGE_ENABLED_KEY);
    if (legacy === 'false') return 'off';
    return 'ambient-bg';
  } catch {
    return 'ambient-bg';
  }
}

export function setStudioMusePlacement(placement: MusePlacement): void {
  try {
    localStorage.setItem(STORAGE_PLACEMENT_KEY, placement);
    localStorage.setItem(STORAGE_ENABLED_KEY, String(placement !== 'off'));
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent('studio:muse-placement', { detail: { placement } }));
  window.dispatchEvent(
    new CustomEvent('studio:muse-enabled', { detail: { enabled: placement !== 'off' } })
  );
}

export function isStudioMuseEnabled(): boolean {
  return getStudioMusePlacement() !== 'off';
}

export function setStudioMuseEnabled(enabled: boolean): void {
  setStudioMusePlacement(enabled ? 'ambient-bg' : 'off');
}

export function isAiMuseStageExpanded(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_AI_STAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setAiMuseStageExpanded(expanded: boolean): void {
  try {
    localStorage.setItem(STORAGE_AI_STAGE_KEY, String(expanded));
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent('studio:ai-muse-stage', { detail: { expanded } }));
}

/** Burst particles outward and let the springs pull them back into the bust. */
export function emitMusePulse(): void {
  window.dispatchEvent(new CustomEvent('studio:muse-pulse'));
}

/** Send a golden Mandali Gold ripple ring spreading out from the face. */
export function emitMuseRipple(strength = 1): void {
  window.dispatchEvent(new CustomEvent('studio:muse-ripple', { detail: { strength } }));
}

/** Temporarily (or until cleared) override the Studio Muse state from any module. */
export function emitMuseOverride(
  state: StudioMuseState,
  durationMs?: number,
  label?: string,
  options?: { haloStyle?: 0 | 1 | 2 | 3; level?: number }
): void {
  const detail: MuseOverridePayload = {
    state,
    durationMs,
    label,
    haloStyle: options?.haloStyle,
    level: options?.level,
  };
  window.dispatchEvent(new CustomEvent('studio:muse-override', { detail }));
}

/** Clear an active sticky override immediately (e.g. when audio playback pauses). */
export function clearMuseOverride(state?: StudioMuseState): void {
  window.dispatchEvent(new CustomEvent('studio:muse-clear-override', { detail: { state } }));
}

/** Auto-maps active Mithramandali Studio module to a filmmaking-native Muse state. */
export function getModuleMuseState(moduleId: ModuleId): { state: StudioMuseState; label: string } {
  switch (moduleId) {
    case 'dashboard':
    case 'projects':
      return { state: 'idle', label: 'READY • STUDIO' };
    case 'story-lab':
      return { state: 'thinking', label: 'THINKING • STORY' };
    case 'mind-maps':
      return { state: 'thinking', label: 'THINKING • MIND' };
    case 'beat-board':
      return { state: 'thinking', label: 'THINKING • BEATS' };
    case 'screenplay':
      return { state: 'reading', label: 'READING • SCRIPT' };
    case 'audio-studio':
      return { state: 'voice', label: 'VOICE • AUDIO' };
    case 'timeline':
      return { state: 'analyse', label: 'ANALYSE • TIMELINE' };
    case 'shot-list':
      return { state: 'review', label: 'REVIEW • SHOTS' };
    case 'storyboard':
      return { state: 'review', label: 'REVIEW • BOARDS' };
    case 'production':
      return { state: 'analyse', label: 'ANALYSE • PREP' };
    case 'assets':
      return { state: 'analyse', label: 'ANALYSE • VAULT' };
    case 'export-center':
      return { state: 'idle', label: 'READY • EXPORT' };
    case 'settings':
      return { state: 'idle', label: 'PREVIEW • THEME' };
    case 'ai-assistant':
      return { state: 'idle', label: 'STANDBY • MUSE' };
    default:
      return { state: 'idle', label: 'READY • STUDIO' };
  }
}

export function useStudioMusePlacement(): [MusePlacement, (next: MusePlacement) => void] {
  const [placement, setPlacement] = useState<MusePlacement>(() => getStudioMusePlacement());

  useEffect(() => {
    const onEvt = (e: Event) => {
      const detail = (e as CustomEvent<{ placement?: MusePlacement }>).detail;
      if (
        detail?.placement === 'ambient-bg' ||
        detail?.placement === 'sidebar' ||
        detail?.placement === 'off'
      ) {
        setPlacement(detail.placement);
      }
    };
    window.addEventListener('studio:muse-placement', onEvt);
    return () => window.removeEventListener('studio:muse-placement', onEvt);
  }, []);

  const update = (next: MusePlacement) => {
    setStudioMusePlacement(next);
    setPlacement(next);
  };

  return [placement, update];
}

export function useStudioMuseEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => isStudioMuseEnabled());

  useEffect(() => {
    const onEvt = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === 'boolean') setEnabled(detail.enabled);
    };
    window.addEventListener('studio:muse-enabled', onEvt);
    return () => window.removeEventListener('studio:muse-enabled', onEvt);
  }, []);

  const update = (next: boolean) => {
    setStudioMuseEnabled(next);
    setEnabled(next);
  };

  return [enabled, update];
}

export function useStudioMuse(fallbackState: StudioMuseState, fallbackLabel?: string) {
  const [override, setOverride] = useState<MuseOverridePayload | null>(null);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [rippleEvent, setRippleEvent] = useState<{ seq: number; strength: number }>({ seq: 0, strength: 0 });

  useEffect(() => {
    let timer: number | null = null;

    const onOverride = (e: Event) => {
      const detail = (e as CustomEvent<MuseOverridePayload>).detail;
      if (!detail?.state) return;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      setOverride(detail);
      if (detail.durationMs && detail.durationMs > 0) {
        timer = window.setTimeout(() => {
          setOverride(null);
          timer = null;
        }, detail.durationMs);
      }
    };

    const onClear = (e: Event) => {
      const targetState = (e as CustomEvent<{ state?: StudioMuseState }>).detail?.state;
      setOverride((prev) => {
        if (!prev) return null;
        if (!targetState || prev.state === targetState) {
          if (timer !== null) {
            window.clearTimeout(timer);
            timer = null;
          }
          return null;
        }
        return prev;
      });
    };

    const onPulse = () => setPulseSeq((n) => n + 1);
    const onRipple = (e: Event) => {
      const strength = (e as CustomEvent<{ strength?: number }>).detail?.strength ?? 1;
      setRippleEvent((prev) => ({ seq: prev.seq + 1, strength }));
    };

    window.addEventListener('studio:muse-override', onOverride);
    window.addEventListener('studio:muse-clear-override', onClear);
    window.addEventListener('studio:muse-pulse', onPulse);
    window.addEventListener('studio:muse-ripple', onRipple);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('studio:muse-override', onOverride);
      window.removeEventListener('studio:muse-clear-override', onClear);
      window.removeEventListener('studio:muse-pulse', onPulse);
      window.removeEventListener('studio:muse-ripple', onRipple);
    };
  }, []);

  return {
    state: override?.state ?? fallbackState,
    label: override?.label ?? fallbackLabel,
    haloStyle: override?.haloStyle ?? 2,
    level: override?.level,
    pulseSeq,
    rippleEvent,
  };
}
