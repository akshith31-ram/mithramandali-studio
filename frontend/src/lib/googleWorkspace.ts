import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export interface WorkspaceLinkRecord {
  id: string;
  project_id: string;
  entity_type:
    | 'project_folder'
    | 'screenplay_doc'
    | 'shots_sheet'
    | 'tasks_list'
    | 'task_item'
    | 'calendar_event'
    | 'drive_attachment';
  local_entity_id: string;
  google_resource_id: string;
  google_parent_id: string;
  google_url: string;
  title: string;
  auto_sync: boolean;
  last_synced_at: string | null;
  sync_status: 'synced' | 'local_changes' | 'remote_changes' | 'conflict' | 'offline_queued' | 'linked' | string;
  remote_revision_id: string;
  local_hash: string;
  metadata: Record<string, unknown>;
}

export interface ProjectWorkspaceSummary {
  project_id: string;
  connected: boolean;
  account_email: string;
  folders: Record<string, WorkspaceLinkRecord>;
  screenplay_doc: WorkspaceLinkRecord | null;
  shots_sheet: WorkspaceLinkRecord | null;
  tasks_list: WorkspaceLinkRecord | null;
  task_links_count: number;
  calendar_events: WorkspaceLinkRecord[];
  drive_attachments: WorkspaceLinkRecord[];
}

export interface ApiEnvelope<T> {
  ok: boolean;
  data: T | null;
  error: string | null;
  retryable: boolean;
}

export function getSyncBadgeInfo(
  link: WorkspaceLinkRecord | null | undefined,
  connected: boolean
): { label: string; tone: 'default' | 'red' | 'gold' | 'green' | 'muted' } {
  if (!connected && !link) return { label: 'Offline / Not Linked', tone: 'muted' };
  if (!connected && link) return { label: 'Offline (Link Saved)', tone: 'muted' };
  if (!link) return { label: 'Not Linked', tone: 'gold' };
  switch (link.sync_status) {
    case 'synced':
      return { label: 'Synced', tone: 'green' };
    case 'local_changes':
      return { label: 'Unsaved Local Edits', tone: 'gold' };
    case 'remote_changes':
      return { label: 'Remote Updated', tone: 'red' };
    case 'offline_queued':
      return { label: 'Offline Queued', tone: 'gold' };
    case 'conflict':
      return { label: 'Conflict', tone: 'red' };
    default:
      return { label: 'Linked', tone: 'green' };
  }
}

export async function fetchProjectWorkspace(projectId: string): Promise<ProjectWorkspaceSummary | null> {
  try {
    const res = await apiFetch<ApiEnvelope<ProjectWorkspaceSummary>>(
      `/api/google/projects/${projectId}/workspace`
    );
    return res.ok ? res.data : null;
  } catch {
    return null;
  }
}

export function useProjectWorkspace(projectId?: string | null) {
  const [workspace, setWorkspace] = useState<ProjectWorkspaceSummary | null>(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!projectId) {
      setWorkspace(null);
      return;
    }
    setLoading(true);
    try {
      const data = await fetchProjectWorkspace(projectId);
      setWorkspace(data);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { workspace, loading, reload, setWorkspace };
}
