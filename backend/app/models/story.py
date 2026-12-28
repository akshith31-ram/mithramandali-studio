from __future__ import annotations

from sqlalchemy import Boolean, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class Idea(Base, TimestampSyncMixin):
    __tablename__ = "ideas"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(60), default="Story concept", nullable=False, index=True)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags: Mapped[str] = mapped_column(String(400), default="", nullable=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    converted_project_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    # Story Lab v2 Kanban & promotion fields
    status: Mapped[str] = mapped_column(String(40), default="spark", nullable=False, index=True)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    promoted_target_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    # Idea Vault v3 multilingual, media, priority & variant fields
    language_tag: Mapped[str] = mapped_column(String(20), default="tenglish", nullable=False)
    heat_rating: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    attachments_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    promoted_targets_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    variant_of_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("ideas.id", ondelete="SET NULL"), nullable=True
    )


class StoryFoundation(Base, TimestampSyncMixin):
    __tablename__ = "story_foundations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    core_idea: Mapped[str] = mapped_column(Text, default="", nullable=False)
    premise: Mapped[str] = mapped_column(Text, default="", nullable=False)
    logline: Mapped[str] = mapped_column(Text, default="", nullable=False)
    theme: Mapped[str] = mapped_column(Text, default="", nullable=False)
    central_conflict: Mapped[str] = mapped_column(Text, default="", nullable=False)
    story_question: Mapped[str] = mapped_column(Text, default="", nullable=False)
    genre: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    target_audience: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    tone: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    emotional_experience: Mapped[str] = mapped_column(Text, default="", nullable=False)
    beginning: Mapped[str] = mapped_column(Text, default="", nullable=False)
    middle: Mapped[str] = mapped_column(Text, default="", nullable=False)
    ending: Mapped[str] = mapped_column(Text, default="", nullable=False)
    synopsis: Mapped[str] = mapped_column(Text, default="", nullable=False)
    full_summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Story Lab v2 fields
    stakes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    ending_vision: Mapped[str] = mapped_column(Text, default="", nullable=False)
    rich_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)


class SnowflakeStage(Base, TimestampSyncMixin):
    __tablename__ = "snowflake_stages"
    __table_args__ = (UniqueConstraint("project_id", "stage_number", name="uq_snowflake_project_stage"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    stage_number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_completed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Story Lab v2 10-step & Tiptap mention fields
    content_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="not_started", nullable=False)


class Character(Base, TimestampSyncMixin):
    __tablename__ = "characters"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    age: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    role: Mapped[str] = mapped_column(String(100), default="Protagonist", nullable=False)
    personality: Mapped[str] = mapped_column(Text, default="", nullable=False)
    strengths: Mapped[str] = mapped_column(Text, default="", nullable=False)
    weaknesses: Mapped[str] = mapped_column(Text, default="", nullable=False)
    motivation: Mapped[str] = mapped_column(Text, default="", nullable=False)
    goals: Mapped[str] = mapped_column(Text, default="", nullable=False)
    fears: Mapped[str] = mapped_column(Text, default="", nullable=False)
    internal_conflict: Mapped[str] = mapped_column(Text, default="", nullable=False)
    external_conflict: Mapped[str] = mapped_column(Text, default="", nullable=False)
    backstory: Mapped[str] = mapped_column(Text, default="", nullable=False)
    character_arc: Mapped[str] = mapped_column(Text, default="", nullable=False)
    relationships_summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    dialogue_style: Mapped[str] = mapped_column(Text, default="", nullable=False)
    appearance: Mapped[str] = mapped_column(Text, default="", nullable=False)
    reference_image_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Story Lab v2 layered character & Relationship graph coordinates
    archetype: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    avatar_drive_id: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    want: Mapped[str] = mapped_column(Text, default="", nullable=False)
    need: Mapped[str] = mapped_column(Text, default="", nullable=False)
    fatal_flaw: Mapped[str] = mapped_column(Text, default="", nullable=False)
    arc_start: Mapped[str] = mapped_column(Text, default="", nullable=False)
    arc_end: Mapped[str] = mapped_column(Text, default="", nullable=False)
    arc_score: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    bio_tiptap_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    aliases_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    graph_x: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    graph_y: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)


class CharacterRelationship(Base, TimestampSyncMixin):
    __tablename__ = "character_relationships"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_character_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False
    )
    target_character_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("characters.id", ondelete="CASCADE"), nullable=False
    )
    relationship_type: Mapped[str] = mapped_column(String(60), default="Friends", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Story Lab v2 typed edges & tension
    bond_type: Mapped[str] = mapped_column(String(60), default="ally", nullable=False)
    label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    tension_level: Mapped[int] = mapped_column(Integer, default=5, nullable=False)


class WorldItem(Base, TimestampSyncMixin):
    __tablename__ = "world_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    item_type: Mapped[str] = mapped_column(String(60), default="Location", nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(180), nullable=False, index=True)
    time_period: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    world_rules: Mapped[str] = mapped_column(Text, default="", nullable=False)
    cultural_details: Mapped[str] = mapped_column(Text, default="", nullable=False)
    background_info: Mapped[str] = mapped_column(Text, default="", nullable=False)
    reference_image_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Story Lab v2 Lore Wiki fields
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    content_tiptap_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    drive_ref_ids_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)


class Storyline(Base, TimestampSyncMixin):
    __tablename__ = "storylines"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    plot_type: Mapped[str] = mapped_column(String(60), default="Main plot", nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    conflicts: Mapped[str] = mapped_column(Text, default="", nullable=False)
    turning_points: Mapped[str] = mapped_column(Text, default="", nullable=False)
    reveals: Mapped[str] = mapped_column(Text, default="", nullable=False)
    twists: Mapped[str] = mapped_column(Text, default="", nullable=False)
    climax: Mapped[str] = mapped_column(Text, default="", nullable=False)
    resolution: Mapped[str] = mapped_column(Text, default="", nullable=False)
    character_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True
    )
    linked_scene_ids: Mapped[str] = mapped_column(Text, default="", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#8F171B", nullable=False)


class PlotColumn(Base, TimestampSyncMixin):
    __tablename__ = "plot_columns"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    column_key: Mapped[str] = mapped_column(String(80), nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class PlotThread(Base, TimestampSyncMixin):
    __tablename__ = "plot_threads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    thread_type: Mapped[str] = mapped_column(String(60), default="A-Plot", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#8F171B", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    character_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class PlotBeat(Base, TimestampSyncMixin):
    __tablename__ = "plot_beats"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    thread_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("plot_threads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    column_key: Mapped[str] = mapped_column(String(80), default="Hook", nullable=False, index=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(40), default="planned", nullable=False)
    target_seconds: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    linked_scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True
    )
    linked_character_ids_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    linked_location_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("world_items.id", ondelete="SET NULL"), nullable=True
    )
