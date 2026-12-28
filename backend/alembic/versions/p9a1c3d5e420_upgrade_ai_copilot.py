"""upgrade ai copilot

Revision ID: p9a1c3d5e420
Revises: o8f0a2b4d310
Create Date: 2026-12-22
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "p9a1c3d5e420"
down_revision = "o8f0a2b4d310"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    if not insp.has_table("ai_threads"):
        op.create_table(
            "ai_threads",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "project_id",
                sa.String(length=36),
                sa.ForeignKey("projects.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("title", sa.String(length=200), nullable=False, server_default="New Co-Pilot Session"),
            sa.Column("mode", sa.String(length=40), nullable=False, server_default="story_doctor"),
            sa.Column("pinned_context_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("provider_override", sa.String(length=60), nullable=False, server_default=""),
            sa.Column("is_archived", sa.Boolean(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )

    if not insp.has_table("ai_messages"):
        op.create_table(
            "ai_messages",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "thread_id",
                sa.String(length=36),
                sa.ForeignKey("ai_threads.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column(
                "project_id",
                sa.String(length=36),
                sa.ForeignKey("projects.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("role", sa.String(length=30), nullable=False, server_default="user"),
            sa.Column("content_markdown", sa.Text(), nullable=False, server_default=""),
            sa.Column("verified_facts_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("proposed_actions_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("provider_used", sa.String(length=60), nullable=False, server_default="none"),
            sa.Column("model_used", sa.String(length=120), nullable=False, server_default=""),
            sa.Column("usage_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )

    if not insp.has_table("ai_staging_actions"):
        op.create_table(
            "ai_staging_actions",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "project_id",
                sa.String(length=36),
                sa.ForeignKey("projects.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column(
                "thread_id",
                sa.String(length=36),
                sa.ForeignKey("ai_threads.id", ondelete="SET NULL"),
                nullable=True,
                index=True,
            ),
            sa.Column(
                "message_id",
                sa.String(length=36),
                sa.ForeignKey("ai_messages.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("legacy_suggestion_id", sa.String(length=36), nullable=True),
            sa.Column("action_type", sa.String(length=50), nullable=False, server_default="idea_vault"),
            sa.Column("title", sa.String(length=240), nullable=False, server_default=""),
            sa.Column("target_entity_type", sa.String(length=50), nullable=False, server_default=""),
            sa.Column("target_entity_id", sa.String(length=36), nullable=False, server_default=""),
            sa.Column("original_text", sa.Text(), nullable=False, server_default=""),
            sa.Column("proposed_text", sa.Text(), nullable=False, server_default=""),
            sa.Column("payload_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("rationale", sa.Text(), nullable=False, server_default=""),
            sa.Column("status", sa.String(length=30), nullable=False, server_default="pending"),
            sa.Column("applied_entity_id", sa.String(length=36), nullable=False, server_default=""),
            sa.Column("applied_snapshot_id", sa.String(length=36), nullable=False, server_default=""),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )

    if not insp.has_table("ai_tool_logs"):
        op.create_table(
            "ai_tool_logs",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "project_id",
                sa.String(length=36),
                sa.ForeignKey("projects.id", ondelete="CASCADE"),
                nullable=True,
                index=True,
            ),
            sa.Column("thread_id", sa.String(length=36), nullable=True),
            sa.Column("tool_name", sa.String(length=100), nullable=False),
            sa.Column("service", sa.String(length=40), nullable=False, server_default=""),
            sa.Column("arguments_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("confirmed", sa.Boolean(), nullable=False, server_default="0"),
            sa.Column("ok", sa.Boolean(), nullable=False, server_default="0"),
            sa.Column("summary", sa.String(length=500), nullable=False, server_default=""),
            sa.Column("result_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )


def downgrade() -> None:
    op.drop_table("ai_tool_logs")
    op.drop_table("ai_staging_actions")
    op.drop_table("ai_messages")
    op.drop_table("ai_threads")
