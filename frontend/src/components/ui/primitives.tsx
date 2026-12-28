import React from 'react';
import { Check, Download } from 'lucide-react';
import {
  LiquidButton,
  LiquidSize,
  MetalButton,
  MetalSize,
} from '@/components/ui/LiquidGlassButton';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'gold' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'md', className, children, type = 'button', ...props }, ref) => {
    if (variant === 'primary' || variant === 'gold' || variant === 'danger') {
      const metalVariant = variant === 'gold' ? 'gold' : 'error';
      const metalSize: MetalSize = size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : 'default';
      return (
        <MetalButton
          ref={ref}
          type={type}
          variant={metalVariant}
          size={metalSize}
          className={className}
          {...props}
        >
          {children}
        </MetalButton>
      );
    }

    if (variant === 'secondary') {
      const liquidSize: LiquidSize = size === 'sm' ? 'xs' : size === 'lg' ? 'default' : 'sm';
      return (
        <LiquidButton
          ref={ref}
          type={type}
          variant="outline"
          size={liquidSize}
          className={className}
          {...props}
        >
          {children}
        </LiquidButton>
      );
    }

    // Lightweight ghost button so tiny micro-icon buttons stay crisp and never overflow
    const ghostSizes = {
      sm: 'h-7 px-3 text-xs gap-1.5',
      md: 'h-8.5 px-3.5 text-sm gap-2',
      lg: 'h-10 px-5 text-sm gap-2',
    };
    return (
      <button
        ref={ref}
        type={type}
        {...props}
        className={cn(
          'group/btn inline-flex items-center justify-center rounded-full font-medium transition-all duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mandali-gold)] whitespace-nowrap bg-transparent hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent',
          ghostSizes[size],
          className
        )}
      >
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';

// Layer 2 — Standard Material content card (NO nested backdrop-filter)
export const Panel = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => (
    <div
      ref={ref}
      {...props}
      className={cn('std-panel', className)}
    >
      {children}
    </div>
  )
);
Panel.displayName = 'Panel';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    {...props}
    className={cn(
      'w-full h-9 px-3.5 rounded-[12px] std-input text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] caret-[#D4AF37] selection:bg-[#D4AF37]/25 selection:text-white transition-all duration-200 focus:bg-white/[0.035] focus:border-[#D4AF37]/55 focus:shadow-[0_0_0_3px_rgba(212,175,55,0.10)] focus:placeholder:opacity-40 focus:outline-none',
      className
    )}
  />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    {...props}
    className={cn(
      'w-full px-3.5 py-2.5 rounded-[12px] std-input text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] caret-[#D4AF37] selection:bg-[#D4AF37]/25 selection:text-white transition-all duration-200 focus:bg-white/[0.035] focus:border-[#D4AF37]/55 focus:shadow-[0_0_0_3px_rgba(212,175,55,0.10)] focus:placeholder:opacity-40 focus:outline-none resize-none',
      className
    )}
  />
));
Textarea.displayName = 'Textarea';

export const Select: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = ({
  className,
  children,
  ...props
}) => (
  <select
    {...props}
    className={cn(
      'w-full min-w-0 h-9 px-3 rounded-full std-input text-sm text-[var(--text-primary)] truncate whitespace-nowrap focus:outline-none',
      className
    )}
  >
    {children}
  </select>
);

export const FieldLabel: React.FC<{ children: React.ReactNode; htmlFor?: string }> = ({
  children,
  htmlFor,
}) => (
  <label
    htmlFor={htmlFor}
    className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)] mb-1.5"
  >
    {children}
  </label>
);

