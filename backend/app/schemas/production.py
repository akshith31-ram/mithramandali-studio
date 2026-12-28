from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, Field

from app.schemas.projects import ORMBase


class AudioTrackOut(ORMBase):
    id: str
    project_id: str
    title: str
    role: str = "bgm_score"
    scene_id: Optional[str] = None
    file_path: str
    original_filename: str
    mime_type: str
    duration_ms: int
    duration_sec: float = 0.0
    sample_rate: int = 0
    channels: int = 0
    codec: str = ""
    file_size_bytes: int = 0
    bpm: Optional[float] = None
    lufs_integrated: Optional[float] = None
    true_peak_db: Optional[float] = None
    peaks_json: str = "[]"
    beats_json: str = "[]"
    onsets_json: str = "[]"
    silences_json: str = "[]"
    transcript_json: str = "[]"
    source_type: str = "upload"
    notes: str
    is_primary: bool
    created_at: datetime


class AudioMarkerCreate(BaseModel):
    kind: str = "marker"
    timestamp_ms: int = Field(ge=0)
    end_ms: Optional[int] = Field(default=None, ge=0)
    title: str = Field(min_length=1, max_length=160)
    description: str = ""
    category: str = "Music hit"
    color: str = "#D1A75A"
    scene_id: Optional[str] = None
    linked_line_ref: Optional[str] = None
    shot_id: Optional[str] = None
    notes: str = ""


class AudioMarkerUpdate(BaseModel):
    kind: Optional[str] = None
    timestamp_ms: Optional[int] = Field(default=None, ge=0)
    end_ms: Optional[int] = Field(default=None, ge=0)
    title: Optional[str] = None
    description: Optional[str] = None
    category: Optional[str] = None
    color: Optional[str] = None
    scene_id: Optional[str] = None
    linked_line_ref: Optional[str] = None
    shot_id: Optional[str] = None
    notes: Optional[str] = None


class AudioMarkerOut(ORMBase):
    id: str
    project_id: str
    audio_track_id: str
    kind: str = "marker"
    timestamp_ms: int
    end_ms: Optional[int] = None
    title: str
    description: str
    category: str
    color: str
    scene_id: Optional[str]
    linked_line_ref: Optional[str] = None
    shot_id: Optional[str]
    sort_order: int = 0
    notes: str


class ScreenplayAudioLockOut(ORMBase):
    id: str
    project_id: str
    track_id: str
    scene_id: str
    line_ref: str
    character_name: str
    line_text: str
    start_sec: float
    end_sec: float
    marker_id: Optional[str] = None
    created_at: datetime


class AudioSectionCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)
    description: str = ""
    color: str = "#8F171B"


class AudioSectionUpdate(BaseModel):
    title: Optional[str] = None
    start_ms: Optional[int] = Field(default=None, ge=0)
    end_ms: Optional[int] = Field(default=None, gt=0)
    description: Optional[str] = None
    color: Optional[str] = None


class AudioSectionOut(ORMBase):
    id: str
    project_id: str
    audio_track_id: str
    title: str
    start_ms: int
    end_ms: int
    description: str
    color: str
    sort_order: int


class TimelineSequenceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    fps: float = 24.0
    target_duration_sec: int = 600
    overlap_mode: str = "push"
    duplicate_from_id: Optional[str] = None


class TimelineSequenceUpdate(BaseModel):
    name: Optional[str] = None
    fps: Optional[float] = None
    target_duration_sec: Optional[int] = None
    overlap_mode: Optional[str] = None
    snap_enabled: Optional[bool] = None
    is_active: Optional[bool] = None


class TimelineSequenceOut(ORMBase):
    id: str
    project_id: str
    name: str
    fps: float
    target_duration_sec: int
    overlap_mode: str
    snap_enabled: bool
    is_active: bool
    created_at: datetime


class TimelineMarkerCreate(BaseModel):
    timestamp_ms: int = Field(ge=0)
    label: str = Field(min_length=1, max_length=160)
    color: str = "#D1A75A"
    notes: str = ""


