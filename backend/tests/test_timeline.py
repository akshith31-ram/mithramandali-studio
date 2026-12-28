from __future__ import annotations

import io
import math
import os
import sqlite3
import struct
import tempfile
import wave
from pathlib import Path
import xml.etree.ElementTree as ET

import pytest
from fastapi.testclient import TestClient


def _make_wav_bytes(duration_sec: float = 1.4, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    n_frames = int(duration_sec * sample_rate)
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(n_frames):
            val = int(12000 * math.sin(2.0 * math.pi * 440.0 * i / sample_rate))
            frames.extend(struct.pack("<h", val))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_timeline.db"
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


def test_alembic_upgrade_preserves_timeline_clips_in_rough_cut():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        mig_db = Path(tmpdir) / "mig_timeline.db"
        db_url = f"sqlite:///{mig_db.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = db_url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", db_url)

        try:
            command.upgrade(cfg, "j3a5b7c9e850")
            conn = sqlite3.connect(mig_db)
            try:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, slug, title, project_type, short_description, genre, language, status,
                        target_duration, creation_date, cover_image_path, is_archived,
                        last_opened_at, sync_version, created_at, updated_at
                    ) VALUES (
                        'proj-tl-1', 'project_001_tl-mig', 'Timeline Mig Test', 'Short film',
                        '', 'Comedy', 'Tenglish', 'Pre-Production', '10 min', '2026-01-01', '', 0,
                        '2026-01-01T00:00:00+00:00', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO scenes (
                        id, project_id, scene_number, slugline, int_ext, location_text, time_of_day,
                        act_label, sequence_label, chapter_label, description, notes, status,
                        estimated_duration_sec, tags, sort_order, tiptap_json, sync_version, created_at, updated_at
                    ) VALUES (
                        'sc-tl-1', 'proj-tl-1', 1, 'INT. CHAI STALL - DAY', 'INT.', 'CHAI STALL', 'DAY',
                        'Act 1', '', '', '', '', 'Draft', 20, '', 0, '{}', 1,
                        '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO timeline_tracks (
                        id, project_id, name, track_type, color, is_locked, sort_order,
                        sync_version, created_at, updated_at
                    ) VALUES (
                        'tr-tl-1', 'proj-tl-1', 'Scenes', 'Scenes', '#8F171B', 0, 2,
                        1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO timeline_elements (
                        id, project_id, track_id, title, element_type, start_ms, end_ms, color, notes,
                        scene_id, sync_version, created_at, updated_at
                    ) VALUES (
                        'el-tl-1', 'proj-tl-1', 'tr-tl-1', 'Opening Scene Block', 'Scene', 0, 8000, '#8F171B', '',
                        'sc-tl-1', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.commit()
            finally:
                conn.close()

            command.upgrade(cfg, "k4b6c8d0f960")
            conn2 = sqlite3.connect(mig_db)
            try:
                seq = conn2.execute(
                    "SELECT id, name, overlap_mode FROM timeline_sequences WHERE project_id='proj-tl-1'"
                ).fetchone()
                assert seq is not None
                assert seq[1] == "Rough Cut v1"
                assert seq[2] == "push"

                tr = conn2.execute(
                    "SELECT sequence_id, track_kind FROM timeline_tracks WHERE id='tr-tl-1'"
                ).fetchone()
                assert tr == (seq[0], "scene")

                el = conn2.execute(
                    "SELECT sequence_id, linked_entity_type, linked_entity_id FROM timeline_elements WHERE id='el-tl-1'"
                ).fetchone()
                assert el == (seq[0], "scene", "sc-tl-1")
            finally:
                conn2.close()
        finally:
            if prev_db_url is not None:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url
            else:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)


def test_timeline_bin_auto_assemble_overlap_modes_batch_and_exports(client: TestClient):
    proj = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Cut", "project_type": "Short film", "language": "Telugu"},
    ).json()
    pid = proj["id"]

    # Create Scene with Telugu dialogue, Shot, Storyboard, Audio Track, and Dialogue Lock
    sc = client.post(
        f"/api/projects/{pid}/scenes",
        json={"scene_number": 1, "scene_title": "Hostel Tea", "slugline": "INT. HOSTEL ROOM - DAY", "estimated_duration_sec": 12},
    ).json()
    sid = sc["id"]
    client.put(
        f"/api/scenes/{sid}/elements",
        json=[
            {"element_type": "character", "content": "RAM", "extension": ""},
            {"element_type": "dialogue", "content": "ఎగ్జామ్ టైమ్ అయింది!"},
        ],
    )
    shot = client.post(
        f"/api/projects/{pid}/shots",
        json={"scene_id": sid, "shot_number": "1A", "scene_number_label": "1", "title": "Alarm Close-up", "estimated_duration_sec": 4},
    ).json()
    panel = client.post(f"/api/projects/{pid}/storyboards/from-shot/{shot['id']}").json()
    assert panel["shot_id"] == shot["id"]

    up = client.post(
        f"/api/audio/{pid}/tracks",
        data={"title": "Chai Scratch VO", "role": "dialogue_vo"},
        files={"file": ("chai_vo.wav", _make_wav_bytes(1.4, 16000), "audio/wav")},
    ).json()
    spotting = client.get(f"/api/audio/{pid}/spotting-queue").json()
    dline = spotting["dialogue_lines"][0]
    client.post(
        f"/api/audio/{pid}/locks",
        json={
            "track_id": up["id"],
            "scene_id": sid,
            "line_ref": dline["line_ref"],
            "character_name": dline["character"],
            "line_text": dline["text"],
            "start_sec": 0.2,
            "end_sec": 1.2,
        },
    )

    tl = client.get(f"/api/projects/{pid}/timeline").json()
    seq_id = tl["sequence"]["id"]
    tracks = tl["tracks"]
    shot_track = next(t for t in tracks if t["track_kind"] == "shot")
    vfx_track = next(t for t in tracks if t["track_kind"] == "visual_fx")

    # /bin initially shows placed_count == 0
    bin_before = client.get(f"/api/timeline/{pid}/sequences/{seq_id}/bin").json()
    assert len(bin_before["scenes"]) == 1
    assert bin_before["scenes"][0]["placed_count"] == 0
    assert len(bin_before["shots"]) == 1
    assert len(bin_before["boards"]) == 1
    assert len(bin_before["dialogue"]) == 1

    # Lock Visuals & Effects track -> Auto-Assemble must respect locked track!
    client.patch(f"/api/timeline/tracks/{vfx_track['id']}", json={"is_locked": True})
    asm = client.post(f"/api/timeline/{pid}/sequences/{seq_id}/auto-assemble", json={"mode": "append_unplaced"}).json()
    assert asm["breakdown"]["scenes"] == 1
    assert asm["breakdown"]["shots"] == 1
    assert asm["breakdown"]["storyboards"] == 0  # skipped because vfx track was locked!
    assert asm["breakdown"]["dialogue"] == 1
    assert asm["breakdown"]["audio"] == 1

    # Unlock Visuals & Effects track and re-run auto-assemble -> places storyboard now
    client.patch(f"/api/timeline/tracks/{vfx_track['id']}", json={"is_locked": False})
    asm2 = client.post(f"/api/timeline/{pid}/sequences/{seq_id}/auto-assemble", json={"mode": "append_unplaced"}).json()
    assert asm2["breakdown"]["storyboards"] == 1

    # /bin now reports placed_count == 1
    bin_after = client.get(f"/api/timeline/{pid}/sequences/{seq_id}/bin").json()
    assert bin_after["scenes"][0]["placed_count"] == 1
    assert bin_after["shots"][0]["placed_count"] == 1

    # Batch Split + Push overlap mode test on Shot track
    tl_now = client.get(f"/api/timeline/{pid}/sequences/{seq_id}").json()
    placed_shot = next(e for e in tl_now["elements"] if e["track_id"] == shot_track["id"])
    mid_ms = (placed_shot["start_ms"] + placed_shot["end_ms"]) // 2
    split_res = client.patch(
        f"/api/timeline/{pid}/sequences/{seq_id}/clips/batch",
        json={"split_op": {"clip_id": placed_shot["id"], "split_ms": mid_ms}, "overlap_mode": "push"},
    )
    assert split_res.status_code == 200
    shot_clips = sorted(
        [e for e in split_res.json()["elements"] if e["track_id"] == shot_track["id"]],
        key=lambda x: x["start_ms"],
    )
    assert len(shot_clips) == 2
    c1, c2 = shot_clips[0], shot_clips[1]

    # Drag c1 right into c2 in Push mode -> c2 is pushed forward cleanly without 409!
    push_res = client.patch(
        f"/api/timeline/{pid}/sequences/{seq_id}/clips/batch",
        json={
            "updates": [{"id": c1["id"], "start_ms": c2["start_ms"] - 500, "end_ms": c2["start_ms"] + 1500}],
            "overlap_mode": "push",
        },
    )
    assert push_res.status_code == 200
    pushed_shots = sorted(
        [e for e in push_res.json()["elements"] if e["track_id"] == shot_track["id"]],
        key=lambda x: x["start_ms"],
    )
    assert pushed_shots[1]["start_ms"] >= pushed_shots[0]["end_ms"]

    # Ripple delete c1 -> shifts c2 earlier
    c2_before = pushed_shots[1]["start_ms"]
    rip_res = client.patch(
        f"/api/timeline/{pid}/sequences/{seq_id}/clips/batch",
        json={"deletes": [pushed_shots[0]["id"]], "overlap_mode": "ripple"},
    )
    assert rip_res.status_code == 200
    rem_shots = [e for e in rip_res.json()["elements"] if e["track_id"] == shot_track["id"]]
    assert len(rem_shots) == 1
    assert rem_shots[0]["start_ms"] < c2_before

    # Stack mode allows intentional overlapping clips on same track
    stk_res = client.patch(
        f"/api/timeline/{pid}/sequences/{seq_id}/clips/batch",
        json={
            "creates": [
                {"track_id": vfx_track["id"], "title": "Title Overlay", "start_ms": 0, "end_ms": 3000},
                {"track_id": vfx_track["id"], "title": "Dust Overlay", "start_ms": 500, "end_ms": 3500},
            ],
            "overlap_mode": "stack",
        },
    )
    assert stk_res.status_code == 200

    # Add ruler marker & verify EDL, FCPXML, CSV, SRT, VTT, JSON exports
    mk_res = client.post(
        f"/api/timeline/{pid}/sequences/{seq_id}/markers",
        json={"timestamp_ms": 1500, "label": "Tea Pour Beat"},
    )
    assert mk_res.status_code == 201

    edl_txt = client.get(f"/api/timeline/{pid}/sequences/{seq_id}/export?format=edl").text
    assert "TITLE:" in edl_txt
    assert "FROM CLIP NAME:" in edl_txt
    assert "Tea Pour Beat" in edl_txt

    fcpxml_txt = client.get(f"/api/timeline/{pid}/sequences/{seq_id}/export?format=fcpxml").text
    root = ET.fromstring(fcpxml_txt)
    assert root.tag == "fcpxml"

    csv_txt = client.get(f"/api/timeline/{pid}/sequences/{seq_id}/export?format=csv").text
    assert "Track,In TC,Out TC" in csv_txt

    srt_txt = client.get(f"/api/timeline/{pid}/sequences/{seq_id}/export?format=srt").content.decode("utf-8")
    assert "ఎగ్జామ్ టైమ్ అయింది!" in srt_txt

    vtt_txt = client.get(f"/api/timeline/{pid}/sequences/{seq_id}/export?format=vtt").content.decode("utf-8")
    assert "WEBVTT" in vtt_txt
    assert "ఎగ్జామ్ టైమ్ అయింది!" in vtt_txt
