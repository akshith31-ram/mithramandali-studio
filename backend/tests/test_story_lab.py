from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = Path(tmpdir) / "test_story_lab.db"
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


def _create_project(client: TestClient, title: str = "Chai Spark Lab") -> dict:
    res = client.post(
        "/api/projects",
        json={
            "title": title,
            "project_type": "Short film",
            "language": "Tenglish",
        },
    )
    assert res.status_code == 201
    return res.json()


def test_idea_vault_multilingual_tags_attachments_promote_ai_and_reorder(client: TestClient):
    proj = _create_project(client)
    pid = proj["id"]

    # 1. Create multilingual mixed English + Telugu spark
    res1 = client.post(
        "/api/ideas",
        json={
            "project_id": pid,
            "title": "Hostel Balcony చాయ్ Argument",
            "category": "dialogue",
            "content": "RAM: కప్పు చాయ్ పోయింది మచ్చా! RAMANA: Chill avvu.",
            "tags": "chai, hostel, comedy",
            "heat_rating": 3,
            "is_pinned": True,
        },
    )
    assert res1.status_code == 201
    idea1 = res1.json()
    assert idea1["language_tag"] == "mixed"
    assert idea1["heat_rating"] == 3
    assert idea1["is_pinned"] is True
    assert idea1["is_favorite"] is True
    assert set(json.loads(idea1["tags_json"])) == {"chai", "hostel", "comedy"}

    # Second idea reusing 'hostel' tag + pure Tenglish
    res2 = client.post(
        "/api/ideas",
        json={
            "project_id": pid,
            "title": "Midnight Corridor Cut",
            "category": "situation",
            "content": "Current poyindi at 2 AM in hostel corridor.",
            "tags_json": json.dumps(["hostel", "night"]),
            "heat_rating": 2,
        },
    )
    assert res2.status_code == 201
    idea2 = res2.json()
    assert idea2["language_tag"] == "tenglish"

    # 2. Tab counts & tags aggregation
    counts_res = client.get(f"/api/story-lab/{pid}/tab-counts")
    assert counts_res.status_code == 200
    assert counts_res.json()["ideas"] == 2

    tags_res = client.get(f"/api/story-lab/{pid}/ideas/tags")
    assert tags_res.status_code == 200
    tag_map = {t["tag"]: t["count"] for t in tags_res.json()["tags"]}
    assert tag_map["hostel"] == 2
    assert tag_map["chai"] == 1

    # 3. Attachment validation: reject disallowed extension & oversize, accept valid image + audio, then delete
    bad_ext = client.post(
        f"/api/story-lab/{pid}/ideas/{idea1['id']}/attachments",
        files={"file": ("script.exe", b"MZ-invalid", "application/octet-stream")},
    )
    assert bad_ext.status_code == 400

    oversize_img = client.post(
        f"/api/story-lab/{pid}/ideas/{idea1['id']}/attachments",
        files={"file": ("huge.png", b"\x89PNG\r\n\x1a\n" + b"0" * (5 * 1024 * 1024 + 32), "image/png")},
    )
    assert oversize_img.status_code == 413

    valid_img = client.post(
        f"/api/story-lab/{pid}/ideas/{idea1['id']}/attachments",
        files={"file": ("frame.png", b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR", "image/png")},
    )
    assert valid_img.status_code == 200
    atts = json.loads(valid_img.json()["attachments_json"])
    assert len(atts) == 1
    assert atts[0]["kind"] == "image"
    assert atts[0]["rel_path"].startswith("assets/")

    valid_audio = client.post(
        f"/api/story-lab/{pid}/ideas/{idea1['id']}/attachments",
        files={"file": ("voice_spark.webm", b"\x1aE\xdf\xa3mock-webm-audio", "audio/webm")},
    )
    assert valid_audio.status_code == 200
    atts2 = json.loads(valid_audio.json()["attachments_json"])
    assert len(atts2) == 2
    assert atts2[1]["kind"] == "audio"
    assert atts2[1]["rel_path"].startswith("audio/")

    del_att = client.delete(
        f"/api/story-lab/{pid}/ideas/{idea1['id']}/attachments/{atts[0]['id']}"
    )
    assert del_att.status_code == 200
    assert len(json.loads(del_att.json()["attachments_json"])) == 1

    # 4. Promote idea non-destructively across targets
    for target in ("foundation", "snowflake", "beat_board", "screenplay_scene", "mind_map"):
        p_res = client.post(
            f"/api/story-lab/{pid}/ideas/{idea1['id']}/promote",
            json={"target": target, "step_number": 1, "target_field": "premise"},
        )
        assert p_res.status_code == 200
        body = p_res.json()
        assert body["ok"] is True
        assert body["idea"]["status"] == "promoted"

    promoted_targets = json.loads(p_res.json()["idea"]["promoted_targets_json"])
    assert {t["target"] for t in promoted_targets} == {
        "foundation",
        "snowflake",
        "beat_board",
        "screenplay_scene",
        "mind_map",
    }

    # Verify original spark is still returned in /ideas
    ideas_list = client.get(f"/api/story-lab/{pid}/ideas").json()
    assert any(x["id"] == idea1["id"] for x in ideas_list)

    # 5. AI Spark fallback when no API key is configured
    for mode in ("twist_it", "tenglish_dialogue_variants", "visual_metaphor", "auto_tag"):
        ai_res = client.post(
            f"/api/story-lab/{pid}/ideas/{idea2['id']}/ai-spark",
            json={"mode": mode},
        )
        assert ai_res.status_code == 200
        ai_body = ai_res.json()
        assert ai_body["mode"] == mode
        assert "suggestions" in ai_body
        assert "message" in ai_body

    # 6. Reorder persistence
    re_res = client.post(
        f"/api/story-lab/{pid}/ideas/reorder",
        json={"moves": [{"id": idea2["id"], "status": "developing", "sort_order": 0}]},
    )
    assert re_res.status_code == 200
    assert re_res.json()["updated"] == 1

    refetched = client.get(f"/api/ideas?project_id={pid}").json()
    moved = next(x for x in refetched if x["id"] == idea2["id"])
    assert moved["status"] == "developing"
    assert moved["sort_order"] == 0


def test_alembic_upgrade_preserves_existing_ideas():
    import sqlite3
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        mig_db = Path(tmpdir) / "mig_preserve.db"
        db_url = f"sqlite:///{mig_db.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = db_url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", db_url)

        try:
            # Upgrade up to prior revision, seed a legacy idea row, then upgrade to head
            command.upgrade(cfg, "e7b9a2d4c310")
            conn = sqlite3.connect(mig_db)
            try:
                conn.execute(
                    """
                    INSERT INTO ideas (
                        id, project_id, title, category, content, tags, is_favorite,
                        status, tags_json, sort_order, promoted_target_json, sync_version,
                        created_at, updated_at
                    ) VALUES (
                        'legacy-idea-1', NULL, 'Midnight Chai Spark', 'Story concept',
                        'Ram forgets his lines on camera', 'chai,tenglish', 1,
                        'spark', '["chai"]', 0, '{}', 1,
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
                row = conn2.execute(
                    "SELECT id, title, language_tag, heat_rating, is_pinned, attachments_json, promoted_targets_json FROM ideas WHERE id='legacy-idea-1'"
                ).fetchone()
            finally:
                conn2.close()
            assert row is not None
            assert row[1] == "Midnight Chai Spark"
            assert row[2] == "tenglish"
            assert row[3] == 2
            assert row[4] in (0, 1)
            assert row[5] == "[]"
            assert row[6] == "[]"
        finally:
            if prev_db_url is None:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)
            else:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url
