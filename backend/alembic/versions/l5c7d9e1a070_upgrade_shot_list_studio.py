"""upgrade shot list with cinematography specs, gear, vfx, takes, and blocking diagram

Revision ID: l5c7d9e1a070
Revises: k4b6c8d0f960
Create Date: 2026-12-18 19:20:00.000000
"""
from __future__ import annotations

import json

from alembic import op
import sqlalchemy as sa


revision = "l5c7d9e1a070"
down_revision = "k4b6c8d0f960"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("shots", sa.Column("shot_code", sa.String(40), nullable=False, server_default=""))
    op.add_column("shots", sa.Column("setup_group", sa.String(120), nullable=False, server_default=""))
    op.add_column("shots", sa.Column("shoot_day", sa.String(60), nullable=False, server_default=""))
    op.add_column("shots", sa.Column("aspect_ratio", sa.String(20), nullable=False, server_default="16:9"))
    op.add_column("shots", sa.Column("fps", sa.Integer(), nullable=False, server_default="24"))
    op.add_column("shots", sa.Column("camera_support", sa.String(60), nullable=False, server_default="Tripod"))
    op.add_column("shots", sa.Column("lighting_mood", sa.String(60), nullable=False, server_default="Natural"))
    op.add_column("shots", sa.Column("vfx_required", sa.Boolean(), nullable=False, server_default=sa.text("0")))
    op.add_column("shots", sa.Column("vfx_notes", sa.Text(), nullable=False, server_default=""))
    op.add_column("shots", sa.Column("audio_cue_note", sa.Text(), nullable=False, server_default=""))
    op.add_column("shots", sa.Column("gear_tags_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("shots", sa.Column("takes_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("shots", sa.Column("blocking_diagram_json", sa.Text(), nullable=False, server_default="{}"))
    op.add_column("shots", sa.Column("character_ids_json", sa.Text(), nullable=False, server_default="[]"))

    conn = op.get_bind()
    rows = conn.execute(
        sa.text("SELECT id, shot_number, vfx, audio_cue, character_id FROM shots")
    ).fetchall()
    for sid, shot_num, vfx, audio_cue, char_id in rows:
        char_ids = json.dumps([char_id]) if char_id else "[]"
        conn.execute(
            sa.text(
                "UPDATE shots SET shot_code = :sc, vfx_required = :vr, vfx_notes = :vn, "
                "audio_cue_note = :ac, character_ids_json = :cids WHERE id = :id"
            ),
            {
                "id": sid,
                "sc": shot_num or "1A",
                "vr": 1 if (vfx or "").strip() else 0,
                "vn": vfx or "",
                "ac": audio_cue or "",
                "cids": char_ids,
            },
        )


def downgrade() -> None:
    op.drop_column("shots", "character_ids_json")
    op.drop_column("shots", "blocking_diagram_json")
    op.drop_column("shots", "takes_json")
    op.drop_column("shots", "gear_tags_json")
    op.drop_column("shots", "audio_cue_note")
    op.drop_column("shots", "vfx_notes")
    op.drop_column("shots", "vfx_required")
    op.drop_column("shots", "lighting_mood")
    op.drop_column("shots", "camera_support")
    op.drop_column("shots", "fps")
    op.drop_column("shots", "aspect_ratio")
    op.drop_column("shots", "shoot_day")
    op.drop_column("shots", "setup_group")
    op.drop_column("shots", "shot_code")
