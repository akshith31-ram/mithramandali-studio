import React, { useCallback, useEffect, useRef, useState } from 'react';
import dagre from '@dagrejs/dagre';
import { toPng } from 'html-to-image';
import {
  addEdge,
  Background,
  BackgroundVariant,
  Connection,
  Controls,
  Edge,
  MarkerType,
  MiniMap,
  Node,
  ReactFlow,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toast } from 'sonner';
import {
  Clapperboard,
  Compass,
  ImageDown,
  LayoutGrid,
  Lightbulb,
  Link2,
  Network,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  ActItem,
  BeatItem,
  CharacterItem,
  IdeaItem,
  MindMapItem,
  MindMapNodeData,
  ModuleId,
  Project,
  SaveState,
  SceneItem,
  WorldItem,
} from '@/lib/types';
import { Badge, Button, FieldLabel, Input, Panel, Select, Textarea } from '@/components/ui/primitives';
import { EmptyState } from '@/components/shared/StudioChrome';
import { StudioFlowNodeData, StudioMindNode } from './StudioMindNode';

const nodeTypes = { studioNode: StudioMindNode };

const NODE_CATEGORIES = [
  'Main idea',
  'Character',
  'Event',
  'Plot point',
  'Conflict',
  'Location',
  'Dialogue',
  'Research',
  'Question',
  'Visual idea',
];

const CATEGORY_COLORS: Record<string, string> = {
  'Main idea': '#8F171B',
  Character: '#D1A75A',
  Event: '#4C84B8',
  'Plot point': '#A855F7',
  Conflict: '#E05257',
  Location: '#3EA373',
  Dialogue: '#C96A4A',
  Research: '#7B8794',
  Question: '#E0A958',
  'Visual idea': '#22B8CF',
};

function applyDagreLayout(nodes: Node[], edges: Edge[], direction: 'LR' | 'TB'): Node[] {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: direction, nodesep: 48, ranksep: 90 });

  nodes.forEach((n) => g.setNode(n.id, { width: 220, height: 112 }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);

  return nodes.map((n) => {
    const pos = g.node(n.id);
    return {
      ...n,
      position: { x: pos.x - 110, y: pos.y - 56 },
    };
  });
}

function applyRadialLayout(nodes: Node[]): Node[] {
  if (nodes.length <= 1) return nodes;
  const centerX = 360;
  const centerY = 240;
  const radius = Math.max(220, nodes.length * 36);
  return nodes.map((n, i) => {
    if (i === 0) return { ...n, position: { x: centerX, y: centerY } };
    const angle = ((i - 1) / (nodes.length - 1)) * Math.PI * 2;
    return {
      ...n,
      position: {
        x: Math.round(centerX + Math.cos(angle) * radius),
        y: Math.round(centerY + Math.sin(angle) * (radius * 0.72)),
      },
    };
  });
}

interface Props {
  project: Project | null;
  onSaveState: (s: SaveState) => void;
  onGoProjects: () => void;
  onNavigate?: (m: ModuleId) => void;
}

