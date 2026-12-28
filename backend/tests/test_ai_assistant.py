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
        db_file = Path(tmpdir) / "test_ai_copilot.db"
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


def test_ai_copilot_migration_preserves_legacy_suggestions():
    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "migrate_ai.db"
        url = f"sqlite:///{db_file.as_posix()}"

        from alembic import command
        from alembic.config import Config

        alembic_cfg = Config(str(ini_path))
        alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        alembic_cfg.set_main_option("sqlalchemy.url", url)
        os.environ["MITHRAMANDALI_DB_URL"] = url
        try:
            command.upgrade(alembic_cfg, "o8f0a2b4d310")

            conn = sqlite3.connect(db_file)
            conn.execute(
                "INSERT INTO projects (id, slug, title, project_type, short_description, genre, language, status, target_duration, creation_date, cover_image_path, is_archived, last_opened_at, created_at, updated_at, sync_version) "
                "VALUES ('proj-legacy', 'legacy-tea', 'Legacy Tea', 'Short film', '', 'Comedy', 'Tenglish', 'Pre-production', '8 min', '2026-12-20', '', 0, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', 1)"
            )
            conn.execute(
                "INSERT INTO ai_suggestions (id, project_id, provider_name, model_name, feature_area, prompt_summary, target_entity_type, target_entity_id, original_excerpt, suggested_content, facts_used, status, created_at, updated_at, sync_version) "
                "VALUES ('sug-1', 'proj-legacy', 'offline', 'none', 'Dialogue', 'Punch up tea kettle beat', 'scene', '', 'Old line', 'New kettle line', 'Slate:Legacy Tea', 'pending', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', 1)"
            )
            conn.commit()
            conn.close()

            command.upgrade(alembic_cfg, "p9a1c3d5e420")

            conn2 = sqlite3.connect(db_file)
            rows = conn2.execute("SELECT id, suggested_content FROM ai_suggestions WHERE id='sug-1'").fetchall()
            tables = {
                r[0] for r in conn2.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            }
            conn2.close()

            assert len(rows) == 1
            assert rows[0][1] == "New kettle line"
            assert {"ai_threads", "ai_messages", "ai_staging_actions", "ai_tool_logs"}.issubset(tables)
        finally:
            if prev_db_url is None:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)
            else:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url


