import ELK from 'elkjs/lib/elk.bundled.js';
import { Edge, MarkerType } from '@xyflow/react';
import { BraindumpBranch, LayoutMode, MindStudioNode, TemplateKey } from './types';

const elk = new ELK();

export const BRANCH_PALETTE = [
  '#D1A75A', // Mandali Gold
  '#8F171B', // Mithra Red
  '#3EA373', // Emerald Slate
  '#22B8CF', // Anamorphic Cyan
  '#A855F7', // Plot Purple
  '#E08E45', // Tungsten Amber
  '#5C7CFA', // Cobalt
];

export const NODE_DIMENSIONS: Record<string, { width: number; height: number }> = {
  ideaNode: { width: 224, height: 92 },
  sketchNode: { width: 244, height: 186 },
  studioLinkNode: { width: 236, height: 108 },
  mediaNode: { width: 236, height: 176 },
};

export function getTreeIndices(nodes: MindStudioNode[], edges: Edge[]) {
  const childrenMap = new Map<string, string[]>();
  const parentMap = new Map<string, string>();
  const nodeMap = new Map<string, MindStudioNode>();

  for (const n of nodes) {
    nodeMap.set(n.id, n);
    childrenMap.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeMap.has(e.source) && nodeMap.has(e.target)) {
      childrenMap.get(e.source)!.push(e.target);
      if (!parentMap.has(e.target)) {
        parentMap.set(e.target, e.source);
      }
    }
  }
  return { childrenMap, parentMap, nodeMap };
}

export function collectDescendants(nodeId: string, childrenMap: Map<string, string[]>): Set<string> {
  const visited = new Set<string>();
  const queue = [...(childrenMap.get(nodeId) || [])];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const ch of childrenMap.get(cur) || []) {
      queue.push(ch);
    }
  }
  return visited;
}

export function getHiddenIdsAndCounts(
  nodes: MindStudioNode[],
  edges: Edge[]
): { hiddenIds: Set<string>; hiddenCounts: Map<string, number> } {
  const { childrenMap } = getTreeIndices(nodes, edges);
  const hiddenIds = new Set<string>();
  const hiddenCounts = new Map<string, number>();

  for (const n of nodes) {
    const allDesc = collectDescendants(n.id, childrenMap);
    hiddenCounts.set(n.id, allDesc.size);
    if (n.data.collapsed) {
      allDesc.forEach((id) => hiddenIds.add(id));
    }
  }
  return { hiddenIds, hiddenCounts };
}

export function getAncestorIds(
  nodeId: string,
  nodes: MindStudioNode[],
  edges: Edge[]
): string[] {
  const { parentMap } = getTreeIndices(nodes, edges);
  const ids: string[] = [];
  const seen = new Set<string>();
  let cur = parentMap.get(nodeId);
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    ids.unshift(cur);
    cur = parentMap.get(cur);
  }
  return ids;
}

export function getAncestorPath(
  nodeId: string,
  nodes: MindStudioNode[],
  edges: Edge[]
): string[] {
  const { parentMap, nodeMap } = getTreeIndices(nodes, edges);
  const path: string[] = [];
  const seen = new Set<string>();
  let cur: string | undefined = nodeId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const node = nodeMap.get(cur);
    if (node) path.unshift(node.data.label || 'Untitled');
    cur = parentMap.get(cur);
  }
  return path;
}

export function propagateBranchStyling(
  nodes: MindStudioNode[],
  edges: Edge[]
): { nodes: MindStudioNode[]; edges: Edge[] } {
  const { childrenMap, parentMap, nodeMap } = getTreeIndices(nodes, edges);
  const root =
    nodes.find((n) => n.data.isRoot) ||
    nodes.find((n) => !parentMap.has(n.id)) ||
    nodes[0];
  if (!root) return { nodes, edges };

  const branchColors = new Map<string, string>();
  branchColors.set(root.id, root.data.color || '#8F171B');

  const topChildren = childrenMap.get(root.id) || [];
  topChildren.forEach((cid, idx) => {
    const child = nodeMap.get(cid);
    const chosen = child?.data.branchColor || child?.data.color || BRANCH_PALETTE[idx % BRANCH_PALETTE.length];
    branchColors.set(cid, chosen);
    const desc = collectDescendants(cid, childrenMap);
    desc.forEach((did) => branchColors.set(did, chosen));
  });

  const styledNodes = nodes.map((n) => {
    const bc = branchColors.get(n.id) || n.data.branchColor || n.data.color || '#D1A75A';
    if (n.data.branchColor === bc) return n;
    return {
      ...n,
      data: { ...n.data, branchColor: bc, color: n.data.color || bc },
    };
  });

  const styledEdges = edges.map((e) => {
    const targetBranchColor = branchColors.get(e.target) || branchColors.get(e.source) || '#D1A75A';
    return {
      ...e,
      type: 'default',
      style: { stroke: targetBranchColor, strokeWidth: 2 },
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: targetBranchColor },
    };
  });

  return { nodes: styledNodes, edges: styledEdges };
}

