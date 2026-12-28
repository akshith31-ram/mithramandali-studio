from __future__ import annotations

import os
import sqlite3
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_beat_board.db"
        os.environ["MITHRAMANDALI_DB_URL"] = f"sqlite:///{db_file.as_posix()}"

        import importlib
        import app.config as cfg
        import app.database as db_mod
        import app.services.storage as storage_mod
        import app.main as main_mod

        cfg.PROJECTS_DIR = Path(tmpdir) / "projects"
        cfg.DATABASE_DIR = Path(tmpdir) / "database"
        cfg.APP_SETTINGS_PATH = cfg.DATABASE_DIR / "app_settings.json"
        importlib.reload(db_mod)
        importlib.reload(storage_mod)
        importlib.reload(main_mod)

        with TestClient(main_mod.app) as c:
            yield c
        db_mod.engine.dispose()


def test_alembic_upgrade_preserves_existing_beat_and_linked_scene():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        mig_db = Path(tmpdir) / "mig_beats.db"
        db_url = f"sqlite:///{mig_db.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = db_url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", db_url)

        try:
            command.upgrade(cfg, "g9d2e4f1b520")
            conn = sqlite3.connect(mig_db)
            try:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, slug, title, project_type, short_description, genre, language, status,
                        target_duration, creation_date, cover_image_path, is_archived,
                        last_opened_at, sync_version, created_at, updated_at
                    ) VALUES (
                        'proj-1', 'project_001_midnight-chai', 'Midnight Chai Short', 'Short film',
                        '', 'Comedy', 'Tenglish', 'Pre-Production', '10 min', '2026-01-01', '', 0,
                        '2026-01-01T00:00:00+00:00', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO acts (id, project_id, title, description, sort_order, sync_version, created_at, updated_at)
                    VALUES ('act-1', 'proj-1', 'Act 1', '', 0, 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')
                    """
                )
                conn.execute(
                    """
                    INSERT INTO beats (
                        id, project_id, act_id, sequence_id, title, description, characters_involved,
                        story_purpose, emotional_tone, conflict, important_visual, estimated_duration_sec,
                        notes, status, color, tags, sort_order, linked_scene_id, sync_version, created_at, updated_at
                    ) VALUES (
                        'beat-hostel-1', 'proj-1', 'act-1', NULL, 'Hostel Alarm Panic', 'Wakes up late',
                        'Raju', 'Hook', 'Panicked', '', '', 45, '', 'Planned', '#D1A75A', 'hostel,comedy',
                        0, 'scene-existing-1', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO plot_threads (id, project_id, title, thread_type, color, sort_order, notes, sync_version, created_at, updated_at)
                    VALUES ('th-1', 'proj-1', 'A-Plot', 'A-Plot', '#8F171B', 0, '', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')
                    """
                )
                conn.execute(
                    """
                    INSERT INTO plot_beats (
                        id, project_id, thread_id, column_key, sort_order, title, summary,
                        status, target_seconds, linked_scene_id, linked_character_ids_json, linked_location_id,
                        sync_version, created_at, updated_at
                    ) VALUES (
                        'pb-legacy-1', 'proj-1', 'th-1', 'Climax', 1, 'Legacy Plot Matrix Beat', 'From Tab G',
                        'planned', 60, NULL, '[]', NULL, 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.commit()
            finally:
                conn.close()

            command.upgrade(cfg, "head")

            conn2 = sqlite3.connect(mig_db)
            try:
                hostel_row = conn2.execute(
                    "SELECT id, title, linked_scene_id, tension_level, int_ext, time_of_day, tags_json FROM beats WHERE id='beat-hostel-1'"
                ).fetchone()
                legacy_pb_row = conn2.execute(
                    "SELECT id, title, beat_type, thread_id, estimated_duration_sec FROM beats WHERE id='pb-legacy-1'"
                ).fetchone()
                act_row = conn2.execute("SELECT target_pct FROM acts WHERE id='act-1'").fetchone()
            finally:
                conn2.close()

            assert hostel_row is not None
            assert hostel_row[1] == "Hostel Alarm Panic"
            assert hostel_row[2] == "scene-existing-1"
            assert hostel_row[3] == 5
            assert hostel_row[4] == "INT."
            assert hostel_row[5] == "DAY"
            assert "hostel" in hostel_row[6]

            assert legacy_pb_row is not None
            assert legacy_pb_row[1] == "Legacy Plot Matrix Beat"
            assert legacy_pb_row[2] == "climax"
            assert legacy_pb_row[3] == "th-1"
            assert legacy_pb_row[4] == 60
            assert act_row is not None and act_row[0] == 25.0
        finally:
            if prev_db_url is None:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)
            else:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url


def test_beat_board_unification_templates_convert_sync_ai_and_sheets(client: TestClient):
    proj_res = client.post(
        "/api/projects",
        json={"title": "Beat Pacing Test", "project_type": "Short film", "language": "Tenglish", "target_duration": "10 min"},
    )
    assert proj_res.status_code == 201
    pid = proj_res.json()["id"]

    # Seed Character + Location in Story Lab
    c_res = client.post(f"/api/projects/{pid}/characters", json={"name": "Raju", "role": "Lead"})
    assert c_res.status_code == 201
    char_id = c_res.json()["id"]

    w_res = client.post(f"/api/projects/{pid}/world", json={"item_type": "Location", "name": "Hostel Terrace"})
    assert w_res.status_code == 201
    loc_id = w_res.json()["id"]

    # Initial beat-board seeds Acts + Threads + target duration
    bb0 = client.get(f"/api/projects/{pid}/beat-board")
    assert bb0.status_code == 200
    bb0_data = bb0.json()
    assert len(bb0_data["acts"]) == 3
    assert len(bb0_data["threads"]) >= 2
    assert bb0_data["project_target_duration_sec"] == 600
    act1_id = bb0_data["acts"][0]["id"]
    act2_id = bb0_data["acts"][1]["id"]
    thread_id = bb0_data["threads"][0]["id"]

    # 1. Single source of truth: create beat from Story Lab Tab G -> shows in Beat Board
    pb_res = client.post(
        f"/api/story-lab/{pid}/plot-beats",
        json={
            "thread_id": thread_id,
            "column_key": "Hook",
            "title": "Tab G Chai Intro",
            "summary": "Raju searches for tea powder",
            "target_seconds": 35,
            "linked_character_ids_json": f'["{char_id}"]',
            "linked_location_id": loc_id,
        },
    )
    assert pb_res.status_code == 201
    pb_id = pb_res.json()["id"]

    # 2. Create beat directly via Beat Board -> shows in Story Lab plot-matrix
    b_res = client.post(
        f"/api/projects/{pid}/beats",
        json={
            "act_id": act2_id,
            "thread_id": thread_id,
            "beat_type": "midpoint",
            "title": "Terrace Confession",
            "description": "Raju admits he never studied",
            "characters_involved": "Raju",
            "tension_level": 8,
            "value_shift": "+ -> -",
            "int_ext": "EXT.",
            "time_of_day": "NIGHT",
            "location_id": loc_id,
            "location_label": "Hostel Terrace",
            "estimated_duration_sec": 55,
        },
    )
    assert b_res.status_code == 201
    b2_id = b_res.json()["id"]

    matrix = client.get(f"/api/story-lab/{pid}/plot-matrix").json()
    matrix_titles = {b["title"] for b in matrix["beats"]}
    assert {"Tab G Chai Intro", "Terrace Confession"}.issubset(matrix_titles)

    # 3. Apply template non-destructively (must preserve existing beats!)
    tpl_res = client.post(
        f"/api/beats/{pid}/apply-template",
        json={"template_key": "short_film_10m", "include_placeholders": True},
    )
    assert tpl_res.status_code == 200
    assert tpl_res.json()["ok"] is True
    bb_after_tpl = client.get(f"/api/projects/{pid}/beat-board").json()
    tpl_titles = {b["title"] for b in bb_after_tpl["beats"]}
    assert {"Tab G Chai Intro", "Terrace Confession"}.issubset(tpl_titles)

    # 4. Upgraded convert-to-scene builds INT./EXT. LOCATION - TIME slugline
    conv_res = client.post(f"/api/beats/{b2_id}/convert-to-scene")
    assert conv_res.status_code == 201
    scene_data = conv_res.json()
    assert scene_data["slugline"] == "EXT. HOSTEL TERRACE - NIGHT"
    scene2_id = scene_data["id"]

    # 5. Bulk convert converts remaining unlinked beats and skips already-linked b2_id
    bulk_res = client.post(f"/api/beats/{pid}/bulk-convert", json={})
    assert bulk_res.status_code == 200
    bulk_body = bulk_res.json()
    assert bulk_body["converted_count"] >= 1
    assert bulk_body["skipped_count"] >= 1

    # 6. Rearrange Beat Board -> detects scene_order_mismatch, enforces Locked guard on sync-scene-order
    reorder_res = client.post(
        f"/api/projects/{pid}/beats/reorder",
        json=[
            {"id": b2_id, "act_id": act1_id, "sort_order": 0},
            {"id": pb_id, "act_id": act2_id, "sort_order": 1},
        ],
    )
    assert reorder_res.status_code == 200

    bb_mismatch = client.get(f"/api/projects/{pid}/beat-board").json()
    assert bb_mismatch["scene_order_mismatch"] is True

    # Lock Scene 2 and verify confirmation guard triggers
    lock_res = client.patch(f"/api/scenes/{scene2_id}", json={"status": "Locked"})
    assert lock_res.status_code == 200

    sync_guard = client.post(f"/api/beats/{pid}/sync-scene-order", json={"confirm_locked": False})
    assert sync_guard.status_code == 200
    assert sync_guard.json()["requires_confirmation"] is True

    sync_ok = client.post(f"/api/beats/{pid}/sync-scene-order", json={"confirm_locked": True})
    assert sync_ok.status_code == 200
    assert sync_ok.json()["ok"] is True

    bb_synced = client.get(f"/api/projects/{pid}/beat-board").json()
    assert bb_synced["scene_order_mismatch"] is False

    # 7. AI Beat Coach returns graceful non-crashing response when no key is configured
    ai_res = client.post(
        f"/api/beats/{pid}/ai-suggest",
        json={"mode": "check_structure_gaps", "focus_act_id": act2_id},
    )
    assert ai_res.status_code == 200
    assert ai_res.json()["configured"] is False
    assert ai_res.json()["suggestions"] == []

    # 8. Google Sheets Beat Sheet sync handles offline state cleanly
    sh_res = client.post(f"/api/beats/{pid}/google-sheets/sync", json={"action": "push"})
    assert sh_res.status_code == 200
    assert sh_res.json()["offline"] is True
    assert sh_res.json()["connected"] is False
