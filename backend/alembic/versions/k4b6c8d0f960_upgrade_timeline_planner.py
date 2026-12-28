"""upgrade timeline planner with sequences, markers, lane mixer, and linked clip metadata

Revision ID: k4b6c8d0f960
Revises: j3a5b7c9e850
Create Date: 2026-12-18 19:00:00.000000
"""
from __future__ import annotations

import re
import uuid

from alembic import op
import sqlalchemy as sa


revision = "k4b6c8d0f960"
down_revision = "j3a5b7c9e850"
branch_labels = None
depends_on = None


def _infer_track_kind(track_type: str, name: str) -> str:
    raw = f"{track_type} {name}".lower()
    if "dialogue" in raw or raw.startswith("vo"):
        return "dialogue"
    if "audio" in raw or "bgm" in raw or "sfx" in raw:
        return "audio"
    if "shot" in raw:
        return "shot"
    if "visual" in raw or "vfx" in raw or "board" in raw:
        return "visual_fx"
    if "note" in raw:
        return "notes"
    return "scene"


def _parse_target_sec(raw: str | None) -> int:
    if not raw:
        return 600
    m = re.search(r"(\d+)", raw)
    if not m:
        return 600
    val = int(m.group(1))
    if "sec" in raw.lower():
        return max(15, val)
    return max(30, val * 60)


