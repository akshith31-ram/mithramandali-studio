from __future__ import annotations

import json
import logging
import os
import shutil
import sqlite3
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

STUDIO_ROOT = Path(__file__).resolve().parents[2]
LEGACY_DATA_ROOT = STUDIO_ROOT / "data"
STUDIO_HOME_POINTER = STUDIO_ROOT / "studio_home.json"

# Load local .env files if present (root or backend), without overriding explicit env vars
load_dotenv(STUDIO_ROOT / ".env", override=False)
load_dotenv(STUDIO_ROOT / "backend" / ".env", override=False)


def get_default_personal_data_root() -> Path:
    user_profile = os.environ.get("USERPROFILE") or str(Path.home())
    return Path(user_profile) / "Documents" / "MithramandaliStudio"


def resolve_data_root() -> Path:
    env_dir = (os.environ.get("MITHRAMANDALI_DATA_DIR") or "").strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    if STUDIO_HOME_POINTER.exists():
        try:
            ptr = json.loads(STUDIO_HOME_POINTER.read_text(encoding="utf-8"))
            custom = str(ptr.get("data_root") or "").strip()
            if custom:
                return Path(custom).expanduser().resolve()
        except Exception:
            pass
    return get_default_personal_data_root().resolve()


DATA_ROOT = resolve_data_root()
DATABASE_DIR = DATA_ROOT / "db"
CONFIG_DIR = DATA_ROOT / "config"
LOGS_DIR = DATA_ROOT / "logs"
WEBVIEW_PROFILE_DIR = DATA_ROOT / "webview_profile"
PROJECTS_DIR = DATA_ROOT / "projects"

DB_PATH = DATABASE_DIR / "mithramandali_studio.db"
APP_SETTINGS_PATH = CONFIG_DIR / "studio_prefs.json"
SECRETS_LOCAL_PATH = CONFIG_DIR / "secrets.local.json"
GOOGLE_CONFIG_PATH = CONFIG_DIR / "google_workspace_config.json"
GOOGLE_TOKENS_PATH = CONFIG_DIR / "google_workspace_tokens.json"
STUDIO_LOG_PATH = LOGS_DIR / "studio.log"

PROJECT_SUBFOLDERS = ("audio", "assets", "storyboards", "exports", "backups")

DEFAULT_APP_SETTINGS: dict[str, Any] = {
    "theme": "dark",
    "palette": "mithra-obsidian",
    "font_pairing": "editorial-cinema",
    "autosave_enabled": True,
    "autosave_delay_ms": 900,
    "default_language": "Tenglish",
    "screenplay_font_size_px": 14,
    "default_paper_size": "A4",
    "default_currency": "INR",
    "default_timezone": "Asia/Kolkata",
    "reduced_motion_override": False,
    "ai_confirm_before_writes": True,
    "ai": {
        "enabled": False,
        "provider": "none",  # none | gemini | openai_compatible | ollama
        "gemini_api_key": "",
        "gemini_model": "gemini-2.5-flash",
        "openai_base_url": "https://api.openai.com/v1",
        "openai_api_key": "",
        "openai_model": "gpt-4o-mini",
        "ollama_base_url": "http://127.0.0.1:11434/v1",
        "ollama_model": "llama3.1",
        "temperature": 0.7,
        "max_context_tokens": 8000,
    },
}


def get_google_env_defaults() -> dict[str, str]:
    return {
        "client_id": os.environ.get("GOOGLE_CLIENT_ID", "").strip(),
        "client_secret": os.environ.get("GOOGLE_CLIENT_SECRET", "").strip(),
        "redirect_uri": os.environ.get(
            "GOOGLE_REDIRECT_URI", "http://localhost:8000/api/google/oauth/callback"
        ).strip(),
        "frontend_url": os.environ.get("FRONTEND_APP_URL", "http://localhost:5173").strip(),
    }


def ensure_studio_directories() -> None:
    DATABASE_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)


def ensure_project_directories(project_slug: str) -> Path:
    ensure_studio_directories()
    project_dir = PROJECTS_DIR / project_slug
    project_dir.mkdir(parents=True, exist_ok=True)
    for sub in PROJECT_SUBFOLDERS:
        (project_dir / sub).mkdir(parents=True, exist_ok=True)
    return project_dir


def get_studio_logger() -> logging.Logger:
    ensure_studio_directories()
    logger = logging.getLogger("mithramandali_studio")
    if not logger.handlers:
        logger.setLevel(logging.INFO)
        handler = RotatingFileHandler(
            STUDIO_LOG_PATH, maxBytes=2 * 1024 * 1024, backupCount=3, encoding="utf-8"
        )
        fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s")
        handler.setFormatter(fmt)
        logger.addHandler(handler)
    return logger


