from __future__ import annotations

from sqlalchemy import Boolean, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampSyncMixin, new_uuid


class AIThread(Base, TimestampSyncMixin):
    __tablename__ = "ai_threads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), default="New Co-Pilot Session", nullable=False)
    mode: Mapped[str] = mapped_column(
        String(40), default="story_doctor", nullable=False
    )  # story_doctor | dialogue_punchup | cinematography | pacing_audio | workspace_ops | general
    pinned_context_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    provider_override: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class AIMessage(Base, TimestampSyncMixin):
    __tablename__ = "ai_messages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    thread_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("ai_threads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(
        String(30), default="user", nullable=False
    )  # user | assistant | tool | system_audit
    content_markdown: Mapped[str] = mapped_column(Text, default="", nullable=False)
    verified_facts_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    proposed_actions_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    provider_used: Mapped[str] = mapped_column(String(60), default="none", nullable=False)
    model_used: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    usage_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)


class AIStagingAction(Base, TimestampSyncMixin):
    __tablename__ = "ai_staging_actions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    thread_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("ai_threads.id", ondelete="SET NULL"), nullable=True, index=True
    )
    message_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("ai_messages.id", ondelete="SET NULL"), nullable=True
    )
    legacy_suggestion_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    action_type: Mapped[str] = mapped_column(
        String(50), default="idea_vault", nullable=False
    )  # idea_vault | beat_board | screenplay_scene_diff | shot_list | production_task | project_note
    title: Mapped[str] = mapped_column(String(240), default="", nullable=False)
    target_entity_type: Mapped[str] = mapped_column(String(50), default="", nullable=False)
    target_entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    original_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    proposed_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    payload_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    rationale: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(
        String(30), default="pending", nullable=False
    )  # pending | applied | rejected
    applied_entity_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)
    applied_snapshot_id: Mapped[str] = mapped_column(String(36), default="", nullable=False)


class AIToolLog(Base, TimestampSyncMixin):
    __tablename__ = "ai_tool_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    project_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True
    )
    thread_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    tool_name: Mapped[str] = mapped_column(String(100), nullable=False)
    service: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    arguments_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    summary: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    result_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
