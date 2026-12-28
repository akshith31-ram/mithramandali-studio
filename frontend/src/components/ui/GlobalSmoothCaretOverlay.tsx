import React, { useEffect, useRef } from 'react';
import { isSmoothCaretEnabled } from './SmoothCaretField';

type EditableEl = HTMLInputElement | HTMLTextAreaElement;

const ELIGIBLE_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'tel']);

const MIRROR_STYLE_PROPS: Array<keyof CSSStyleDeclaration> = [
  'boxSizing',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'textAlign',
  'textIndent',
  'textTransform',
  'wordSpacing',
  'wordBreak',
  'overflowWrap',
];

function isEligibleField(target: EventTarget | null): target is EditableEl {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement) {
    return !target.disabled && !target.readOnly;
  }
  if (target instanceof HTMLInputElement) {
    if (target.disabled || target.readOnly) return false;
    const t = (target.getAttribute('type') || 'text').toLowerCase();
    return ELIGIBLE_INPUT_TYPES.has(t);
  }
  return false;
}

/**
 * Single root-mounted global smooth gliding caret overlay (Monkeytype / Apple feel).
 * Covers 100% of eligible <input> and <textarea> fields across the entire app
 * (including modals, portals, Ctrl+K, Slate Bar, Story Lab, Screenplay, Settings).
 * ZERO React re-renders per keystroke — purely direct DOM transform updates.
 */
