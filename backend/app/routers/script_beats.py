from __future__ import annotations

import base64
import csv
import datetime as dt
import html
import io
import json
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse
from pydantic import BaseModel

import app.config as app_cfg
from app.services.capabilities import detect_capabilities
from app.services.dual_script_db import ensure_dual_script_tables
from app.services.outline_parser import parse_outline
from app.services.timecode import DEFAULT_SPEAKING_RATE, compute_beat_timeline, format_srt_ms

router = APIRouter(tags=["dual-script"])

VALID_SOURCES = {"camera", "screen", "blender", "ue5"}
VALID_STATUSES = {"todo", "captured", "comped", "final"}
VALID_FX_POSITIONS = {"before", "during", "after"}
VALID_FX_CATEGORIES = {"Transition", "VFX", "SFX", "Grade", "Speed", "Title"}

_JOBS: dict[str, dict[str, Any]] = {}
_JOBS_LOCK = threading.Lock()


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def _db() -> sqlite3.Connection:
    ensure_dual_script_tables()
    con = sqlite3.connect(str(app_cfg.DB_PATH), timeout=15)
    con.row_factory = sqlite3.Row
    return con


def _fetch_beats_with_shots(con: sqlite3.Connection, project_id: str, part_id: str | None = None) -> list[dict[str, Any]]:
    params: list[Any] = [project_id]
    where = "project_id = ? AND deleted_at IS NULL"
    if part_id:
        where += " AND (part_id = ? OR part_id IS NULL OR part_id = '')"
        params.append(part_id)

    rows = con.execute(
        f"SELECT * FROM script_beats WHERE {where} ORDER BY position ASC, id ASC",
        params,
    ).fetchall()

    beat_ids = [r["id"] for r in rows]
    shots_by_beat: dict[str, list[str]] = {}
    if beat_ids:
        placeholders = ",".join("?" for _ in beat_ids)
        links = con.execute(
            f"SELECT beat_id, shot_id FROM script_beat_shots WHERE beat_id IN ({placeholders})",
            beat_ids,
        ).fetchall()
        for lk in links:
            shots_by_beat.setdefault(lk["beat_id"], []).append(lk["shot_id"])

    out: list[dict[str, Any]] = []
    for r in rows:
        item = dict(r)
        item["linked_shot_ids"] = shots_by_beat.get(r["id"], [])
        out.append(item)
    return out


class CreateBeatPayload(BaseModel):
    scene_id: str | None = None
    part_id: str | None = "part-1"
    position: float | None = None
    section: str | None = ""
    raw_text: str | None = ""
    visual: str | None = ""
    vo: str | None = ""
    sfx: str | None = ""
    transition: str | None = ""
    grade: str | None = ""
    speed: str | None = ""
    duration_ms: int | None = None
    anchor_ms: int | None = None
    hold_ok: int = 0


class PatchBeatPayload(BaseModel):
    rev: int
    scene_id: str | None = None
    part_id: str | None = None
    position: float | None = None
    section: str | None = None
    raw_text: str | None = None
    visual: str | None = None
    vo: str | None = None
    sfx: str | None = None
    transition: str | None = None
    grade: str | None = None
    speed: str | None = None
    duration_ms: int | None = None
    anchor_ms: int | None = None
    hold_ok: int | None = None


class ReorderBeatsPayload(BaseModel):
    ordered_ids: list[str]


class ParseOutlinePayload(BaseModel):
    text: str
    speaking_rate: float = DEFAULT_SPEAKING_RATE


class CommitOutlinePayload(BaseModel):
    beats: list[dict[str, Any]]
    request_id: str
    part_id: str | None = "part-1"


class CapturePayload(BaseModel):
    source: str | None = None
    status: str | None = None
    fps: int | None = None
    lighting: str | None = None
    props: str | None = None
    notes: str | None = None


class ExportDualScriptPayload(BaseModel):
    format: str = "csv"  # csv | print | srt | ae_jsx | otio | edl
    part_id: str | None = None
    speaking_rate: float = DEFAULT_SPEAKING_RATE


class AnimaticPayload(BaseModel):
    aspect: str = "16:9"  # "16:9" | "9:16"
    part_id: str | None = None
    speaking_rate: float = DEFAULT_SPEAKING_RATE
    audio_track_id: str | None = None


def _update_job(job_id: str, **fields: Any) -> None:
    with _JOBS_LOCK:
        if job_id in _JOBS:
            _JOBS[job_id].update(fields)


def _resolve_panel_image(
    proj_dir: Path,
    panel_row: sqlite3.Row,
    tmp_dir: Path,
    idx: int,
) -> Path | None:
    keys = panel_row.keys()
    for col in ("artwork_path", "image_path"):
        if col in keys and panel_row[col]:
            cand = (proj_dir / str(panel_row[col])).resolve()
            if cand.exists() and str(cand).startswith(str(proj_dir.resolve())):
                return cand
    if "sketch_data_url" in keys and panel_row["sketch_data_url"]:
        raw = str(panel_row["sketch_data_url"])
        if raw.startswith("data:image/"):
            try:
                header, b64 = raw.split(",", 1)
                ext = ".png" if "png" in header else ".jpg"
                out = tmp_dir / f"beat_sketch_{idx:03d}{ext}"
                out.write_bytes(base64.b64decode(b64))
                return out
            except Exception:
                return None
    return None


