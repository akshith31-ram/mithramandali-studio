from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from app.services.turso_sync import get_sync_status, sync_all

router = APIRouter(tags=["sync"])


@router.get("/api/sync/status")
def sync_status() -> dict[str, Any]:
    return get_sync_status()


@router.post("/api/sync")
def run_sync() -> dict[str, Any]:
    return sync_all()