class TimelineMarkerOut(ORMBase):
    id: str
    project_id: str
    sequence_id: str
    timestamp_ms: int
    label: str
    color: str
    notes: str


class TimelineTrackCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    track_type: str = "Scenes"
    track_kind: Optional[str] = None
    color: str = "#D1A75A"
    sequence_id: Optional[str] = None


class TimelineTrackOut(ORMBase):
    id: str
    project_id: str
    sequence_id: Optional[str] = None
    key: str = ""
    name: str
    track_type: str
    track_kind: str = "scene"
    color: str
    is_muted: bool = False
    is_solo: bool = False
    is_locked: bool
    is_hidden: bool = False
    volume: float = 1.0
    sort_order: int


class TimelineElementCreate(BaseModel):
    sequence_id: Optional[str] = None
    track_id: str
    title: str = Field(min_length=1, max_length=200)
    element_type: str = "Scene"
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)
    source_in_ms: int = 0
    source_out_ms: Optional[int] = None
    color: str = "#D1A75A"
    notes: str = ""
    scene_id: Optional[str] = None
    shot_id: Optional[str] = None
    audio_section_id: Optional[str] = None
    audio_marker_id: Optional[str] = None
    linked_entity_type: Optional[str] = None
    linked_entity_id: Optional[str] = None
    source_snapshot_duration_ms: Optional[int] = None
    opacity: float = 1.0
    gain: float = 1.0
    locked: bool = False


class TimelineElementUpdate(BaseModel):
    track_id: Optional[str] = None
    title: Optional[str] = None
    element_type: Optional[str] = None
    start_ms: Optional[int] = Field(default=None, ge=0)
    end_ms: Optional[int] = Field(default=None, gt=0)
    source_in_ms: Optional[int] = Field(default=None, ge=0)
    source_out_ms: Optional[int] = Field(default=None, ge=0)
    color: Optional[str] = None
    notes: Optional[str] = None
    scene_id: Optional[str] = None
    shot_id: Optional[str] = None
    linked_entity_type: Optional[str] = None
    linked_entity_id: Optional[str] = None
    source_snapshot_duration_ms: Optional[int] = None
    opacity: Optional[float] = None
    gain: Optional[float] = None
    locked: Optional[bool] = None
    allow_overlap: bool = False


class TimelineElementOut(ORMBase):
    id: str
    project_id: str
    sequence_id: Optional[str] = None
    track_id: str
    title: str
    element_type: str
    start_ms: int
    end_ms: int
    source_in_ms: int = 0
    source_out_ms: Optional[int] = None
    color: str
    notes: str
    scene_id: Optional[str]
    shot_id: Optional[str]
    audio_section_id: Optional[str]
    audio_marker_id: Optional[str]
    linked_entity_type: Optional[str] = None
    linked_entity_id: Optional[str] = None
    source_snapshot_duration_ms: Optional[int] = None
    opacity: float = 1.0
    gain: float = 1.0
    locked: bool = False


class ShotCreate(BaseModel):
    scene_id: Optional[str] = None
    shot_number: str = "1A"
    scene_number_label: str = "1"
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    start_timestamp: str = "00:00.000"
    end_timestamp: str = "00:04.000"
    estimated_duration_sec: int = 4
    shot_size: str = "Medium shot"
    camera_angle: str = "Eye-level"
    camera_movement: str = "Static shot"
    lens_info: str = "35mm"
    subject: str = ""
    character_id: Optional[str] = None
    character_name: str = ""
    location_id: Optional[str] = None
    location_name: str = ""
    action: str = ""
    composition: str = ""
    lighting: str = ""
    props: str = ""
    vfx: str = ""
    transition: str = "Cut"
    audio_cue: str = ""
    audio_marker_id: Optional[str] = None
    difficulty: str = "Medium"
    priority: str = "Normal"
    status: str = "Planned"
    reference_image_path: str = ""
    notes: str = ""
    shot_code: Optional[str] = None
    setup_group: str = ""
    shoot_day: str = ""
    aspect_ratio: str = "16:9"
    fps: int = 24
    camera_support: str = "Tripod"
    lighting_mood: str = "Natural"
    vfx_required: bool = False
    vfx_notes: str = ""
    audio_cue_note: str = ""
    gear_tags_json: str = "[]"
    takes_json: str = "[]"
    blocking_diagram_json: str = "{}"
    character_ids_json: str = "[]"


