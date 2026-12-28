import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toPng, toSvg } from 'html-to-image';
import Fuse from 'fuse.js';
import {
  addEdge,
  Background,
  BackgroundVariant,
  Connection,
  Controls,
  Edge,
  getNodesBounds,
  getViewportForBounds,
  MiniMap,
  OnNodeDrag,
  ReactFlow,
  ReactFlowInstance,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toast } from 'sonner';
import {
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudUpload,
  Compass,
  Copy,
  Crosshair,
  Download,
  FileCode2,
  FileText,
  FolderTree,
  GitBranch,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Maximize2,
  Minimize2,
  Network,
  Pencil,
  Play,
  Plus,
  Redo2,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  Workflow,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ApiEnvelope, useProjectWorkspace } from '@/lib/googleWorkspace';
import { ModuleId, Project, SaveState } from '@/lib/types';
import { Badge, Button, Input, Panel, SectionHeader, Select } from '@/components/ui/primitives';
import { StudioTooltip } from '@/components/ui/StudioTooltip';
import { ConfirmDialog, EmptyState } from '@/components/shared/StudioChrome';
import { DriveFilePickerModal } from '@/components/shared/DriveFilePickerModal';
import type { SketchSavePayload } from './ExcalidrawLazyLayer';
import { NodeInspectorDrawer } from './NodeInspectorDrawer';
import { OutlinerDrawer } from './OutlinerDrawer';
import { StoryLabPullDrawer, StoryLabPullItem } from './StoryLabPullDrawer';
import {
  AiBraindumpModal,
  ImportMindModal,
  PresentationModeOverlay,
  StarterBlueprintGrid,
} from './MindStudioDialogs';
import {
  applyElkLayout,
  braindumpBranchesToSubtree,
  buildBlueprintGraph,
  collectDescendants,
  getAncestorIds,
  getAncestorPath,
  getHiddenIdsAndCounts,
  getTreeIndices,
  graphToMarkdownOutline,
  markdownOutlineToGraph,
  NODE_DIMENSIONS,
  propagateBranchStyling,
} from './layout';
import { MindBridgeContext, mindStudioNodeTypes } from './nodes/MindStudioNodes';
import {
  BraindumpBranch,
  LayoutMode,
  MindMapBoardRecord,
  MindNodeActionBridge,
  MindStudioNode,
  MindStudioNodeData,
  NodeFilterType,
  PersistedGraphPayload,
  TemplateKey,
} from './types';

// Lazy-loaded heavy Excalidraw bundle
const LazyExcalidrawSketchModal = React.lazy(() =>
  import('./ExcalidrawLazyLayer').then((m) => ({ default: m.ExcalidrawSketchModal }))
);
const LazyExcalidrawFreehandBoard = React.lazy(() =>
  import('./ExcalidrawLazyLayer').then((m) => ({ default: m.ExcalidrawFreehandBoard }))
);

const OUTLINER_STORAGE_KEY = 'mithramandali_mind_outliner_open';

interface Props {
  project: Project | null;
  theme?: 'dark' | 'light';
  onSaveState: (s: SaveState) => void;
  onGoProjects: () => void;
  onNavigate?: (m: ModuleId) => void;
}

interface GraphSnapshot {
  nodes: MindStudioNode[];
  edges: Edge[];
}

