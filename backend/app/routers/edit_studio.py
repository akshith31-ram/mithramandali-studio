from __future__ import annotations

import datetime as dt
import mimetypes
import os
import re
import sqlite3
import tempfile
import uuid
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

import app.config as app_cfg
from app.services.dual_script_db import ensure_dual_script_tables
from app.services.turso_sync import is_turso_configured, schedule_background_push

router = APIRouter(prefix="/api/edit-studio", tags=["edit-studio"])

ALLOWED_MEDIA_EXTS = {".mp4", ".mov", ".webm", ".mp3", ".wav", ".png", ".jpg", ".jpeg"}

MarkerType = Literal["drop", "drum", "barrage", "title", "cut", "note", "beat"]
TrackType = Literal["V1", "V2", "A1", "A2"]
ClipStatus = Literal["planned", "lookdev", "blocked", "rendered", "ae_comp", "locked"]
BlueprintSection = Literal["asset", "execution_step", "render_rule"]


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def _db() -> sqlite3.Connection:
    ensure_dual_script_tables()
    con = sqlite3.connect(str(app_cfg.DB_PATH), timeout=15)
    con.row_factory = sqlite3.Row
    return con


def _trigger_sync() -> None:
    if is_turso_configured():
        schedule_background_push(1.5)


def _is_cloud_mode() -> bool:
    return (os.environ.get("STUDIO_RUNTIME") or "desktop").strip().lower() == "cloud"


def _scene_detect_available() -> bool:
    try:
        import scenedetect  # noqa: F401
        return True
    except Exception:
        return False


def _format_tc_frames(sec: float, fps: int = 24) -> str:
    safe = max(0.0, float(sec))
    total_frames = int(round(safe * fps))
    ff = total_frames % fps
    total_sec = total_frames // fps
    ss = total_sec % 60
    mm = total_sec // 60
    return f"{mm:02d}:{ss:02d}:{ff:02d}"


# ---------------------------- Pydantic Models ----------------------------

class MarkerCreate(BaseModel):
    id: str | None = None
    timecode_sec: float = Field(ge=0.0)
    label: str
    marker_type: str = "beat"
    color: str = "#E11D2E"
    notes: str = ""


class MarkerPatch(BaseModel):
    timecode_sec: float | None = Field(default=None, ge=0.0)
    label: str | None = None
    marker_type: str | None = None
    color: str | None = None
    notes: str | None = None


class MarkerBatchPayload(BaseModel):
    markers: list[MarkerCreate]
    replace_types: list[str] | None = None


class ClipCreate(BaseModel):
    id: str | None = None
    track: str = "V1"
    label: str
    shot_code: str = ""
    source_path: str = ""
    media_type: str = "video"
    start_sec: float = Field(default=0.0, ge=0.0)
    duration_sec: float = Field(default=2.0, gt=0.0)
    trim_in_sec: float = Field(default=0.0, ge=0.0)
    trim_out_sec: float = Field(default=0.0, ge=0.0)
    speed: float = Field(default=1.0, gt=0.0)
    fps_mode: str = "24fps"
    tool_tag: str = ""
    camera_spec: str = ""
    fx_notes: str = ""
    status: str = "planned"
    color: str = "#C41E3A"
    order_index: int = 0


class ClipPatch(BaseModel):
    track: str | None = None
    label: str | None = None
    shot_code: str | None = None
    source_path: str | None = None
    media_type: str | None = None
    start_sec: float | None = Field(default=None, ge=0.0)
    duration_sec: float | None = Field(default=None, gt=0.0)
    trim_in_sec: float | None = Field(default=None, ge=0.0)
    trim_out_sec: float | None = Field(default=None, ge=0.0)
    speed: float | None = Field(default=None, gt=0.0)
    fps_mode: str | None = None
    tool_tag: str | None = None
    camera_spec: str | None = None
    fx_notes: str | None = None
    status: str | None = None
    color: str | None = None
    order_index: int | None = None


class ClipBatchPayload(BaseModel):
    clips: list[ClipCreate]


class BlueprintItemCreate(BaseModel):
    id: str | None = None
    section_type: str = "execution_step"
    title: str
    category: str = ""
    file_ref: str = ""
    details: str = ""
    is_done: int = 0
    order_index: int = 0


class BlueprintItemPatch(BaseModel):
    section_type: str | None = None
    title: str | None = None
    category: str | None = None
    file_ref: str | None = None
    details: str | None = None
    is_done: int | None = None
    order_index: int | None = None