class ShotUpdate(BaseModel):
    scene_id: Optional[str] = None
    shot_number: Optional[str] = None
    scene_number_label: Optional[str] = None
    title: Optional[str] = None
    description: Optional[str] = None
    start_timestamp: Optional[str] = None
    end_timestamp: Optional[str] = None
    estimated_duration_sec: Optional[int] = None
    shot_size: Optional[str] = None
    camera_angle: Optional[str] = None
    camera_movement: Optional[str] = None
    lens_info: Optional[str] = None
    subject: Optional[str] = None
    character_id: Optional[str] = None
    character_name: Optional[str] = None
    location_id: Optional[str] = None
    location_name: Optional[str] = None
    action: Optional[str] = None
    composition: Optional[str] = None
    lighting: Optional[str] = None
    props: Optional[str] = None
    vfx: Optional[str] = None
    transition: Optional[str] = None
    audio_cue: Optional[str] = None
    audio_marker_id: Optional[str] = None
    difficulty: Optional[str] = None
    priority: Optional[str] = None
    status: Optional[str] = None
    reference_image_path: Optional[str] = None
    notes: Optional[str] = None
    sort_order: Optional[int] = None
    shot_code: Optional[str] = None
    setup_group: Optional[str] = None
    shoot_day: Optional[str] = None
    aspect_ratio: Optional[str] = None
    fps: Optional[int] = None
    camera_support: Optional[str] = None
    lighting_mood: Optional[str] = None
    vfx_required: Optional[bool] = None
    vfx_notes: Optional[str] = None
    audio_cue_note: Optional[str] = None
    gear_tags_json: Optional[str] = None
    takes_json: Optional[str] = None
    blocking_diagram_json: Optional[str] = None
    character_ids_json: Optional[str] = None


class ShotOut(ORMBase):
    id: str
    project_id: str
    scene_id: Optional[str]
    shot_number: str
    scene_number_label: str
    title: str
    description: str
    start_timestamp: str
    end_timestamp: str
    estimated_duration_sec: int
    shot_size: str
    camera_angle: str
    camera_movement: str
    lens_info: str
    subject: str
    character_id: Optional[str]
    character_name: str
    location_id: Optional[str]
    location_name: str
    action: str
    composition: str
    lighting: str
    props: str
    vfx: str
    transition: str
    audio_cue: str
    audio_marker_id: Optional[str]
    difficulty: str
    priority: str
    status: str
    reference_image_path: str
    notes: str
    sort_order: int
    updated_at: datetime
    shot_code: str = ""
    setup_group: str = ""
    shoot_day: str = ""
    aspect_ratio: str = "16:9"
    fps: int = 24
    camera_support: str = "Tripod"
    lighting_mood: str = "Natural"
    vfx_required: bool = False
    vfx_notes: str = ""
    audio_cue_note: str = ""
    gear_tags_json: str = "[]"
    takes_json: str = "[]"
    blocking_diagram_json: str = "{}"
    character_ids_json: str = "[]"
    # Enriched joined read fields
    storyboard_panel_id: Optional[str] = None
    storyboard_thumbnail_url: str = ""
    scene_title: str = ""
    scene_target_seconds: int = 0
    character_names: list[str] = Field(default_factory=list)
    audio_marker_label: str = ""
    framing_mismatch_hint: str = ""


class StoryboardPanelCreate(BaseModel):
    shot_id: Optional[str] = None
    scene_id: Optional[str] = None
    asset_id: Optional[str] = None
    panel_number: int = 1
    shot_number_label: str = "1A"
    scene_number_label: str = "1"
    title: str = "Panel"
    description: str = ""
    camera_movement: str = ""
    audio_or_dialogue_cue: str = ""
    image_path: str = ""
    sketch_data_url: str = ""
    aspect_ratio_override: str = ""
    duration_sec: float = 3.0
    artwork_path: str = ""
    reference_image_path: str = ""
    reference_opacity: float = 0.35
    sketch_vector_json: str = ""
    action_notes: str = ""
    dialogue_snippet: str = ""
    sfx_notes: str = ""
    camera_note: str = ""
    transition_out: str = "Cut"
    status: str = "empty"
    version_history_json: str = "[]"


