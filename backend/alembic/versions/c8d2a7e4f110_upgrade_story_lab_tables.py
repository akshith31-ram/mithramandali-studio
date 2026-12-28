"""upgrade story lab tables and add plot_threads plot_beats plot_columns

Revision ID: c8d2a7e4f110
Revises: f4b8e9a1c302
Create Date: 2026-12-17 15:10:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "c8d2a7e4f110"
down_revision = "f4b8e9a1c302"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Extend ideas (preserving 100% of existing rows)
    op.add_column("ideas", sa.Column("status", sa.String(length=40), nullable=False, server_default="spark"))
    op.add_column("ideas", sa.Column("tags_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("ideas", sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("ideas", sa.Column("promoted_target_json", sa.Text(), nullable=False, server_default="{}"))
    op.create_index("ix_ideas_status", "ideas", ["status"])

    # Extend story_foundations
    op.add_column("story_foundations", sa.Column("stakes", sa.Text(), nullable=False, server_default=""))
    op.add_column("story_foundations", sa.Column("ending_vision", sa.Text(), nullable=False, server_default=""))
    op.add_column("story_foundations", sa.Column("rich_json", sa.Text(), nullable=False, server_default="{}"))

    # Extend snowflake_stages
    op.add_column("snowflake_stages", sa.Column("content_json", sa.Text(), nullable=False, server_default="{}"))
    op.add_column("snowflake_stages", sa.Column("status", sa.String(length=30), nullable=False, server_default="not_started"))

    # Extend characters
    op.add_column("characters", sa.Column("archetype", sa.String(length=100), nullable=False, server_default=""))
    op.add_column("characters", sa.Column("avatar_drive_id", sa.String(length=255), nullable=False, server_default=""))
    op.add_column("characters", sa.Column("want", sa.Text(), nullable=False, server_default=""))
    op.add_column("characters", sa.Column("need", sa.Text(), nullable=False, server_default=""))
    op.add_column("characters", sa.Column("fatal_flaw", sa.Text(), nullable=False, server_default=""))
    op.add_column("characters", sa.Column("arc_start", sa.Text(), nullable=False, server_default=""))
    op.add_column("characters", sa.Column("arc_end", sa.Text(), nullable=False, server_default=""))
    op.add_column("characters", sa.Column("arc_score", sa.Integer(), nullable=False, server_default="5"))
    op.add_column("characters", sa.Column("bio_tiptap_json", sa.Text(), nullable=False, server_default="{}"))
    op.add_column("characters", sa.Column("aliases_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("characters", sa.Column("graph_x", sa.Float(), nullable=False, server_default="0.0"))
    op.add_column("characters", sa.Column("graph_y", sa.Float(), nullable=False, server_default="0.0"))

    # Extend character_relationships
    op.add_column("character_relationships", sa.Column("bond_type", sa.String(length=60), nullable=False, server_default="ally"))
    op.add_column("character_relationships", sa.Column("label", sa.String(length=120), nullable=False, server_default=""))
    op.add_column("character_relationships", sa.Column("tension_level", sa.Integer(), nullable=False, server_default="5"))

    # Extend world_items
    op.add_column("world_items", sa.Column("summary", sa.Text(), nullable=False, server_default=""))
    op.add_column("world_items", sa.Column("tags_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("world_items", sa.Column("content_tiptap_json", sa.Text(), nullable=False, server_default="{}"))
    op.add_column("world_items", sa.Column("drive_ref_ids_json", sa.Text(), nullable=False, server_default="[]"))

    # Plottr-style Plot Columns, Plot Threads & Plot Beats
    op.create_table(
        "plot_columns",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("column_key", sa.String(length=80), nullable=False),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_plot_columns_project_id", "plot_columns", ["project_id"])

    op.create_table(
        "plot_threads",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=150), nullable=False),
        sa.Column("thread_type", sa.String(length=60), nullable=False, server_default="A-Plot"),
        sa.Column("color", sa.String(length=24), nullable=False, server_default="#8F171B"),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("character_id", sa.String(length=36), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_plot_threads_project_id", "plot_threads", ["project_id"])

    op.create_table(
        "plot_beats",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("thread_id", sa.String(length=36), nullable=False),
        sa.Column("column_key", sa.String(length=80), nullable=False, server_default="Hook"),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False, server_default=""),
        sa.Column("status", sa.String(length=40), nullable=False, server_default="planned"),
        sa.Column("target_seconds", sa.Integer(), nullable=False, server_default="30"),
        sa.Column("linked_scene_id", sa.String(length=36), nullable=True),
        sa.Column("linked_character_ids_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("linked_location_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.ForeignKeyConstraint(["linked_location_id"], ["world_items.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["linked_scene_id"], ["scenes.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["thread_id"], ["plot_threads.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_plot_beats_project_id", "plot_beats", ["project_id"])
    op.create_index("ix_plot_beats_thread_id", "plot_beats", ["thread_id"])
    op.create_index("ix_plot_beats_column_key", "plot_beats", ["column_key"])


def downgrade() -> None:
    op.drop_index("ix_plot_beats_column_key", table_name="plot_beats")
    op.drop_index("ix_plot_beats_thread_id", table_name="plot_beats")
    op.drop_index("ix_plot_beats_project_id", table_name="plot_beats")
    op.drop_table("plot_beats")
    op.drop_index("ix_plot_threads_project_id", table_name="plot_threads")
    op.drop_table("plot_threads")
    op.drop_index("ix_plot_columns_project_id", table_name="plot_columns")
    op.drop_table("plot_columns")

    for col in ("drive_ref_ids_json", "content_tiptap_json", "tags_json", "summary"):
        op.drop_column("world_items", col)
    for col in ("tension_level", "label", "bond_type"):
        op.drop_column("character_relationships", col)
    for col in ("graph_y", "graph_x", "aliases_json", "bio_tiptap_json", "arc_score", "arc_end", "arc_start", "fatal_flaw", "need", "want", "avatar_drive_id", "archetype"):
        op.drop_column("characters", col)
    for col in ("status", "content_json"):
        op.drop_column("snowflake_stages", col)
    for col in ("rich_json", "ending_vision", "stakes"):
        op.drop_column("story_foundations", col)
    op.drop_index("ix_ideas_status", table_name="ideas")
    for col in ("promoted_target_json", "sort_order", "tags_json", "status"):
        op.drop_column("ideas", col)
