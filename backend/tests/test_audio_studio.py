from __future__ import annotations

import io
import json
import math
import os
import sqlite3
import struct
import tempfile
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


def _make_wav_bytes(duration_sec: float = 1.6, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    n_frames = int(duration_sec * sample_rate)
    tone_frames = int(0.85 * sample_rate)
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for i in range(n_frames):
            if i < tone_frames:
                val = int(14000 * math.sin(2.0 * math.pi * 440.0 * i / sample_rate))
            else:
                val = 0  # silence tail for silencedetect
            frames.extend(struct.pack("<h", val))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_audio_studio.db"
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


def test_alembic_upgrade_preserves_existing_audio_rows():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        mig_db = Path(tmpdir) / "mig_audio.db"
        db_url = f"sqlite:///{mig_db.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = db_url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", db_url)

        try:
            command.upgrade(cfg, "i2f4a6b8d740")
            conn = sqlite3.connect(mig_db)
            try:
                conn.execute(
                    """
                    INSERT INTO projects (
                        id, slug, title, project_type, short_description, genre, language, status,
                        target_duration, creation_date, cover_image_path, is_archived,
                        last_opened_at, sync_version, created_at, updated_at
                    ) VALUES (
                        'proj-au-1', 'project_001_audio-test', 'Audio Mig Test', 'Short film',
                        '', 'Comedy', 'Tenglish', 'Pre-Production', '10 min', '2026-01-01', '', 0,
                        '2026-01-01T00:00:00+00:00', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO audio_tracks (
                        id, project_id, title, file_path, original_filename, mime_type,
                        duration_ms, notes, is_primary, sync_version, created_at, updated_at
                    ) VALUES (
                        'tr-legacy-1', 'proj-au-1', 'Legacy BGM', 'audio/legacy.wav', 'legacy.wav', 'audio/wav',
                        12500, 'Existing cue', 1, 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO audio_markers (
                        id, project_id, audio_track_id, timestamp_ms, title, description,
                        category, color, notes, sync_version, created_at, updated_at
                    ) VALUES (
                        'mk-legacy-1', 'proj-au-1', 'tr-legacy-1', 3200, 'Beat Drop', '',
                        'Music hit', '#D1A75A', '', 1, '2026-01-01T00:00:00+00:00', '2026-01-01T00:00:00+00:00'
                    )
                    """
                )
                conn.commit()
            finally:
                conn.close()

            command.upgrade(cfg, "j3a5b7c9e850")
            conn2 = sqlite3.connect(mig_db)
            try:
                tr_row = conn2.execute(
                    "SELECT title, role, peaks_json FROM audio_tracks WHERE id='tr-legacy-1'"
                ).fetchone()
                assert tr_row == ("Legacy BGM", "bgm_score", "[]")
                mk_row = conn2.execute(
                    "SELECT title, kind FROM audio_markers WHERE id='mk-legacy-1'"
                ).fetchone()
                assert mk_row == ("Beat Drop", "marker")
                tbl = conn2.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='screenplay_audio_locks'"
                ).fetchone()
                assert tbl is not None
            finally:
                conn2.close()
        finally:
            if prev_db_url is not None:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url
            else:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)


def test_audio_upload_rejects_bad_ext_and_streams_range(client: TestClient):
    proj_resp = client.post(
        "/api/projects",
        json={"title": "Audio Stage Film", "project_type": "Short film", "language": "Tenglish"},
    )
    assert proj_resp.status_code == 201
    proj_id = proj_resp.json()["id"]

    # Capabilities endpoint always succeeds
    cap_resp = client.get("/api/audio/capabilities")
    assert cap_resp.status_code == 200
    assert "ffmpeg" in cap_resp.json()

    # Reject disallowed extension (.exe)
    bad = client.post(
        f"/api/audio/{proj_id}/tracks",
        files={"file": ("virus.exe", b"MZ-not-audio", "application/octet-stream")},
    )
    assert bad.status_code == 400

    # Valid WAV upload computes peaks & duration
    wav_bytes = _make_wav_bytes(1.6, 16000)
    up = client.post(
        f"/api/audio/{proj_id}/tracks",
        data={"title": "Hostel Alarm Cue", "role": "bgm_score"},
        files={"file": ("hostel_alarm.wav", wav_bytes, "audio/wav")},
    )
    assert up.status_code == 201
    tr = up.json()
    assert tr["title"] == "Hostel Alarm Cue"
    assert tr["duration_ms"] >= 1500
    assert tr["duration_sec"] >= 1.5
    assert tr["sample_rate"] == 16000
    peaks = json.loads(tr["peaks_json"])
    assert len(peaks) > 10

    # HTTP Range 206 streaming
    r_full = client.get(f"/api/audio/{proj_id}/tracks/{tr['id']}/stream")
    assert r_full.status_code == 200
    assert len(r_full.content) == len(wav_bytes)

    r_part = client.get(
        f"/api/audio/{proj_id}/tracks/{tr['id']}/stream",
        headers={"Range": "bytes=0-1023"},
    )
    assert r_part.status_code == 206
    assert r_part.headers["Content-Range"].startswith(f"bytes 0-1023/{len(wav_bytes)}")
    assert len(r_part.content) == 1024

    r_bad_range = client.get(
        f"/api/audio/{proj_id}/tracks/{tr['id']}/stream",
        headers={"Range": f"bytes={len(wav_bytes) + 100}-"},
    )
    assert r_bad_range.status_code == 416


