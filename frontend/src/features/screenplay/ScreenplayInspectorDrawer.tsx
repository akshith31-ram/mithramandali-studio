import React, { useState } from 'react';
import {
  CalendarPlus,
  Camera,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  MapPin,
  Plus,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { ProjectWorkspaceSummary } from '@/lib/googleWorkspace';
import {
  BeatItem,
  CharacterItem,
  ModuleId,
  SceneItem,
  ShotItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Select } from '@/components/ui/primitives';
import { SmoothCaretTextarea } from '@/components/ui/SmoothCaretField';
import { SceneFxStrip } from '@/screenplay/SceneFxStrip';
import { FxCategory, FxPosition, SceneFxCue } from '@/screenplay/useFxCues';
import { formatSecShort } from './screenplayUtils';

interface Props {
  scene: SceneItem;
  beats: BeatItem[];
  locations: WorldItem[];
  characters: CharacterItem[];
  scriptCharacterNames: string[];
  linkedShots: ShotItem[];
  workspace: ProjectWorkspaceSummary | null;
  fxCues?: SceneFxCue[];
  onAddFx?: (payload: {
    scene_id: string;
    beat_id?: string | null;
    position: FxPosition;
    category: FxCategory;
    label: string;
    notes?: string;
  }) => Promise<unknown>;
  onPatchFx?: (
    cueId: string,
    patch: Partial<Pick<SceneFxCue, 'position' | 'category' | 'label' | 'notes' | 'is_applied'>>
  ) => Promise<unknown>;
  onMoveReorderFx?: (updates: import('@/screenplay/useFxCues').FxReorderUpdate[]) => Promise<unknown>;
  onDeleteFx?: (cueId: string) => Promise<unknown>;
  onPatchScene: (patch: Partial<SceneItem>) => void;
  onChangeLocalScene: (patch: Partial<SceneItem>) => void;
  onInsertQuickCue: (name: string) => void;
  onAddShot: () => void;
  onOpenDrivePicker: () => void;
  onOpenCalendarModal: () => void;
  onDeleteDriveLink: (linkId: string) => Promise<void>;
  onNavigate: (m: ModuleId) => void;
  onClose: () => void;
}

export const ScreenplayInspectorDrawer: React.FC<Props> = ({
  scene,
  beats,
  locations,
  characters,
  scriptCharacterNames,
  linkedShots,
  workspace,
  fxCues,
  onAddFx,
  onPatchFx,
  onMoveReorderFx,
  onDeleteFx,
  onPatchScene,
  onChangeLocalScene,
  onInsertQuickCue,
  onAddShot,
  onOpenDrivePicker,
  onOpenCalendarModal,
  onDeleteDriveLink,
  onNavigate,
  onClose,
}) => {
  const [openSec, setOpenSec] = useState<'meta' | 'notes' | 'bridges' | 'fx' | 'cues'>('meta');

  const mergedCueNames = Array.from(
    new Set([
      ...characters.map((c) => c.name.trim().toUpperCase()),
      ...scriptCharacterNames.map((n) => n.trim().toUpperCase()),
    ])
  ).filter(Boolean);

  const selectedLoc = locations.find((l) => l.id === scene.location_id);
  const attachedFiles = (workspace?.drive_attachments || []).filter(
    (att) => att.metadata?.target_type === 'scene' && att.metadata?.target_id === scene.id
  );

  const applyLocationToSlugline = () => {
    if (!selectedLoc) return;
    const intExt = scene.int_ext || 'INT.';
    const tod = scene.time_of_day || 'DAY';
    const locTxt = selectedLoc.name.trim().toUpperCase();
    const nextSlug = `${intExt} ${locTxt} - ${tod}`;
    onChangeLocalScene({ location_text: locTxt, slugline: nextSlug });
    onPatchScene({ location_text: locTxt, slugline: nextSlug });
  };

  return (
    <aside className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden text-xs">
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--mandali-gold-ink)]">
            Scene {scene.scene_number} Inspector
          </div>
          <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[200px]">
            {scene.scene_title || scene.slugline}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          title="Collapse Inspector"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Accordion 1: Scene Metadata & Dual Runtime */}
      <div className="border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setOpenSec(openSec === 'meta' ? 'notes' : 'meta')}
          className="w-full flex items-center justify-between px-3.5 py-2 text-left font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <span>Scene Metadata & Pacing</span>
          {openSec === 'meta' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {openSec === 'meta' && (
          <div className="px-3.5 pb-3.5 space-y-2.5">
            <div>
              <FieldLabel>Scene Title (Optional)</FieldLabel>
              <Input
                value={scene.scene_title || ''}
                placeholder="e.g., Hostel Alarm Panic"
                onChange={(e) => onChangeLocalScene({ scene_title: e.target.value })}
                onBlur={(e) => onPatchScene({ scene_title: e.target.value })}
                className="font-telugu"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>Act / Sequence</FieldLabel>
                <Input
                  value={scene.act_label}
                  onChange={(e) => onChangeLocalScene({ act_label: e.target.value })}
                  onBlur={(e) => onPatchScene({ act_label: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={scene.status}
                  onChange={(e) => onPatchScene({ status: e.target.value })}
                >
                  {['Draft', 'Revised', 'Locked', 'Ready for Shoot'].map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Dual Runtime Metrics */}
            <div className="p-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">Script Pace (words):</span>
                <span className="font-mono-time font-semibold text-[var(--mandali-gold-ink)]">
                  ~{formatSecShort(scene.script_pace_seconds ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--text-muted)]">Beat Target (sec):</span>
                <Input
                  type="number"
                  min={1}
                  value={scene.estimated_duration_sec}
                  onChange={(e) => onPatchScene({ estimated_duration_sec: Number(e.target.value) || 30 })}
                  className="h-7 w-20 text-right font-mono-time"
                />
              </div>
            </div>

            <div>
              <FieldLabel>Linked Beat Card</FieldLabel>
              <Select
                value={scene.beat_id || ''}
                onChange={(e) => onPatchScene({ beat_id: e.target.value || null })}
              >
                <option value="">None</option>
                {beats.map((b) => (
                  <option key={b.id} value={b.id}>{b.title}</option>
                ))}
              </Select>
            </div>

            <div>
              <FieldLabel>Linked World Location</FieldLabel>
              <div className="flex gap-1.5">
                <Select
                  value={scene.location_id || ''}
                  onChange={(e) => onPatchScene({ location_id: e.target.value || null })}
                >
                  <option value="">None</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </Select>
                {selectedLoc && (
                  <Button
                    size="sm"
                    variant="gold"
                    type="button"
                    onClick={applyLocationToSlugline}
                    title="Apply World Location to Slugline"
                  >
                    <MapPin className="w-3 h-3" /> Apply
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Accordion 2: Summary, Director Notes & Tags */}
      <div className="border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setOpenSec(openSec === 'notes' ? 'bridges' : 'notes')}
          className="w-full flex items-center justify-between px-3.5 py-2 text-left font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <span>Summary, Director Notes & Tags</span>
          {openSec === 'notes' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {openSec === 'notes' && (
          <div className="px-3.5 pb-3.5 space-y-2.5">
            <div>
              <FieldLabel>Beat Summary / Logline</FieldLabel>
              <SmoothCaretTextarea
                minRows={2}
                value={scene.description}
                placeholder="High-level scene purpose (separate from script action lines)…"
                onChange={(e) => onChangeLocalScene({ description: e.target.value })}
                onBlur={(e) => onPatchScene({ description: e.target.value })}
                className="w-full rounded-[12px] std-input px-3 py-2 text-xs text-[var(--text-primary)] font-telugu focus:outline-none"
              />
            </div>
            <div>
              <FieldLabel>Director / Camera Notes</FieldLabel>
              <SmoothCaretTextarea
                minRows={2}
                value={scene.notes}
                placeholder="Lens, blocking, or performance notes…"
                onChange={(e) => onChangeLocalScene({ notes: e.target.value })}
                onBlur={(e) => onPatchScene({ notes: e.target.value })}
                className="w-full rounded-[12px] std-input px-3 py-2 text-xs text-[var(--text-primary)] font-telugu focus:outline-none"
              />
            </div>
            <div>
              <FieldLabel>Tags (comma separated)</FieldLabel>
              <Input
                value={scene.tags}
                placeholder="night, hostel, comedy"
                onChange={(e) => onChangeLocalScene({ tags: e.target.value })}
                onBlur={(e) => onPatchScene({ tags: e.target.value })}
              />
            </div>
          </div>
        )}
      </div>

      {/* Accordion 3: Production Bridges */}
      <div className="border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setOpenSec(openSec === 'bridges' ? 'cues' : 'bridges')}
          className="w-full flex items-center justify-between px-3.5 py-2 text-left font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <span>Production Bridges ({linkedShots.length} {linkedShots.length === 1 ? 'shot' : 'shots'})</span>
          {openSec === 'bridges' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {openSec === 'bridges' && (
          <div className="px-3.5 pb-3.5 space-y-2.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">Linked Shots</span>
                <Button size="sm" variant="gold" onClick={onAddShot}>
                  <Plus className="w-3 h-3" /> Add Shot
                </Button>
              </div>
              {linkedShots.length === 0 ? (
                <div className="text-[11px] text-[var(--text-muted)]">
                  Select script text for BubbleMenu "Spawn Shot" or click + Add Shot.
                </div>
              ) : (
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {linkedShots.map((sh) => (
                    <button
                      key={sh.id}
                      type="button"
                      onClick={() => onNavigate('shot-list')}
                      className="w-full text-left px-2 py-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--mandali-gold)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Camera className="w-3 h-3 text-[var(--mandali-gold)] shrink-0" />
                        <span className="font-mono-time font-semibold">{sh.shot_number}</span>
                        <span className="truncate text-[var(--text-secondary)]">{sh.title}</span>
                      </div>
                      <Badge tone="muted">{sh.shot_size}</Badge>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
              <Button size="sm" variant="secondary" onClick={onOpenDrivePicker}>
                <FolderOpen className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Attach Drive File
              </Button>
              <Button size="sm" variant="secondary" onClick={onOpenCalendarModal}>
                <CalendarPlus className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                {workspace?.calendar_events.some((e) => e.local_entity_id === `scene:${scene.id}`)
                  ? 'Update Shoot on Calendar'
                  : 'Add Shoot to Calendar'}
              </Button>
            </div>

            {attachedFiles.length > 0 && (
              <div className="space-y-1 pt-1">
                {attachedFiles.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]"
                  >
                    <a
                      href={att.google_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-[var(--mandali-gold-ink)] hover:underline truncate inline-flex items-center gap-1"
                    >
                      {att.title} <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    <button
                      type="button"
                      onClick={() => onDeleteDriveLink(att.id)}
                      className="text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Accordion 3.5: Effects & Transitions (PRE | IN | POST) */}
      {fxCues && onAddFx && onPatchFx && onDeleteFx && (
        <div className="border-b border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setOpenSec(openSec === 'fx' ? 'meta' : 'fx')}
            className="w-full flex items-center justify-between px-3.5 py-2 text-left font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" /> Effects &amp; Transitions
            </span>
            {openSec === 'fx' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
          {openSec === 'fx' && (
            <div className="px-3 pb-3">
              <SceneFxStrip
                sceneId={scene.id}
                cues={fxCues}
                defaultExpanded={true}
                compact={true}
                stacked={true}
                onAdd={onAddFx}
                onPatch={onPatchFx}
                onMoveReorder={onMoveReorderFx}
                onDelete={onDeleteFx}
              />
            </div>
          )}
        </div>
      )}

      {/* Accordion 4: Quick Cue Strip */}
      <div>
        <button
          type="button"
          onClick={() => setOpenSec(openSec === 'cues' ? 'meta' : 'cues')}
          className="w-full flex items-center justify-between px-3.5 py-2 text-left font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Quick Cue Strip
          </span>
          {openSec === 'cues' ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </button>
        {openSec === 'cues' && (
          <div className="px-3.5 pb-3.5 flex flex-wrap gap-1.5">
            {mergedCueNames.length === 0 ? (
              <span className="text-[11px] text-[var(--text-muted)]">No characters added yet.</span>
            ) : (
              mergedCueNames.map((nm) => (
                <button
                  key={nm}
                  type="button"
                  onClick={() => onInsertQuickCue(nm)}
                  className="px-2 py-1 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] font-screenplay uppercase text-[11px] text-[var(--text-primary)] cursor-pointer"
                >
                  + {nm}
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
