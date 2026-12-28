from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field

from app.schemas.projects import ORMBase


class IdeaCreate(BaseModel):
    project_id: Optional[str] = None
    title: str = Field(min_length=1, max_length=200)
    category: str = "concept"
    content: str = ""
    tags: str = ""
    is_favorite: bool = False
    status: str = "spark"
    tags_json: str = "[]"
    sort_order: int = 0
    promoted_target_json: str = "{}"
    language_tag: Optional[str] = None
    heat_rating: int = Field(default=2, ge=1, le=3)
    is_pinned: Optional[bool] = None
    attachments_json: str = "[]"
    promoted_targets_json: str = "[]"
    variant_of_id: Optional[str] = None


class IdeaUpdate(BaseModel):
    project_id: Optional[str] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    category: Optional[str] = None
    content: Optional[str] = None
    tags: Optional[str] = None
    is_favorite: Optional[bool] = None
    status: Optional[str] = None
    tags_json: Optional[str] = None
    sort_order: Optional[int] = None
    promoted_target_json: Optional[str] = None
    language_tag: Optional[str] = None
    heat_rating: Optional[int] = Field(default=None, ge=1, le=3)
    is_pinned: Optional[bool] = None
    attachments_json: Optional[str] = None
    promoted_targets_json: Optional[str] = None
    variant_of_id: Optional[str] = None


class IdeaOut(ORMBase):
    id: str
    project_id: Optional[str]
    title: str
    category: str
    content: str
    tags: str
    is_favorite: bool
    converted_project_id: Optional[str]
    status: str = "spark"
    tags_json: str = "[]"
    sort_order: int = 0
    promoted_target_json: str = "{}"
    language_tag: str = "tenglish"
    heat_rating: int = 2
    is_pinned: bool = False
    attachments_json: str = "[]"
    promoted_targets_json: str = "[]"
    variant_of_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class StoryFoundationUpdate(BaseModel):
    core_idea: str = ""
    premise: str = ""
    logline: str = ""
    theme: str = ""
    central_conflict: str = ""
    story_question: str = ""
    genre: str = ""
    target_audience: str = ""
    tone: str = ""
    emotional_experience: str = ""
    beginning: str = ""
    middle: str = ""
    ending: str = ""
    synopsis: str = ""
    full_summary: str = ""
    stakes: str = ""
    ending_vision: str = ""
    rich_json: str = "{}"


class StoryFoundationOut(ORMBase, StoryFoundationUpdate):
    id: str
    project_id: str
    updated_at: datetime


class SnowflakeStageUpdate(BaseModel):
    title: Optional[str] = None
    content: str = ""
    notes: str = ""
    is_completed: bool = False
    content_json: str = "{}"
    status: str = "not_started"


class SnowflakeStageOut(ORMBase):
    id: str
    project_id: str
    stage_number: int
    title: str
    content: str
    notes: str
    is_completed: bool
    content_json: str = "{}"
    status: str = "not_started"
    updated_at: datetime


class CharacterCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    age: str = ""
    role: str = "Protagonist"
    personality: str = ""
    strengths: str = ""
    weaknesses: str = ""
    motivation: str = ""
    goals: str = ""
    fears: str = ""
    internal_conflict: str = ""
    external_conflict: str = ""
    backstory: str = ""
    character_arc: str = ""
    relationships_summary: str = ""
    dialogue_style: str = ""
    appearance: str = ""
    reference_image_path: str = ""
    notes: str = ""
    color: str = "#D1A75A"
    archetype: str = ""
    avatar_drive_id: str = ""
    want: str = ""
    need: str = ""
    fatal_flaw: str = ""
    arc_start: str = ""
    arc_end: str = ""
    arc_score: int = 5
    bio_tiptap_json: str = "{}"
    aliases_json: str = "[]"
    graph_x: float = 0.0
    graph_y: float = 0.0


class CharacterUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    age: Optional[str] = None
    role: Optional[str] = None
    personality: Optional[str] = None
    strengths: Optional[str] = None
    weaknesses: Optional[str] = None
    motivation: Optional[str] = None
    goals: Optional[str] = None
    fears: Optional[str] = None
    internal_conflict: Optional[str] = None
    external_conflict: Optional[str] = None
    backstory: Optional[str] = None
    character_arc: Optional[str] = None
    relationships_summary: Optional[str] = None
    dialogue_style: Optional[str] = None
    appearance: Optional[str] = None
    reference_image_path: Optional[str] = None
    notes: Optional[str] = None
    color: Optional[str] = None
    archetype: Optional[str] = None
    avatar_drive_id: Optional[str] = None
    want: Optional[str] = None
    need: Optional[str] = None
    fatal_flaw: Optional[str] = None
    arc_start: Optional[str] = None
    arc_end: Optional[str] = None
    arc_score: Optional[int] = None
    bio_tiptap_json: Optional[str] = None
    aliases_json: Optional[str] = None
    graph_x: Optional[float] = None
    graph_y: Optional[float] = None


class CharacterOut(ORMBase):
    id: str
    project_id: str
    name: str
    age: str
    role: str
    personality: str
    strengths: str
    weaknesses: str
    motivation: str
    goals: str
    fears: str
    internal_conflict: str
    external_conflict: str
    backstory: str
    character_arc: str
    relationships_summary: str
    dialogue_style: str
    appearance: str
    reference_image_path: str
    notes: str
    color: str
    sort_order: int
    archetype: str = ""
    avatar_drive_id: str = ""
    want: str = ""
    need: str = ""
    fatal_flaw: str = ""
    arc_start: str = ""
    arc_end: str = ""
    arc_score: int = 5
    bio_tiptap_json: str = "{}"
    aliases_json: str = "[]"
    graph_x: float = 0.0
    graph_y: float = 0.0
    updated_at: datetime


