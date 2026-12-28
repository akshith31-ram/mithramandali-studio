from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class GoogleWorkspaceLink(Base, TimestampSyncMixin):
    __tablename__ = "google_workspace_links"
    __table_args__ = (
        Index("ix_gw_links_lookup", "project_id", "entity_type", "local_entity_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # project_folder | screenplay_doc | shots_sheet | tasks_list | task_item | calendar_event | drive_attachment
    entity_type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    # e.g. 'root' | 'scripts' | 'shots' | 'references' | 'exports' | scene/shot/task/asset ID
    local_entity_id: Mapped[str] = mapped_column(String(120), default="", nullable=False, index=True)
    google_resource_id: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    google_parent_id: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    google_url: Mapped[str] = mapped_column(String(600), default="", nullable=False)
    title: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    auto_sync: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # synced | local_changes | remote_changes | conflict | offline_queued | linked
    sync_status: Mapped[str] = mapped_column(String(40), default="synced", nullable=False)
    remote_revision_id: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    local_hash: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    metadata_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
