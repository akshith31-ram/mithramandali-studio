"""upgrade beat board architecture and unify plot beats

Revision ID: h1e3f5a2c630
Revises: g9d2e4f1b520
Create Date: 2026-12-18 16:40:00.000000
"""
from __future__ import annotations

import json
import uuid

from alembic import op
import sqlalchemy as sa


revision = "h1e3f5a2c630"
down_revision = "g9d2e4f1b520"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("acts", sa.Column("target_pct", sa.Float(), nullable=False, server_default="0.0"))
    op.add_column("acts", sa.Column("color", sa.String(24), nullable=False, server_default="#D1A75A"))

    op.add_column("sequences", sa.Column("goal", sa.Text(), nullable=False, server_default=""))
    op.add_column("sequences", sa.Column("color", sa.String(24), nullable=False, server_default="#5A8FD1"))

    op.add_column("beats", sa.Column("thread_id", sa.String(36), nullable=True))
    op.add_column("beats", sa.Column("beat_type", sa.String(40), nullable=False, server_default="beat"))
    op.add_column("beats", sa.Column("tension_level", sa.Integer(), nullable=False, server_default="5"))
    op.add_column("beats", sa.Column("value_shift", sa.String(24), nullable=False, server_default="+ -> -"))
    op.add_column("beats", sa.Column("int_ext", sa.String(20), nullable=False, server_default="INT."))
    op.add_column("beats", sa.Column("time_of_day", sa.String(40), nullable=False, server_default="DAY"))
    op.add_column("beats", sa.Column("location_id", sa.String(36), nullable=True))
    op.add_column("beats", sa.Column("location_label", sa.String(160), nullable=False, server_default=""))
    op.add_column("beats", sa.Column("character_ids_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("beats", sa.Column("tags_json", sa.Text(), nullable=False, server_default="[]"))

    bind = op.get_bind()

    # Backfill classic 25/50/25 target_pct on existing Act 1 / Act 2 / Act 3 rows
    bind.execute(sa.text("UPDATE acts SET target_pct = 25.0 WHERE lower(title) LIKE 'act 1%' AND target_pct = 0.0"))
    bind.execute(sa.text("UPDATE acts SET target_pct = 50.0 WHERE lower(title) LIKE 'act 2%' AND target_pct = 0.0"))
    bind.execute(sa.text("UPDATE acts SET target_pct = 25.0 WHERE lower(title) LIKE 'act 3%' AND target_pct = 0.0"))

    # Backfill tags_json from comma-separated tags where tags_json is empty
    beat_rows = bind.execute(sa.text("SELECT id, tags FROM beats")).fetchall()
    for b_id, raw_tags in beat_rows:
        tag_list = [t.strip() for t in (raw_tags or "").split(",") if t.strip()]
        if tag_list:
            bind.execute(
                sa.text("UPDATE beats SET tags_json = :tj WHERE id = :bid"),
                {"tj": json.dumps(tag_list), "bid": b_id},
            )

    # Non-destructive merge of any existing plot_beats rows into unified beats table
    inspector = sa.inspect(bind)
    if "plot_beats" in inspector.get_table_names():
        legacy_plot_beats = bind.execute(
            sa.text(
                "SELECT id, project_id, thread_id, column_key, sort_order, title, summary, "
                "status, target_seconds, linked_scene_id, linked_character_ids_json, linked_location_id, "
                "created_at, updated_at FROM plot_beats"
            )
        ).fetchall()
        existing_beat_ids = {r[0] for r in bind.execute(sa.text("SELECT id FROM beats")).fetchall()}
        for row in legacy_plot_beats:
            pb_id = row[0]
            if pb_id in existing_beat_ids:
                continue
            proj_id = row[1]
            col_key = (row[3] or "").lower()
            acts = bind.execute(
                sa.text("SELECT id, title FROM acts WHERE project_id = :pid ORDER BY sort_order"),
                {"pid": proj_id},
            ).fetchall()
            act_id = None
            if acts:
                if col_key in ("hook", "inciting incident", "turn 1"):
                    act_id = acts[0][0]
                elif col_key in ("midpoint", "all is lost") and len(acts) >= 2:
                    act_id = acts[1][0]
                elif col_key in ("climax", "resolution") and len(acts) >= 3:
                    act_id = acts[2][0]
                else:
                    act_id = acts[0][0]
            else:
                act_id = str(uuid.uuid4())
                bind.execute(
                    sa.text(
                        "INSERT INTO acts (id, project_id, title, description, target_pct, color, sort_order, sync_version, created_at, updated_at) "
                        "VALUES (:id, :pid, 'Act 1', '', 25.0, '#D1A75A', 0, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
                    ),
                    {"id": act_id, "pid": proj_id},
                )
            beat_type = "beat"
            for candidate in ("hook", "midpoint", "climax", "resolution"):
                if candidate in col_key:
                    beat_type = candidate
                    break
            if "inciting" in col_key:
                beat_type = "inciting"
            bind.execute(
                sa.text(
                    "INSERT INTO beats ("
                    "id, project_id, act_id, sequence_id, thread_id, beat_type, title, description, "
                    "characters_involved, story_purpose, emotional_tone, tension_level, value_shift, "
                    "conflict, important_visual, int_ext, time_of_day, location_id, location_label, "
                    "character_ids_json, estimated_duration_sec, notes, status, color, tags, tags_json, "
                    "sort_order, linked_scene_id, sync_version, created_at, updated_at"
                    ") VALUES ("
                    ":id, :pid, :aid, NULL, :tid, :btype, :title, :desc, '', '', '', 5, '+ -> -', "
                    "'', '', 'INT.', 'DAY', :lid, '', :cids, :dur, '', :status, '#D1A75A', '', '[]', "
                    ":sord, :scid, 1, :cat, :uat)"
                ),
                {
                    "id": pb_id,
                    "pid": proj_id,
                    "aid": act_id,
                    "tid": row[2],
                    "btype": beat_type,
                    "title": (row[5] or "Beat")[:200],
                    "desc": row[6] or "",
                    "lid": row[11],
                    "cids": row[10] or "[]",
                    "dur": max(5, int(row[8] or 45)),
                    "status": row[7] or "Planned",
                    "sord": int(row[4] or 0),
                    "scid": row[9],
                    "cat": row[12],
                    "uat": row[13],
                },
            )


def downgrade() -> None:
    op.drop_column("beats", "tags_json")
    op.drop_column("beats", "character_ids_json")
    op.drop_column("beats", "location_label")
    op.drop_column("beats", "location_id")
    op.drop_column("beats", "time_of_day")
    op.drop_column("beats", "int_ext")
    op.drop_column("beats", "value_shift")
    op.drop_column("beats", "tension_level")
    op.drop_column("beats", "beat_type")
    op.drop_column("beats", "thread_id")
    op.drop_column("sequences", "color")
    op.drop_column("sequences", "goal")
    op.drop_column("acts", "color")
    op.drop_column("acts", "target_pct")