class ImportBlueprintPayload(BaseModel):
    markdown: str


# ---------------------------- Routes ----------------------------

@router.get("/media")
def stream_edit_media(path: str = Query(...)):
    """Desktop-only validated local media streaming endpoint for Blender/UE5/AE previews."""
    if _is_cloud_mode():
        raise HTTPException(status_code=403, detail="Local media preview is Desktop Only.")
    raw = (path or "").strip().strip('"').strip("'")
    if not raw:
        raise HTTPException(status_code=400, detail="Missing media path.")
    target = Path(raw).expanduser().resolve()
    if target.suffix.lower() not in ALLOWED_MEDIA_EXTS:
        raise HTTPException(status_code=400, detail=f"Unsupported media type: {target.suffix}")
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found on disk.")
    mime, _ = mimetypes.guess_type(str(target))
    return FileResponse(target, media_type=mime or "application/octet-stream")


@router.get("/{project_id}")
def get_edit_studio_bundle(project_id: str) -> dict[str, Any]:
    con = _db()
    try:
        markers = [
            dict(r)
            for r in con.execute(
                "SELECT * FROM edit_markers WHERE project_id = ? ORDER BY timecode_sec ASC, id ASC",
                (project_id,),
            ).fetchall()
        ]
        clips = [
            dict(r)
            for r in con.execute(
                "SELECT * FROM edit_timeline_clips WHERE project_id = ? ORDER BY track ASC, start_sec ASC, order_index ASC",
                (project_id,),
            ).fetchall()
        ]
        blueprint_items = [
            dict(r)
            for r in con.execute(
                "SELECT * FROM edit_blueprint_items WHERE project_id = ? ORDER BY section_type ASC, order_index ASC, id ASC",
                (project_id,),
            ).fetchall()
        ]
        return {
            "markers": markers,
            "clips": clips,
            "blueprint_items": blueprint_items,
            "fps": 24,
            "scene_detect_available": _scene_detect_available(),
        }
    finally:
        con.close()


# ---- Markers CRUD ----

@router.post("/{project_id}/markers")
def create_marker(project_id: str, payload: MarkerCreate) -> dict[str, Any]:
    mid = payload.id or str(uuid.uuid4())
    now = _now_iso()
    con = _db()
    try:
        con.execute(
            """
            INSERT INTO edit_markers (id, project_id, timecode_sec, label, marker_type, color, notes, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                timecode_sec=excluded.timecode_sec,
                label=excluded.label,
                marker_type=excluded.marker_type,
                color=excluded.color,
                notes=excluded.notes,
                updated_at=excluded.updated_at
            """,
            (mid, project_id, float(payload.timecode_sec), payload.label.strip(), payload.marker_type, payload.color, payload.notes, now),
        )
        con.commit()
        row = con.execute("SELECT * FROM edit_markers WHERE id = ?", (mid,)).fetchone()
        _trigger_sync()
        return dict(row)
    finally:
        con.close()


@router.post("/{project_id}/markers/batch")
def batch_upsert_markers(project_id: str, payload: MarkerBatchPayload) -> dict[str, Any]:
    now = _now_iso()
    con = _db()
    try:
        if payload.replace_types:
            placeholders = ",".join("?" for _ in payload.replace_types)
            con.execute(
                f"DELETE FROM edit_markers WHERE project_id = ? AND marker_type IN ({placeholders})",
                [project_id, *payload.replace_types],
            )
        inserted = []
        for m in payload.markers:
            mid = m.id or str(uuid.uuid4())
            con.execute(
                """
                INSERT INTO edit_markers (id, project_id, timecode_sec, label, marker_type, color, notes, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    timecode_sec=excluded.timecode_sec,
                    label=excluded.label,
                    marker_type=excluded.marker_type,
                    color=excluded.color,
                    notes=excluded.notes,
                    updated_at=excluded.updated_at
                """,
                (mid, project_id, float(m.timecode_sec), m.label.strip(), m.marker_type, m.color, m.notes, now),
            )
            inserted.append(mid)
        con.commit()
        rows = [
            dict(r)
            for r in con.execute(
                "SELECT * FROM edit_markers WHERE project_id = ? ORDER BY timecode_sec ASC",
                (project_id,),
            ).fetchall()
        ]
        _trigger_sync()
        return {"ok": True, "inserted_count": len(inserted), "markers": rows}
    finally:
        con.close()