def test_scan_local_spotting_locks_analyze_spawn_shot_and_exports(client: TestClient):
    proj = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Audio", "project_type": "Short film", "language": "Telugu"},
    ).json()
    proj_id = proj["id"]

    # Create an Idea Vault voice spark attachment via the real Story Lab attachment endpoint
    idea_resp = client.post(
        "/api/ideas",
        json={
            "project_id": proj_id,
            "title": "Ram Morning Panic Voice",
            "category": "dialogue",
            "content": "ఎగ్జామ్ టైమ్ అయింది!",
        },
    )
    assert idea_resp.status_code == 201
    idea_id = idea_resp.json()["id"]
    att_resp = client.post(
        f"/api/story-lab/{proj_id}/ideas/{idea_id}/attachments",
        files={"file": ("spark_ram_line.wav", _make_wav_bytes(1.6, 16000), "audio/wav")},
    )
    assert att_resp.status_code == 200

    scan = client.post(f"/api/audio/{proj_id}/scan-local")
    assert scan.status_code == 200
    assert scan.json()["imported_count"] == 1
    scanned_track = scan.json()["tracks"][0]
    assert scanned_track["source_type"] == "idea_vault"
    assert scanned_track["role"] == "voice_spark"
    track_id = scanned_track["id"]

    # Second scan should not duplicate
    scan2 = client.post(f"/api/audio/{proj_id}/scan-local")
    assert scan2.status_code == 200
    assert scan2.json()["imported_count"] == 0

    # Create a Screenplay scene with Telugu dialogue + SFX inline cue
    sc = client.post(
        f"/api/projects/{proj_id}/scenes",
        json={
            "scene_number": 1,
            "scene_title": "Hostel Wakeup",
            "slugline": "INT. HOSTEL ROOM - DAY",
        },
    )
    assert sc.status_code == 201
    sid = sc.json()["id"]
    els_put = client.put(
        f"/api/scenes/{sid}/elements",
        json=[
            {"element_type": "action", "content": "[[SFX: Alarm Buzz]] Ram jumps out of bed."},
            {"element_type": "character", "content": "RAM", "extension": ""},
            {"element_type": "dialogue", "content": "ఎగ్జామ్ టైమ్ అయింది!"},
        ],
    )
    assert els_put.status_code == 200

    queue = client.get(f"/api/audio/{proj_id}/spotting-queue")
    assert queue.status_code == 200
    q_data = queue.json()
    assert len(q_data["dialogue_lines"]) == 1
    assert q_data["dialogue_lines"][0]["character"] == "RAM"
    assert "ఎగ్జామ్ టైమ్ అయింది!" in q_data["dialogue_lines"][0]["text"]
    assert len(q_data["cues"]) == 1
    assert q_data["cues"][0]["cue_type"] == "SFX"

    # Lock dialogue line to waveform span 0.15s -> 1.15s
    line = q_data["dialogue_lines"][0]
    lk_resp = client.post(
        f"/api/audio/{proj_id}/locks",
        json={
            "track_id": track_id,
            "scene_id": line["scene_id"],
            "line_ref": line["line_ref"],
            "character_name": line["character"],
            "line_text": line["text"],
            "start_sec": 0.15,
            "end_sec": 1.15,
        },
    )
    assert lk_resp.status_code == 201
    lock_id = lk_resp.json()["id"]

    # Workspace reflects lock + mirrored dialogue_lock marker
    ws = client.get(f"/api/projects/{proj_id}/audio").json()
    assert len(ws["locks"]) == 1
    assert any(m["category"] == "dialogue_lock" and m["timestamp_ms"] == 150 for m in ws["markers"])

    # Run Analyze (all modes must succeed non-crashing even if optional librosa/whisper absent)
    an_resp = client.post(
        f"/api/audio/{proj_id}/tracks/{track_id}/analyze",
        json={"mode": "all", "silence_db": -35.0, "min_silence_sec": 0.3},
    )
    assert an_resp.status_code == 200
    assert "results" in an_resp.json()

    # Add a marker & spawn Shot List entry
    mk = client.post(
        f"/api/audio/tracks/{track_id}/markers",
        json={
            "kind": "marker",
            "timestamp_ms": 500,
            "title": "Mug Smash",
            "category": "hit",
            "scene_id": line["scene_id"],
        },
    ).json()

    spawn = client.post(f"/api/audio/{proj_id}/markers/{mk['id']}/spawn-shot")
    assert spawn.status_code == 200
    shot_id = spawn.json()["shot_id"]
    assert shot_id

    shots = client.get(f"/api/projects/{proj_id}/shots").json()
    assert any(s["id"] == shot_id and s["audio_marker_id"] == mk["id"] for s in shots)

    # Exports (CSV, EDL, Audacity, UTF-8 Telugu SRT, VTT, JSON)
    for fmt, check_str in [
        ("csv", "Mug Smash"),
        ("edl", "CMX" if False else "FROM CLIP NAME"),
        ("audacity", "Mug Smash"),
        ("srt", "ఎగ్జామ్ టైమ్ అయింది!"),
        ("vtt", "WEBVTT"),
        ("json", "ఎగ్జామ్ టైమ్ అయింది!"),
    ]:
        ex = client.get(f"/api/audio/{proj_id}/tracks/{track_id}/export?format={fmt}&fps=24")
        assert ex.status_code == 200
        text = ex.content.decode("utf-8")
        assert check_str in text

    # Unlock dialogue timing cleans up lock + mirrored marker
    unlk = client.delete(f"/api/audio/locks/{lock_id}")
    assert unlk.status_code == 200
    ws_after = client.get(f"/api/projects/{proj_id}/audio").json()
    assert len(ws_after["locks"]) == 0
