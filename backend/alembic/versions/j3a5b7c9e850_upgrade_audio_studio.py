"""upgrade audio studio with track analysis metadata, spotting locks, and marker ranges

Revision ID: j3a5b7c9e850
Revises: i2f4a6b8d740
Create Date: 2026-12-18 17:30:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "j3a5b7c9e850"
down_revision = "i2f4a6b8d740"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("audio_tracks", sa.Column("role", sa.String(40), nullable=False, server_default="bgm_score"))
    op.add_column("audio_tracks", sa.Column("scene_id", sa.String(36), nullable=True))
    op.add_column("audio_tracks", sa.Column("sample_rate", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("audio_tracks", sa.Column("channels", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("audio_tracks", sa.Column("codec", sa.String(40), nullable=False, server_default=""))
    op.add_column("audio_tracks", sa.Column("file_size_bytes", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("audio_tracks", sa.Column("bpm", sa.Float(), nullable=True))
    op.add_column("audio_tracks", sa.Column("lufs_integrated", sa.Float(), nullable=True))
    op.add_column("audio_tracks", sa.Column("true_peak_db", sa.Float(), nullable=True))
    op.add_column("audio_tracks", sa.Column("peaks_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("audio_tracks", sa.Column("beats_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("audio_tracks", sa.Column("onsets_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("audio_tracks", sa.Column("silences_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("audio_tracks", sa.Column("transcript_json", sa.Text(), nullable=False, server_default="[]"))
    op.add_column("audio_tracks", sa.Column("source_type", sa.String(30), nullable=False, server_default="upload"))

    op.add_column("audio_markers", sa.Column("kind", sa.String(20), nullable=False, server_default="marker"))
    op.add_column("audio_markers", sa.Column("end_ms", sa.Integer(), nullable=True))
    op.add_column("audio_markers", sa.Column("linked_line_ref", sa.String(120), nullable=True))
    op.add_column("audio_markers", sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"))

    op.create_table(
        "screenplay_audio_locks",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("track_id", sa.String(36), sa.ForeignKey("audio_tracks.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("scene_id", sa.String(36), sa.ForeignKey("scenes.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("line_ref", sa.String(120), nullable=False, index=True),
        sa.Column("character_name", sa.String(120), nullable=False, server_default=""),
        sa.Column("line_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("start_sec", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("end_sec", sa.Float(), nullable=False, server_default="0.0"),
        sa.Column("marker_id", sa.String(36), nullable=True),
        sa.Column("sync_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP")),
    )


def downgrade() -> None:
    op.drop_table("screenplay_audio_locks")
    op.drop_column("audio_markers", "sort_order")
    op.drop_column("audio_markers", "linked_line_ref")
    op.drop_column("audio_markers", "end_ms")
    op.drop_column("audio_markers", "kind")
    op.drop_column("audio_tracks", "source_type")
    op.drop_column("audio_tracks", "transcript_json")
    op.drop_column("audio_tracks", "silences_json")
    op.drop_column("audio_tracks", "onsets_json")
    op.drop_column("audio_tracks", "beats_json")
    op.drop_column("audio_tracks", "peaks_json")
    op.drop_column("audio_tracks", "true_peak_db")
    op.drop_column("audio_tracks", "lufs_integrated")
    op.drop_column("audio_tracks", "bpm")
    op.drop_column("audio_tracks", "file_size_bytes")
    op.drop_column("audio_tracks", "codec")
    op.drop_column("audio_tracks", "channels")
    op.drop_column("audio_tracks", "sample_rate")
    op.drop_column("audio_tracks", "scene_id")
    op.drop_column("audio_tracks", "role")