def _safe_sqlite_backup(src_db: Path, dst_db: Path) -> None:
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    src_conn = sqlite3.connect(str(src_db))
    dst_conn = sqlite3.connect(str(dst_db))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()


def migrate_legacy_data_if_needed(target_root: Path | None = None, legacy_root: Path | None = None) -> dict[str, Any]:
    """Non-destructively copies repo ./data/ into personal storage root if target DB does not exist yet."""
    target = (target_root or DATA_ROOT).resolve()
    legacy = (legacy_root or LEGACY_DATA_ROOT).resolve()
    if target == legacy or not legacy.exists():
        return {"migrated": False, "reason": "no_legacy_needed"}

    target_db = target / "db" / "mithramandali_studio.db"
    if target_db.exists() and target_db.stat().st_size > 0:
        return {"migrated": False, "reason": "target_already_populated"}

    legacy_db = legacy / "database" / "mithramandali_studio.db"
    if not legacy_db.exists():
        legacy_db = legacy / "db" / "mithramandali_studio.db"

    copied_items: list[str] = []
    (target / "db").mkdir(parents=True, exist_ok=True)
    (target / "config").mkdir(parents=True, exist_ok=True)
    (target / "logs").mkdir(parents=True, exist_ok=True)
    (target / "projects").mkdir(parents=True, exist_ok=True)

    if legacy_db.exists():
        _safe_sqlite_backup(legacy_db, target_db)
        copied_items.append("db/mithramandali_studio.db")

    legacy_projects = legacy / "projects"
    if legacy_projects.exists():
        shutil.copytree(legacy_projects, target / "projects", dirs_exist_ok=True)
        copied_items.append("projects/")

    # Migrate preferences & local optional configs non-destructively
    for src_rel, dst_rel in (
        ("database/app_settings.json", "config/studio_prefs.json"),
        ("config/studio_prefs.json", "config/studio_prefs.json"),
        ("database/google_workspace_config.json", "config/google_workspace_config.json"),
        ("database/google_workspace_tokens.json", "config/google_workspace_tokens.json"),
    ):
        src_file = legacy / src_rel
        dst_file = target / dst_rel
        if src_file.exists() and not dst_file.exists():
            shutil.copy2(src_file, dst_file)
            copied_items.append(dst_rel)

    return {"migrated": bool(copied_items), "target": str(target), "copied": copied_items}


def load_app_settings() -> dict[str, Any]:
    ensure_studio_directories()
    if not APP_SETTINGS_PATH.exists():
        # Legacy fallback check inside DATA_ROOT/database/
        old_path = DATA_ROOT / "database" / "app_settings.json"
        if old_path.exists():
            shutil.copy2(old_path, APP_SETTINGS_PATH)
        else:
            save_app_settings(DEFAULT_APP_SETTINGS)
            return json.loads(json.dumps(DEFAULT_APP_SETTINGS))
    try:
        raw = json.loads(APP_SETTINGS_PATH.read_text(encoding="utf-8"))
    except Exception:
        return json.loads(json.dumps(DEFAULT_APP_SETTINGS))
    merged = json.loads(json.dumps(DEFAULT_APP_SETTINGS))
    for k, v in raw.items():
        if k == "ai" and isinstance(v, dict):
            merged["ai"].update(v)
        else:
            merged[k] = v
    # Overlay private secrets.local.json if present (never overwriting non-empty inline values)
    if SECRETS_LOCAL_PATH.exists():
        try:
            sec = json.loads(SECRETS_LOCAL_PATH.read_text(encoding="utf-8"))
            if isinstance(sec, dict):
                for sk in ("gemini_api_key", "openai_api_key"):
                    if sec.get(sk) and not merged["ai"].get(sk):
                        merged["ai"][sk] = sec[sk]
        except Exception:
            pass
    return merged


def save_app_settings(settings: dict[str, Any]) -> dict[str, Any]:
    ensure_studio_directories()
    prefs = json.loads(json.dumps(settings))
    ai_block = prefs.get("ai") if isinstance(prefs.get("ai"), dict) else {}
    secrets: dict[str, str] = {}
    for sk in ("gemini_api_key", "openai_api_key"):
        val = str(ai_block.get(sk) or "").strip()
        if val:
            secrets[sk] = val
        if sk in ai_block:
            ai_block[sk] = ""
    if secrets:
        SECRETS_LOCAL_PATH.write_text(json.dumps(secrets, indent=2), encoding="utf-8")
    elif SECRETS_LOCAL_PATH.exists():
        SECRETS_LOCAL_PATH.unlink(missing_ok=True)
    APP_SETTINGS_PATH.write_text(
        json.dumps(prefs, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return settings
