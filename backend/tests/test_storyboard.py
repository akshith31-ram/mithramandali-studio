from __future__ import annotations

import base64
import json
import os
import shutil
import sqlite3
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


SAMPLE_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQzwAEjFAMAA8mAwW8H4R/AAAAAElFTkSuQmCC"
)


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_storyboard.db"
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


def test_alembic_m6d8e0f2b180_preserves_p1_and_p2():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "legacy_sb.db"
        url = f"sqlite:///{db_file.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", url)

        command.upgrade(cfg, "l5c7d9e1a070")

        conn = sqlite3.connect(str(db_file))
        conn.execute(
            "INSERT INTO projects (id, slug, title, project_type, short_description, genre, language, status, target_duration, creation_date, cover_image_path, is_archived, last_opened_at, created_at, updated_at, sync_version) "
            "VALUES ('p1', 'project_001_chai', 'Midnight Chai Short', 'Short film', '', '', 'Tenglish', 'Concept', '10 min', '2026-12-20', '', 0, '2026-12-20', '2026-12-20', '2026-12-20', 1)"
        )
        conn.execute(
            "INSERT INTO storyboard_panels (id, project_id, panel_number, shot_number_label, scene_number_label, title, description, camera_movement, audio_or_dialogue_cue, image_path, sketch_data_url, sort_order, created_at, updated_at, sync_version) "
            "VALUES ('sb1', 'p1', 1, '1A', '1', 'Hostel Desk Close-up', 'Alarm clock rings', 'CU / Push-in', 'Beep beep', 'storyboards/p1.png', '', 0, '2026-12-20', '2026-12-20', 1)"
        )
        conn.execute(
            "INSERT INTO storyboard_panels (id, project_id, panel_number, shot_number_label, scene_number_label, title, description, camera_movement, audio_or_dialogue_cue, image_path, sketch_data_url, sort_order, created_at, updated_at, sync_version) "
            "VALUES ('sb2', 'p1', 2, '2A', '1', 'Hostel Sketch Test', 'Standalone beat', '', '', '', '', 1, '2026-12-20', '2026-12-20', 1)"
        )
        conn.commit()
        conn.close()

        command.upgrade(cfg, "head")

        conn = sqlite3.connect(str(db_file))
        rows = conn.execute(
            "SELECT id, artwork_path, action_notes, camera_note, status FROM storyboard_panels ORDER BY panel_number"
        ).fetchall()
        conn.close()
        assert len(rows) == 2
        assert rows[0] == ("sb1", "storyboards/p1.png", "Alarm clock rings", "CU / Push-in", "rough")
        assert rows[1] == ("sb2", "", "Standalone beat", "", "empty")

    if prev_db_url is not None:
        os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url


