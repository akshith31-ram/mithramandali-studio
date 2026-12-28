import React from 'react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { cn } from '@/components/ui/primitives';

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  testId?: string;
}

interface AnimatedSegmentedTabsProps<T extends string> {
  groupId: string;
  items: Array<SegmentedTabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  className?: string;
  layout?: 'horizontal' | 'vertical';
}

/**
 * Reusable Apple Liquid Glass / 21st.dev-inspired Animated Segmented Tabs.
 * Each instance wraps its own <LayoutGroup id={groupId}> so multiple tab bars
 * never collide. Snappy UI spring (stiffness: 420, damping: 34) + reduced-motion safe.
 */
export function AnimatedSegmentedTabs<T extends string>({
  groupId,
  items,
  value,
  onChange,
  size = 'sm',
  className,
  layout = 'horizontal',
}: AnimatedSegmentedTabsProps<T>) {
  const reduced = useReducedMotion();
  const isVertical = layout === 'vertical';

  return (
    <LayoutGroup id={groupId}>
      <div
        role="tablist"
        className={cn(
          isVertical
            ? 'flex flex-col gap-1 p-1.5 rounded-[16px] std-panel'
            : 'inline-flex flex-wrap items-center gap-0.5 p-1 rounded-full bg-[var(--lg-input-bg)] border border-[var(--border-subtle)]',
          className
        )}
      >
        {items.map((item) => {
          const active = value === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={item.testId}
              onClick={() => onChange(item.id)}
              className={cn(
                'relative inline-flex items-center gap-1.5 font-medium transition-colors cursor-pointer select-none whitespace-nowrap',
                isVertical ? 'w-full justify-between px-3 py-2 rounded-[11px] text-left' : 'rounded-full',
                size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-xs',
                active
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {active && (
                <motion.span
                  layoutId={`seg-pill-${groupId}`}
                  transition={
                    reduced
                      ? { duration: 0.01 }
                      : { type: 'spring', stiffness: 420, damping: 34 }
                  }
                  className={cn(
                    'absolute inset-0 -z-0 border border-[var(--lg-border)] bg-[var(--lg-nav-active-bg)] shadow-[inset_0_1px_0_0_var(--lg-rim-top)]',
                    isVertical ? 'rounded-[11px]' : 'rounded-full'
                  )}
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5 min-w-0">
                {item.icon && <span className={active ? 'text-[var(--mandali-gold)] shrink-0' : 'shrink-0'}>{item.icon}</span>}
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge !== null && (
                <span className="relative z-10 shrink-0">{item.badge}</span>
              )}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
