import React, { useEffect, useState } from 'react';
import { Palette } from 'lucide-react';
import { toast } from 'sonner';
import { extractCinemaPalette } from '@/lib/colorExtractor';

interface CinemaPaletteStripProps {
  imageUrl?: string | null;
  className?: string;
}

export const CinemaPaletteStrip: React.FC<CinemaPaletteStripProps> = ({
  imageUrl,
  className = '',
}) => {
  const [colors, setColors] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    if (!imageUrl) {
      setColors([]);
      return;
    }
    extractCinemaPalette(imageUrl, 5)
      .then((res) => {
        if (active) setColors(res);
      })
      .catch(() => {
        if (active) setColors([]);
      });
    return () => {
      active = false;
    };
  }, [imageUrl]);

  if (colors.length === 0) return null;

  const copyHex = (hex: string) => {
    navigator.clipboard?.writeText(hex).catch(() => {});
    toast.success(`Copied ${hex}`);
  };

  return (
    <div className={`space-y-1.5 ${className}`} data-testid="cinema-palette-strip">
      <div className="inline-flex items-center gap-1.5 text-[10px] font-mono-time uppercase tracking-[0.12em] text-[var(--text-muted)]">
        <Palette className="w-3 h-3 text-[#D4AF37]" />
        <span>5-Color Cinema Palette</span>
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        {colors.map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              copyHex(hex);
            }}
            title={`Click to copy ${hex}`}
            className="group flex flex-col items-center gap-1 cursor-pointer"
          >
            <span
              className="w-full h-7 rounded-md border border-white/15 shadow-sm transition-transform group-hover:scale-105"
              style={{ backgroundColor: hex }}
            />
            <span className="text-[9px] font-mono-time text-[var(--text-muted)] group-hover:text-[var(--text-primary)]">
              {hex}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
