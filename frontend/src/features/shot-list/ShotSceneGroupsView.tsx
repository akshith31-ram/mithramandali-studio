import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DragDropProvider, useDroppable } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { move } from '@dnd-kit/helpers';
import {
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Copy,
  Edit3,
  GripVertical,
  Plus,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { SceneItem, ShotItem } from '@/lib/types';
import { Badge, Button, Panel } from '@/components/ui/primitives';
import { getNextStatus, statusBadgeTone } from './shotListUtils';

export type GroupByMode = 'scene' | 'setup' | 'day';

interface ShotSceneCardProps {
  shot: ShotItem;
  index: number;
  groupKey: string;
  onEdit: (sh: ShotItem) => void;
  onDuplicate: (id: string) => Promise<void>;
  onOpenStoryboard: (id: string) => Promise<void>;
  onCycleStatus: (sh: ShotItem) => Promise<void>;
}

const SortableGroupShotCard: React.FC<ShotSceneCardProps> = ({
  shot,
  index,
  groupKey,
  onEdit,
  onDuplicate,
  onOpenStoryboard,
  onCycleStatus,
}) => {
  const { ref, handleRef, isDragging } = useSortable({
    id: shot.id,
    index,
    type: 'item',
    accept: 'item',
    group: groupKey,
  });

  return (
    <div
      ref={ref}
      style={{ opacity: isDragging ? 0.5 : 1 }}
      className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 hover:border-[var(--mandali-gold)]/60"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span
          ref={handleRef}
          className="cursor-grab active:cursor-grabbing text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          title="Drag between groups or reorder"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </span>
        {shot.storyboard_thumbnail_url && (
          <img
            src={shot.storyboard_thumbnail_url}
            alt=""
            className="h-8 w-12 shrink-0 rounded border border-[var(--border-subtle)] object-cover bg-black"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-[var(--mandali-gold)]">
              {shot.shot_code || shot.shot_number}
            </span>
            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
              {shot.title}
            </span>
            {shot.vfx_required && (
              <Badge tone="gold">
                <Sparkles className="mr-0.5 inline h-2.5 w-2.5" /> VFX
              </Badge>
            )}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {shot.shot_size} • {shot.lens_info} • {shot.camera_movement} ({shot.estimated_duration_sec}s)
            {shot.lighting ? ` • ${shot.lighting}` : ''}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => onCycleStatus(shot)}>
          <Badge tone={statusBadgeTone(shot.status)}>{shot.status}</Badge>
        </button>
        <Button size="sm" variant="secondary" onClick={() => onOpenStoryboard(shot.id)}>
          <Clapperboard className="h-3 w-3 text-[var(--mandali-gold)]" />
          Storyboard
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onEdit(shot)}>
          <Edit3 className="h-3 w-3" />
          Edit
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onDuplicate(shot.id)}
          aria-label={`Duplicate ${shot.title}`}
        >
          <Copy className="h-3 w-3" />
        </Button>
      </div>
    </div>
  );
};

const DroppableGroupBody: React.FC<{
  groupKey: string;
  children: React.ReactNode;
}> = ({ groupKey, children }) => {
  const { ref } = useDroppable({
    id: groupKey,
    type: 'column',
    accept: 'item',
  });
  return (
    <div ref={ref} className="min-h-[48px] space-y-1.5 pt-2">
      {children}
    </div>
  );
};

interface ShotSceneGroupsViewProps {
  shots: ShotItem[];
  scenes: SceneItem[];
  groupBy: GroupByMode;
  onAddShotToScene: (sceneId: string | null) => void;
  onAiSuggestForScene: (scene: SceneItem) => void;
  onEditShot: (shot: ShotItem) => void;
  onDuplicateShot: (shotId: string) => Promise<void>;
  onOpenStoryboard: (shotId: string) => Promise<void>;
  onInlineUpdate: (shotId: string, patch: Partial<ShotItem>) => Promise<void>;
  onPersistGroupReorder: (orderedIds: string[], movedId?: string, newGroupKey?: string) => Promise<void>;
}

