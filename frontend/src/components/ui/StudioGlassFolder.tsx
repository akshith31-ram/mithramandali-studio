/*
 * StudioGlassFolder — 100% Offline, Theme-Aware Frosted Glass Folder
 *
 * Pure React + CSS 3D hinge + procedural 2D gradient art presets (zero external URLs/CDNs).
 * Studio Upgrades:
 *   1. Live `files` prop synchronization (never stale after upload/delete/slate switch).
 *   2. Single module-level <style id="studio-glass-folder-css"> singleton injection.
 *   3. Auto-syncs dark/light tone with active palette via MutationObserver on <html>.
 *   4. Telugu Unicode safe (font-telugu on titles & sheet names).
 *   5. Custom Mithramandali "atelier" preset (Obsidian + Mithra Crimson + Mandali Gold).
 */

import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';

export type ArtRecipe = 'atelier' | 'ember' | 'dusk' | 'verdant' | 'aurora' | 'glacier';

export interface GlassFolderFile {
  id: string;
  name: string;
  subtitle?: string;
  badge?: string;
  image?: string;
  art?: ArtRecipe;
}

export interface GlassFolderMenuItem {
  id: string;
  label: string;
  danger?: boolean;
  onSelect: () => void;
}

export interface StudioGlassFolderProps {
  label: string;
  meta?: string;
  art?: ArtRecipe;
  files: GlassFolderFile[];
  width?: number;
  tone?: 'dark' | 'light' | 'auto';
  action?: 'add' | 'more' | 'none';
  menu?: GlassFolderMenuItem[];
  active?: boolean;
  onAction?: () => void;
  onOpenFolder?: () => void;
  onFileSelect?: (file: GlassFolderFile, index: number) => void;
  className?: string;
}

const ART_GRADIENTS: Record<ArtRecipe, string> = {
  atelier:
    'radial-gradient(circle at 22% 24%, rgba(229,184,92,0.52) 0%, transparent 52%), radial-gradient(circle at 82% 76%, rgba(217,68,54,0.48) 0%, transparent 56%), linear-gradient(155deg, #16181f 0%, #0b0c10 100%)',
  ember:
    'radial-gradient(circle at 25% 25%, rgba(245,158,11,0.52) 0%, transparent 52%), radial-gradient(circle at 78% 72%, rgba(220,38,38,0.44) 0%, transparent 56%), linear-gradient(155deg, #241410 0%, #100908 100%)',
  dusk:
    'radial-gradient(circle at 30% 20%, rgba(167,139,250,0.48) 0%, transparent 54%), radial-gradient(circle at 75% 80%, rgba(244,114,182,0.34) 0%, transparent 56%), linear-gradient(155deg, #191528 0%, #0b0a14 100%)',
  verdant:
    'radial-gradient(circle at 28% 22%, rgba(63,196,136,0.46) 0%, transparent 54%), radial-gradient(circle at 80% 78%, rgba(20,184,166,0.34) 0%, transparent 56%), linear-gradient(155deg, #10201a 0%, #070e0b 100%)',
  aurora:
    'radial-gradient(circle at 25% 28%, rgba(56,189,248,0.45) 0%, transparent 52%), radial-gradient(circle at 78% 72%, rgba(63,196,136,0.36) 0%, transparent 56%), linear-gradient(155deg, #0d1b26 0%, #070d14 100%)',
  glacier:
    'radial-gradient(circle at 25% 20%, rgba(148,163,184,0.44) 0%, transparent 52%), radial-gradient(circle at 78% 78%, rgba(96,165,250,0.38) 0%, transparent 56%), linear-gradient(155deg, #161f2c 0%, #0b0f17 100%)',
};