def upgrade() -> None:
    op.create_table(
        "timeline_sequences",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("name", sa.String(160), nullable=False, server_default="Rough Cut v1"),
        sa.Column("fps", sa.Float(), nullable=False, server_default="24.0"),
        sa.Column("target_duration_sec", sa.Integer(), nullable=False, server_default="600"),
        sa.Column("overlap_mode", sa.String(20), nullable=False, server_default="push"),
        sa.Column("snap_enabled", sa.Boolean(), nullable=False, server_default=sa.text("1")),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("1")),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
    )

    op.create_table(
        "timeline_markers",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("sequence_id", sa.String(36), sa.ForeignKey("timeline_sequences.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("timestamp_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("label", sa.String(160), nullable=False, server_default="Marker"),
        sa.Column("color", sa.String(24), nullable=False, server_default="#D1A75A"),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
    )

    op.add_column("timeline_tracks", sa.Column("sequence_id", sa.String(36), nullable=True))
    op.add_column("timeline_tracks", sa.Column("key", sa.String(60), nullable=False, server_default=""))
    op.add_column("timeline_tracks", sa.Column("track_kind", sa.String(40), nullable=False, server_default="scene"))
    op.add_column("timeline_tracks", sa.Column("is_muted", sa.Boolean(), nullable=False, server_default=sa.text("0")))
    op.add_column("timeline_tracks", sa.Column("is_solo", sa.Boolean(), nullable=False, server_default=sa.text("0")))
    op.add_column("timeline_tracks", sa.Column("is_hidden", sa.Boolean(), nullable=False, server_default=sa.text("0")))
    op.add_column("timeline_tracks", sa.Column("volume", sa.Float(), nullable=False, server_default="1.0"))
    op.create_index("ix_timeline_tracks_sequence_id", "timeline_tracks", ["sequence_id"])

    op.add_column("timeline_elements", sa.Column("sequence_id", sa.String(36), nullable=True))
    op.add_column("timeline_elements", sa.Column("source_in_ms", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("timeline_elements", sa.Column("source_out_ms", sa.Integer(), nullable=True))
    op.add_column("timeline_elements", sa.Column("linked_entity_type", sa.String(40), nullable=True))
    op.add_column("timeline_elements", sa.Column("linked_entity_id", sa.String(36), nullable=True))
    op.add_column("timeline_elements", sa.Column("source_snapshot_duration_ms", sa.Integer(), nullable=True))
    op.add_column("timeline_elements", sa.Column("opacity", sa.Float(), nullable=False, server_default="1.0"))
    op.add_column("timeline_elements", sa.Column("gain", sa.Float(), nullable=False, server_default="1.0"))
    op.add_column("timeline_elements", sa.Column("locked", sa.Boolean(), nullable=False, server_default=sa.text("0")))
    op.create_index("ix_timeline_elements_sequence_id", "timeline_elements", ["sequence_id"])

    # Migrate existing projects, tracks, and elements cleanly into a default "Rough Cut v1" sequence
    conn = op.get_bind()
    proj_rows = conn.execute(sa.text("SELECT id, target_duration FROM projects")).fetchall()
    seq_by_proj: dict[str, str] = {}
    for pid, target_dur in proj_rows:
        seq_id = str(uuid.uuid4())
        seq_by_proj[pid] = seq_id
        conn.execute(
            sa.text(
                "INSERT INTO timeline_sequences (id, project_id, name, fps, target_duration_sec, overlap_mode, snap_enabled, is_active, sync_version) "
                "VALUES (:id, :pid, 'Rough Cut v1', 24.0, :tsec, 'push', 1, 1, 1)"
            ),
            {"id": seq_id, "pid": pid, "tsec": _parse_target_sec(target_dur)},
        )

    track_rows = conn.execute(
        sa.text("SELECT id, project_id, name, track_type FROM timeline_tracks")
    ).fetchall()
    for tid, pid, name, track_type in track_rows:
        seq_id = seq_by_proj.get(pid)
        kind = _infer_track_kind(track_type or "", name or "")
        key = re.sub(r"[^a-z0-9]+", "_", (name or kind).lower()).strip("_") or kind
        conn.execute(
            sa.text(
                "UPDATE timeline_tracks SET sequence_id = :seq_id, key = :key, track_kind = :kind WHERE id = :tid"
            ),
            {"seq_id": seq_id, "key": key, "kind": kind, "tid": tid},
        )

    el_rows = conn.execute(
        sa.text(
            "SELECT id, project_id, start_ms, end_ms, scene_id, shot_id, audio_section_id, audio_marker_id FROM timeline_elements"
        )
    ).fetchall()
    for eid, pid, start_ms, end_ms, scene_id, shot_id, sec_id, mk_id in el_rows:
        seq_id = seq_by_proj.get(pid)
        ltype = None
        lid = None
        if shot_id:
            ltype, lid = "shot", shot_id
        elif scene_id:
            ltype, lid = "scene", scene_id
        elif sec_id:
            ltype, lid = "audio_section", sec_id
        elif mk_id:
            ltype, lid = "audio_marker", mk_id
        dur = max(100, (end_ms or 5000) - (start_ms or 0))
        conn.execute(
            sa.text(
                "UPDATE timeline_elements SET sequence_id = :seq_id, source_out_ms = :dur, "
                "linked_entity_type = :ltype, linked_entity_id = :lid WHERE id = :eid"
            ),
            {"seq_id": seq_id, "dur": dur, "ltype": ltype, "lid": lid, "eid": eid},
        )


def downgrade() -> None:
    op.drop_index("ix_timeline_elements_sequence_id", table_name="timeline_elements")
    op.drop_column("timeline_elements", "locked")
    op.drop_column("timeline_elements", "gain")
    op.drop_column("timeline_elements", "opacity")
    op.drop_column("timeline_elements", "source_snapshot_duration_ms")
    op.drop_column("timeline_elements", "linked_entity_id")
    op.drop_column("timeline_elements", "linked_entity_type")
    op.drop_column("timeline_elements", "source_out_ms")
    op.drop_column("timeline_elements", "source_in_ms")
    op.drop_column("timeline_elements", "sequence_id")

    op.drop_index("ix_timeline_tracks_sequence_id", table_name="timeline_tracks")
    op.drop_column("timeline_tracks", "volume")
    op.drop_column("timeline_tracks", "is_hidden")
    op.drop_column("timeline_tracks", "is_solo")
    op.drop_column("timeline_tracks", "is_muted")
    op.drop_column("timeline_tracks", "track_kind")
    op.drop_column("timeline_tracks", "key")
    op.drop_column("timeline_tracks", "sequence_id")

    op.drop_table("timeline_markers")
    op.drop_table("timeline_sequences")
