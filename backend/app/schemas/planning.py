from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field

from app.schemas.projects import ORMBase


class MindMapCreate(BaseModel):
    title: str = Field(min_length=1, max_length=180)
    description: str = ""


class MindMapNodeIn(BaseModel):
    id: Optional[str] = None
    category: str = "Main idea"
    label: str = "Node"
    description: str = ""
    notes: str = ""
    color: str = "#D1A75A"
    pos_x: float = 120.0
    pos_y: float = 120.0
    linked_entity_type: str = ""
    linked_entity_id: str = ""


class MindMapEdgeIn(BaseModel):
    id: Optional[str] = None
    source_node_id: str
    target_node_id: str
    label: str = ""


class MindMapGraphSave(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    viewport_x: float = 0.0
    viewport_y: float = 0.0
    viewport_zoom: float = 1.0
    nodes: list[MindMapNodeIn]
    edges: list[MindMapEdgeIn]


class MindMapNodeOut(ORMBase):
    id: str
    mind_map_id: str
    category: str
    label: str
    description: str
    notes: str
    color: str
    pos_x: float
    pos_y: float
    linked_entity_type: str
    linked_entity_id: str


class MindMapEdgeOut(ORMBase):
    id: str
    mind_map_id: str
    source_node_id: str
    target_node_id: str
    label: str


class MindMapOut(ORMBase):
    id: str
    project_id: str
    title: str
    description: str
    viewport_x: float
    viewport_y: float
    viewport_zoom: float
    updated_at: datetime
    nodes: list[MindMapNodeOut] = []
    edges: list[MindMapEdgeOut] = []


class ActCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = ""
    target_pct: float = Field(default=0.0, ge=0.0, le=100.0)
    color: str = "#D1A75A"


class ActUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    description: Optional[str] = None
    target_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    color: Optional[str] = None
    sort_order: Optional[int] = None


class ActOut(ORMBase):
    id: str
    project_id: str
    title: str
    description: str
    target_pct: float = 0.0
    color: str = "#D1A75A"
    sort_order: int


class SequenceCreate(BaseModel):
    act_id: str
    title: str = Field(min_length=1, max_length=150)
    description: str = ""
    goal: str = ""
    color: str = "#5A8FD1"


class SequenceUpdate(BaseModel):
    act_id: Optional[str] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=150)
    description: Optional[str] = None
    goal: Optional[str] = None
    color: Optional[str] = None
    sort_order: Optional[int] = None


class SequenceOut(ORMBase):
    id: str
    project_id: str
    act_id: str
    title: str
    description: str
    goal: str = ""
    color: str = "#5A8FD1"
    sort_order: int


class BeatCreate(BaseModel):
    act_id: str
    sequence_id: Optional[str] = None
    thread_id: Optional[str] = None
    beat_type: str = "beat"
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    characters_involved: str = ""
    story_purpose: str = ""
    emotional_tone: str = ""
    tension_level: int = Field(default=5, ge=1, le=10)
    value_shift: str = "+ -> -"
    conflict: str = ""
    important_visual: str = ""
    int_ext: str = "INT."
    time_of_day: str = "DAY"
    location_id: Optional[str] = None
    location_label: str = ""
    character_ids_json: str = "[]"
    estimated_duration_sec: int = Field(default=45, ge=1)
    notes: str = ""
    status: str = "Planned"
    color: str = "#D1A75A"
    tags: str = ""
    tags_json: str = "[]"
    linked_scene_id: Optional[str] = None


class BeatUpdate(BaseModel):
    act_id: Optional[str] = None
    sequence_id: Optional[str] = None
    thread_id: Optional[str] = None
    beat_type: Optional[str] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = None
    characters_involved: Optional[str] = None
    story_purpose: Optional[str] = None
    emotional_tone: Optional[str] = None
    tension_level: Optional[int] = Field(default=None, ge=1, le=10)
    value_shift: Optional[str] = None
    conflict: Optional[str] = None
    important_visual: Optional[str] = None
    int_ext: Optional[str] = None
    time_of_day: Optional[str] = None
    location_id: Optional[str] = None
    location_label: Optional[str] = None
    character_ids_json: Optional[str] = None
    estimated_duration_sec: Optional[int] = Field(default=None, ge=1)
    notes: Optional[str] = None
    status: Optional[str] = None
    color: Optional[str] = None
    tags: Optional[str] = None
    tags_json: Optional[str] = None
    sort_order: Optional[int] = None
    linked_scene_id: Optional[str] = None


