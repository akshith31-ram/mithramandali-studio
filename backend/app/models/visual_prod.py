from __future__ import annotations

from sqlalchemy import Boolean, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class Shot(Base, TimestampSyncMixin):
    __tablename__ = "shots"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True, index=True
    )
    shot_number: Mapped[str] = mapped_column(String(40), default="1A", nullable=False)
    scene_number_label: Mapped[str] = mapped_column(String(40), default="1", nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    start_timestamp: Mapped[str] = mapped_column(String(40), default="00:00.000", nullable=False)
    end_timestamp: Mapped[str] = mapped_column(String(40), default="00:04.000", nullable=False)
    estimated_duration_sec: Mapped[int] = mapped_column(Integer, default=4, nullable=False)
    shot_size: Mapped[str] = mapped_column(String(80), default="Medium shot", nullable=False)
    camera_angle: Mapped[str] = mapped_column(String(80), default="Eye-level", nullable=False)
    camera_movement: Mapped[str] = mapped_column(String(80), default="Static shot", nullable=False)
    lens_info: Mapped[str] = mapped_column(String(80), default="35mm", nullable=False)
    subject: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    character_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("characters.id", ondelete="SET NULL"), nullable=True
    )
    character_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    location_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("world_items.id", ondelete="SET NULL"), nullable=True
    )
    location_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    action: Mapped[str] = mapped_column(Text, default="", nullable=False)
    composition: Mapped[str] = mapped_column(Text, default="", nullable=False)
    lighting: Mapped[str] = mapped_column(Text, default="", nullable=False)
    props: Mapped[str] = mapped_column(Text, default="", nullable=False)
    vfx: Mapped[str] = mapped_column(Text, default="", nullable=False)
    transition: Mapped[str] = mapped_column(String(100), default="Cut", nullable=False)
    audio_cue: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    audio_marker_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("audio_markers.id", ondelete="SET NULL"), nullable=True
    )
    difficulty: Mapped[str] = mapped_column(String(40), default="Medium", nullable=False)
    priority: Mapped[str] = mapped_column(String(40), default="Normal", nullable=False)
    status: Mapped[str] = mapped_column(String(40), default="Planned", nullable=False)
    reference_image_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Milestone 6 Shot List v2 cinematography & on-set fields
    shot_code: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    setup_group: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    shoot_day: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    aspect_ratio: Mapped[str] = mapped_column(String(20), default="16:9", nullable=False)
    fps: Mapped[int] = mapped_column(Integer, default=24, nullable=False)
    camera_support: Mapped[str] = mapped_column(String(60), default="Tripod", nullable=False)
    lighting_mood: Mapped[str] = mapped_column(String(60), default="Natural", nullable=False)
    vfx_required: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    vfx_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    audio_cue_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    gear_tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    takes_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    blocking_diagram_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    character_ids_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)


class StoryboardPanel(Base, TimestampSyncMixin):
    __tablename__ = "storyboard_panels"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    shot_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("shots.id", ondelete="SET NULL"), nullable=True, index=True
    )
    scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True
    )
    asset_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    panel_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    shot_number_label: Mapped[str] = mapped_column(String(40), default="1A", nullable=False)
    scene_number_label: Mapped[str] = mapped_column(String(40), default="1", nullable=False)
    title: Mapped[str] = mapped_column(String(200), default="Panel", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    camera_movement: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    audio_or_dialogue_cue: Mapped[str] = mapped_column(Text, default="", nullable=False)
    image_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    sketch_data_url: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    aspect_ratio_override: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    duration_sec: Mapped[float] = mapped_column(Float, default=3.0, nullable=False)
    artwork_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    reference_image_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    reference_opacity: Mapped[float] = mapped_column(Float, default=0.35, nullable=False)
    sketch_vector_json: Mapped[str] = mapped_column(Text, default="", nullable=False)
    action_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    dialogue_snippet: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sfx_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    camera_note: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    transition_out: Mapped[str] = mapped_column(String(40), default="Cut", nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="empty", nullable=False)
    version_history_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)