export async function applyElkLayout(
  nodes: MindStudioNode[],
  edges: Edge[],
  mode: LayoutMode = 'LR'
): Promise<MindStudioNode[]> {
  if (nodes.length === 0) return nodes;
  const visibleSet = new Set(nodes.map((n) => n.id));
  const validEdges = edges.filter((e) => visibleSet.has(e.source) && visibleSet.has(e.target));

  let layoutOptions: Record<string, string>;
  if (mode === 'RADIAL') {
    layoutOptions = {
      'elk.algorithm': 'radial',
      'elk.radial.radius': '185',
      'elk.spacing.nodeNode': '48',
    };
  } else if (mode === 'FORCE') {
    layoutOptions = {
      'elk.algorithm': 'stress',
      'elk.stress.desiredEdgeLength': '220',
      'elk.spacing.nodeNode': '54',
    };
  } else {
    layoutOptions = {
      'elk.algorithm': 'layered',
      'elk.direction': mode === 'TB' ? 'DOWN' : 'RIGHT',
      'elk.spacing.nodeNode': '42',
      'elk.layered.spacing.nodeNodeBetweenLayers': mode === 'TB' ? '85' : '115',
      'elk.edgeRouting': 'SPLINES',
    };
  }

  try {
    const graph = {
      id: 'root',
      layoutOptions,
      children: nodes.map((n) => {
        const dims = NODE_DIMENSIONS[n.type || 'ideaNode'] || NODE_DIMENSIONS.ideaNode;
        return {
          id: n.id,
          width: dims.width,
          height: dims.height,
        };
      }),
      edges: validEdges.map((e) => ({
        id: e.id,
        sources: [e.source],
        targets: [e.target],
      })),
    };

    const laid = await elk.layout(graph);
    const posMap = new Map<string, { x: number; y: number }>();
    for (const child of laid.children || []) {
      posMap.set(child.id, { x: Math.round(child.x ?? 0), y: Math.round(child.y ?? 0) });
    }

    return nodes.map((n) => {
      const pos = posMap.get(n.id);
      return pos ? { ...n, position: pos } : n;
    });
  } catch {
    return nodes.map((n, idx) => ({
      ...n,
      position: n.position || { x: (idx % 4) * 280, y: Math.floor(idx / 4) * 150 },
    }));
  }
}

export function graphToMarkdownOutline(
  boardTitle: string,
  nodes: MindStudioNode[],
  edges: Edge[]
): string {
  const { childrenMap, parentMap, nodeMap } = getTreeIndices(nodes, edges);
  const roots = nodes.filter((n) => n.data.isRoot || !parentMap.has(n.id));
  const lines: string[] = [`# ${boardTitle}`, ''];
  const seen = new Set<string>();

  const walk = (id: string, depth: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = nodeMap.get(id);
    if (!node) return;
    const indent = '  '.repeat(depth);
    const badge =
      node.type === 'sketchNode'
        ? '[Sketch] '
        : node.type === 'studioLinkNode'
        ? `[${node.data.linkedEntityType || 'Link'}] `
        : node.type === 'mediaNode'
        ? '[Media] '
        : '';
    lines.push(`${indent}- ${badge}**${node.data.label}**${node.data.notes ? ` — ${node.data.notes}` : ''}`);
    for (const ch of childrenMap.get(id) || []) {
      walk(ch, depth + 1);
    }
  };

  roots.forEach((r) => walk(r.id, 0));
  nodes.forEach((n) => {
    if (!seen.has(n.id)) walk(n.id, 0);
  });
  return lines.join('\n');
}

