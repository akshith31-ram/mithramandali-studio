"""add mind_map_boards and mind_map_sketches tables

Revision ID: f4b8e9a1c302
Revises: a3f9c2d1b804
Create Date: 2026-12-17 15:00:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "f4b8e9a1c302"
down_revision = "a3f9c2d1b804"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mind_map_boards",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=180), nullable=False),
        sa.Column("graph_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("whiteboard_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_mind_map_boards_project_id", "mind_map_boards", ["project_id"])

    op.create_table(
        "mind_map_sketches",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("board_id", sa.String(length=36), nullable=False),
        sa.Column("node_id", sa.String(length=80), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("scene_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("svg_preview", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.ForeignKeyConstraint(["board_id"], ["mind_map_boards.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_mind_map_sketches_board_id", "mind_map_sketches", ["board_id"])
    op.create_index("ix_mind_map_sketches_node_id", "mind_map_sketches", ["node_id"])
    op.create_index("ix_mind_map_sketches_board_node", "mind_map_sketches", ["board_id", "node_id"])


def downgrade() -> None:
    op.drop_index("ix_mind_map_sketches_board_node", table_name="mind_map_sketches")
    op.drop_index("ix_mind_map_sketches_node_id", table_name="mind_map_sketches")
    op.drop_index("ix_mind_map_sketches_board_id", table_name="mind_map_sketches")
    op.drop_table("mind_map_sketches")
    op.drop_index("ix_mind_map_boards_project_id", table_name="mind_map_boards")
    op.drop_table("mind_map_boards")
