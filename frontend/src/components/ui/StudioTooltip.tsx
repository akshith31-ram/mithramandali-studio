import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface StudioTooltipProps {
  label: string;
  children: React.ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
  delayMs?: number;
  disabled?: boolean;
}

/**
 * Lightweight macOS Tahoe-style delayed frosted tooltip.
 * Replaces harsh native HTML `title="..."` white browser rectangles.
 */
export const StudioTooltip: React.FC<StudioTooltipProps> = ({
  label,
  children,
  side = 'bottom',
  delayMs = 450,
  disabled = false,
}) => {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleEnter = () => {
    if (disabled || !label) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      setOpen(true);
    }, delayMs);
  };

  const handleLeave = () => {
    clearTimer();
    setOpen(false);
    setCoords(null);
  };

  useEffect(() => () => clearTimer(), []);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !tipRef.current) return;
    const tr = triggerRef.current.getBoundingClientRect();
    const tp = tipRef.current.getBoundingClientRect();
    const gap = 8;
    let top = tr.bottom + gap;
    let left = tr.left + tr.width / 2 - tp.width / 2;

    if (side === 'top') {
      top = tr.top - tp.height - gap;
    } else if (side === 'right') {
      top = tr.top + tr.height / 2 - tp.height / 2;
      left = tr.right + gap;
    } else if (side === 'left') {
      top = tr.top + tr.height / 2 - tp.height / 2;
      left = tr.left - tp.width - gap;
    }

    const pad = 8;
    left = Math.max(pad, Math.min(window.innerWidth - tp.width - pad, left));
    top = Math.max(pad, Math.min(window.innerHeight - tp.height - pad, top));
    setCoords({ top, left });
  }, [open, side, label]);

  return (
    <>
      <span
        ref={triggerRef}
        className="inline-flex shrink-0"
        onMouseEnter={handleEnter}
        onMouseLeave={handleLeave}
        onFocus={handleEnter}
        onBlur={handleLeave}
        onPointerDown={handleLeave}
      >
        {children}
      </span>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className="studio-tooltip pointer-events-none fixed z-[100] px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap select-none transition-opacity duration-150"
            style={{
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              opacity: coords ? 1 : 0,
            }}
          >
            {label}
          </div>,
          document.body
        )}
    </>
  );
};
