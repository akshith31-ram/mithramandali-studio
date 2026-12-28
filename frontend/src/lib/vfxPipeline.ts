export type VfxStageId =
  | 'raw'
  | 'blender'
  | 'ue5'
  | 'ae'
  | 'color-sfx'
  | 'final';

export interface VfxStageMeta {
  id: VfxStageId;
  label: string;
  color: string;
  bg: string;
  border: string;
}

export const VFX_STAGES: VfxStageMeta[] = [
  {
    id: 'raw',
    label: 'Raw Footage',
    color: '#94A3B8',
    bg: 'rgba(148, 163, 184, 0.14)',
    border: 'rgba(148, 163, 184, 0.35)',
  },
  {
    id: 'blender',
    label: 'Blender',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(245, 158, 11, 0.38)',
  },
  {
    id: 'ue5',
    label: 'UE5 Render',
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.14)',
    border: 'rgba(56, 189, 248, 0.38)',
  },
  {
    id: 'ae',
    label: 'AE Comp',
    color: '#A78BFA',
    bg: 'rgba(167, 139, 250, 0.14)',
    border: 'rgba(167, 139, 250, 0.38)',
  },
  {
    id: 'color-sfx',
    label: 'Color / SFX',
    color: '#D4AF37',
    bg: 'rgba(212, 175, 55, 0.16)',
    border: 'rgba(212, 175, 55, 0.42)',
  },
  {
    id: 'final',
    label: 'Final',
    color: '#34D399',
    bg: 'rgba(52, 211, 153, 0.16)',
    border: 'rgba(52, 211, 153, 0.42)',
  },
];

export const VFX_STAGE_MAP: Record<VfxStageId, VfxStageMeta> = VFX_STAGES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<VfxStageId, VfxStageMeta>
);

export const QUICK_SFX_CHIPS = [
  'Reverb',
  'Rewind',
  'Flash',
  'Pixel Reveal',
  'Silence Drop',
  'Bass Hit',
] as const;

function vfxKey(projectId: string): string {
  return `mm_vfx_stages_${projectId}`;
}

export function loadVfxStageMap(projectId: string): Record<string, VfxStageId> {
  if (!projectId) return {};
  try {
    const raw = localStorage.getItem(vfxKey(projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, VfxStageId>) : {};
  } catch {
    return {};
  }
}

export function getVfxStageMeta(stageId?: string | null): VfxStageMeta {
  if (stageId && stageId in VFX_STAGE_MAP) {
    return VFX_STAGE_MAP[stageId as VfxStageId];
  }
  return VFX_STAGE_MAP.raw;
}

export function getNextVfxStage(current?: string | null): VfxStageId {
  const idx = VFX_STAGES.findIndex((s) => s.id === (current || 'raw'));
  return VFX_STAGES[(idx + 1) % VFX_STAGES.length].id;
}

export function setVfxStage(
  projectId: string,
  itemKey: string,
  stage: VfxStageId
): Record<string, VfxStageId> {
  const current = loadVfxStageMap(projectId);
  const next = { ...current, [itemKey]: stage };
  try {
    localStorage.setItem(vfxKey(projectId), JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('mm:vfx-stages-changed', { detail: { projectId } }));
  } catch {
    // ignore quota errors
  }
  return next;
}

/** Canonical sync key shared between Shot List and Storyboard (falls back to id if shot_code empty). */
export function vfxSyncKey(shotCode?: string | null, fallbackId?: string): string {
  const code = (shotCode || '').trim().toUpperCase();
  return code ? `code:${code}` : `id:${fallbackId || 'unknown'}`;
}