function makeNodeId(prefix = 'node'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function downloadTextOrUrl(filename: string, urlOrText: string, mime = 'text/plain;charset=utf-8') {
  const href = urlOrText.startsWith('data:')
    ? urlOrText
    : URL.createObjectURL(new Blob([urlOrText], { type: mime }));
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.click();
  if (!urlOrText.startsWith('data:')) {
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
}

export const MindStudioView: React.FC<Props> = ({
  project,
  theme = 'dark',
  onSaveState,
  onGoProjects,
  onNavigate,
}) => {
  const [boards, setBoards] = useState<MindMapBoardRecord[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [mode, setMode] = useState<'graph' | 'whiteboard'>('graph');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('LR');

  const [nodes, setNodes, onNodesChange] = useNodesState<MindStudioNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Search, dim & jump + filter chips
  const [searchTerm, setSearchTerm] = useState('');
  const [nodeTypeFilter, setNodeTypeFilter] = useState<NodeFilterType>('all');
  const [matchCursor, setMatchCursor] = useState(0);

  // Focus subtree drill-in & Pitch Presentation Mode
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);

  // Drawers, menus & modals
  const [outlinerOpen, setOutlinerOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(OUTLINER_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [storyLabDrawerOpen, setStoryLabDrawerOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [transparentExport, setTransparentExport] = useState(false);
  const [braindumpOpen, setBraindumpOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [pullDocPreview, setPullDocPreview] = useState<{ title: string; markdown: string } | null>(null);

  const [editingSketchNodeId, setEditingSketchNodeId] = useState<string | null>(null);
  const [mediaAttachNodeId, setMediaAttachNodeId] = useState<string | null>(null);
  const [newBoardOpen, setNewBoardOpen] = useState(false);
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [newBoardTemplate, setNewBoardTemplate] = useState<TemplateKey | 'empty'>('short_film_beats');
  const [deleteBoardTarget, setDeleteBoardTarget] = useState<MindMapBoardRecord | null>(null);
  const [renamingBoardId, setRenamingBoardId] = useState<string | null>(null);
  const [renameBoardDraft, setRenameBoardDraft] = useState('');

  // AI Expand state
  const [expandMode, setExpandMode] = useState<'ideas' | 'scenes' | 'beats' | 'shots'>('ideas');
  const [expandingAi, setExpandingAi] = useState(false);

  // History Undo/Redo + Debounced Save
  const undoStackRef = useRef<GraphSnapshot[]>([]);
  const redoStackRef = useRef<GraphSnapshot[]>([]);
  const [historyMeta, setHistoryMeta] = useState({ undo: 0, redo: 0 });
  const [localSaveLabel, setLocalSaveLabel] = useState<'Saved locally' | 'Saving...' | 'Unsaved'>('Saved locally');
  const saveTimerRef = useRef<number | null>(null);
  const suppressSaveRef = useRef(true);
  const rfInstanceRef = useRef<ReactFlowInstance<MindStudioNode, Edge> | null>(null);
  const canvasWrapperRef = useRef<HTMLDivElement>(null);

  // Mutable refs for keyboard / callback closures
  const nodesRef = useRef<MindStudioNode[]>(nodes);
  const edgesRef = useRef<Edge[]>(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;

  const { workspace } = useProjectWorkspace(project?.id);

  const activeBoard = boards.find((b) => b.id === activeBoardId) || null;

  useEffect(() => {
    try {
      window.localStorage.setItem(OUTLINER_STORAGE_KEY, String(outlinerOpen));
    } catch {
      // ignore
    }
  }, [outlinerOpen]);

  const hydrateBoardIntoCanvas = useCallback(
    (board: MindMapBoardRecord) => {
      suppressSaveRef.current = true;
      undoStackRef.current = [];
      redoStackRef.current = [];
      setHistoryMeta({ undo: 0, redo: 0 });
      setFocusNodeId(null);
      setPresenting(false);

      let parsed: PersistedGraphPayload = { nodes: [], edges: [], layoutMode: 'LR' };
      try {
        parsed = JSON.parse(board.graph_json || '{}');
      } catch {
        parsed = { nodes: [], edges: [], layoutMode: 'LR' };
      }

      const rawNodes: MindStudioNode[] = (parsed.nodes || []).map((n) => {
        const sk = board.sketches?.[n.id];
        return {
          ...n,
          type: n.type || 'ideaNode',
          data: {
            ...n.data,
            editingNow: false,
            sketchSvg: sk?.svg_preview || n.data?.sketchSvg || '',
            sketchTitle: sk?.title || n.data?.sketchTitle || n.data?.label,
          },
        };
      });

      const styled = propagateBranchStyling(rawNodes, parsed.edges || []);
      setNodes(styled.nodes);
      setEdges(styled.edges);
      setLayoutMode((parsed.layoutMode as LayoutMode) || 'LR');
      setSelectedNodeId(styled.nodes[0]?.id || null);
      setLocalSaveLabel('Saved locally');

      window.setTimeout(() => {
        suppressSaveRef.current = false;
        rfInstanceRef.current?.fitView({ padding: 0.2, duration: 240 });
      }, 120);
    },
    [setEdges, setNodes]
  );

  const loadBoards = useCallback(async () => {
    if (!project) return;
    let list = await apiFetch<MindMapBoardRecord[]>(`/api/mindmaps?project_id=${project.id}`);
    if (list.length === 0) {
      const created = await apiFetch<MindMapBoardRecord>('/api/mindmaps', {
        method: 'POST',
        body: JSON.stringify({
          project_id: project.id,
          title: `${project.title} — Story Mind Studio`,
          template_key: 'short_film_beats',
        }),
      });
      list = [created];
    }
    setBoards(list);
    const chosen = list.find((b) => b.id === activeBoardId) || list[0];
    if (chosen) {
      setActiveBoardId(chosen.id);
      hydrateBoardIntoCanvas(chosen);
    }
  }, [project?.id]);

  useEffect(() => {
    setActiveBoardId(null);
    loadBoards();
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [project?.id]);

  // Serialize clean graph JSON & auto-save with 800ms debounce
  const scheduleGraphSave = useCallback(
    (nextNodes: MindStudioNode[], nextEdges: Edge[], nextLayout: LayoutMode) => {
      if (!activeBoardId || suppressSaveRef.current) return;
      setLocalSaveLabel('Saving...');
      onSaveState('saving');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);

      saveTimerRef.current = window.setTimeout(async () => {
        const cleanNodes = nextNodes.map((n) => ({
          ...n,
          data: {
            ...n.data,
            editingNow: false,
            dimmed: false,
            searchQuery: undefined,
            isHighlighted: undefined,
            hiddenChildCount: undefined,
          },
        }));
        const graphPayload: PersistedGraphPayload = {
          nodes: cleanNodes,
          edges: nextEdges,
          viewport: rfInstanceRef.current?.getViewport() || { x: 0, y: 0, zoom: 1 },
          collapsedNodeIds: cleanNodes.filter((n) => n.data.collapsed).map((n) => n.id),
          layoutMode: nextLayout,
        };
        const serialized = JSON.stringify(graphPayload);
        try {
          const updated = await apiFetch<MindMapBoardRecord>(`/api/mindmaps/${activeBoardId}`, {
            method: 'PUT',
            body: JSON.stringify({ graph_json: serialized }),
          });
          setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
          setLocalSaveLabel('Saved locally');
          onSaveState('saved');
        } catch {
          setLocalSaveLabel('Unsaved');
          onSaveState('error');
        }
      }, 800);
    },
    [activeBoardId, onSaveState]
  );

  useEffect(() => {
    scheduleGraphSave(nodes, edges, layoutMode);
  }, [nodes, edges, layoutMode, scheduleGraphSave]);

  const pushUndoSnapshot = useCallback((prevNodes: MindStudioNode[], prevEdges: Edge[]) => {
    undoStackRef.current.push({
      nodes: prevNodes.map((n) => ({ ...n, data: { ...n.data, editingNow: false } })),
      edges: prevEdges.map((e) => ({ ...e })),
    });
    if (undoStackRef.current.length > 40) undoStackRef.current.shift();
    redoStackRef.current = [];
    setHistoryMeta({ undo: undoStackRef.current.length, redo: 0 });
  }, []);

  const handleUndo = useCallback(() => {
    const snap = undoStackRef.current.pop();
    if (!snap) return;
    redoStackRef.current.push({ nodes: nodesRef.current, edges: edgesRef.current });
    const styled = propagateBranchStyling(snap.nodes, snap.edges);
    setNodes(styled.nodes);
    setEdges(styled.edges);
    setHistoryMeta({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
  }, [setEdges, setNodes]);

  const handleRedo = useCallback(() => {
    const snap = redoStackRef.current.pop();
    if (!snap) return;
    undoStackRef.current.push({ nodes: nodesRef.current, edges: edgesRef.current });
    const styled = propagateBranchStyling(snap.nodes, snap.edges);
    setNodes(styled.nodes);
    setEdges(styled.edges);
    setHistoryMeta({ undo: undoStackRef.current.length, redo: redoStackRef.current.length });
  }, [setEdges, setNodes]);

  const runLayoutAndApply = useCallback(
    async (rawNodes: MindStudioNode[], rawEdges: Edge[], targetMode: LayoutMode) => {
      const styled = propagateBranchStyling(rawNodes, rawEdges);
      const { hiddenIds } = getHiddenIdsAndCounts(styled.nodes, styled.edges);
      const visible = styled.nodes.filter((n) => !hiddenIds.has(n.id));
      const positioned = await applyElkLayout(visible, styled.edges, targetMode);
      const posMap = new Map(positioned.map((p) => [p.id, p.position]));
      const merged = styled.nodes.map((n) => ({
        ...n,
        position: posMap.get(n.id) || n.position,
      }));
      setNodes(merged);
      setEdges(styled.edges);
    },
    [setEdges, setNodes]
  );

  // Add root topic on empty board
  const addFirstTopic = useCallback(
    (label?: string) => {
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      pushUndoSnapshot(curNodes, curEdges);
      const id = makeNodeId('root');
      const rootNode: MindStudioNode = {
        id,
        type: 'ideaNode',
        position: { x: 100, y: 220 },
        data: {
          label: label || project?.title || 'Central Story Concept',
          category: 'Main idea',
          color: '#8F171B',
          branchColor: '#8F171B',
          tags: ['Root'],
          isRoot: true,
          editingNow: true,
        },
      };
      setNodes([rootNode]);
      setEdges([]);
      setSelectedNodeId(id);
      window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.25, duration: 220 }), 50);
    },
    [project?.title, pushUndoSnapshot, setEdges, setNodes]
  );

  // Add child node (`Tab`) or sibling node (`Enter`) with immediate inline edit
  const addChildNode = useCallback(
    async (
      parentId: string,
      opts?: {
        nodeType?: MindStudioNode['type'];
        label?: string;
        category?: string;
        notes?: string;
        editImmediately?: boolean;
        openSketchAfter?: boolean;
        openMediaAfter?: boolean;
      }
    ) => {
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      if (curNodes.length === 0) {
        addFirstTopic(opts?.label);
        return;
      }
      const parent = curNodes.find((n) => n.id === parentId) || curNodes[0];
      if (!parent) return;

      pushUndoSnapshot(curNodes, curEdges);
      const newId = makeNodeId(opts?.nodeType === 'sketchNode' ? 'sketch' : opts?.nodeType === 'mediaNode' ? 'media' : 'node');
      const inheritedColor = parent.data.isRoot ? undefined : parent.data.branchColor || parent.data.color;

      const newNode: MindStudioNode = {
        id: newId,
        type: opts?.nodeType || 'ideaNode',
        position: {
          x: parent.position.x + 280,
          y: parent.position.y + 40,
        },
        data: {
          label:
            opts?.label ||
            (opts?.nodeType === 'sketchNode'
              ? 'Visual Sketch'
              : opts?.nodeType === 'mediaNode'
              ? 'Visual Reference'
              : 'New Idea'),
          category:
            opts?.category ||
            (opts?.nodeType === 'sketchNode' || opts?.nodeType === 'mediaNode' ? 'Visual idea' : 'Idea'),
          color: inheritedColor,
          branchColor: inheritedColor,
          notes: opts?.notes || '',
          tags: [],
          editingNow: opts?.editImmediately ?? true,
        },
      };

      const nextEdge: Edge = {
        id: `e-${parent.id}-${newId}`,
        source: parent.id,
        target: newId,
        type: 'default',
      };

      const updatedNodes: MindStudioNode[] = [
        ...curNodes.map((n): MindStudioNode =>
          n.id === parent.id
            ? { ...n, data: { ...n.data, collapsed: false, editingNow: false } }
            : { ...n, data: { ...n.data, editingNow: false } }
        ),
        newNode,
      ];
      const updatedEdges = [...curEdges, nextEdge];

      await runLayoutAndApply(updatedNodes, updatedEdges, layoutMode);
      setSelectedNodeId(newId);
      if (opts?.openSketchAfter) {
        setEditingSketchNodeId(newId);
      }
      if (opts?.openMediaAfter) {
        setMediaAttachNodeId(newId);
      }
    },
    [addFirstTopic, layoutMode, pushUndoSnapshot, runLayoutAndApply]
  );

  const addSiblingNode = useCallback(
    async (nodeId: string) => {
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      const { parentMap } = getTreeIndices(curNodes, curEdges);
      const parentId = parentMap.get(nodeId) || curNodes.find((n) => n.data.isRoot)?.id || curNodes[0]?.id;
      if (!parentId) return;
      await addChildNode(parentId, { editImmediately: true });
    },
    [addChildNode]
  );

  const deleteNodeById = useCallback(
    (nodeId: string) => {
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      const target = curNodes.find((n) => n.id === nodeId);
      if (!target || target.data.isRoot) {
        if (target?.data.isRoot) toast.info('Central Root node cannot be deleted.');
        return;
      }
      pushUndoSnapshot(curNodes, curEdges);
      const nextNodes = curNodes.filter((n) => n.id !== nodeId);
      const nextEdges = curEdges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      const styled = propagateBranchStyling(nextNodes, nextEdges);
      setNodes(styled.nodes);
      setEdges(styled.edges);
      setSelectedNodeId(styled.nodes[0]?.id || null);
      if (focusNodeId === nodeId) setFocusNodeId(null);
      if (activeBoardId && target.type === 'sketchNode') {
        apiFetch(`/api/mindmaps/${activeBoardId}/sketches/${nodeId}`, { method: 'DELETE' }).catch(() => {});
      }
      toast.success(`Removed "${target.data.label}"`, {
        action: {
          label: 'Undo',
          onClick: () => handleUndo(),
        },
      });
    },
    [activeBoardId, focusNodeId, handleUndo, pushUndoSnapshot, setEdges, setNodes]
  );

  // Outliner Indent (Tab -> reparent under previous sibling) & Outdent (Shift+Tab -> reparent under grandparent)
  const indentNode = useCallback(
    async (nodeId: string) => {
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      const { childrenMap, parentMap } = getTreeIndices(curNodes, curEdges);
      const parentId = parentMap.get(nodeId);
      if (!parentId) return;
      const siblings = childrenMap.get(parentId) || [];
      const idx = siblings.indexOf(nodeId);
      if (idx <= 0) return;
      const newParentId = siblings[idx - 1];
      pushUndoSnapshot(curNodes, curEdges);
      const nextEdges = [
        ...curEdges.filter((e) => e.target !== nodeId),
        { id: `e-${newParentId}-${nodeId}`, source: newParentId, target: nodeId, type: 'default' },
      ];
      await runLayoutAndApply(curNodes, nextEdges, layoutMode);
    },
    [layoutMode, pushUndoSnapshot, runLayoutAndApply]
  );

  const outdentNode = useCallback(
    async (nodeId: string) => {
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      const { parentMap } = getTreeIndices(curNodes, curEdges);
      const parentId = parentMap.get(nodeId);
      if (!parentId) return;
      const grandParentId = parentMap.get(parentId);
      if (!grandParentId) return;
      pushUndoSnapshot(curNodes, curEdges);
      const nextEdges = [
        ...curEdges.filter((e) => e.target !== nodeId),
        { id: `e-${grandParentId}-${nodeId}`, source: grandParentId, target: nodeId, type: 'default' },
      ];
      await runLayoutAndApply(curNodes, nextEdges, layoutMode);
    },
    [layoutMode, pushUndoSnapshot, runLayoutAndApply]
  );

  const reorderNodesByIds = useCallback(
    (orderedIds: string[]) => {
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      pushUndoSnapshot(curNodes, curEdges);
      const byId = new Map(curNodes.map((n) => [n.id, n]));
      const reordered: MindStudioNode[] = [];
      orderedIds.forEach((id) => {
        const found = byId.get(id);
        if (found) {
          reordered.push(found);
          byId.delete(id);
        }
      });
      byId.forEach((rem) => reordered.push(rem));
      const { parentMap } = getTreeIndices(reordered, curEdges);
      const rank = new Map(reordered.map((n, i) => [n.id, i]));
      const nextEdges = [...curEdges].sort((a, b) => {
        const pa = parentMap.get(a.target) || '';
        const pb = parentMap.get(b.target) || '';
        if (pa !== pb) return pa.localeCompare(pb);
        return (rank.get(a.target) ?? 0) - (rank.get(b.target) ?? 0);
      });
      const styled = propagateBranchStyling(reordered, nextEdges);
      setNodes(styled.nodes);
      setEdges(styled.edges);
    },
    [pushUndoSnapshot, setEdges, setNodes]
  );

  const actionBridge: MindNodeActionBridge = useMemo(
    () => ({
      commitInlineEdit: (nodeId, nextLabel) => {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, label: nextLabel, editingNow: false } } : n
          )
        );
      },
      cancelInlineEdit: (nodeId) => {
        setNodes((prev) =>
          prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, editingNow: false } } : n))
        );
      },
      startInlineEdit: (nodeId) => {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === nodeId
              ? { ...n, data: { ...n.data, editingNow: true } }
              : { ...n, data: { ...n.data, editingNow: false } }
          )
        );
      },
      toggleCollapse: (nodeId) => {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, collapsed: !n.data.collapsed } } : n
          )
        );
      },
      openSketchModal: (nodeId) => setEditingSketchNodeId(nodeId),
      quickJumpLink: (node) => {
        if (node.data.linkedUrl) {
          window.open(node.data.linkedUrl, '_blank', 'noreferrer');
          return;
        }
        if (node.data.linkedModule && onNavigate) {
          onNavigate(node.data.linkedModule);
          return;
        }
        if (onNavigate) {
          const t = node.data.linkedEntityType;
          onNavigate(t === 'shot' ? 'shot-list' : t === 'beat' ? 'beat-board' : t === 'character' || t === 'location' || t === 'idea' ? 'story-lab' : 'screenplay');
        }
      },
      openMediaAttach: (nodeId) => setMediaAttachNodeId(nodeId),
      focusSubtree: (nodeId) => {
        setFocusNodeId(nodeId);
        window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.25, duration: 250 }), 60);
      },
    }),
    [onNavigate, setNodes]
  );

  // Fuse.js fuzzy search across nodes
  const searchMatchIds = useMemo(() => {
    const q = searchTerm.trim();
    const candidates =
      nodeTypeFilter === 'all' ? nodes : nodes.filter((n) => n.type === nodeTypeFilter);
    if (!q) {
      return nodeTypeFilter === 'all' ? [] : candidates.map((n) => n.id);
    }
    const fuse = new Fuse(candidates, {
      keys: [
        { name: 'data.label', weight: 0.5 },
        { name: 'data.notes', weight: 0.28 },
        { name: 'data.tags', weight: 0.14 },
        { name: 'data.category', weight: 0.08 },
      ],
      threshold: 0.36,
      ignoreLocation: true,
    });
    return fuse.search(q).map((r) => r.item.id);
  }, [nodes, searchTerm, nodeTypeFilter]);

  const activeSearchMatchId =
    searchMatchIds.length > 0 ? searchMatchIds[matchCursor % searchMatchIds.length] : null;

  const jumpToSearchMatch = useCallback(
    (targetIdx: number) => {
      if (searchMatchIds.length === 0) return;
      const safeIdx = ((targetIdx % searchMatchIds.length) + searchMatchIds.length) % searchMatchIds.length;
      setMatchCursor(safeIdx);
      const matchId = searchMatchIds[safeIdx];
      const ancestors = getAncestorIds(matchId, nodesRef.current, edgesRef.current);
      if (ancestors.length > 0) {
        const ancSet = new Set(ancestors);
        setNodes((prev) =>
          prev.map((n) => (ancSet.has(n.id) && n.data.collapsed ? { ...n, data: { ...n.data, collapsed: false } } : n))
        );
      }
      setSelectedNodeId(matchId);
      const target = nodesRef.current.find((n) => n.id === matchId);
      if (target && rfInstanceRef.current) {
        window.setTimeout(() => {
          rfInstanceRef.current?.setCenter(target.position.x + 110, target.position.y + 45, {
            zoom: 1.05,
            duration: 280,
          });
        }, 60);
      }
    },
    [searchMatchIds, setNodes]
  );

  // Auto-expand collapsed ancestors when typing a search query matches a collapsed node
  useEffect(() => {
    if (!searchTerm.trim() || searchMatchIds.length === 0) {
      setMatchCursor(0);
      return;
    }
    setMatchCursor(0);
    const firstId = searchMatchIds[0];
    const ancestors = getAncestorIds(firstId, nodesRef.current, edgesRef.current);
    if (ancestors.some((aid) => nodesRef.current.find((n) => n.id === aid)?.data.collapsed)) {
      const ancSet = new Set(ancestors);
      setNodes((prev) =>
        prev.map((n) => (ancSet.has(n.id) && n.data.collapsed ? { ...n, data: { ...n.data, collapsed: false } } : n))
      );
    }
  }, [searchTerm, searchMatchIds, setNodes]);

  // Compute visible nodes (collapsed subtrees + Focus Subtree + search/filter dimming)
  const { visibleNodes, visibleEdges } = useMemo(() => {
    const { hiddenIds, hiddenCounts } = getHiddenIdsAndCounts(nodes, edges);
    const { childrenMap } = getTreeIndices(nodes, edges);
    const focusAllowed =
      focusNodeId && nodes.some((n) => n.id === focusNodeId)
        ? new Set([focusNodeId, ...collectDescendants(focusNodeId, childrenMap)])
        : null;

    const filterActive = Boolean(searchTerm.trim() || nodeTypeFilter !== 'all');
    const matchSet = new Set(searchMatchIds);

    const vNodes: MindStudioNode[] = nodes
      .filter((n) => !hiddenIds.has(n.id))
      .filter((n) => !focusAllowed || focusAllowed.has(n.id))
      .map((n): MindStudioNode => ({
        ...n,
        selected: n.id === selectedNodeId,
        data: {
          ...n.data,
          hiddenChildCount: hiddenCounts.get(n.id) || 0,
          searchQuery: searchTerm.trim(),
          isHighlighted: Boolean(searchTerm.trim() && activeSearchMatchId === n.id),
          dimmed: filterActive ? !matchSet.has(n.id) : false,
        },
      }));
    const visSet = new Set(vNodes.map((n) => n.id));
    const vEdges = edges.filter((e) => visSet.has(e.source) && visSet.has(e.target));
    return { visibleNodes: vNodes, visibleEdges: vEdges };
  }, [nodes, edges, focusNodeId, searchTerm, nodeTypeFilter, searchMatchIds, activeSearchMatchId, selectedNodeId]);

  // Pitch / Presentation slides (Root -> Top branches -> SketchNodes)
  const presentationSlides = useMemo(() => {
    const { childrenMap, parentMap, nodeMap } = getTreeIndices(nodes, edges);
    const root = nodes.find((n) => n.data.isRoot) || nodes.find((n) => !parentMap.has(n.id)) || nodes[0];
    if (!root) return [];
    const slides: MindStudioNode[] = [root];
    const seen = new Set<string>([root.id]);
    for (const cid of childrenMap.get(root.id) || []) {
      const c = nodeMap.get(cid);
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        slides.push(c);
      }
    }
    for (const n of nodes) {
      if (n.type === 'sketchNode' && !seen.has(n.id)) {
        seen.add(n.id);
        slides.push(n);
      }
    }
    return slides;
  }, [nodes, edges]);

  const goToSlide = useCallback(
    (idx: number) => {
      if (presentationSlides.length === 0) return;
      const clamped = Math.max(0, Math.min(presentationSlides.length - 1, idx));
      setSlideIndex(clamped);
      const slideNode = presentationSlides[clamped];
      if (slideNode && rfInstanceRef.current) {
        const anc = getAncestorIds(slideNode.id, nodesRef.current, edgesRef.current);
        if (anc.length > 0) {
          const ancSet = new Set(anc);
          setNodes((prev) =>
            prev.map((n) => (ancSet.has(n.id) && n.data.collapsed ? { ...n, data: { ...n.data, collapsed: false } } : n))
          );
        }
        setSelectedNodeId(slideNode.id);
        rfInstanceRef.current.setCenter(slideNode.position.x + 115, slideNode.position.y + 55, {
          zoom: 1.15,
          duration: 380,
        });
      }
    },
    [presentationSlides, setNodes]
  );

  // Mind Elixir & Pitch Keyboard Ergonomics
  useEffect(() => {
    if (mode !== 'graph' || editingSketchNodeId || mediaAttachNodeId || newBoardOpen || braindumpOpen || importModalOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (presenting) {
        if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault();
          goToSlide(slideIndex + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goToSlide(slideIndex - 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setPresenting(false);
          rfInstanceRef.current?.fitView({ padding: 0.2, duration: 250 });
        }
        return;
      }

      const activeEl = document.activeElement;
      const tag = activeEl?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (activeEl as HTMLElement)?.isContentEditable) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === 'Tab' && selectedNodeId) {
        e.preventDefault();
        addChildNode(selectedNodeId, { editImmediately: true });
      } else if (e.key === 'Enter' && selectedNodeId) {
        e.preventDefault();
        addSiblingNode(selectedNodeId);
      } else if (e.key === ' ' && selectedNodeId) {
        e.preventDefault();
        actionBridge.toggleCollapse(selectedNodeId);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        rfInstanceRef.current?.fitView({ padding: 0.2, duration: 250 });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeId) {
        e.preventDefault();
        deleteNodeById(selectedNodeId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    mode,
    presenting,
    slideIndex,
    goToSlide,
    selectedNodeId,
    editingSketchNodeId,
    mediaAttachNodeId,
    newBoardOpen,
    braindumpOpen,
    importModalOpen,
    addChildNode,
    addSiblingNode,
    deleteNodeById,
    actionBridge,
    handleUndo,
    handleRedo,
  ]);

  // Drag-to-Reparent
  const handleNodeDragStop: OnNodeDrag<MindStudioNode> = useCallback(
    (_event, draggedNode) => {
      if (draggedNode.data.isRoot) return;
      const curNodes = nodesRef.current;
      const curEdges = edgesRef.current;
      const { childrenMap } = getTreeIndices(curNodes, curEdges);
      const subtreeIds = collectDescendants(draggedNode.id, childrenMap);

      const dDims = NODE_DIMENSIONS[draggedNode.type || 'ideaNode'] || NODE_DIMENSIONS.ideaNode;
      const cx = draggedNode.position.x + dDims.width / 2;
      const cy = draggedNode.position.y + dDims.height / 2;

      const dropTarget = curNodes.find((candidate) => {
        if (candidate.id === draggedNode.id || subtreeIds.has(candidate.id)) return false;
        const cDims = NODE_DIMENSIONS[candidate.type || 'ideaNode'] || NODE_DIMENSIONS.ideaNode;
        return (
          cx >= candidate.position.x &&
          cx <= candidate.position.x + cDims.width &&
          cy >= candidate.position.y &&
          cy <= candidate.position.y + cDims.height
        );
      });

      if (!dropTarget) return;

      pushUndoSnapshot(curNodes, curEdges);
      const withoutOldParent = curEdges.filter((e) => e.target !== draggedNode.id);
      const nextEdges: Edge[] = [
        ...withoutOldParent,
        {
          id: `e-${dropTarget.id}-${draggedNode.id}`,
          source: dropTarget.id,
          target: draggedNode.id,
          type: 'default',
        },
      ];
      runLayoutAndApply(curNodes, nextEdges, layoutMode);
      toast.success(`Reparented '${draggedNode.data.label}' under '${dropTarget.data.label}'`);
    },
    [layoutMode, pushUndoSnapshot, runLayoutAndApply]
  );

  const updateNodeData = useCallback(
    (nodeId: string, patch: Partial<MindStudioNodeData>) => {
      setNodes((prev) => {
        const next = prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...patch } } : n));
        return patch.branchColor || patch.color ? propagateBranchStyling(next, edgesRef.current).nodes : next;
      });
    },
    [setNodes]
  );

  if (!project) {
    return (
      <EmptyState
        icon={<Network className="w-5 h-5" />}
        title="No Active Project Selected"
        description="Open a project slate to launch Mind Studio (Hybrid Mind Graph + Freehand Excalidraw Board)."
        action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
      />
    );
  }

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;
  const anyCollapsed = nodes.some((n) => n.data.collapsed);

  // ── Actions ─────────────────────────────────────────────────────────────

  const handleApplyBlueprint = async (key: TemplateKey) => {
    pushUndoSnapshot(nodes, edges);
    const built = buildBlueprintGraph(key, project.title);
    await runLayoutAndApply(built.nodes, built.edges, layoutMode);
    setSelectedNodeId(built.nodes[0]?.id || null);
    window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 240 }), 80);
    toast.success('Loaded starter blueprint');
  };

  const handleAiExpand = async () => {
    if (!activeBoard || !selectedNode) return;
    setExpandingAi(true);
    try {
      const ancestorPath = getAncestorPath(selectedNode.id, nodes, edges);
      const res = await apiFetch<{
        ok: boolean;
        configured: boolean;
        suggestions: Array<{ title: string; category: string; notes: string }>;
        message: string;
      }>(`/api/mindmaps/${activeBoard.id}/ai-expand`, {
        method: 'POST',
        body: JSON.stringify({
          node_id: selectedNode.id,
          node_text: selectedNode.data.label,
          ancestor_path: ancestorPath,
          expand_mode: expandMode,
        }),
      });
      if (!res.ok || !res.suggestions?.length) {
        toast.info(res.message || 'No AI suggestions returned. Configure an AI key in Settings or add nodes manually.');
        return;
      }

      pushUndoSnapshot(nodes, edges);
      const inheritedColor = selectedNode.data.isRoot ? undefined : selectedNode.data.branchColor || selectedNode.data.color;
      const newNodes: MindStudioNode[] = [];
      const newEdges: Edge[] = [];
      res.suggestions.forEach((sug, idx) => {
        const cid = makeNodeId('ai');
        newNodes.push({
          id: cid,
          type: 'ideaNode',
          position: { x: selectedNode.position.x + 280, y: selectedNode.position.y + idx * 100 },
          data: {
            label: sug.title,
            category: sug.category || 'Idea',
            notes: sug.notes || '',
            color: inheritedColor,
            branchColor: inheritedColor,
            tags: ['AI'],
          },
        });
        newEdges.push({ id: `e-${selectedNode.id}-${cid}`, source: selectedNode.id, target: cid, type: 'default' });
      });

      const mergedNodes = nodes
        .map((n) => (n.id === selectedNode.id ? { ...n, data: { ...n.data, collapsed: false } } : n))
        .concat(newNodes);
      await runLayoutAndApply(mergedNodes, [...edges, ...newEdges], layoutMode);
      toast.success(`Added ${newNodes.length} AI branches`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI Expand failed.');
    } finally {
      setExpandingAi(false);
    }
  };

  const handleInsertBraindumpSubtree = async (rootLabel: string, branches: BraindumpBranch[]) => {
    pushUndoSnapshot(nodes, edges);
    if (nodes.length === 0) {
      const rootId = makeNodeId('root');
      const rootNode: MindStudioNode = {
        id: rootId,
        type: 'ideaNode',
        position: { x: 80, y: 220 },
        data: { label: rootLabel || project.title, category: 'Main idea', color: '#8F171B', branchColor: '#8F171B', isRoot: true, tags: ['Root'] },
      };
      const sub = braindumpBranchesToSubtree(rootId, branches, 360, 80);
      await runLayoutAndApply([rootNode, ...sub.nodes], sub.edges, layoutMode);
      setSelectedNodeId(rootId);
    } else {
      const parent = selectedNode || nodes.find((n) => n.data.isRoot) || nodes[0];
      const sub = braindumpBranchesToSubtree(parent.id, branches, parent.position.x + 280, parent.position.y);
      await runLayoutAndApply([...nodes, ...sub.nodes], [...edges, ...sub.edges], layoutMode);
    }
    window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 240 }), 80);
    toast.success(`Inserted ${branches.length} AI brain-dump branches`, {
      action: { label: 'Undo', onClick: () => handleUndo() },
    });
  };

  const handleDropStoryLabEntity = async (item: StoryLabPullItem) => {
    pushUndoSnapshot(nodes, edges);
    let baseNodes = nodes;
    let baseEdges = edges;
    let parent = selectedNode || nodes.find((n) => n.data.isRoot) || nodes[0];

    if (!parent) {
      const rootId = makeNodeId('root');
      parent = {
        id: rootId,
        type: 'ideaNode',
        position: { x: 80, y: 220 },
        data: { label: project.title, category: 'Main idea', color: '#8F171B', branchColor: '#8F171B', isRoot: true, tags: ['Root'] },
      };
      baseNodes = [parent];
    }

    const nid = makeNodeId('sl');
    const newNode: MindStudioNode = {
      id: nid,
      type: 'studioLinkNode',
      position: { x: parent.position.x + 280, y: parent.position.y + 60 },
      data: {
        label: item.title,
        category: item.entityType,
        notes: item.notes,
        linkedEntityType: item.entityType,
        linkedEntityId: item.id,
        linkedModule: item.entityType === 'scene' ? 'screenplay' : 'story-lab',
        color: '#3EA373',
        branchColor: parent.data.isRoot ? '#3EA373' : parent.data.branchColor,
      },
    };
    const newEdge: Edge = { id: `e-${parent.id}-${nid}`, source: parent.id, target: nid, type: 'default' };
    await runLayoutAndApply([...baseNodes, newNode], [...baseEdges, newEdge], layoutMode);
    setSelectedNodeId(nid);
    toast.success(`Dropped "${item.title}" onto canvas`);
  };

  const handlePromote = async (targetType: 'scene' | 'shot' | 'beat') => {
    if (!activeBoard || !selectedNode) return;
    const res = await apiFetch<{
      ok: boolean;
      target_type: 'scene' | 'shot' | 'beat';
      record_id: string;
      label: string;
      module: ModuleId;
    }>(`/api/mindmaps/${activeBoard.id}/promote`, {
      method: 'POST',
      body: JSON.stringify({
        node_id: selectedNode.id,
        target_type: targetType,
        title: selectedNode.data.label,
        notes: selectedNode.data.notes || '',
      }),
    });
    if (res.ok) {
      pushUndoSnapshot(nodes, edges);
      setNodes((prev) =>
        prev.map((n) =>
          n.id === selectedNode.id
            ? {
                ...n,
                type: 'studioLinkNode',
                data: {
                  ...n.data,
                  label: res.label,
                  linkedEntityType: res.target_type,
                  linkedEntityId: res.record_id,
                  linkedModule: res.module,
                },
              }
            : n
        )
      );
      toast.success(
        `Promoted to ${targetType === 'scene' ? 'Screenplay Scene' : targetType === 'beat' ? 'Beat Board' : 'Shot List'}`
      );
    }
  };

  const handleSaveNodeToIdeaVault = async () => {
    if (!selectedNode) return;
    try {
      await apiFetch(`/api/story-lab/${project.id}/ideas/from-external`, {
        method: 'POST',
        body: JSON.stringify({
          title: selectedNode.data.label,
          category: 'concept',
          content: selectedNode.data.notes || '',
          tags: (selectedNode.data.tags || []).join(', '),
          source_board_id: activeBoard?.id || '',
          source_node_id: selectedNode.id,
        }),
      });
      toast.success(`Saved "${selectedNode.data.label}" to Story Lab Idea Vault`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save to Idea Vault.');
    }
  };

  const handleSaveSketch = async (nodeId: string, payload: SketchSavePayload) => {
    if (!activeBoard) return;
    const saved = await apiFetch<MindMapBoardRecord['sketches'][string]>(
      `/api/mindmaps/${activeBoard.id}/sketches/${nodeId}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
    setBoards((prev) =>
      prev.map((b) =>
        b.id === activeBoard.id ? { ...b, sketches: { ...(b.sketches || {}), [nodeId]: saved } } : b
      )
    );
    setNodes((prev) =>
      prev.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              type: 'sketchNode',
              data: {
                ...n.data,
                label: payload.title,
                sketchTitle: payload.title,
                sketchSvg: payload.svg_preview,
              },
            }
          : n
      )
    );
    setEditingSketchNodeId(null);
    toast.success(`Saved sketch '${payload.title}'`);
  };

  const handleSendFreehandToMindGraph = async (payload: SketchSavePayload) => {
    if (!activeBoard) return;
    let baseNodes = nodes;
    let parent =
      nodes.find((n) => n.id === selectedNodeId) ||
      nodes.find((n) => n.data.isRoot) ||
      nodes[0];
    if (!parent) {
      const rootId = makeNodeId('root');
      parent = {
        id: rootId,
        type: 'ideaNode',
        position: { x: 80, y: 220 },
        data: { label: project.title, category: 'Main idea', color: '#8F171B', branchColor: '#8F171B', isRoot: true, tags: ['Root'] },
      };
      baseNodes = [parent];
    }

    const newNodeId = makeNodeId('sketch');
    const saved = await apiFetch<MindMapBoardRecord['sketches'][string]>(
      `/api/mindmaps/${activeBoard.id}/sketches/${newNodeId}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
    setBoards((prev) =>
      prev.map((b) =>
        b.id === activeBoard.id ? { ...b, sketches: { ...(b.sketches || {}), [newNodeId]: saved } } : b
      )
    );

    const newNode: MindStudioNode = {
      id: newNodeId,
      type: 'sketchNode',
      position: { x: parent.position.x + 280, y: parent.position.y + 80 },
      data: {
        label: payload.title,
        sketchTitle: payload.title,
        sketchSvg: payload.svg_preview,
        category: 'Visual idea',
        branchColor: parent.data.isRoot ? '#22B8CF' : parent.data.branchColor,
      },
    };
    const newEdge: Edge = {
      id: `e-${parent.id}-${newNodeId}`,
      source: parent.id,
      target: newNodeId,
      type: 'default',
    };

    await runLayoutAndApply([...baseNodes, newNode], [...edges, newEdge], layoutMode);
    setSelectedNodeId(newNodeId);
    setMode('graph');
    toast.success('Added freehand sketch as SketchNode in Mind Graph');
  };

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBoardTitle.trim()) return;
    const created = await apiFetch<MindMapBoardRecord>('/api/mindmaps', {
      method: 'POST',
      body: JSON.stringify({
        project_id: project.id,
        title: newBoardTitle.trim(),
        template_key: newBoardTemplate,
      }),
    });
    setBoards((prev) => [...prev, created]);
    setActiveBoardId(created.id);
    hydrateBoardIntoCanvas(created);
    setNewBoardOpen(false);
    setNewBoardTitle('');
    toast.success(`Created board '${created.title}'`);
  };

  const handleDuplicateBoard = async (board: MindMapBoardRecord) => {
    try {
      const cloned = await apiFetch<MindMapBoardRecord>(`/api/mindmaps/${board.id}/duplicate`, {
        method: 'POST',
      });
      setBoards((prev) => [...prev, cloned]);
      setActiveBoardId(cloned.id);
      hydrateBoardIntoCanvas(cloned);
      toast.success(`Duplicated board as '${cloned.title}'`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not duplicate board.');
    }
  };

  const handleDeleteBoard = async () => {
    if (!deleteBoardTarget) return;
    await apiFetch(`/api/mindmaps/${deleteBoardTarget.id}`, { method: 'DELETE' });
    setDeleteBoardTarget(null);
    await loadBoards();
    toast.success('Deleted Mind Studio board');
  };

  // High-DPI PNG / SVG export targeting .react-flow__viewport with full bounds fitting
  const renderCanvasDataUrl = async (format: 'png' | 'svg'): Promise<string> => {
    const viewportEl = canvasWrapperRef.current?.querySelector('.react-flow__viewport') as HTMLElement | null;
    if (!viewportEl) throw new Error('Canvas viewport is not ready.');
    if (visibleNodes.length === 0) throw new Error('Add at least one node before exporting.');

    const bounds = getNodesBounds(visibleNodes);
    const width = Math.max(1200, Math.round(bounds.width + 180));
    const height = Math.max(760, Math.round(bounds.height + 180));
    const vp = getViewportForBounds(bounds, width, height, 0.25, 2, 0.12);

    const bg = transparentExport ? undefined : theme === 'dark' ? '#0b0c0f' : '#f5f2eb';
    const filter = (el: HTMLElement) => {
      if (!el?.classList) return true;
      return (
        !el.classList.contains('react-flow__controls') &&
        !el.classList.contains('react-flow__minimap') &&
        !el.classList.contains('react-flow__panel') &&
        el.getAttribute('data-export-ignore') !== 'true'
      );
    };

    const opts = {
      width,
      height,
      pixelRatio: 2,
      backgroundColor: bg,
      filter,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
      },
    };

    return format === 'png' ? toPng(viewportEl, opts) : toSvg(viewportEl, opts);
  };

  const handleExportImage = async (format: 'png' | 'svg') => {
    if (!activeBoard) return;
    try {
      const dataUrl = await renderCanvasDataUrl(format);
      downloadTextOrUrl(`${activeBoard.title.replace(/\s+/g, '_')}.${format}`, dataUrl);
      toast.success(`Exported high-DPI Mind Graph ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()}.`);
    }
  };

  const handleImportMarkdown = async (md: string, replaceCanvas: boolean) => {
    pushUndoSnapshot(nodes, edges);
    const parsed = markdownOutlineToGraph(md, activeBoard?.title || project.title);
    if (parsed.nodes.length === 0) {
      toast.error('No valid headings or bullets found in Markdown.');
      return;
    }
    if (replaceCanvas || nodes.length === 0) {
      await runLayoutAndApply(parsed.nodes, parsed.edges, layoutMode);
      setSelectedNodeId(parsed.nodes[0]?.id || null);
    } else {
      const parent = selectedNode || nodes.find((n) => n.data.isRoot) || nodes[0];
      const importedRoot = parsed.nodes[0];
      const newEdges = [
        ...edges,
        ...parsed.edges,
        { id: `e-${parent.id}-${importedRoot.id}`, source: parent.id, target: importedRoot.id, type: 'default' },
      ];
      const cleanedNodes = parsed.nodes.map((n, i) =>
        i === 0 ? { ...n, data: { ...n.data, isRoot: false } } : n
      );
      await runLayoutAndApply([...nodes, ...cleanedNodes], newEdges, layoutMode);
    }
    window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 240 }), 80);
    toast.success(`Imported ${parsed.nodes.length} nodes from Markdown`);
  };

  const handleImportRawBackend = async (fmt: 'json' | 'excalidraw', raw: string) => {
    if (!activeBoard) return;
    const updated = await apiFetch<MindMapBoardRecord>(`/api/mindmaps/${activeBoard.id}/import-payload`, {
      method: 'POST',
      body: JSON.stringify({ format: fmt, raw_content: raw }),
    });
    setBoards((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    hydrateBoardIntoCanvas(updated);
    toast.success(`Imported ${fmt} payload into "${updated.title}"`);
  };

  const handleSaveSnapshotToDrive = async () => {
    if (!activeBoard) return;
    if (!workspace?.connected) {
      toast.info('Offline / Google Workspace not connected. Connect in Settings -> Google Workspace to upload snapshots.');
      return;
    }
    try {
      const pngDataUrl = await renderCanvasDataUrl('png');
      const res = await apiFetch<ApiEnvelope<{ webViewLink?: string; name?: string }>>(
        `/api/mindmaps/${activeBoard.id}/snapshot-drive`,
        {
          method: 'POST',
          body: JSON.stringify({
            filename: `${activeBoard.title.replace(/\s+/g, '_')}.png`,
            mime_type: 'image/png',
            content_base64: pngDataUrl,
          }),
        }
      );
      if (!res.ok) {
        toast.error(res.error || 'Could not upload snapshot to Drive.');
        return;
      }
      toast.success(`Saved snapshot '${res.data?.name || activeBoard.title}' to Google Drive`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Snapshot capture failed.');
    }
  };

  const handlePushOutlineToGoogleDoc = async () => {
    if (!activeBoard) return;
    const md = graphToMarkdownOutline(activeBoard.title, nodes, edges);
    const res = await apiFetch<{ ok: boolean; offline?: boolean; message?: string; error?: string; link?: any }>(
      `/api/mindmaps/${activeBoard.id}/google-docs/push`,
      {
        method: 'POST',
        body: JSON.stringify({ outline_markdown: md }),
      }
    );
    if (!res.ok) {
      toast.info(res.message || res.error || 'Offline / Google Docs unavailable.');
      return;
    }
    toast.success(res.message || 'Synced Mind Outline to Google Doc');
    await loadBoards();
  };

  const handlePullPreviewFromGoogleDoc = async () => {
    if (!activeBoard) return;
    const res = await apiFetch<{ ok: boolean; title?: string; markdown?: string; message?: string; error?: string }>(
      `/api/mindmaps/${activeBoard.id}/google-docs/pull-preview`,
      { method: 'POST' }
    );
    if (!res.ok) {
      toast.info(res.message || res.error || 'No linked Google Doc found or offline.');
      return;
    }
    setPullDocPreview({ title: res.title || activeBoard.title, markdown: res.markdown || '' });
  };

  const activeSketchRecord = editingSketchNodeId ? activeBoard?.sketches?.[editingSketchNodeId] : null;
  const activeSketchNode = editingSketchNodeId ? nodes.find((n) => n.id === editingSketchNodeId) : null;
  const focusBreadcrumb = focusNodeId ? getAncestorPath(focusNodeId, nodes, edges) : [];

  return (
    <div className="space-y-3">
      {!presenting && (
        <SectionHeader
          eyebrow="Milestone 3 • Hybrid Brainstorming Engine"
          title={`Mind Studio — ${project.title}`}
          subtitle="Shape story webs, visual cues, and sketches connected to your slate."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={localSaveLabel === 'Saved locally' ? 'green' : localSaveLabel === 'Saving...' ? 'gold' : 'red'}>
                {localSaveLabel}
              </Badge>
              <Badge tone={workspace?.connected ? 'gold' : 'muted'}>
                {workspace?.connected ? 'Drive Linked' : 'Offline'}
              </Badge>

              {/* Shortcuts Popover */}
              <div className="relative">
                <Button
                  size="sm"
                  variant={shortcutsOpen ? 'gold' : 'ghost'}
                  onClick={() => setShortcutsOpen((v) => !v)}
                  title="Keyboard shortcuts"
                  data-testid="mind-shortcuts-btn"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </Button>
                {shortcutsOpen && (
                  <Panel
                    className="absolute right-0 top-9 z-40 w-72 p-3 space-y-1.5 text-xs shadow-2xl border-[var(--border-strong)]"
                    data-testid="mind-shortcuts-popover"
                  >
                    <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-1.5">
                      <span className="font-semibold text-[var(--mandali-gold-ink)]">Mind Studio Shortcuts</span>
                      <button type="button" onClick={() => setShortcutsOpen(false)} className="cursor-pointer">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {[
                      ['Tab', 'Add child branch / Indent in Outliner'],
                      ['Enter', 'Add sibling branch / Save edit'],
                      ['Shift + Tab', 'Outdent in Outliner'],
                      ['Space', 'Collapse / Expand selected branch'],
                      ['Double-click', 'Edit node / Spawn on empty canvas'],
                      ['Ctrl+Z / Ctrl+Y', 'Undo / Redo graph edits'],
                      ['F', 'Fit all visible nodes'],
                      ['← / → / Esc', 'Navigate / Exit Pitch Mode'],
                    ].map(([k, desc]) => (
                      <div key={k} className="flex items-center justify-between gap-2 text-[11px]">
                        <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-mono text-[10px]">
                          {k}
                        </kbd>
                        <span className="text-[var(--text-secondary)] text-right">{desc}</span>
                      </div>
                    ))}
                  </Panel>
                )}
              </div>

              {mode === 'graph' && nodes.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setPresenting(true);
                    goToSlide(0);
                  }}
                  data-testid="mind-present-btn"
                >
                  <Play className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Present
                </Button>
              )}

              {/* Sleek Mode Switcher */}
              <div className="inline-flex rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5" data-testid="mind-mode-switcher">
                <button
                  type="button"
                  onClick={() => setMode('graph')}
                  data-testid="mode-mind-graph-btn"
                  className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-[4px] text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'graph'
                      ? 'bg-[var(--mithra-red)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Workflow className="w-3.5 h-3.5" /> Mind Graph
                </button>
                <button
                  type="button"
                  onClick={() => setMode('whiteboard')}
                  data-testid="mode-freehand-board-btn"
                  className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-[4px] text-xs font-semibold transition-colors cursor-pointer ${
                    mode === 'whiteboard'
                      ? 'bg-[var(--mandali-gold)] text-[#111216]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5" /> Freehand Board
                </button>
              </div>
            </div>
          }
        />
      )}

      {/* Multi-Board Switcher + Grouped Export/Import Toolbar */}
      {!presenting && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]" data-testid="mind-board-tabs">
          <div className="flex flex-wrap items-center gap-1.5">
            {boards.length > 1 && (
              <Select
                aria-label="Switch board"
                value={activeBoardId || ''}
                onChange={(e) => {
                  const picked = boards.find((b) => b.id === e.target.value);
                  if (picked) {
                    setActiveBoardId(picked.id);
                    hydrateBoardIntoCanvas(picked);
                  }
                }}
                className="h-7 w-44 text-xs"
              >
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </Select>
            )}

            {boards.map((b) => {
              const isActive = b.id === activeBoardId;
              return (
                <div
                  key={b.id}
                  className={`inline-flex items-center gap-1 px-2.5 h-7 rounded-[5px] text-xs border transition-colors ${
                    isActive
                      ? 'bg-[var(--bg-elevated)] border-[var(--mandali-gold)] text-[var(--text-primary)] font-semibold'
                      : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {renamingBoardId === b.id ? (
                    <input
                      autoFocus
                      value={renameBoardDraft}
                      onChange={(e) => setRenameBoardDraft(e.target.value)}
                      onBlur={async () => {
                        if (renameBoardDraft.trim()) {
                          const upd = await apiFetch<MindMapBoardRecord>(`/api/mindmaps/${b.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ title: renameBoardDraft.trim() }),
                          });
                          setBoards((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                        }
                        setRenamingBoardId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        if (e.key === 'Escape') setRenamingBoardId(null);
                      }}
                      className="w-32 bg-transparent border-b border-[var(--mandali-gold)] focus:outline-none text-xs"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveBoardId(b.id);
                        hydrateBoardIntoCanvas(b);
                      }}
                      onDoubleClick={() => {
                        setRenamingBoardId(b.id);
                        setRenameBoardDraft(b.title);
                      }}
                      className="cursor-pointer truncate max-w-[160px]"
                      title="Click to switch, double-click to rename"
                    >
                      {b.title}
                    </button>
                  )}
                  {isActive && (
                    <button
                      type="button"
                      onClick={() => handleDuplicateBoard(b)}
                      className="text-[var(--text-muted)] hover:text-[var(--mandali-gold)] cursor-pointer ml-0.5"
                      title="Duplicate board"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  )}
                  {boards.length > 1 && isActive && (
                    <button
                      type="button"
                      onClick={() => setDeleteBoardTarget(b)}
                      className="text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                      title="Delete board"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
            <Button size="sm" variant="secondary" onClick={() => setNewBoardOpen(true)} data-testid="new-mind-board-btn">
              <Plus className="w-3.5 h-3.5" /> New Board
            </Button>
          </div>

          {/* Grouped Undo/Redo + Export/Import Menu */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Button size="sm" variant="ghost" onClick={handleUndo} disabled={historyMeta.undo === 0} title="Undo (Ctrl+Z)" data-testid="mind-undo-btn">
              <Undo2 className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" onClick={handleRedo} disabled={historyMeta.redo === 0} title="Redo (Ctrl+Y)" data-testid="mind-redo-btn">
              <Redo2 className="w-3.5 h-3.5" />
            </Button>

            <div className="relative">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setExportMenuOpen((v) => !v)}
                data-testid="mind-export-menu-btn"
              >
                <Download className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                <span>Export / Import</span>
                <ChevronDown className="w-3 h-3" />
              </Button>

              {exportMenuOpen && (
                <Panel
                  className="absolute right-0 top-9 z-40 w-64 p-1.5 space-y-0.5 shadow-2xl border-[var(--border-strong)]"
                  data-testid="mind-export-dropdown"
                >
                  {mode === 'graph' && (
                    <>
                      <label className="flex items-center gap-2 px-2 py-1 text-[11px] text-[var(--text-secondary)] cursor-pointer border-b border-[var(--border-subtle)] mb-1">
                        <input
                          type="checkbox"
                          checked={transparentExport}
                          onChange={(e) => setTransparentExport(e.target.checked)}
                        />
                        <span>Transparent PNG/SVG background</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          handleExportImage('png');
                        }}
                        data-testid="export-png-btn"
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Export High-DPI PNG
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportMenuOpen(false);
                          handleExportImage('svg');
                        }}
                        data-testid="export-svg-btn"
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer"
                      >
                        <FileCode2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Export Vector SVG
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      if (!activeBoard) return;
                      downloadTextOrUrl(
                        `${activeBoard.title.replace(/\s+/g, '_')}.md`,
                        graphToMarkdownOutline(activeBoard.title, nodes, edges),
                        'text/markdown;charset=utf-8'
                      );
                      toast.success('Exported Markdown outline');
                    }}
                    data-testid="export-md-btn"
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" /> Export Markdown Outline
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportMenuOpen(false);
                      if (!activeBoard) return;
                      downloadTextOrUrl(
                        `${activeBoard.title.replace(/\s+/g, '_')}.json`,
                        JSON.stringify({ title: activeBoard.title, nodes, edges, sketches: activeBoard.sketches }, null, 2),
                        'application/json'
                      );
                      toast.success('Exported Mind Studio JSON');
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Export Mind JSON
                  </button>
                  {activeBoard && activeBoard.whiteboard_json && activeBoard.whiteboard_json !== '{}' && (
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        downloadTextOrUrl(
                          `${activeBoard.title.replace(/\s+/g, '_')}.excalidraw`,
                          activeBoard.whiteboard_json,
                          'application/json'
                        );
                        toast.success('Exported .excalidraw scene');
                      }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#22B8CF]" /> Export .excalidraw
                    </button>
                  )}

                  <div className="border-t border-[var(--border-subtle)] my-1 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        setImportModalOpen(true);
                      }}
                      data-testid="open-import-btn"
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer text-[var(--mandali-gold-ink)]"
                    >
                      <Upload className="w-3.5 h-3.5" /> Import Outline / JSON / .excalidraw
                    </button>
                  </div>

                  <div className="border-t border-[var(--border-subtle)] my-1 pt-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        handleSaveSnapshotToDrive();
                      }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <CloudUpload className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Save Snapshot to Drive
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)]">{workspace?.connected ? 'Ready' : 'Offline'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        handlePushOutlineToGoogleDoc();
                      }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-[var(--status-success)]" /> Sync Outline → Google Doc
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExportMenuOpen(false);
                        handlePullPreviewFromGoogleDoc();
                      }}
                      className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[#22B8CF]" /> Pull Outline from Google Doc
                    </button>
                  </div>
                </Panel>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mode Content */}
      {mode === 'whiteboard' && activeBoard ? (
        <Suspense
          fallback={
            <Panel className="h-[560px] flex items-center justify-center text-xs text-[var(--text-secondary)]">
              Loading offline Excalidraw whiteboard...
            </Panel>
          }
        >
          <LazyExcalidrawFreehandBoard
            boardId={activeBoard.id}
            initialWhiteboardJson={activeBoard.whiteboard_json}
            studioTheme={theme}
            onDebouncedSave={async (wbJson) => {
              setLocalSaveLabel('Saving...');
              onSaveState('saving');
              const upd = await apiFetch<MindMapBoardRecord>(`/api/mindmaps/${activeBoard.id}`, {
                method: 'PUT',
                body: JSON.stringify({ whiteboard_json: wbJson }),
              });
              setBoards((prev) => prev.map((b) => (b.id === upd.id ? upd : b)));
              setLocalSaveLabel('Saved locally');
              onSaveState('saved');
            }}
            onSendToMindGraph={handleSendFreehandToMindGraph}
          />
        </Suspense>
      ) : (
        <div className="flex flex-col gap-2.5">
          {/* Graph Controls & Search/Filter/Layout Bar — Floating Liquid Glass Chrome */}
          {!presenting && (
            <div className="lg-modal rounded-[18px] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant={outlinerOpen ? 'gold' : 'secondary'}
                  onClick={() => setOutlinerOpen((v) => !v)}
                  data-testid="toggle-outliner-btn"
                >
                  <FolderTree className="w-3.5 h-3.5" /> Outliner
                </Button>

                {/* Fuzzy Search + Jump Counter */}
                <div className="relative flex items-center gap-1">
                  <div className="relative">
                    <Search className="w-3 h-3 text-[var(--text-muted)] absolute left-2 top-2" />
                    <Input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && searchMatchIds.length > 0) {
                          e.preventDefault();
                          jumpToSearchMatch(matchCursor + (e.shiftKey ? -1 : 1));
                        }
                      }}
                      placeholder="Fuzzy search nodes..."
                      data-testid="mind-search-input"
                      className="h-7 w-44 pl-6 pr-6 text-xs font-telugu"
                    />
                    {searchTerm && (
                      <button
                        type="button"
                        onClick={() => setSearchTerm('')}
                        className="absolute right-1.5 top-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {searchTerm.trim() && (
                    <div className="inline-flex items-center gap-0.5 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 h-7 text-[11px]">
                      <span className="font-mono-time text-[var(--mandali-gold-ink)]" data-testid="mind-search-count">
                        {searchMatchIds.length > 0 ? `${(matchCursor % searchMatchIds.length) + 1} / ${searchMatchIds.length}` : '0 / 0'}
                      </span>
                      <StudioTooltip label="Previous match">
                        <button
                          type="button"
                          onClick={() => jumpToSearchMatch(matchCursor - 1)}
                          disabled={searchMatchIds.length === 0}
                          aria-label="Previous search match"
                          className="studio-icon-btn p-0.5 hover:text-[var(--mandali-gold)] disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronUp className="w-3 h-3" />
                        </button>
                      </StudioTooltip>
                      <StudioTooltip label="Next match">
                        <button
                          type="button"
                          onClick={() => jumpToSearchMatch(matchCursor + 1)}
                          disabled={searchMatchIds.length === 0}
                          aria-label="Next search match"
                          className="studio-icon-btn p-0.5 hover:text-[var(--mandali-gold)] disabled:opacity-40 cursor-pointer"
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      </StudioTooltip>
                    </div>
                  )}
                </div>

                {/* Type filter chips */}
                <div className="hidden xl:flex items-center gap-1">
                  {(
                    [
                      ['all', 'All'],
                      ['ideaNode', 'Ideas'],
                      ['sketchNode', 'Sketches'],
                      ['mediaNode', 'Media'],
                      ['studioLinkNode', 'Linked'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setNodeTypeFilter(k)}
                      className={`px-2 py-0.5 rounded-full text-[10px] border cursor-pointer ${
                        nodeTypeFilter === k
                          ? 'bg-[var(--mandali-gold-soft)] border-[var(--mandali-gold)] text-[var(--mandali-gold-ink)]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* ELK 4-Mode Auto-Layout + Fit + Collapse/Expand */}
                <Select
                  className="h-7 w-40 text-xs"
                  value={layoutMode}
                  onChange={async (e) => {
                    const nextMode = e.target.value as LayoutMode;
                    setLayoutMode(nextMode);
                    pushUndoSnapshot(nodes, edges);
                    await runLayoutAndApply(nodes, edges, nextMode);
                    window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 250 }), 60);
                  }}
                  data-testid="elk-layout-select"
                >
                  <option value="LR">Horizontal Mind Map</option>
                  <option value="TB">Top-Down Story Arc</option>
                  <option value="RADIAL">Radial Web</option>
                  <option value="FORCE">Organic / Force</option>
                </Select>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    pushUndoSnapshot(nodes, edges);
                    await runLayoutAndApply(nodes, edges, layoutMode);
                    window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 250 }), 60);
                  }}
                  data-testid="elk-relayout-btn"
                  title="Re-run ELK Auto-Layout"
                >
                  <Compass className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Layout
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 250 })}
                  title="Fit canvas (F)"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setNodes((prev) =>
                      prev.map((n) => (n.data.isRoot ? n : { ...n, data: { ...n.data, collapsed: !anyCollapsed } }))
                    )
                  }
                  title={anyCollapsed ? 'Expand All' : 'Collapse Branches'}
                >
                  {anyCollapsed ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
                </Button>
              </div>

              {/* Quick Dock + Selected Node Studio Actions */}
              <div className="flex flex-wrap items-center gap-1.5" data-testid="floating-node-toolbar">
                <Button
                  size="sm"
                  variant={storyLabDrawerOpen ? 'gold' : 'secondary'}
                  onClick={() => {
                    setStoryLabDrawerOpen((v) => !v);
                    setInspectorOpen(false);
                  }}
                  data-testid="toggle-story-lab-pull-btn"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> Pull Story Lab
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setBraindumpOpen(true)}
                  data-testid="open-ai-braindump-btn"
                >
                  <Wand2 className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> AI Brain-Dump
                </Button>

                {selectedNode && (
                  <>
                    <Button
                      size="sm"
                      variant="gold"
                      onClick={() => addChildNode(selectedNode.id, { editImmediately: true })}
                      title="Add child node (Tab)"
                      data-testid="node-add-child-btn"
                    >
                      <GitBranch className="w-3.5 h-3.5" /> + Child
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => addSiblingNode(selectedNode.id)}
                      title="Add sibling node (Enter)"
                      data-testid="node-add-sibling-btn"
                    >
                      + Sibling
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        addChildNode(selectedNode.id, {
                          nodeType: 'sketchNode',
                          label: `${selectedNode.data.label} Sketch`,
                          editImmediately: false,
                          openSketchAfter: true,
                        })
                      }
                      data-testid="node-add-sketch-btn"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#22B8CF]" /> + Sketch
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        addChildNode(selectedNode.id, {
                          nodeType: 'mediaNode',
                          label: `${selectedNode.data.label} Ref`,
                          editImmediately: false,
                          openMediaAfter: true,
                        })
                      }
                      title="Add Media / Reference Child"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-[#E08E45]" /> + Media
                    </Button>

                    <div className="inline-flex items-center border border-[var(--border-subtle)] rounded-[5px] bg-[var(--bg-canvas)] overflow-hidden">
                      <select
                        value={expandMode}
                        onChange={(e) => setExpandMode(e.target.value as typeof expandMode)}
                        className="h-7 px-1.5 text-[11px] bg-transparent text-[var(--text-secondary)] focus:outline-none"
                      >
                        <option value="ideas">Ideas</option>
                        <option value="scenes">Scenes</option>
                        <option value="beats">Beats</option>
                        <option value="shots">Shots</option>
                      </select>
                      <Button
                        size="sm"
                        variant="primary"
                        className="rounded-none h-7"
                        onClick={handleAiExpand}
                        disabled={expandingAi}
                        data-testid="node-ai-expand-btn"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {expandingAi ? 'Thinking...' : 'AI Expand'}
                      </Button>
                    </div>

                    <Button size="sm" variant="secondary" onClick={() => handlePromote('beat')} title="Create Beat Board card">
                      <Sparkles className="w-3.5 h-3.5 text-[var(--mandali-gold)]" /> → Beat
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => handlePromote('scene')} title="Create Screenplay Scene">
                      <Layers className="w-3.5 h-3.5 text-emerald-400" /> → Scene
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => handlePromote('shot')} title="Create Shot">
                      <Camera className="w-3.5 h-3.5 text-amber-400" /> → Shot
                    </Button>
                    <Button size="sm" variant="ghost" onClick={handleSaveNodeToIdeaVault} title="Save node to Story Lab Idea Vault">
                      <Lightbulb className="w-3.5 h-3.5 text-[var(--mandali-gold)]" />
                    </Button>
                    {!selectedNode.data.isRoot && (
                      <Button size="sm" variant="ghost" onClick={() => actionBridge.focusSubtree(selectedNode.id)} title="Focus Subtree">
                        <Crosshair className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={inspectorOpen ? 'gold' : 'ghost'}
                      onClick={() => {
                        setInspectorOpen((v) => !v);
                        setStoryLabDrawerOpen(false);
                      }}
                      title="Node Notes, Color & Drive Links"
                    >
                      <StickyNote className="w-3.5 h-3.5" />
                    </Button>
                    {!selectedNode.data.isRoot && (
                      <Button size="sm" variant="ghost" onClick={() => deleteNodeById(selectedNode.id)} title="Delete Node">
                        <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Focus Subtree Breadcrumb */}
          {focusNodeId && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-[5px] bg-[var(--mandali-gold-soft)]/20 border border-[var(--mandali-gold)]/50 text-xs">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setFocusNodeId(null);
                    window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 240 }), 60);
                  }}
                  className="text-[var(--mandali-gold-ink)] hover:underline cursor-pointer font-semibold"
                >
                  All Topics
                </button>
                {focusBreadcrumb.map((lbl, idx) => (
                  <React.Fragment key={idx}>
                    <ChevronRight className="w-3 h-3 text-[var(--text-muted)]" />
                    <span className="font-medium text-[var(--text-primary)] font-telugu">{lbl}</span>
                  </React.Fragment>
                ))}
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setFocusNodeId(null);
                  window.setTimeout(() => rfInstanceRef.current?.fitView({ padding: 0.2, duration: 240 }), 60);
                }}
              >
                <X className="w-3.5 h-3.5" /> Exit Focus
              </Button>
            </div>
          )}

          {/* Hybrid Graph + Outliner + Story Lab / Inspector Split Viewport */}
          <div className={`${presenting ? 'h-[calc(100vh-140px)]' : 'h-[calc(100vh-280px)]'} min-h-[540px] rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex overflow-hidden`}>
            {!presenting && (
              <OutlinerDrawer
                open={outlinerOpen}
                nodes={nodes}
                edges={edges}
                selectedNodeId={selectedNodeId}
                onSelectNode={(id) => {
                  setSelectedNodeId(id);
                  const found = nodes.find((n) => n.id === id);
                  if (found && rfInstanceRef.current) {
                    rfInstanceRef.current.setCenter(found.position.x + 110, found.position.y + 45, {
                      zoom: 1,
                      duration: 280,
                    });
                  }
                }}
                onRenameNode={(id, nextLabel) => updateNodeData(id, { label: nextLabel })}
                onToggleCollapse={(id) => actionBridge.toggleCollapse(id)}
                onAddChild={(id) => addChildNode(id, { editImmediately: true })}
                onAddSibling={(id) => addSiblingNode(id)}
                onAddFirstTopic={() => addFirstTopic(project.title)}
                onReorderNodes={reorderNodesByIds}
                onIndentNode={indentNode}
                onOutdentNode={outdentNode}
                onFocusSubtree={(id) => actionBridge.focusSubtree(id)}
                onClose={() => setOutlinerOpen(false)}
              />
            )}

            <div className="flex-1 min-w-0 h-full relative" ref={canvasWrapperRef} data-testid="mind-graph-canvas">
              {nodes.length === 0 && (
                <StarterBlueprintGrid
                  projectTitle={project.title}
                  onApplyTemplate={handleApplyBlueprint}
                  onOpenBraindump={() => setBraindumpOpen(true)}
                  onOpenImport={() => setImportModalOpen(true)}
                />
              )}

              <MindBridgeContext.Provider value={actionBridge}>
                <ReactFlow
                  nodes={visibleNodes}
                  edges={visibleEdges}
                  nodeTypes={mindStudioNodeTypes}
                  onInit={(inst) => {
                    rfInstanceRef.current = inst;
                  }}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
                  onPaneClick={() => {
                    setExportMenuOpen(false);
                    setShortcutsOpen(false);
                  }}
                  onDoubleClick={(e) => {
                    if ((e.target as HTMLElement)?.classList?.contains('react-flow__pane')) {
                      if (nodes.length === 0) {
                        addFirstTopic(project.title);
                      } else {
                        const parent = selectedNode || nodes.find((n) => n.data.isRoot) || nodes[0];
                        if (parent) addChildNode(parent.id, { editImmediately: true });
                      }
                    }
                  }}
                  onNodeDragStop={handleNodeDragStop}
                  onConnect={(conn: Connection) => {
                    if (!conn.source || !conn.target || conn.source === conn.target) return;
                    pushUndoSnapshot(nodes, edges);
                    const styled = propagateBranchStyling(
                      nodes,
                      addEdge({ ...conn, type: 'default' }, edges)
                    );
                    setNodes(styled.nodes);
                    setEdges(styled.edges);
                  }}
                  fitView
                  minZoom={0.2}
                  maxZoom={2}
                >
                  <Background
                    variant={BackgroundVariant.Dots}
                    gap={22}
                    size={1.25}
                    color={theme === 'light' ? 'rgba(24, 20, 16, 0.20)' : 'rgba(255, 255, 255, 0.13)'}
                  />
                  <Controls />
                  <MiniMap
                    nodeColor={(n) => (n.data as MindStudioNodeData)?.branchColor || '#D1A75A'}
                    maskColor={theme === 'light' ? 'rgba(242, 237, 227, 0.72)' : 'rgba(10, 11, 14, 0.70)'}
                    style={{
                      backgroundColor: 'var(--lg-modal-bg)',
                      border: '1px solid var(--lg-border)',
                    }}
                  />
                </ReactFlow>
                {/* Soft radial vignette overlay adapting cleanly to Light & Dark themes */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute inset-0 z-[1]"
                  style={{
                    background:
                      theme === 'light'
                        ? 'radial-gradient(circle at center, transparent 58%, rgba(232, 226, 213, 0.52) 100%)'
                        : 'radial-gradient(circle at center, transparent 56%, rgba(8, 9, 12, 0.52) 100%)',
                  }}
                />
              </MindBridgeContext.Provider>
            </div>

            {!presenting && (
              <>
                <StoryLabPullDrawer
                  open={storyLabDrawerOpen}
                  projectId={project.id}
                  onDropEntity={handleDropStoryLabEntity}
                  onClose={() => setStoryLabDrawerOpen(false)}
                />
                <NodeInspectorDrawer
                  open={inspectorOpen}
                  node={selectedNode}
                  onUpdateData={updateNodeData}
                  onOpenDriveAttach={(id) => setMediaAttachNodeId(id)}
                  onDeleteNode={deleteNodeById}
                  onClose={() => setInspectorOpen(false)}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Pitch Presentation Mode Overlay */}
      {presenting && (
        <PresentationModeOverlay
          slides={presentationSlides}
          slideIndex={slideIndex}
          onPrev={() => goToSlide(slideIndex - 1)}
          onNext={() => goToSlide(slideIndex + 1)}
          onExit={() => {
            setPresenting(false);
            rfInstanceRef.current?.fitView({ padding: 0.2, duration: 250 });
          }}
        />
      )}

      {/* Lazy Excalidraw Modal for Individual SketchNode */}
      {editingSketchNodeId && activeBoard && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 text-xs text-[var(--text-primary)]">
              Loading Excalidraw studio...
            </div>
          }
        >
          <LazyExcalidrawSketchModal
            nodeId={editingSketchNodeId}
            initialTitle={activeSketchRecord?.title || activeSketchNode?.data.sketchTitle || activeSketchNode?.data.label || 'Visual Sketch'}
            initialSceneJson={activeSketchRecord?.scene_json || '{}'}
            studioTheme={theme}
            onSave={(payload) => handleSaveSketch(editingSketchNodeId, payload)}
            onClose={() => setEditingSketchNodeId(null)}
          />
        </Suspense>
      )}

      {/* Google Drive Reference Picker */}
      {mediaAttachNodeId && (
        <DriveFilePickerModal
          open={Boolean(mediaAttachNodeId)}
          projectId={project.id}
          targetType="project"
          targetId={mediaAttachNodeId}
          targetLabel={`Mind Studio Node: ${nodes.find((n) => n.id === mediaAttachNodeId)?.data.label || 'Node'}`}
          folders={workspace?.folders}
          connected={Boolean(workspace?.connected)}
          onClose={() => setMediaAttachNodeId(null)}
          onAttached={(lnk) => {
            setNodes((prev) =>
              prev.map((n) =>
                n.id === mediaAttachNodeId
                  ? {
                      ...n,
                      type: (lnk.metadata?.mime_type as string | undefined)?.startsWith('image/')
                        ? 'mediaNode'
                        : 'studioLinkNode',
                      data: {
                        ...n.data,
                        label: lnk.title,
                        linkedEntityType: 'drive',
                        linkedEntityId: lnk.google_resource_id,
                        linkedUrl: lnk.google_url,
                      },
                    }
                  : n
              )
            );
          }}
        />
      )}

      {/* AI Brain-Dump Modal */}
      {activeBoard && (
        <AiBraindumpModal
          open={braindumpOpen}
          boardId={activeBoard.id}
          targetParentLabel={selectedNode?.data.label || project.title}
          onInsertBranches={handleInsertBraindumpSubtree}
          onClose={() => setBraindumpOpen(false)}
        />
      )}

      {/* Import Outline / JSON / Excalidraw Modal */}
      <ImportMindModal
        open={importModalOpen}
        onImportMarkdown={handleImportMarkdown}
        onImportRawBackend={handleImportRawBackend}
        onClose={() => setImportModalOpen(false)}
      />

      {/* Google Doc Outline Pull Preview Modal */}
      {pullDocPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <Panel className="w-full max-w-lg p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-sm font-semibold">Pulled Outline: {pullDocPreview.title}</h3>
              <button type="button" onClick={() => setPullDocPreview(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="max-h-72 overflow-y-auto rounded bg-[var(--bg-canvas)] p-3 text-xs font-mono text-[var(--text-secondary)] whitespace-pre-wrap">
              {pullDocPreview.markdown}
            </pre>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setPullDocPreview(null)}>
                Discard
              </Button>
              <Button
                size="sm"
                variant="gold"
                onClick={() => {
                  handleImportMarkdown(pullDocPreview.markdown, true);
                  setPullDocPreview(null);
                }}
              >
                <Check className="w-3.5 h-3.5" /> Apply Outline to Canvas
              </Button>
            </div>
          </Panel>
        </div>
      )}

      {/* New Board Modal with Starter Template Selection */}
      {newBoardOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <Panel className="w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <h3 className="text-sm font-semibold">Create New Mind Studio Board</h3>
              <button type="button" onClick={() => setNewBoardOpen(false)} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateBoard} className="space-y-3">
              <div>
                <Input
                  autoFocus
                  value={newBoardTitle}
                  onChange={(e) => setNewBoardTitle(e.target.value)}
                  placeholder="e.g. Climax Twist Brainstorm / Visual Worldboard"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                  Starter Blueprint
                </label>
                <Select
                  value={newBoardTemplate}
                  onChange={(e) => setNewBoardTemplate(e.target.value as TemplateKey | 'empty')}
                >
                  <option value="empty">Empty Canvas (Show Blueprint Picker)</option>
                  <option value="blank_root">Root Node Only ({project.title})</option>
                  <option value="short_film_beats">Short Film Beat Web</option>
                  <option value="character_conflict">Character Conflict Map</option>
                  <option value="visual_scene_breakdown">Visual Scene Breakdown</option>
                  <option value="teaser_sfx_map">30s Teaser & SFX Map</option>
                </Select>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" size="sm" variant="secondary" onClick={() => setNewBoardOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" variant="gold">
                  <Check className="w-3.5 h-3.5" /> Create Board
                </Button>
              </div>
            </form>
          </Panel>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteBoardTarget)}
        title="Delete Mind Studio Board?"
        message={`Delete '${deleteBoardTarget?.title}' and all embedded Excalidraw sketches on this board?`}
        onConfirm={handleDeleteBoard}
        onCancel={() => setDeleteBoardTarget(null)}
      />
    </div>
  );
};
