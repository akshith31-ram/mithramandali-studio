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
        db_file = Path(tmpdir) / "test_prod_mgr.db"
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


def test_alembic_n7e9f1a3c290_preserves_existing_tasks_and_adds_shoot_blocks():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "legacy_pm.db"
        url = f"sqlite:///{db_file.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", url)

        command.upgrade(cfg, "m6d8e0f2b180")

        conn = sqlite3.connect(str(db_file))
        conn.execute(
            "INSERT INTO projects (id, slug, title, project_type, short_description, genre, language, status, target_duration, creation_date, cover_image_path, is_archived, last_opened_at, created_at, updated_at, sync_version) "
            "VALUES ('p1', 'project_001_chai', 'Midnight Chai Short', 'Short film', '', '', 'Tenglish', 'Concept', '10 min', '2026-12-20', '', 0, '2026-12-20', '2026-12-20', '2026-12-20', 1)"
        )
        conn.execute(
            "INSERT INTO production_tasks (id, project_id, title, description, department, priority, status, start_date, due_date, assignee_name, notes, sort_order, created_at, updated_at, sync_version) "
            "VALUES ('t1', 'p1', 'Scout hostel corridor', 'Check lighting', 'Direction', 'High', 'Not started', '', '', 'Creator', '', 0, '2026-12-20', '2026-12-20', 1)"
        )
        conn.execute(
            "INSERT INTO production_tasks (id, project_id, title, description, department, priority, status, start_date, due_date, assignee_name, notes, sort_order, created_at, updated_at, sync_version) "
            "VALUES ('t2', 'p1', 'Test Kettle Foley', 'Record steam hiss', 'Sound', 'Medium', 'Not started', '', '', 'Creator', '', 1, '2026-12-20', '2026-12-20', 1)"
        )
        conn.commit()
        conn.close()

        command.upgrade(cfg, "head")

        conn = sqlite3.connect(str(db_file))
        rows = conn.execute(
            "SELECT id, title, department, currency, checklist_json FROM production_tasks ORDER BY sort_order"
        ).fetchall()
        has_shoot_blocks = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='shoot_blocks'"
        ).fetchone()
        conn.close()
        assert len(rows) == 2
        assert rows[0] == ("t1", "Scout hostel corridor", "Direction", "INR", "[]")
        assert rows[1] == ("t2", "Test Kettle Foley", "Sound", "INR", "[]")
        assert has_shoot_blocks is not None

    if prev_db_url is not None:
        os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url