/** Zero-dependency recursive parser converting indented Markdown (# headings / - bullets) into React Flow nodes & edges. */
export function markdownOutlineToGraph(
  markdownText: string,
  fallbackRootTitle = 'Imported Mind Map'
): { nodes: MindStudioNode[]; edges: Edge[] } {
  const rawLines = markdownText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const nodes: MindStudioNode[] = [];
  const edges: Edge[] = [];
  const stack: Array<{ depth: number; id: string }> = [];

  const mkId = (idx: number) => `md_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`;

  let rootId: string | null = null;
  let headingOffset = 0;

  rawLines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    let depth = 0;
    let body = trimmed;

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    const bulletMatch = rawLine.match(/^(\s*)[-*+]\s+(.+)$/);
    const numberedMatch = rawLine.match(/^(\s*)\d+\.\s+(.+)$/);

    if (headingMatch) {
      depth = headingMatch[1].length - 1;
      body = headingMatch[2].trim();
      headingOffset = depth;
    } else if (bulletMatch) {
      const spaces = bulletMatch[1].replace(/\t/g, '  ').length;
      depth = headingOffset + 1 + Math.floor(spaces / 2);
      body = bulletMatch[2].trim();
    } else if (numberedMatch) {
      const spaces = numberedMatch[1].replace(/\t/g, '  ').length;
      depth = headingOffset + 1 + Math.floor(spaces / 2);
      body = numberedMatch[2].trim();
    } else {
      depth = rootId ? headingOffset + 1 : 0;
    }

    let nodeType: MindStudioNode['type'] = 'ideaNode';
    if (/^\[Sketch\]/i.test(body)) {
      nodeType = 'sketchNode';
      body = body.replace(/^\[Sketch\]\s*/i, '');
    } else if (/^\[Media\]/i.test(body)) {
      nodeType = 'mediaNode';
      body = body.replace(/^\[Media\]\s*/i, '');
    }

    body = body.replace(/\*\*(.*?)\*\*/g, '$1').trim();
    let label = body;
    let notes = '';
    const sepIdx = body.indexOf(' — ');
    if (sepIdx > 0) {
      label = body.slice(0, sepIdx).trim();
      notes = body.slice(sepIdx + 3).trim();
    }

    if (!label) return;

    if (!rootId && depth === 0) {
      rootId = mkId(idx);
      nodes.push({
        id: rootId,
        type: 'ideaNode',
        position: { x: 80, y: 220 },
        data: {
          label,
          category: 'Main idea',
          color: '#8F171B',
          branchColor: '#8F171B',
          notes,
          tags: ['Root'],
          isRoot: true,
        },
      });
      stack.length = 0;
      stack.push({ depth: 0, id: rootId });
      return;
    }

    if (!rootId) {
      rootId = mkId(9999);
      nodes.push({
        id: rootId,
        type: 'ideaNode',
        position: { x: 80, y: 220 },
        data: {
          label: fallbackRootTitle,
          category: 'Main idea',
          color: '#8F171B',
          branchColor: '#8F171B',
          tags: ['Root'],
          isRoot: true,
        },
      });
      stack.push({ depth: 0, id: rootId });
    }

    while (stack.length > 0 && stack[stack.length - 1].depth >= depth) {
      stack.pop();
    }
    const parentId = stack.length > 0 ? stack[stack.length - 1].id : rootId;
    const id = mkId(idx);
    nodes.push({
      id,
      type: nodeType,
      position: { x: 80 + depth * 270, y: 60 + (idx % 6) * 105 },
      data: {
        label,
        category: nodeType === 'sketchNode' ? 'Visual idea' : 'Idea',
        notes,
        tags: [],
      },
    });
    edges.push({ id: `e-${parentId}-${id}`, source: parentId, target: id, type: 'default' });
    stack.push({ depth, id });
  });

  return propagateBranchStyling(nodes, edges);
}

