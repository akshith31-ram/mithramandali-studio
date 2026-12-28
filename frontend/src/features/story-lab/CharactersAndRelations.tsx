import React, { useCallback, useEffect, useState } from 'react';
import {
  Background,
  Controls,
  Edge,
  MarkerType,
  Node,
  ReactFlow,
  addEdge,
  Connection,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AnimatePresence, motion } from 'motion/react';
import { Plus, Save, Trash2, Upload, User } from 'lucide-react';
import { apiFetch, mediaUrl } from '@/lib/api';
import { CharacterItem, CharacterRelationship, Project, SaveState } from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { FolderSheet, StudioBinderLookbook } from '@/components/ui/StudioBinderLookbook';
import { ConfirmDialog } from '@/components/shared/StudioChrome';

const RELATIONSHIP_TYPES = [
  'Friends',
  'Enemies',
  'Family',
  'Rivals',
  'Partners',
  'Mentors',
  'Unknown connection',
];

export const CharactersPanel: React.FC<{
  project: Project;
  onSaveState: (s: SaveState) => void;
}> = ({ project, onSaveState }) => {
  const [chars, setChars] = useState<CharacterItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<CharacterItem>>({});
  const [deleteTarget, setDeleteTarget] = useState<CharacterItem | null>(null);
  const [castView, setCastView] = useState<'grid' | 'binder'>('grid');

  const loadChars = async () => {
    const list = await apiFetch<CharacterItem[]>(`/api/projects/${project.id}/characters`);
    setChars(list);
    if (list.length > 0 && !activeId) {
      setActiveId(list[0].id);
      setDraft(list[0]);
    }
  };

  useEffect(() => {
    setActiveId(null);
    loadChars();
  }, [project.id]);

  const selectChar = (c: CharacterItem) => {
    setActiveId(c.id);
    setDraft(c);
  };

  const createNewChar = async () => {
    const created = await apiFetch<CharacterItem>(`/api/projects/${project.id}/characters`, {
      method: 'POST',
      body: JSON.stringify({ name: `Character ${chars.length + 1}`, role: 'Supporting' }),
    });
    await loadChars();
    setActiveId(created.id);
    setDraft(created);
  };

  const saveChar = async () => {
    if (!activeId || !draft.name?.trim()) return;
    onSaveState('saving');
    try {
      const updated = await apiFetch<CharacterItem>(`/api/characters/${activeId}`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      });
      setChars((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setDraft(updated);
      onSaveState('saved');
    } catch {
      onSaveState('error');
    }
  };

  const uploadImage = async (file: File) => {
    if (!activeId) return;
    const fd = new FormData();
    fd.append('file', file);
    const updated = await apiFetch<CharacterItem>(`/api/characters/${activeId}/image`, {
      method: 'POST',
      body: fd,
    });
    setChars((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    setDraft(updated);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    await apiFetch(`/api/characters/${deleteTarget.id}`, { method: 'DELETE' });
    setDeleteTarget(null);
    setActiveId(null);
    setDraft({});
    loadChars();
  };

  const profileFields: Array<{ key: keyof CharacterItem; label: string; rows?: number }> = [
    { key: 'name', label: 'Character Name' },
    { key: 'age', label: 'Age' },
    { key: 'role', label: 'Role' },
    { key: 'color', label: 'Accent Color' },
    { key: 'personality', label: 'Personality', rows: 2 },
    { key: 'appearance', label: 'Appearance & Costume', rows: 2 },
    { key: 'strengths', label: 'Strengths', rows: 2 },
    { key: 'weaknesses', label: 'Weaknesses', rows: 2 },
    { key: 'motivation', label: 'Core Motivation', rows: 2 },
    { key: 'goals', label: 'Goals', rows: 2 },
    { key: 'fears', label: 'Deepest Fears', rows: 2 },
    { key: 'dialogue_style', label: 'Dialogue Style (Tenglish / Tone / Catchphrases)', rows: 2 },
    { key: 'internal_conflict', label: 'Internal Conflict', rows: 2 },
    { key: 'external_conflict', label: 'External Conflict', rows: 2 },
    { key: 'backstory', label: 'Backstory', rows: 3 },
    { key: 'character_arc', label: 'Character Arc', rows: 3 },
    { key: 'relationships_summary', label: 'Relationships Overview', rows: 2 },
    { key: 'notes', label: 'Important Notes', rows: 2 },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <Button variant="primary" className="flex-1" onClick={createNewChar}>
            <Plus className="w-4 h-4" /> Add Character
          </Button>
          <div className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setCastView('grid')}
              className={`px-2.5 py-1 rounded-full cursor-pointer transition-colors ${
                castView === 'grid'
                  ? 'bg-[var(--mandali-gold)] text-[#121318] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Grid
            </button>
            <button
              type="button"
              onClick={() => setCastView('binder')}
              className={`px-2.5 py-1 rounded-full cursor-pointer transition-colors ${
                castView === 'binder'
                  ? 'bg-[var(--mandali-gold)] text-[#121318] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Binder
            </button>
          </div>
        </div>
        {castView === 'binder' && chars.length > 0 ? (
          <StudioBinderLookbook
            title="CAST DOSSIER"
            subtitle={project.title}
            line="CHARACTER LOOKBOOK"
            footer="LOCAL ARCHIVE"
            wordmark="CAST"
            openLabel="OPEN DOSSIER"
            closeLabel="CLOSE DOSSIER"
            height="390px"
            sheets={chars.slice(0, 4).map((c, idx): FolderSheet => ({
              code: `CAST 0${idx + 1}`,
              title: c.name,
              detail: `${c.role || 'Cast'}${c.age ? ` · Age ${c.age}` : ''}`,
              image: c.reference_image_path ? mediaUrl(project.slug, c.reference_image_path) : undefined,
            }))}
            onSheetClick={(_sheet, idx) => {
              const hit = chars[idx];
              if (hit) selectChar(hit);
            }}
          />
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5 max-h-[600px] overflow-y-auto pr-0.5">
          {chars.map((c) => {
            const isSelected = activeId === c.id;
            return (
              <Panel
                key={c.id}
                onClick={() => selectChar(c)}
                className={`group relative overflow-hidden p-0 cursor-pointer transition-all ${
                  isSelected ? 'border-[var(--mandali-gold)] bg-[var(--bg-elevated)] ring-1 ring-[var(--mandali-gold)]/35' : 'hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="h-1 w-full" style={{ backgroundColor: c.color || 'var(--mandali-gold)' }} />
                <div className="p-3 flex items-center gap-3">
                  {c.reference_image_path ? (
                    <img
                      src={mediaUrl(project.slug, c.reference_image_path)}
                      alt={c.name}
                      className="w-12 h-14 rounded-[10px] object-cover border border-[var(--border-subtle)] shrink-0"
                    />
                  ) : (
                    <div
                      className="w-12 h-14 rounded-[10px] flex flex-col items-center justify-center border border-[var(--border-subtle)] shrink-0"
                      style={{ backgroundColor: `${c.color || '#D1A75A'}1c`, color: c.color || 'var(--mandali-gold)' }}
                    >
                      <User className="w-5 h-5" />
                      <span className="text-[9px] font-mono-time uppercase opacity-75 mt-0.5">Cast</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="text-sm font-semibold text-[var(--text-primary)] truncate font-telugu">
                        {c.name}
                      </div>
                      <Badge tone={isSelected ? 'gold' : 'muted'}>{c.role || 'Cast'}</Badge>
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      {c.age ? `Age ${c.age}` : 'Age TBD'}{c.motivation ? ` • ${c.motivation}` : ''}
                    </div>
                    {c.character_arc && (
                      <div className="text-[10px] text-[var(--text-muted)] line-clamp-1 font-telugu">
                        Arc: {c.character_arc}
                      </div>
                    )}
                  </div>
                </div>
              </Panel>
            );
          })}
        </div>
        )}
      </div>

      <Panel className="lg:col-span-8 p-5">
        <AnimatePresence mode="wait">
        {activeId ? (
          <motion.div
            key={activeId}
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -8 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-3">
                {draft.reference_image_path && (
                  <img
                    src={mediaUrl(project.slug, draft.reference_image_path)}
                    alt={draft.name}
                    className="w-12 h-12 rounded-[5px] object-cover border border-[var(--border-subtle)]"
                  />
                )}
                <div>
                  <h3 className="text-base font-semibold">{draft.name}</h3>
                  <label className="inline-flex items-center gap-1.5 text-xs text-[var(--mandali-gold-ink)] cursor-pointer hover:underline">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Reference Image</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && uploadImage(e.target.files[0])}
                    />
                  </label>
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="primary" size="sm" onClick={saveChar}>
                  <Save className="w-3.5 h-3.5" /> Save Profile
                </Button>
                <StudioTooltip label="Delete character profile">
                  <Button
                    variant="danger"
                    size="sm"
                    aria-label="Delete character profile"
                    onClick={() => {
                      const found = chars.find((x) => x.id === activeId);
                      if (found) setDeleteTarget(found);
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </StudioTooltip>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {profileFields.map((f) => (
                <div key={String(f.key)} className={f.rows && f.rows >= 3 ? 'md:col-span-2' : ''}>
                  <FieldLabel>{f.label}</FieldLabel>
                  {f.key === 'color' ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={(draft.color as string) || '#D1A75A'}
                        onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                        className="h-9 w-12 bg-transparent border border-[var(--border-subtle)] rounded cursor-pointer"
                      />
                      <Input
                        value={(draft.color as string) || ''}
                        onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                      />
                    </div>
                  ) : f.rows ? (
                    <Textarea
                      rows={f.rows}
                      value={(draft[f.key] as string) || ''}
                      onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                    />
                  ) : (
                    <Input
                      value={(draft[f.key] as string) || ''}
                      onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                    />
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="py-16 text-center text-sm text-[var(--text-secondary)]"
          >
            Create or select a character profile to edit their full arc, conflicts, and dialogue style.
          </motion.div>
        )}
        </AnimatePresence>
      </Panel>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Character?"
        message={`Delete "${deleteTarget?.name}" and their relationship links?`}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};

export const RelationshipMapPanel: React.FC<{ project: Project }> = ({ project }) => {
  const [chars, setChars] = useState<CharacterItem[]>([]);
  const [rels, setRels] = useState<CharacterRelationship[]>([]);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [relType, setRelType] = useState('Friends');
  const [desc, setDesc] = useState('');
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  const loadAll = async () => {
    const [cList, rList] = await Promise.all([
      apiFetch<CharacterItem[]>(`/api/projects/${project.id}/characters`),
      apiFetch<CharacterRelationship[]>(`/api/projects/${project.id}/relationships`),
    ]);
    setChars(cList);
    setRels(rList);
    if (cList.length >= 2 && !sourceId) {
      setSourceId(cList[0].id);
      setTargetId(cList[1].id);
    }

    const rfNodes: Node[] = cList.map((c, i) => ({
      id: c.id,
      position: { x: 100 + (i % 3) * 240, y: 80 + Math.floor(i / 3) * 160 },
      data: { label: `${c.name} (${c.role})` },
      style: {
        background: '#17191E',
        color: '#F4F1EA',
        border: `1.5px solid ${c.color || '#D1A75A'}`,
        borderRadius: 6,
        padding: '8px 12px',
        fontSize: 12,
        fontWeight: 600,
      },
    }));
    const rfEdges: Edge[] = rList.map((r) => ({
      id: r.id,
      source: r.source_character_id,
      target: r.target_character_id,
      label: r.relationship_type,
      markerEnd: { type: MarkerType.ArrowClosed, color: '#D1A75A' },
      style: { stroke: '#D1A75A', strokeWidth: 1.5 },
      labelStyle: { fill: '#F4F1EA', fontSize: 11 },
      labelBgStyle: { fill: '#1A1D24' },
    }));
    setNodes(rfNodes);
    setEdges(rfEdges);
  };

  useEffect(() => {
    loadAll();
  }, [project.id]);

  const addRel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceId || !targetId || sourceId === targetId) return;
    await apiFetch(`/api/projects/${project.id}/relationships`, {
      method: 'POST',
      body: JSON.stringify({
        source_character_id: sourceId,
        target_character_id: targetId,
        relationship_type: relType,
        description: desc,
      }),
    });
    setDesc('');
    loadAll();
  };

  const onConnect = useCallback(
    async (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      await apiFetch(`/api/projects/${project.id}/relationships`, {
        method: 'POST',
        body: JSON.stringify({
          source_character_id: connection.source,
          target_character_id: connection.target,
          relationship_type: relType,
          description: '',
        }),
      });
      setEdges((eds) => addEdge(connection, eds));
      loadAll();
    },
    [project.id, relType]
  );

  const removeRel = async (id: string) => {
    await apiFetch(`/api/relationships/${id}`, { method: 'DELETE' });
    loadAll();
  };

  const charName = (id: string) => chars.find((c) => c.id === id)?.name || 'Unknown';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-4 space-y-4">
        <Panel className="p-4">
          <h3 className="text-sm font-semibold mb-3">Connect Characters</h3>
          {chars.length < 2 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              Add at least 2 characters in the Characters tab to map relationships.
            </p>
          ) : (
            <form onSubmit={addRel} className="space-y-3">
              <div>
                <FieldLabel>From Character</FieldLabel>
                <Select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                  {chars.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Relationship Type</FieldLabel>
                <Select value={relType} onChange={(e) => setRelType(e.target.value)}>
                  {RELATIONSHIP_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>To Character</FieldLabel>
                <Select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                  {chars.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Description / Tension Notes</FieldLabel>
                <Textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Dynamic, secret, or shared past..." />
              </div>
              <Button type="submit" variant="primary" className="w-full">
                <Plus className="w-4 h-4" /> Create Link
              </Button>
            </form>
          )}
        </Panel>

        <Panel className="p-4 space-y-2 max-h-72 overflow-y-auto">
          <h3 className="text-sm font-semibold">Saved Connections ({rels.length})</h3>
          {rels.map((r) => (
            <div key={r.id} className="p-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-start justify-between gap-2 text-xs">
              <div>
                <div className="font-semibold">
                  {charName(r.source_character_id)} → {charName(r.target_character_id)}
                </div>
                <Badge tone="gold" className="mt-1">{r.relationship_type}</Badge>
                {r.description && <p className="text-[var(--text-secondary)] mt-1">{r.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => removeRel(r.id)}
                className="text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </Panel>
      </div>

      <Panel className="lg:col-span-8 h-[540px] overflow-hidden">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          fitView
        >
          <Background color="#262A34" gap={20} />
          <Controls />
        </ReactFlow>
      </Panel>
    </div>
  );
};
