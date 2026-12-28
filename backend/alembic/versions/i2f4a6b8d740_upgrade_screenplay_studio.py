"""upgrade screenplay studio with scene_title, extensions, dual_group, and snapshots

Revision ID: i2f4a6b8d740
Revises: h1e3f5a2c630
Create Date: 2026-12-18 17:10:00.000000
"""
from __future__ import annotations

import re

from alembic import op
import sqlalchemy as sa


revision = "i2f4a6b8d740"
down_revision = "h1e3f5a2c630"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("scenes", sa.Column("scene_title", sa.String(200), nullable=False, server_default=""))
    op.add_column("scenes", sa.Column("tiptap_json", sa.Text(), nullable=False, server_default="{}"))

    op.add_column("scene_elements", sa.Column("extension", sa.String(20), nullable=False, server_default=""))
    op.add_column("scene_elements", sa.Column("dual_group", sa.String(36), nullable=True))

    op.create_table(
        "screenplay_snapshots",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("scene_id", sa.String(36), sa.ForeignKey("scenes.id", ondelete="SET NULL"), nullable=True, index=True),
        sa.Column("label", sa.String(200), nullable=False, server_default="Manual Snapshot"),
        sa.Column("fountain_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("tiptap_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
    )

    bind = op.get_bind()

    # Backfill scene_title from linked Beat.title where missing (never overwriting existing slugline)
    linked_scenes = bind.execute(
        sa.text(
            "SELECT s.id, b.title FROM scenes s JOIN beats b ON s.beat_id = b.id "
            "WHERE (s.scene_title IS NULL OR s.scene_title = '')"
        )
    ).fetchall()
    for sc_id, beat_title in linked_scenes:
        if beat_title:
            bind.execute(
                sa.text("UPDATE scenes SET scene_title = :st WHERE id = :sid"),
                {"st": str(beat_title)[:200], "sid": sc_id},
            )

    # Normalize legacy vo / os element_types into character + extension cleanly
    el_rows = bind.execute(
        sa.text("SELECT id, element_type, content FROM scene_elements WHERE element_type IN ('character', 'vo', 'os')")
    ).fetchall()
    ext_re = re.compile(r"\s*\((V\.O\.|O\.S\.|CONT'D)\)\s*$", re.IGNORECASE)
    for el_id, etype, content in el_rows:
        txt = str(content or "").strip()
        ext = ""
        if etype == "vo":
            ext = "V.O."
        elif etype == "os":
            ext = "O.S."
        m = ext_re.search(txt)
        if m:
            ext = m.group(1).upper()
            txt = ext_re.sub("", txt).strip()
        if etype in ("vo", "os") or ext:
            bind.execute(
                sa.text("UPDATE scene_elements SET element_type = 'character', extension = :ext, content = :c WHERE id = :eid"),
                {"ext": ext, "c": txt, "eid": el_id},
            )


def downgrade() -> None:
    op.drop_table("screenplay_snapshots")
    op.drop_column("scene_elements", "dual_group")
    op.drop_column("scene_elements", "extension")
    op.drop_column("scenes", "tiptap_json")
    op.drop_column("scenes", "scene_title")