export const ShotSceneGroupsView: React.FC<ShotSceneGroupsViewProps> = ({
  shots,
  scenes,
  groupBy,
  onAddShotToScene,
  onAiSuggestForScene,
  onEditShot,
  onDuplicateShot,
  onOpenStoryboard,
  onInlineUpdate,
  onPersistGroupReorder,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const initialColumns = useMemo(() => {
    const map: Record<string, ShotItem[]> = {};
    if (groupBy === 'scene') {
      scenes.forEach((sc) => {
        map[`scene:${sc.id}`] = [];
      });
      map['scene:unlinked'] = [];
      shots.forEach((sh) => {
        const key = sh.scene_id && map[`scene:${sh.scene_id}`] ? `scene:${sh.scene_id}` : 'scene:unlinked';
        map[key].push(sh);
      });
      // Hide empty unlinked if no unlinked shots
      if (map['scene:unlinked'].length === 0) delete map['scene:unlinked'];
    } else if (groupBy === 'setup') {
      shots.forEach((sh) => {
        const label = (sh.setup_group || 'Unassigned Setup').trim();
        const key = `setup:${label}`;
        if (!map[key]) map[key] = [];
        map[key].push(sh);
      });
    } else {
      shots.forEach((sh) => {
        const label = (sh.shoot_day || 'Unscheduled Day').trim();
        const key = `day:${label}`;
        if (!map[key]) map[key] = [];
        map[key].push(sh);
      });
    }
    return map;
  }, [shots, scenes, groupBy]);

  const [columns, setColumns] = useState<Record<string, ShotItem[]>>(initialColumns);
  const colsRef = useRef(columns);
  const snapshotRef = useRef<Record<string, ShotItem[]> | null>(null);

  useEffect(() => {
    setColumns(initialColumns);
    colsRef.current = initialColumns;
  }, [initialColumns]);

  const groupKeys = Object.keys(columns);

  return (
    <DragDropProvider
      onDragStart={() => {
        snapshotRef.current = colsRef.current;
      }}
      onDragOver={(event) => {
        setColumns((prev) => {
          const next = move(prev, event);
          colsRef.current = next;
          return next;
        });
      }}
      onDragEnd={(event) => {
        if (event.canceled) {
          if (snapshotRef.current) {
            colsRef.current = snapshotRef.current;
            setColumns(snapshotRef.current);
          }
          snapshotRef.current = null;
          return;
        }
        snapshotRef.current = null;
        const movedId = String(event.operation.source?.id || '');
        let targetKey: string | undefined;
        const allIds: string[] = [];
        Object.entries(colsRef.current).forEach(([gKey, list]) => {
          list.forEach((item) => {
            allIds.push(item.id);
            if (item.id === movedId) targetKey = gKey;
          });
        });
        onPersistGroupReorder(allIds, movedId, targetKey);
      }}
    >
      <div className="space-y-3">
        {groupKeys.map((gKey) => {
          const list = columns[gKey] || [];
          const isCollapsed = Boolean(collapsed[gKey]);
          const totalSec = list.reduce((acc, s) => acc + (s.estimated_duration_sec || 0), 0);

          let headerTitle = gKey;
          let sceneObj: SceneItem | undefined;
          if (gKey.startsWith('scene:')) {
            const sid = gKey.slice('scene:'.length);
            sceneObj = scenes.find((s) => s.id === sid);
            headerTitle = sceneObj
              ? `Scene ${sceneObj.scene_number}: ${sceneObj.scene_title || sceneObj.slugline}`
              : 'Unlinked Shots';
          } else if (gKey.startsWith('setup:')) {
            headerTitle = gKey.slice('setup:'.length);
          } else if (gKey.startsWith('day:')) {
            headerTitle = gKey.slice('day:'.length);
          }

          const targetSec = sceneObj?.estimated_duration_sec || 0;
          const pct = targetSec > 0 ? Math.min(100, Math.round((totalSec / targetSec) * 100)) : 0;

          return (
            <Panel key={gKey} className="p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setCollapsed((c) => ({ ...c, [gKey]: !c[gKey] }))}
                  className="flex items-center gap-2 text-left"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                  )}
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{headerTitle}</h3>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {list.length} shot{list.length === 1 ? '' : 's'} • {totalSec}s covered
                      {targetSec > 0 ? ` / ${targetSec}s scene budget (${pct}%)` : ''}
                    </p>
                  </div>
                </button>

                <div className="flex flex-wrap items-center gap-1.5">
                  {targetSec > 0 && (
                    <div className="mr-2 hidden sm:block w-28 h-2 overflow-hidden rounded-full bg-[var(--bg-canvas)]">
                      <div
                        className="h-full bg-[var(--mandali-gold)] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                  {sceneObj && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => onAiSuggestForScene(sceneObj!)}
                      >
                        <Wand2 className="h-3 w-3 text-[var(--mandali-gold)]" />
                        AI Suggest
                      </Button>
                      <Button
                        size="sm"
                        variant="gold"
                        onClick={() => onAddShotToScene(sceneObj!.id)}
                      >
                        <Plus className="h-3 w-3" />
                        Add Shot
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {!isCollapsed && (
                <DroppableGroupBody groupKey={gKey}>
                  {list.length === 0 ? (
                    <div className="rounded-[5px] border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
                      No shots in this group yet. Drag a shot here or click + Add Shot.
                    </div>
                  ) : (
                    list.map((sh, idx) => (
                      <SortableGroupShotCard
                        key={sh.id}
                        shot={sh}
                        index={idx}
                        groupKey={gKey}
                        onEdit={onEditShot}
                        onDuplicate={onDuplicateShot}
                        onOpenStoryboard={onOpenStoryboard}
                        onCycleStatus={(item) =>
                          onInlineUpdate(item.id, { status: getNextStatus(item.status) })
                        }
                      />
                    ))
                  )}
                </DroppableGroupBody>
              )}
            </Panel>
          );
        })}
      </div>
    </DragDropProvider>
  );
};