class StoryboardPanelUpdate(BaseModel):
    shot_id: Optional[str] = None
    scene_id: Optional[str] = None
    asset_id: Optional[str] = None
    panel_number: Optional[int] = None
    shot_number_label: Optional[str] = None
    scene_number_label: Optional[str] = None
    title: Optional[str] = None
    description: Optional[str] = None
    camera_movement: Optional[str] = None
    audio_or_dialogue_cue: Optional[str] = None
    image_path: Optional[str] = None
    sketch_data_url: Optional[str] = None
    sort_order: Optional[int] = None
    aspect_ratio_override: Optional[str] = None
    duration_sec: Optional[float] = None
    artwork_path: Optional[str] = None
    reference_image_path: Optional[str] = None
    reference_opacity: Optional[float] = None
    sketch_vector_json: Optional[str] = None
    action_notes: Optional[str] = None
    dialogue_snippet: Optional[str] = None
    sfx_notes: Optional[str] = None
    camera_note: Optional[str] = None
    transition_out: Optional[str] = None
    status: Optional[str] = None
    version_history_json: Optional[str] = None


class StoryboardPanelOut(ORMBase):
    id: str
    project_id: str
    shot_id: Optional[str]
    scene_id: Optional[str]
    asset_id: Optional[str]
    panel_number: int
    shot_number_label: str
    scene_number_label: str
    title: str
    description: str
    camera_movement: str
    audio_or_dialogue_cue: str
    image_path: str
    sketch_data_url: str
    sort_order: int
    aspect_ratio_override: str = ""
    duration_sec: float = 3.0
    artwork_path: str = ""
    reference_image_path: str = ""
    reference_opacity: float = 0.35
    sketch_vector_json: str = ""
    action_notes: str = ""
    dialogue_snippet: str = ""
    sfx_notes: str = ""
    camera_note: str = ""
    transition_out: str = "Cut"
    status: str = "empty"
    version_history_json: str = "[]"
    updated_at: datetime
    # Enriched fields joined from linked Shot / Scene / Project
    shot_code: str = ""
    shot_size: str = ""
    camera_angle: str = ""
    movement: str = ""
    lens_mm: str = ""
    fps: int = 24
    is_shot_linked: bool = False
    scene_title: str = ""
    artwork_url: str = ""
    reference_image_url: str = ""
    effective_aspect_ratio: str = "16:9"


class ProductionTaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    department: str = "Direction"
    priority: str = "Medium"
    status: str = "Not started"
    start_date: str = ""
    due_date: str = ""
    scene_id: Optional[str] = None
    shot_id: Optional[str] = None
    asset_id: Optional[str] = None
    assignee_name: str = "Creator"
    notes: str = ""
    scheduled_start_iso: str = ""
    scheduled_end_iso: str = ""
    is_all_day: bool = True
    checklist_json: str = "[]"
    estimated_cost: Optional[float] = None
    actual_cost: Optional[float] = None
    currency: str = "INR"
    is_gear_or_prop: bool = False
    tags_json: str = "[]"
    linked_entity_type: Optional[str] = None
    linked_entity_id: Optional[str] = None
    linked_entity_label: str = ""


class ProductionTaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    department: Optional[str] = None
    priority: Optional[str] = None
    status: Optional[str] = None
    start_date: Optional[str] = None
    due_date: Optional[str] = None
    scene_id: Optional[str] = None
    shot_id: Optional[str] = None
    asset_id: Optional[str] = None
    assignee_name: Optional[str] = None
    notes: Optional[str] = None
    sort_order: Optional[int] = None
    scheduled_start_iso: Optional[str] = None
    scheduled_end_iso: Optional[str] = None
    is_all_day: Optional[bool] = None
    checklist_json: Optional[str] = None
    estimated_cost: Optional[float] = None
    actual_cost: Optional[float] = None
    currency: Optional[str] = None
    is_gear_or_prop: Optional[bool] = None
    tags_json: Optional[str] = None
    linked_entity_type: Optional[str] = None
    linked_entity_id: Optional[str] = None
    linked_entity_label: Optional[str] = None


