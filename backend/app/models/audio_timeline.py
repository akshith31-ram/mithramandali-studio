from __future__ import annotations

from sqlalchemy import Boolean, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class AudioTrack(Base, TimestampSyncMixin):
    __tablename__ = "audio_tracks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    role: Mapped[str] = mapped_column(
        String(40), default="bgm_score", nullable=False
    )  # dialogue_vo | bgm_score | sfx | ambience | voice_spark | scratch
    scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True
    )
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), default="audio/mpeg", nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sample_rate: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    channels: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    codec: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    bpm: Mapped[float | None] = mapped_column(Float, nullable=True)
    lufs_integrated: Mapped[float | None] = mapped_column(Float, nullable=True)
    true_peak_db: Mapped[float | None] = mapped_column(Float, nullable=True)
    peaks_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    beats_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    onsets_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    silences_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    transcript_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    source_type: Mapped[str] = mapped_column(String(30), default="upload", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class AudioMarker(Base, TimestampSyncMixin):
    __tablename__ = "audio_markers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    audio_track_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("audio_tracks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), default="marker", nullable=False)  # marker | section
    timestamp_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    end_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    category: Mapped[str] = mapped_column(String(60), default="Music hit", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True
    )
    linked_line_ref: Mapped[str | None] = mapped_column(String(120), nullable=True)
    shot_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class AudioSection(Base, TimestampSyncMixin):
    __tablename__ = "audio_sections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    audio_track_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("audio_tracks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    start_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    end_ms: Mapped[int] = mapped_column(Integer, default=10000, nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#8F171B", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class ScreenplayAudioLock(Base, TimestampSyncMixin):
    __tablename__ = "screenplay_audio_locks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    track_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("audio_tracks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    scene_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    line_ref: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    character_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    line_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    start_sec: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    end_sec: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    marker_id: Mapped[str | None] = mapped_column(String(36), nullable=True)


class TimelineSequence(Base, TimestampSyncMixin):
    __tablename__ = "timeline_sequences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(160), default="Rough Cut v1", nullable=False)
    fps: Mapped[float] = mapped_column(Float, default=24.0, nullable=False)
    target_duration_sec: Mapped[int] = mapped_column(Integer, default=600, nullable=False)
    overlap_mode: Mapped[str] = mapped_column(String(20), default="push", nullable=False)  # push | ripple | stack
    snap_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class TimelineMarker(Base, TimestampSyncMixin):
    __tablename__ = "timeline_markers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sequence_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("timeline_sequences.id", ondelete="CASCADE"), nullable=False, index=True
    )
    timestamp_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    label: Mapped[str] = mapped_column(String(160), default="Marker", nullable=False)
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)


class TimelineTrack(Base, TimestampSyncMixin):
    __tablename__ = "timeline_tracks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sequence_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("timeline_sequences.id", ondelete="CASCADE"), nullable=True, index=True
    )
    key: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    track_type: Mapped[str] = mapped_column(String(60), default="Scenes", nullable=False)
    track_kind: Mapped[str] = mapped_column(
        String(40), default="scene", nullable=False
    )  # audio | dialogue | scene | shot | visual_fx | notes
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    is_muted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_solo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    volume: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


class TimelineElement(Base, TimestampSyncMixin):
    __tablename__ = "timeline_elements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    sequence_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("timeline_sequences.id", ondelete="CASCADE"), nullable=True, index=True
    )
    track_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("timeline_tracks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    element_type: Mapped[str] = mapped_column(String(60), default="Scene", nullable=False)
    start_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    end_ms: Mapped[int] = mapped_column(Integer, default=5000, nullable=False)
    source_in_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    source_out_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    color: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    scene_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True
    )
    shot_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    audio_section_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("audio_sections.id", ondelete="SET NULL"), nullable=True
    )
    audio_marker_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("audio_markers.id", ondelete="SET NULL"), nullable=True
    )
    linked_entity_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    linked_entity_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_snapshot_duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    opacity: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    gain: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    locked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
