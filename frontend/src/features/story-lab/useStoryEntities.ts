import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { BacklinksResponse, StoryEntitiesFeed } from '@/lib/types';

const EMPTY_ENTITIES: StoryEntitiesFeed = {
  characters: [],
  locations: [],
  world_entries: [],
  ideas: [],
  beats: [],
  scenes: [],
};

export function useStoryEntities(projectId: string | undefined) {
  const [entities, setEntities] = useState<StoryEntitiesFeed>(EMPTY_ENTITIES);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!projectId) {
      setEntities(EMPTY_ENTITIES);
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<StoryEntitiesFeed>(`/api/story-lab/${projectId}/entities`);
      setEntities(data);
    } catch {
      // Offline / transient network errors should never crash editor typing
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const fetchBacklinks = useCallback(
    async (
      entityType: 'character' | 'world' | 'location' | 'prop' | 'rule' | 'lore',
      entityId: string
    ): Promise<BacklinksResponse | null> => {
      if (!projectId || !entityId) return null;
      try {
        return await apiFetch<BacklinksResponse>(
          `/api/story-lab/${projectId}/backlinks?entity_type=${encodeURIComponent(
            entityType
          )}&entity_id=${encodeURIComponent(entityId)}`
        );
      } catch {
        return null;
      }
    },
    [projectId]
  );

  return { entities, loading, refresh, fetchBacklinks };
}
