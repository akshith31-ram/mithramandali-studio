import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Clapperboard, Copy, Film, Minus, Plus, Trash2, Unlink, X } from 'lucide-react';
import {
  ActItem,
  BeatItem,
  BeatSceneSummary,
  PlotThread,
  SequenceItem,
  StoryEntitiesFeed,
} from '@/lib/types';
import { Button, FieldLabel, Input, Select, Textarea } from '@/components/ui/primitives';
import {
  BEAT_STATUSES,
  BEAT_TYPES,
  INT_EXT_OPTIONS,
  TIME_OF_DAY_OPTIONS,
  VALUE_SHIFTS,
  formatTimecode,
  parseJsonStringList,
} from './beatUtils';

interface Props {
  beat: BeatItem | null;
  acts: ActItem[];
  sequences: SequenceItem[];
  threads: PlotThread[];
  entities: StoryEntitiesFeed | null;
  sceneMap: Map<string, BeatSceneSummary>;
  onClose: () => void;
  onSave: (draft: BeatItem) => Promise<void>;
  onDuplicate: (beat: BeatItem) => Promise<void>;
  onConvertScene: (beat: BeatItem) => Promise<void>;
  onUnlinkScene: (beat: BeatItem) => Promise<void>;
  onOpenScreenplay: () => void;
  onDelete: (beat: BeatItem) => Promise<void>;
}