class RelationshipCreate(BaseModel):
    source_character_id: str
    target_character_id: str
    relationship_type: str = "Friends"
    description: str = ""
    notes: str = ""
    bond_type: str = "ally"
    label: str = ""
    tension_level: int = 5


class RelationshipUpdate(BaseModel):
    relationship_type: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None
    bond_type: Optional[str] = None
    label: Optional[str] = None
    tension_level: Optional[int] = None


class RelationshipOut(ORMBase):
    id: str
    project_id: str
    source_character_id: str
    target_character_id: str
    relationship_type: str
    description: str
    notes: str
    bond_type: str = "ally"
    label: str = ""
    tension_level: int = 5


class WorldItemCreate(BaseModel):
    item_type: str = "Location"
    name: str = Field(min_length=1, max_length=180)
    time_period: str = ""
    description: str = ""
    world_rules: str = ""
    cultural_details: str = ""
    background_info: str = ""
    reference_image_path: str = ""
    notes: str = ""
    summary: str = ""
    tags_json: str = "[]"
    content_tiptap_json: str = "{}"
    drive_ref_ids_json: str = "[]"


class WorldItemUpdate(BaseModel):
    item_type: Optional[str] = None
    name: Optional[str] = Field(default=None, min_length=1, max_length=180)
    time_period: Optional[str] = None
    description: Optional[str] = None
    world_rules: Optional[str] = None
    cultural_details: Optional[str] = None
    background_info: Optional[str] = None
    reference_image_path: Optional[str] = None
    notes: Optional[str] = None
    summary: Optional[str] = None
    tags_json: Optional[str] = None
    content_tiptap_json: Optional[str] = None
    drive_ref_ids_json: Optional[str] = None


class WorldItemOut(ORMBase):
    id: str
    project_id: str
    item_type: str
    name: str
    time_period: str
    description: str
    world_rules: str
    cultural_details: str
    background_info: str
    reference_image_path: str
    notes: str
    summary: str = ""
    tags_json: str = "[]"
    content_tiptap_json: str = "{}"
    drive_ref_ids_json: str = "[]"
    updated_at: datetime


class StorylineCreate(BaseModel):
    plot_type: str = "Main plot"
    title: str = Field(min_length=1, max_length=200)
    summary: str = ""
    conflicts: str = ""
    turning_points: str = ""
    reveals: str = ""
    twists: str = ""
    climax: str = ""
    resolution: str = ""
    character_id: Optional[str] = None
    linked_scene_ids: str = ""
    color: str = "#8F171B"


class StorylineUpdate(BaseModel):
    plot_type: Optional[str] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    summary: Optional[str] = None
    conflicts: Optional[str] = None
    turning_points: Optional[str] = None
    reveals: Optional[str] = None
    twists: Optional[str] = None
    climax: Optional[str] = None
    resolution: Optional[str] = None
    character_id: Optional[str] = None
    linked_scene_ids: Optional[str] = None
    color: Optional[str] = None


class StorylineOut(ORMBase):
    id: str
    project_id: str
    plot_type: str
    title: str
    summary: str
    conflicts: str
    turning_points: str
    reveals: str
    twists: str
    climax: str
    resolution: str
    character_id: Optional[str]
    linked_scene_ids: str
    color: str
    updated_at: datetime


class PlotColumnCreate(BaseModel):
    column_key: str = ""
    title: str = Field(min_length=1, max_length=120)
    sort_order: int = 0


class PlotColumnUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    sort_order: Optional[int] = None


class PlotColumnOut(ORMBase):
    id: str
    project_id: str
    column_key: str
    title: str
    sort_order: int


class PlotThreadCreate(BaseModel):
    title: str = Field(min_length=1, max_length=150)
    thread_type: str = "A-Plot"
    color: str = "#8F171B"
    sort_order: int = 0
    character_id: Optional[str] = None
    notes: str = ""


class PlotThreadUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=150)
    thread_type: Optional[str] = None
    color: Optional[str] = None
    sort_order: Optional[int] = None
    character_id: Optional[str] = None
    notes: Optional[str] = None


class PlotThreadOut(ORMBase):
    id: str
    project_id: str
    title: str
    thread_type: str
    color: str
    sort_order: int
    character_id: Optional[str]
    notes: str


class PlotBeatCreate(BaseModel):
    thread_id: str
    column_key: str = "Hook"
    sort_order: int = 0
    title: str = Field(min_length=1, max_length=200)
    summary: str = ""
    status: str = "planned"
    target_seconds: int = 30
    linked_scene_id: Optional[str] = None
    linked_character_ids_json: str = "[]"
    linked_location_id: Optional[str] = None


class PlotBeatUpdate(BaseModel):
    thread_id: Optional[str] = None
    column_key: Optional[str] = None
    sort_order: Optional[int] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    summary: Optional[str] = None
    status: Optional[str] = None
    target_seconds: Optional[int] = None
    linked_scene_id: Optional[str] = None
    linked_character_ids_json: Optional[str] = None
    linked_location_id: Optional[str] = None


class PlotBeatOut(ORMBase):
    id: str
    project_id: str
    thread_id: str
    column_key: str
    sort_order: int
    title: str
    summary: str
    status: str
    target_seconds: int
    linked_scene_id: Optional[str]
    linked_character_ids_json: str
    linked_location_id: Optional[str]
    updated_at: datetime


class PlotMatrixOut(BaseModel):
    columns: list[PlotColumnOut]
    threads: list[PlotThreadOut]
    beats: list[PlotBeatOut]


class PlotBeatMoveItem(BaseModel):
    id: str
    thread_id: str
    column_key: str
    sort_order: int


class PlotBeatsReorderPayload(BaseModel):
    moves: list[PlotBeatMoveItem]