export const MindMapsView: React.FC<Props> = ({ project, onSaveState, onGoProjects, onNavigate }) => {
  const [maps, setMaps] = useState<MindMapItem[]>([]);
  const [activeMapId, setActiveMapId] = useState<string | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [newMapTitle, setNewMapTitle] = useState('');
  const [nodeSearch, setNodeSearch] = useState('');
  const [acts, setActs] = useState<ActItem[]>([]);
  const [linkOptions, setLinkOptions] = useState<{
    characters: CharacterItem[];
    scenes: SceneItem[];
    beats: BeatItem[];
    locations: WorldItem[];
    ideas: IdeaItem[];
  }>({ characters: [], scenes: [], beats: [], locations: [], ideas: [] });

  const saveTimerRef = useRef<number | null>(null);
  const flowWrapperRef = useRef<HTMLDivElement | null>(null);

  const makeFlowNode = (n: MindMapNodeData): Node => ({
    id: n.id,
    type: 'studioNode',
    position: { x: n.pos_x, y: n.pos_y },
    data: { label: n.label, meta: n } satisfies StudioFlowNodeData,
  });

  const makeFlowEdge = (e: { id: string; source_node_id: string; target_node_id: string; label: string }): Edge => ({
    id: e.id,
    source: e.source_node_id,
    target: e.target_node_id,
    label: e.label,
    animated: false,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#D1A75A' },
    style: { stroke: '#D1A75A', strokeWidth: 1.75 },
    labelStyle: { fill: '#F4F1EA', fontSize: 11, fontWeight: 500 },
    labelBgStyle: { fill: '#1A1D24', fillOpacity: 0.92 },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 4,
  });

  const hydrateMap = (mm: MindMapItem) => {
    const rfNodes = mm.nodes.map(makeFlowNode);
    const rfEdges = mm.edges.map(makeFlowEdge);
    setNodes(rfNodes);
    setEdges(rfEdges);
    setSelectedNodeId(rfNodes[0]?.id || null);
    setSelectedEdgeId(null);
  };

  const loadAll = async () => {
    if (!project) return;
    const [mList, chars, scenes, bb, world, ideas] = await Promise.all([
      apiFetch<MindMapItem[]>(`/api/projects/${project.id}/mind-maps`),
      apiFetch<CharacterItem[]>(`/api/projects/${project.id}/characters`),
      apiFetch<SceneItem[]>(`/api/projects/${project.id}/scenes`),
      apiFetch<{ acts: ActItem[]; beats: BeatItem[] }>(`/api/projects/${project.id}/beat-board`),
      apiFetch<WorldItem[]>(`/api/projects/${project.id}/world`),
      apiFetch<IdeaItem[]>(`/api/ideas?project_id=${project.id}`),
    ]);
    setMaps(mList);
    setActs(bb.acts);
    setLinkOptions({ characters: chars, scenes, beats: bb.beats, locations: world, ideas });
    if (mList.length > 0) {
      const pick = mList.find((m) => m.id === activeMapId) || mList[0];
      setActiveMapId(pick.id);
      hydrateMap(pick);
    }
  };

  useEffect(() => {
    setActiveMapId(null);
    loadAll();
  }, [project?.id]);

  const persistGraph = useCallback(
    async (nextNodes: Node[], nextEdges: Edge[], mapIdToSave?: string) => {
      const targetId = mapIdToSave || activeMapId;
      if (!targetId) return;
      onSaveState('saving');
      try {
        const saved = await apiFetch<MindMapItem>(`/api/mind-maps/${targetId}/graph`, {
          method: 'PUT',
          body: JSON.stringify({
            nodes: nextNodes.map((n) => {
              const d = n.data as StudioFlowNodeData;
              const meta = d?.meta || {
                category: 'Main idea',
                label: d?.label || 'Node',
                description: '',
                notes: '',
                color: '#D1A75A',
                linked_entity_type: '',
                linked_entity_id: '',
              };
              return {
                id: n.id,
                category: meta.category,
                label: d?.label || meta.label,
                description: meta.description,
                notes: meta.notes,
                color: meta.color,
                pos_x: n.position.x,
                pos_y: n.position.y,
                linked_entity_type: meta.linked_entity_type,
                linked_entity_id: meta.linked_entity_id,
              };
            }),
            edges: nextEdges.map((e) => ({
              id: e.id,
              source_node_id: e.source,
              target_node_id: e.target,
              label: typeof e.label === 'string' ? e.label : '',
            })),
          }),
        });
        setMaps((prev) => prev.map((m) => (m.id === saved.id ? saved : m)));
        onSaveState('saved');
      } catch {
        onSaveState('error');
      }
    },
    [activeMapId, onSaveState]
  );

  const scheduleAutosave = (nextNodes: Node[], nextEdges: Edge[]) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      persistGraph(nextNodes, nextEdges);
    }, 650);
  };

  if (!project) {
    return (
      <EmptyState
        icon={<Network className="w-5 h-5" />}
        title="No Active Project Selected"
        description="Open or create a project slate to build interactive story mind maps."
        action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
      />
    );
  }

  const createNewMap = async () => {
    if (!newMapTitle.trim()) return;
    const created = await apiFetch<MindMapItem>(`/api/projects/${project.id}/mind-maps`, {
      method: 'POST',
      body: JSON.stringify({ title: newMapTitle.trim() }),
    });
    setNewMapTitle('');
    setMaps((prev) => [...prev, created]);
    setActiveMapId(created.id);
    hydrateMap(created);
    toast.success(`Created mind map "${created.title}"`);
  };

  const addNode = (category: string) => {
    const id = crypto.randomUUID();
    const color = CATEGORY_COLORS[category] || '#D1A75A';
    const meta: MindMapNodeData = {
      id,
      category,
      label: `${category} Node`,
      description: '',
      notes: '',
      color,
      pos_x: 160 + (nodes.length % 4) * 240,
      pos_y: 100 + Math.floor(nodes.length / 4) * 140,
      linked_entity_type: '',
      linked_entity_id: '',
    };
    const nextNodes = [...nodes, makeFlowNode(meta)];
    setNodes(nextNodes);
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    persistGraph(nextNodes, edges);
  };

  const handleAutoLayout = (mode: 'LR' | 'TB' | 'RADIAL') => {
    const laidOut = mode === 'RADIAL' ? applyRadialLayout(nodes) : applyDagreLayout(nodes, edges, mode);
    setNodes(laidOut);
    persistGraph(laidOut, edges);
    toast.success(`Applied ${mode === 'LR' ? 'Horizontal' : mode === 'TB' ? 'Vertical Hierarchy' : 'Radial'} layout`);
  };

  const insertStoryTemplate = () => {
    const id1 = crypto.randomUUID();
    const id2 = crypto.randomUUID();
    const id3 = crypto.randomUUID();
    const id4 = crypto.randomUUID();
    const tplNodes: MindMapNodeData[] = [
      { id: id1, category: 'Main idea', label: `${project.title} Core Premise`, description: 'Central dramatic spine', notes: '', color: '#8F171B', pos_x: 80, pos_y: 180, linked_entity_type: '', linked_entity_id: '' },
      { id: id2, category: 'Character', label: 'Protagonist Flaw', description: 'What blindspot traps them?', notes: '', color: '#D1A75A', pos_x: 340, pos_y: 60, linked_entity_type: '', linked_entity_id: '' },
      { id: id3, category: 'Conflict', label: 'Escalating Midpoint', description: 'Point of no return', notes: '', color: '#E05257', pos_x: 340, pos_y: 280, linked_entity_type: '', linked_entity_id: '' },
      { id: id4, category: 'Plot point', label: 'Climax & Payoff', description: 'Hardest choice reveals theme', notes: '', color: '#A855F7', pos_x: 620, pos_y: 180, linked_entity_type: '', linked_entity_id: '' },
    ];
    const tplEdges = [
      { id: crypto.randomUUID(), source_node_id: id1, target_node_id: id2, label: 'tested by' },
      { id: crypto.randomUUID(), source_node_id: id1, target_node_id: id3, label: 'triggers' },
      { id: crypto.randomUUID(), source_node_id: id2, target_node_id: id4, label: 'transforms into' },
      { id: crypto.randomUUID(), source_node_id: id3, target_node_id: id4, label: 'forces' },
    ];
    const nextNodes = [...nodes, ...tplNodes.map(makeFlowNode)];
    const nextEdges = [...edges, ...tplEdges.map(makeFlowEdge)];
    setNodes(nextNodes);
    setEdges(nextEdges);
    persistGraph(nextNodes, nextEdges);
    toast.success('Inserted 3-Act Conflict Web starter nodes');
  };

  const exportMapPng = async () => {
    if (!flowWrapperRef.current) return;
    try {
      const dataUrl = await toPng(flowWrapperRef.current, {
        backgroundColor: '#0B0C0F',
        pixelRatio: 2,
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${project.slug}_mindmap.png`;
      a.click();
      toast.success('Exported Mind Map as high-res PNG');
    } catch {
      toast.error('Could not export PNG snapshot.');
    }
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const selectedMeta = (selectedNode?.data as StudioFlowNodeData | undefined)?.meta;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId);

  const updateSelectedMeta = (patch: Partial<MindMapNodeData>) => {
    if (!selectedNodeId) return;
    const nextNodes = nodes.map((n) => {
      if (n.id !== selectedNodeId) return n;
      const curData = n.data as StudioFlowNodeData;
      const merged = { ...curData.meta, ...patch };
      return {
        ...n,
        data: { label: merged.label, meta: merged, dimmed: curData.dimmed } satisfies StudioFlowNodeData,
      };
    });
    setNodes(nextNodes);
    scheduleAutosave(nextNodes, edges);
  };

  const sendNodeToBeat = async () => {
    if (!selectedMeta || !acts[0]) return;
    await apiFetch(`/api/projects/${project.id}/beats`, {
      method: 'POST',
      body: JSON.stringify({
        act_id: acts[0].id,
        title: selectedMeta.label,
        description: selectedMeta.description,
        notes: selectedMeta.notes,
        color: selectedMeta.color,
        status: 'Planned',
      }),
    });
    toast.success(`Sent "${selectedMeta.label}" to Beat Board (${acts[0].title})`);
  };

  const sendNodeToIdea = async () => {
    if (!selectedMeta) return;
    await apiFetch('/api/ideas', {
      method: 'POST',
      body: JSON.stringify({
        project_id: project.id,
        title: selectedMeta.label,
        category: selectedMeta.category === 'Dialogue' ? 'Dialogue idea' : 'Story concept',
        content: [selectedMeta.description, selectedMeta.notes].filter(Boolean).join('\n\n'),
        tags: selectedMeta.category.toLowerCase(),
      }),
    });
    toast.success(`Saved "${selectedMeta.label}" to Idea Vault`);
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId) return;
    const nextNodes = nodes.filter((n) => n.id !== selectedNodeId);
    const nextEdges = edges.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId);
    setNodes(nextNodes);
    setEdges(nextEdges);
    setSelectedNodeId(null);
    persistGraph(nextNodes, nextEdges);
  };

  const getEntityOptions = (kind: string): Array<{ id: string; label: string }> => {
    if (kind === 'character') return linkOptions.characters.map((c) => ({ id: c.id, label: c.name }));
    if (kind === 'scene') return linkOptions.scenes.map((s) => ({ id: s.id, label: `Sc ${s.scene_number}: ${s.slugline}` }));
    if (kind === 'beat') return linkOptions.beats.map((b) => ({ id: b.id, label: b.title }));
    if (kind === 'location') return linkOptions.locations.map((w) => ({ id: w.id, label: w.name }));
    if (kind === 'idea') return linkOptions.ideas.map((i) => ({ id: i.id, label: i.title }));
    return [];
  };

  const filteredNodes = nodes.map((n) => {
    const d = n.data as StudioFlowNodeData;
    const q = nodeSearch.trim().toLowerCase();
    const match =
      !q ||
      d.label.toLowerCase().includes(q) ||
      d.meta.category.toLowerCase().includes(q) ||
      d.meta.description.toLowerCase().includes(q);
    return { ...n, data: { ...d, dimmed: !match } };
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--mandali-gold-ink)]">
            Milestone 3 • Visual Graph Studio
          </div>
          <h1 className="font-editorial text-2xl sm:text-[28px] font-semibold tracking-[-0.02em]">
            Mind Maps — {project.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            className="w-48"
            value={activeMapId || ''}
            onChange={(e) => {
              const found = maps.find((m) => m.id === e.target.value);
              if (found) {
                setActiveMapId(found.id);
                hydrateMap(found);
              }
            }}
          >
            {maps.map((m) => (
              <option key={m.id} value={m.id}>{m.title}</option>
            ))}
          </Select>
          <Input
            className="w-40"
            value={newMapTitle}
            onChange={(e) => setNewMapTitle(e.target.value)}
            placeholder="New map title..."
          />
          <Button variant="secondary" size="sm" onClick={createNewMap}>
            <Plus className="w-3.5 h-3.5" /> New Map
          </Button>
          <Button variant="gold" size="sm" onClick={exportMapPng}>
            <ImageDown className="w-3.5 h-3.5" /> Export PNG
          </Button>
          <Button variant="primary" size="sm" onClick={() => persistGraph(nodes, edges)}>
            <Save className="w-3.5 h-3.5" /> Save Canvas
          </Button>
        </div>
      </div>

      {/* Node Creation + Dagre Auto-Layout Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
        <div className="flex flex-wrap gap-1.5">
          {NODE_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => addNode(cat)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--mandali-gold)] text-[11px] cursor-pointer transition-colors"
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: CATEGORY_COLORS[cat] }} />
              + {cat}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2" />
            <Input
              className="h-7 w-36 pl-7 text-xs"
              value={nodeSearch}
              onChange={(e) => setNodeSearch(e.target.value)}
              placeholder="Find node..."
            />
          </div>
          <Button size="sm" variant="secondary" onClick={() => handleAutoLayout('LR')} title="Horizontal Dagre auto-layout">
            <LayoutGrid className="w-3.5 h-3.5" /> Horizontal
          </Button>
          <Button size="sm" variant="secondary" onClick={() => handleAutoLayout('TB')} title="Top-to-bottom hierarchy">
            Hierarchy
          </Button>
          <Button size="sm" variant="secondary" onClick={() => handleAutoLayout('RADIAL')} title="Radial ring around main idea">
            <Compass className="w-3.5 h-3.5" /> Radial
          </Button>
          <Button size="sm" variant="ghost" onClick={insertStoryTemplate}>
            <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> + 3-Act Web
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Panel ref={flowWrapperRef} className="lg:col-span-8 h-[600px] overflow-hidden relative">
          <ReactFlow
            nodes={filteredNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={(changes) => {
              onNodesChange(changes);
              if (changes.getByType('position').some((c) => !c.dragging)) {
                setTimeout(() => scheduleAutosave(nodes, edges), 50);
              }
            }}
            onEdgesChange={(changes) => {
              onEdgesChange(changes);
              scheduleAutosave(nodes, edges);
            }}
            onNodeDragStop={(_, _node, currentNodes) => persistGraph(currentNodes, edges)}
            onNodeClick={(_, node) => {
              setSelectedNodeId(node.id);
              setSelectedEdgeId(null);
            }}
            onEdgeClick={(_, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeId(null);
            }}
            onConnect={(conn: Connection) => {
              const nextEdges = addEdge(
                {
                  ...conn,
                  id: crypto.randomUUID(),
                  label: 'connects',
                  markerEnd: { type: MarkerType.ArrowClosed, color: '#D1A75A' },
                  style: { stroke: '#D1A75A', strokeWidth: 1.75 },
                  labelStyle: { fill: '#F4F1EA', fontSize: 11 },
                  labelBgStyle: { fill: '#1A1D24', fillOpacity: 0.92 },
                },
                edges
              );
              setEdges(nextEdges);
              persistGraph(nodes, nextEdges);
            }}
            fitView
          >
            <Background variant={BackgroundVariant.Dots} color="#2B303C" gap={20} size={1.2} />
            <Controls />
            <MiniMap
              nodeColor={(n) => ((n.data as StudioFlowNodeData)?.meta?.color || '#D1A75A')}
              maskColor="rgba(11,12,15,0.72)"
            />
          </ReactFlow>
        </Panel>

        <Panel className="lg:col-span-4 p-4 space-y-3">
          {selectedEdge ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                <Badge tone="gold">Connection Link</Badge>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    const next = edges.filter((e) => e.id !== selectedEdge.id);
                    setEdges(next);
                    setSelectedEdgeId(null);
                    persistGraph(nodes, next);
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
              <div>
                <FieldLabel>Relationship Label</FieldLabel>
                <Input
                  value={typeof selectedEdge.label === 'string' ? selectedEdge.label : ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    const next = edges.map((ed) => (ed.id === selectedEdge.id ? { ...ed, label: val } : ed));
                    setEdges(next);
                    scheduleAutosave(nodes, next);
                  }}
                  placeholder="triggers, betrays, reveals, leads to..."
                />
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Tip: Edit relationship verb above to clarify dramatic cause-and-effect ("But / Therefore").
              </p>
            </div>
          ) : selectedMeta ? (
            <>
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                <Badge tone="gold">{selectedMeta.category}</Badge>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="secondary" onClick={sendNodeToBeat} title="Send node to Beat Board">
                    <Clapperboard className="w-3.5 h-3.5" /> Beat
                  </Button>
                  <Button size="sm" variant="secondary" onClick={sendNodeToIdea} title="Save node to Idea Vault">
                    <Lightbulb className="w-3.5 h-3.5" /> Idea
                  </Button>
                  <Button size="sm" variant="danger" onClick={deleteSelectedNode}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
              <div>
                <FieldLabel>Node Title</FieldLabel>
                <Input
                  value={selectedMeta.label}
                  onChange={(e) => updateSelectedMeta({ label: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <FieldLabel>Category</FieldLabel>
                  <Select
                    value={selectedMeta.category}
                    onChange={(e) =>
                      updateSelectedMeta({
                        category: e.target.value,
                        color: CATEGORY_COLORS[e.target.value] || selectedMeta.color,
                      })
                    }
                  >
                    {NODE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel>Accent Color</FieldLabel>
                  <input
                    type="color"
                    value={selectedMeta.color || '#D1A75A'}
                    onChange={(e) => updateSelectedMeta({ color: e.target.value })}
                    className="h-9 w-full bg-transparent border border-[var(--border-subtle)] rounded cursor-pointer"
                  />
                </div>
              </div>
              <div>
                <FieldLabel>Description</FieldLabel>
                <Textarea
                  rows={3}
                  value={selectedMeta.description}
                  onChange={(e) => updateSelectedMeta({ description: e.target.value })}
                />
              </div>
              <div>
                <FieldLabel>Notes</FieldLabel>
                <Textarea
                  rows={2}
                  value={selectedMeta.notes}
                  onChange={(e) => updateSelectedMeta({ notes: e.target.value })}
                />
              </div>
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                <FieldLabel>
                  <span className="inline-flex items-center gap-1">
                    <Link2 className="w-3 h-3" /> Link to Story Element
                  </span>
                </FieldLabel>
                <Select
                  value={selectedMeta.linked_entity_type}
                  onChange={(e) =>
                    updateSelectedMeta({ linked_entity_type: e.target.value, linked_entity_id: '' })
                  }
                >
                  <option value="">Not linked</option>
                  <option value="character">Character</option>
                  <option value="scene">Screenplay Scene</option>
                  <option value="beat">Beat Card</option>
                  <option value="location">Location / World</option>
                  <option value="idea">Idea</option>
                </Select>
                {selectedMeta.linked_entity_type && (
                  <Select
                    value={selectedMeta.linked_entity_id}
                    onChange={(e) => updateSelectedMeta({ linked_entity_id: e.target.value })}
                  >
                    <option value="">Choose record...</option>
                    {getEntityOptions(selectedMeta.linked_entity_type).map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </Select>
                )}
                {selectedMeta.linked_entity_type && selectedMeta.linked_entity_id && onNavigate && (
                  <Button
                    size="sm"
                    variant="gold"
                    className="w-full"
                    onClick={() => {
                      const map: Record<string, ModuleId> = {
                        character: 'story-lab',
                        location: 'story-lab',
                        idea: 'story-lab',
                        scene: 'screenplay',
                        beat: 'beat-board',
                      };
                      onNavigate(map[selectedMeta.linked_entity_type] || 'story-lab');
                    }}
                  >
                    Jump to Linked {selectedMeta.linked_entity_type}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-[var(--text-secondary)] space-y-2">
              <p>Click any node or connecting line to edit labels, colors, links, or promote it to a Beat Card / Idea.</p>
              <p className="text-[var(--text-muted)]">Use Horizontal / Hierarchy / Radial auto-layout above to tidy dense graphs instantly.</p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
};
