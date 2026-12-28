"""upgrade mind studio boards with description, tags, sort_order

Revision ID: g9d2e4f1b520
Revises: f8c1d3e9a410
Create Date: 2026-12-17 15:10:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "g9d2e4f1b520"
down_revision = "f8c1d3e9a410"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("mind_map_boards", sa.Column("description", sa.Text(), nullable=False, server_default=""))
    op.add_column("mind_map_boards", sa.Column("board_tags_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("mind_map_boards", sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("mind_map_boards", "sort_order")
    op.drop_column("mind_map_boards", "board_tags_json")
    op.drop_column("mind_map_boards", "description")