def _run_animatic_job(
    job_id: str,
    pid: str,
    slug: str,
    aspect: str,
    part_id: str | None,
    speaking_rate: float,
    audio_track_id: str | None,
    ffmpeg_bin: str,
) -> None:
    tmp_dir = Path(tempfile.mkdtemp(prefix="mm_dual_animatic_"))
    try:
        _update_job(job_id, status="running", progress=10)
        root = app_cfg.PROJECTS_DIR.resolve()
        proj_dir = (root / slug).resolve()
        if not str(proj_dir).startswith(str(root)):
            _update_job(job_id, status="error", error="Invalid project storage path.")
            return
        exports_dir = proj_dir / "exports"
        exports_dir.mkdir(parents=True, exist_ok=True)

        con = _db()
        try:
            raw_beats = _fetch_beats_with_shots(con, pid, part_id)
            timeline = compute_beat_timeline(raw_beats, speaking_rate)
            beats = timeline["beats"]

            # Load storyboard panels once for quick matching by shot_id
            panel_rows = con.execute(
                "SELECT * FROM storyboard_panels WHERE project_id = ? ORDER BY sort_order ASC, panel_number ASC",
                (pid,),
            ).fetchall()
            panel_by_shot: dict[str, sqlite3.Row] = {}
            for pr in panel_rows:
                sid = pr["shot_id"] if "shot_id" in pr.keys() else None
                if sid and sid not in panel_by_shot:
                    panel_by_shot[str(sid)] = pr

            # Resolve optional audio track
            audio_path: Path | None = None
            if audio_track_id:
                tr = con.execute(
                    "SELECT file_path FROM audio_tracks WHERE id = ? AND project_id = ?",
                    (audio_track_id, pid),
                ).fetchone()
                if tr and tr["file_path"]:
                    cand = (proj_dir / str(tr["file_path"])).resolve()
                    if cand.exists() and str(cand).startswith(str(proj_dir)):
                        audio_path = cand
        finally:
            con.close()

        is_vertical = aspect.strip() == "9:16"
        target_w, target_h = (720, 1280) if is_vertical else (1280, 720)
        items: list[tuple[sqlite3.Row | None, float]] = []

        if beats:
            for b in beats:
                matched_panel: sqlite3.Row | None = None
                for sid in b.get("linked_shot_ids") or []:
                    if sid in panel_by_shot:
                        matched_panel = panel_by_shot[sid]
                        break
                dur_s = max(0.5, float(b.get("computed_duration_ms") or 1500) / 1000.0)
                items.append((matched_panel, dur_s))
        elif panel_rows:
            for pr in panel_rows:
                dur_val = pr["duration_sec"] if "duration_sec" in pr.keys() else None
                dur_s = max(0.5, float(dur_val or 3.0))
                items.append((pr, dur_s))
        else:
            _update_job(job_id, status="error", error="No script beats or storyboard panels found.")
            return

        _update_job(job_id, progress=30)
        concat_lines: list[str] = []
        last_img: Path | None = None
        slate_cache: Path | None = None

        for idx, (panel_row, dur_s) in enumerate(items):
            src_img: Path | None = None
            if panel_row is not None:
                src_img = _resolve_panel_image(proj_dir, panel_row, tmp_dir, idx)
            if src_img is None:
                if slate_cache is None:
                    ph = tmp_dir / "slate_placeholder.png"
                    subprocess.run(
                        [
                            ffmpeg_bin,
                            "-y",
                            "-f",
                            "lavfi",
                            "-i",
                            f"color=c=0x0E0F14:s={target_w}x{target_h}:d=1",
                            "-frames:v",
                            "1",
                            str(ph),
                        ],
                        capture_output=True,
                        check=False,
                    )
                    if ph.exists():
                        slate_cache = ph
                src_img = slate_cache
            if src_img is None:
                continue

            escaped = str(src_img).replace("'", "'\\''")
            concat_lines.append(f"file '{escaped}'")
            concat_lines.append(f"duration {dur_s:.3f}")
            last_img = src_img

        if last_img is None:
            _update_job(job_id, status="error", error="Could not prepare any frames for animatic.")
            return

        escaped_last = str(last_img).replace("'", "'\\''")
        concat_lines.append(f"file '{escaped_last}'")
        manifest = tmp_dir / "concat.txt"
        manifest.write_text("\n".join(concat_lines), encoding="utf-8")

        stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
        out_name = f"animatic_{'9x16' if is_vertical else '16x9'}_{stamp}.mp4"
        out_path = exports_dir / out_name

        vf = (
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:color=0x0A0B0E,format=yuv420p"
        )
        base_cmd = [ffmpeg_bin, "-y", "-f", "concat", "-safe", "0", "-i", str(manifest)]
        if audio_path is not None:
            base_cmd += ["-i", str(audio_path), "-shortest", "-c:a", "aac", "-b:a", "192k"]

        _update_job(job_id, progress=55)
        # Prefer NVIDIA NVENC (RTX 5050); fall back cleanly to libx264 CPU
        used_encoder = "h264_nvenc"
        nvenc_cmd = base_cmd + [
            "-vf", vf, "-r", "24", "-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23",
            "-movflags", "+faststart", str(out_path),
        ]
        res = subprocess.run(nvenc_cmd, capture_output=True, text=True, check=False)

        if res.returncode != 0 or not out_path.exists() or out_path.stat().st_size == 0:
            used_encoder = "libx264"
            _update_job(job_id, progress=72)
            x264_cmd = base_cmd + [
                "-vf", vf, "-r", "24", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22",
                "-movflags", "+faststart", str(out_path),
            ]
            res = subprocess.run(x264_cmd, capture_output=True, text=True, check=False)

        if res.returncode != 0 or not out_path.exists():
            err_tail = (res.stderr or "").strip()[-400:] or "ffmpeg encoding failed."
            _update_job(job_id, status="error", error=err_tail)
            return

        _update_job(
            job_id,
            status="done",
            progress=100,
            output_path=str(out_path),
            url=f"/media/{slug}/exports/{out_name}",
            encoder=used_encoder,
            error=None,
        )
    except Exception as exc:
        _update_job(job_id, status="error", error=str(exc))
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.post("/api/projects/{pid}/animatic")
def start_animatic_job(pid: str, payload: AnimaticPayload):
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return JSONResponse(
            status_code=501,
            content={
                "code": "FEATURE_UNAVAILABLE",
                "feature": "ffmpeg",
                "hint": "Place ffmpeg.exe on PATH to enable Animatic MP4 export",
            },
        )

    con = _db()
    try:
        proj = con.execute("SELECT id, slug FROM projects WHERE id = ?", (pid,)).fetchone()
        if not proj:
            raise HTTPException(status_code=404, detail="Project not found.")
        slug = str(proj["slug"])
    finally:
        con.close()

    aspect = "9:16" if (payload.aspect or "").strip() == "9:16" else "16:9"
    job_id = str(uuid.uuid4())
    with _JOBS_LOCK:
        _JOBS[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "progress": 0,
            "output_path": None,
            "url": None,
            "encoder": None,
            "error": None,
        }

    t = threading.Thread(
        target=_run_animatic_job,
        args=(
            job_id,
            pid,
            slug,
            aspect,
            payload.part_id,
            payload.speaking_rate,
            payload.audio_track_id,
            ffmpeg_bin,
        ),
        daemon=True,
    )
    t.start()
    return {"job_id": job_id}


