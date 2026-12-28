"""upgrade production manager

Revision ID: n7e9f1a3c290
Revises: m6d8e0f2b180
Create Date: 2026-12-21
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "n7e9f1a3c290"
down_revision = "m6d8e0f2b180"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_cols = {c["name"] for c in insp.get_columns("production_tasks")}

    add_cols: list[tuple[str, sa.Column]] = [
        ("scheduled_start_iso", sa.Column("scheduled_start_iso", sa.String(length=40), nullable=False, server_default="")),
        ("scheduled_end_iso", sa.Column("scheduled_end_iso", sa.String(length=40), nullable=False, server_default="")),
        ("is_all_day", sa.Column("is_all_day", sa.Boolean(), nullable=False, server_default=sa.text("1"))),
        ("checklist_json", sa.Column("checklist_json", sa.Text(), nullable=False, server_default="[]")),
        ("estimated_cost", sa.Column("estimated_cost", sa.Float(), nullable=True)),
        ("actual_cost", sa.Column("actual_cost", sa.Float(), nullable=True)),
        ("currency", sa.Column("currency", sa.String(length=10), nullable=False, server_default="INR")),
        ("is_gear_or_prop", sa.Column("is_gear_or_prop", sa.Boolean(), nullable=False, server_default=sa.text("0"))),
        ("tags_json", sa.Column("tags_json", sa.Text(), nullable=False, server_default="[]")),
        ("linked_entity_type", sa.Column("linked_entity_type", sa.String(length=40), nullable=True)),
        ("linked_entity_id", sa.Column("linked_entity_id", sa.String(length=36), nullable=True)),
        ("linked_entity_label", sa.Column("linked_entity_label", sa.String(length=200), nullable=False, server_default="")),
        ("google_task_id", sa.Column("google_task_id", sa.String(length=120), nullable=False, server_default="")),
        ("google_calendar_event_id", sa.Column("google_calendar_event_id", sa.String(length=120), nullable=False, server_default="")),
        ("last_synced_at", sa.Column("last_synced_at", sa.String(length=40), nullable=False, server_default="")),
    ]

    with op.batch_alter_table("production_tasks") as batch_op:
        for col_name, col_def in add_cols:
            if col_name not in existing_cols:
                batch_op.add_column(col_def)

    # Backfill linked_entity_type / linked_entity_id from legacy FKs without altering existing tasks
    op.execute(
        """
        UPDATE production_tasks
        SET
            linked_entity_type = CASE
                WHEN linked_entity_type IS NOT NULL AND linked_entity_type != '' THEN linked_entity_type
                WHEN shot_id IS NOT NULL THEN 'shot'
                WHEN scene_id IS NOT NULL THEN 'scene'
                WHEN asset_id IS NOT NULL THEN 'asset'
                ELSE NULL
            END,
            linked_entity_id = CASE
                WHEN linked_entity_id IS NOT NULL AND linked_entity_id != '' THEN linked_entity_id
                WHEN shot_id IS NOT NULL THEN shot_id
                WHEN scene_id IS NOT NULL THEN scene_id
                WHEN asset_id IS NOT NULL THEN asset_id
                ELSE NULL
            END
        """
    )

    if not insp.has_table("shoot_blocks"):
        op.create_table(
            "shoot_blocks",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("project_id", sa.String(length=36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("title", sa.String(length=200), nullable=False, server_default="Shoot Day"),
            sa.Column("shoot_date", sa.String(length=30), nullable=False, server_default="", index=True),
            sa.Column("call_time", sa.String(length=20), nullable=False, server_default="08:00"),
            sa.Column("wrap_time", sa.String(length=20), nullable=False, server_default="18:00"),
            sa.Column("location_id", sa.String(length=36), sa.ForeignKey("world_items.id", ondelete="SET NULL"), nullable=True),
            sa.Column("location_label", sa.String(length=200), nullable=False, server_default=""),
            sa.Column("linked_scene_ids_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("linked_shot_ids_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("crew_notes", sa.Text(), nullable=False, server_default=""),
            sa.Column("weather_or_backup_plan", sa.Text(), nullable=False, server_default=""),
            sa.Column("google_calendar_event_id", sa.String(length=120), nullable=False, server_default=""),
            sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if insp.has_table("shoot_blocks"):
        op.drop_table("shoot_blocks")

    existing_cols = {c["name"] for c in insp.get_columns("production_tasks")}
    drop_cols = [
        "last_synced_at",
        "google_calendar_event_id",
        "google_task_id",
        "linked_entity_label",
        "linked_entity_id",
        "linked_entity_type",
        "tags_json",
        "is_gear_or_prop",
        "currency",
        "actual_cost",
        "estimated_cost",
        "checklist_json",
        "is_all_day",
        "scheduled_end_iso",
        "scheduled_start_iso",
    ]
    with op.batch_alter_table("production_tasks") as batch_op:
        for col in drop_cols:
            if col in existing_cols:
                batch_op.drop_column(col)
