"""upgrade asset library vault

Revision ID: o8f0a2b4d310
Revises: n7e9f1a3c290
Create Date: 2026-12-22
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "o8f0a2b4d310"
down_revision = "n7e9f1a3c290"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    if not insp.has_table("asset_folders"):
        op.create_table(
            "asset_folders",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("project_id", sa.String(length=36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("name", sa.String(length=120), nullable=False),
            sa.Column("parent_folder_id", sa.String(length=36), sa.ForeignKey("asset_folders.id", ondelete="SET NULL"), nullable=True),
            sa.Column("color", sa.String(length=24), nullable=False, server_default="#D1A75A"),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )

    existing_cols = {c["name"] for c in insp.get_columns("assets")}
    add_cols: list[tuple[str, sa.Column]] = [
        ("source_type", sa.Column("source_type", sa.String(length=30), nullable=False, server_default="local")),
        ("folder_id", sa.Column("folder_id", sa.String(length=36), nullable=True)),
        ("thumbnail_path", sa.Column("thumbnail_path", sa.String(length=500), nullable=False, server_default="")),
        ("sha256_hash", sa.Column("sha256_hash", sa.String(length=64), nullable=False, server_default="")),
        ("metadata_json", sa.Column("metadata_json", sa.Text(), nullable=False, server_default="{}")),
        ("tags_json", sa.Column("tags_json", sa.Text(), nullable=False, server_default="[]")),
        ("notes", sa.Column("notes", sa.Text(), nullable=False, server_default="")),
        ("is_starred", sa.Column("is_starred", sa.Boolean(), nullable=False, server_default=sa.text("0"))),
        ("version_group_id", sa.Column("version_group_id", sa.String(length=36), nullable=False, server_default="")),
        ("version_number", sa.Column("version_number", sa.Integer(), nullable=False, server_default="1")),
        ("drive_file_id", sa.Column("drive_file_id", sa.String(length=200), nullable=False, server_default="")),
        ("drive_view_url", sa.Column("drive_view_url", sa.String(length=500), nullable=False, server_default="")),
    ]
    with op.batch_alter_table("assets") as batch_op:
        for col_name, col_def in add_cols:
            if col_name not in existing_cols:
                batch_op.add_column(col_def)

    op.execute(
        """
        UPDATE assets
        SET
            source_type = CASE WHEN COALESCE(source_type, '') = '' THEN 'local' ELSE source_type END,
            notes = CASE WHEN COALESCE(notes, '') = '' THEN COALESCE(description, '') ELSE notes END
        """
    )

    if not insp.has_table("asset_entity_links"):
        op.create_table(
            "asset_entity_links",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("project_id", sa.String(length=36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("asset_id", sa.String(length=36), sa.ForeignKey("assets.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("entity_type", sa.String(length=50), nullable=False),
            sa.Column("entity_id", sa.String(length=36), nullable=False, index=True),
            sa.Column("entity_label", sa.String(length=200), nullable=False, server_default=""),
            sa.Column("role", sa.String(length=40), nullable=False, server_default="reference"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )
        # Preserve legacy asset_links into asset_entity_links
        op.execute(
            """
            INSERT INTO asset_entity_links (id, project_id, asset_id, entity_type, entity_id, entity_label, role, created_at, updated_at, sync_version)
            SELECT l.id, a.project_id, l.asset_id, l.linked_entity_type, l.linked_entity_id, '', 'reference', l.created_at, l.updated_at, l.sync_version
            FROM asset_links l
            JOIN assets a ON a.id = l.asset_id
            """
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if insp.has_table("asset_entity_links"):
        op.drop_table("asset_entity_links")
    existing_cols = {c["name"] for c in insp.get_columns("assets")}
    for col in (
        "drive_view_url",
        "drive_file_id",
        "version_number",
        "version_group_id",
        "is_starred",
        "notes",
        "tags_json",
        "metadata_json",
        "sha256_hash",
        "thumbnail_path",
        "folder_id",
        "source_type",
    ):
        if col in existing_cols:
            with op.batch_alter_table("assets") as batch_op:
                batch_op.drop_column(col)
    if insp.has_table("asset_folders"):
        op.drop_table("asset_folders")
