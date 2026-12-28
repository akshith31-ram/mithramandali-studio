import React from 'react';
import { Check, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

export interface UndoDeleteOptions {
  /** Human-readable item name shown inside the toast, e.g. "Scene 4" or "Beat card". */
  label: string;
  /** Optional subtitle detail (e.g. "Removed from active slate"). */
  detail?: string;
  /** Called immediately when the user clicks Undo before the timer ends. */
  onUndo?: () => void | Promise<void>;
  /** Optional deferred commit callback executed if the toast expires without Undo. */
  onCommit?: () => void | Promise<void>;
  /** Countdown duration in milliseconds (default: 5000). */
  durationMs?: number;
}

/**
 * Gulp-inspired Undo Delete Toast built on existing Sonner.
 * Displays an animated hairline countdown bar with a one-click Undo action.
 */
export function showUndoDeleteToast({
  label,
  detail = 'Deleted from local studio vault',
  onUndo,
  onCommit,
  durationMs = 5000,
}: UndoDeleteOptions): string | number {
  let undone = false;
  let committed = false;

  const commitOnce = () => {
    if (undone || committed) return;
    committed = true;
    void onCommit?.();
  };

  const id = toast.custom(
    (toastId) => (
      <div
        className="relative overflow-hidden w-[336px] max-w-[calc(100vw-2rem)] rounded-[16px] lg-modal px-3.5 py-2.5 flex items-center justify-between gap-3"
        role="status"
        aria-live="polite"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-full bg-[var(--mithra-red-soft)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--status-danger)] shrink-0">
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {label}
            </div>
            <div className="text-[11px] text-[var(--text-muted)] truncate">
              {detail}
            </div>
          </div>
        </div>

        {onUndo && (
          <button
            type="button"
            onClick={async () => {
              undone = true;
              toast.dismiss(toastId);
              await onUndo();
              toast.success(`Restored ${label}`, {
                icon: <Check className="w-3.5 h-3.5 text-[var(--status-success)]" />,
                duration: 2400,
              });
            }}
            className="shrink-0 h-7 px-2.5 rounded-full lg-btn-glass text-[11px] font-semibold text-[var(--mandali-gold-ink)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer active:scale-[0.95]"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Undo</span>
          </button>
        )}

        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--mithra-red)]/85 studio-toast-progress"
          style={{ ['--undo-duration' as string]: `${durationMs}ms` }}
        />
      </div>
    ),
    {
      duration: durationMs,
      onAutoClose: commitOnce,
      onDismiss: () => {
        if (!undone) commitOnce();
      },
    }
  );

  return id;
}

/** Dispatch a short status message into the bottom Floating Live Activity Pill. */
export function emitLiveActivity(label: string, tone: 'idle' | 'active' | 'done' = 'active', durationMs = 2600): void {
  window.dispatchEvent(
    new CustomEvent('studio:live-activity', {
      detail: { label, tone, durationMs },
    })
  );
}
