import React, { useEffect, useState } from 'react';
import { ModuleId } from '@/lib/types';
import { StudioParticleMuse } from '@/components/ui/StudioParticleMuse';
import { isAiMuseStageExpanded, StudioMuseState } from '@/lib/studioMuse';

interface StudioAmbientBackdropProps {
  activeModule: ModuleId;
  zenMode: boolean;
  state: StudioMuseState;
  haloStyle: 0 | 1 | 2 | 3;
  level?: number;
  pulseSeq: number;
  rippleEvent: { seq: number; strength: number };
}

const DENSE_MODULES = new Set<ModuleId>([
  'screenplay',
  'beat-board',
  'timeline',
  'shot-list',
  'audio-studio',
  'mind-maps',
  'production',
  'assets',
]);

/**
 * Non-destructive, route-aware ambient WebGL backdrop mounted once behind workspace chrome.
 * Enforces max 1 active WebGL canvas by unmounting cleanly when AI Assistant's expanded stage is open.
 */
export const StudioAmbientBackdrop: React.FC<StudioAmbientBackdropProps> = ({
  activeModule,
  zenMode,
  state,
  haloStyle,
  level,
  pulseSeq,
  rippleEvent,
}) => {
  const [aiStageExpanded, setAiStageExpanded] = useState<boolean>(() => isAiMuseStageExpanded());
  const [fgWebglActive, setFgWebglActive] = useState<boolean>(false);

  useEffect(() => {
    const onStageEvt = (e: Event) => {
      const expanded = (e as CustomEvent<{ expanded?: boolean }>).detail?.expanded;
      if (typeof expanded === 'boolean') setAiStageExpanded(expanded);
    };
    const onFgWebgl = (e: Event) => {
      const active = (e as CustomEvent<{ active?: boolean }>).detail?.active;
      if (typeof active === 'boolean') setFgWebglActive(active);
    };
    window.addEventListener('studio:ai-muse-stage', onStageEvt);
    window.addEventListener('mm:webgl-foreground', onFgWebgl);
    return () => {
      window.removeEventListener('studio:ai-muse-stage', onStageEvt);
      window.removeEventListener('mm:webgl-foreground', onFgWebgl);
    };
  }, []);

  const yieldToAiStage = activeModule === 'ai-assistant' && aiStageExpanded;
  const pauseAmbient = yieldToAiStage || fgWebglActive;
  const isDense = DENSE_MODULES.has(activeModule);

  const transform = isDense
    ? 'translate3d(30%, 22%, 0) scale(0.82)'
    : 'translate3d(14%, 4%, 0) scale(1.05)';
  const layerOpacity = yieldToAiStage ? 0 : isDense ? 0.72 : 1;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden"
      data-testid="studio-ambient-backdrop"
    >
      <div
        className="h-full w-full pointer-events-none"
        style={{
          transform,
          opacity: layerOpacity,
          transition: 'transform 700ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms ease',
          willChange: 'transform, opacity',
        }}
      >
        {!yieldToAiStage && (
          <StudioParticleMuse
            mode="ambient-bg"
            variant="stage"
            zenMode={zenMode}
            paused={pauseAmbient}
            state={state}
            haloStyle={haloStyle}
            level={level}
            pulseSeq={pulseSeq}
            rippleEvent={rippleEvent}
            showTelemetry={false}
          />
        )}
      </div>
    </div>
  );
};