def test_production_reorder_bulk_packs_gaps_shoot_blocks_telemetry_and_exports(client: TestClient):
    proj = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Ops", "project_type": "Short film", "language": "Tenglish"},
    ).json()
    pid = proj["id"]

    # Seed Scene, VFX Shot, and World Location for Gap Scan
    sc = client.post(
        f"/api/projects/{pid}/scenes",
        json={"scene_number": 1, "slugline": "INT. HOSTEL CORRIDOR - NIGHT", "scene_title": "Corridor Dash"},
    ).json()
    sh = client.post(
        f"/api/projects/{pid}/shots",
        json={"scene_id": sc["id"], "shot_number": "1A", "title": "Alarm Glow", "vfx_required": True, "vfx_notes": "Phone glow"},
    ).json()
    client.post(
        f"/api/projects/{pid}/world",
        json={"item_type": "Location", "name": "Hostel Terrace", "description": "Windy night view"},
    ).raise_for_status()

    # Create two starter tasks matching Midnight Chai Short
    t1 = client.post(
        f"/api/projects/{pid}/tasks",
        json={
            "title": "Scout hostel corridor",
            "department": "Direction",
            "priority": "High",
            "due_date": "2020-01-01",  # intentionally overdue for telemetry test
            "is_gear_or_prop": False,
            "estimated_cost": 500.0,
            "checklist_json": json.dumps([{"id": "c1", "text": "Measure corridor", "done": True}, {"id": "c2", "text": "Check outlets", "done": False}]),
        },
    ).json()
    t2 = client.post(
        f"/api/projects/{pid}/tasks",
        json={
            "title": "Test Kettle Foley",
            "department": "Sound",
            "priority": "Medium",
            "due_date": "2026-12-28",
            "is_gear_or_prop": True,
            "estimated_cost": 300.0,
            "actual_cost": 250.0,
        },
    ).json()

    # Reorder & move Test Kettle Foley to In progress
    reord = client.post(
        f"/api/production/{pid}/tasks/reorder",
        json={"task_ids": [t2["id"], t1["id"]], "moved_task_id": t2["id"], "status": "in_progress"},
    )
    assert reord.status_code == 200
    re_tasks = reord.json()["tasks"]
    assert re_tasks[0]["id"] == t2["id"]
    assert re_tasks[0]["status"] == "In progress"

    # Bulk update t1 & t2 priority to Urgent
    bulk = client.patch(
        f"/api/production/{pid}/tasks/bulk",
        json={"task_ids": [t1["id"], t2["id"]], "priority": "urgent"},
    )
    assert bulk.status_code == 200
    assert bulk.json()["updated_count"] == 2
    assert all(x["priority"] == "Urgent" for x in bulk.json()["tasks"][:2])

    # Apply checklist pack idempotently
    pack1 = client.post(f"/api/production/{pid}/apply-checklist-pack", json={"pack_key": "sound_foley_pack"}).json()
    assert pack1["created_count"] == 3
    pack2 = client.post(f"/api/production/{pid}/apply-checklist-pack", json={"pack_key": "sound_foley_pack"}).json()
    assert pack2["created_count"] == 0
    assert pack2["skipped_count"] == 3

    # Slate Gap Scan finds missing Scene, VFX Shot, Storyboard, and Terrace gaps
    gaps = client.get(f"/api/production/{pid}/scan-slate-gaps").json()["suggestions"]
    assert len(gaps) >= 3
    ins = client.post(f"/api/production/{pid}/scan-slate-gaps", json={"items": gaps[:2]}).json()
    assert ins["created_count"] == 2

    # Shoot Block CRUD
    sb = client.post(
        f"/api/production/{pid}/shoot-blocks",
        json={
            "title": "Shoot Day 1 — హాస్టల్ కారిడార్",
            "shoot_date": "2026-12-26",
            "call_time": "07:30",
            "wrap_time": "17:30",
            "location_label": "Hostel Corridor 2F",
            "linked_scene_ids_json": json.dumps([sc["id"]]),
            "linked_shot_ids_json": json.dumps([sh["id"]]),
            "crew_notes": "చాయ్ కెటిల్ ప్రాప్ రెడీగా ఉంచండి!",
            "weather_or_backup_plan": "Move inside Room 302",
        },
    )
    assert sb.status_code == 201
    sb_id = sb.json()["id"]

    sb_upd = client.patch(
        f"/api/production/{pid}/shoot-blocks/{sb_id}",
        json={"shoot_date": "2026-12-27", "wrap_time": "18:30"},
    )
    assert sb_upd.status_code == 200
    assert sb_upd.json()["shoot_date"] == "2026-12-27"

    # Telemetry reflects overdue task, checklists, budget INR, shoot coverage
    tel = client.get(f"/api/production/{pid}/telemetry").json()
    assert tel["overdue_count"] >= 1
    assert tel["checklist_total"] >= 2
    assert tel["budget_estimated_inr"] >= 800.0
    assert tel["budget_actual_inr"] >= 250.0
    assert tel["shoot_blocks_count"] == 1
    assert tel["scheduled_shots_count"] == 1

    # Exports: .ics, .csv, call_sheet_html (Telugu UTF-8)
    ics = client.get(f"/api/production/{pid}/export?format=ics")
    assert ics.status_code == 200
    assert "BEGIN:VCALENDAR" in ics.text
    assert "BEGIN:VEVENT" in ics.text
    assert "[SHOOT] Shoot Day 1" in ics.text

    csv_res = client.get(f"/api/production/{pid}/export?format=csv")
    assert csv_res.status_code == 200
    assert "Scout hostel corridor" in csv_res.text

    html_res = client.get(f"/api/production/{pid}/export?format=call_sheet_html&shoot_block_id={sb_id}")
    assert html_res.status_code == 200
    assert "Noto Sans Telugu" in html_res.text
    assert "చాయ్ కెటిల్ ప్రాప్ రెడీగా ఉంచండి!" in html_res.text
    assert "Alarm Glow" in html_res.text
