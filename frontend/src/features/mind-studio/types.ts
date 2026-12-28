import { Edge, Node } from '@xyflow/react';
import { ModuleId } from '@/lib/types';

export type MindStudioNodeType = 'ideaNode' | 'sketchNode' | 'studioLinkNode' | 'mediaNode';
export type LayoutMode = 'LR' | 'TB' | 'RADIAL' | 'FORCE';
export type TemplateKey =
  | 'blank_root'
  | 'short_film_beats'
  | 'character_conflict'
  | 'visual_scene_breakdown'
  | 'teaser_sfx_map';

export type NodeFilterType = 'all' | MindStudioNodeType;

export interface MindStudioNodeData extends Record<string, unknown> {
  label: string;
  category?: string;
  color?: string;
  branchColor?: string;
  notes?: string;
  tags?: string[];
  isRoot?: boolean;
  collapsed?: boolean;
  hiddenChildCount?: number;
  dimmed?: boolean;
  searchQuery?: string;
  isHighlighted?: boolean;
  editingNow?: boolean;
  // Sketch node fields
  sketchTitle?: string;
  sketchSvg?: string;
  // StudioLink node fields
  linkedEntityType?: 'scene' | 'shot' | 'beat' | 'drive' | 'asset' | 'character' | 'location' | 'idea' | string;
  linkedEntityId?: string;
  linkedUrl?: string;
  linkedModule?: ModuleId;
  // Media node fields
  mediaUrl?: string;
  mediaMime?: string;
}

export type MindStudioNode = Node<MindStudioNodeData, MindStudioNodeType>;

export interface MindMapSketchRecord {
  id: string;
  board_id: string;
  node_id: string;
  title: string;
  scene_json: string;
  svg_preview: string;
  updated_at?: string | null;
}

export interface MindWorkspaceStatus {
  connected: boolean;
  drive_linked: boolean;
  drive_folder_id: string;
  outline_doc_link: {
    id: string;
    google_resource_id: string;
    google_url: string;
    title: string;
    sync_status: string;
    last_synced_at?: string | null;
  } | null;
}

export interface MindMapBoardRecord {
  id: string;
  project_id: string;
  title: string;
  description?: string;
  board_tags_json?: string;
  sort_order?: number;
  graph_json: string;
  whiteboard_json: string;
  sketches: Record<string, MindMapSketchRecord>;
  workspace_status?: MindWorkspaceStatus;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface PersistedGraphPayload {
  nodes: MindStudioNode[];
  edges: Edge[];
  viewport?: { x: number; y: number; zoom: number };
  collapsedNodeIds?: string[];
  layoutMode?: LayoutMode;
}

export interface BraindumpBranch {
  title: string;
  node_type: MindStudioNodeType;
  category: string;
  notes: string;
  children?: BraindumpBranch[];
}

export interface MindNodeActionBridge {
  commitInlineEdit: (nodeId: string, nextLabel: string) => void;
  cancelInlineEdit: (nodeId: string) => void;
  startInlineEdit: (nodeId: string) => void;
  toggleCollapse: (nodeId: string) => void;
  openSketchModal: (nodeId: string) => void;
  quickJumpLink: (node: MindStudioNode) => void;
  openMediaAttach: (nodeId: string) => void;
  focusSubtree: (nodeId: string) => void;
}
