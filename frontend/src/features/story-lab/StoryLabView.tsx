import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Compass, GitBranch, Globe, Lightbulb, Snowflake, Users } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ModuleId, Project, SaveState } from '@/lib/types';
import { Button, SectionHeader } from '@/components/ui/primitives';
import { GlassTabRail } from '@/components/ui/GlassTabRail';
import { EmptyState } from '@/components/shared/StudioChrome';
import { IdeaVaultPanel } from './IdeaVaultPanel';
import { SnowflakeMethodPanel, StoryFoundationPanel } from './FoundationAndSnowflake';
import { CharactersPanel, RelationshipMapPanel } from './CharactersAndRelations';
import { StorylinesPanel, WorldBuildingPanel } from './WorldAndStorylines';

type StoryTab =
  | 'ideas'
  | 'foundation'
  | 'snowflake'
  | 'characters'
  | 'relationships'
  | 'world'
  | 'storylines';

interface StoryLabTabCounts {
  ideas: number;
  foundation: number;
  snowflake: number;
  characters: number;
  relationships: number;
  world: number;
  storylines: number;
}

interface Props {
  project: Project | null;
  onSaveState: (s: SaveState) => void;
  onProjectCreated: (p: Project) => void;
  onGoProjects: () => void;
  onNavigate?: (m: ModuleId) => void;
}

export const StoryLabView: React.FC<Props> = ({
  project,
  onSaveState,
  onProjectCreated,
  onGoProjects,
  onNavigate,
}) => {
  const [tab, setTab] = useState<StoryTab>('ideas');
  const [counts, setCounts] = useState<StoryLabTabCounts | null>(null);
  const [countsRefresh, setCountsRefresh] = useState(0);

  const loadCounts = useCallback(async () => {
    if (!project) {
      setCounts(null);
      return;
    }
    try {
      const data = await apiFetch<StoryLabTabCounts>(`/api/story-lab/${project.id}/tab-counts`);
      setCounts(data);
    } catch {
      // Keep UI responsive offline
    }
  }, [project]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts, countsRefresh, tab]);

  const bumpCounts = useCallback(() => {
    setCountsRefresh((n) => n + 1);
  }, []);

  const tabs: Array<{ id: StoryTab; label: string; count?: number; icon: React.ReactNode }> = [
    { id: 'ideas', label: 'Idea Vault', count: counts?.ideas, icon: <Lightbulb className="w-3.5 h-3.5" /> },
    { id: 'foundation', label: 'Foundation', count: counts?.foundation, icon: <BookOpen className="w-3.5 h-3.5" /> },
    { id: 'snowflake', label: 'Snowflake', count: counts?.snowflake, icon: <Snowflake className="w-3.5 h-3.5" /> },
    { id: 'characters', label: 'Characters', count: counts?.characters, icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'relationships', label: 'Relationships', count: counts?.relationships, icon: <GitBranch className="w-3.5 h-3.5" /> },
    { id: 'world', label: 'World', count: counts?.world, icon: <Globe className="w-3.5 h-3.5" /> },
    { id: 'storylines', label: 'Storylines', count: counts?.storylines, icon: <Compass className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4 pb-10">
      <SectionHeader
        eyebrow="Milestone 2 • Story Development"
        title={`Story Lab${project ? ` — ${project.title}` : ''}`}
        subtitle="Develop raw sparks into foundations, Snowflake stages, layered characters, world rules, and plot threads."
      />

      <div className="border-b border-[var(--border-subtle)] pb-3">
        <GlassTabRail
          layoutId="story-lab-tabs"
          activeId={tab}
          onChange={(next) => setTab(next as StoryTab)}
          items={tabs.map((t) => ({
            id: t.id,
            label: t.label,
            icon: t.icon,
            count: typeof t.count === 'number' && t.count > 0 ? t.count : undefined,
          }))}
        />
      </div>

      {tab === 'ideas' ? (
        <IdeaVaultPanel
          project={project}
          onSaveState={onSaveState}
          onProjectCreated={onProjectCreated}
          onNavigate={onNavigate}
          onPromotedToFoundation={() => {
            bumpCounts();
            setTab('foundation');
          }}
          onPromotedToSnowflake={() => {
            bumpCounts();
            setTab('snowflake');
          }}
          onEntitiesChanged={bumpCounts}
        />
      ) : !project ? (
        <EmptyState
          icon={<BookOpen className="w-5 h-5" />}
          title="Select or Create a Project First"
          description="Story Foundation, Snowflake Method, Characters, World Building, and Storylines live inside an active project slate. You can still save ideas in the Idea Vault and convert them to a project anytime."
          action={<Button variant="primary" onClick={onGoProjects}>Open Projects</Button>}
        />
      ) : (
        <>
          {tab === 'foundation' && <StoryFoundationPanel project={project} onSaveState={onSaveState} />}
          {tab === 'snowflake' && <SnowflakeMethodPanel project={project} onSaveState={onSaveState} />}
          {tab === 'characters' && <CharactersPanel project={project} onSaveState={onSaveState} />}
          {tab === 'relationships' && <RelationshipMapPanel project={project} />}
          {tab === 'world' && <WorldBuildingPanel project={project} onSaveState={onSaveState} />}
          {tab === 'storylines' && <StorylinesPanel project={project} onSaveState={onSaveState} />}
        </>
      )}
    </div>
  );
};
