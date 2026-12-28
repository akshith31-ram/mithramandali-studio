from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

import json
from pathlib import Path
import shutil
import app.config as app_cfg
from app.database import get_db
from app.services.settings_service import (
    clear_ai_api_keys,
    collect_system_diagnostics,
    discover_ollama_models,
    export_non_secret_settings,
    import_non_secret_settings,
    open_local_data_dir,
    run_sqlite_integrity_check,
    test_ai_provider_connection,
)

router = APIRouter(prefix="/api/settings", tags=["settings-center"])


class ChangeStoragePayload(BaseModel):
    new_data_root: str
    migrate_existing: bool = True


class AITestPayload(BaseModel):
    provider: Optional[str] = None
    gemini_api_key: Optional[str] = None
    gemini_model: Optional[str] = None
    openai_base_url: Optional[str] = None
    openai_api_key: Optional[str] = None
    openai_model: Optional[str] = None
    ollama_base_url: Optional[str] = None
    ollama_model: Optional[str] = None


class SQLiteCheckPayload(BaseModel):
    vacuum: bool = True


@router.get("/export")
def api_export_settings():
    return export_non_secret_settings()


@router.post("/import")
def api_import_settings(payload: dict[str, Any]):
    return import_non_secret_settings(payload)


@router.post("/ai/test")
async def api_test_ai_connection(payload: Optional[AITestPayload] = None):
    override = payload.model_dump(exclude_none=True) if payload else None
    return await test_ai_provider_connection(override)


@router.get("/ai/ollama-models")
async def api_list_ollama_models(base_url: Optional[str] = Query(default=None)):
    return await discover_ollama_models(base_url)


@router.delete("/ai/key")
def api_delete_ai_key(provider: str = Query(default="all")):
    return clear_ai_api_keys(provider)


@router.get("/diagnostics")
def api_settings_diagnostics(db: Session = Depends(get_db)):
    return collect_system_diagnostics(db)


@router.post("/diagnostics/sqlite-check")
def api_sqlite_integrity_check(payload: Optional[SQLiteCheckPayload] = None):
    return run_sqlite_integrity_check(vacuum=bool(payload.vacuum if payload else True))


@router.post("/diagnostics/open-data-dir")
def api_open_data_dir():
    return open_local_data_dir()


@router.post("/storage/change")
def api_change_storage_folder(payload: ChangeStoragePayload):
    raw = (payload.new_data_root or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Storage folder path is required.")
    target = Path(raw).expanduser().resolve()
    try:
        target.mkdir(parents=True, exist_ok=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Cannot create/access folder: {exc}") from exc

    copied = False
    if payload.migrate_existing and target != app_cfg.DATA_ROOT.resolve():
        src_root = app_cfg.DATA_ROOT.resolve()
        res = app_cfg.migrate_legacy_data_if_needed(target_root=target, legacy_root=src_root)
        copied = bool(res.get("migrated"))
        if not copied and src_root.exists():
            # Also handle db/ -> db/ copy cleanly if source wasn't legacy database/ layout
            src_db = src_root / "db" / "mithramandali_studio.db"
            dst_db = target / "db" / "mithramandali_studio.db"
            if src_db.exists() and not dst_db.exists():
                app_cfg._safe_sqlite_backup(src_db, dst_db)
                copied = True
            for sub in ("projects", "config"):
                if (src_root / sub).exists() and not (target / sub).exists():
                    shutil.copytree(src_root / sub, target / sub, dirs_exist_ok=True)
                    copied = True

    app_cfg.STUDIO_HOME_POINTER.write_text(
        json.dumps({"data_root": str(target)}, indent=2), encoding="utf-8"
    )
    return {
        "ok": True,
        "new_data_root": str(target),
        "migrated": copied,
        "restart_required": True,
        "message": f"Storage pointer updated to {target}. Restart the desktop app to activate the new folder.",
    }
