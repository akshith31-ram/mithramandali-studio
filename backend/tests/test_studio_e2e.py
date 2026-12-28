from __future__ import annotations

import io
import os
import tempfile
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = Path(tmpdir) / "test_studio.db"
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


def _make_sample_wav_bytes() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(8000)
        wf.writeframes(b"\x00\x00" * 4000)
    return buf.getvalue()


def test_full_filmmaking_workflow_milestones_1_to_9(client: TestClient):
    # Health
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["local_first"] is True

    # Milestone 1: Create, Edit, Duplicate, Archive, Reopen Project
    res = client.post("/api/projects", json={
        "title": "Hyderabad Midnight",
        "project_type": "Short film",
        "genre": "Thriller / Comedy",
        "language": "Tenglish",
        "target_duration": "12 min",
    })
    assert res.status_code == 201
    proj = res.json()
    pid = proj["id"]
    assert proj["title"] == "Hyderabad Midnight"

    res = client.patch(f"/api/projects/{pid}", json={"status": "Developing"})
    assert res.status_code == 200
    assert res.json()["status"] == "Developing"

    res_dup = client.post(f"/api/projects/{pid}/duplicate")
    assert res_dup.status_code == 201
    dup_id = res_dup.json()["id"]

    assert client.post(f"/api/projects/{dup_id}/archive").json()["is_archived"] is True
    assert client.post(f"/api/projects/{dup_id}/unarchive").json()["is_archived"] is False
    assert client.delete(f"/api/projects/{dup_id}?confirm_slug={res_dup.json()['slug']}").status_code == 200

    # Milestone 2: Story Lab (Idea -> Foundation -> Snowflake -> Characters -> Relationships -> World -> Storylines)
    idea = client.post("/api/ideas", json={
        "project_id": pid,
        "title": "Chai stall heist",
        "category": "Scene idea",
        "content": "Two friends argue over an empty flask at 2 AM.",
        "tags": "comedy,chai",
    }).json()
    assert idea["title"] == "Chai stall heist"

    found = client.put(f"/api/projects/{pid}/foundation", json={
        "core_idea": "Midnight chaos over lost bike keys.",
        "logline": "Two BTech roommates race Secunderabad streets before dawn.",
        "theme": "Friendship beats panic.",
    }).json()
    assert "Secunderabad" in found["logline"]

    sf1 = client.put(f"/api/projects/{pid}/snowflake/1", json={
        "content": "Two roommates lose their exam hall ticket at 3 AM.",
        "is_completed": True,
    }).json()
    assert sf1["is_completed"] is True

    ram = client.post(f"/api/projects/{pid}/characters", json={
        "name": "Ram",
        "role": "Protagonist",
        "dialogue_style": "Tenglish conversational",
    }).json()
    ramana = client.post(f"/api/projects/{pid}/characters", json={
        "name": "Ramana",
        "role": "Co-lead",
        "dialogue_style": "Deadpan Hyderabadi",
    }).json()
    rel = client.post(f"/api/projects/{pid}/relationships", json={
        "source_character_id": ram["id"],
        "target_character_id": ramana["id"],
        "relationship_type": "Friends",
        "description": "Hostel roommates",
    })
    assert rel.status_code == 201

    loc = client.post(f"/api/projects/{pid}/world", json={
        "item_type": "Location",
        "name": "Secunderabad Station Tea Stall",
        "time_period": "2026 Present",
    })
    assert loc.status_code == 201

    sl = client.post(f"/api/projects/{pid}/storylines", json={
        "plot_type": "Main plot",
        "title": "Hall Ticket Hunt",
        "character_id": ram["id"],
    })
    assert sl.status_code == 201

    # Milestone 3: Mind Map + Beat Board + Beat-to-Scene conversion
    maps = client.get(f"/api/projects/{pid}/mind-maps").json()
    assert len(maps) >= 1
    mid = maps[0]["id"]
    saved_map = client.put(f"/api/mind-maps/{mid}/graph", json={
        "nodes": [
            {"id": "n1", "label": "Exam Panic", "category": "Main idea", "pos_x": 100, "pos_y": 100},
            {"id": "n2", "label": "Ramana Roast", "category": "Character", "pos_x": 320, "pos_y": 180, "linked_entity_type": "character", "linked_entity_id": ramana["id"]},
        ],
        "edges": [{"source_node_id": "n1", "target_node_id": "n2", "label": "triggers"}],
    })
    assert saved_map.status_code == 200
    assert len(saved_map.json()["edges"]) == 1

    bb = client.get(f"/api/projects/{pid}/beat-board").json()
    act1_id = bb["acts"][0]["id"]
    beat = client.post(f"/api/projects/{pid}/beats", json={
        "act_id": act1_id,
        "title": "Alarm Failure",
        "description": "Ram wakes up late.",
        "estimated_duration_sec": 30,
    }).json()
    converted_scene = client.post(f"/api/beats/{beat['id']}/convert-to-scene").json()
    sid = converted_scene["id"]
    assert converted_scene["beat_id"] == beat["id"]

    # Milestone 4: Screenplay Elements (Tenglish + Telugu Unicode) & Exports
    updated_sc = client.put(f"/api/scenes/{sid}/elements", json=[
        {"element_type": "action", "content": "RAM stares at his broken watch."},
        {"element_type": "character", "content": "RAM"},
        {"element_type": "dialogue", "content": "Ippudu em cheyyali? ఎగ్జామ్ టైమ్ అయింది!"},
        {"element_type": "os", "content": "RAMANA"},
        {"element_type": "dialogue", "content": "First calm avvu maams."},
        {"element_type": "transition", "content": "CUT TO:"},
    ])
    assert updated_sc.status_code == 200
    assert len(updated_sc.json()["elements"]) == 6

    for fmt in ("pdf", "docx", "fountain", "txt"):
        exp = client.get(f"/api/projects/{pid}/screenplay/export?format={fmt}")
        assert exp.status_code == 200
        assert len(exp.content) > 20

    # Milestone 5: Audio Upload + Markers + Sections + Timeline Overlap Guard
    wav = _make_sample_wav_bytes()
    tr = client.post(
        f"/api/projects/{pid}/audio/upload",
        data={"title": "Main Theme", "duration_ms": "5000"},
        files={"file": ("theme.wav", wav, "audio/wav")},
    )
    assert tr.status_code == 201
    track_id = tr.json()["id"]

    mk = client.post(f"/api/audio/tracks/{track_id}/markers", json={
        "timestamp_ms": 1500,
        "title": "Dialogue starts",
        "category": "Dialogue",
        "scene_id": sid,
    })
    assert mk.status_code == 201

    sec = client.post(f"/api/audio/tracks/{track_id}/sections", json={
        "title": "Opening",
        "start_ms": 0,
        "end_ms": 2500,
    })
    assert sec.status_code == 201

    tl = client.get(f"/api/projects/{pid}/timeline").json()
    tl_track_id = tl["tracks"][2]["id"]
    el1 = client.post(f"/api/projects/{pid}/timeline/elements", json={
        "track_id": tl_track_id,
        "title": "Scene 1 Block",
        "start_ms": 0,
        "end_ms": 3000,
        "scene_id": sid,
    })
    assert el1.status_code == 201

    # Overlap should return 409 Conflict
    el_clash = client.post(f"/api/projects/{pid}/timeline/elements", json={
        "track_id": tl_track_id,
        "title": "Overlapping Block",
        "start_ms": 2000,
        "end_ms": 4000,
    })
    assert el_clash.status_code == 409

    # Milestone 6: Shot List & Storyboard from Shot
    shot = client.post(f"/api/projects/{pid}/shots", json={
        "scene_id": sid,
        "shot_number": "1A",
        "scene_number_label": "1",
        "title": "Window Close-up",
        "shot_size": "Close-up",
        "camera_movement": "Static shot",
        "character_id": ram["id"],
        "character_name": "Ram",
    }).json()
    panel = client.post(f"/api/projects/{pid}/storyboards/from-shot/{shot['id']}").json()
    assert panel["shot_id"] == shot["id"]
    assert panel["title"] == "Window Close-up"

    # Milestone 7: Production Tasks
    task = client.post(f"/api/projects/{pid}/tasks", json={
        "title": "Scout hostel corridor lighting",
        "department": "Cinematography",
        "priority": "High",
        "status": "In progress",
        "scene_id": sid,
        "shot_id": shot["id"],
    })
    assert task.status_code == 201

    # Milestone 8: Asset Upload + Linking + Global Search + Export Center + Backup/Restore
    asset = client.post(
        f"/api/projects/{pid}/assets/upload",
        data={"title": "Location Note", "category": "Documents", "tags": "hostel,ref"},
        files={"file": ("notes.txt", b"Hostel corridor ref", "text/plain")},
    ).json()
    linked = client.post(f"/api/assets/{asset['id']}/links", json={
        "linked_entity_type": "scene",
        "linked_entity_id": sid,
    })
    assert linked.status_code == 200
    assert len(linked.json()["links"]) == 1

    srch = client.get("/api/search", params={"q": "calm avvu", "project_id": pid}).json()
    assert srch["count"] >= 1

    for doc in ("story-pdf", "story-docx", "story-md", "shots-csv", "shots-pdf", "storyboard-pdf", "tasks-csv", "progress-pdf"):
        resp = client.get(f"/api/projects/{pid}/export/{doc}")
        assert resp.status_code == 200
        assert len(resp.content) > 10

    backup = client.get(f"/api/projects/{pid}/backup")
    assert backup.status_code == 200
    restored = client.post(
        "/api/projects/restore",
        files={"file": ("backup.zip", backup.content, "application/zip")},
    )
    assert restored.status_code == 201
    restored_id = restored.json()["id"]
    assert restored_id != pid
    assert len(client.get(f"/api/projects/{restored_id}/scenes").json()) == 1

    # Milestone 9: Optional Offline AI Assistant & Theme/Font Preferences
    ai_res = client.post("/api/ai/suggest", json={
        "project_id": pid,
        "feature_area": "Story structure",
        "prompt": "Check my story pacing",
    })
    assert ai_res.status_code == 201
    assert ai_res.json()["provider_name"] == "none"
    assert ai_res.json()["status"] == "pending"

    upd_cfg = client.put("/api/settings", json={
        "theme": "dark",
        "palette": "35mm-noir",
        "font_pairing": "linear-precision",
    })
    assert upd_cfg.status_code == 200
    assert upd_cfg.json()["palette"] == "35mm-noir"
    assert upd_cfg.json()["font_pairing"] == "linear-precision"
