import * as React from "react";

export const LIQUID_GLASS_FILTER_ID = "mm-liquid-glass-filter";

/**
 * Mount ONCE at the root of App.tsx so every LiquidButton across the studio
 * shares a single GPU-compiled SVG optical refraction filter (60fps WebView2 safe).
 */
export function LiquidGlassFilterDefs() {
  return (
    <svg aria-hidden="true" className="hidden" width="0" height="0" focusable="false">
      <defs>
        <filter
          id={LIQUID_GLASS_FILTER_ID}
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.05 0.05"
            numOctaves="1"
            seed="1"
            result="turbulence"
          />
          <feGaussianBlur in="turbulence" stdDeviation="2" result="blurredNoise" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="blurredNoise"
            scale="70"
            xChannelSelector="R"
            yChannelSelector="B"
            result="displaced"
          />
          <feGaussianBlur in="displaced" stdDeviation="4" result="finalBlur" />
          <feComposite in="finalBlur" in2="finalBlur" operator="over" />
        </filter>
      </defs>
    </svg>
  );
}

export type LiquidVariant = "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
export type LiquidSize = "xs" | "sm" | "default" | "lg" | "xl" | "xxl" | "icon";

const LIQUID_VARIANT_CLASSES: Record<LiquidVariant, string> = {
  default: "bg-transparent hover:scale-[1.04] duration-300 transition text-foreground",
  destructive: "bg-destructive/90 text-white hover:bg-destructive",
  outline: "border border-border bg-background/40 hover:bg-accent/60 text-foreground",
  secondary: "bg-secondary/80 text-secondary-foreground hover:bg-secondary",
  ghost: "hover:bg-accent/60 text-foreground",
  link: "text-primary underline-offset-4 hover:underline",
};

const LIQUID_SIZE_CLASSES: Record<LiquidSize, string> = {
  xs: "h-7 text-[11px] gap-1.5 px-3",
  sm: "h-8 text-xs gap-1.5 px-4",
  default: "h-9 px-4 py-2 text-xs",
  lg: "h-10 px-6 text-sm",
  xl: "h-12 px-8 text-sm",
  xxl: "h-14 px-10 text-base",
  icon: "size-9",
};

export interface LiquidButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: LiquidVariant;
  size?: LiquidSize;
}

export const LiquidButton = React.forwardRef<HTMLButtonElement, LiquidButtonProps>(
  ({ className = "", variant = "default", size = "default", children, type = "button", ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        data-slot="liquid-button"
        className={`relative inline-flex items-center justify-center cursor-pointer gap-2 whitespace-nowrap rounded-full font-medium transition-[color,box-shadow,transform] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring ${LIQUID_VARIANT_CLASSES[variant]} ${LIQUID_SIZE_CLASSES[size]} ${className}`}
        {...props}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 z-0 h-full w-full rounded-full shadow-[0_0_6px_rgba(0,0,0,0.03),0_2px_6px_rgba(0,0,0,0.08),inset_3px_3px_0.5px_-3px_rgba(0,0,0,0.9),inset_-3px_-3px_0.5px_-3px_rgba(0,0,0,0.85),inset_1px_1px_1px_-0.5px_rgba(0,0,0,0.6),inset_-1px_-1px_1px_-0.5px_rgba(0,0,0,0.6),inset_0_0_6px_6px_rgba(0,0,0,0.12),inset_0_0_2px_2px_rgba(0,0,0,0.06),0_0_12px_rgba(255,255,255,0.15)] transition-all dark:shadow-[0_0_8px_rgba(0,0,0,0.03),0_2px_6px_rgba(0,0,0,0.08),inset_3px_3px_0.5px_-3.5px_rgba(255,255,255,0.09),inset_-3px_-3px_0.5px_-3.5px_rgba(255,255,255,0.85),inset_1px_1px_1px_-0.5px_rgba(255,255,255,0.6),inset_-1px_-1px_1px_-0.5px_rgba(255,255,255,0.6),inset_0_0_6px_6px_rgba(255,255,255,0.12),inset_0_0_2px_2px_rgba(255,255,255,0.06),0_0_12px_rgba(0,0,0,0.15)]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 isolate -z-10 h-full w-full overflow-hidden rounded-full backdrop-blur-md bg-white/[0.06] border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-colors group-hover:bg-white/[0.11]"
        />
        <span className="pointer-events-none relative z-10 inline-flex items-center gap-2">
          {children}
        </span>
      </button>
    );
  }
);
LiquidButton.displayName = "LiquidButton";

export type MetalColorVariant = "default" | "primary" | "success" | "error" | "gold" | "bronze";
export type MetalSize = "sm" | "default" | "lg";

export interface MetalButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: MetalColorVariant;
  size?: MetalSize;
}

const METAL_SIZE_CLASSES: Record<MetalSize, string> = {
  sm: "h-8 px-4 text-xs",
  default: "h-9 px-4 text-xs",
  lg: "h-10 px-5 text-sm",
};

const METAL_COLORS: Record<MetalColorVariant, string> = {
  default:
    "rounded-full bg-foreground/10 border border-border/60 text-foreground hover:bg-foreground/15 active:scale-[0.98]",
  primary:
    "rounded-full bg-foreground/10 border border-border/60 text-foreground hover:bg-foreground/15 active:scale-[0.98]",
  bronze:
    "rounded-full bg-foreground/10 border border-border/60 text-foreground hover:bg-foreground/15 active:scale-[0.98]",
  success:
    "rounded-full bg-emerald-600 text-white hover:bg-emerald-500 active:scale-[0.98] shadow-sm",
  error:
    "rounded-full bg-[#C41E3A] text-white hover:bg-[#D62846] active:scale-[0.98] shadow-sm",
  gold:
    "rounded-full bg-[#D4AF37] text-[#111215] hover:bg-[#E0BE4C] active:scale-[0.98] shadow-sm",
};

export const MetalButton = React.forwardRef<HTMLButtonElement, MetalButtonProps>(
  ({ children, className = "", variant = "default", size = "default", type = "button", disabled, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled}
        className={`inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 cursor-pointer disabled:pointer-events-none disabled:opacity-50 ${METAL_SIZE_CLASSES[size]} ${METAL_COLORS[variant]} ${className}`}
        {...props}
      >
        {children}
      </button>
    );
  }
);
MetalButton.displayName = "MetalButton";
