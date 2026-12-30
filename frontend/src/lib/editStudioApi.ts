import { apiFetch, resolveApiUrl, studioFetch } from '@/lib/api';

export type EditMarkerType = 'drop' | 'drum' | 'barrage' | 'title' | 'cut' | 'note' | 'beat';
export type EditTrack = 'V1' | 'V2' | 'A1' | 'A2';
export type EditClipStatus = 'planned' | 'lookdev' | 'blocked' | 'rendered' | 'ae_comp' | 'locked';
export type BlueprintSectionType = 'asset' | 'execution_step' | 'render_rule';

export interface EditMarker {
  id: string;
  project_id: string;
  timecode_sec: number;
  label: string;
  marker_type: EditMarkerType;
  color: string;
  notes: string;
  updated_at?: string;
}

export interface EditTimelineClip {
  id: string;
  project_id: string;
  track: EditTrack;
  label: string;
  shot_code: string;
  source_path: string;
  media_type: string;
  start_sec: number;
  duration_sec: number;
  trim_in_sec: number;
  trim_out_sec: number;
  speed: number;
  fps_mode: string;
  tool_tag: string;
  camera_spec: string;
  fx_notes: string;
  status: EditClipStatus;
  color: string;
  order_index: number;
  updated_at?: string;
}

export interface EditBlueprintItem {
  id: string;
  project_id: string;
  section_type: BlueprintSectionType;
  title: string;
  category: string;
  file_ref: string;
  details: string;
  is_done: number;
  order_index: number;
  updated_at?: string;
}

export interface EditStudioBundle {
  markers: EditMarker[];
  clips: EditTimelineClip[];
  blueprint_items: EditBlueprintItem[];
  fps: number;
  scene_detect_available: boolean;
}

export interface DetectedCut {
  index: number;
  start_sec: number;
  end_sec: number;
  duration_sec: number;
  start_tc: string;
  end_tc: string;
}

export const MARKER_TYPE_META: Record<EditMarkerType, { label: string; color: string }> = {
  drop: { label: 'Drop', color: '#E11D2E' },
  drum: { label: '4 Drums', color: '#F59E0B' },
  barrage: { label: 'Barrage', color: '#38BDF8' },
  title: { label: 'Title', color: '#D4AF37' },
  cut: { label: 'Cut', color: '#A78BFA' },
  beat: { label: 'Beat', color: '#FB7185' },
  note: { label: 'Note', color: '#94A3B8' },
};

export const CLIP_STATUS_META: Record<EditClipStatus, { label: string; dot: string }> = {
  planned: { label: 'Planned', dot: '#94A3B8' },
  lookdev: { label: 'Look-Dev', dot: '#38BDF8' },
  blocked: { label: 'Blocked', dot: '#EF4444' },
  rendered: { label: 'Rendered', dot: '#F59E0B' },
  ae_comp: { label: 'AE Comp', dot: '#A78BFA' },
  locked: { label: 'Locked', dot: '#34D399' },
};

export function formatTcFrames(sec: number, fps = 24): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalFrames = Math.round(safe * fps);
  const ff = totalFrames % fps;
  const totalSec = Math.floor(totalFrames / fps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60);
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

export function editMediaUrl(localPath: string): string {
  if (!localPath) return '';
  return resolveApiUrl(`/api/edit-studio/media?path=${encodeURIComponent(localPath)}`);
}

export const editStudioApi = {
  getBundle: (projectId: string) => apiFetch<EditStudioBundle>(`/api/edit-studio/${projectId}`),

  createMarker: (projectId: string, body: Partial<EditMarker>) =>
    apiFetch<EditMarker>(`/api/edit-studio/${projectId}/markers`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  batchMarkers: (projectId: string, markers: Partial<EditMarker>[], replaceTypes?: string[]) =>
    apiFetch<{ ok: boolean; inserted_count: number; markers: EditMarker[] }>(
      `/api/edit-studio/${projectId}/markers/batch`,
      {
        method: 'POST',
        body: JSON.stringify({ markers, replace_types: replaceTypes || null }),
      }
    ),

  patchMarker: (markerId: string, patch: Partial<EditMarker>) =>
    apiFetch<EditMarker>(`/api/edit-studio/markers/${markerId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteMarker: (markerId: string) =>
    apiFetch<{ ok: boolean }>(`/api/edit-studio/markers/${markerId}`, { method: 'DELETE' }),

  createClip: (projectId: string, body: Partial<EditTimelineClip>) =>
    apiFetch<EditTimelineClip>(`/api/edit-studio/${projectId}/clips`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  batchClips: (projectId: string, clips: Partial<EditTimelineClip>[]) =>
    apiFetch<{ ok: boolean; inserted_count: number; clips: EditTimelineClip[] }>(
      `/api/edit-studio/${projectId}/clips/batch`,
      { method: 'POST', body: JSON.stringify({ clips }) }
    ),

  patchClip: (clipId: string, patch: Partial<EditTimelineClip>) =>
    apiFetch<EditTimelineClip>(`/api/edit-studio/clips/${clipId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteClip: (clipId: string) =>
    apiFetch<{ ok: boolean }>(`/api/edit-studio/clips/${clipId}`, { method: 'DELETE' }),

  createBlueprintItem: (projectId: string, body: Partial<EditBlueprintItem>) =>
    apiFetch<EditBlueprintItem>(`/api/edit-studio/${projectId}/blueprint-items`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  patchBlueprintItem: (itemId: string, patch: Partial<EditBlueprintItem>) =>
    apiFetch<EditBlueprintItem>(`/api/edit-studio/blueprint-items/${itemId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteBlueprintItem: (itemId: string) =>
    apiFetch<{ ok: boolean }>(`/api/edit-studio/blueprint-items/${itemId}`, { method: 'DELETE' }),

  importBlueprint: (projectId: string, markdown: string) =>
    apiFetch<{ ok: boolean; clips_added: number; markers_added: number; blueprint_items_added: number }>(
      `/api/edit-studio/${projectId}/import-blueprint`,
      { method: 'POST', body: JSON.stringify({ markdown }) }
    ),

  detectScenes: async (projectId: string, file: File): Promise<DetectedCut[] | null> => {
    const fd = new FormData();
    fd.append('file', file);
    const resp = await studioFetch(`/api/edit-studio/${projectId}/detect-scenes`, {
      method: 'POST',
      body: fd,
    });
    if (resp.status === 501) {
      return null;
    }
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.detail || `Scene detect failed (${resp.status})`);
    }
    const data = await resp.json();
    return (data.cuts || []) as DetectedCut[];
  },
};
