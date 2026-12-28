from __future__ import annotations

import io
import os
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from openpyxl import load_workbook
import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_export_center.db"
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


def test_alembic_q0b2d4f6a530_creates_export_records():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "migrate_exports.db"
        url = f"sqlite:///{db_file.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = url

        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", url)
        try:
            command.upgrade(cfg, "p9a1c3d5e420")
            command.upgrade(cfg, "q0b2d4f6a530")
            conn = sqlite3.connect(db_file)
            tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
            conn.close()
            assert "export_records" in tables
        finally:
            if prev_db_url is None:
                os.environ.pop("MITHRAMANDALI_DB_URL", None)
            else:
                os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url


def test_export_center_preflight_binder_xlsx_nle_backup_and_dryrun_restore(client: TestClient):
    proj = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Short", "project_type": "Short film", "language": "Tenglish"},
    ).json()
    pid = proj["id"]

    # Seed Character, Scene with Telugu script, Shot, Storyboard panel, Task
    client.post(f"/api/projects/{pid}/characters", json={"name": "Raju", "role": "Protagonist"})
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
            {"element_type": "character", "content": "RAM"},
            {"element_type": "dialogue", "content": "ఒరేయ్ రమణ, ఎగ్జామ్ టైమ్ అయింది!"},
        ],
    )
    sh = client.post(
        f"/api/projects/{pid}/shots",
        json={"scene_id": sc["id"], "shot_code": "1A", "title": "Hostel Desk Close-up", "estimated_duration_sec": 6},
    ).json()
    client.post(
        f"/api/projects/{pid}/storyboards",
        json={"shot_id": sh["id"], "scene_id": sc["id"], "panel_number": 1, "shot_number_label": "1A", "title": "Hostel Desk"},
    )
    client.post(
        f"/api/projects/{pid}/tasks",
        json={"title": "Test Kettle Foley", "department": "Sound", "priority": "High", "estimated_cost": 1200},
    )

    # 1. Preflight check
    pre = client.get(f"/api/exports/{pid}/preflight").json()
    assert pre["telugu_detected"] is True
    assert pre["counts"]["scenes"] == 1
    assert pre["counts"]["shots"] == 1
    assert pre["counts"]["storyboards"] == 1
    assert any("RAM" in w["label"] or "P1" in w["label"] for w in pre["warnings"])

    # 2. Master Binder (Print HTML + Deliverables ZIP)
    html_resp = client.post(
        f"/api/exports/{pid}/master-binder",
        json={
            "sections": ["cover", "story_bible", "screenplay", "shot_list", "storyboard", "call_sheet", "progress_report"],
            "output_mode": "print_html",
            "paper_size": "A4",
            "watermark": "DRAFT v1",
            "save_to_exports": True,
        },
    )
    assert html_resp.status_code == 200
    assert "ఎగ్జామ్ టైమ్ అయింది!" in html_resp.text
    assert "DRAFT v1" in html_resp.text

    zip_resp = client.post(
        f"/api/exports/{pid}/master-binder",
        json={
            "sections": ["cover", "story_bible", "screenplay", "shot_list", "storyboard", "call_sheet", "progress_report"],
            "output_mode": "deliverables_zip",
            "save_to_exports": True,
        },
    )
    assert zip_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zip_resp.content), "r") as zf:
        names = zf.namelist()
        assert any(n.startswith("01_Story_Bible/") for n in names)
        assert any(n.startswith("02_Screenplay/") and n.endswith(".fdx") for n in names)
        assert any(n.startswith("03_Production_Pack/") and n.endswith(".xlsx") for n in names)
        assert any(n.startswith("04_NLE_Handoff/") and n.endswith(".fcpxml") for n in names)

    # 3. Excel Production Workbook (.xlsx)
    xlsx_resp = client.get(f"/api/exports/{pid}/production-workbook.xlsx?save=true")
    assert xlsx_resp.status_code == 200
    wb = load_workbook(io.BytesIO(xlsx_resp.content), data_only=False)
    assert wb.sheetnames == ["Summary", "Shot List", "Beat Sheet", "Production Tasks & Budget", "Characters & Locations"]
    assert str(wb["Shot List"]["I2"].value).startswith("=SUM(")
    assert str(wb["Summary"]["B8"].value).startswith("=COUNTIF(")
    assert str(wb["Summary"]["B9"].value).startswith("='Production Tasks & Budget'")

    # 4. Centralized Deliverables (.fdx, EDL, FCPXML, SRT, ICS)
    for kind in ("screenplay-fdx", "nle-edl", "nle-fcpxml", "nle-srt", "shoot-ics"):
        r = client.get(f"/api/exports/{pid}/deliverable/{kind}")
        assert r.status_code == 200
        assert len(r.content) > 20

    # 5. Checksummed Backups & Dry-Run Restore (incl Zip Slip guard)
    full_zip = client.post(f"/api/exports/{pid}/backup", json={"mode": "full", "save_copy_in_backups": True})
    assert full_zip.status_code == 200
    with zipfile.ZipFile(io.BytesIO(full_zip.content), "r") as zf:
        assert "slate_manifest.json" in zf.namelist()
        assert not any(n.startswith("files/backups/") for n in zf.namelist())

    meta_zip = client.post(f"/api/exports/{pid}/backup", json={"mode": "metadata_only", "save_copy_in_backups": False})
    assert meta_zip.status_code == 200
    with zipfile.ZipFile(io.BytesIO(meta_zip.content), "r") as zf:
        assert not any(n.startswith("files/") for n in zf.namelist())

    # Zip Slip rejection
    evil_buf = io.BytesIO()
    with zipfile.ZipFile(evil_buf, "w") as zf:
        zf.writestr("../evil.txt", "bad")
    bad_inspect = client.post("/api/exports/restore/inspect", files={"file": ("evil.zip", evil_buf.getvalue(), "application/zip")})
    assert bad_inspect.status_code == 400

    # Valid dry-run inspect & confirm restore into new slate
    inspect_resp = client.post("/api/exports/restore/inspect", files={"file": ("backup.zip", full_zip.content, "application/zip")})
    assert inspect_resp.status_code == 200
    insp = inspect_resp.json()
    assert insp["source_title"] == "Midnight Chai Short"
    assert insp["restore_token"]

    confirm_resp = client.post(
        "/api/exports/restore/confirm",
        json={"restore_token": insp["restore_token"], "new_title": "Midnight Chai Restored Copy"},
    )
    assert confirm_resp.status_code == 201
    restored = confirm_resp.json()
    assert restored["id"] != pid
    assert restored["title"] == "Midnight Chai Restored Copy"

    # Original Midnight Chai Short remains untouched
    orig_check = client.get(f"/api/projects/{pid}").json()
    assert orig_check["title"] == "Midnight Chai Short"

    # 6. Export History & Reveal guard
    hist = client.get(f"/api/exports/{pid}/history").json()
    assert len(hist) >= 4
    rec_id = hist[0]["id"]
    dl = client.get(f"/api/exports/download/{rec_id}")
    assert dl.status_code == 200

    bad_reveal = client.post("/api/exports/nonexistent-id-999/reveal")
    assert bad_reveal.status_code == 404