export const BeatInspectorDrawer: React.FC<Props> = ({
  beat,
  acts,
  sequences,
  threads,
  entities,
  sceneMap,
  onClose,
  onSave,
  onDuplicate,
  onConvertScene,
  onUnlinkScene,
  onOpenScreenplay,
  onDelete,
}) => {
  const [draft, setDraft] = useState<BeatItem | null>(beat);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(beat ? { ...beat } : null);
  }, [beat]);

  if (!draft) return null;

  const isNew = !draft.id;
  const selectedCharIds = parseJsonStringList(draft.character_ids_json);
  const actSeqs = sequences.filter((s) => s.act_id === draft.act_id);
  const linkedScene = draft.linked_scene_id ? sceneMap.get(draft.linked_scene_id) : undefined;

  const toggleCharacter = (charId: string, charName: string) => {
    const idSet = new Set(selectedCharIds);
    const nameList = (draft.characters_involved || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    if (idSet.has(charId)) {
      idSet.delete(charId);
      const nextNames = nameList.filter((n) => n.toLowerCase() !== charName.toLowerCase());
      setDraft({
        ...draft,
        character_ids_json: JSON.stringify([...idSet]),
        characters_involved: nextNames.join(', '),
      });
    } else {
      idSet.add(charId);
      if (!nameList.some((n) => n.toLowerCase() === charName.toLowerCase())) {
        nameList.push(charName);
      }
      setDraft({
        ...draft,
        character_ids_json: JSON.stringify([...idSet]),
        characters_involved: nameList.join(', '),
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim()) return;
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      <div className="fixed inset-0 z-[120] flex justify-end bg-black/75 backdrop-blur-sm">
        <div className="flex-1" onClick={onClose} />
        <motion.aside
          initial={{ x: 420, opacity: 0.7 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 420, opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="w-full max-w-xl h-full overflow-y-auto bg-[#101218] [.light_&]:bg-[#FAF7F2] border-l border-[var(--border-strong)] shadow-2xl flex flex-col"
        >
          <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-3.5 bg-[#101218] [.light_&]:bg-[#FAF7F2] border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2.5 h-6 rounded-full shrink-0"
                style={{
                  backgroundColor:
                    threads.find((t) => t.id === draft.thread_id)?.color || draft.color || '#D1A75A',
                }}
              />
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {isNew ? 'New Story Beat' : `Beat Inspector — ${draft.title}`}
                </h3>
                <div className="text-[11px] text-[var(--text-muted)] font-mono-time">
                  {draft.int_ext || 'INT.'} {(draft.location_label || draft.title || 'LOCATION').toUpperCase()} -{' '}
                  {draft.time_of_day || 'DAY'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              aria-label="Close Beat Inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex-1 p-5 space-y-4">
            {/* Title */}
            <div>
              <FieldLabel>Beat Title</FieldLabel>
              <Input
                value={draft.title}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                placeholder="e.g., Hostel Alarm Panic / చాయ్ కప్పు మిస్టరీ"
                className="font-telugu"
                required
                autoFocus
              />
            </div>

            {/* Act / Sequence / Thread */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel>Act</FieldLabel>
                <Select
                  value={draft.act_id}
                  onChange={(e) => setDraft({ ...draft, act_id: e.target.value, sequence_id: null })}
                >
                  {acts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Sequence</FieldLabel>
                <Select
                  value={draft.sequence_id || ''}
                  onChange={(e) => setDraft({ ...draft, sequence_id: e.target.value || null })}
                >
                  <option value="">Unassigned</option>
                  {(actSeqs.length > 0 ? actSeqs : sequences).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Plot Thread</FieldLabel>
                <Select
                  value={draft.thread_id || ''}
                  onChange={(e) => {
                    const tid = e.target.value || null;
                    const th = threads.find((t) => t.id === tid);
                    setDraft({
                      ...draft,
                      thread_id: tid,
                      color: th?.color || draft.color,
                    });
                  }}
                >
                  {threads.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Beat Type & Status */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
              <div className="sm:col-span-8">
                <FieldLabel>Beat Role</FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {BEAT_TYPES.map((bt) => {
                    const active = (draft.beat_type || 'beat') === bt.id;
                    return (
                      <button
                        key={bt.id}
                        type="button"
                        onClick={() => setDraft({ ...draft, beat_type: bt.id })}
                        className={`px-2 py-1 rounded text-[11px] border cursor-pointer transition-colors ${
                          active
                            ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {bt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="sm:col-span-4">
                <FieldLabel>Status</FieldLabel>
                <Select
                  value={draft.status}
                  onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                >
                  {BEAT_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Slugline Builder: INT/EXT + Story Lab Location + Time of Day */}
            <div className="p-3 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Scene Heading & Location (Story Lab F)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <div className="sm:col-span-3">
                  <FieldLabel>INT / EXT</FieldLabel>
                  <Select
                    value={draft.int_ext || 'INT.'}
                    onChange={(e) => setDraft({ ...draft, int_ext: e.target.value })}
                  >
                    {INT_EXT_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="sm:col-span-5">
                  <FieldLabel>Location Label</FieldLabel>
                  <Input
                    value={draft.location_label || ''}
                    onChange={(e) => setDraft({ ...draft, location_label: e.target.value })}
                    placeholder="e.g., HOSTEL CORRIDOR"
                  />
                </div>
                <div className="sm:col-span-4">
                  <FieldLabel>Time</FieldLabel>
                  <Select
                    value={draft.time_of_day || 'DAY'}
                    onChange={(e) => setDraft({ ...draft, time_of_day: e.target.value })}
                  >
                    {TIME_OF_DAY_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              {entities && entities.locations.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] text-[var(--text-muted)]">Quick pick:</span>
                  {entities.locations.map((loc) => {
                    const active = draft.location_id === loc.id;
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            location_id: active ? null : loc.id,
                            location_label: active ? draft.location_label : loc.name,
                          })
                        }
                        className={`px-2 py-0.5 rounded-full text-[10px] border cursor-pointer ${
                          active
                            ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {loc.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Pacing: Tension + Value Shift + Duration */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-3 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <div className="sm:col-span-5">
                <FieldLabel>
                  Tension Level ({draft.tension_level ?? 5}/10)
                </FieldLabel>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={draft.tension_level ?? 5}
                  onChange={(e) => setDraft({ ...draft, tension_level: Number(e.target.value) })}
                  className="w-full accent-[var(--mandali-gold)] cursor-pointer mt-1.5"
                />
              </div>
              <div className="sm:col-span-4">
                <FieldLabel>Value Shift</FieldLabel>
                <div className="grid grid-cols-2 gap-1">
                  {VALUE_SHIFTS.map((vs) => {
                    const active = (draft.value_shift || '+ -> -') === vs;
                    return (
                      <button
                        key={vs}
                        type="button"
                        onClick={() => setDraft({ ...draft, value_shift: vs })}
                        className={`px-1.5 py-1 rounded text-[11px] font-mono-time border cursor-pointer ${
                          active
                            ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-semibold'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {vs}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="sm:col-span-3">
                <FieldLabel>Duration ({formatTimecode(draft.estimated_duration_sec)})</FieldLabel>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        estimated_duration_sec: Math.max(5, (draft.estimated_duration_sec || 45) - 15),
                      })
                    }
                    className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    title="-15s"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <Input
                    type="number"
                    min={5}
                    value={draft.estimated_duration_sec}
                    onChange={(e) =>
                      setDraft({ ...draft, estimated_duration_sec: Math.max(5, Number(e.target.value) || 45) })
                    }
                    className="text-center font-mono-time px-1"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        estimated_duration_sec: (draft.estimated_duration_sec || 45) + 15,
                      })
                    }
                    className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    title="+15s"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>

            {/* Characters Involved (Story Lab D multi-select + freeform fallback) */}
            <div>
              <FieldLabel>Characters Involved (Story Lab D)</FieldLabel>
              {entities && entities.characters.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {entities.characters.map((ch) => {
                    const active =
                      selectedCharIds.includes(ch.id) ||
                      (draft.characters_involved || '')
                        .toLowerCase()
                        .split(',')
                        .map((x) => x.trim())
                        .includes(ch.name.toLowerCase());
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => toggleCharacter(ch.id, ch.name)}
                        className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer transition-colors ${
                          active
                            ? 'border-[var(--mandali-gold)] bg-[var(--mandali-gold-soft)] text-[var(--mandali-gold-ink)] font-medium'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {ch.name}
                      </button>
                    );
                  })}
                </div>
              )}
              <Input
                value={draft.characters_involved || ''}
                onChange={(e) => setDraft({ ...draft, characters_involved: e.target.value })}
                placeholder="Comma-separated names (e.g., Ram, Ramana)"
              />
            </div>

            {/* Summary & Story Details */}
            <div>
              <FieldLabel>Beat Summary / Action</FieldLabel>
              <Textarea
                rows={3}
                value={draft.description || ''}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="What turns here? Keep it active (Because / But / Therefore)…"
                className="font-telugu"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Conflict / Obstacle</FieldLabel>
                <Textarea
                  rows={2}
                  value={draft.conflict || ''}
                  onChange={(e) => setDraft({ ...draft, conflict: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Visual Cue / Shot Hook</FieldLabel>
                <Textarea
                  rows={2}
                  value={draft.important_visual || ''}
                  onChange={(e) => setDraft({ ...draft, important_visual: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Story Purpose</FieldLabel>
                <Input
                  value={draft.story_purpose || ''}
                  onChange={(e) => setDraft({ ...draft, story_purpose: e.target.value })}
                  placeholder="Setup, Payoff, Escalation…"
                />
              </div>
              <div>
                <FieldLabel>Emotional Tone</FieldLabel>
                <Input
                  value={draft.emotional_tone || ''}
                  onChange={(e) => setDraft({ ...draft, emotional_tone: e.target.value })}
                  placeholder="Deadpan panic, Nostalgic…"
                />
              </div>
              <div>
                <FieldLabel>Tags (comma separated)</FieldLabel>
                <Input
                  value={draft.tags || ''}
                  onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Card Accent</FieldLabel>
                <input
                  type="color"
                  value={draft.color || '#D1A75A'}
                  onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                  className="h-9 w-full bg-transparent border border-[var(--border-subtle)] rounded cursor-pointer"
                />
              </div>
            </div>

            <div>
              <FieldLabel>Director Notes</FieldLabel>
              <Textarea
                rows={2}
                value={draft.notes || ''}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                className="font-telugu"
              />
            </div>

            {/* Scene Bridge Card */}
            {!isNew && (
              <div className="p-3 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Clapperboard className="w-4 h-4 text-[var(--mandali-gold)]" />
                  {linkedScene ? (
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        Scene {linkedScene.scene_number}: {linkedScene.slugline}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">Status: {linkedScene.status}</div>
                    </div>
                  ) : (
                    <span className="text-[var(--text-secondary)]">Not yet converted into Screenplay scene</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {linkedScene ? (
                    <>
                      <Button type="button" size="sm" variant="gold" onClick={onOpenScreenplay}>
                        <Film className="w-3.5 h-3.5" /> Open Scene
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => onUnlinkScene(draft)}>
                        <Unlink className="w-3.5 h-3.5" />
                      </Button>
                    </>
                  ) : (
                    <Button type="button" size="sm" variant="gold" onClick={() => onConvertScene(draft)}>
                      <Film className="w-3.5 h-3.5" /> Convert → Scene
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* Footer */}
            <div className="sticky bottom-0 -mx-5 -mb-5 px-5 py-3 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
              {!isNew ? (
                <div className="flex items-center gap-1.5">
                  <Button type="button" size="sm" variant="ghost" onClick={() => onDuplicate(draft)}>
                    <Copy className="w-3.5 h-3.5" /> Duplicate
                  </Button>
                  <Button type="button" size="sm" variant="danger" onClick={() => onDelete(draft)}>
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </Button>
                </div>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={saving || !draft.title.trim()}>
                  {saving ? 'Saving…' : isNew ? 'Create Beat' : 'Save Changes'}
                </Button>
              </div>
            </div>
          </form>
        </motion.aside>
      </div>
    </AnimatePresence>,
    document.body
  );
};
