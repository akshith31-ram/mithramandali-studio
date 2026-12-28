import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api';

export type FxPosition = 'before' | 'during' | 'after';
export type FxCategory = 'Transition' | 'VFX' | 'SFX' | 'Grade' | 'Speed' | 'Title';

export interface SceneFxCue {
  id: string;
  project_id: string;
  scene_id: string;
  beat_id?: string | null;
  position: FxPosition;
  category: FxCategory;
  label: string;
  notes: string;
  is_applied: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface FxReorderUpdate {
  id: string;
  position: FxPosition;
  sort_order: number;
}

function sortCues(rows: SceneFxCue[]): SceneFxCue[] {
  return [...rows].sort((a, b) => {
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
    return (a.created_at || '').localeCompare(b.created_at || '');
  });
}

export function useFxCues(projectId?: string | null) {
  const [cues, setCues] = useState<SceneFxCue[]>([]);
  const [loading, setLoading] = useState(false);

  const loadCues = useCallback(async () => {
    if (!projectId) {
      setCues([]);
      return;
    }
    setLoading(true);
    try {
      const rows = await apiFetch<SceneFxCue[]>(
        `/api/screenplay/fx-cues?project_id=${encodeURIComponent(projectId)}`
      );
      setCues(Array.isArray(rows) ? sortCues(rows) : []);
    } catch {
      // keep existing state cleanly offline
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadCues();
  }, [loadCues]);

  const addCue = useCallback(
    async (payload: {
      scene_id: string;
      beat_id?: string | null;
      position: FxPosition;
      category: FxCategory;
      label: string;
      notes?: string;
    }) => {
      if (!projectId) return null;
      try {
        const created = await apiFetch<SceneFxCue>('/api/screenplay/fx-cues', {
          method: 'POST',
          body: JSON.stringify({
            project_id: projectId,
            scene_id: payload.scene_id,
            beat_id: payload.beat_id ?? null,
            position: payload.position,
            category: payload.category,
            label: payload.label,
            notes: payload.notes || '',
          }),
        });
        setCues((prev) => sortCues([...prev, created]));
        return created;
      } catch {
        toast.error('Could not add FX cue.');
        return null;
      }
    },
    [projectId]
  );

  const patchCue = useCallback(
    async (
      cueId: string,
      patch: Partial<Pick<SceneFxCue, 'position' | 'category' | 'label' | 'notes' | 'is_applied' | 'sort_order'>>
    ) => {
      setCues((prev) =>
        sortCues(prev.map((c) => (c.id === cueId ? { ...c, ...patch } : c)))
      );
      try {
        const updated = await apiFetch<SceneFxCue>(`/api/screenplay/fx-cues/${cueId}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        setCues((prev) => sortCues(prev.map((c) => (c.id === cueId ? updated : c))));
        return updated;
      } catch {
        toast.error('Could not update FX cue.');
        await loadCues();
        return null;
      }
    },
    [loadCues]
  );

  const moveAndReorderCues = useCallback(
    async (updates: FxReorderUpdate[]) => {
      if (updates.length === 0) return;
      const updateMap = new Map(updates.map((u) => [u.id, u]));
      // Optimistic state update immediately
      setCues((prev) =>
        sortCues(
          prev.map((c) => {
            const u = updateMap.get(c.id);
            return u ? { ...c, position: u.position, sort_order: u.sort_order } : c;
          })
        )
      );
      try {
        await Promise.all(
          updates.map((u) =>
            apiFetch<SceneFxCue>(`/api/screenplay/fx-cues/${u.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ position: u.position, sort_order: u.sort_order }),
            })
          )
        );
      } catch {
        toast.error('Could not persist FX cue order.');
        await loadCues();
      }
    },
    [loadCues]
  );

  const deleteCue = useCallback(
    async (cueId: string) => {
      setCues((prev) => prev.filter((c) => c.id !== cueId));
      try {
        await apiFetch(`/api/screenplay/fx-cues/${cueId}`, { method: 'DELETE' });
      } catch {
        toast.error('Could not remove FX cue.');
        await loadCues();
      }
    },
    [loadCues]
  );

  return { cues, loading, loadCues, addCue, patchCue, moveAndReorderCues, deleteCue };
}