class BeatOut(ORMBase):
    id: str
    project_id: str
    act_id: str
    sequence_id: Optional[str]
    thread_id: Optional[str] = None
    beat_type: str = "beat"
    title: str
    description: str
    characters_involved: str
    story_purpose: str
    emotional_tone: str
    tension_level: int = 5
    value_shift: str = "+ -> -"
    conflict: str
    important_visual: str
    int_ext: str = "INT."
    time_of_day: str = "DAY"
    location_id: Optional[str] = None
    location_label: str = ""
    character_ids_json: str = "[]"
    estimated_duration_sec: int
    notes: str
    status: str
    color: str
    tags: str
    tags_json: str = "[]"
    sort_order: int
    linked_scene_id: Optional[str]
    updated_at: datetime


class SceneElementIn(BaseModel):
    id: Optional[str] = None
    element_type: str = "action"
    content: str = ""
    extension: str = ""
    dual_group: Optional[str] = None
    character_id: Optional[str] = None
    audio_start_ms: Optional[int] = None
    audio_end_ms: Optional[int] = None


class SceneElementOut(ORMBase):
    id: str
    scene_id: str
    element_type: str
    content: str
    extension: str = ""
    dual_group: Optional[str] = None
    character_id: Optional[str]
    sort_order: int
    audio_start_ms: Optional[int]
    audio_end_ms: Optional[int]


class SceneCreate(BaseModel):
    scene_title: str = ""
    slugline: str = "INT. LOCATION - DAY"
    int_ext: str = "INT."
    location_text: str = "LOCATION"
    time_of_day: str = "DAY"
    act_label: str = "Act 1"
    sequence_label: str = ""
    chapter_label: str = ""
    description: str = ""
    notes: str = ""
    status: str = "Draft"
    estimated_duration_sec: int = 60
    tags: str = ""
    tiptap_json: str = "{}"
    beat_id: Optional[str] = None
    location_id: Optional[str] = None
    elements: list[SceneElementIn] = []


class SceneUpdate(BaseModel):
    scene_title: Optional[str] = None
    slugline: Optional[str] = None
    int_ext: Optional[str] = None
    location_text: Optional[str] = None
    time_of_day: Optional[str] = None
    act_label: Optional[str] = None
    sequence_label: Optional[str] = None
    chapter_label: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None
    status: Optional[str] = None
    estimated_duration_sec: Optional[int] = None
    tags: Optional[str] = None
    tiptap_json: Optional[str] = None
    beat_id: Optional[str] = None
    location_id: Optional[str] = None


class SceneOut(ORMBase):
    id: str
    project_id: str
    scene_number: int
    scene_title: str = ""
    slugline: str
    int_ext: str
    location_text: str
    time_of_day: str
    act_label: str
    sequence_label: str
    chapter_label: str
    description: str
    notes: str
    status: str
    estimated_duration_sec: int
    beat_target_seconds: int = 0
    script_pace_seconds: int = 0
    linked_shots_count: int = 0
    tags: str
    sort_order: int
    tiptap_json: str = "{}"
    beat_id: Optional[str]
    location_id: Optional[str]
    elements: list[SceneElementOut] = []
    updated_at: datetime


class ScreenplaySnapshotCreate(BaseModel):
    scene_id: Optional[str] = None
    label: str = "Manual Snapshot"


class ScreenplaySnapshotOut(ORMBase):
    id: str
    project_id: str
    scene_id: Optional[str] = None
    label: str
    fountain_text: str
    tiptap_json: str
    created_at: datetime
