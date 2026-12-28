import React, { useState, useRef, useLayoutEffect, useEffect, cloneElement } from 'react';

export type LimelightNavItem = {
  id: string | number;
  icon: React.ReactElement<{ className?: string; strokeWidth?: number }>;
  label: string;
  accentColor?: string;
  onClick?: () => void;
};

type LimelightNavProps = {
  items: LimelightNavItem[];
  activeIndex?: number;
  defaultActiveIndex?: number;
  onTabChange?: (index: number) => void;
  leftSlot?: React.ReactNode;
  className?: string;
};

export const LimelightNav = ({
  items,
  activeIndex: controlledIndex,
  defaultActiveIndex = 0,
  onTabChange,
  leftSlot,
  className = '',
}: LimelightNavProps) => {
  const [internalIndex, setInternalIndex] = useState(defaultActiveIndex);
  const [isReady, setIsReady] = useState(false);
  const navItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const limelightRef = useRef<HTMLDivElement | null>(null);

  const activeIndex = controlledIndex !== undefined ? controlledIndex : internalIndex;

  const updateLimelightPosition = () => {
    const limelight = limelightRef.current;
    const activeItem = navItemRefs.current[activeIndex];
    if (limelight && activeItem) {
      const newLeft = activeItem.offsetLeft + activeItem.offsetWidth / 2 - limelight.offsetWidth / 2;
      limelight.style.left = `${newLeft}px`;
      if (!isReady) {
        requestAnimationFrame(() => setIsReady(true));
      }
    }
  };

  useLayoutEffect(() => {
    if (items.length === 0) return;
    updateLimelightPosition();
  }, [activeIndex, items.length]);

  useEffect(() => {
    const handleResize = () => updateLimelightPosition();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [activeIndex, items.length]);

  if (items.length === 0) return null;

  const handleItemClick = (index: number, itemOnClick?: () => void) => {
    if (controlledIndex === undefined) {
      setInternalIndex(index);
    }
    onTabChange?.(index);
    itemOnClick?.();
  };

  return (
    <div className="max-w-full overflow-x-auto no-scrollbar">
    <nav
      aria-label="Project Modules"
      className={`relative inline-flex items-center h-[52px] rounded-full px-3 backdrop-blur-md border border-[var(--lg-border)] select-none text-[var(--text-primary)] shadow-[0_10px_30px_rgba(0,0,0,0.38)] shrink-0 ${className}`}
      style={{
        backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 88%, transparent)',
      }}
    >
      {leftSlot && (
        <>
          <div className="relative z-20 flex items-center pr-2">{leftSlot}</div>
          <div className="h-5 w-px bg-[var(--lg-border)] mx-1 shrink-0" />
        </>
      )}

      {items.map(({ id, icon, label, onClick }, index) => {
        const isActive = activeIndex === index;
        return (
          <button
            key={id}
            type="button"
            ref={(el) => {
              navItemRefs.current[index] = el;
            }}
            className="group relative z-20 flex h-full cursor-pointer items-center justify-center px-3.5 transition-colors focus:outline-none"
            onClick={() => handleItemClick(index, onClick)}
            aria-label={label}
            aria-current={isActive ? 'page' : undefined}
          >
            {cloneElement(icon, {
              strokeWidth: isActive ? 2.1 : 1.75,
              className: `w-[19px] h-[19px] transition-opacity duration-150 ${
                isActive ? 'opacity-100 text-[#D4AF37]' : 'opacity-45 group-hover:opacity-85'
              } ${icon.props.className || ''}`,
            })}

            {/* Downward Hover Tooltip */}
            <span className="pointer-events-none absolute top-full mt-2 left-1/2 -translate-x-1/2 z-50 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11px] font-medium tracking-wide bg-[#14161D]/95 text-[#F5F2EB] border border-white/14 shadow-xl opacity-0 -translate-y-1 transition-all duration-150 group-hover:opacity-100 group-hover:translate-y-0">
              {label}
            </span>
          </button>
        );
      })}

      {/* Mandali Gold Spotlight Top Bar + Cone Beam */}
      <div
        ref={limelightRef}
        className={`pointer-events-none absolute top-0 z-10 w-10 h-[3px] rounded-full bg-[#D4AF37] shadow-[0_0_14px_rgba(212,175,55,0.85)] ${
          isReady ? 'transition-[left] duration-300 ease-out motion-reduce:transition-none' : ''
        }`}
        style={{ left: '-999px' }}
      >
        <div className="absolute left-[-35%] top-[3px] w-[170%] h-11 [clip-path:polygon(5%_100%,25%_0,75%_0,95%_100%)] bg-gradient-to-b from-[#D4AF37]/30 via-[#D4AF37]/10 to-transparent pointer-events-none" />
      </div>
    </nav>
    </div>
  );
};