@router.get("/api/jobs/{job_id}")
def get_job_status(job_id: str) -> dict[str, Any]:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")
        return dict(job)


@router.get("/api/capabilities")
def get_capabilities() -> dict[str, Any]:
    return detect_capabilities()


@router.get("/api/projects/{pid}/beats")
def list_script_beats(
    pid: str,
    part_id: str | None = Query(None),
    speaking_rate: float = Query(DEFAULT_SPEAKING_RATE),
) -> dict[str, Any]:
    con = _db()
    try:
        raw = _fetch_beats_with_shots(con, pid, part_id)
        return compute_beat_timeline(raw, speaking_rate)
    finally:
        con.close()


@router.post("/api/projects/{pid}/script-beats")
@router.post("/api/projects/{pid}/beats")
def create_script_beat(pid: str, payload: CreateBeatPayload) -> dict[str, Any]:
    con = _db()
    try:
        if payload.position is None:
            row = con.execute(
                "SELECT COALESCE(MAX(position), 0) AS m FROM script_beats WHERE project_id = ? AND deleted_at IS NULL",
                (pid,),
            ).fetchone()
            pos = float(row["m"]) + 100.0
        else:
            pos = float(payload.position)

        beat_id = str(uuid.uuid4())
        now = _now_iso()
        con.execute(
            """
            INSERT INTO script_beats (
                id, project_id, scene_id, part_id, position, section, raw_text,
                visual, vo, sfx, transition, grade, speed, duration_ms, anchor_ms,
                hold_ok, rev, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
            """,
            (
                beat_id,
                pid,
                payload.scene_id,
                payload.part_id or "part-1",
                pos,
                payload.section or "",
                payload.raw_text or "",
                payload.visual or "",
                payload.vo or "",
                payload.sfx or "",
                payload.transition or "",
                payload.grade or "",
                payload.speed or "",
                payload.duration_ms,
                payload.anchor_ms,
                1 if payload.hold_ok else 0,
                now,
            ),
        )
        con.commit()
        created = con.execute("SELECT * FROM script_beats WHERE id = ?", (beat_id,)).fetchone()
        item = dict(created)
        item["linked_shot_ids"] = []
        return item
    finally:
        con.close()


