from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampSyncMixin, new_uuid, utc_now


class Project(Base, TimestampSyncMixin):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    project_type: Mapped[str] = mapped_column(String(60), default="Short film", nullable=False)
    short_description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    genre: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    language: Mapped[str] = mapped_column(String(100), default="Tenglish", nullable=False)
    status: Mapped[str] = mapped_column(String(50), default="Concept", nullable=False, index=True)
    target_duration: Mapped[str] = mapped_column(String(50), default="10 min", nullable=False)
    creation_date: Mapped[str] = mapped_column(
        String(30), default=lambda: utc_now().date().isoformat(), nullable=False
    )
    cover_image_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    format_preset: Mapped[str] = mapped_column(String(40), default="short_film", nullable=False)
    aspect_ratio: Mapped[str] = mapped_column(String(20), default="16:9", nullable=False)
    logline_short: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    accent_color: Mapped[str] = mapped_column(String(24), default="#8F171B", nullable=False)
    poster_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    last_backup_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    last_opened_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )

    settings: Mapped["ProjectSettings | None"] = relationship(
        back_populates="project", uselist=False, cascade="all, delete-orphan"
    )
    notes: Mapped[list["Note"]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )
    activities: Mapped[list["ActivityLog"]] = relationship(
        back_populates="project", cascade="all, delete-orphan"
    )


class ProjectSettings(Base, TimestampSyncMixin):
    __tablename__ = "project_settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    default_fps: Mapped[int] = mapped_column(Integer, default=24, nullable=False)
    aspect_ratio: Mapped[str] = mapped_column(String(20), default="2.39:1", nullable=False)
    screenplay_font_size: Mapped[int] = mapped_column(Integer, default=14, nullable=False)
    autosave_interval_sec: Mapped[int] = mapped_column(Integer, default=2, nullable=False)
    custom_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)

    project: Mapped["Project"] = relationship(back_populates="settings")


class Note(Base, TimestampSyncMixin):
    __tablename__ = "notes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    category: Mapped[str] = mapped_column(String(60), default="General", nullable=False)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    color_accent: Mapped[str] = mapped_column(String(24), default="#D1A75A", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    linked_entity_type: Mapped[str] = mapped_column(String(50), default="", nullable=False)
    linked_entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)

    project: Mapped["Project | None"] = relationship(back_populates="notes")

    @property
    def is_pinned(self) -> bool:
        return bool(self.pinned)


class ActivityLog(Base, TimestampSyncMixin):
    __tablename__ = "activity_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    module: Mapped[str] = mapped_column(String(60), nullable=False)
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    summary: Mapped[str] = mapped_column(String(300), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)

    project: Mapped["Project"] = relationship(back_populates="activities")


Index("ix_projects_archived_opened", Project.is_archived, Project.last_opened_at)