export const Badge: React.FC<{
  children: React.ReactNode;
  tone?: 'default' | 'red' | 'gold' | 'green' | 'muted';
  dot?: boolean;
  icon?: React.ReactNode;
  className?: string;
}> = ({ children, tone = 'default', dot = false, icon, className }) => {
  const tones = {
    default: 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)]',
    red: 'bg-[var(--mithra-red-soft)] text-[#F6A1A5] border-[var(--mithra-red)]/45',
    gold: 'bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] border-[var(--mandali-gold)]/40',
    green: 'bg-emerald-500/16 text-emerald-300 border-emerald-400/30',
    muted: 'bg-transparent text-[var(--text-secondary)] border-[var(--border-subtle)]',
  };
  const dotColors = {
    default: 'bg-[var(--text-secondary)]',
    red: 'bg-[#F06268]',
    gold: 'bg-[var(--mandali-gold)]',
    green: 'bg-emerald-400',
    muted: 'bg-[var(--text-muted)]',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-medium rounded-full border leading-tight tabular-nums whitespace-nowrap',
        tones[tone],
        className
      )}
    >
      {dot && <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', dotColors[tone])} aria-hidden="true" />}
      {icon && <span className="shrink-0">{icon}</span>}
      {children}
    </span>
  );
};

export const SectionHeader: React.FC<{
  eyebrow?: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  toolbar?: React.ReactNode;
}> = ({ eyebrow, title, subtitle, actions, toolbar }) => (
  <div className="flex flex-col gap-2.5 pb-3 border-b border-[var(--border-subtle)]">
    <div className="flex items-center justify-between gap-3 flex-nowrap min-h-[40px]">
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--mandali-gold-ink)] mb-0.5 truncate">
            {eyebrow}
          </div>
        )}
        <h1 className="font-editorial text-2xl sm:text-[28px] font-semibold tracking-[-0.02em] leading-[1.12] text-[var(--text-primary)] truncate">
          {title}
        </h1>
        {subtitle && (
          <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-2xl truncate">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="shrink-0 flex items-center gap-2 flex-nowrap">{actions}</div>
      )}
    </div>
    {toolbar && (
      <div className="flex items-center justify-between gap-2 min-h-[38px] flex-nowrap">
        {toolbar}
      </div>
    )}
  </div>
);

export type ProgressRingStatus = 'idle' | 'loading' | 'done';

interface ProgressRingButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label: string;
  loadingLabel?: string;
  doneLabel?: string;
  status?: ProgressRingStatus;
  /** Progress percentage from 0 to 100. Omit while loading for a smooth indeterminate sweep. */
  progress?: number;
  variant?: 'primary' | 'gold' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
  icon?: React.ReactNode;
}

/**
 * Tide-inspired Download / Export Button featuring a crisp inline SVG progress ring
 * that animates smoothly from idle icon → radial ring → confirmation check.
 */
export const ProgressRingButton: React.FC<ProgressRingButtonProps> = ({
  label,
  loadingLabel = 'Preparing...',
  doneLabel = 'Done',
  status = 'idle',
  progress,
  variant = 'secondary',
  size = 'sm',
  icon,
  disabled,
  className,
  ...props
}) => {
  const radius = 6.5;
  const circumference = 2 * Math.PI * radius;
  const clamped = typeof progress === 'number' ? Math.max(0, Math.min(100, progress)) : null;
  const strokeOffset = clamped !== null ? circumference * (1 - clamped / 100) : circumference * 0.68;

  const visualContent =
    status === 'loading' ? (
      <svg
        width="16"
        height="16"
        viewBox="0 0 18 18"
        className={cn('shrink-0', clamped === null && 'animate-spin')}
        aria-hidden="true"
      >
        <circle
          cx="9"
          cy="9"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="2"
        />
        <circle
          cx="9"
          cy="9"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeOffset}
          transform="rotate(-90 9 9)"
          style={{ transition: 'stroke-dashoffset 180ms ease-out' }}
        />
      </svg>
    ) : status === 'done' ? (
      <Check className="w-3.5 h-3.5 text-[var(--status-success)] shrink-0" aria-hidden="true" />
    ) : (
      <span className="studio-icon-hover shrink-0">
        {icon ?? <Download className="w-3.5 h-3.5" aria-hidden="true" />}
      </span>
    );

  const text =
    status === 'loading'
      ? clamped !== null
        ? `${loadingLabel} ${Math.round(clamped)}%`
        : loadingLabel
      : status === 'done'
      ? doneLabel
      : label;

  return (
    <Button
      {...props}
      variant={variant}
      size={size}
      disabled={disabled || status === 'loading'}
      className={cn('tabular-nums', className)}
      aria-busy={status === 'loading'}
    >
      {visualContent}
      <span>{text}</span>
    </Button>
  );
};
