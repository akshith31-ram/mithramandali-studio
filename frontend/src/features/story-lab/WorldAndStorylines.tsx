import React, { useEffect, useState } from 'react';
import { Globe, Plus, Save, Trash2, Upload } from 'lucide-react';
import { apiFetch, mediaUrl } from '@/lib/api';
import { CharacterItem, Project, SaveState, SceneItem, StorylineItem, WorldItem } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { showUndoDeleteToast } from '@/components/ui/studioToasts';

const WORLD_TYPES = [
  'Location',
  'Time period',
  'World rule',
  'Important object',
  'Organisation',
  'Cultural detail',
  'Background information',
];

const PLOT_TYPES = ['Main plot', 'Subplot', 'Character storyline'];

export const WorldBuildingPanel: React.FC<{
  project: Project;
  onSaveState: (s: SaveState) => void;
}> = ({ project, onSaveState }) => {
  const [items, setItems] = useState<WorldItem[]>([]);
  const [filterType, setFilterType] = useState('');
  const [selected, setSelected] = useState<WorldItem | null>(null);
  const [form, setForm] = useState<Partial<WorldItem>>({ item_type: 'Location', name: '' });

  const load = async () => {
    const params = filterType ? `?item_type=${encodeURIComponent(filterType)}` : '';
    const list = await apiFetch<WorldItem[]>(`/api/projects/${project.id}/world${params}`);
    setItems(list);
  };

  useEffect(() => {
    load();
  }, [project.id, filterType]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name?.trim()) return;
    onSaveState('saving');
    try {
      if (selected) {
        const up = await apiFetch<WorldItem>(`/api/world/${selected.id}`, {
          method: 'PATCH',
          body: JSON.stringify(form),
        });
        setSelected(up);
      } else {
        const cr = await apiFetch<WorldItem>(`/api/projects/${project.id}/world`, {
          method: 'POST',
          body: JSON.stringify(form),
        });
        setSelected(cr);
      }
      onSaveState('saved');
      load();
    } catch {
      onSaveState('error');
    }
  };

  const uploadImg = async (file: File) => {
    if (!selected) return;
    const fd = new FormData();
    fd.append('file', file);
    const up = await apiFetch<WorldItem>(`/api/world/${selected.id}/image`, {
      method: 'POST',
      body: fd,
    });
    setSelected(up);
    setForm(up);
    load();
  };

  const removeItem = async (id: string) => {
    await apiFetch(`/api/world/${id}`, { method: 'DELETE' });
    if (selected?.id === id) {
      setSelected(null);
      setForm({ item_type: 'Location', name: '' });
    }
    load();
  };

  return (
    <div className="space-y-4">
      {/* Expanding World Image & Atmosphere Accordion Strip */}
      {items.length > 0 && (
        <div className="flex gap-2 h-32 overflow-x-auto pb-1">
          {items.slice(0, 6).map((w) => {
            const isExpanded = selected?.id === w.id;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setSelected(w);
                  setForm(w);
                }}
                className={`group relative h-full rounded-[14px] overflow-hidden border text-left transition-all duration-300 cursor-pointer shrink-0 ${
                  isExpanded
                    ? 'flex-[3] min-w-[220px] border-[var(--mandali-gold)]'
                    : 'flex-1 min-w-[96px] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:flex-[1.5]'
                }`}
              >
                {w.reference_image_path ? (
                  <img
                    src={mediaUrl(project.slug, w.reference_image_path)}
                    alt={w.name}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div
                    className="w-full h-full flex items-center justify-center"
                    style={{
                      background:
                        'linear-gradient(135deg, var(--bg-elevated) 0%, var(--bg-canvas) 60%, var(--mandali-gold-soft) 100%)',
                    }}
                  >
                    <Globe className="w-5 h-5 text-[var(--mandali-gold)]/55" />
                  </div>
                )}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent"
                />
                <div className="absolute bottom-2 left-2.5 right-2.5 text-white">
                  <div className="text-[9px] font-mono-time uppercase tracking-wider text-[var(--mandali-gold-ink)] truncate">
                    {w.item_type}
                  </div>
                  <div className="text-xs font-semibold truncate font-telugu">{w.name}</div>
                  {isExpanded && w.description && (
                    <div className="text-[10px] text-white/75 line-clamp-1 mt-0.5 font-telugu">
                      {w.description}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-4 space-y-3">
        <div className="flex gap-2">
          <Select value={filterType} onChange={(e) => setFilterType(e.target.value)}>
            <option value="">All World Elements</option>
            {WORLD_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
          <StudioTooltip label="New world entry">
            <Button
              variant="primary"
              aria-label="New world entry"
              onClick={() => {
                setSelected(null);
                setForm({ item_type: 'Location', name: '' });
              }}
            >
              <Plus className="w-4 h-4" />
            </Button>
          </StudioTooltip>
        </div>

        <div className="space-y-2 max-h-[540px] overflow-y-auto">
          {items.map((w) => (
            <Panel
              key={w.id}
              onClick={() => {
                setSelected(w);
                setForm(w);
              }}
              className={`p-3 cursor-pointer flex items-start justify-between gap-2 ${
                selected?.id === w.id ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)]' : ''
              }`}
            >
              <div>
                <Badge tone="gold">{w.item_type}</Badge>
                <div className="text-sm font-semibold mt-1">{w.name}</div>
                {w.time_period && <div className="text-xs text-[var(--text-secondary)]">{w.time_period}</div>}
              </div>
              <Globe className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            </Panel>
          ))}
        </div>
      </div>

      <Panel className="lg:col-span-8 p-5">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
            <h3 className="text-base font-semibold">
              {selected ? `Editing: ${selected.name}` : 'New World Building Entry'}
            </h3>
            <div className="flex gap-2">
              {selected && (
                <>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] border border-[var(--border-subtle)] text-xs cursor-pointer hover:border-[var(--mandali-gold)]">
                    <Upload className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                    Ref Image
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && uploadImg(e.target.files[0])}
                    />
                  </label>
                  <Button type="button" size="sm" variant="danger" onClick={() => removeItem(selected.id)}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </>
              )}
              <Button type="submit" size="sm" variant="primary">
                <Save className="w-3.5 h-3.5" /> Save
              </Button>
            </div>
          </div>

          {selected?.reference_image_path && (
            <img
              src={mediaUrl(project.slug, selected.reference_image_path)}
              alt={selected.name}
              className="w-full max-h-48 object-cover rounded border border-[var(--border-subtle)]"
            />
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <FieldLabel>Category</FieldLabel>
              <Select
                value={form.item_type || 'Location'}
                onChange={(e) => setForm({ ...form, item_type: e.target.value })}
              >
                {WORLD_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Name</FieldLabel>
              <Input
                value={form.name || ''}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </div>
            <div>
              <FieldLabel>Time Period / Era</FieldLabel>
              <Input
                value={form.time_period || ''}
                onChange={(e) => setForm({ ...form, time_period: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <FieldLabel>Description & Atmosphere</FieldLabel>
              <Textarea rows={4} value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div>
              <FieldLabel>World Rules / Constraints</FieldLabel>
              <Textarea rows={4} value={form.world_rules || ''} onChange={(e) => setForm({ ...form, world_rules: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Cultural Details & Vernacular</FieldLabel>
              <Textarea rows={3} value={form.cultural_details || ''} onChange={(e) => setForm({ ...form, cultural_details: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Background Info & Notes</FieldLabel>
              <Textarea rows={3} value={form.background_info || ''} onChange={(e) => setForm({ ...form, background_info: e.target.value })} />
            </div>
          </div>
        </form>
      </Panel>
      </div>
    </div>
  );
};

export const StorylinesPanel: React.FC<{
  project: Project;
  onSaveState: (s: SaveState) => void;
}> = ({ project, onSaveState }) => {
  const [items, setItems] = useState<StorylineItem[]>([]);
  const [chars, setChars] = useState<CharacterItem[]>([]);
  const [scenes, setScenes] = useState<SceneItem[]>([]);
  const [selected, setSelected] = useState<StorylineItem | null>(null);
  const [form, setForm] = useState<Partial<StorylineItem>>({ plot_type: 'Main plot', title: '', color: '#8F171B' });

  const load = async () => {
    const [sl, ch, sc] = await Promise.all([
      apiFetch<StorylineItem[]>(`/api/projects/${project.id}/storylines`),
      apiFetch<CharacterItem[]>(`/api/projects/${project.id}/characters`),
      apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
    ]);
    setItems(sl);
    setChars(ch);
    setScenes(sc);
  };

  useEffect(() => {
    load();
  }, [project.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title?.trim()) return;
    onSaveState('saving');
    try {
      const payload = { ...form, character_id: form.character_id || null };
      if (selected) {
        const up = await apiFetch<StorylineItem>(`/api/storylines/${selected.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setSelected(up);
      } else {
        const cr = await apiFetch<StorylineItem>(`/api/projects/${project.id}/storylines`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSelected(cr);
      }
      onSaveState('saved');
      load();
    } catch {
      onSaveState('error');
    }
  };

  const toggleSceneLink = (sceneId: string) => {
    const current = (form.linked_scene_ids || '').split(',').filter(Boolean);
    const next = current.includes(sceneId)
      ? current.filter((x) => x !== sceneId)
      : [...current, sceneId];
    setForm({ ...form, linked_scene_ids: next.join(',') });
  };

  const remove = async (id: string) => {
    const doomed = items.find((x) => x.id === id);
    await apiFetch(`/api/storylines/${id}`, { method: 'DELETE' });
    setSelected(null);
    setForm({ plot_type: 'Main plot', title: '', color: '#8F171B' });
    await load();
    if (doomed) {
      showUndoDeleteToast({
        label: doomed.title,
        detail: `${doomed.plot_type} removed`,
        onUndo: async () => {
          await apiFetch(`/api/projects/${project.id}/storylines`, {
            method: 'POST',
            body: JSON.stringify({
              plot_type: doomed.plot_type,
              title: doomed.title,
              summary: doomed.summary,
              conflicts: doomed.conflicts,
              turning_points: doomed.turning_points,
              reveals: doomed.reveals,
              climax: doomed.climax,
              resolution: doomed.resolution,
              character_id: doomed.character_id || null,
              linked_scene_ids: doomed.linked_scene_ids || '',
              color: doomed.color || '#8F171B',
            }),
          });
          await load();
        },
      });
    }
  };

  const linkedScenes = new Set((form.linked_scene_ids || '').split(',').filter(Boolean));

  return (
    <div className="space-y-4">
      {/* Multi-Strand Plot Timeline */}
      {items.length > 0 && scenes.length > 0 && (
        <Panel className="p-3.5 space-y-2.5 overflow-x-auto">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold uppercase tracking-[0.12em] text-[var(--mandali-gold-ink)]">
              Multi-Strand Plot Timeline
            </span>
            <span className="font-mono-time text-[var(--text-muted)]">
              {items.length} threads × {scenes.length} scenes
            </span>
          </div>
          <div className="min-w-[420px] space-y-1.5">
            <div className="grid items-center gap-1" style={{ gridTemplateColumns: `140px repeat(${scenes.length}, minmax(26px, 1fr))` }}>
              <span className="text-[10px] font-mono-time text-[var(--text-muted)] uppercase">Thread</span>
              {scenes.map((sc) => (
                <StudioTooltip key={sc.id} label={`Sc ${sc.scene_number}: ${sc.slugline}`}>
                  <span className="text-[9px] font-mono-time text-center text-[var(--text-muted)] truncate cursor-default">
                    {sc.scene_number}
                  </span>
                </StudioTooltip>
              ))}
            </div>
            {items.map((sl) => {
              const slSceneSet = new Set((sl.linked_scene_ids || '').split(',').filter(Boolean));
              const strandColor = sl.color || (sl.plot_type === 'Main plot' ? '#8F171B' : '#D1A75A');
              return (
                <button
                  key={sl.id}
                  type="button"
                  onClick={() => {
                    setSelected(sl);
                    setForm(sl);
                  }}
                  className={`w-full grid items-center gap-1 rounded-[8px] px-1 py-1 text-left transition-colors cursor-pointer ${
                    selected?.id === sl.id ? 'bg-[var(--bg-elevated)]' : 'hover:bg-[var(--bg-elevated)]/60'
                  }`}
                  style={{ gridTemplateColumns: `140px repeat(${scenes.length}, minmax(26px, 1fr))` }}
                >
                  <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)] truncate pr-2">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: strandColor }} />
                    <span className="truncate font-telugu">{sl.title}</span>
                  </span>
                  {scenes.map((sc) => {
                    const hit = slSceneSet.has(sc.id);
                    return (
                      <span
                        key={sc.id}
                        className="h-3.5 rounded-full flex items-center justify-center"
                        style={{
                          backgroundColor: hit ? strandColor : 'var(--bg-elevated)',
                          opacity: hit ? 0.92 : 0.35,
                        }}
                      />
                    );
                  })}
                </button>
              );
            })}
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-4 space-y-2.5">
        <Button
          variant="primary"
          className="w-full"
          onClick={() => {
            setSelected(null);
            setForm({ plot_type: 'Main plot', title: '', color: '#8F171B' });
          }}
        >
          <Plus className="w-4 h-4" /> Add Storyline / Plot Arc
        </Button>
        {items.map((sl) => (
          <Panel
            key={sl.id}
            onClick={() => {
              setSelected(sl);
              setForm(sl);
            }}
            className={`p-3 cursor-pointer ${
              selected?.id === sl.id ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)]' : ''
            }`}
          >
            <Badge tone={sl.plot_type === 'Main plot' ? 'red' : 'gold'}>{sl.plot_type}</Badge>
            <div className="text-sm font-semibold mt-1">{sl.title}</div>
            {sl.summary && <p className="text-xs text-[var(--text-secondary)] line-clamp-2 mt-1">{sl.summary}</p>}
          </Panel>
        ))}
      </div>

      <Panel className="lg:col-span-8 p-5">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
            <h3 className="text-base font-semibold">
              {selected ? `Plot Thread: ${selected.title}` : 'Create Plot / Character Storyline'}
            </h3>
            <div className="flex gap-2">
              {selected && (
                <Button type="button" size="sm" variant="danger" onClick={() => remove(selected.id)}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              )}
              <Button type="submit" size="sm" variant="primary">
                <Save className="w-3.5 h-3.5" /> Save Storyline
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <FieldLabel>Plot Type</FieldLabel>
              <Select value={form.plot_type || 'Main plot'} onChange={(e) => setForm({ ...form, plot_type: e.target.value })}>
                {PLOT_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Title</FieldLabel>
              <Input value={form.title || ''} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
            </div>
            <div>
              <FieldLabel>Linked Character</FieldLabel>
              <Select value={form.character_id || ''} onChange={(e) => setForm({ ...form, character_id: e.target.value || null })}>
                <option value="">None / Ensemble</option>
                {chars.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <FieldLabel>Plot Summary</FieldLabel>
              <Textarea rows={3} value={form.summary || ''} onChange={(e) => setForm({ ...form, summary: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Core Conflicts</FieldLabel>
              <Textarea rows={3} value={form.conflicts || ''} onChange={(e) => setForm({ ...form, conflicts: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Turning Points</FieldLabel>
              <Textarea rows={3} value={form.turning_points || ''} onChange={(e) => setForm({ ...form, turning_points: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Reveals & Twists</FieldLabel>
              <Textarea
                rows={3}
                value={form.reveals || ''}
                onChange={(e) => setForm({ ...form, reveals: e.target.value })}
                placeholder="Key reveals and plot reversals..."
              />
            </div>
            <div>
              <FieldLabel>Climax</FieldLabel>
              <Textarea rows={2} value={form.climax || ''} onChange={(e) => setForm({ ...form, climax: e.target.value })} />
            </div>
            <div>
              <FieldLabel>Resolution</FieldLabel>
              <Textarea rows={2} value={form.resolution || ''} onChange={(e) => setForm({ ...form, resolution: e.target.value })} />
            </div>
          </div>

          <div>
            <FieldLabel>Linked Screenplay Scenes ({linkedScenes.size})</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {scenes.length === 0 ? (
                <span className="text-xs text-[var(--text-muted)]">No screenplay scenes created yet.</span>
              ) : (
                scenes.map((sc) => {
                  const active = linkedScenes.has(sc.id);
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => toggleSceneLink(sc.id)}
                      className={`px-2.5 py-1 rounded text-xs border cursor-pointer ${
                        active
                          ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--text-primary)]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Sc {sc.scene_number}: {sc.slugline}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </form>
      </Panel>
      </div>
    </div>
  );
};
