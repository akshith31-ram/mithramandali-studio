import React, { useLayoutEffect, useRef } from 'react';

export interface AutoGrowTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  minRows?: number;
}

/**
 * Lightweight, zero-dependency auto-growing textarea.
 * Zero native resize handles, zero scrollbars, zero layout jitter.
 */
export const AutoGrowTextarea = React.forwardRef<HTMLTextAreaElement, AutoGrowTextareaProps>(
  ({ value, onChange, minRows = 1, className = '', style, ...props }, forwardedRef) => {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

    const setRef = (node: HTMLTextAreaElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    };

    const syncHeight = (el: HTMLTextAreaElement | null) => {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };

    useLayoutEffect(() => {
      syncHeight(innerRef.current);
    }, [value]);

    return (
      <textarea
        ref={setRef}
        rows={minRows}
        value={value}
        onChange={(e) => {
          syncHeight(e.currentTarget);
          onChange?.(e);
        }}
        className={`resize-none overflow-hidden caret-[#D4AF37] selection:bg-[#D4AF37]/25 selection:text-white focus:placeholder:opacity-40 placeholder:transition-opacity placeholder:duration-200 ${className}`}
        style={{ resize: 'none', ...style }}
        {...props}
      />
    );
  }
);
AutoGrowTextarea.displayName = 'AutoGrowTextarea';