export function braindumpBranchesToSubtree(
  parentId: string,
  branches: BraindumpBranch[],
  startX = 360,
  startY = 80
): { nodes: MindStudioNode[]; edges: Edge[] } {
  const nodes: MindStudioNode[] = [];
  const edges: Edge[] = [];
  let rowCounter = 0;

  const walk = (pId: string, list: BraindumpBranch[], depth: number) => {
    list.forEach((b, idx) => {
      const nid = `bd_${Date.now().toString(36)}_${depth}_${rowCounter++}_${Math.random().toString(36).slice(2, 5)}`;
      const branchColor = depth === 0 ? BRANCH_PALETTE[idx % BRANCH_PALETTE.length] : undefined;
      nodes.push({
        id: nid,
        type: b.node_type || 'ideaNode',
        position: { x: startX + depth * 260, y: startY + rowCounter * 105 },
        data: {
          label: b.title,
          category: b.category || 'Idea',
          notes: b.notes || '',
          color: branchColor,
          branchColor,
          tags: ['AI'],
        },
      });
      edges.push({ id: `e-${pId}-${nid}`, source: pId, target: nid, type: 'default' });
      if (b.children && b.children.length > 0) {
        walk(nid, b.children, depth + 1);
      }
    });
  };

  walk(parentId, branches, 0);
  return { nodes, edges };
}

