from __future__ import annotations

import datetime as dt
import sqlite3
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

import app.config as app_cfg
from app.services.dual_script_db import ensure_dual_script_tables

router = APIRouter(tags=["calendar-notes"])


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def _db() -> sqlite3.Connection:
    ensure_dual_script_tables()
    con = sqlite3.connect(str(app_cfg.DB_PATH), timeout=15)
    con.row_factory = sqlite3.Row
    return con


class UpsertCalendarNotePayload(BaseModel):
    project_id: str
    date_key: str
    text: str = ""
    color: str = "yellow"


@router.get("/api/calendar-notes")
def list_calendar_notes(project_id: str = Query(...)) -> list[dict[str, Any]]:
    con = _db()
    try:
        rows = con.execute(
            "SELECT project_id, date_key, text, color, updated_at FROM calendar_notes WHERE project_id = ? ORDER BY date_key ASC",
            (project_id,),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        con.close()


@router.put("/api/calendar-notes")
def upsert_calendar_note(payload: UpsertCalendarNotePayload) -> dict[str, Any]:
    project_id = (payload.project_id or "").strip()
    date_key = (payload.date_key or "").strip()
    if not project_id or not date_key:
        raise HTTPException(status_code=400, detail="project_id and date_key are required.")
    now = _now_iso()
    color = (payload.color or "yellow").strip() or "yellow"
    con = _db()
    try:
        con.execute(
            """
            INSERT INTO calendar_notes (project_id, date_key, text, color, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(project_id, date_key) DO UPDATE SET
                text=excluded.text,
                color=excluded.color,
                updated_at=excluded.updated_at
            """,
            (project_id, date_key, payload.text or "", color, now),
        )
        con.commit()
        return {
            "project_id": project_id,
            "date_key": date_key,
            "text": payload.text or "",
            "color": color,
            "updated_at": now,
        }
    finally:
        con.close()


@router.delete("/api/calendar-notes")
def delete_calendar_note(
    project_id: str = Query(...),
    date_key: str = Query(...),
) -> dict[str, Any]:
    con = _db()
    try:
        con.execute(
            "DELETE FROM calendar_notes WHERE project_id = ? AND date_key = ?",
            (project_id, date_key),
        )
        con.commit()
        return {"ok": True, "project_id": project_id, "date_key": date_key}
    finally:
        con.close()
