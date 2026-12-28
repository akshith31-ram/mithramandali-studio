from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = Path(tmpdir) / "test_dashboard.db"
        os.environ["MITHRAMANDALI_DB_URL"] = f"sqlite:///{db_file.as_posix()}"

        import importlib
        import app.config as cfg
        import app.database as db_mod
        import app.main as main_mod

        cfg.PROJECTS_DIR = Path(tmpdir) / "projects"
        cfg.DATABASE_DIR = Path(tmpdir) / "database"
        cfg.APP_SETTINGS_PATH = cfg.DATABASE_DIR / "app_settings.json"
        importlib.reload(db_mod)
        importlib.reload(main_mod)

        with TestClient(main_mod.app) as c:
            yield c
        db_mod.engine.dispose()


def test_weighted_readiness_and_mind_maps_integer_count(client: TestClient):
    res = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Short", "project_type": "Short film", "language": "Tenglish"},
    )
    assert res.status_code == 201
    proj_id = res.json()["id"]

    # Add a placeholder character ('Character 1' with no bio/want) and 1 draft scene
    ch = client.post(
        f"/api/projects/{proj_id}/characters",
        json={"name": "Character 1", "role": "Protagonist"},
    )
    assert ch.status_code == 201

    sc = client.post(
        f"/api/projects/{proj_id}/scenes",
        json={"slugline": "INT. HOSTEL ROOM - NIGHT", "status": "Draft"},
    )
    assert sc.status_code == 201

    dash_res = client.get(f"/api/projects/{proj_id}/dashboard")
    assert dash_res.status_code == 200
    data = dash_res.json()

    pc = data["pipeline_counts"]
    assert isinstance(pc["mind_maps"], int)
    assert pc["mind_maps"] >= 1
    assert pc["characters"] == 1
    assert pc["characters_placeholder"] == 1
    assert pc["scenes"] == 1
    assert pc["scenes_draft"] == 1

    # Placeholder character + single draft scene must NOT inflate to 75%
    assert 0 < data["readiness_score"] < 40
    assert len(data["stage_breakdown"]) == 8

    # Next actions should include renaming/fleshing out 'Character 1' and creating shots/audio
    titles = [a["title"] for a in data["next_actions"]]
    assert any("Character 1" in t for t in titles)


def test_activity_deduplication_search_index_and_note_promote(client: TestClient):
    res = client.post(
        "/api/projects",
        json={"title": "Control Room Check", "project_type": "Short film", "language": "Tenglish"},
    )
    assert res.status_code == 201
    proj_id = res.json()["id"]

    # Trigger repeated Story Foundation updates -> consecutive duplicates collapse with repeat_count
    for idx in range(3):
        upd = client.put(
            f"/api/projects/{proj_id}/foundation",
            json={"logline": f"Logline v{idx}", "premise": "Hostel chaos", "core_idea": "Tea stall"},
        )
        assert upd.status_code == 200

    act_res = client.get(f"/api/projects/{proj_id}/activity?category=story&limit=20")
    assert act_res.status_code == 200
    acts = act_res.json()
    foundation_groups = [a for a in acts if a["action"] == "foundation_saved"]
    assert len(foundation_groups) == 1
    assert foundation_groups[0]["repeat_count"] == 3
    assert foundation_groups[0]["target_route"] == "story-lab"

    # Create Shot, Task, Note and verify search-index + note promotion
    shot_res = client.post(
        f"/api/projects/{proj_id}/shots",
        json={"shot_number": "Shot 1A", "title": "Steaming Tea Cup CU", "shot_size": "Close-up"},
    )
    assert shot_res.status_code == 201

    note_res = client.post(
        "/api/notes",
        json={
            "project_id": proj_id,
            "title": "Record ambient kettle hiss",
            "content": "Capture foley in hostel kitchen",
            "category": "Sound",
            "color_accent": "#3EA373",
            "is_pinned": True,
        },
    )
    assert note_res.status_code == 201
    note = note_res.json()
    assert note["is_pinned"] is True
    assert note["color_accent"] == "#3EA373"
    assert note["category"] == "Sound"

    # Promote note to Production Task
    prom_task = client.post(
        f"/api/projects/{proj_id}/notes/{note['id']}/promote",
        json={"target": "task", "department": "Sound", "priority": "High"},
    )
    assert prom_task.status_code == 200
    pt = prom_task.json()
    assert pt["ok"] is True
    assert pt["target"] == "task"

    # Promote note to Story Lab Idea Vault
    prom_idea = client.post(
        f"/api/projects/{proj_id}/notes/{note['id']}/promote",
        json={"target": "idea"},
    )
    assert prom_idea.status_code == 200
    assert prom_idea.json()["target"] == "idea"

    # Verify cross-module search-index returns Shot 1A, Task, Note, Mind Map
    idx_res = client.get(f"/api/projects/{proj_id}/search-index")
    assert idx_res.status_code == 200
    items = idx_res.json()["items"]
    types_present = {it["type"] for it in items}
    assert {"shot", "task", "note", "idea"}.issubset(types_present)
    shot_hit = next((it for it in items if "Shot 1A" in it["title"]), None)
    assert shot_hit is not None
    assert shot_hit["route"] == "shot-list"
