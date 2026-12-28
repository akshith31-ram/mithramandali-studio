from __future__ import annotations

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class ExportRecord(Base, TimestampSyncMixin):
    __tablename__ = "export_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    artifact_type: Mapped[str] = mapped_column(
        String(50), default="master_binder", nullable=False
    )  # master_binder | story_bible | screenplay | production_pack | nle_handoff | backup_zip
    format: Mapped[str] = mapped_column(
        String(30), default="pdf_html", nullable=False
    )  # pdf_html | pdf | docx | fdx | fountain | xlsx | csv | edl | fcpxml | srt | ics | zip
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    relative_path: Mapped[str] = mapped_column(String(500), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    sha256_hash: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    options_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    drive_file_id: Mapped[str | None] = mapped_column(String(200), nullable=True)
