from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class ORMBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class ProjectCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    project_type: str = "Short film"
    short_description: str = ""
    genre: str = ""
    language: str = "Tenglish"
    status: str = "developing"
    target_duration: str = "10 min"
    creation_date: Optional[str] = None
    cover_image_path: str = ""
    format_preset: str = "short_film"
    aspect_ratio: str = "16:9"
    logline_short: str = ""
    tags_json: str = "[]"
    accent_color: str = "#8F171B"
    poster_path: str = ""


class ProjectUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    project_type: Optional[str] = None
    short_description: Optional[str] = None
    genre: Optional[str] = None
    language: Optional[str] = None
    status: Optional[str] = None
    target_duration: Optional[str] = None
    creation_date: Optional[str] = None
    cover_image_path: Optional[str] = None
    format_preset: Optional[str] = None
    aspect_ratio: Optional[str] = None
    logline_short: Optional[str] = None
    tags_json: Optional[str] = None
    accent_color: Optional[str] = None
    poster_path: Optional[str] = None
    is_archived: Optional[bool] = None


class ProjectSettingsUpdate(BaseModel):
    default_fps: Optional[float] = Field(default=None, ge=1, le=240)
    aspect_ratio: Optional[str] = None
    screenplay_font_size: Optional[int] = Field(default=None, ge=10, le=24)
    autosave_interval_sec: Optional[int] = Field(default=None, ge=1, le=60)
    custom_notes: Optional[str] = None
    language: Optional[str] = None
    target_duration: Optional[str] = None
    status: Optional[str] = None


class ProjectSettingsOut(ORMBase):
    id: str
    project_id: str
    default_fps: float
    aspect_ratio: str
    screenplay_font_size: int
    autosave_interval_sec: int
    custom_notes: str


class ProjectProgressSummary(BaseModel):
    characters_count: int = 0
    mind_maps_count: int = 0
    beats_count: int = 0
    scenes_count: int = 0
    shots_count: int = 0
    storyboard_panels_count: int = 0
    audio_tracks_count: int = 0
    tasks_total: int = 0
    tasks_completed: int = 0
    assets_count: int = 0
    completion_pct: int = 0
    readiness_score: int = 0


class ProjectFolderStat(BaseModel):
    bytes: int = 0
    files: int = 0


class ProjectBackupArchive(BaseModel):
    filename: str
    bytes: int
    modified_at: str


class ProjectStorageSummary(BaseModel):
    total_bytes: int = 0
    audio: ProjectFolderStat = Field(default_factory=ProjectFolderStat)
    assets: ProjectFolderStat = Field(default_factory=ProjectFolderStat)
    storyboards: ProjectFolderStat = Field(default_factory=ProjectFolderStat)
    exports: ProjectFolderStat = Field(default_factory=ProjectFolderStat)
    backups: ProjectFolderStat = Field(default_factory=ProjectFolderStat)
    backup_archives: list[ProjectBackupArchive] = Field(default_factory=list)


class ProjectOut(ORMBase):
    id: str
    slug: str
    title: str
    project_type: str
    short_description: str
    genre: str
    language: str
    status: str
    target_duration: str
    creation_date: str
    cover_image_path: str
    format_preset: str = "short_film"
    aspect_ratio: str = "16:9"
    logline_short: str = ""
    tags_json: str = "[]"
    accent_color: str = "#8F171B"
    poster_path: str = ""
    last_backup_at: Optional[datetime] = None
    is_archived: bool
    last_opened_at: datetime
    created_at: datetime
    updated_at: datetime
    progress: Optional[ProjectProgressSummary] = None
    settings: Optional[ProjectSettingsOut] = None
    storage_summary: Optional[ProjectStorageSummary] = None
    drive_linked: bool = False
    last_activity_at: Optional[datetime] = None


class NoteCreate(BaseModel):
    project_id: Optional[str] = None
    title: str = Field(min_length=1, max_length=200)
    content: str = ""
    category: str = "General"
    pinned: bool = False
    is_pinned: Optional[bool] = None
    color_accent: str = "#D1A75A"
    sort_order: int = 0
    linked_entity_type: str = ""
    linked_entity_id: str = ""


class NoteUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    content: Optional[str] = None
    category: Optional[str] = None
    pinned: Optional[bool] = None
    is_pinned: Optional[bool] = None
    color_accent: Optional[str] = None
    sort_order: Optional[int] = None


class NoteOut(ORMBase):
    id: str
    project_id: Optional[str]
    title: str
    content: str
    category: str
    pinned: bool
    is_pinned: bool = False
    color_accent: str = "#D1A75A"
    sort_order: int = 0
    linked_entity_type: str
    linked_entity_id: str
    created_at: datetime
    updated_at: datetime


class NotePromotePayload(BaseModel):
    target: str = Field(pattern="^(task|idea)$")
    department: str = "General"
    priority: str = "Medium"


class ActivityLogOut(ORMBase):
    id: str
    project_id: str
    module: str
    action: str
    summary: str
    entity_type: str
    entity_id: str
    created_at: datetime
