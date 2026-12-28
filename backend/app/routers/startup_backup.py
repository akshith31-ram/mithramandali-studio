from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from app.services.startup_backup_service import (
    get_backup_status,
    load_backup_settings,
    save_backup_settings,
)

router = APIRouter(prefix="/api/backup", tags=["backup"])


class BackupSettingsPayload(BaseModel):
    secondary_backup_dir: str = ""


@router.get("/settings")
def api_get_backup_settings():
    return load_backup_settings()


@router.post("/settings")
def api_save_backup_settings(payload: BackupSettingsPayload):
    saved = save_backup_settings(payload.secondary_backup_dir)
    return {
        "ok": True,
        **saved,
    }


@router.get("/status")
def api_get_backup_status():
    return get_backup_status()
