from __future__ import annotations

import sqlite3
from pathlib import Path

import app.config as app_cfg


def _conn(db_path: Path | None = None) -> sqlite3.Connection:
    target = Path(db_path or app_cfg.DB_PATH)
    target.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(target), timeout=15)
    con.row_factory = sqlite3.Row
    return con


def ensure_dual_script_tables(db_path: Path | None = None) -> dict[str, str]:
    """
    Strictly additive table creation (CREATE TABLE IF NOT EXISTS).
    NEVER alters, drops, or rewrites any existing table.
    Because `beats` already exists for Beat Board, screenplay dual-script tables
    are named `script_beats` and `script_beat_shots`.
    """
    con = _conn(db_path)
    try:
        con.executescript(
            """
            CREATE TABLE IF NOT EXISTS script_beats (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                scene_id TEXT,
                part_id TEXT,
                position REAL NOT NULL,
                section TEXT,
                raw_text TEXT,
                visual TEXT,
                vo TEXT,
                sfx TEXT,
                transition TEXT,
                grade TEXT,
                speed TEXT,
                duration_ms INTEGER,
                anchor_ms INTEGER,
                hold_ok INTEGER DEFAULT 0,
                rev INTEGER DEFAULT 1,
                updated_at TEXT,
                deleted_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_script_beats_project_pos
                ON script_beats(project_id, position);

            CREATE TABLE IF NOT EXISTS script_beat_shots (
                beat_id TEXT NOT NULL,
                shot_id TEXT NOT NULL,
                PRIMARY KEY (beat_id, shot_id)
            );

            CREATE TABLE IF NOT EXISTS shot_capture (
                shot_id TEXT PRIMARY KEY,
                source TEXT,
                status TEXT,
                fps INTEGER,
                lighting TEXT,
                props TEXT,
                notes TEXT
            );

            CREATE TABLE IF NOT EXISTS script_outline_commits (
                request_id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                committed_count INTEGER DEFAULT 0,
                created_at TEXT
            );

            CREATE TABLE IF NOT EXISTS scene_fx_cues (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                scene_id TEXT NOT NULL,
                beat_id TEXT,
                position TEXT NOT NULL CHECK(position IN ('before', 'during', 'after')),
                category TEXT NOT NULL,
                label TEXT NOT NULL,
                notes TEXT DEFAULT '',
                is_applied INTEGER DEFAULT 0,
                sort_order INTEGER DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_scene_fx_cues_project_scene
                ON scene_fx_cues(project_id, scene_id, position, sort_order);

            CREATE TABLE IF NOT EXISTS calendar_notes (
                project_id TEXT NOT NULL,
                date_key TEXT NOT NULL,
                text TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT 'yellow',
                updated_at TEXT NOT NULL,
                PRIMARY KEY (project_id, date_key)
            );

            CREATE TABLE IF NOT EXISTS edit_markers (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                timecode_sec REAL NOT NULL,
                label TEXT NOT NULL,
                marker_type TEXT DEFAULT 'beat',
                color TEXT DEFAULT '#E11D2E',
                notes TEXT DEFAULT '',
                updated_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_edit_markers_project_tc
                ON edit_markers(project_id, timecode_sec);

            CREATE TABLE IF NOT EXISTS edit_timeline_clips (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                track TEXT NOT NULL DEFAULT 'V1',
                label TEXT NOT NULL,
                shot_code TEXT DEFAULT '',
                source_path TEXT DEFAULT '',
                media_type TEXT DEFAULT 'video',
                start_sec REAL NOT NULL DEFAULT 0.0,
                duration_sec REAL NOT NULL DEFAULT 2.0,
                trim_in_sec REAL DEFAULT 0.0,
                trim_out_sec REAL DEFAULT 0.0,
                speed REAL DEFAULT 1.0,
                fps_mode TEXT DEFAULT '24fps',
                tool_tag TEXT DEFAULT '',
                camera_spec TEXT DEFAULT '',
                fx_notes TEXT DEFAULT '',
                status TEXT DEFAULT 'planned',
                color TEXT DEFAULT '#C41E3A',
                order_index INTEGER DEFAULT 0,
                updated_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_edit_clips_project_track
                ON edit_timeline_clips(project_id, track, start_sec);

            CREATE TABLE IF NOT EXISTS edit_blueprint_items (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                section_type TEXT NOT NULL,
                title TEXT NOT NULL,
                category TEXT DEFAULT '',
                file_ref TEXT DEFAULT '',
                details TEXT DEFAULT '',
                is_done INTEGER DEFAULT 0,
                order_index INTEGER DEFAULT 0,
                updated_at TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_edit_blueprint_project_sec
                ON edit_blueprint_items(project_id, section_type, order_index);
            """
        )
        con.commit()
    finally:
        con.close()

    return {
        "beats_table": "script_beats",
        "beat_shots_table": "script_beat_shots",
        "capture_table": "shot_capture",
        "commits_table": "script_outline_commits",
        "fx_cues_table": "scene_fx_cues",
        "calendar_notes_table": "calendar_notes",
        "edit_markers_table": "edit_markers",
        "edit_timeline_clips_table": "edit_timeline_clips",
        "edit_blueprint_items_table": "edit_blueprint_items",
    }
