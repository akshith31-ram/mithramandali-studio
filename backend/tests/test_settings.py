from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_settings.db"
        os.environ["MITHRAMANDALI_DB_URL"] = f"sqlite:///{db_file.as_posix()}"

        import importlib
        import app.config as cfg
        import app.database as db_mod
        import app.services.storage as storage_mod
        import app.main as main_mod

        cfg.DATA_ROOT = Path(tmpdir)
        cfg.DB_PATH = db_file
        cfg.PROJECTS_DIR = Path(tmpdir) / "projects"
        cfg.DATABASE_DIR = Path(tmpdir) / "database"
        cfg.CONFIG_DIR = Path(tmpdir) / "config"
        cfg.LOGS_DIR = Path(tmpdir) / "logs"
        cfg.WEBVIEW_PROFILE_DIR = Path(tmpdir) / "webview_profile"
        cfg.APP_SETTINGS_PATH = cfg.CONFIG_DIR / "studio_prefs.json"
        cfg.SECRETS_LOCAL_PATH = cfg.CONFIG_DIR / "secrets.local.json"
        cfg.GOOGLE_CONFIG_PATH = cfg.CONFIG_DIR / "google_workspace_config.json"
        cfg.GOOGLE_TOKENS_PATH = cfg.CONFIG_DIR / "google_workspace_tokens.json"
        cfg.STUDIO_LOG_PATH = cfg.LOGS_DIR / "studio.log"
        cfg.STUDIO_HOME_POINTER = Path(tmpdir) / "studio_home.json"
        importlib.reload(db_mod)
        importlib.reload(storage_mod)
        importlib.reload(main_mod)

        with TestClient(main_mod.app) as c:
            yield c
        db_mod.engine.dispose()


def test_settings_preferences_bounds_and_secret_stripped_export(client: TestClient):
    # Bounds checks
    bad_delay = client.put("/api/settings", json={"autosave_delay_ms": 100})
    assert bad_delay.status_code == 422

    bad_font = client.put("/api/settings", json={"screenplay_font_size_px": 40})
    assert bad_font.status_code == 422

    # Valid update with secret API keys
    saved = client.put(
        "/api/settings",
        json={
            "palette": "35mm-noir",
            "font_pairing": "linear-precision",
            "autosave_delay_ms": 1200,
            "screenplay_font_size_px": 16,
            "default_paper_size": "Letter",
            "default_currency": "USD",
            "default_timezone": "Asia/Kolkata",
            "ai": {
                "enabled": True,
                "provider": "gemini",
                "gemini_api_key": "AIzaSySuperSecretDummyKey12345",
                "openai_api_key": "sk-SuperSecretOpenAIKey98765",
            },
        },
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["palette"] == "35mm-noir"
    assert body["screenplay_font_size_px"] == 16
    assert body["default_paper_size"] == "Letter"
    assert body["ai"]["has_gemini_key"] is True
    assert "SuperSecret" not in json.dumps(body)

    # Export strictly strips secrets & masked keys
    exp = client.get("/api/settings/export")
    assert exp.status_code == 200
    exp_json = exp.json()
    serialized = json.dumps(exp_json)
    assert "SuperSecret" not in serialized
    assert "gemini_api_key" not in exp_json["ai"]
    assert "openai_api_key" not in exp_json["ai"]
    assert "gemini_api_key_masked" not in exp_json["ai"]

    # Import back non-secret settings
    exp_json["default_paper_size"] = "A4"
    imp = client.post("/api/settings/import", json=exp_json)
    assert imp.status_code == 200
    assert imp.json()["default_paper_size"] == "A4"

    # Clear key cleanly
    cleared = client.delete("/api/settings/ai/key?provider=all")
    assert cleared.status_code == 200
    assert cleared.json()["ai"]["has_gemini_key"] is False
    assert cleared.json()["ai"]["has_openai_key"] is False


def test_ai_probe_ollama_discovery_diagnostics_and_slate_single_source_of_truth(client: TestClient):
    # Offline AI test succeeds cleanly
    off_probe = client.post("/api/settings/ai/test", json={"provider": "offline"})
    assert off_probe.status_code == 200
    assert off_probe.json()["ok"] is True
    assert off_probe.json()["provider"] == "offline"

    # Missing Gemini key fails clearly without crashing
    gem_probe = client.post("/api/settings/ai/test", json={"provider": "gemini", "gemini_api_key": ""})
    assert gem_probe.status_code == 200
    assert gem_probe.json()["ok"] is False

    # Ollama offline discovery handles closed port gracefully; blocks external SSRF host
    bad_host = client.get("/api/settings/ai/ollama-models?base_url=http://evil.example.com:11434")
    assert bad_host.status_code == 400

    local_ollama = client.get("/api/settings/ai/ollama-models?base_url=http://127.0.0.1:19999/v1")
    assert local_ollama.status_code == 200
    assert local_ollama.json()["ok"] is False
    assert local_ollama.json()["models"] == []

    # Active Project single source of truth sync
    proj = client.post("/api/projects", json={"title": "Midnight Chai Short", "aspect_ratio": "16:9"}).json()
    pid = proj["id"]
    up = client.patch(
        f"/api/projects/{pid}/settings",
        json={"default_fps": 30, "aspect_ratio": "2.39:1", "language": "Telugu", "target_duration": "12 min"},
    )
    assert up.status_code == 200
    refreshed = client.get(f"/api/projects/{pid}").json()
    assert refreshed["aspect_ratio"] == "2.39:1"
    assert refreshed["language"] == "Telugu"
    assert refreshed["target_duration"] == "12 min"
    assert refreshed["settings"]["default_fps"] == 30

    # Diagnostics, integrity check, open-data-dir, Google credentials clear
    diag = client.get("/api/settings/diagnostics")
    assert diag.status_code == 200
    djson = diag.json()
    assert "sqlite" in djson
    assert "storage" in djson
    assert any(c["key"] == "openpyxl" and c["ready"] is True for c in djson["capabilities"])

    chk = client.post("/api/settings/diagnostics/sqlite-check", json={"vacuum": True})
    assert chk.status_code == 200
    assert chk.json()["ok"] is True
    assert chk.json()["integrity"] == "ok"

    odir = client.post("/api/settings/diagnostics/open-data-dir")
    assert odir.status_code == 200
    assert odir.json()["ok"] is True

    clr_gw = client.delete("/api/google/credentials")
    assert clr_gw.status_code == 200
    assert clr_gw.json()["ok"] is True
    assert clr_gw.json()["data"]["configured"] is False