export function buildBlueprintGraph(
  templateKey: TemplateKey,
  projectTitle: string
): { nodes: MindStudioNode[]; edges: Edge[] } {
  const rootTitle = projectTitle || 'Central Film Concept';
  const rootId = 'node_root';

  const mk = (
    id: string,
    label: string,
    x: number,
    y: number,
    opts?: Partial<MindStudioNode['data']> & { nodeType?: MindStudioNode['type'] }
  ): MindStudioNode => ({
    id,
    type: opts?.nodeType || 'ideaNode',
    position: { x, y },
    data: {
      label,
      category: opts?.category || 'Idea',
      color: opts?.color || '#D1A75A',
      branchColor: opts?.color || '#D1A75A',
      notes: opts?.notes || '',
      tags: opts?.tags || [],
      isRoot: opts?.isRoot,
    },
  });

  if (templateKey === 'blank_root') {
    return propagateBranchStyling(
      [
        mk(rootId, rootTitle, 80, 220, {
          category: 'Main idea',
          color: '#8F171B',
          notes: 'Press Tab to add a child branch, Enter for sibling, or double-click to edit.',
          tags: ['Root'],
          isRoot: true,
        }),
      ],
      []
    );
  }

  if (templateKey === 'short_film_beats') {
    const nodes = [
      mk(rootId, rootTitle, 60, 260, { category: 'Main idea', color: '#8F171B', notes: 'Short film narrative spine', tags: ['Root', 'Beats'], isRoot: true }),
      mk('b_hook', 'Cold Open / Hook', 380, 40, { category: 'Plot point', color: '#D1A75A', notes: 'First 15s visual/conflict grab', tags: ['Hook'] }),
      mk('b_hook_sub', 'Immediate Stakes', 690, 40, { category: 'Conflict', color: '#D1A75A', notes: 'What goes wrong in frame 1?' }),
      mk('b_inciting', 'Inciting Incident', 380, 160, { category: 'Plot point', color: '#3EA373', notes: 'The moment normal life breaks', tags: ['Act 1'] }),
      mk('b_mid', 'Midpoint Reversal', 380, 280, { category: 'Conflict', color: '#22B8CF', notes: 'New truth raises tension 2x', tags: ['Act 2'] }),
      mk('b_climax', 'Climax & Choice', 380, 400, { category: 'Scene', color: '#A855F7', notes: 'Irreversible showdown', tags: ['Climax'] }),
      mk('b_payoff', 'Final Image / Payoff', 380, 520, { category: 'Visual idea', color: '#E08E45', notes: 'Closing resonance frame', tags: ['Ending'] }),
    ];
    const edges: Edge[] = [
      { id: 'e-root-hook', source: rootId, target: 'b_hook', type: 'default' },
      { id: 'e-hook-sub', source: 'b_hook', target: 'b_hook_sub', type: 'default' },
      { id: 'e-root-inciting', source: rootId, target: 'b_inciting', type: 'default' },
      { id: 'e-root-mid', source: rootId, target: 'b_mid', type: 'default' },
      { id: 'e-root-climax', source: rootId, target: 'b_climax', type: 'default' },
      { id: 'e-root-payoff', source: rootId, target: 'b_payoff', type: 'default' },
    ];
    return propagateBranchStyling(nodes, edges);
  }

  if (templateKey === 'character_conflict') {
    const nodes = [
      mk(rootId, `${rootTitle} — Character Web`, 60, 220, { category: 'Main idea', color: '#8F171B', tags: ['Cast'], isRoot: true }),
      mk('c_protag', 'Protagonist Want vs Need', 380, 60, { category: 'Character', color: '#D1A75A', notes: 'External goal vs internal flaw' }),
      mk('c_antag', 'Antagonist / Pressure Force', 380, 190, { category: 'Conflict', color: '#8F171B', notes: 'Why they collide directly' }),
      mk('c_foil', 'Key Ally / Foil', 380, 320, { category: 'Character', color: '#3EA373', notes: 'Tenglish banter / contrast' }),
      mk('c_secret', 'Hidden Friction & Turn', 380, 450, { category: 'Plot point', color: '#A855F7', notes: 'Unspoken secret waiting to detonate' }),
    ];
    const edges: Edge[] = [
      { id: 'e-c1', source: rootId, target: 'c_protag', type: 'default' },
      { id: 'e-c2', source: rootId, target: 'c_antag', type: 'default' },
      { id: 'e-c3', source: rootId, target: 'c_foil', type: 'default' },
      { id: 'e-c4', source: rootId, target: 'c_secret', type: 'default' },
    ];
    return propagateBranchStyling(nodes, edges);
  }

  if (templateKey === 'visual_scene_breakdown') {
    const nodes = [
      mk(rootId, `${rootTitle} — Visual Bible`, 60, 220, { category: 'Main idea', color: '#8F171B', tags: ['Lookdev'], isRoot: true }),
      mk('v_loc', 'Locations & Atmosphere', 380, 60, { category: 'Location', color: '#3EA373', notes: 'Practical spaces & texture' }),
      mk('v_light', 'Lighting & Color Script', 380, 180, { category: 'Visual idea', color: '#D1A75A', notes: 'Warm tungsten vs cool shadows' }),
      mk('v_cam', 'Camera Grammar & Lenses', 380, 300, { category: 'Shot', color: '#22B8CF', notes: 'Wide vs tight hand-held energy' }),
      mk('v_sketch', 'Key Frame Blocking Sketch', 690, 300, { nodeType: 'sketchNode', category: 'Visual idea', color: '#22B8CF', notes: 'Click Draw / Edit to block camera' }),
    ];
    const edges: Edge[] = [
      { id: 'e-v1', source: rootId, target: 'v_loc', type: 'default' },
      { id: 'e-v2', source: rootId, target: 'v_light', type: 'default' },
      { id: 'e-v3', source: rootId, target: 'v_cam', type: 'default' },
      { id: 'e-v4', source: 'v_cam', target: 'v_sketch', type: 'default' },
    ];
    return propagateBranchStyling(nodes, edges);
  }

  // teaser_sfx_map
  const nodes = [
    mk(rootId, `${rootTitle} — 30s Teaser Map`, 60, 220, { category: 'Main idea', color: '#8F171B', tags: ['Teaser', 'SFX'], isRoot: true }),
    mk('t_hook', '0–5s Hook Frame', 380, 60, { category: 'Shot', color: '#D1A75A', notes: 'Instant curiosity visual + cold audio cut' }),
    mk('t_rhythm', '5–15s Beat & SFX Hits', 380, 180, { category: 'Visual idea', color: '#22B8CF', notes: 'Quick cuts synced to percussive hits' }),
    mk('t_dialogue', '15–25s Tenglish Punch / Rise', 380, 300, { category: 'Dialogue', color: '#3EA373', notes: 'One killer line before music drop' }),
    mk('t_drop', '25–30s Title Drop & Silence', 380, 420, { category: 'Plot point', color: '#8F171B', notes: 'Hard smash cut to title card' }),
  ];
  const edges: Edge[] = [
    { id: 'e-t1', source: rootId, target: 't_hook', type: 'default' },
    { id: 'e-t2', source: rootId, target: 't_rhythm', type: 'default' },
    { id: 'e-t3', source: rootId, target: 't_dialogue', type: 'default' },
    { id: 'e-t4', source: rootId, target: 't_drop', type: 'default' },
  ];
  return propagateBranchStyling(nodes, edges);
}
