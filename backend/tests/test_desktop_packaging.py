from __future__ import annotations

import importlib
import os
import re
import sqlite3
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient


def test_personal_storage_resolution_and_non_destructive_migration():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        tmp = Path(tmpdir)
        legacy_root = tmp / "legacy_data"
        target_root = tmp / "personal_studio"

        # Seed a mock legacy SQLite DB + project asset
        (legacy_root / "database").mkdir(parents=True, exist_ok=True)
        legacy_db = legacy_root / "database" / "mithramandali_studio.db"
        conn = sqlite3.connect(str(legacy_db))
        conn.execute("CREATE TABLE sample (id INTEGER PRIMARY KEY, name TEXT)")
        conn.execute("INSERT INTO sample (name) VALUES ('Midnight Chai Short')")
        conn.commit()
        conn.close()

        sample_asset = legacy_root / "projects" / "midnight-chai-short" / "assets" / "poster.txt"
        sample_asset.parent.mkdir(parents=True, exist_ok=True)
        sample_asset.write_text("poster-placeholder", encoding="utf-8")

        import app.config as cfg

        old_env = os.environ.get("MITHRAMANDALI_DATA_DIR")
        os.environ["MITHRAMANDALI_DATA_DIR"] = str(target_root)
        try:
            assert cfg.resolve_data_root() == target_root.resolve()
        finally:
            if old_env is None:
                os.environ.pop("MITHRAMANDALI_DATA_DIR", None)
            else:
                os.environ["MITHRAMANDALI_DATA_DIR"] = old_env

        # First migration copies DB + projects non-destructively
        res = cfg.migrate_legacy_data_if_needed(target_root=target_root, legacy_root=legacy_root)
        assert res["migrated"] is True
        target_db = target_root / "db" / "mithramandali_studio.db"
        assert target_db.exists()
        assert (target_root / "projects" / "midnight-chai-short" / "assets" / "poster.txt").exists()
        # Legacy untouched
        assert legacy_db.exists()

        # Verify copied SQLite content
        tconn = sqlite3.connect(str(target_db))
        row = tconn.execute("SELECT name FROM sample WHERE id = 1").fetchone()
        tconn.close()
        assert row and row[0] == "Midnight Chai Short"

        # Second call does NOT overwrite existing personal DB
        res2 = cfg.migrate_legacy_data_if_needed(target_root=target_root, legacy_root=legacy_root)
        assert res2["migrated"] is False
        assert res2["reason"] == "target_already_populated"


def test_zero_external_cdn_links_in_frontend_html():
    studio_root = Path(__file__).resolve().parents[2]
    index_html = studio_root / "frontend" / "index.html"
    assert index_html.exists()
    content = index_html.read_text(encoding="utf-8")
    # Ensure no external stylesheet/script CDN URLs
    assert not re.search(r'(src|href)\s*=\s*["\']https?://', content, re.IGNORECASE)
    assert "fonts.googleapis.com" not in content
    assert "fonts.gstatic.com" not in content

    dist_index = studio_root / "frontend" / "dist" / "index.html"
    if dist_index.exists():
        dist_content = dist_index.read_text(encoding="utf-8")
        assert not re.search(r'(src|href)\s*=\s*["\']https?://', dist_content, re.IGNORECASE)


def test_bundled_frontend_health_and_spa_fallback():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        tmp = Path(tmpdir)
        db_file = tmp / "db" / "test_desktop.db"
        db_file.parent.mkdir(parents=True, exist_ok=True)
        os.environ["MITHRAMANDALI_DB_URL"] = f"sqlite:///{db_file.as_posix()}"

        import app.config as cfg
        import app.database as db_mod
        import app.main as main_mod

        cfg.DATA_ROOT = tmp
        cfg.DB_PATH = db_file
        cfg.CONFIG_DIR = tmp / "config"
        cfg.LOGS_DIR = tmp / "logs"
        cfg.PROJECTS_DIR = tmp / "projects"
        cfg.STUDIO_LOG_PATH = cfg.LOGS_DIR / "studio.log"
        importlib.reload(db_mod)
        importlib.reload(main_mod)

        with TestClient(main_mod.app) as client:
            health = client.get("/api/health")
            assert health.status_code == 200
            payload = health.json()
            assert payload["status"] == "ok"
            assert "data_root" in payload
            assert "frontend_bundled" in payload

            # Unknown API path still returns 404 (not SPA HTML)
            missing_api = client.get("/api/does-not-exist-xyz")
            assert missing_api.status_code == 404

            # SPA fallback serves index.html when dist exists
            if payload["frontend_bundled"]:
                spa = client.get("/screenplay")
                assert spa.status_code == 200
                assert "text/html" in spa.headers.get("content-type", "")
        db_mod.engine.dispose()