const GF_STYLE_ID = 'studio-glass-folder-css';
const GF_CSS = `
.gf-root {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  user-select: none;
}
.gf-stage {
  position: relative;
  height: 158px;
  perspective: 1100px;
}
.gf-back {
  position: absolute;
  inset: 14px 0 0 0;
  border-radius: 16px;
  border: 1px solid rgba(255,255,255,0.14);
  overflow: visible;
  box-shadow: 0 12px 30px -14px rgba(0,0,0,0.58);
}
.gf-root[data-tone="light"] .gf-back {
  border-color: rgba(24,20,16,0.14);
  box-shadow: 0 10px 26px -12px rgba(32,24,14,0.22);
}
.gf-tab {
  position: absolute;
  top: -11px;
  left: 14px;
  height: 13px;
  width: 74px;
  border-radius: 7px 7px 0 0;
  border-top: 1px solid rgba(255,255,255,0.16);
  border-left: 1px solid rgba(255,255,255,0.16);
  border-right: 1px solid rgba(255,255,255,0.16);
}
.gf-sheet {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 16px;
  height: 110px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid rgba(255,255,255,0.22);
  background: #141720;
  text-align: left;
  cursor: pointer;
  transition: transform 360ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease;
  box-shadow: 0 8px 20px -10px rgba(0,0,0,0.62);
}
.gf-root[data-tone="light"] .gf-sheet {
  background: #ffffff;
  border-color: rgba(24,20,16,0.16);
}
.gf-sheet-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.gf-sheet-name {
  font-family: "Plus Jakarta Sans", "Noto Sans Telugu", system-ui, sans-serif;
  line-height: 1.35;
}
.gf-front {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 112px;
  border-radius: 16px;
  transform-origin: 50% 100%;
  transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1), background-color 200ms ease;
  border: 1px solid rgba(255,255,255,0.18);
  background: linear-gradient(155deg, rgba(255,255,255,0.15) 0%, rgba(255,255,255,0.05) 55%, rgba(12,14,20,0.46) 100%);
  -webkit-backdrop-filter: blur(14px) saturate(145%);
  backdrop-filter: blur(14px) saturate(145%);
  box-shadow:
    inset 0 1px 0 0 rgba(255,255,255,0.34),
    inset 0 -1px 0 0 rgba(255,255,255,0.06),
    0 14px 32px -12px rgba(0,0,0,0.65);
  cursor: pointer;
}
.gf-root[data-tone="light"] .gf-front {
  border-color: rgba(24,20,16,0.15);
  background: linear-gradient(155deg, rgba(255,255,255,0.78) 0%, rgba(246,241,232,0.58) 58%, rgba(232,224,210,0.68) 100%);
  box-shadow:
    inset 0 1px 0 0 rgba(255,255,255,0.92),
    0 12px 26px -12px rgba(32,24,14,0.20);
}
.gf-root[data-open="true"] .gf-front,
.gf-stage:hover .gf-front {
  transform: rotateX(-24deg) translateY(3px);
}
.gf-title {
  font-family: "Plus Jakarta Sans", "Noto Sans Telugu", system-ui, sans-serif;
  line-height: 1.35;
}
`;

let styleInjected = false;
function ensureGlassFolderStyles(): void {
  if (styleInjected || typeof document === 'undefined') return;
  if (!document.getElementById(GF_STYLE_ID)) {
    const style = document.createElement('style');
    style.id = GF_STYLE_ID;
    style.textContent = GF_CSS;
    document.head.appendChild(style);
  }
  styleInjected = true;
}

function readDomTone(): 'dark' | 'light' {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('light') ? 'light' : 'dark';
}

