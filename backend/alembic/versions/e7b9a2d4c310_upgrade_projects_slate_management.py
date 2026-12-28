"""upgrade projects for slate management workspace

Revision ID: e7b9a2d4c310
Revises: d9a4c1e8b210
Create Date: 2026-12-17 16:00:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "e7b9a2d4c310"
down_revision = "d9a4c1e8b210"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("projects", sa.Column("format_preset", sa.String(length=40), nullable=False, server_default="short_film"))
    op.add_column("projects", sa.Column("aspect_ratio", sa.String(length=20), nullable=False, server_default="16:9"))
    op.add_column("projects", sa.Column("logline_short", sa.Text(), nullable=False, server_default=""))
    op.add_column("projects", sa.Column("tags_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("projects", sa.Column("accent_color", sa.String(length=24), nullable=False, server_default="#8F171B"))
    op.add_column("projects", sa.Column("poster_path", sa.String(length=500), nullable=False, server_default=""))
    op.add_column("projects", sa.Column("last_backup_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("projects", "last_backup_at")
    op.drop_column("projects", "poster_path")
    op.drop_column("projects", "accent_color")
    op.drop_column("projects", "tags_json")
    op.drop_column("projects", "logline_short")
    op.drop_column("projects", "aspect_ratio")
    op.drop_column("projects", "format_preset")
