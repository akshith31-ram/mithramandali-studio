import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Check, Moon, Palette, Save, Sun, Type, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { setSmoothCaretEnabled, useSmoothCaretEnabled } from '@/components/ui/SmoothCaretField';
import { apiFetch } from '@/lib/api';
import {
  applyGlassMode,
  FONT_PAIRINGS,
  FontPairingId,
  GLASS_MODES,
  GlassMode,
  PaletteId,
  STUDIO_PALETTES,
} from '@/lib/theme';
import { AppSettings } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import {
  isBootSoundEnabled,
  playClapperBootSound,
  setBootSoundEnabled,
  subscribeBootSound,
} from '@/utils/studioSound';
import { MusePlacement, useStudioMusePlacement } from '@/lib/studioMuse';

const editorSchema = z.object({
  default_language: z.enum(['Tenglish', 'Telugu', 'English']),
  screenplay_font_size_px: z.coerce.number().int().min(11).max(22),
  autosave_delay_ms: z.coerce.number().int().min(300).max(10000),
  autosave_enabled: z.boolean(),
  default_paper_size: z.enum(['A4', 'Letter']),
  default_currency: z.enum(['INR', 'USD', 'EUR']),
  default_timezone: z.string().min(2).max(60),
  reduced_motion_override: z.boolean(),
});

interface AppearanceEditorTabProps {
  settings: AppSettings;
  theme: 'dark' | 'light';
  palette: PaletteId;
  fontPairing: FontPairingId;
  glassMode: GlassMode;
  onThemeChange: (t: 'dark' | 'light') => void;
  onPaletteChange: (p: PaletteId) => void;
  onFontPairingChange: (f: FontPairingId) => void;
  onGlassModeChange: (g: GlassMode) => void;
  onSettingsUpdated: (next: AppSettings) => void;
}

