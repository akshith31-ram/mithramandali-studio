import React from 'react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { cn } from '@/components/ui/primitives';

export interface GlassTabRailItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  count?: number | string;
  disabled?: boolean;
  testId?: string;
}

export interface GlassTabRailProps {
  layoutId: string;
  items: GlassTabRailItem[];
  activeId: string;
  onChange: (id: string) => void;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Shared reusable glassmorphism tab rail extracted verbatim from Story Lab's
 * tab row (A. Idea Vault ... G. Storylines & Plot).
 * Unique layoutId + LayoutGroup per instance prevents spring collisions.
 */
export const GlassTabRail: React.FC<GlassTabRailProps> = ({
  layoutId,
  items,
  activeId,
  onChange,
  size = 'md',
  className,
}) => {
  const reduced = useReducedMotion();

  return (
    <LayoutGroup id={layoutId}>
      <div
        role="tablist"
        className={cn(
          'inline-flex max-w-full flex-nowrap items-center gap-0.5 p-1 rounded-full bg-[var(--lg-input-bg)] border border-[var(--border-subtle)] overflow-x-auto no-scrollbar',
          className
        )}
      >
        {items.map((item) => {
          const active = activeId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={item.disabled}
              data-testid={item.testId}
              onClick={() => onChange(item.id)}
              className={cn(
                'relative inline-flex items-center gap-1.5 rounded-full font-medium transition-colors cursor-pointer select-none whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed',
                size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3.5 py-1.5 text-xs',
                active
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {active && (
                <motion.span
                  layoutId={layoutId}
                  transition={
                    reduced
                      ? { duration: 0.01 }
                      : { type: 'spring', stiffness: 420, damping: 34 }
                  }
                  className="absolute inset-0 -z-0 rounded-full border border-[var(--lg-border)] bg-[var(--lg-nav-active-bg)] shadow-[inset_0_1px_0_0_var(--lg-rim-top)]"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5 min-w-0">
                {item.icon && (
                  <span className={active ? 'text-[var(--mandali-gold)] shrink-0' : 'shrink-0'}>
                    {item.icon}
                  </span>
                )}
                <span className="truncate font-telugu">{item.label}</span>
              </span>
              {item.count !== undefined && item.count !== null && (
                <span
                  className={cn(
                    'relative z-10 shrink-0 px-1.5 py-0.5 rounded-full font-mono-time text-[10px] leading-none',
                    active
                      ? 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                  )}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
};
