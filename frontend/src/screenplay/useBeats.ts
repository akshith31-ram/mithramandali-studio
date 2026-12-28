import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';

export interface ScriptBeat {
  id: string;
  project_id: string;
  scene_id?: string | null;
  part_id?: string | null;
  position: number;
  section?: string;
  raw_text?: string;
  visual?: string;
  vo?: string;
  sfx?: string;
  transition?: string;
  grade?: string;
  speed?: string;
  duration_ms?: number | null;
  anchor_ms?: number | null;
  hold_ok?: number;
  rev: number;
  updated_at?: string;
  deleted_at?: string | null;
  linked_shot_ids?: string[];
  computed_duration_ms?: number;
  start_ms?: number;
  end_ms?: number;
  start_tc?: string;
  end_tc?: string;
}

export interface BeatsResponse {
  beats: ScriptBeat[];
  total_duration_ms: number;
  total_tc: string;
  warnings: Array<{ beat_id?: string; type: 'overlap' | 'gap'; delta_ms: number; message: string }>;
}

export interface CaptureShotItem {
  shot_id: string;
  shot_code: string;
  scene_number_label: string;
  title: string;
  source: 'camera' | 'screen' | 'blender' | 'ue5';
  status: 'todo' | 'captured' | 'comped' | 'final';
  fps: number;
  lighting: string;
  props: string;
  notes: string;
  linked_beats: Array<{ beat_id: string; order: number; section: string; vo_preview: string }>;
  story_order: number;
}

export function useBeats(projectId: string, partId = 'part-1', speakingRate?: number) {
  const [beats, setBeats] = useState<ScriptBeat[]>([]);
  const [loading, setLoading] = useState(false);

  const loadBeats = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (partId) params.set('part_id', partId);
      if (speakingRate && speakingRate > 0) params.set('speaking_rate', String(speakingRate));
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await apiFetch<BeatsResponse>(`/api/projects/${projectId}/beats${qs}`);
      setBeats(res.beats || []);
    } catch {
      toast.error('Failed to load script beats.');
    } finally {
      setLoading(false);
    }
  }, [projectId, partId, speakingRate]);

  useEffect(() => {
    loadBeats();
  }, [loadBeats]);

  const addBeat = useCallback(
    async (partial: Partial<ScriptBeat> = {}) => {
      try {
        const created = await apiFetch<ScriptBeat>(`/api/projects/${projectId}/script-beats`, {
          method: 'POST',
          body: JSON.stringify({
            part_id: partId,
            section: partial.section || '',
            visual: partial.visual || '',
            vo: partial.vo || '',
            sfx: partial.sfx || '',
            transition: partial.transition || '',
            grade: partial.grade || '',
            duration_ms: partial.duration_ms ?? null,
            anchor_ms: partial.anchor_ms ?? null,
            scene_id: partial.scene_id ?? null,
          }),
        });
        setBeats((prev) => [...prev, created]);
        return created;
      } catch {
        toast.error('Could not add beat.');
        return null;
      }
    },
    [projectId, partId]
  );

  const patchBeat = useCallback(
    async (beatId: string, rev: number, patch: Partial<ScriptBeat>) => {
      // Optimistic local state update
      setBeats((prev) => prev.map((b) => (b.id === beatId ? { ...b, ...patch } : b)));
      try {
        const updated = await apiFetch<ScriptBeat>(`/api/script-beats/${beatId}`, {
          method: 'PATCH',
          body: JSON.stringify({ rev, ...patch }),
        });
        setBeats((prev) => prev.map((b) => (b.id === beatId ? updated : b)));
        return updated;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('409') || msg.toLowerCase().includes('conflict')) {
          toast.info('Beat updated elsewhere — reloaded latest version.');
        } else {
          toast.error('Could not save beat edit.');
        }
        await loadBeats();
        return null;
      }
    },
    [loadBeats]
  );

  const deleteBeat = useCallback(async (beatId: string) => {
    setBeats((prev) => prev.filter((b) => b.id !== beatId));
    try {
      const res = await fetch(`/api/script-beats/${encodeURIComponent(beatId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`[deleteBeat] HTTP ${res.status} for ${beatId}:`, errText);
        toast.error(`Failed to delete beat (${res.status}).`);
        await loadBeats();
        return;
      }
      if (res.status !== 204) {
        await res.text().catch(() => '');
      }
    } catch (err) {
      console.error(`[deleteBeat] Network error for ${beatId}:`, err);
      toast.error('Failed to delete beat.');
      await loadBeats();
    }
  }, [loadBeats]);

  const reorderBeats = useCallback(
    async (orderedIds: string[]) => {
      const map = new Map(beats.map((b) => [b.id, b]));
      setBeats(orderedIds.map((id) => map.get(id)).filter((x): x is ScriptBeat => Boolean(x)));
      try {
        await apiFetch(`/api/projects/${projectId}/script-beats/reorder`, {
          method: 'POST',
          body: JSON.stringify({ ordered_ids: orderedIds }),
        });
      } catch {
        toast.error('Failed to reorder beats.');
        await loadBeats();
      }
    },
    [beats, projectId, loadBeats]
  );

  const commitOutline = useCallback(
    async (parsedBeats: Partial<ScriptBeat>[], requestId: string) => {
      try {
        const res = await apiFetch<{ ok: boolean; committed_count: number }>(
          `/api/projects/${projectId}/outline/commit`,
          {
            method: 'POST',
            body: JSON.stringify({ beats: parsedBeats, request_id: requestId, part_id: partId }),
          }
        );
        await loadBeats();
        return res;
      } catch {
        toast.error('Failed to commit outline beats.');
        return null;
      }
    },
    [projectId, partId, loadBeats]
  );

  return {
    beats,
    loading,
    loadBeats,
    addBeat,
    patchBeat,
    deleteBeat,
    reorderBeats,
    commitOutline,
  };
}