@router.patch("/api/script-beats/{beat_id}")
@router.patch("/api/beats/{beat_id}")
def patch_script_beat(beat_id: str, payload: PatchBeatPayload) -> dict[str, Any]:
    con = _db()
    try:
        cur = con.execute(
            "SELECT * FROM script_beats WHERE id = ? AND deleted_at IS NULL",
            (beat_id,),
        ).fetchone()
        if not cur:
            raise HTTPException(status_code=404, detail="Beat not found.")
        if int(cur["rev"]) != int(payload.rev):
            raise HTTPException(
                status_code=409,
                detail=f"Revision conflict: expected rev {cur['rev']}, got {payload.rev}.",
            )

        data = payload.model_dump(exclude_unset=True, exclude={"rev"})
        if not data:
            item = dict(cur)
            item["linked_shot_ids"] = []
            return item

        sets: list[str] = []
        params: list[Any] = []
        allowed = {
            "scene_id",
            "part_id",
            "position",
            "section",
            "raw_text",
            "visual",
            "vo",
            "sfx",
            "transition",
            "grade",
            "speed",
            "duration_ms",
            "anchor_ms",
            "hold_ok",
        }
        for k, v in data.items():
            if k in allowed:
                sets.append(f"{k} = ?")
                params.append(v)

        sets.append("rev = rev + 1")
        sets.append("updated_at = ?")
        params.append(_now_iso())
        params.append(beat_id)

        con.execute(f"UPDATE script_beats SET {', '.join(sets)} WHERE id = ?", params)
        con.commit()

        updated = con.execute("SELECT * FROM script_beats WHERE id = ?", (beat_id,)).fetchone()
        links = con.execute("SELECT shot_id FROM script_beat_shots WHERE beat_id = ?", (beat_id,)).fetchall()
        item = dict(updated)
        item["linked_shot_ids"] = [lk["shot_id"] for lk in links]
        return item
    finally:
        con.close()


@router.post("/api/projects/{pid}/script-beats/reorder")
@router.post("/api/projects/{pid}/beats/reorder")
def reorder_script_beats(pid: str, payload: ReorderBeatsPayload) -> dict[str, Any]:
    con = _db()
    try:
        now = _now_iso()
        for idx, bid in enumerate(payload.ordered_ids, start=1):
            con.execute(
                "UPDATE script_beats SET position = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND project_id = ?",
                (idx * 100.0, now, bid, pid),
            )
        con.commit()
        return {"ok": True, "count": len(payload.ordered_ids)}
    finally:
        con.close()


@router.delete("/api/script-beats/{beat_id}")
@router.delete("/api/beats/{beat_id}")
def delete_script_beat(beat_id: str) -> dict[str, Any]:
    con = _db()
    try:
        cur = con.execute("SELECT id FROM script_beats WHERE id = ?", (beat_id,)).fetchone()
        if not cur:
            raise HTTPException(status_code=404, detail="Beat not found.")
        # Clean up child references inside the same transaction so FK constraints never fail
        con.execute("DELETE FROM scene_fx_cues WHERE beat_id = ?", (beat_id,))
        con.execute("DELETE FROM script_beat_shots WHERE beat_id = ?", (beat_id,))
        con.execute("DELETE FROM script_beats WHERE id = ?", (beat_id,))
        con.commit()
        return {"ok": True, "deleted_id": beat_id}
    finally:
        con.close()


@router.post("/api/projects/{pid}/outline/parse")
def preview_outline_parse(pid: str, payload: ParseOutlinePayload) -> dict[str, Any]:
    """Preview-only parse — writes NOTHING to SQLite."""
    parsed = parse_outline(payload.text, payload.speaking_rate)
    timeline = compute_beat_timeline(
        [{**b, "id": f"preview-{i}"} for i, b in enumerate(parsed, start=1)],
        payload.speaking_rate,
    )
    return {
        "project_id": pid,
        "count": len(parsed),
        **timeline,
    }


@router.post("/api/projects/{pid}/outline/commit")
def commit_outline_beats(pid: str, payload: CommitOutlinePayload) -> dict[str, Any]:
    """Idempotent append-only outline commit keyed by request_id."""
    con = _db()
    try:
        existing = con.execute(
            "SELECT * FROM script_outline_commits WHERE request_id = ?",
            (payload.request_id,),
        ).fetchone()
        if existing:
            return {
                "ok": True,
                "idempotent_replay": True,
                "committed_count": existing["committed_count"],
            }

        row = con.execute(
            "SELECT COALESCE(MAX(position), 0) AS m FROM script_beats WHERE project_id = ? AND deleted_at IS NULL",
            (pid,),
        ).fetchone()
        pos = float(row["m"])
        now = _now_iso()

        created_ids: list[str] = []
        for b in payload.beats:
            pos += 100.0
            bid = str(uuid.uuid4())
            con.execute(
                """
                INSERT INTO script_beats (
                    id, project_id, scene_id, part_id, position, section, raw_text,
                    visual, vo, sfx, transition, grade, speed, duration_ms, anchor_ms,
                    hold_ok, rev, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
                """,
                (
                    bid,
                    pid,
                    b.get("scene_id"),
                    payload.part_id or b.get("part_id") or "part-1",
                    pos,
                    b.get("section") or "",
                    b.get("raw_text") or "",
                    b.get("visual") or "",
                    b.get("vo") or "",
                    b.get("sfx") or "",
                    b.get("transition") or "",
                    b.get("grade") or "",
                    b.get("speed") or "",
                    b.get("duration_ms"),
                    b.get("anchor_ms"),
                    1 if b.get("hold_ok") else 0,
                    now,
                ),
            )
            created_ids.append(bid)

        con.execute(
            "INSERT INTO script_outline_commits (request_id, project_id, committed_count, created_at) VALUES (?, ?, ?, ?)",
            (payload.request_id, pid, len(created_ids), now),
        )
        con.commit()
        return {
            "ok": True,
            "idempotent_replay": False,
            "committed_count": len(created_ids),
            "created_ids": created_ids,
        }
    finally:
        con.close()