class ProductionTaskOut(ORMBase):
    id: str
    project_id: str
    title: str
    description: str
    department: str
    priority: str
    status: str
    start_date: str
    due_date: str
    scene_id: Optional[str]
    shot_id: Optional[str]
    asset_id: Optional[str]
    assignee_name: str
    notes: str
    sort_order: int
    scheduled_start_iso: str = ""
    scheduled_end_iso: str = ""
    is_all_day: bool = True
    checklist_json: str = "[]"
    estimated_cost: Optional[float] = None
    actual_cost: Optional[float] = None
    currency: str = "INR"
    is_gear_or_prop: bool = False
    tags_json: str = "[]"
    linked_entity_type: Optional[str] = None
    linked_entity_id: Optional[str] = None
    linked_entity_label: str = ""
    google_task_id: str = ""
    google_calendar_event_id: str = ""
    last_synced_at: str = ""
    updated_at: datetime


class ShootBlockCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    shoot_date: str = ""
    call_time: str = "08:00"
    wrap_time: str = "18:00"
    location_id: Optional[str] = None
    location_label: str = ""
    linked_scene_ids_json: str = "[]"
    linked_shot_ids_json: str = "[]"
    crew_notes: str = ""
    weather_or_backup_plan: str = ""


class ShootBlockUpdate(BaseModel):
    title: Optional[str] = None
    shoot_date: Optional[str] = None
    call_time: Optional[str] = None
    wrap_time: Optional[str] = None
    location_id: Optional[str] = None
    location_label: Optional[str] = None
    linked_scene_ids_json: Optional[str] = None
    linked_shot_ids_json: Optional[str] = None
    crew_notes: Optional[str] = None
    weather_or_backup_plan: Optional[str] = None
    sort_order: Optional[int] = None


class ShootBlockOut(ORMBase):
    id: str
    project_id: str
    title: str
    shoot_date: str
    call_time: str
    wrap_time: str
    location_id: Optional[str]
    location_label: str
    linked_scene_ids_json: str
    linked_shot_ids_json: str
    crew_notes: str
    weather_or_backup_plan: str
    google_calendar_event_id: str = ""
    sort_order: int = 0
    updated_at: datetime


class AssetFolderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    parent_folder_id: Optional[str] = None
    color: str = "#D1A75A"


class AssetFolderUpdate(BaseModel):
    name: Optional[str] = None
    parent_folder_id: Optional[str] = None
    color: Optional[str] = None
    sort_order: Optional[int] = None


class AssetFolderOut(ORMBase):
    id: str
    project_id: str
    name: str
    parent_folder_id: Optional[str] = None
    color: str = "#D1A75A"
    sort_order: int = 0
    asset_count: int = 0


class AssetUpdate(BaseModel):
    title: Optional[str] = None
    folder: Optional[str] = None
    folder_id: Optional[str] = None
    category: Optional[str] = None
    tags: Optional[str] = None
    tags_json: Optional[str] = None
    description: Optional[str] = None
    notes: Optional[str] = None
    is_starred: Optional[bool] = None
    metadata_json: Optional[str] = None
    version_group_id: Optional[str] = None
    version_number: Optional[int] = None


class AssetLinkIn(BaseModel):
    linked_entity_type: str
    linked_entity_id: str
    entity_label: str = ""
    role: str = "reference"


class AssetLinkOut(ORMBase):
    id: str
    asset_id: str
    linked_entity_type: str
    linked_entity_id: str


class AssetEntityLinkOut(ORMBase):
    id: str
    project_id: str
    asset_id: str
    entity_type: str
    entity_id: str
    entity_label: str = ""
    role: str = "reference"


