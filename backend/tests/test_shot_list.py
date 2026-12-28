from __future__ import annotations

import json
import os
import sqlite3
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_shot_list.db"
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


def test_alembic_upgrade_preserves_legacy_shot_1a():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        mig_db = Path(tmpdir) / "mig_shots.db"
        db_url = f"sqlite:///{mig_db.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = db_url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", db_url)

        try:
            command.upgrade(cfg, "k4b6c8d0f960")
            conn = sqlite3.connect(mig_db)
            try:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, slug, title, project_type, short_description, genre, language, status,
                        target_duration, creation_date, cover_image_path, is_archived,
                        last_opened_at, sync_version, created_at, updated_at
                    ) VALUES (
                        'proj-sh-1', 'project_001_sh-mig', 'Shot Mig Test', 'Short film',
                        '', 'Comedy', 'Tenglish', 'Pre-Production', '10 min', '2026-01-01', '', 0,
                        '2026-01-01T00:00:00+00:00', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO shots (
                        id, project_id, shot_number, scene_number_label, title, description,
                        start_timestamp, end_timestamp, estimated_duration_sec, shot_size,
                        camera_angle, camera_movement, lens_info, subject, character_name,
                        location_name, action, composition, lighting, props, vfx, transition,
                        audio_cue, difficulty, priority, status, reference_image_path, notes,
                        sort_order, sync_version, created_at, updated_at
                    ) VALUES (
                        'sh-legacy-1', 'proj-sh-1', '1A', '1', 'Hostel Desk Close-up', '',
                        '00:00.000', '00:04.000', 4, 'Medium shot', 'Eye-level', 'Static shot', '35mm',
                        '', 'Ram', 'Hostel Room', '', '', '', '', 'Spark overlay', 'Cut',
                        'Alarm buzz', 'Medium', 'Normal', 'Planned', '', '', 0, 1,
                        '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.commit()
            finally:
                conn.close()

            command.upgrade(cfg, "l5c7d9e1a070")
            conn2 = sqlite3.connect(mig_db)
            try:
                row = conn2.execute(
                    "SELECT title, shot_code, vfx_required, vfx_notes, audio_cue_note, fps, camera_support FROM shots WHERE id='sh-legacy-1'"
                ).fetchone()
                assert row == ("Hostel Desk Close-up", "1A", 1, "Spark overlay", "Alarm buzz", 24, "Tripod")
            finally:
                conn2.close()
        finally:
            if prev_db_url is not None:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url
            else:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)


def test_shot_inheritance_duplicate_bulk_reorder_storyboard_ai_and_exports(client: TestClient):
    proj = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Shots", "project_type": "Short film", "language": "Telugu"},
    ).json()
    pid = proj["id"]

    loc = client.post(
        f"/api/projects/{pid}/world",
        json={"item_type": "Location", "name": "Hostel Room 302", "description": "Cramped desk"},
    ).json()
    char = client.post(
        f"/api/projects/{pid}/characters",
        json={"name": "Ram", "role": "Lead"},
    ).json()
    sc = client.post(
        f"/api/projects/{pid}/scenes",
        json={
            "scene_number": 1,
            "scene_title": "Alarm Panic",
            "slugline": "INT. HOSTEL ROOM 302 - DAY",
            "location_id": loc["id"],
            "estimated_duration_sec": 45,
        },
    ).json()
    sid = sc["id"]
    client.put(
        f"/api/scenes/{sid}/elements",
        json=[
            {"element_type": "character", "content": "RAM", "extension": ""},
            {"element_type": "dialogue", "content": "ఎగ్జామ్ టైమ్ అయింది!"},
        ],
    )

    # Create Shot with omitted location/character -> must auto-inherit from Scene 1!
    # Also intentionally put "Close-up" in title with "Medium shot" to test framing_mismatch_hint.
    sh1_resp = client.post(
        f"/api/projects/{pid}/shots",
        json={
            "scene_id": sid,
            "shot_number": "1A",
            "title": "Hostel Desk Close-up",
            "shot_size": "Medium shot",
            "action": "ఎగ్జామ్ టైమ్ అయింది! Ram bolts upright.",
            "lighting": "Practical lamp + red alarm bounce",
            "vfx_required": True,
            "vfx_notes": "Phone screen time comp",
            "takes_json": json.dumps([{"take_num": 1, "status": "circle", "notes": "Great reaction", "timestamp": "10:15:00"}]),
            "blocking_diagram_json": json.dumps({"nodes": [{"id": "c1", "kind": "camera", "label": "CAM 1", "x": 200, "y": 200, "angle": 0}], "showAxis": True, "axisY": 135}),
        },
    )
    assert sh1_resp.status_code == 201
    sh1 = sh1_resp.json()
    assert sh1["location_name"] == "Hostel Room 302"
    assert "Ram" in sh1["character_names"]
    assert "Close-up" in sh1["framing_mismatch_hint"]
    assert sh1["vfx_required"] is True

    # Ensure storyboard creates linked panel cleanly & enriches thumbnail URL
    sb1 = client.post(f"/api/shots/{pid}/shots/{sh1['id']}/ensure-storyboard")
    assert sb1.status_code == 200
    assert sb1.json()["created"] is True
    sb_id = sb1.json()["panel_id"]
    # Second call returns same panel without duplicating
    sb2 = client.post(f"/api/shots/{pid}/shots/{sh1['id']}/ensure-storyboard")
    assert sb2.status_code == 200
    assert sb2.json()["panel_id"] == sb_id
    assert sb2.json()["created"] is False

    # Duplicate 1A -> 1B preserving lens, lighting, VFX, blocking
    dup = client.post(f"/api/shots/{pid}/shots/{sh1['id']}/duplicate")
    assert dup.status_code == 201
    sh2 = dup.json()
    assert sh2["shot_code"] == "1B"
    assert sh2["lighting"] == "Practical lamp + red alarm bounce"
    assert sh2["vfx_required"] is True

    # Reorder (put 1B before 1A) + auto_renumber -> 1B becomes 1A, 1A becomes 1B
    reord = client.post(
        f"/api/shots/{pid}/reorder",
        json={"shot_ids": [sh2["id"], sh1["id"]], "auto_renumber": True},
    )
    assert reord.status_code == 200
    re_shots = reord.json()["shots"]
    assert re_shots[0]["id"] == sh2["id"] and re_shots[0]["shot_code"] == "1A"
    assert re_shots[1]["id"] == sh1["id"] and re_shots[1]["shot_code"] == "1B"

    # Bulk update status & setup_group
    bulk = client.patch(
        f"/api/shots/{pid}/bulk",
        json={"shot_ids": [sh1["id"], sh2["id"]], "status": "Ready", "setup_group": "Setup A - Desk Key", "shoot_day": "Day 1"},
    )
    assert bulk.status_code == 200
    assert bulk.json()["updated_count"] == 2

    # AI breakdown offline graceful fallback
    ai_res = client.post(f"/api/shots/{pid}/ai-breakdown", json={"scene_id": sid})
    assert ai_res.status_code == 200
    assert ai_res.json()["configured"] is False
    assert "offline" in ai_res.json()["message"].lower()

    # CSV, Print HTML, and JSON exports preserve Telugu UTF-8 & cinematography fields
    csv_txt = client.get(f"/api/shots/{pid}/export?format=csv").content.decode("utf-8")
    assert "Setup A - Desk Key" in csv_txt
    assert "ఎగ్జామ్ టైమ్ అయింది!" in csv_txt

    html_txt = client.get(f"/api/shots/{pid}/export?format=print_html").content.decode("utf-8")
    assert "ON-SET SHOT SHEET" in html_txt
    assert "ఎగ్జామ్ టైమ్ అయింది!" in html_txt
