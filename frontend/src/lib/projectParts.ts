export interface ProjectPart {
  id: string;
  name: string;
}

const DEFAULT_PARTS: ProjectPart[] = [{ id: 'part-1', name: 'Part 1' }];

function partsKey(projectId: string): string {
  return `mm_project_parts_${projectId}`;
}

function beatPartsKey(projectId: string): string {
  return `mm_beat_parts_${projectId}`;
}

export function loadProjectParts(projectId: string): ProjectPart[] {
  if (!projectId) return [...DEFAULT_PARTS];
  try {
    const raw = localStorage.getItem(partsKey(projectId));
    if (!raw) return [...DEFAULT_PARTS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
        .filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string')
        .map((x) => ({ id: x.id, name: x.name.trim() || x.id }));
    }
    return [...DEFAULT_PARTS];
  } catch {
    return [...DEFAULT_PARTS];
  }
}

export function saveProjectParts(projectId: string, parts: ProjectPart[]): ProjectPart[] {
  const clean = parts.length > 0 ? parts : [...DEFAULT_PARTS];
  try {
    localStorage.setItem(partsKey(projectId), JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent('mm:project-parts-changed', { detail: { projectId } }));
  } catch {
    // ignore quota errors
  }
  return clean;
}

export function addProjectPart(projectId: string, customName?: string): ProjectPart[] {
  const existing = loadProjectParts(projectId);
  const nextNum = existing.length + 1;
  const id = `part-${Date.now().toString(36).slice(-4)}-${nextNum}`;
  const name = (customName || `Part ${nextNum}`).trim() || `Part ${nextNum}`;
  return saveProjectParts(projectId, [...existing, { id, name }]);
}

export function renameProjectPart(projectId: string, partId: string, newName: string): ProjectPart[] {
  const trimmed = newName.trim();
  if (!trimmed) return loadProjectParts(projectId);
  const next = loadProjectParts(projectId).map((p) => (p.id === partId ? { ...p, name: trimmed } : p));
  return saveProjectParts(projectId, next);
}

export function deleteProjectPart(projectId: string, partId: string): ProjectPart[] {
  const existing = loadProjectParts(projectId);
  if (existing.length <= 1) return existing;
  const next = existing.filter((p) => p.id !== partId);
  return saveProjectParts(projectId, next);
}

export function loadBeatPartMap(projectId: string): Record<string, string> {
  if (!projectId) return {};
  try {
    const raw = localStorage.getItem(beatPartsKey(projectId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function setBeatPart(projectId: string, beatId: string, partId: string): Record<string, string> {
  const current = loadBeatPartMap(projectId);
  const next = { ...current, [beatId]: partId };
  try {
    localStorage.setItem(beatPartsKey(projectId), JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