class AssetOut(ORMBase):
    id: str
    project_id: str
    title: str
    filename: str
    stored_path: str
    folder: str
    category: str
    mime_type: str
    file_size_bytes: int
    tags: str
    description: str
    source_type: str = "local"
    folder_id: Optional[str] = None
    thumbnail_path: str = ""
    sha256_hash: str = ""
    metadata_json: str = "{}"
    tags_json: str = "[]"
    notes: str = ""
    is_starred: bool = False
    version_group_id: str = ""
    version_number: int = 1
    drive_file_id: str = ""
    drive_view_url: str = ""
    created_at: datetime
    links: list[AssetLinkOut] = []
    backlinks: list[AssetEntityLinkOut] = []
    file_url: str = ""
    thumb_url: str = ""
    duplicate_of_id: Optional[str] = None


class AISuggestRequest(BaseModel):
    project_id: str
    feature_area: str = "Brainstorm"
    prompt: str = Field(min_length=1)
    target_entity_type: str = ""
    target_entity_id: str = ""
    original_excerpt: str = ""


class AISuggestionOut(ORMBase):
    id: str
    project_id: str
    provider_name: str
    model_name: str
    feature_area: str
    prompt_summary: str
    target_entity_type: str
    target_entity_id: str
    original_excerpt: str
    suggested_content: str
    facts_used: str
    status: str
    created_at: datetime


class AIContextScope(BaseModel):
    scene_ids: list[str] = Field(default_factory=list)
    character_ids: list[str] = Field(default_factory=list)
    beat_ids: list[str] = Field(default_factory=list)
    shot_ids: list[str] = Field(default_factory=list)
    audio_track_ids: list[str] = Field(default_factory=list)
    include_foundation: bool = True
    include_workspace_links: bool = True
    excerpt: str = ""
    mode: str = "story_doctor"
    user_prompt: str = ""


class AIThreadCreate(BaseModel):
    title: str = "New Co-Pilot Session"
    mode: str = "story_doctor"
    pinned_context: dict[str, Any] = Field(default_factory=dict)
    provider_override: str = ""


class AIThreadUpdate(BaseModel):
    title: Optional[str] = None
    mode: Optional[str] = None
    pinned_context: Optional[dict[str, Any]] = None
    provider_override: Optional[str] = None
    is_archived: Optional[bool] = None


class AIThreadOut(BaseModel):
    id: str
    project_id: str
    title: str
    mode: str
    pinned_context: dict[str, Any]
    provider_override: str
    is_archived: bool
    message_count: int = 0
    last_message_preview: str = ""
    created_at: datetime
    updated_at: datetime


class AIMessageOut(BaseModel):
    id: str
    thread_id: str
    project_id: str
    role: str
    content_markdown: str
    verified_facts: dict[str, Any]
    proposed_actions: list[dict[str, Any]]
    provider_used: str
    model_used: str
    usage: dict[str, Any]
    created_at: datetime


class AIStreamRequest(BaseModel):
    message: str = Field(min_length=1)
    mode: Optional[str] = None
    scope: AIContextScope = Field(default_factory=AIContextScope)
    include_workspace_tools: bool = True
    save_user_message: bool = True


class AIStagingActionOut(BaseModel):
    id: str
    project_id: str
    thread_id: Optional[str] = None
    message_id: Optional[str] = None
    legacy_suggestion_id: Optional[str] = None
    action_type: str
    title: str
    target_entity_type: str
    target_entity_id: str
    original_text: str
    proposed_text: str
    payload: dict[str, Any]
    rationale: str
    status: str
    applied_entity_id: str = ""
    applied_snapshot_id: str = ""
    created_at: datetime


class AIStagingApplyRequest(BaseModel):
    decision: str = "apply"  # apply | reject | stage_only
    target_scene_id: Optional[str] = None
    override_title: Optional[str] = None
    override_text: Optional[str] = None


class AIQuickTaskFromAuditRequest(BaseModel):
    title: str = Field(min_length=1)
    department: str = "Direction"
    priority: str = "medium"
    description: str = ""
    linked_entity_type: str = ""
    linked_entity_id: str = ""
    linked_entity_label: str = ""