class ProductionTask(Base, TimestampSyncMixin):
    __tablename__ = "production_tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    department: Mapped[str] = mapped_column(String(60), default="Direction", nullable=False, index=True)
    priority: Mapped[str] = mapped_column(String(30), default="Medium", nullable=False)
    status: Mapped[str] = mapped_column(String(40), default="Not started", nullable=False, index=True)
    start_date: Mapped[str] = mapped_column(String(30), default="", nullable=False)
    due_date: Mapped[str] = mapped_column(String(30), default="", nullable=False)
    scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True
    )
    shot_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("shots.id", ondelete="SET NULL"), nullable=True
    )
    asset_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    assignee_name: Mapped[str] = mapped_column(String(120), default="Creator", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # Milestone 7 Production Operations enrichment
    scheduled_start_iso: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    scheduled_end_iso: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    is_all_day: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    checklist_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    estimated_cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    actual_cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    currency: Mapped[str] = mapped_column(String(10), default="INR", nullable=False)
    is_gear_or_prop: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    linked_entity_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    linked_entity_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    linked_entity_label: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    google_task_id: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    google_calendar_event_id: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    last_synced_at: Mapped[str] = mapped_column(String(40), default="", nullable=False)


class ShootBlock(Base, TimestampSyncMixin):
    __tablename__ = "shoot_blocks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), default="Shoot Day", nullable=False)
    shoot_date: Mapped[str] = mapped_column(String(30), default="", nullable=False, index=True)
    call_time: Mapped[str] = mapped_column(String(20), default="08:00", nullable=False)
    wrap_time: Mapped[str] = mapped_column(String(20), default="18:00", nullable=False)
    location_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("world_items.id", ondelete="SET NULL"), nullable=True
    )
    location_label: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    linked_scene_ids_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    linked_shot_ids_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    crew_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    weather_or_backup_plan: Mapped[str] = mapped_column(Text, default="", nullable=False)
    google_calendar_event_id: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class AssetFolder(Base, TimestampSyncMixin):
    __tablename__ = "asset_folders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    parent_folder_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("asset_folders.id", ondelete="SET NULL"), nullable=True
    )
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class Asset(Base, TimestampSyncMixin):
    __tablename__ = "assets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_path: Mapped[str] = mapped_column(String(500), nullable=False)
    folder: Mapped[str] = mapped_column(String(120), default="General", nullable=False)
    category: Mapped[str] = mapped_column(String(60), default="image", nullable=False, index=True)
    mime_type: Mapped[str] = mapped_column(String(120), default="application/octet-stream", nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    tags: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # Milestone 8 Asset Vault v2 metadata
    source_type: Mapped[str] = mapped_column(String(30), default="local", nullable=False)
    folder_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("asset_folders.id", ondelete="SET NULL"), nullable=True, index=True
    )
    thumbnail_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    sha256_hash: Mapped[str] = mapped_column(String(64), default="", nullable=False, index=True)
    metadata_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_starred: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    version_group_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    drive_file_id: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    drive_view_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)


class AssetLink(Base, TimestampSyncMixin):
    __tablename__ = "asset_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    asset_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("assets.id", ondelete="CASCADE"), nullable=False, index=True
    )
    linked_entity_type: Mapped[str] = mapped_column(String(50), nullable=False)
    linked_entity_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)


class AssetEntityLink(Base, TimestampSyncMixin):
    __tablename__ = "asset_entity_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    asset_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("assets.id", ondelete="CASCADE"), nullable=False, index=True
    )
    entity_type: Mapped[str] = mapped_column(String(50), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    entity_label: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    role: Mapped[str] = mapped_column(String(40), default="reference", nullable=False)


class AISuggestion(Base, TimestampSyncMixin):
    __tablename__ = "ai_suggestions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    provider_name: Mapped[str] = mapped_column(String(60), default="none", nullable=False)
    model_name: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    feature_area: Mapped[str] = mapped_column(String(80), default="Brainstorm", nullable=False)
    prompt_summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    target_entity_type: Mapped[str] = mapped_column(String(50), default="", nullable=False)
    target_entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    original_excerpt: Mapped[str] = mapped_column(Text, default="", nullable=False)
    suggested_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    facts_used: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="pending", nullable=False)