@router.get("/api/projects/{pid}/capture")
def get_project_capture(pid: str) -> dict[str, Any]:
    con = _db()
    try:
        shots = con.execute(
            """
            SELECT id, shot_code, shot_number, scene_number_label, title,
                   fps, lighting, props, notes, status, sort_order
            FROM shots WHERE project_id = ? ORDER BY sort_order ASC, shot_number ASC
            """,
            (pid,),
        ).fetchall()

        capture_rows = con.execute("SELECT * FROM shot_capture").fetchall()
        cap_map = {r["shot_id"]: dict(r) for r in capture_rows}

        beat_rows = con.execute(
            "SELECT id, section, vo, visual, position FROM script_beats WHERE project_id = ? AND deleted_at IS NULL ORDER BY position ASC",
            (pid,),
        ).fetchall()
        beat_pos = {b["id"]: (idx, dict(b)) for idx, b in enumerate(beat_rows)}

        links = con.execute(
            """
            SELECT bs.beat_id, bs.shot_id FROM script_beat_shots bs
            INNER JOIN script_beats b ON b.id = bs.beat_id
            WHERE b.project_id = ? AND b.deleted_at IS NULL
            """,
            (pid,),
        ).fetchall()
        beats_by_shot: dict[str, list[dict[str, Any]]] = {}
        for lk in links:
            binfo = beat_pos.get(lk["beat_id"])
            if binfo:
                beats_by_shot.setdefault(lk["shot_id"], []).append(
                    {
                        "beat_id": lk["beat_id"],
                        "order": binfo[0],
                        "section": binfo[1].get("section") or "",
                        "vo_preview": (binfo[1].get("vo") or binfo[1].get("visual") or "")[:60],
                    }
                )

        items: list[dict[str, Any]] = []
        for s in shots:
            cap = cap_map.get(s["id"], {})
            raw_source = (cap.get("source") or "camera").lower()
            source = raw_source if raw_source in VALID_SOURCES else "camera"
            raw_status = (cap.get("status") or "todo").lower()
            status = raw_status if raw_status in VALID_STATUSES else "todo"
            linked = sorted(beats_by_shot.get(s["id"], []), key=lambda x: x["order"])
            items.append(
                {
                    "shot_id": s["id"],
                    "shot_code": s["shot_code"] or s["shot_number"] or "",
                    "scene_number_label": s["scene_number_label"] or "",
                    "title": s["title"] or "",
                    "source": source,
                    "status": status,
                    "fps": cap.get("fps") if cap.get("fps") is not None else (s["fps"] or 24),
                    "lighting": cap.get("lighting") if cap.get("lighting") is not None else (s["lighting"] or ""),
                    "props": cap.get("props") if cap.get("props") is not None else (s["props"] or ""),
                    "notes": cap.get("notes") if cap.get("notes") is not None else (s["notes"] or ""),
                    "linked_beats": linked,
                    "story_order": linked[0]["order"] if linked else 99999,
                }
            )
        return {"project_id": pid, "items": items}
    finally:
        con.close()


@router.put("/api/shots/{sid}/capture")
def upsert_shot_capture(sid: str, payload: CapturePayload) -> dict[str, Any]:
    con = _db()
    try:
        cur = con.execute("SELECT * FROM shot_capture WHERE shot_id = ?", (sid,)).fetchone()
        existing = dict(cur) if cur else {}
        source = (payload.source if payload.source is not None else existing.get("source") or "camera").lower()
        if source not in VALID_SOURCES:
            raise HTTPException(status_code=400, detail=f"Invalid source '{source}'. Must be one of {sorted(VALID_SOURCES)}.")
        status = (payload.status if payload.status is not None else existing.get("status") or "todo").lower()
        if status not in VALID_STATUSES:
            raise HTTPException(status_code=400, detail=f"Invalid status '{status}'. Must be one of {sorted(VALID_STATUSES)}.")

        fps = payload.fps if payload.fps is not None else existing.get("fps")
        lighting = payload.lighting if payload.lighting is not None else existing.get("lighting")
        props = payload.props if payload.props is not None else existing.get("props")
        notes = payload.notes if payload.notes is not None else existing.get("notes")

        con.execute(
            """
            INSERT INTO shot_capture (shot_id, source, status, fps, lighting, props, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(shot_id) DO UPDATE SET
                source=excluded.source,
                status=excluded.status,
                fps=excluded.fps,
                lighting=excluded.lighting,
                props=excluded.props,
                notes=excluded.notes
            """,
            (sid, source, status, fps, lighting, props, notes),
        )
        con.commit()
        return {
            "shot_id": sid,
            "source": source,
            "status": status,
            "fps": fps,
            "lighting": lighting,
            "props": props,
            "notes": notes,
        }
    finally:
        con.close()


