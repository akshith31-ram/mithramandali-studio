import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import type { LucideIcon } from "lucide-react";

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

export interface ExpandableTab {
  title: string;
  icon: LucideIcon;
  type?: never;
}

export interface ExpandableSeparator {
  type: "separator";
  title?: never;
  icon?: never;
}

export type TabItem = ExpandableTab | ExpandableSeparator;

export interface ExpandableTabsProps {
  tabs: TabItem[];
  className?: string;
  activeColor?: string;
  activeIndex?: number | null;
  collapseOnOutsideClick?: boolean;
  onChange?: (index: number | null) => void;
}

const buttonVariants = {
  initial: {
    gap: 0,
    paddingLeft: ".55rem",
    paddingRight: ".55rem",
  },
  animate: (isSelected: boolean) => ({
    gap: isSelected ? ".45rem" : 0,
    paddingLeft: isSelected ? ".9rem" : ".55rem",
    paddingRight: isSelected ? ".9rem" : ".55rem",
  }),
};

const spanVariants = {
  initial: { width: 0, opacity: 0 },
  animate: { width: "auto", opacity: 1 },
  exit: { width: 0, opacity: 0 },
};

const transition = { delay: 0.04, type: "spring" as const, bounce: 0, duration: 0.45 };

export function ExpandableTabs({
  tabs,
  className,
  activeColor = "text-[#D4AF37]",
  activeIndex,
  collapseOnOutsideClick = false,
  onChange,
}: ExpandableTabsProps) {
  const [internalSelected, setInternalSelected] = React.useState<number | null>(null);
  const selected = activeIndex !== undefined ? activeIndex : internalSelected;
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!collapseOnOutsideClick) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (activeIndex === undefined) setInternalSelected(null);
        onChange?.(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [collapseOnOutsideClick, activeIndex, onChange]);

  const handleSelect = (index: number) => {
    if (activeIndex === undefined) setInternalSelected(index);
    onChange?.(index);
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.03] p-1 shadow-sm backdrop-blur-md",
        className
      )}
    >
      {tabs.map((tab, index) => {
        if (tab.type === "separator") {
          return (
            <div
              key={`separator-${index}`}
              className="mx-0.5 h-5 w-px bg-white/10"
              aria-hidden="true"
            />
          );
        }

        const Icon = tab.icon;
        const isSelected = selected === index;
        return (
          <motion.button
            key={tab.title}
            type="button"
            variants={buttonVariants}
            initial={false}
            animate="animate"
            custom={isSelected}
            onClick={() => handleSelect(index)}
            transition={transition}
            className={cn(
              "relative flex items-center rounded-xl py-1.5 text-xs font-medium transition-colors duration-200 cursor-pointer",
              isSelected
                ? cn("bg-[#D4AF37]/15 border border-[#D4AF37]/30", activeColor)
                : "border border-transparent text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
            )}
          >
            <Icon size={16} className="shrink-0" />
            <AnimatePresence initial={false}>
              {isSelected && (
                <motion.span
                  variants={spanVariants}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  transition={transition}
                  className="overflow-hidden whitespace-nowrap"
                >
                  {tab.title}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        );
      })}
    </div>
  );
}