def test_ai_copilot_workflow_offline_audit_stream_staging_and_tools(client: TestClient):
    # Ensure AI provider is offline/none during test
    proj = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Short", "project_type": "Short film", "language": "Tenglish"},
    ).json()
    pid = proj["id"]

    # Create a character, scene, and shot
    ch = client.post(
        f"/api/projects/{pid}/characters",
        json={"name": "Raju", "role": "Protagonist"},
    ).json()
    sc = client.post(
        f"/api/projects/{pid}/scenes",
        json={
            "scene_title": "Hostel Alarm Panic",
            "slugline": "INT. HOSTEL ROOM - DAY",
            "int_ext": "INT.",
            "location_text": "HOSTEL ROOM",
            "time_of_day": "DAY",
            "estimated_duration_sec": 45,
        },
    ).json()
    client.put(
        f"/api/scenes/{sc['id']}/elements",
        json=[
            {"element_type": "character", "content": "UNKNOWN_CUED_FRIEND"},
            {"element_type": "dialogue", "content": "Le ra babu, time ayindi!"},
        ],
    )
    sh = client.post(
        f"/api/projects/{pid}/shots",
        json={"scene_id": sc["id"], "shot_code": "1A", "title": "Hostel Desk Close-up", "estimated_duration_sec": 5},
    ).json()

    # 1. Context preview: dynamic starter prompts + token estimate + no hardcoded Ram & Ramana
    ctx_resp = client.post(
        f"/api/ai/{pid}/context-preview",
        json={"scene_ids": [sc["id"]], "shot_ids": [sh["id"]], "character_ids": [ch["id"]], "mode": "story_doctor"},
    )
    assert ctx_resp.status_code == 200
    ctx = ctx_resp.json()
    assert "Midnight Chai Short" in ctx["verified_facts_markdown"]
    assert "Hostel Alarm Panic" in ctx["verified_facts_markdown"]
    assert ctx["estimated_tokens"] > 20
    assert len(ctx["starter_prompts"]) >= 2
    serialized_starters = json.dumps(ctx["starter_prompts"])
    assert "Ram & Ramana" not in serialized_starters

    # 2. Offline Local Audit + 1-click Task creation
    audit_resp = client.post(f"/api/ai/{pid}/local-audit", json={})
    assert audit_resp.status_code == 200
    audit = audit_resp.json()
    assert audit["finding_count"] >= 2
    titles = " | ".join(f["title"] for f in audit["findings"])
    assert "UNKNOWN_CUED_FRIEND" in titles or "Story Foundation" in titles

    task_finding = next((f for f in audit["findings"] if f.get("suggested_task")), None)
    assert task_finding is not None
    task_create = client.post(f"/api/ai/{pid}/local-audit/create-task", json=task_finding["suggested_task"])
    assert task_create.status_code == 201

    # 3. Threads & SSE Streaming in Offline mode
    th_resp = client.post(f"/api/ai/{pid}/threads", json={"title": "Scene 1 Punch-Up", "mode": "dialogue_punchup"})
    assert th_resp.status_code == 201
    tid = th_resp.json()["id"]

    stream_resp = client.post(
        f"/api/ai/{pid}/threads/{tid}/stream",
        json={"message": "Review Sc 1 pacing and Tenglish dialogue", "mode": "dialogue_punchup"},
    )
    assert stream_resp.status_code == 200
    body = stream_resp.text
    assert "event: context_ready" in body
    assert "event: delta" in body
    assert "event: done" in body

    msgs = client.get(f"/api/ai/{pid}/threads/{tid}/messages").json()
    assert len(msgs) == 2
    assert msgs[0]["role"] == "user"
    assert msgs[1]["role"] == "assistant"

    # 4. Staging Diff Apply -> Screenplay (Snapshot Safety!) & Idea Vault
    st_resp = client.post(
        f"/api/ai/{pid}/staging",
        json={
            "thread_id": tid,
            "action_type": "screenplay_scene_diff",
            "title": "Add kettle steam beat",
            "target_entity_type": "scene",
            "target_entity_id": sc["id"],
            "original_text": "Le ra babu, time ayindi!",
            "proposed_text": "RAJU\nOreyy, alarm kottindi kani chai inka pettaledu!",
            "rationale": "Heightens urgency",
        },
    )
    assert st_resp.status_code == 201
    aid = st_resp.json()["id"]

    apply_resp = client.post(f"/api/ai/{pid}/staging/{aid}/apply", json={"decision": "apply"})
    assert apply_resp.status_code == 200
    applied = apply_resp.json()
    assert applied["status"] == "applied"
    assert applied["applied_snapshot_id"] != ""

    snaps = client.get(f"/api/screenplay/{pid}/snapshots").json()
    assert any(s["id"] == applied["applied_snapshot_id"] for s in snaps)

    # 5. Google Tool Schemas (26 tools) & Confirmation Guard
    schema_resp = client.get("/api/google/tools/schema")
    assert schema_resp.status_code == 200
    schema_data = schema_resp.json()
    assert schema_data["ok"] is True
    assert schema_data["data"]["count"] == 26
    drive_spec = next(t for t in schema_data["data"]["tools"] if t["name"] == "drive_list_files")
    assert "properties" in drive_spec["parameters"]

    # Blocked write tool without confirmed=True
    guard_resp = client.post(
        "/api/google/tools/execute",
        json={"tool_name": "gmail_send_message", "arguments": {"to": "crew@example.com"}, "confirmed": False, "project_id": pid},
    )
    assert guard_resp.status_code == 200
    guard = guard_resp.json()
    assert guard["ok"] is False
    assert guard["data"]["requires_confirmation"] is True

    # Executed read tool gets logged cleanly (even when Google disconnected)
    read_resp = client.post(
        "/api/google/tools/execute",
        json={"tool_name": "drive_list_files", "arguments": {"page_size": 5}, "confirmed": False, "project_id": pid},
    )
    assert read_resp.status_code == 200
    logs = client.get(f"/api/google/tools/logs?project_id={pid}").json()
    assert logs["ok"] is True
    assert any(lg["tool_name"] == "drive_list_files" for lg in logs["data"]["logs"])