@router.put("/api/beats/{beat_id}/shots/{sid}")
def link_beat_shot(beat_id: str, sid: str) -> dict[str, Any]:
    con = _db()
    try:
        con.execute(
            "INSERT OR IGNORE INTO script_beat_shots (beat_id, shot_id) VALUES (?, ?)",
            (beat_id, sid),
        )
        con.commit()
        return {"ok": True, "beat_id": beat_id, "shot_id": sid}
    finally:
        con.close()


@router.delete("/api/beats/{beat_id}/shots/{sid}")
def unlink_beat_shot(beat_id: str, sid: str) -> dict[str, Any]:
    con = _db()
    try:
        con.execute(
            "DELETE FROM script_beat_shots WHERE beat_id = ? AND shot_id = ?",
            (beat_id, sid),
        )
        con.commit()
        return {"ok": True, "beat_id": beat_id, "shot_id": sid}
    finally:
        con.close()


class CreateFxCuePayload(BaseModel):
    project_id: str
    scene_id: str
    beat_id: str | None = None
    position: str = "during"  # 'before' | 'during' | 'after'
    category: str = "VFX"     # 'Transition' | 'VFX' | 'SFX' | 'Grade' | 'Speed' | 'Title'
    label: str
    notes: str = ""
    is_applied: int = 0
    sort_order: int | None = None


class PatchFxCuePayload(BaseModel):
    position: str | None = None
    category: str | None = None
    label: str | None = None
    notes: str | None = None
    is_applied: int | None = None
    sort_order: int | None = None
    beat_id: str | None = None


