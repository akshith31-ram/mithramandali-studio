from __future__ import annotations

from sqlalchemy.orm import Session

from app.models.audio_timeline import TimelineSequence, TimelineTrack
from app.models.planning import Act, MindMap
from app.models.project import ActivityLog, Project, ProjectSettings
from app.models.story import SnowflakeStage, StoryFoundation
from app.services.storage import ensure_project_directories

SNOWFLAKE_STAGE_TITLES = [
    (1, "One-sentence summary"),
    (2, "One-paragraph summary"),
    (3, "Character summaries"),
    (4, "One-page synopsis"),
    (5, "Character charts & conflicts"),
    (6, "Four-page synopsis"),
    (7, "Full character bible"),
    (8, "Scene list"),
    (9, "Scene plans"),
    (10, "Ready for Screenplay Draft"),
]

DEFAULT_TIMELINE_TRACKS = [
    ("Audio", "Audio", "audio", "#D1A75A", 0),
    ("Dialogue", "Dialogue", "dialogue", "#C96A4A", 1),
    ("Scenes", "Scenes", "scene", "#8F171B", 2),
    ("Shots", "Shots", "shot", "#5A8FD1", 3),
    ("Visuals & Effects", "Visuals", "visual_fx", "#6FAF8E", 4),
    ("Production Notes", "Notes", "notes", "#9CA3AF", 5),
]


def log_activity(
    db: Session,
    project_id: str,
    module: str,
    action: str,
    summary: str,
    entity_type: str = "",
    entity_id: str = "",
) -> None:
    db.add(
        ActivityLog(
            project_id=project_id,
            module=module,
            action=action,
            summary=summary[:300],
            entity_type=entity_type,
            entity_id=entity_id,
        )
    )


def bootstrap_project_defaults(db: Session, project: Project, *, create_skeleton: bool = True) -> None:
    ensure_project_directories(project.slug)
    if not create_skeleton:
        return

    db.add(ProjectSettings(project_id=project.id))
    db.add(StoryFoundation(project_id=project.id, genre=project.genre))

    for num, title in SNOWFLAKE_STAGE_TITLES:
        db.add(
            SnowflakeStage(
                project_id=project.id,
                stage_number=num,
                title=title,
            )
        )

    for idx, (act_title, pct, color) in enumerate(
        (("Act 1", 25.0, "#8F171B"), ("Act 2", 50.0, "#D1A75A"), ("Act 3", 25.0, "#5A8FD1"))
    ):
        db.add(Act(project_id=project.id, title=act_title, target_pct=pct, color=color, sort_order=idx))

    db.add(
        MindMap(
            project_id=project.id,
            title="Main Story Mind Map",
            description="Central visual canvas for connecting ideas, characters, conflicts, and scenes.",
        )
    )

    default_seq = TimelineSequence(project_id=project.id, name="Rough Cut v1", fps=24.0, target_duration_sec=600)
    db.add(default_seq)
    db.flush()

    for name, track_type, track_kind, color, order in DEFAULT_TIMELINE_TRACKS:
        db.add(
            TimelineTrack(
                project_id=project.id,
                sequence_id=default_seq.id,
                key=track_kind,
                name=name,
                track_type=track_type,
                track_kind=track_kind,
                color=color,
                sort_order=order,
            )
        )

    log_activity(
        db,
        project.id,
        module="Projects",
        action="created",
        summary=f"Created project '{project.title}' ({project.project_type})",
        entity_type="project",
        entity_id=project.id,
    )
