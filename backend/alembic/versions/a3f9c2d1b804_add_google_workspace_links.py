"""add google_workspace_links sync metadata table

Revision ID: a3f9c2d1b804
Revises: eb8abb975b62
Create Date: 2026-12-17 14:40:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "a3f9c2d1b804"
down_revision = "eb8abb975b62"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "google_workspace_links",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("entity_type", sa.String(length=50), nullable=False),
        sa.Column("local_entity_id", sa.String(length=120), nullable=False),
        sa.Column("google_resource_id", sa.String(length=255), nullable=False),
        sa.Column("google_parent_id", sa.String(length=255), nullable=False),
        sa.Column("google_url", sa.String(length=600), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("auto_sync", sa.Boolean(), nullable=False, server_default=sa.text("0")),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sync_status", sa.String(length=40), nullable=False, server_default="synced"),
        sa.Column("remote_revision_id", sa.String(length=255), nullable=False, server_default=""),
        sa.Column("local_hash", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("metadata_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_google_workspace_links_project_id", "google_workspace_links", ["project_id"])
    op.create_index("ix_google_workspace_links_entity_type", "google_workspace_links", ["entity_type"])
    op.create_index("ix_google_workspace_links_local_entity_id", "google_workspace_links", ["local_entity_id"])
    op.create_index("ix_google_workspace_links_google_resource_id", "google_workspace_links", ["google_resource_id"])
    op.create_index("ix_gw_links_lookup", "google_workspace_links", ["project_id", "entity_type", "local_entity_id"])


def downgrade() -> None:
    op.drop_index("ix_gw_links_lookup", table_name="google_workspace_links")
    op.drop_index("ix_google_workspace_links_google_resource_id", table_name="google_workspace_links")
    op.drop_index("ix_google_workspace_links_local_entity_id", table_name="google_workspace_links")
    op.drop_index("ix_google_workspace_links_entity_type", table_name="google_workspace_links")
    op.drop_index("ix_google_workspace_links_project_id", table_name="google_workspace_links")
    op.drop_table("google_workspace_links")