def test_storyboard_pull_promote_duplicate_reorder_sketch_export_and_animatic(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    proj = client.post(
        "/api/projects",
        json={
            "title": "Midnight Chai Short",
            "project_type": "Short film",
            "aspect_ratio": "2.39:1",
            "language": "Tenglish",
        },
    ).json()
    pid = proj["id"]

    # Create Scene + 2 Shots (1A and 1B)
    sc = client.post(
        f"/api/projects/{pid}/scenes",
        json={"scene_number": 1, "slugline": "INT. HOSTEL ROOM - NIGHT", "scene_title": "Midnight Chai"},
    ).json()
    sh_1a = client.post(
        f"/api/projects/{pid}/shots",
        json={"scene_id": sc["id"], "shot_number": "1A", "title": "Hostel Desk Close-up", "shot_size": "Close-up (CU)", "lens_info": "50mm", "estimated_duration_sec": 4},
    ).json()
    sh_1b = client.post(
        f"/api/projects/{pid}/shots",
        json={"scene_id": sc["id"], "shot_number": "1B", "title": "Kettle Steam Reveal", "shot_size": "Insert", "lens_info": "85mm", "estimated_duration_sec": 2},
    ).json()

    # Board 1A via ensure-storyboard and create one standalone panel (2A)
    client.post(f"/api/shots/{pid}/shots/{sh_1a['id']}/ensure-storyboard").raise_for_status()
    standalone = client.post(
        f"/api/projects/{pid}/storyboards",
        json={
            "scene_id": sc["id"],
            "panel_number": 2,
            "shot_number_label": "2A",
            "scene_number_label": "1",
            "title": "Hostel Sketch Test",
            "action_notes": "చాయ్ కప్పు పక్కన పుస్తకం",
            "dialogue_snippet": "ఒరేయ్ రమణ, లేరా!",
            "sfx_notes": "Kettle whistle",
            "duration_sec": 3.5,
        },
    ).json()
    assert standalone["is_shot_linked"] is False
    assert standalone["effective_aspect_ratio"] == "2.39:1"

    # Pull all unboarded shots: skips 1A, creates panel for 1B
    pull_res = client.post(
        f"/api/storyboards/{pid}/pull-from-shots",
        json={"pull_all_unboarded": True},
    )
    assert pull_res.status_code == 200
    pull_data = pull_res.json()
    assert pull_data["created_count"] == 1
    assert pull_data["skipped_count"] == 1
    pulled_1b = next(p for p in pull_data["panels"] if p["shot_id"] == sh_1b["id"])
    assert pulled_1b["is_shot_linked"] is True
    assert pulled_1b["lens_mm"] == "85mm"

    # Promote standalone panel 2A to Shot List
    promo = client.post(f"/api/storyboards/{pid}/panels/{standalone['id']}/promote-to-shot")
    assert promo.status_code == 200
    promo_data = promo.json()
    assert promo_data["created"] is True
    assert promo_data["shot_code"] == "2A"
    assert promo_data["panel"]["is_shot_linked"] is True

    # Promoting again does not duplicate the Shot
    promo_again = client.post(f"/api/storyboards/{pid}/panels/{standalone['id']}/promote-to-shot").json()
    assert promo_again["created"] is False

    # Save Sketch vector JSON + flattened PNG + version history snapshot on P1
    panels_before = client.get(f"/api/projects/{pid}/storyboards").json()
    p1 = panels_before[0]
    vector_doc = {
        "version": 2,
        "width": 1080,
        "height": 452,
        "bgTone": "#111318",
        "layerVisibility": {"underlay": True, "bg": True, "ink": True, "camera": True},
        "elements": [{"id": "e1", "kind": "shape", "layer": "ink", "shape": "rect", "x1": 10, "y1": 10, "x2": 100, "y2": 80, "color": "#D1A75A", "size": 4}],
    }
    sk_res = client.post(
        f"/api/storyboards/{pid}/panels/{p1['id']}/sketch",
        json={
            "sketch_data_url": f"data:image/png;base64,{SAMPLE_PNG_B64}",
            "sketch_vector_json": json.dumps(vector_doc),
            "save_version_snapshot": True,
            "version_label": "Rough Blocking",
        },
    )
    assert sk_res.status_code == 200
    sk_data = sk_res.json()
    assert sk_data["status"] == "rough"
    assert sk_data["artwork_url"].startswith("/media/")
    assert len(json.loads(sk_data["version_history_json"])) == 1

    # Shot List enriched thumbnail also reflects the sketched Storyboard frame
    shots_after = client.get(f"/api/projects/{pid}/shots").json()
    sh_1a_after = next(s for s in shots_after if s["id"] == sh_1a["id"])
    assert sh_1a_after["storyboard_thumbnail_url"] == sk_data["artwork_url"]

    # Upload PNG artwork directly via multipart endpoint
    up_res = client.post(
        f"/api/storyboards/{pid}/panels/{pulled_1b['id']}/artwork",
        files={"file": ("frame.png", base64.b64decode(SAMPLE_PNG_B64), "image/png")},
    )
    assert up_res.status_code == 200
    assert up_res.json()["artwork_path"].startswith("storyboards/")

    # Duplicate P1
    dup = client.post(f"/api/storyboards/{pid}/panels/{p1['id']}/duplicate")
    assert dup.status_code == 201
    dup_data = dup.json()
    assert "(Copy)" in dup_data["title"]
    assert dup_data["artwork_path"] == sk_data["artwork_path"]

    # Reorder panels cleanly
    all_now = client.get(f"/api/projects/{pid}/storyboards").json()
    reversed_ids = [p["id"] for p in reversed(all_now)]
    reord = client.post(f"/api/storyboards/{pid}/reorder", json={"panel_ids": reversed_ids})
    assert reord.status_code == 200
    reord_panels = reord.json()["panels"]
    assert [p["panel_number"] for p in reord_panels] == list(range(1, len(reversed_ids) + 1))
    assert reord_panels[0]["id"] == reversed_ids[0]

    # Print HTML export includes Telugu script & Noto Sans Telugu
    html_res = client.get(f"/api/storyboards/{pid}/export?format=print_html&layout=3x2")
    assert html_res.status_code == 200
    assert "Noto Sans Telugu" in html_res.text
    assert "ఒరేయ్ రమణ, లేరా!" in html_res.text
    assert "2.39:1" in html_res.text

    # Animatic export degrades cleanly without crashing when ffmpeg is unavailable
    monkeypatch.setattr(shutil, "which", lambda _cmd: None)
    anim_res = client.post(f"/api/storyboards/{pid}/export/animatic", json={})
    assert anim_res.status_code == 200
    anim_data = anim_res.json()
    assert anim_data["ok"] is False
    assert anim_data["ffmpeg_available"] is False
    assert "FFmpeg" in anim_data["hint"]