@router.patch("/markers/{marker_id}")
def update_marker(marker_id: str, payload: MarkerPatch) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update.")
    updates["updated_at"] = _now_iso()
    con = _db()
    try:
        existing = con.execute("SELECT id FROM edit_markers WHERE id = ?", (marker_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Marker not found.")
        cols = ", ".join(f'"{k}" = ?' for k in updates)
        con.execute(f"UPDATE edit_markers SET {cols} WHERE id = ?", [*updates.values(), marker_id])
        con.commit()
        row = con.execute("SELECT * FROM edit_markers WHERE id = ?", (marker_id,)).fetchone()
        _trigger_sync()
        return dict(row)
    finally:
        con.close()


@router.delete("/markers/{marker_id}")
def delete_marker(marker_id: str) -> dict[str, Any]:
    con = _db()
    try:
        con.execute("DELETE FROM edit_markers WHERE id = ?", (marker_id,))
        con.commit()
        _trigger_sync()
        return {"ok": True, "deleted_id": marker_id}
    finally:
        con.close()


# ---- Clips CRUD ----

@router.post("/{project_id}/clips")
def create_clip(project_id: str, payload: ClipCreate) -> dict[str, Any]:
    cid = payload.id or str(uuid.uuid4())
    now = _now_iso()
    con = _db()
    try:
        con.execute(
            """
            INSERT INTO edit_timeline_clips (
                id, project_id, track, label, shot_code, source_path, media_type,
                start_sec, duration_sec, trim_in_sec, trim_out_sec, speed,
                fps_mode, tool_tag, camera_spec, fx_notes, status, color, order_index, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                track=excluded.track, label=excluded.label, shot_code=excluded.shot_code,
                source_path=excluded.source_path, media_type=excluded.media_type,
                start_sec=excluded.start_sec, duration_sec=excluded.duration_sec,
                trim_in_sec=excluded.trim_in_sec, trim_out_sec=excluded.trim_out_sec,
                speed=excluded.speed, fps_mode=excluded.fps_mode, tool_tag=excluded.tool_tag,
                camera_spec=excluded.camera_spec, fx_notes=excluded.fx_notes,
                status=excluded.status, color=excluded.color, order_index=excluded.order_index,
                updated_at=excluded.updated_at
            """,
            (
                cid, project_id, payload.track, payload.label.strip(), payload.shot_code,
                payload.source_path, payload.media_type, float(payload.start_sec),
                float(payload.duration_sec), float(payload.trim_in_sec), float(payload.trim_out_sec),
                float(payload.speed), payload.fps_mode, payload.tool_tag, payload.camera_spec,
                payload.fx_notes, payload.status, payload.color, int(payload.order_index), now,
            ),
        )
        con.commit()
        row = con.execute("SELECT * FROM edit_timeline_clips WHERE id = ?", (cid,)).fetchone()
        _trigger_sync()
        return dict(row)
    finally:
        con.close()


@router.post("/{project_id}/clips/batch")
def batch_upsert_clips(project_id: str, payload: ClipBatchPayload) -> dict[str, Any]:
    now = _now_iso()
    con = _db()
    try:
        for i, c in enumerate(payload.clips):
            cid = c.id or str(uuid.uuid4())
            con.execute(
                """
                INSERT INTO edit_timeline_clips (
                    id, project_id, track, label, shot_code, source_path, media_type,
                    start_sec, duration_sec, trim_in_sec, trim_out_sec, speed,
                    fps_mode, tool_tag, camera_spec, fx_notes, status, color, order_index, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    track=excluded.track, label=excluded.label, shot_code=excluded.shot_code,
                    source_path=excluded.source_path, media_type=excluded.media_type,
                    start_sec=excluded.start_sec, duration_sec=excluded.duration_sec,
                    trim_in_sec=excluded.trim_in_sec, trim_out_sec=excluded.trim_out_sec,
                    speed=excluded.speed, fps_mode=excluded.fps_mode, tool_tag=excluded.tool_tag,
                    camera_spec=excluded.camera_spec, fx_notes=excluded.fx_notes,
                    status=excluded.status, color=excluded.color, order_index=excluded.order_index,
                    updated_at=excluded.updated_at
                """,
                (
                    cid, project_id, c.track, c.label.strip(), c.shot_code, c.source_path,
                    c.media_type, float(c.start_sec), float(c.duration_sec), float(c.trim_in_sec),
                    float(c.trim_out_sec), float(c.speed), c.fps_mode, c.tool_tag, c.camera_spec,
                    c.fx_notes, c.status, c.color, c.order_index or i, now,
                ),
            )
        con.commit()
        rows = [
            dict(r)
            for r in con.execute(
                "SELECT * FROM edit_timeline_clips WHERE project_id = ? ORDER BY track ASC, start_sec ASC, order_index ASC",
                (project_id,),
            ).fetchall()
        ]
        _trigger_sync()
        return {"ok": True, "inserted_count": len(payload.clips), "clips": rows}
    finally:
        con.close()


@router.patch("/clips/{clip_id}")
def update_clip(clip_id: str, payload: ClipPatch) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update.")
    updates["updated_at"] = _now_iso()
    con = _db()
    try:
        existing = con.execute("SELECT id FROM edit_timeline_clips WHERE id = ?", (clip_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Clip not found.")
        cols = ", ".join(f'"{k}" = ?' for k in updates)
        con.execute(f"UPDATE edit_timeline_clips SET {cols} WHERE id = ?", [*updates.values(), clip_id])
        con.commit()
        row = con.execute("SELECT * FROM edit_timeline_clips WHERE id = ?", (clip_id,)).fetchone()
        _trigger_sync()
        return dict(row)
    finally:
        con.close()


@router.delete("/clips/{clip_id}")
def delete_clip(clip_id: str) -> dict[str, Any]:
    con = _db()
    try:
        con.execute("DELETE FROM edit_timeline_clips WHERE id = ?", (clip_id,))
        con.commit()
        _trigger_sync()
        return {"ok": True, "deleted_id": clip_id}
    finally:
        con.close()


# ---- Blueprint Items CRUD ----

@router.post("/{project_id}/blueprint-items")
def create_blueprint_item(project_id: str, payload: BlueprintItemCreate) -> dict[str, Any]:
    bid = payload.id or str(uuid.uuid4())
    now = _now_iso()
    con = _db()
    try:
        con.execute(
            """
            INSERT INTO edit_blueprint_items (
                id, project_id, section_type, title, category, file_ref, details, is_done, order_index, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                section_type=excluded.section_type, title=excluded.title, category=excluded.category,
                file_ref=excluded.file_ref, details=excluded.details, is_done=excluded.is_done,
                order_index=excluded.order_index, updated_at=excluded.updated_at
            """,
            (bid, project_id, payload.section_type, payload.title.strip(), payload.category, payload.file_ref, payload.details, int(payload.is_done), int(payload.order_index), now),
        )
        con.commit()
        row = con.execute("SELECT * FROM edit_blueprint_items WHERE id = ?", (bid,)).fetchone()
        _trigger_sync()
        return dict(row)
    finally:
        con.close()


@router.patch("/blueprint-items/{item_id}")
def update_blueprint_item(item_id: str, payload: BlueprintItemPatch) -> dict[str, Any]:
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update.")
    updates["updated_at"] = _now_iso()
    con = _db()
    try:
        existing = con.execute("SELECT id FROM edit_blueprint_items WHERE id = ?", (item_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Blueprint item not found.")
        cols = ", ".join(f'"{k}" = ?' for k in updates)
        con.execute(f"UPDATE edit_blueprint_items SET {cols} WHERE id = ?", [*updates.values(), item_id])
        con.commit()
        row = con.execute("SELECT * FROM edit_blueprint_items WHERE id = ?", (item_id,)).fetchone()
        _trigger_sync()
        return dict(row)
    finally:
        con.close()


@router.delete("/blueprint-items/{item_id}")
def delete_blueprint_item(item_id: str) -> dict[str, Any]:
    con = _db()
    try:
        con.execute("DELETE FROM edit_blueprint_items WHERE id = ?", (item_id,))
        con.commit()
        _trigger_sync()
        return {"ok": True, "deleted_id": item_id}
    finally:
        con.close()


# ---- Markdown Blueprint Import ----

_TC_TOKEN_RE = re.compile(r"(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?")


def _parse_time_range(cell: str, fallback_start: float) -> tuple[float, float]:
    matches = list(_TC_TOKEN_RE.finditer(cell or ""))
    if not matches:
        sec_m = re.search(r"(\d+(?:\.\d+)?)\s*s", cell or "", re.IGNORECASE)
        dur = float(sec_m.group(1)) if sec_m else 2.0
        return fallback_start, max(0.08, dur)

    def _to_sec(m: re.Match[str]) -> float:
        mm, ss, frac = m.groups()
        val = int(mm) * 60 + int(ss)
        if frac:
            val += int(frac.ljust(3, "0")[:3]) / 1000.0
        return val

    start = _to_sec(matches[0])
    if len(matches) >= 2:
        end = _to_sec(matches[1])
        dur = (end - start) if end > start else 2.0
    else:
        dur_m = re.search(r"\((\d+(?:\.\d+)?)\s*s", cell or "", re.IGNORECASE)
        dur = float(dur_m.group(1)) if dur_m else 2.0
    return start, max(0.08, round(dur, 3))


@router.post("/{project_id}/import-blueprint")
def import_blueprint(project_id: str, payload: ImportBlueprintPayload) -> dict[str, Any]:
    """Deterministically parses Markdown shot tables and `- [ ]` checklists into SQLite."""
    raw_lines = (payload.markdown or "").splitlines()
    now = _now_iso()
    section_ctx: BlueprintSection = "execution_step"
    clips_added = 0
    markers_added = 0
    items_added = 0
    cursor_sec = 0.0
    table_headers: list[str] = []

    con = _db()
    try:
        max_clip_ord = con.execute(
            "SELECT COALESCE(MAX(order_index), -1) FROM edit_timeline_clips WHERE project_id = ?",
            (project_id,),
        ).fetchone()[0]
        max_item_ord = con.execute(
            "SELECT COALESCE(MAX(order_index), -1) FROM edit_blueprint_items WHERE project_id = ?",
            (project_id,),
        ).fetchone()[0]

        for raw in raw_lines:
            line = raw.strip()
            if not line:
                continue

            # Detect heading section context for checklists
            if line.startswith("#"):
                low = line.lower()
                if "asset" in low or "file" in low or "prep" in low or "blend" in low:
                    section_ctx = "asset"
                elif "render" in low or "rule" in low or "export" in low or "fps" in low:
                    section_ctx = "render_rule"
                else:
                    section_ctx = "execution_step"
                table_headers = []
                continue

            # Checklist items `- [ ] ...` or `- [x] ...`
            chk = re.match(r"^[-*]\s*\[([ xX])\]\s*(.+)$", line)
            if chk:
                done = 1 if chk.group(1).lower() == "x" else 0
                body = chk.group(2).strip()
                file_ref = ""
                fm = re.search(r"`([^`]+\.(?:blend|mp4|mov|wav|mp3|aep|psd|png))`", body, re.IGNORECASE)
                if fm:
                    file_ref = fm.group(1)
                max_item_ord += 1
                con.execute(
                    """
                    INSERT INTO edit_blueprint_items (
                        id, project_id, section_type, title, category, file_ref, details, is_done, order_index, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (str(uuid.uuid4()), project_id, section_ctx, body, "", file_ref, "", done, max_item_ord, now),
                )
                items_added += 1
                continue

            # Markdown table rows `| col1 | col2 | ... |` OR tab-separated rows from Google Docs / Notion / Excel
            cells: list[str] | None = None
            is_sep_row = False
            if line.startswith("|") and line.endswith("|"):
                cells = [c.strip() for c in line.strip("|").split("|")]
                is_sep_row = all(re.match(r"^:?-{2,}:?$", c.replace(" ", "")) for c in cells if c)
            elif "\t" in raw and len([c for c in raw.split("\t") if c.strip()]) >= 3:
                cells = [c.strip() for c in raw.split("\t")]

            if cells is not None:
                if is_sep_row:
                    continue
                if not table_headers:
                    first_join = " ".join(c.lower() for c in cells)
                    if any(k in first_join for k in ("scene", "time", "action", "camera", "tool")):
                        table_headers = [c.lower() for c in cells]
                        continue
                    # No explicit header row — use default 5-column mapping
                    table_headers = ["scene", "time", "action", "camera", "tool"]

                def _col(names: tuple[str, ...], fallback_idx: int) -> str:
                    for n in names:
                        for i, h in enumerate(table_headers):
                            if n in h and i < len(cells):
                                return cells[i]
                    return cells[fallback_idx] if fallback_idx < len(cells) else ""

                shot_code = _col(("scene", "shot", "code", "#"), 0)
                time_cell = _col(("time", "tc", "duration"), 1)
                action_cell = _col(("action", "visual", "description", "beat"), 2)
                camera_cell = _col(("camera", "lens", "rig", "framing", "setup"), 3)
                tool_cell = _col(("tool", "soft", "pipeline", "fx"), 4)

                start_sec, dur_sec = _parse_time_range(time_cell, cursor_sec)
                cursor_sec = max(cursor_sec, start_sec + dur_sec)

                fps_mode = "12fps" if "12" in (tool_cell + action_cell).lower() else "24fps"
                combined_low = f"{action_cell} {tool_cell} {shot_code}".lower()
                track = "V1"
                color = "#D4AF37" if "title" in combined_low else "#C41E3A"

                max_clip_ord += 1
                con.execute(
                    """
                    INSERT INTO edit_timeline_clips (
                        id, project_id, track, label, shot_code, source_path, media_type,
                        start_sec, duration_sec, trim_in_sec, trim_out_sec, speed,
                        fps_mode, tool_tag, camera_spec, fx_notes, status, color, order_index, updated_at
                    ) VALUES (?, ?, ?, ?, ?, '', 'video', ?, ?, 0.0, 0.0, 1.0, ?, ?, ?, ?, 'planned', ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()), project_id, track,
                        (action_cell[:1000] or shot_code or "Shot"), shot_code[:32],
                        round(start_sec, 3), round(dur_sec, 3), fps_mode,
                        tool_cell[:120], camera_cell[:500], time_cell[:160], color, max_clip_ord, now,
                    ),
                )
                clips_added += 1

                # Auto-drop marker on significant cues
                m_type = None
                m_color = "#E11D2E"
                if "drop" in combined_low or "bass" in combined_low:
                    m_type, m_color = "drop", "#E11D2E"
                elif "drum" in combined_low:
                    m_type, m_color = "drum", "#F59E0B"
                elif "barrage" in combined_low or "flash" in combined_low:
                    m_type, m_color = "barrage", "#38BDF8"
                elif "title" in combined_low:
                    m_type, m_color = "title", "#D4AF37"

                if m_type:
                    con.execute(
                        """
                        INSERT INTO edit_markers (id, project_id, timecode_sec, label, marker_type, color, notes, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (str(uuid.uuid4()), project_id, round(start_sec, 3), (shot_code or m_type.upper())[:48], m_type, m_color, action_cell[:120], now),
                    )
                    markers_added += 1

        con.commit()
        _trigger_sync()
        return {
            "ok": True,
            "clips_added": clips_added,
            "markers_added": markers_added,
            "blueprint_items_added": items_added,
        }
    finally:
        con.close()


# ---- Offline Reference Scene-Cut Detection (PySceneDetect — lazy import!) ----

@router.post("/{project_id}/detect-scenes")
async def detect_reference_scenes(
    project_id: str,
    request: Request,
    file: UploadFile | None = File(default=None),
    local_path: str | None = Query(default=None),
) -> Any:
    try:
        from scenedetect import ContentDetector, detect
    except ImportError:
        return JSONResponse(
            status_code=501,
            content={
                "code": "FEATURE_UNAVAILABLE",
                "feature": "scenedetect",
                "hint": "Desktop Only — install scenedetect-headless in backend/.venv for offline cut detection.",
            },
        )

    tmp_file: Path | None = None
    target_path: Path | None = None
    try:
        if file is not None:
            suffix = Path(file.filename or "ref.mp4").suffix or ".mp4"
            fd, name = tempfile.mkstemp(prefix="mm_scenedetect_", suffix=suffix)
            os.close(fd)
            tmp_file = Path(name)
            data = await file.read()
            tmp_file.write_bytes(data)
            target_path = tmp_file
        elif local_path:
            target_path = Path(local_path).expanduser().resolve()
        else:
            try:
                body = await request.json()
            except Exception:
                body = {}
            if isinstance(body, dict) and body.get("local_path"):
                target_path = Path(str(body["local_path"])).expanduser().resolve()

        if not target_path or not target_path.exists() or not target_path.is_file():
            raise HTTPException(status_code=400, detail="Provide a valid video file or local_path.")

        scene_list = detect(str(target_path), ContentDetector(threshold=27.0))
        cuts: list[dict[str, Any]] = []
        for idx, (s_time, e_time) in enumerate(scene_list, start=1):
            s_sec = round(float(s_time.get_seconds()), 3)
            e_sec = round(float(e_time.get_seconds()), 3)
            cuts.append(
                {
                    "index": idx,
                    "start_sec": s_sec,
                    "end_sec": e_sec,
                    "duration_sec": round(max(0.08, e_sec - s_sec), 3),
                    "start_tc": _format_tc_frames(s_sec, 24),
                    "end_tc": _format_tc_frames(e_sec, 24),
                }
            )
        return {"ok": True, "project_id": project_id, "cut_count": len(cuts), "cuts": cuts}
    finally:
        if tmp_file and tmp_file.exists():
            try:
                tmp_file.unlink()
            except Exception:
                pass
