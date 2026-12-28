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
        db_file = Path(tmpdir) / "test_screenplay.db"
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


def test_alembic_upgrade_preserves_scene_1_and_adds_snapshots():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        mig_db = Path(tmpdir) / "mig_sp.db"
        db_url = f"sqlite:///{mig_db.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = db_url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", db_url)

        try:
            command.upgrade(cfg, "h1e3f5a2c630")
            conn = sqlite3.connect(mig_db)
            try:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, slug, title, project_type, short_description, genre, language, status,
                        target_duration, creation_date, cover_image_path, is_archived,
                        last_opened_at, sync_version, created_at, updated_at
                    ) VALUES (
                        'proj-sp-1', 'project_001_midnight-chai', 'Midnight Chai Short', 'Short film',
                        '', 'Comedy', 'Tenglish', 'Pre-Production', '10 min', '2026-01-01', '', 0,
                        '2026-01-01T00:00:00+00:00', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO acts (id, project_id, title, description, target_pct, color, sort_order, sync_version, created_at, updated_at)
                    VALUES ('act-sp-1', 'proj-sp-1', 'Act 1', '', 25.0, '#D1A75A', 0, 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00')
                    """
                )
                conn.execute(
                    """
                    INSERT INTO beats (
                        id, project_id, act_id, title, description, characters_involved,
                        story_purpose, emotional_tone, conflict, important_visual,
                        estimated_duration_sec, notes, status, color, tags, sort_order,
                        linked_scene_id, sync_version, created_at, updated_at
                    ) VALUES (
                        'beat-sp-1', 'proj-sp-1', 'act-sp-1', 'Hostel Alarm Panic', 'Alarm rings', '',
                        '', '', '', '', 45, '', 'Planned', '#D1A75A', '', 0,
                        'scene-sp-1', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO scenes (
                        id, project_id, scene_number, slugline, int_ext, location_text, time_of_day,
                        act_label, sequence_label, chapter_label, description, notes, status,
                        estimated_duration_sec, tags, sort_order, beat_id, sync_version, created_at, updated_at
                    ) VALUES (
                        'scene-sp-1', 'proj-sp-1', 1, 'INT. HOSTEL ROOM - DAY', 'INT.', 'HOSTEL ROOM', 'DAY',
                        'Act 1', '', '', '', '', 'Draft', 45, '', 0, 'beat-sp-1', 1,
                        '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO scene_elements (
                        id, scene_id, element_type, content, sort_order, sync_version, created_at, updated_at
                    ) VALUES (
                        'el-vo-1', 'scene-sp-1', 'vo', 'RAM (V.O.)', 0, 1,
                        '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.commit()
            finally:
                conn.close()

            command.upgrade(cfg, "head")

            conn2 = sqlite3.connect(mig_db)
            try:
                sc_row = conn2.execute(
                    "SELECT id, slugline, scene_title FROM scenes WHERE id='scene-sp-1'"
                ).fetchone()
                el_row = conn2.execute(
                    "SELECT element_type, content, extension FROM scene_elements WHERE id='el-vo-1'"
                ).fetchone()
                tables = {
                    r[0]
                    for r in conn2.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    ).fetchall()
                }
            finally:
                conn2.close()

            assert sc_row is not None
            assert sc_row[1] == "INT. HOSTEL ROOM - DAY"
            assert sc_row[2] == "Hostel Alarm Panic"
            assert el_row == ("character", "RAM", "V.O.")
            assert "screenplay_snapshots" in tables
        finally:
            if prev_db_url is None:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)
            else:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url


def test_screenplay_extensions_fdx_dual_runtime_character_tracking_rename_snapshots_ai_and_telugu_print(
    client: TestClient,
):
    proj_res = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Screenplay", "project_type": "Short film", "language": "Tenglish"},
    )
    assert proj_res.status_code == 201
    pid = proj_res.json()["id"]

    # Story Lab Character: Raju
    c_res = client.post(f"/api/projects/{pid}/characters", json={"name": "Raju", "role": "Lead"})
    assert c_res.status_code == 201

    # Beat without custom location -> converting must NOT leak beat title into location slugline
    bb = client.get(f"/api/projects/{pid}/beat-board").json()
    act1_id = bb["acts"][0]["id"]
    beat_res = client.post(
        f"/api/projects/{pid}/beats",
        json={
            "act_id": act1_id,
            "title": "Hostel Alarm Panic",
            "description": "Alarm blasts across hostel",
            "estimated_duration_sec": 45,
        },
    )
    assert beat_res.status_code == 201
    beat_id = beat_res.json()["id"]

    conv = client.post(f"/api/beats/{beat_id}/convert-to-scene")
    assert conv.status_code == 201
    scene = conv.json()
    sid = scene["id"]
    assert scene["scene_title"] == "Hostel Alarm Panic"
    assert scene["slugline"] == "INT. LOCATION - DAY"

    # Write short mixed Tenglish + Telugu Unicode scene (~18 words) with V.O. extension & studio cue
    els_res = client.put(
        f"/api/scenes/{sid}/elements",
        json=[
            {"element_type": "action", "content": "Raju bolts upright staring at his silent phone [[SHOT:1A|Close-up]]."},
            {"element_type": "character", "content": "RAM", "extension": "V.O."},
            {"element_type": "dialogue", "content": "Ippudu em cheyyali? ఎగ్జామ్ టైమ్ అయింది!"},
        ],
    )
    assert els_res.status_code == 200
    sc_updated = els_res.json()
    assert sc_updated["beat_target_seconds"] == 45
    assert 4 <= sc_updated["script_pace_seconds"] <= 18
    assert sc_updated["elements"][1]["element_type"] == "character"
    assert sc_updated["elements"][1]["extension"] == "V.O."

    # Unified Character Tracking flags RAM unlinked beside Raju
    summary = client.get(f"/api/projects/{pid}/screenplay/characters-summary").json()
    by_name = {r["name"]: r for r in summary}
    assert by_name["RAM"]["cue_count"] == 1
    assert by_name["RAM"]["status"] == "unlinked"
    assert by_name["RAJU"]["cue_count"] == 0
    assert by_name["RAJU"]["status"] == "story_lab_only"

    # Fountain + Final Draft (.fdx) export round-trip with extension & studio cue strip
    fountain_res = client.get(f"/api/projects/{pid}/screenplay/export?format=fountain")
    assert fountain_res.status_code == 200
    assert "RAM (V.O.)" in fountain_res.text

    fdx_res = client.get(f"/api/projects/{pid}/screenplay/export?format=fdx&include_studio_cues=false")
    assert fdx_res.status_code == 200
    assert "<FinalDraft" in fdx_res.text
    assert "RAM (V.O.)" in fdx_res.text
    assert "[[SHOT:" not in fdx_res.text

    # Telugu-safe Print HTML retains intact UTF-8 Telugu + Noto Sans Telugu CSS
    print_res = client.get(f"/api/projects/{pid}/screenplay/print")
    assert print_res.status_code == 200
    assert "Noto Sans Telugu" in print_res.text
    assert "ఎగ్జామ్ టైమ్ అయింది!" in print_res.text

    # Safe Character Rename (dry_run -> execute with auto-snapshot -> restore rollback)
    dry = client.post(
        f"/api/screenplay/{pid}/rename-character",
        json={"old_name": "RAM", "new_name": "RAJU", "dry_run": True},
    )
    assert dry.status_code == 200
    assert dry.json()["cue_matches"] == 1

    ren = client.post(
        f"/api/screenplay/{pid}/rename-character",
        json={"old_name": "RAM", "new_name": "RAJU", "dry_run": False},
    )
    assert ren.status_code == 200
    snap_id = ren.json()["snapshot_id"]
    assert snap_id is not None

    summary_after = {r["name"]: r for r in client.get(f"/api/projects/{pid}/screenplay/characters-summary").json()}
    assert summary_after["RAJU"]["cue_count"] == 1
    assert summary_after["RAJU"]["status"] == "linked"

    # Snapshot restore brings back RAM
    rest = client.post(f"/api/screenplay/snapshots/{snap_id}/restore")
    assert rest.status_code == 200
    sc_restored = client.get(f"/api/projects/{pid}/scenes").json()[0]
    assert sc_restored["elements"][1]["content"] == "RAM"
    assert sc_restored["elements"][1]["extension"] == "V.O."

    # Spawn shot from selection
    sh_res = client.post(
        f"/api/screenplay/{pid}/spawn-shot",
        json={"scene_id": sid, "selected_text": "Raju bolts upright staring at his phone"},
    )
    assert sh_res.status_code == 201
    assert sh_res.json()["shot_number"] == "1A"

    # AI Rewrite non-crashing offline contract
    ai_res = client.post(
        f"/api/screenplay/{pid}/ai-rewrite",
        json={"scene_id": sid, "selected_text": "Ippudu em cheyyali?", "mode": "punch_up_tenglish"},
    )
    assert ai_res.status_code == 200
    assert ai_res.json()["configured"] is False