@router.get("/api/screenplay/fx-cues")
def list_fx_cues(
    project_id: str = Query(...),
    scene_id: str | None = Query(None),
    beat_id: str | None = Query(None),
) -> list[dict[str, Any]]:
    con = _db()
    try:
        where = ["project_id = ?"]
        params: list[Any] = [project_id]
        if scene_id:
            where.append("scene_id = ?")
            params.append(scene_id)
        if beat_id:
            where.append("beat_id = ?")
            params.append(beat_id)
        rows = con.execute(
            f"SELECT * FROM scene_fx_cues WHERE {' AND '.join(where)} ORDER BY sort_order ASC, created_at ASC",
            params,
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        con.close()


@router.post("/api/screenplay/fx-cues")
def create_fx_cue(payload: CreateFxCuePayload) -> dict[str, Any]:
    pos = (payload.position or "during").strip().lower()
    if pos not in VALID_FX_POSITIONS:
        raise HTTPException(status_code=400, detail=f"Invalid position '{pos}'. Must be before, during, or after.")
    cat = (payload.category or "VFX").strip()
    if cat not in VALID_FX_CATEGORIES:
        cat = "VFX"
    label = (payload.label or "").strip()
    if not label:
        raise HTTPException(status_code=400, detail="FX cue label is required.")

    con = _db()
    try:
        if payload.sort_order is None:
            row = con.execute(
                "SELECT COALESCE(MAX(sort_order), -1) AS m FROM scene_fx_cues WHERE project_id = ? AND scene_id = ? AND position = ?",
                (payload.project_id, payload.scene_id, pos),
            ).fetchone()
            order = int(row["m"]) + 1
        else:
            order = int(payload.sort_order)

        cue_id = str(uuid.uuid4())
        now = _now_iso()
        con.execute(
            """
            INSERT INTO scene_fx_cues (
                id, project_id, scene_id, beat_id, position, category, label,
                notes, is_applied, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cue_id,
                payload.project_id,
                payload.scene_id,
                payload.beat_id,
                pos,
                cat,
                label,
                payload.notes or "",
                1 if payload.is_applied else 0,
                order,
                now,
                now,
            ),
        )
        con.commit()
        created = con.execute("SELECT * FROM scene_fx_cues WHERE id = ?", (cue_id,)).fetchone()
        return dict(created)
    finally:
        con.close()


@router.patch("/api/screenplay/fx-cues/{cue_id}")
def patch_fx_cue(cue_id: str, payload: PatchFxCuePayload) -> dict[str, Any]:
    con = _db()
    try:
        cur = con.execute("SELECT * FROM scene_fx_cues WHERE id = ?", (cue_id,)).fetchone()
        if not cur:
            raise HTTPException(status_code=404, detail="FX cue not found.")
        row = dict(cur)
        fields = payload.model_dump(exclude_unset=True)
        if "position" in fields and fields["position"] is not None:
            pos = str(fields["position"]).strip().lower()
            if pos not in VALID_FX_POSITIONS:
                raise HTTPException(status_code=400, detail=f"Invalid position '{pos}'.")
            fields["position"] = pos
        if "category" in fields and fields["category"] is not None:
            cat = str(fields["category"]).strip()
            fields["category"] = cat if cat in VALID_FX_CATEGORIES else row["category"]
        if "label" in fields and fields["label"] is not None:
            lbl = str(fields["label"]).strip()
            if not lbl:
                raise HTTPException(status_code=400, detail="FX cue label cannot be empty.")
            fields["label"] = lbl
        if "is_applied" in fields and fields["is_applied"] is not None:
            fields["is_applied"] = 1 if fields["is_applied"] else 0

        if not fields:
            return row

        fields["updated_at"] = _now_iso()
        cols = [f"{k} = ?" for k in fields.keys()]
        vals = list(fields.values()) + [cue_id]
        con.execute(f"UPDATE scene_fx_cues SET {', '.join(cols)} WHERE id = ?", vals)
        con.commit()
        updated = con.execute("SELECT * FROM scene_fx_cues WHERE id = ?", (cue_id,)).fetchone()
        return dict(updated)
    finally:
        con.close()


@router.delete("/api/screenplay/fx-cues/{cue_id}")
def delete_fx_cue(cue_id: str) -> dict[str, Any]:
    con = _db()
    try:
        cur = con.execute("DELETE FROM scene_fx_cues WHERE id = ?", (cue_id,))
        con.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="FX cue not found.")
        return {"ok": True, "id": cue_id}
    finally:
        con.close()


def _format_fx_marker_lines(cues: list[dict[str, Any]]) -> list[str]:
    if not cues:
        return []
    tag_map = {"before": "PRE", "during": "IN", "after": "POST"}
    lines: list[str] = []
    for pos in ("before", "during", "after"):
        group = [c for c in cues if c.get("position") == pos]
        if not group:
            continue
        formatted = ", ".join(
            f"{c['category']}: {c['label']}{' (DONE)' if c.get('is_applied') else ''}"
            + (f" [{c['notes']}]" if c.get("notes") else "")
            for c in group
        )
        lines.append(f"[{tag_map[pos]}] {formatted}")
    return lines


@router.post("/api/projects/{pid}/export")
def export_dual_script(pid: str, payload: ExportDualScriptPayload):
    con = _db()
    try:
        raw = _fetch_beats_with_shots(con, pid, payload.part_id)
        timeline = compute_beat_timeline(raw, payload.speaking_rate)
        beats = timeline["beats"]
        fx_rows = [
            dict(r)
            for r in con.execute(
                "SELECT * FROM scene_fx_cues WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC",
                (pid,),
            ).fetchall()
        ]
        fx_by_beat: dict[str, list[dict[str, Any]]] = {}
        fx_by_scene: dict[str, list[dict[str, Any]]] = {}
        for fx in fx_rows:
            if fx.get("beat_id"):
                fx_by_beat.setdefault(str(fx["beat_id"]), []).append(fx)
            elif fx.get("scene_id"):
                fx_by_scene.setdefault(str(fx["scene_id"]), []).append(fx)

        def _beat_fx(b: dict[str, Any]) -> list[dict[str, Any]]:
            items: list[dict[str, Any]] = []
            if b.get("id"):
                items.extend(fx_by_beat.get(str(b["id"]), []))
            if b.get("scene_id"):
                items.extend(fx_by_scene.get(str(b["scene_id"]), []))
            return items

        fmt = (payload.format or "csv").lower()

        if fmt == "srt":
            blocks: list[str] = []
            idx = 1
            for b in beats:
                vo = (b.get("vo") or "").strip()
                if not vo:
                    continue
                blocks.append(
                    f"{idx}\n{format_srt_ms(b['start_ms'])} --> {format_srt_ms(b['end_ms'])}\n{vo}\n"
                )
                idx += 1
            return PlainTextResponse(
                content="\n".join(blocks),
                media_type="text/plain; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="dual-script.srt"'},
            )

        if fmt == "print":
            rows_html = "\n".join(
                f"""<tr>
                    <td class="tc">{html.escape(b['start_tc'])}</td>
                    <td>{html.escape(b.get('section') or '')}</td>
                    <td>{html.escape(b.get('visual') or '')}</td>
                    <td class="vo">{html.escape(b.get('vo') or '')}</td>
                    <td>{html.escape(' · '.join(x for x in [b.get('sfx'), b.get('transition'), b.get('grade'), *_format_fx_marker_lines(_beat_fx(b))] if x))}</td>
                    <td class="dur">{b['computed_duration_ms']/1000:.1f}s</td>
                </tr>"""
                for b in beats
            )
            doc = f"""<!doctype html><html><head><meta charset="utf-8"/><title>Cut Sheet</title>
            <style>
              body {{ font-family: system-ui, -apple-system, sans-serif; padding: 24px; color: #111; }}
              h1 {{ font-size: 18px; margin-bottom: 4px; }}
              .meta {{ font-size: 12px; color: #555; margin-bottom: 16px; }}
              table {{ width: 100%; border-collapse: collapse; font-size: 12px; }}
              th, td {{ border: 1px solid #ccc; padding: 6px 8px; vertical-align: top; text-align: left; }}
              th {{ background: #f2f2f2; }}
              .tc, .dur {{ font-family: ui-monospace, monospace; white-space: nowrap; }}
              .vo {{ line-height: 1.75; }}
            </style></head><body>
            <h1>Cut Sheet — Total {html.escape(timeline['total_tc'])}</h1>
            <div class="meta">{len(beats)} beats</div>
            <table><thead><tr><th>TC</th><th>Section</th><th>Visual & VFX</th><th>VO</th><th>SFX / Transition / Grade</th><th>Dur</th></tr></thead>
            <tbody>{rows_html}</tbody></table></body></html>"""
            return HTMLResponse(content=doc)

        if fmt == "ae_jsx":
            marker_entries = []
            for i, b in enumerate(beats):
                sec_label = (b.get("section") or f"Beat {i + 1}").strip()
                notes_parts = []
                if b.get("visual"):
                    notes_parts.append(f"VISUAL: {str(b['visual']).strip()}")
                if b.get("sfx"):
                    notes_parts.append(f"SFX: {str(b['sfx']).strip()}")
                if b.get("transition"):
                    notes_parts.append(f"TRANSITION: {str(b['transition']).strip()}")
                if b.get("grade"):
                    notes_parts.append(f"GRADE: {str(b['grade']).strip()}")
                if b.get("speed"):
                    notes_parts.append(f"SPEED: {str(b['speed']).strip()}")
                if b.get("vo"):
                    notes_parts.append(f"VO: {str(b['vo']).strip()}")
                notes_parts.extend(_format_fx_marker_lines(_beat_fx(b)))
                marker_entries.append({
                    "time": round(float(b["start_ms"]) / 1000.0, 3),
                    "duration": round(float(b["computed_duration_ms"]) / 1000.0, 3),
                    "chapter": sec_label,
                    "comment": " | ".join(notes_parts) or sec_label,
                })
            markers_json = json.dumps(marker_entries, ensure_ascii=False, indent=2)
            jsx = f"""// Mithramandali Studio — After Effects Comp Markers Export
// Generated: {_now_iso()} | Beats: {len(marker_entries)} | Total: {timeline['total_tc']}
(function() {{
  var comp = app.project ? app.project.activeItem : null;
  if (!(comp instanceof CompItem)) {{
    alert("Please open and select an active Composition in After Effects first.");
    return;
  }}
  var markers = {markers_json};
  app.beginUndoGroup("Import Mithramandali Beat Markers");
  try {{
    var prop = comp.markerProperty;
    for (var i = 0; i < markers.length; i++) {{
      var m = markers[i];
      var mv = new MarkerValue(m.comment);
      mv.chapter = m.chapter;
      mv.duration = m.duration;
      prop.setValueAtTime(m.time, mv);
    }}
    alert("Added " + markers.length + " Mithramandali beat markers to '" + comp.name + "'.");
  }} finally {{
    app.endUndoGroup();
  }}
}})();
"""
            return PlainTextResponse(
                content=jsx,
                media_type="application/javascript; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="mithramandali-markers.jsx"'},
            )

        if fmt in ("otio", "edl"):
            try:
                import opentimelineio as otio  # type: ignore[import-not-found]
            except ImportError:
                return JSONResponse(
                    status_code=501,
                    content={
                        "code": "FEATURE_UNAVAILABLE",
                        "feature": "otio",
                        "hint": "pip install opentimelineio",
                    },
                )
            rate = 24.0
            tl = otio.schema.Timeline(name="Mithramandali Dual Script")
            track = otio.schema.Track(name="V1", kind=otio.schema.TrackKind.Video)
            for i, b in enumerate(beats):
                dur_frames = max(1, int(round((float(b["computed_duration_ms"]) / 1000.0) * rate)))
                clip = otio.schema.Clip(
                    name=(b.get("section") or f"Beat {i + 1}").strip(),
                    source_range=otio.opentime.TimeRange(
                        start_time=otio.opentime.RationalTime(0, rate),
                        duration=otio.opentime.RationalTime(dur_frames, rate),
                    ),
                )
                note_bits = [
                    f"{k}: {b[k]}"
                    for k in ("visual", "sfx", "transition", "grade", "speed")
                    if b.get(k)
                ]
                if note_bits:
                    clip.markers.append(
                        otio.schema.Marker(
                            name=(b.get("speed") or b.get("transition") or "Beat Note"),
                            comment=" | ".join(note_bits),
                            marked_range=otio.opentime.TimeRange(
                                start_time=otio.opentime.RationalTime(0, rate),
                                duration=otio.opentime.RationalTime(1, rate),
                            ),
                        )
                    )
                track.append(clip)
            tl.tracks.append(track)
            if fmt == "edl":
                content = otio.adapters.write_to_string(tl, adapter_name="cmx_3600")
                return PlainTextResponse(
                    content=content,
                    media_type="text/plain; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="dual-script.edl"'},
                )
            content = otio.adapters.write_to_string(tl, adapter_name="otio_json")
            return PlainTextResponse(
                content=content,
                media_type="application/json; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="dual-script.otio"'},
            )

        # Default: CSV
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["Timecode", "End TC", "Section", "Visual & VFX", "VO", "SFX", "Transition", "Grade", "FX Cues (PRE/IN/POST)", "Duration (s)"])
        for b in beats:
            writer.writerow([
                b["start_tc"],
                b["end_tc"],
                b.get("section") or "",
                b.get("visual") or "",
                b.get("vo") or "",
                b.get("sfx") or "",
                b.get("transition") or "",
                b.get("grade") or "",
                " | ".join(_format_fx_marker_lines(_beat_fx(b))),
                f"{b['computed_duration_ms']/1000:.1f}",
            ])
        return PlainTextResponse(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="dual-script.csv"'},
        )
    finally:
        con.close()
