from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any

import app.config as app_cfg

MAX_BACKUPS_TO_KEEP = 10
BACKUP_PREFIX = "mithramandali_studio_"
BACKUP_EXT = ".db"

_LAST_STATUS: dict[str, Any] = {
    "primary_dir": "",
    "secondary_dir": "",
    "last_backup_at": None,
    "backup_count": 0,
    "notice": None,
    "warning": None,
}


def get_primary_backup_dir(db_path: Path | None = None) -> Path:
    base = (db_path or app_cfg.DB_PATH).parent
    return base / "backups"


def get_backup_settings_path() -> Path:
    return app_cfg.CONFIG_DIR / "backup_settings.json"


def load_backup_settings(settings_path: Path | None = None) -> dict[str, str]:
    path = settings_path or get_backup_settings_path()
    if not path.exists():
        return {"secondary_backup_dir": ""}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        sec = str(data.get("secondary_backup_dir") or "").strip()
        return {"secondary_backup_dir": sec}
    except Exception:
        return {"secondary_backup_dir": ""}


def save_backup_settings(secondary_backup_dir: str, settings_path: Path | None = None) -> dict[str, str]:
    path = settings_path or get_backup_settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    cleaned = (secondary_backup_dir or "").strip()
    payload = {"secondary_backup_dir": cleaned}
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    _LAST_STATUS["secondary_dir"] = cleaned
    return payload


def _list_backups(backup_dir: Path) -> list[Path]:
    if not backup_dir.exists():
        return []
    files = [
        p
        for p in backup_dir.iterdir()
        if p.is_file() and p.name.startswith(BACKUP_PREFIX) and p.name.endswith(BACKUP_EXT)
    ]
    files.sort(key=lambda p: (p.stat().st_mtime, p.name), reverse=True)
    return files


def _prune_old_backups(backup_dir: Path, keep: int = MAX_BACKUPS_TO_KEEP) -> int:
    removed = 0
    for old_file in _list_backups(backup_dir)[keep:]:
        try:
            old_file.unlink()
            removed += 1
        except Exception:
            pass
    return removed


def _sqlite_backup_wal_safe(src_db: Path, dst_db: Path) -> None:
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    src_conn = sqlite3.connect(str(src_db), timeout=15.0)
    try:
        dst_conn = sqlite3.connect(str(dst_db), timeout=15.0)
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
    finally:
        src_conn.close()


def _is_secondary_drive_connected(secondary_dir: str) -> bool:
    p = Path(secondary_dir)
    if os.path.exists(secondary_dir):
        return True
    if p.drive:
        root = p.drive + os.sep
        return os.path.exists(root)
    parent = p.parent
    return str(parent) != str(p) and parent.exists()


def _make_backup_filename(now: datetime | None = None) -> str:
    ts = (now or datetime.now()).strftime("%Y-%m-%d_%H-%M-%S")
    return f"{BACKUP_PREFIX}{ts}{BACKUP_EXT}"


def run_startup_backup(
    db_path: Path | None = None,
    primary_backup_dir: Path | None = None,
    secondary_backup_dir: str | None = None,
    keep: int = MAX_BACKUPS_TO_KEEP,
) -> dict[str, Any]:
    logger = app_cfg.get_studio_logger()
    src_db = db_path or app_cfg.DB_PATH
    primary_dir = primary_backup_dir or get_primary_backup_dir(src_db)
    sec_dir = (
        secondary_backup_dir.strip()
        if secondary_backup_dir is not None
        else load_backup_settings().get("secondary_backup_dir", "")
    )

    warning: str | None = None
    notice: str | None = None
    last_backup_at: str | None = None
    backup_name = _make_backup_filename()

    if not src_db.exists():
        result = {
            "primary_dir": str(primary_dir),
            "secondary_dir": sec_dir,
            "last_backup_at": None,
            "backup_count": 0,
            "notice": None,
            "warning": None,
        }
        _LAST_STATUS.clear()
        _LAST_STATUS.update(result)
        return result

    # 1) Primary automatic local backup (WAL-safe sqlite3.backup)
    try:
        primary_dir.mkdir(parents=True, exist_ok=True)
        dst_primary = primary_dir / backup_name
        _sqlite_backup_wal_safe(src_db, dst_primary)
        _prune_old_backups(primary_dir, keep=keep)
        last_backup_at = datetime.now().isoformat(timespec="seconds")
        logger.info("Startup DB backup created: %s", dst_primary)
    except Exception as exc:
        warning = f"Local database backup failed: {exc}"
        logger.warning(warning)

    # 2) Optional secondary backup folder (e.g., USB pen drive)
    if sec_dir:
        try:
            if _is_secondary_drive_connected(sec_dir):
                sec_path = Path(sec_dir)
                sec_path.mkdir(parents=True, exist_ok=True)
                dst_secondary = sec_path / backup_name
                _sqlite_backup_wal_safe(src_db, dst_secondary)
                _prune_old_backups(sec_path, keep=keep)
                logger.info("Secondary DB backup created: %s", dst_secondary)
            else:
                notice = "Secondary backup drive not connected — saved locally"
                logger.warning("Secondary backup folder not connected: %s", sec_dir)
        except Exception as exc:
            notice = f"Secondary backup failed — saved locally ({exc})"
            logger.warning("Secondary DB backup failed (%s): %s", sec_dir, exc)

    backup_count = len(_list_backups(primary_dir))
    result = {
        "primary_dir": str(primary_dir),
        "secondary_dir": sec_dir,
        "last_backup_at": last_backup_at,
        "backup_count": backup_count,
        "notice": notice,
        "warning": warning,
    }
    _LAST_STATUS.clear()
    _LAST_STATUS.update(result)
    return result


def get_backup_status() -> dict[str, Any]:
    primary_dir = get_primary_backup_dir()
    sec_dir = load_backup_settings().get("secondary_backup_dir", "")
    backups = _list_backups(primary_dir)
    last_backup_at = _LAST_STATUS.get("last_backup_at")
    if not last_backup_at and backups:
        last_backup_at = datetime.fromtimestamp(backups[0].stat().st_mtime).isoformat(timespec="seconds")
    return {
        "primary_dir": str(primary_dir),
        "secondary_dir": sec_dir,
        "last_backup_at": last_backup_at,
        "backup_count": len(backups),
        "notice": _LAST_STATUS.get("notice"),
        "warning": _LAST_STATUS.get("warning"),
    }
