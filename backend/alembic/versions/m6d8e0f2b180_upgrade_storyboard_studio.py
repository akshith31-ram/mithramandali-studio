"""upgrade storyboard studio

Revision ID: m6d8e0f2b180
Revises: l5c7d9e1a070
Create Date: 2026-12-21
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "m6d8e0f2b180"
down_revision = "l5c7d9e1a070"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing = {c["name"] for c in insp.get_columns("storyboard_panels")}

    cols: list[tuple[str, sa.Column]] = [
        ("aspect_ratio_override", sa.Column("aspect_ratio_override", sa.String(length=20), nullable=False, server_default="")),
        ("duration_sec", sa.Column("duration_sec", sa.Float(), nullable=False, server_default="3.0")),
        ("artwork_path", sa.Column("artwork_path", sa.String(length=500), nullable=False, server_default="")),
        ("reference_image_path", sa.Column("reference_image_path", sa.String(length=500), nullable=False, server_default="")),
        ("reference_opacity", sa.Column("reference_opacity", sa.Float(), nullable=False, server_default="0.35")),
        ("sketch_vector_json", sa.Column("sketch_vector_json", sa.Text(), nullable=False, server_default="")),
        ("action_notes", sa.Column("action_notes", sa.Text(), nullable=False, server_default="")),
        ("dialogue_snippet", sa.Column("dialogue_snippet", sa.Text(), nullable=False, server_default="")),
        ("sfx_notes", sa.Column("sfx_notes", sa.Text(), nullable=False, server_default="")),
        ("camera_note", sa.Column("camera_note", sa.String(length=200), nullable=False, server_default="")),
        ("transition_out", sa.Column("transition_out", sa.String(length=40), nullable=False, server_default="Cut")),
        ("status", sa.Column("status", sa.String(length=30), nullable=False, server_default="empty")),
        ("version_history_json", sa.Column("version_history_json", sa.Text(), nullable=False, server_default="[]")),
    ]

    with op.batch_alter_table("storyboard_panels") as batch_op:
        for name, col in cols:
            if name not in existing:
                batch_op.add_column(col)

    # Non-destructive backfill preserving P1/P2 and existing image/note fields
    op.execute(
        """
        UPDATE storyboard_panels
        SET
            artwork_path = CASE WHEN COALESCE(artwork_path, '') = '' THEN COALESCE(image_path, '') ELSE artwork_path END,
            action_notes = CASE WHEN COALESCE(action_notes, '') = '' THEN COALESCE(description, '') ELSE action_notes END,
            camera_note = CASE WHEN COALESCE(camera_note, '') = '' THEN COALESCE(camera_movement, '') ELSE camera_note END,
            dialogue_snippet = CASE WHEN COALESCE(dialogue_snippet, '') = '' THEN COALESCE(audio_or_dialogue_cue, '') ELSE dialogue_snippet END,
            status = CASE
                WHEN COALESCE(status, '') IN ('', 'empty') AND (COALESCE(image_path, '') != '' OR COALESCE(sketch_data_url, '') != '') THEN 'rough'
                WHEN COALESCE(status, '') = '' THEN 'empty'
                ELSE status
            END
        """
    )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing = {c["name"] for c in insp.get_columns("storyboard_panels")}
    drop_cols = [
        "version_history_json",
        "status",
        "transition_out",
        "camera_note",
        "sfx_notes",
        "dialogue_snippet",
        "action_notes",
        "sketch_vector_json",
        "reference_opacity",
        "reference_image_path",
        "artwork_path",
        "duration_sec",
        "aspect_ratio_override",
    ]
    with op.batch_alter_table("storyboard_panels") as batch_op:
        for col in drop_cols:
            if col in existing:
                batch_op.drop_column(col)
