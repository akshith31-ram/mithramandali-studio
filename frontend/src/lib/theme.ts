export type PaletteId =
  | 'mithra-obsidian'
  | '35mm-noir'
  | 'anamorphic-slate'
  | 'celluloid-oled'
  | 'archival-paper';

export type FontPairingId =
  | 'editorial-cinema'
  | 'linear-precision'
  | 'classic-script';

export type GlassMode = 'clear' | 'tinted' | 'solid';

export const GLASS_MODES: Array<{ id: GlassMode; label: string; hint: string }> = [
  { id: 'clear', label: 'Clear', hint: 'macOS Tahoe 26.1 Liquid Glass chrome + calm Standard Material content cards' },
  { id: 'tinted', label: 'Tinted', hint: 'Higher-opacity frosted backing for extra text readability' },
  { id: 'solid', label: 'Solid (Reduce Transparency)', hint: 'Solid high-contrast surfaces with zero backdrop blur' },
];

export function getSavedGlassMode(): GlassMode {
  try {
    const raw = localStorage.getItem('mm_glass_mode');
    if (raw === 'clear' || raw === 'tinted' || raw === 'solid') return raw;
    if (raw === 'liquid') return 'clear';
    if (raw === 'subtle') return 'tinted';
  } catch {
    // ignore storage errors
  }
  return 'clear';
}

export function applyGlassMode(mode: GlassMode): void {
  document.documentElement.setAttribute('data-glass-mode', mode);
  try {
    localStorage.setItem('mm_glass_mode', mode);
  } catch {
    // ignore storage errors
  }
}

export interface StudioPaletteSpec {
  id: PaletteId;
  name: string;
  mode: 'dark' | 'light';
  subtitle: string;
  swatches: [string, string, string, string];
}

export const STUDIO_PALETTES: StudioPaletteSpec[] = [
  {
    id: 'mithra-obsidian',
    name: 'Mithra Obsidian',
    mode: 'dark',
    subtitle: 'Luminous charcoal, Mithra Crimson & Mandali Gold Liquid Glass',
    swatches: ['#0C0E14', '#161A26', '#8F171B', '#D1A75A'],
  },
  {
    id: '35mm-noir',
    name: '35mm Tungsten Noir',
    mode: 'dark',
    subtitle: 'Warm darkroom sepia, espresso glass & tungsten amber',
    swatches: ['#100C09', '#1D1611', '#A31B21', '#E0A958'],
  },
  {
    id: 'anamorphic-slate',
    name: 'Anamorphic Slate',
    mode: 'dark',
    subtitle: 'Midnight sapphire steel, slate glass & champagne gold',
    swatches: ['#090E18', '#131C2B', '#9E1A22', '#D6B46E'],
  },
  {
    id: 'celluloid-oled',
    name: 'Celluloid OLED Black',
    mode: 'dark',
    subtitle: 'Deep cinema black with luminous crystal specular rims',
    swatches: ['#020305', '#101218', '#B81D24', '#E4BA66'],
  },
  {
    id: 'archival-paper',
    name: 'Archival Script Paper',
    mode: 'light',
    subtitle: 'Warm pearl daylight glass, crisp ink & deep brass accents',
    swatches: ['#F3EEE4', '#FFFFFF', '#8F171B', '#825E1B'],
  },
];

export interface FontPairingSpec {
  id: FontPairingId;
  name: string;
  summary: string;
  displayLabel: string;
  uiLabel: string;
  scriptLabel: string;
}

export const FONT_PAIRINGS: FontPairingSpec[] = [
  {
    id: 'editorial-cinema',
    name: 'Editorial Cinema',
    summary: 'Cormorant Garamond display + Plus Jakarta Sans UI + Courier Prime + Noto Sans Telugu',
    displayLabel: 'Cormorant',
    uiLabel: 'Plus Jakarta Sans',
    scriptLabel: 'Courier Prime + Noto Sans Telugu',
  },
  {
    id: 'linear-precision',
    name: 'Studio Precision',
    summary: 'Space Grotesk headings + Plus Jakarta Sans UI + JetBrains Mono / Courier Prime + Noto Sans Telugu',
    displayLabel: 'Space Grotesk',
    uiLabel: 'Plus Jakarta Sans',
    scriptLabel: 'JetBrains Mono / Courier Prime + Noto Sans Telugu',
  },
  {
    id: 'classic-script',
    name: 'Classic Title Card',
    summary: 'Cinzel film titles + Plus Jakarta Sans UI + Courier Prime + Noto Sans Telugu',
    displayLabel: 'Cinzel',
    uiLabel: 'Plus Jakarta Sans',
    scriptLabel: 'Courier Prime + Noto Sans Telugu',
  },
];

export function applyThemeTokens(paletteId: PaletteId, fontId: FontPairingId): 'dark' | 'light' {
  const spec = STUDIO_PALETTES.find((p) => p.id === paletteId) || STUDIO_PALETTES[0];
  const root = document.documentElement;
  root.setAttribute('data-palette', spec.id);
  root.setAttribute('data-fonts', fontId);
  root.classList.remove('dark', 'light');
  root.classList.add(spec.mode);
  try {
    localStorage.setItem('mm_palette', spec.id);
    localStorage.setItem('mm_fonts', fontId);
  } catch {
    // ignore storage quota
  }
  return spec.mode;
}
