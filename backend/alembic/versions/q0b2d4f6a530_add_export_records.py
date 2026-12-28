"""add export_records history table

Revision ID: q0b2d4f6a530
Revises: p9a1c3d5e420
Create Date: 2026-12-22
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "q0b2d4f6a530"
down_revision = "p9a1c3d5e420"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if not insp.has_table("export_records"):
        op.create_table(
            "export_records",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column(
                "project_id",
                sa.String(length=36),
                sa.ForeignKey("projects.id", ondelete="CASCADE"),
                nullable=False,
                index=True,
            ),
            sa.Column("artifact_type", sa.String(length=50), nullable=False, server_default="master_binder"),
            sa.Column("format", sa.String(length=30), nullable=False, server_default="pdf_html"),
            sa.Column("filename", sa.String(length=255), nullable=False),
            sa.Column("relative_path", sa.String(length=500), nullable=False),
            sa.Column("file_size_bytes", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("sha256_hash", sa.String(length=64), nullable=False, server_default=""),
            sa.Column("options_json", sa.Text(), nullable=False, server_default="{}"),
            sa.Column("drive_file_id", sa.String(length=200), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )


def downgrade() -> None:
    op.drop_table("export_records")
