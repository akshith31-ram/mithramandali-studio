import React, { useEffect, useLayoutEffect, useState } from 'react';

interface StudioSplashScreenProps {
  ready: boolean;
  statusText: string;
  theme: 'dark' | 'light';
}

/**
 * Cinema Hero Splash / Boot Screen.
 * Seamlessly matches #mm-boot-splash in index.html (width: min(65vw, 920px), max-height: 60vh),
 * with no dark box or backdrop rectangle behind the transparent logo.
 */
export const StudioSplashScreen: React.FC<StudioSplashScreenProps> = ({
  ready,
  statusText,
  theme,
}) => {
  const [exiting, setExiting] = useState(false);
  const [mounted, setMounted] = useState(true);

  useLayoutEffect(() => {
    const pre = document.getElementById('mm-boot-splash');
    if (pre) pre.remove();
  }, []);

  useEffect(() => {
    if (!ready) return;
    setExiting(true);
    const t = window.setTimeout(() => setMounted(false), 380);
    return () => window.clearTimeout(t);
  }, [ready]);

  if (!mounted) return null;

  const isLight = theme === 'light';

  return (
    <div
      data-testid="studio-splash-screen"
      aria-hidden={exiting}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 9999,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        boxSizing: 'border-box',
        background: isLight ? '#F5F2EB' : '#0A0B0E',
        color: isLight ? '#1A1815' : '#F4EFE6',
        opacity: exiting ? 0 : 1,
        transform: exiting ? 'scale(1.03)' : 'scale(1)',
        transition: 'opacity 380ms cubic-bezier(0.22, 1, 0.36, 1), transform 380ms cubic-bezier(0.22, 1, 0.36, 1)',
        pointerEvents: exiting ? 'none' : 'auto',
        userSelect: 'none',
        overflow: 'hidden',
      }}
    >
      <img
        src="/brand_logo.png"
        alt="MITHRAMANDALI STUDIO"
        width={987}
        height={412}
        draggable={false}
        style={{
          width: 'min(65vw, 940px)',
          maxHeight: '60vh',
          height: 'auto',
          aspectRatio: '987 / 412',
          objectFit: 'contain',
          display: 'block',
          background: 'transparent',
          border: 'none',
          boxShadow: 'none',
        }}
      />

      {/* Sleek 2px Gold-to-Crimson Cinema Progress Beam */}
      <div
        aria-hidden="true"
        className="h-[2px] rounded-full overflow-hidden relative"
        style={{
          marginTop: '28px',
          width: 'min(320px, 50vw)',
          background: isLight ? 'rgba(20, 18, 15, 0.14)' : 'rgba(255, 255, 255, 0.12)',
        }}
      >
        <div
          className={ready ? 'h-full w-full rounded-full' : 'mm-splash-beam h-full w-[58%] rounded-full absolute top-0 left-0'}
          style={{
            background: ready
              ? 'linear-gradient(90deg, #D8B064, #C43038)'
              : 'linear-gradient(90deg, transparent, #D8B064 38%, #C43038 72%, transparent)',
            transition: 'width 260ms ease',
          }}
        />
      </div>

      {/* Real Single-Line Boot Status */}
      <div
        className="font-mono-time"
        style={{
          marginTop: '14px',
          fontSize: '11px',
          lineHeight: 1.4,
          letterSpacing: '0.06em',
          opacity: 0.68,
        }}
      >
        {ready ? statusText : 'ROLLING...'}
      </div>
    </div>
  );
};
