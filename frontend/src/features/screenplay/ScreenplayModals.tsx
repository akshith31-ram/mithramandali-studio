import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Check,
  History,
  Pause,
  Play,
  Replace,
  RotateCcw,
  Square,
  Trash2,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { CharacterTrackerRow, SceneItem, ScreenplaySnapshotItem } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select } from '@/components/ui/primitives';
import { computeLineDiffParts, scenesToFountainSource } from './screenplayUtils';

/* ── 1. Search & Replace + Safe Rename Character Modal ──────────────────── */

interface ReplaceModalProps {
  open: boolean;
  initialTab?: 'replace' | 'rename';
  initialOldName?: string;
  projectId: string;
  activeScene: SceneItem | null;
  characterTracker: CharacterTrackerRow[];
  onClose: () => void;
  onApplied: () => Promise<void>;
}

export const SearchRenameModal: React.FC<ReplaceModalProps> = ({
  open,
  initialTab = 'replace',
  initialOldName = '',
  projectId,
  activeScene,
  characterTracker,
  onClose,
  onApplied,
}) => {
  const [tab, setTab] = useState<'replace' | 'rename'>(initialTab);

  // Search & Replace state
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [scope, setScope] = useState<'full' | 'scene'>('full');

  // Rename Character state
  const [oldName, setOldName] = useState(initialOldName);
  const [newName, setNewName] = useState('');
  const [includeDialogue, setIncludeDialogue] = useState(false);
  const [renamePreview, setRenamePreview] = useState<{
    cue_matches: number;
    dialogue_matches: number;
    preview_scenes: Array<{ scene_number: number; slugline: string; cue_matches: number; dialogue_matches: number }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    if (initialOldName) setOldName(initialOldName);
    setRenamePreview(null);
  }, [open, initialTab, initialOldName]);

  if (!open) return null;

  const handleSearchReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!findText) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ replacements: number }>(`/api/projects/${projectId}/screenplay/replace`, {
        method: 'POST',
        body: JSON.stringify({
          find_text: findText,
          replace_text: replaceText,
          case_sensitive: caseSensitive,
          whole_word: wholeWord,
          scene_id: scope === 'scene' && activeScene ? activeScene.id : null,
        }),
      });
      toast.success(`Replaced ${res.replacements} occurrence(s)`);
      await onApplied();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewRename = async () => {
    if (!oldName.trim() || !newName.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<NonNullable<typeof renamePreview>>(`/api/screenplay/${projectId}/rename-character`, {
        method: 'POST',
        body: JSON.stringify({
          old_name: oldName.trim(),
          new_name: newName.trim(),
          include_dialogue: includeDialogue,
          dry_run: true,
        }),
      });
      setRenamePreview(res);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRename = async () => {
    if (!oldName.trim() || !newName.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ cue_matches: number; dialogue_matches: number; snapshot_id: string | null }>(
        `/api/screenplay/${projectId}/rename-character`,
        {
          method: 'POST',
          body: JSON.stringify({
            old_name: oldName.trim(),
            new_name: newName.trim(),
            include_dialogue: includeDialogue,
            dry_run: false,
          }),
        }
      );
      toast.success(
        `Renamed ${res.cue_matches} cue(s)${res.snapshot_id ? ' (auto-backup snapshot created)' : ''}`
      );
      await onApplied();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const scriptSpeakers = characterTracker.filter((c) => c.cue_count > 0).map((c) => c.name);
  const storyLabNames = characterTracker.filter((c) => c.story_lab_name).map((c) => c.story_lab_name!);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={onClose}>
      <Panel className="w-full max-w-lg p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant={tab === 'replace' ? 'gold' : 'secondary'}
              onClick={() => setTab('replace')}
            >
              <Replace className="w-3.5 h-3.5" /> Search & Replace
            </Button>
            <Button
              size="sm"
              variant={tab === 'rename' ? 'gold' : 'secondary'}
              onClick={() => setTab('rename')}
            >
              <UserCheck className="w-3.5 h-3.5" /> Rename Character
            </Button>
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer text-[var(--text-muted)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {tab === 'replace' ? (
          <form onSubmit={handleSearchReplace} className="space-y-3 text-xs">
            <div>
              <FieldLabel>Find Text</FieldLabel>
              <Input value={findText} onChange={(e) => setFindText(e.target.value)} required autoFocus />
            </div>
            <div>
              <FieldLabel>Replace With</FieldLabel>
              <Input value={replaceText} onChange={(e) => setReplaceText(e.target.value)} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                  className="accent-[var(--mandali-gold)]"
                />
                <span>Match Case</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wholeWord}
                  onChange={(e) => setWholeWord(e.target.checked)}
                  className="accent-[var(--mandali-gold)]"
                />
                <span>Whole Word</span>
              </label>
              <Select value={scope} onChange={(e) => setScope(e.target.value as 'full' | 'scene')}>
                <option value="full">Full Script</option>
                {activeScene && <option value="scene">Scene {activeScene.scene_number} Only</option>}
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" disabled={busy}>Replace All</Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3 text-xs">
            <p className="text-[var(--text-muted)]">
              Safely renames character cues (preserving <code>V.O.</code> / <code>O.S.</code> extensions) and automatically creates a backup snapshot before applying.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Current Script Cue Name</FieldLabel>
                <Input
                  value={oldName}
                  onChange={(e) => {
                    setOldName(e.target.value);
                    setRenamePreview(null);
                  }}
                  placeholder="e.g., RAM"
                  list="script-speaker-opts"
                />
                <datalist id="script-speaker-opts">
                  {scriptSpeakers.map((nm) => (
                    <option key={nm} value={nm} />
                  ))}
                </datalist>
              </div>
              <div>
                <FieldLabel>New Character Name</FieldLabel>
                <Input
                  value={newName}
                  onChange={(e) => {
                    setNewName(e.target.value);
                    setRenamePreview(null);
                  }}
                  placeholder="e.g., RAJU"
                  list="storylab-char-opts"
                />
                <datalist id="storylab-char-opts">
                  {storyLabNames.map((nm) => (
                    <option key={nm} value={nm.toUpperCase()} />
                  ))}
                </datalist>
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeDialogue}
                onChange={(e) => {
                  setIncludeDialogue(e.target.checked);
                  setRenamePreview(null);
                }}
                className="accent-[var(--mandali-gold)]"
              />
              <span>Also replace whole-word mentions inside action & dialogue text</span>
            </label>

            {renamePreview && (
              <div className="p-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1">
                <div className="font-semibold text-[var(--mandali-gold-ink)]">
                  Preview: {renamePreview.cue_matches} cue(s)
                  {includeDialogue ? ` + ${renamePreview.dialogue_matches} action/dialogue match(es)` : ''}
                </div>
                {renamePreview.preview_scenes.map((ps) => (
                  <div key={ps.scene_number} className="text-[11px] text-[var(--text-secondary)]">
                    Sc {ps.scene_number}: {ps.slugline} ({ps.cue_matches} cue)
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={handlePreviewRename} disabled={busy || !oldName.trim() || !newName.trim()}>
                Preview Impact
              </Button>
              <Button type="button" variant="primary" onClick={handleConfirmRename} disabled={busy || !oldName.trim() || !newName.trim()}>
                <Check className="w-3.5 h-3.5" /> Rename & Save Snapshot
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
};

/* ── 2. Screenplay Snapshots & Diffs Modal ──────────────────────────────── */

interface SnapshotsModalProps {
  open: boolean;
  projectId: string;
  projectTitle: string;
  scenes: SceneItem[];
  onClose: () => void;
  onRestored: () => Promise<void>;
}

export const SnapshotsModal: React.FC<SnapshotsModalProps> = ({
  open,
  projectId,
  projectTitle,
  scenes,
  onClose,
  onRestored,
}) => {
  const [snapshots, setSnapshots] = useState<ScreenplaySnapshotItem[]>([]);
  const [selectedSnap, setSelectedSnap] = useState<ScreenplaySnapshotItem | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [busy, setBusy] = useState(false);

  const loadSnaps = async () => {
    const list = await apiFetch<ScreenplaySnapshotItem[]>(`/api/screenplay/${projectId}/snapshots`);
    setSnapshots(list);
    if (list.length > 0 && !selectedSnap) setSelectedSnap(list[0]);
  };

  useEffect(() => {
    if (open) loadSnaps();
  }, [open, projectId]);

  if (!open) return null;

  const currentFountain = scenesToFountainSource(projectTitle, scenes);

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await apiFetch<ScreenplaySnapshotItem>(`/api/screenplay/${projectId}/snapshots`, {
        method: 'POST',
        body: JSON.stringify({ label: labelInput.trim() || `Draft Checkpoint (${new Date().toLocaleTimeString()})` }),
      });
      setLabelInput('');
      toast.success(`Saved snapshot "${created.label}"`);
      await loadSnaps();
      setSelectedSnap(created);
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (snap: ScreenplaySnapshotItem) => {
    setBusy(true);
    try {
      await apiFetch(`/api/screenplay/snapshots/${snap.id}/restore`, { method: 'POST' });
      toast.success(`Restored "${snap.label}" (auto-safety backup saved)`);
      await onRestored();
      await loadSnaps();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (snap: ScreenplaySnapshotItem) => {
    await apiFetch(`/api/screenplay/snapshots/${snap.id}`, { method: 'DELETE' });
    if (selectedSnap?.id === snap.id) setSelectedSnap(null);
    await loadSnaps();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={onClose}>
      <Panel className="w-full max-w-4xl max-h-[86vh] flex flex-col p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[var(--mandali-gold)]" />
            <h3 className="text-base font-semibold">Screenplay Snapshots & Rollback Diffs</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer text-[var(--text-muted)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSaveSnapshot} className="flex gap-2">
          <Input
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="Snapshot label (e.g., Before Hostel Punch-Up)..."
            className="flex-1"
          />
          <Button type="submit" variant="primary" disabled={busy}>
            Save Snapshot Now
          </Button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 flex-1 min-h-0 overflow-hidden">
          <div className="md:col-span-5 space-y-1.5 overflow-y-auto pr-1 max-h-[420px]">
            {snapshots.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                No snapshots saved yet.
              </div>
            ) : (
              snapshots.map((snap) => (
                <div
                  key={snap.id}
                  onClick={() => setSelectedSnap(snap)}
                  className={`p-2.5 rounded border cursor-pointer transition-colors ${
                    selectedSnap?.id === snap.id
                      ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--text-primary)]">{snap.label}</div>
                      <div className="text-[10px] font-mono-time text-[var(--text-muted)]">
                        {new Date(snap.created_at).toLocaleString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(snap);
                      }}
                      className="text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer p-0.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="md:col-span-7 flex flex-col border border-[var(--border-subtle)] rounded bg-[var(--bg-canvas)] overflow-hidden">
            {selectedSnap ? (
              <>
                <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs">
                  <span className="font-semibold truncate">{selectedSnap.label} vs. Current Script</span>
                  <Button size="sm" variant="gold" disabled={busy} onClick={() => handleRestore(selectedSnap)}>
                    <RotateCcw className="w-3.5 h-3.5" /> Restore Snapshot
                  </Button>
                </div>
                <div className="flex-1 overflow-y-auto p-3 font-mono-time text-[11px] whitespace-pre-wrap max-h-[370px]">
                  {computeLineDiffParts(selectedSnap.fountain_text, currentFountain).map((part, idx) => (
                    <div
                      key={idx}
                      className={
                        part.added
                          ? 'bg-[var(--status-success)]/15 text-[var(--status-success)]'
                          : part.removed
                          ? 'bg-[var(--status-danger)]/15 text-[var(--status-danger)]'
                          : 'text-[var(--text-secondary)]'
                      }
                    >
                      {part.value}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)] p-6">
                Select a snapshot to compare changes or restore.
              </div>
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
};

/* ── 3. Zero-Dependency Web Speech Table Read Bar ───────────────────────── */

interface TableReadBarProps {
  scene: SceneItem | null;
  onClose: () => void;
}

export const TableReadBar: React.FC<TableReadBarProps> = ({ scene, onClose }) => {
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1.0);
  const [lineIdx, setLineIdx] = useState(-1);

  const lines = (scene?.elements || [])
    .map((el) => ({
      type: el.element_type,
      text: (el.content || '').replace(/\s*\[\[(?:SHOT|SFX|BEAT):[^\]]+\]\]\s*/g, ' ').trim(),
    }))
    .filter((x) => Boolean(x.text));

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlaying(false);
    setLineIdx(-1);
  };

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [scene?.id]);

  const speakFrom = (startIndex: number) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast.error('Web Speech API is unavailable in this browser runtime.');
      return;
    }
    window.speechSynthesis.cancel();
    if (startIndex >= lines.length) {
      setPlaying(false);
      setLineIdx(-1);
      return;
    }
    setPlaying(true);
    let idx = startIndex;
    const step = () => {
      if (idx >= lines.length) {
        setPlaying(false);
        setLineIdx(-1);
        return;
      }
      setLineIdx(idx);
      const item = lines[idx];
      const utter = new SpeechSynthesisUtterance(item.text);
      utter.rate = rate;
      utter.pitch = item.type === 'character' ? 1.08 : 1.0;
      utter.onend = () => {
        idx += 1;
        step();
      };
      utter.onerror = () => {
        setPlaying(false);
      };
      window.speechSynthesis.speak(utter);
    };
    step();
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-[6px] border border-[var(--mandali-gold)]/50 bg-[var(--bg-surface)] text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <Volume2 className="w-4 h-4 text-[var(--mandali-gold)] shrink-0" />
        <span className="font-semibold text-[var(--text-primary)]">Table Read</span>
        <Badge tone="gold">Sc {scene?.scene_number ?? '-'}</Badge>
        {lineIdx >= 0 && lines[lineIdx] && (
          <span className="text-[11px] text-[var(--text-secondary)] truncate max-w-md font-telugu">
            “{lines[lineIdx].text}”
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <Select
          value={String(rate)}
          onChange={(e) => setRate(Number(e.target.value))}
          className="h-7 w-20 text-[11px]"
        >
          <option value="0.8">0.8x</option>
          <option value="1">1.0x</option>
          <option value="1.25">1.25x</option>
          <option value="1.5">1.5x</option>
        </Select>
        {!playing ? (
          <Button size="sm" variant="primary" onClick={() => speakFrom(Math.max(0, lineIdx))}>
            <Play className="w-3 h-3" /> Read Scene
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={stopSpeech}>
            <Pause className="w-3 h-3" /> Pause
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={stopSpeech}>
          <Square className="w-3 h-3" />
        </Button>
        <button
          type="button"
          onClick={() => {
            stopSpeech();
            onClose();
          }}
          className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
