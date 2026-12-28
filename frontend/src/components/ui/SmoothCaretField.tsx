import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'mm_smooth_caret';
const CHANGE_EVENT = 'mm:smooth-caret-changed';

export function isSmoothCaretEnabled(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setSmoothCaretEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled));
    document.documentElement.dataset.smoothCaret = enabled ? 'on' : 'off';
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { enabled } }));
  } catch {
    // ignore quota errors
  }
}

export function useSmoothCaretEnabled(): boolean {
  const [enabled, setEnabled] = useState<boolean>(() => isSmoothCaretEnabled());
  useEffect(() => {
    const onChange = (e: Event) => {
      const ce = e as CustomEvent<{ enabled?: boolean }>;
      setEnabled(typeof ce.detail?.enabled === 'boolean' ? ce.detail.enabled : isSmoothCaretEnabled());
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_EVENT, onChange);
  }, []);
  return enabled;
}

export interface SmoothCaretInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  wrapperClassName?: string;
}

/**
 * Lightweight styled input wrapper. Smooth gliding caret is rendered globally
 * by <GlobalSmoothCaretOverlay /> so there is NEVER a double caret.
 */
export const SmoothCaretInput = React.forwardRef<HTMLInputElement, SmoothCaretInputProps>(
  ({ className = '', wrapperClassName: _unused, ...props }, ref) => (
    <input
      ref={ref}
      className={`w-full selection:bg-[#D4AF37]/25 selection:text-white focus:placeholder:opacity-40 placeholder:transition-opacity placeholder:duration-200 ${className}`}
      {...props}
    />
  )
);
SmoothCaretInput.displayName = 'SmoothCaretInput';

export interface SmoothCaretTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  minRows?: number;
  autoGrow?: boolean;
  wrapperClassName?: string;
}

/**
 * Lightweight auto-growing textarea with zero resize handles.
 * Smooth gliding caret is rendered globally by <GlobalSmoothCaretOverlay />.
 */
export const SmoothCaretTextarea = React.forwardRef<HTMLTextAreaElement, SmoothCaretTextareaProps>(
  (
    {
      minRows = 1,
      autoGrow = true,
      wrapperClassName: _unused,
      className = '',
      style,
      value,
      onChange,
      ...props
    },
    forwardedRef
  ) => {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

    const setRef = (node: HTMLTextAreaElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    };

    const syncHeight = useCallback(() => {
      if (!autoGrow || !innerRef.current) return;
      const el = innerRef.current;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }, [autoGrow]);

    useLayoutEffect(() => {
      syncHeight();
    }, [value, syncHeight]);

    return (
      <textarea
        ref={setRef}
        rows={minRows}
        value={value}
        onChange={(e) => {
          syncHeight();
          onChange?.(e);
        }}
        className={`w-full resize-none overflow-hidden selection:bg-[#D4AF37]/25 selection:text-white focus:placeholder:opacity-40 placeholder:transition-opacity placeholder:duration-200 ${className}`}
        style={{ resize: 'none', ...style }}
        {...props}
      />
    );
  }
);
SmoothCaretTextarea.displayName = 'SmoothCaretTextarea';