export const StudioGlassFolder: React.FC<StudioGlassFolderProps> = ({
  label,
  meta,
  art = 'atelier',
  files,
  width = 248,
  tone = 'auto',
  action = 'none',
  menu = [],
  active = false,
  onAction,
  onOpenFolder,
  onFileSelect,
  className = '',
}) => {
  ensureGlassFolderStyles();

  // Live synced copy of `files` prop (fixes stale initialFiles bug)
  const [renderedFiles, setRenderedFiles] = useState<GlassFolderFile[]>(files);
  useEffect(() => {
    setRenderedFiles(files);
  }, [files]);

  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [domTone, setDomTone] = useState<'dark' | 'light'>(readDomTone);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (tone !== 'auto') return;
    const sync = () => setDomTone(readDomTone());
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-palette'],
    });
    return () => obs.disconnect();
  }, [tone]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const effectiveTone = tone === 'auto' ? domTone : tone;
  const topSheets = renderedFiles.slice(0, 4);
  const backGrad = ART_GRADIENTS[art] || ART_GRADIENTS.atelier;

  return (
    <div
      className={`gf-root ${className}`}
      style={{ width: `${width}px`, maxWidth: '100%' }}
      data-tone={effectiveTone}
      data-open={hovered || menuOpen}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      data-testid="studio-glass-folder"
    >
      <div className="gf-stage">
        {/* Back Cover + Tab */}
        <div
          className={`gf-back ${active ? 'ring-2 ring-[var(--mandali-gold)]' : ''}`}
          style={{ background: backGrad }}
        >
          <div className="gf-tab" style={{ background: backGrad }} aria-hidden="true" />
        </div>

        {/* Stacked Sheets inside folder (fan smoothly on hover) */}
        {topSheets.map((file, idx) => {
          const total = topSheets.length;
          const depth = total - 1 - idx;
          const restY = -depth * 6 - 4;
          const hoverY = -depth * 24 - 16;
          const restRot = (idx - (total - 1) / 2) * 2.1;
          const hoverRot = (idx - (total - 1) / 2) * 4.4;
          const tx = hovered || menuOpen ? (idx - (total - 1) / 2) * 8 : 0;
          const ty = hovered || menuOpen ? hoverY : restY;
          const rot = hovered || menuOpen ? hoverRot : restRot;

          return (
            <button
              key={file.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onFileSelect?.(file, idx);
              }}
              className="gf-sheet hover:z-30 hover:-translate-y-1 focus-visible:outline-2 focus-visible:outline-[var(--mandali-gold)]"
              style={{
                zIndex: 4 + idx,
                transform: `translate3d(${tx}px, ${ty}px, 0) rotate(${rot}deg)`,
              }}
              aria-label={`Open ${file.name}`}
            >
              {file.image ? (
                <img src={file.image} alt={file.name} className="gf-sheet-img" />
              ) : (
                <div
                  className="w-full h-full p-2.5 flex flex-col justify-between text-[#F4EFE6]"
                  style={{ background: ART_GRADIENTS[file.art || art] || backGrad }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="gf-sheet-name text-[10px] font-semibold truncate">{file.name}</span>
                    {file.badge && (
                      <span className="px-1.5 py-0.5 rounded-full bg-black/45 border border-white/15 text-[8px] font-mono-time uppercase shrink-0">
                        {file.badge}
                      </span>
                    )}
                  </div>
                  {file.subtitle && (
                    <span className="text-[9px] text-white/75 truncate font-telugu">
                      {file.subtitle}
                    </span>
                  )}
                </div>
              )}
            </button>
          );
        })}

        {/* Empty Folder placeholder sheet */}
        {topSheets.length === 0 && (
          <div
            className="gf-sheet pointer-events-none flex items-center justify-center text-[10px] font-mono-time uppercase tracking-wider text-white/45"
            style={{ zIndex: 4, transform: 'translateY(-6px)' }}
          >
            Empty Vault
          </div>
        )}

        {/* Frosted Translucent Front Glass Cover */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => onOpenFolder?.()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenFolder?.();
            }
          }}
          className="gf-front p-3.5 flex flex-col justify-between"
          style={{ zIndex: 20 }}
        >
          <div className="flex items-start justify-between gap-2">
            <span
              className={`px-2 py-0.5 rounded-full text-[9px] font-mono-time uppercase tracking-[0.12em] border ${
                effectiveTone === 'light'
                  ? 'bg-white/65 border-black/10 text-[#17181c]'
                  : 'bg-black/35 border-white/15 text-[#F4EFE6]/90'
              }`}
            >
              {renderedFiles.length} {renderedFiles.length === 1 ? 'item' : 'items'}
            </span>

            {action === 'add' && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onAction?.();
                }}
                aria-label={`Add item to ${label}`}
                className={`w-6 h-6 rounded-full flex items-center justify-center border cursor-pointer transition-colors ${
                  effectiveTone === 'light'
                    ? 'bg-white/80 hover:bg-white border-black/12 text-[#17181c]'
                    : 'bg-black/45 hover:bg-black/75 border-white/20 text-[#F4EFE6]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}

            {action === 'more' && (
              <div className="relative" ref={menuRef} onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label={`Options for ${label}`}
                  className={`w-6 h-6 rounded-full flex items-center justify-center border cursor-pointer transition-colors ${
                    effectiveTone === 'light'
                      ? 'bg-white/80 hover:bg-white border-black/12 text-[#17181c]'
                      : 'bg-black/45 hover:bg-black/75 border-white/20 text-[#F4EFE6]'
                  }`}
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
                {menuOpen && menu.length > 0 && (
                  <div className="absolute right-0 top-7 w-44 rounded-[12px] lg-modal p-1.5 z-50 space-y-0.5 shadow-2xl">
                    {menu.map((mi) => (
                      <button
                        key={mi.id}
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          mi.onSelect();
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-[8px] text-xs cursor-pointer transition-colors ${
                          mi.danger
                            ? 'text-[var(--status-danger)] hover:bg-[var(--mithra-red-soft)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {mi.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="min-w-0">
            <div
              className={`gf-title text-sm font-semibold truncate ${
                effectiveTone === 'light' ? 'text-[#17181c]' : 'text-[#F4EFE6]'
              }`}
            >
              {label}
            </div>
            {meta && (
              <div
                className={`text-[10px] font-mono-time truncate mt-0.5 ${
                  effectiveTone === 'light' ? 'text-[#4a4f5a]' : 'text-[#F4EFE6]/70'
                }`}
              >
                {meta}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