export const AppearanceEditorTab: React.FC<AppearanceEditorTabProps> = ({
  settings,
  theme,
  palette,
  fontPairing,
  glassMode,
  onThemeChange,
  onPaletteChange,
  onFontPairingChange,
  onGlassModeChange,
  onSettingsUpdated,
}) => {
  const form = useForm({
    resolver: zodResolver(editorSchema),
    mode: 'onTouched',
    defaultValues: {
      default_language: (['Tenglish', 'Telugu', 'English'].includes(settings.default_language)
        ? settings.default_language
        : 'Tenglish') as 'Tenglish' | 'Telugu' | 'English',
      screenplay_font_size_px: settings.screenplay_font_size_px ?? 14,
      autosave_delay_ms: settings.autosave_delay_ms ?? 900,
      autosave_enabled: settings.autosave_enabled ?? true,
      default_paper_size: (settings.default_paper_size || 'A4') as 'A4' | 'Letter',
      default_currency: (settings.default_currency || 'INR') as 'INR' | 'USD' | 'EUR',
      default_timezone: settings.default_timezone || 'Asia/Kolkata',
      reduced_motion_override: Boolean(settings.reduced_motion_override),
    },
  });

  useEffect(() => {
    form.reset({
      default_language: (['Tenglish', 'Telugu', 'English'].includes(settings.default_language)
        ? settings.default_language
        : 'Tenglish') as 'Tenglish' | 'Telugu' | 'English',
      screenplay_font_size_px: settings.screenplay_font_size_px ?? 14,
      autosave_delay_ms: settings.autosave_delay_ms ?? 900,
      autosave_enabled: settings.autosave_enabled ?? true,
      default_paper_size: (settings.default_paper_size || 'A4') as 'A4' | 'Letter',
      default_currency: (settings.default_currency || 'INR') as 'INR' | 'USD' | 'EUR',
      default_timezone: settings.default_timezone || 'Asia/Kolkata',
      reduced_motion_override: Boolean(settings.reduced_motion_override),
    });
  }, [settings]);

  const liveFontSize = Number(form.watch('screenplay_font_size_px')) || 14;
  const [bootSoundOn, setBootSoundOn] = useState(() => isBootSoundEnabled());
  const [musePlacement, setMusePlacement] = useStudioMusePlacement();
  useEffect(() => subscribeBootSound(setBootSoundOn), []);

  const [backupStatus, setBackupStatus] = useState<{
    primary_dir: string;
    secondary_dir: string;
    last_backup_at: string | null;
    backup_count: number;
    notice?: string | null;
    warning?: string | null;
  } | null>(null);
  const [secondaryBackupInput, setSecondaryBackupInput] = useState('');
  const [savingBackupDir, setSavingBackupDir] = useState(false);

  useEffect(() => {
    apiFetch<{
      primary_dir: string;
      secondary_dir: string;
      last_backup_at: string | null;
      backup_count: number;
      notice?: string | null;
      warning?: string | null;
    }>('/api/backup/status')
      .then((st) => {
        setBackupStatus(st);
        setSecondaryBackupInput(st.secondary_dir || '');
      })
      .catch(() => {});
  }, []);

  const handleSaveBackupDir = async (nextDir: string) => {
    setSavingBackupDir(true);
    try {
      await apiFetch('/api/backup/settings', {
        method: 'POST',
        body: JSON.stringify({ secondary_backup_dir: nextDir }),
      });
      setSecondaryBackupInput(nextDir);
      const st = await apiFetch<typeof backupStatus>('/api/backup/status');
      if (st) setBackupStatus(st);
      toast.success(nextDir.trim() ? 'Saved secondary backup folder' : 'Cleared secondary backup folder');
    } catch {
      toast.error('Could not save backup folder setting');
    } finally {
      setSavingBackupDir(false);
    }
  };

  const activePalette = STUDIO_PALETTES.find((p) => p.id === palette);
  const activePairing = FONT_PAIRINGS.find((f) => f.id === fontPairing);

  const handleSavePrefs = form.handleSubmit(async (vals) => {
    const updated = await apiFetch<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        theme,
        palette,
        font_pairing: fontPairing,
        ...vals,
      }),
    });
    onSettingsUpdated(updated);
    form.reset(vals);
    toast.success('Saved editor & regional preferences locally');
  });

  const smoothCaretOn = useSmoothCaretEnabled();

  return (
    <div className="space-y-5" data-testid="settings-tab-appearance">
      {/* Live Studio Preview Strip */}
      <Panel className="p-4 border-[var(--mandali-gold)]/45 space-y-2.5" data-testid="live-studio-preview">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
          <div className="flex items-center gap-2">
            <span className="text-[10px] uppercase tracking-[0.14em] text-[var(--mandali-gold-ink)] font-semibold">
              Live Studio Preview
            </span>
            <Badge tone="gold">{activePalette?.name}</Badge>
            <Badge tone="muted">{activePairing?.name}</Badge>
          </div>
          <span className="font-mono-time text-[11px] text-[var(--text-secondary)]">
            00:45:12 • 24 FPS • {liveFontSize}px
          </span>
        </div>

        <div className="p-3 rounded-[5px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-1.5">
          <div className="font-editorial text-lg font-semibold text-[var(--text-primary)] tracking-wide">
            MIDNIGHT CHAI SHORT
          </div>
          <div
            className="font-screenplay text-[var(--text-secondary)] leading-relaxed"
            style={{ fontSize: `${liveFontSize}px` }}
          >
            <div>INT. HOSTEL ROOM - NIGHT</div>
            <div className="mt-1 text-[var(--text-primary)]">
              <span className="text-[var(--mandali-gold-ink)] font-semibold">RAJU: </span>
              <span className="font-telugu">Ippudu em cheyyali? ఎగ్జామ్ టైమ్ అయింది!</span>
            </div>
          </div>
        </div>
      </Panel>

      {/* Quick Mode + 5 WCAG Filmmaker Color Palettes */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold flex items-center gap-2">
            <Palette className="w-4 h-4 text-[var(--mandali-gold)]" />
            <span>Filmmaker Color Palettes (Instant Switch • Zero Flash)</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={smoothCaretOn ? 'gold' : 'secondary'}
              onClick={() => {
                setSmoothCaretEnabled(!smoothCaretOn);
                toast.success(`Smooth Gliding Caret ${!smoothCaretOn ? 'enabled' : 'disabled'}`);
              }}
              data-testid="smooth-caret-toggle-btn"
            >
              Smooth Gliding Caret: {smoothCaretOn ? 'ON' : 'OFF'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={theme === 'dark' ? 'gold' : 'secondary'}
              onClick={() => onThemeChange('dark')}
              data-testid="mode-dark-btn"
            >
              <Moon className="w-3.5 h-3.5" /> Dark Cinema
            </Button>
            <Button
              type="button"
              size="sm"
              variant={theme === 'light' ? 'gold' : 'secondary'}
              onClick={() => onThemeChange('light')}
              data-testid="mode-light-btn"
            >
              <Sun className="w-3.5 h-3.5" /> Archival Light
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {STUDIO_PALETTES.map((pal) => {
            const active = palette === pal.id;
            const [bgBase, bgCard, accentPrimary, accentGold] = pal.swatches;
            const inkColor = pal.mode === 'light' ? '#17181c' : '#f5f3ee';
            const inkMuted = pal.mode === 'light' ? 'rgba(23,24,28,0.42)' : 'rgba(245,243,238,0.34)';

  return (
              <button
                key={pal.id}
                type="button"
                onClick={() => onPaletteChange(pal.id)}
                data-testid={`palette-card-${pal.id}`}
                className={`group p-3 rounded-[14px] border text-left transition-all cursor-pointer ${
                  active
                    ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)] ring-1 ring-[var(--mandali-gold)]/40'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)] hover:-translate-y-[1px]'
                }`}
              >
                {/* Live Mini-Card UI Preview (renders real palette tokens before applying) */}
                <div
                  className="mb-2.5 h-20 rounded-[10px] border border-white/12 p-2 flex gap-1.5 overflow-hidden"
                  style={{ backgroundColor: bgBase }}
                  aria-hidden="true"
                >
                  <div
                    className="w-7 rounded-[5px] border border-white/10 flex flex-col gap-1 p-1 shrink-0"
                    style={{ backgroundColor: bgCard }}
                  >
                    <span className="h-1.5 w-full rounded-full" style={{ backgroundColor: accentGold }} />
                    <span className="h-1 w-4/5 rounded-full" style={{ backgroundColor: inkMuted }} />
                    <span className="h-1 w-3/4 rounded-full" style={{ backgroundColor: inkMuted }} />
                    <span className="h-1 w-4/5 rounded-full" style={{ backgroundColor: inkMuted }} />
                  </div>
                  <div className="flex-1 flex flex-col justify-between gap-1 min-w-0">
                    <div
                      className="h-3.5 rounded-full px-1.5 flex items-center justify-between border border-white/10"
                      style={{ backgroundColor: bgCard }}
                    >
                      <span className="h-1 w-8 rounded-full" style={{ backgroundColor: inkColor }} />
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accentGold }} />
                    </div>
                    <div
                      className="flex-1 rounded-[6px] p-1.5 border border-white/10 flex flex-col justify-between"
                      style={{ backgroundColor: bgCard }}
                    >
                      <span className="h-1.5 w-3/4 rounded-full" style={{ backgroundColor: inkColor }} />
                      <div className="flex items-center justify-between gap-1">
                        <span className="h-1 w-1/2 rounded-full" style={{ backgroundColor: inkMuted }} />
                        <span
                          className="h-2.5 w-7 rounded-full shrink-0"
                          style={{ backgroundColor: accentPrimary }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold flex items-center gap-1.5 text-[var(--text-primary)]">
                    {active && <Check className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />}
                    {pal.name}
                  </span>
                  <Badge tone={pal.mode === 'dark' ? 'muted' : 'gold'}>{pal.mode}</Badge>
                </div>
                <div className="flex gap-1 my-1.5">
                  {pal.swatches.map((hex) => (
                    <span
                      key={hex}
                      className="h-2 flex-1 rounded-full border border-white/15"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] leading-snug">{pal.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* Glass Material Segmented Control (Clear | Tinted | Solid (Reduce Transparency)) */}
        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--text-primary)]">
                Liquid Glass Appearance (macOS Tahoe 26.1 Modes)
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Clear keeps floating chrome translucent with calm Standard Material cards; Solid removes blur completely.
              </div>
            </div>
            <div className="inline-flex flex-wrap items-center p-1 rounded-full bg-[var(--lg-input-bg)] border border-[var(--lg-border)] gap-1">
              {GLASS_MODES.map((gm) => {
                const active = glassMode === gm.id;

  return (
                  <StudioTooltip key={gm.id} label={gm.hint}>
                    <button
                      type="button"
                      onClick={() => {
                        onGlassModeChange(gm.id);
                        applyGlassMode(gm.id);
                        toast.success(`Glass appearance: ${gm.label}`);
                      }}
                      data-testid={`glass-mode-${gm.id}`}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-all active:scale-[0.96] cursor-pointer ${
                        active
                          ? 'bg-[var(--mandali-gold)] text-[#121318] font-semibold glass-btn-primary border border-white/35'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
                      }`}
                    >
                      {gm.label}
                    </button>
                  </StudioTooltip>
                );
              })}
            </div>
          </div>
        </div>

        {/* 3 Offline Self-Hosted Typography Pairings */}
        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
          <div className="text-xs font-semibold flex items-center gap-1.5 text-[var(--text-primary)]">
            <Type className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
            Offline Self-Hosted Typography Pairings (+ Noto Sans Telugu Fallback)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {FONT_PAIRINGS.map((fp) => {
              const active = fontPairing === fp.id;

  return (
                <button
                  key={fp.id}
                  type="button"
                  onClick={() => onFontPairingChange(fp.id)}
                  data-testid={`font-card-${fp.id}`}
                  className={`p-3 rounded-[6px] border text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    {active && <Check className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />}
                    {fp.name}
                  </div>
                  <div className="text-[11px] text-[var(--mandali-gold-ink)] mt-1">
                    {fp.displayLabel} • {fp.uiLabel} • {fp.scriptLabel}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-1">{fp.summary}</div>
                </button>
              );
            })}
          </div>
        </div>
      </Panel>

      {/* Editor & Regional Defaults Form (RHF + Zod) */}
      <Panel className="p-5 space-y-4">
        <div className="text-sm font-semibold">Editor & Regional Defaults</div>
        <form onSubmit={handleSavePrefs} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <FieldLabel>Default Script Language</FieldLabel>
              <Select {...form.register('default_language')} data-testid="pref-default-language">
                <option value="Tenglish">Tenglish</option>
                <option value="Telugu">Telugu</option>
                <option value="English">English</option>
              </Select>
            </div>

            <div>
              <FieldLabel>Screenplay Font Size ({liveFontSize}px)</FieldLabel>
              <input
                type="range"
                min={11}
                max={22}
                step={1}
                {...form.register('screenplay_font_size_px')}
                className="w-full accent-[var(--mandali-gold)] mt-2"
                data-testid="pref-script-font-slider"
              />
            </div>

            <div>
              <FieldLabel>Autosave Interval (ms)</FieldLabel>
              <Input
                type="number"
                min={300}
                max={10000}
                {...form.register('autosave_delay_ms')}
                data-testid="pref-autosave-ms"
              />
            </div>

            <div>
              <FieldLabel>Default Paper Size</FieldLabel>
              <Select {...form.register('default_paper_size')} data-testid="pref-paper-size">
                <option value="A4">A4</option>
                <option value="Letter">Letter</option>
              </Select>
            </div>

            <div>
              <FieldLabel>Default Currency</FieldLabel>
              <Select {...form.register('default_currency')} data-testid="pref-currency">
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
              </Select>
            </div>

            <div>
              <FieldLabel>Default Timezone</FieldLabel>
              <Input {...form.register('default_timezone')} data-testid="pref-timezone" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)] text-xs">
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" {...form.register('autosave_enabled')} className="accent-[var(--mandali-gold)]" />
                <span>Enable Background Autosave</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  {...form.register('reduced_motion_override')}
                  className="accent-[var(--mandali-gold)]"
                />
                <span>Prefer Reduced Motion</span>
              </label>
              <div className="inline-flex flex-wrap items-center gap-1.5" data-testid="toggle-studio-muse-setting">
                <span className="text-[var(--text-secondary)] mr-1">Studio Muse:</span>
                <div className="inline-flex items-center p-0.5 rounded-full bg-[var(--lg-input-bg)] border border-[var(--lg-border)] gap-0.5">
                  {(
                    [
                      { id: 'ambient-bg', label: 'Ambient Backdrop' },
                      { id: 'sidebar', label: 'Sidebar Pod' },
                      { id: 'off', label: 'Off' },
                    ] as Array<{ id: MusePlacement; label: string }>
                  ).map((opt) => {
                    const active = musePlacement === opt.id;

  return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setMusePlacement(opt.id);
                          toast.success(`Studio Particle Muse: ${opt.label}`);
                        }}
                        data-testid={`muse-placement-${opt.id}`}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-all cursor-pointer ${
                          active
                            ? 'bg-[var(--mandali-gold)] text-[#121318] font-semibold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bootSoundOn}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setBootSoundEnabled(next);
                    setBootSoundOn(next);
                    if (next) playClapperBootSound();
                  }}
                  className="accent-[var(--mandali-gold)]"
                  data-testid="pref-boot-sound-toggle"
                />
                <Volume2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                <span>Cinema Boot Sound</span>
              </label>
              {bootSoundOn && (
                <button
                  type="button"
                  onClick={() => playClapperBootSound()}
                  className="text-[11px] text-[var(--mandali-gold-ink)] underline underline-offset-2 cursor-pointer"
                >
                  Test Snap
                </button>
              )}
            </div>

            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={!form.formState.isDirty || form.formState.isSubmitting}
              data-testid="save-appearance-prefs-btn"
            >
              <Save className="w-3.5 h-3.5" /> Save Editor Preferences
            </Button>
          </div>
        </form>
      </Panel>

      {/* Compact Local & USB Automatic Backup Card */}
      <Panel className="p-5 space-y-3" data-testid="local-usb-backup-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">Local &amp; USB Backup</div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              Automatic WAL-safe SQLite backup on every app start (keeps latest 10 copies). Media files are not included.
            </div>
          </div>
          {backupStatus && (
            <Badge tone={backupStatus.warning ? 'red' : 'muted'}>
              {backupStatus.backup_count} saved
            </Badge>
          )}
        </div>

        <div className="text-[11px] font-mono-time text-[var(--text-secondary)] space-y-0.5">
          <div>Primary: {backupStatus?.primary_dir || 'C:\\Users\\akshi\\Documents\\MithramandaliStudio\\db\\backups'}</div>
          <div>Latest: {backupStatus?.last_backup_at ? backupStatus.last_backup_at.replace('T', ' ') : 'On next restart'}</div>
        </div>

        <div className="space-y-1.5 pt-1">
          <FieldLabel>Second Backup Folder (e.g., USB Drive)</FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="flex-1 min-w-[220px]"
              value={secondaryBackupInput}
              onChange={(e) => setSecondaryBackupInput(e.target.value)}
              placeholder="e.g. E:\MithramandaliBackups"
              data-testid="secondary-backup-dir-input"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={savingBackupDir}
              onClick={() => handleSaveBackupDir('')}
            >
              Clear
            </Button>
            <Button
              type="button"
              size="sm"
              variant="gold"
              disabled={savingBackupDir}
              onClick={() => handleSaveBackupDir(secondaryBackupInput)}
              data-testid="save-secondary-backup-dir-btn"
            >
              Save
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
};