export const GlobalSmoothCaretOverlay: React.FC = () => {
  const caretRef = useRef<HTMLDivElement | null>(null);
  const pulseRef = useRef<HTMLSpanElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const markerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    // Initialize root data attribute immediately from localStorage (default: ON)
    document.documentElement.dataset.smoothCaret = isSmoothCaretEnabled() ? 'on' : 'off';

    let activeEl: EditableEl | null = null;
    let idleTimer: number | null = null;
    let pulseFlip = false;
    let rafId: number | null = null;

    const hideCaret = () => {
      const caret = caretRef.current;
      if (caret) {
        caret.style.opacity = '0';
        caret.style.visibility = 'hidden';
      }
    };

    const isFeatureOn = () => document.documentElement.dataset.smoothCaret === 'on';

    const measureAndPaint = (instant = false) => {
      const caret = caretRef.current;
      const mirror = mirrorRef.current;
      const marker = markerRef.current;
      const el = activeEl;

      if (!caret || !mirror || !marker || !el || !el.isConnected || !isFeatureOn()) {
        hideCaret();
        return;
      }

      const selStart = el.selectionStart;
      const selEnd = el.selectionEnd;
      if (selStart === null || selEnd === null || selStart !== selEnd) {
        hideCaret();
        return;
      }

      const isTextarea = el instanceof HTMLTextAreaElement;
      const cs = window.getComputedStyle(el);
      for (const prop of MIRROR_STYLE_PROPS) {
        (mirror.style as unknown as Record<string, string>)[prop as string] = String(cs[prop] || '');
      }
      mirror.style.width = `${el.offsetWidth}px`;
      mirror.style.whiteSpace = isTextarea ? 'pre-wrap' : 'pre';
      mirror.style.wordWrap = isTextarea ? 'break-word' : 'normal';

      const val = el.value || '';
      const before = val.slice(0, selStart);
      const after = val.slice(selStart) || '\u200b';
      mirror.textContent = before;
      marker.textContent = after[0] === '\n' ? '\u200b' : after[0];
      mirror.appendChild(marker);

      const rect = el.getBoundingClientRect();
      const fontSize = parseFloat(cs.fontSize) || 14;
      const parsedLineH = parseFloat(cs.lineHeight);
      const caretH = Math.max(
        12,
        Number.isFinite(parsedLineH) ? Math.min(parsedLineH * 0.88, fontSize * 1.48) : fontSize * 1.24
      );
      const lineCenterOffset = Number.isFinite(parsedLineH)
        ? Math.max(0, (parsedLineH - caretH) * 0.5)
        : 1;

      const x = rect.left + marker.offsetLeft - el.scrollLeft;
      const y = rect.top + marker.offsetTop - el.scrollTop + lineCenterOffset;

      // Hide if caret scrolled outside the focused field's visible rect
      const pad = 2;
      if (
        x < rect.left - pad ||
        x > rect.right + pad ||
        y + caretH < rect.top - pad ||
        y > rect.bottom + pad
      ) {
        hideCaret();
        return;
      }

      if (instant) {
        caret.style.transition = 'none';
      } else {
        caret.style.transition = 'transform 80ms cubic-bezier(0.22, 1, 0.36, 1)';
      }

      caret.style.visibility = 'visible';
      caret.style.opacity = '';
      caret.style.height = `${caretH}px`;
      caret.style.transform = `translate3d(${x}px, ${y}px, 0)`;

      if (instant) {
        // Restore glide transition for subsequent moves without layout thrash
        requestAnimationFrame(() => {
          if (caretRef.current) {
            caretRef.current.style.transition = 'transform 80ms cubic-bezier(0.22, 1, 0.36, 1)';
          }
        });
      }
    };

    const schedulePaint = (instant = false) => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        measureAndPaint(instant);
      });
    };

    const markTypingAndPulse = (printable: boolean) => {
      const caret = caretRef.current;
      if (caret) {
        caret.classList.add('is-typing');
        caret.classList.remove('is-idle');
      }
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (caretRef.current) {
          caretRef.current.classList.remove('is-typing');
          caretRef.current.classList.add('is-idle');
        }
      }, 400);

      if (printable && pulseRef.current) {
        pulseFlip = !pulseFlip;
        pulseRef.current.classList.remove('mm-pulse-a', 'mm-pulse-b');
        pulseRef.current.classList.add(pulseFlip ? 'mm-pulse-a' : 'mm-pulse-b');
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      if (isEligibleField(e.target) && isFeatureOn()) {
        activeEl = e.target;
        markTypingAndPulse(false);
        schedulePaint(true);
      } else {
        activeEl = null;
        hideCaret();
      }
    };

    const onFocusOut = () => {
      activeEl = null;
      hideCaret();
    };

    const onInput = (e: Event) => {
      if (e.target === activeEl) {
        schedulePaint(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeEl) return;
      const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
      markTypingAndPulse(printable || e.key === 'Enter' || e.key === 'Backspace');
      schedulePaint(false);
    };

    const onKeyUp = () => {
      if (activeEl) schedulePaint(false);
    };

    const onClick = () => {
      if (activeEl) {
        markTypingAndPulse(false);
        schedulePaint(false);
      }
    };

    const onSelectionChange = () => {
      if (activeEl) schedulePaint(false);
    };

    const onScrollOrResize = () => {
      if (activeEl) schedulePaint(true);
    };

    const onSettingChange = () => {
      const enabled = isSmoothCaretEnabled();
      document.documentElement.dataset.smoothCaret = enabled ? 'on' : 'off';
      if (!enabled) {
        hideCaret();
      } else if (isEligibleField(document.activeElement)) {
        activeEl = document.activeElement;
        schedulePaint(true);
      }
    };

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('input', onInput, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('selectionchange', onSelectionChange, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize, true);
    window.addEventListener('mm:smooth-caret-changed', onSettingChange);

    // If an eligible input is already focused on mount
    if (isEligibleField(document.activeElement) && isFeatureOn()) {
      activeEl = document.activeElement;
      schedulePaint(true);
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('selectionchange', onSelectionChange, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize, true);
      window.removeEventListener('mm:smooth-caret-changed', onSettingChange);
    };
  }, []);

  return (
    <>
      <div ref={mirrorRef} aria-hidden="true" className="mm-caret-mirror">
        <span ref={markerRef} />
      </div>
      <div
        ref={caretRef}
        aria-hidden="true"
        data-testid="global-smooth-caret"
        className="mm-global-smooth-caret is-idle"
        style={{ opacity: 0, visibility: 'hidden' }}
      >
        <span ref={pulseRef} className="mm-global-caret-pulse" />
      </div>
    </>
  );
};
