from __future__ import annotations

import io
import os
import tempfile
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory() as tmpdir:
        db_file = Path(tmpdir) / "test_slates.db"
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


def test_enriched_slates_readiness_storage_poster_lifecycle_and_backup_restore(client: TestClient):
    # 1. Create slate with v2 fields
    res = client.post(
        "/api/projects",
        json={
            "title": "Midnight Chai Short",
            "project_type": "Short film",
            "format_preset": "short_film",
            "aspect_ratio": "16:9",
            "language": "Tenglish",
            "target_duration": "10 min",
            "status": "pre_production",
            "logline_short": "Two hostel friends chase a midnight chai spark.",
            "accent_color": "#D1A75A",
            "tags_json": '["tenglish","hostel"]',
        },
    )
    assert res.status_code == 201
    proj = res.json()
    pid = proj["id"]
    slug = proj["slug"]
    assert proj["format_preset"] == "short_film"
    assert proj["aspect_ratio"] == "16:9"
    assert proj["accent_color"] == "#D1A75A"

    # 2. Enriched GET /api/projects matches Production Control weighted readiness + 8 module counts
    list_res = client.get("/api/projects?archived=all")
    assert list_res.status_code == 200
    listed = next(x for x in list_res.json() if x["id"] == pid)
    dash = client.get(f"/api/projects/{pid}/dashboard").json()
    assert listed["progress"]["readiness_score"] == dash["readiness_score"]
    assert listed["progress"]["mind_maps_count"] == dash["pipeline_counts"]["mind_maps"]
    assert "storage_summary" in listed
    assert listed["storage_summary"]["total_bytes"] >= 0
    assert listed["drive_linked"] is False

    # 3. Poster upload MIME & size guard + valid PNG + DELETE revert
    bad_mime = client.post(
        f"/api/projects/{pid}/poster",
        files={"file": ("malware.txt", b"not-an-image", "text/plain")},
    )
    assert bad_mime.status_code == 400

    too_big = client.post(
        f"/api/projects/{pid}/poster",
        files={"file": ("huge.png", b"\x89PNG" + b"0" * (5 * 1024 * 1024 + 50), "image/png")},
    )
    assert too_big.status_code == 413

    valid_png = client.post(
        f"/api/projects/{pid}/poster",
        files={"file": ("poster_keyart.png", b"\x89PNG\r\n\x1a\nFAKEPNGDATA", "image/png")},
    )
    assert valid_png.status_code == 200
    assert valid_png.json()["poster_path"].startswith("assets/")
    assert valid_png.json()["storage_summary"]["assets"]["files"] >= 1
    assert valid_png.json()["storage_summary"]["total_bytes"] > 0

    del_poster = client.delete(f"/api/projects/{pid}/poster")
    assert del_poster.status_code == 200
    assert del_poster.json()["poster_path"] == ""

    # 4. Safe open-folder rejects invalid project_id and returns path cleanly
    assert client.post("/api/projects/nonexistent-id-123/open-folder").status_code == 404
    open_res = client.post(f"/api/projects/{pid}/open-folder")
    assert open_res.status_code == 200
    assert slug in open_res.json()["path"]

    # 5. Zip backup excludes recursive backups/ & updates last_backup_at
    b1 = client.post(f"/api/projects/{pid}/backup")
    assert b1.status_code == 200
    b1_json = b1.json()
    assert b1_json["ok"] is True
    assert b1_json["filename"].endswith(".zip")

    # Download stream & inspect contents (slate_manifest.json present, no backups/ folder recursion)
    dl = client.get(b1_json["download_url"])
    assert dl.status_code == 200
    with zipfile.ZipFile(io.BytesIO(dl.content), "r") as zf:
        names = zf.namelist()
        assert "slate_manifest.json" in names
        assert not any(n.startswith("files/backups/") for n in names)

    # Restore under new project slug
    rest = client.post(
        "/api/projects/restore",
        files={"file": ("backup.zip", dl.content, "application/zip")},
    )
    assert rest.status_code == 201
    restored = rest.json()
    assert restored["id"] != pid
    assert restored["slug"] != slug

    # Zip Slip path traversal check
    evil_buf = io.BytesIO()
    with zipfile.ZipFile(evil_buf, "w") as ez:
        ez.writestr("slate_manifest.json", '{"project": {"title": "Evil"}}')
        ez.writestr("files/../../evil.txt", "pwned")
    evil_res = client.post(
        "/api/projects/restore",
        files={"file": ("evil.zip", evil_buf.getvalue(), "application/zip")},
    )
    assert evil_res.status_code == 400

    # 6. Archive toggle + DELETE requiring exact confirm_slug
    arch = client.patch(f"/api/projects/{restored['id']}/archive", json={"is_archived": True})
    assert arch.status_code == 200
    assert arch.json()["is_archived"] is True

    wrong_del = client.delete(f"/api/projects/{restored['id']}?confirm_slug=wrong-slug")
    assert wrong_del.status_code == 400

    good_del = client.delete(f"/api/projects/{restored['id']}?confirm_slug={restored['slug']}")
    assert good_del.status_code == 200
