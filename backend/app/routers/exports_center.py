from __future__ import annotations

import json
import os
import platform
import subprocess
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

import app.config as app_cfg
from app.database import get_db
from app.models.audio_timeline import AudioMarker, AudioSection, AudioTrack, ScreenplayAudioLock, TimelineElement, TimelineMarker
from app.models.export_record import ExportRecord
from app.models.mind_studio import MindMapBoard
from app.models.project import Project
from app.models.visual_prod import ProductionTask, ShootBlock, Shot, StoryboardPanel
from app.routers.projects import _serialize_project, get_project_or_404, log_activity
from app.services.audio_service import (
    build_audacity_labels,
    build_cmx_3600_edl,
    build_markers_csv,
    build_srt,
    build_vtt,
)
from app.services.backup_service import (
    create_project_backup_zip,
    inspect_project_backup_zip,
    load_cached_restore_zip,
    restore_project_from_backup_zip,
    save_project_backup_archive,
)
from app.services.export_center_service import (
    build_deliverables_pack_zip,
    build_master_binder_html,
    build_production_workbook_xlsx,
    build_progress_report_print_html,
    build_project_subtitles,
    build_story_bible_print_html,
    compute_export_preflight,
    save_export_artifact,
    serialize_export_record,
)
from app.services.export_service import (
    build_progress_report_pdf,
    build_screenplay_docx,
    build_screenplay_fdx,
    build_screenplay_fountain,
    build_screenplay_pdf,
    build_screenplay_print_html,
    build_screenplay_txt,
    build_shot_list_csv,
    build_shot_list_pdf,
    build_story_bible_docx,
    build_story_bible_markdown,
    build_story_bible_pdf,
    build_storyboard_pdf,
    build_tasks_csv,
)
from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.sync_service import get_project_workspace_summary
from app.services.production_service import build_call_sheet_html, build_production_ics
from app.services.shot_service import build_shots_print_html, serialize_enriched_shots
from app.services.storyboard_service import (
    build_storyboard_print_html,
    render_storyboard_animatic_mp4,
    serialize_enriched_panels,
)
from app.services.timeline_service import (
    build_timeline_edl,
    build_timeline_fcpxml,
    build_timeline_srt,
    build_timeline_vtt,
    ensure_default_sequence_and_tracks,
)

router = APIRouter(prefix="/api/exports", tags=["export-center"])


class MasterBinderPayload(BaseModel):
    sections: list[str] = Field(
        default_factory=lambda: [
            "cover",
            "story_bible",
            "screenplay",
            "shot_list",
            "storyboard",
            "call_sheet",
            "progress_report",
        ]
    )
    output_mode: str = "print_html"  # print_html | deliverables_zip
    paper_size: str = "A4"  # A4 | Letter
    watermark: Optional[str] = None
    include_scene_numbers: bool = True
    include_studio_cues: bool = True
    storyboard_layout: str = "3x2"
    save_to_exports: bool = True


class BackupRequestPayload(BaseModel):
    mode: str = "full"  # full | metadata_only
    save_copy_in_backups: bool = True


class RestoreConfirmPayload(BaseModel):
    restore_token: str
    new_title: Optional[str] = None


def _mindmap_tree_markdown(board: MindMapBoard) -> str:
    try:
        graph = json.loads(board.graph_json or "{}")
    except Exception:
        graph = {}
    nodes = graph.get("nodes") or []
    edges = graph.get("edges") or []
    by_id = {n.get("id"): n for n in nodes if n.get("id")}
    children: dict[str, list[str]] = {}
    targets: set[str] = set()
    for e in edges:
        src, tgt = e.get("source"), e.get("target")
        if src and tgt:
            children.setdefault(src, []).append(tgt)
            targets.add(tgt)
    roots = [nid for nid in by_id if nid not in targets] or list(by_id.keys())[:1]
    lines = [f"# {board.title}"]

    def _walk(nid: str, depth: int):
        node = by_id.get(nid)
        if not node:
            return
        label = (node.get("data") or {}).get("label") or nid
        lines.append(f"{'  ' * depth}- {label}")
        for ch in children.get(nid, []):
            _walk(ch, depth + 1)

    for r in roots:
        _walk(r, 0)
    return "\n".join(lines)


@router.get("/{project_id}/preflight")
def api_export_preflight(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    return compute_export_preflight(db, proj)


@router.get("/{project_id}/history")
def api_export_history(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rows = (
        db.query(ExportRecord)
        .filter(ExportRecord.project_id == project_id)
        .order_by(ExportRecord.created_at.desc())
        .all()
    )
    return [serialize_export_record(r) for r in rows]


@router.get("/download/{record_id}")
def api_download_export_record(record_id: str, db: Session = Depends(get_db)):
    rec = db.query(ExportRecord).filter(ExportRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Export record not found.")
    proj = get_project_or_404(db, rec.project_id)
    proj_root = (app_cfg.PROJECTS_DIR / proj.slug).resolve()
    target = (proj_root / rec.relative_path).resolve()
    if proj_root not in target.parents or not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Export file missing from disk.")
    raw = target.read_bytes()
    media = "text/html; charset=utf-8" if rec.format == "pdf_html" else "application/octet-stream"
    headers = {} if rec.format == "pdf_html" else {"Content-Disposition": f'attachment; filename="{rec.filename}"'}
    return Response(content=raw, media_type=media, headers=headers)


@router.delete("/{record_id}")
def api_delete_export_record(record_id: str, db: Session = Depends(get_db)):
    rec = db.query(ExportRecord).filter(ExportRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Export record not found.")
    proj = db.query(Project).filter(Project.id == rec.project_id).first()
    if proj:
        proj_root = (app_cfg.PROJECTS_DIR / proj.slug).resolve()
        target = (proj_root / rec.relative_path).resolve()
        if proj_root in target.parents and target.exists() and target.is_file():
            try:
                target.unlink()
            except Exception:
                pass
    db.delete(rec)
    db.commit()
    return {"deleted": True}


@router.post("/{record_id}/reveal")
def api_reveal_export_record(record_id: str, db: Session = Depends(get_db)):
    rec = db.query(ExportRecord).filter(ExportRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Export record not found.")
    proj = get_project_or_404(db, rec.project_id)
    proj_root = (app_cfg.PROJECTS_DIR / proj.slug).resolve()
    fp = (proj_root / rec.relative_path).resolve()
    if proj_root not in fp.parents or not fp.exists():
        raise HTTPException(status_code=404, detail="Export file missing on disk.")
    opened = False
    try:
        sys_name = platform.system().lower()
        if sys_name == "windows" and os.environ.get("PYTEST_CURRENT_TEST") is None:
            subprocess.Popen(["explorer", f"/select,{str(fp)}"])
            opened = True
        elif sys_name == "darwin" and os.environ.get("PYTEST_CURRENT_TEST") is None:
            subprocess.Popen(["open", "-R", str(fp)])
            opened = True
    except Exception:
        opened = False
    return {"ok": True, "opened": opened, "path": str(fp)}


@router.post("/{record_id}/push-to-drive")
async def api_push_export_to_drive(record_id: str, db: Session = Depends(get_db)):
    rec = db.query(ExportRecord).filter(ExportRecord.id == record_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Export record not found.")
    proj = get_project_or_404(db, rec.project_id)
    if not oauth_manager.get_public_status().get("connected"):
        return {
            "ok": False,
            "data": None,
            "error": "Google Workspace is disconnected. Connect in Settings -> Google Workspace first.",
            "retryable": False,
        }
    proj_root = (app_cfg.PROJECTS_DIR / proj.slug).resolve()
    fp = (proj_root / rec.relative_path).resolve()
    if proj_root not in fp.parents or not fp.exists():
        raise HTTPException(status_code=404, detail="Saved artifact not found on disk.")
    summary = get_project_workspace_summary(db, proj.id)
    exports_fld = summary.get("folders", {}).get("exports") or summary.get("folders", {}).get("root") or {}
    parent_id = exports_fld.get("google_resource_id", "")
    up_res = await drive_service.upload_file(
        name=rec.filename,
        content=fp.read_bytes(),
        mime_type="application/octet-stream",
        parent_id=parent_id,
    )
    if up_res.get("ok") and isinstance(up_res.get("data"), dict):
        rec.drive_file_id = up_res["data"].get("id")
        db.commit()
    return up_res


@router.post("/{project_id}/master-binder")
def api_master_binder(project_id: str, payload: MasterBinderPayload, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    date_tag = datetime.now(timezone.utc).strftime("%Y%m%d")
    safe_title = "".join(c if c.isalnum() else "_" for c in proj.title).strip("_") or proj.slug

    if payload.output_mode == "deliverables_zip":
        raw = build_deliverables_pack_zip(
            db,
            proj,
            sections=payload.sections,
            paper_size=payload.paper_size,
            watermark=payload.watermark or "",
            include_scene_numbers=payload.include_scene_numbers,
            include_studio_cues=payload.include_studio_cues,
            storyboard_layout=payload.storyboard_layout,
        )
        fname = f"{safe_title}_Deliverables_{date_tag}.zip"
        if payload.save_to_exports:
            save_export_artifact(
                db,
                proj,
                artifact_type="master_binder",
                fmt="zip",
                filename=fname,
                raw_bytes=raw,
                options=payload.model_dump(),
            )
        return Response(
            content=raw,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    html_str = build_master_binder_html(
        db,
        proj,
        sections=payload.sections,
        paper_size=payload.paper_size,
        watermark=payload.watermark or "",
        include_scene_numbers=payload.include_scene_numbers,
        include_studio_cues=payload.include_studio_cues,
        storyboard_layout=payload.storyboard_layout,
    )
    raw = html_str.encode("utf-8")
    fname = f"{safe_title}_Master_Binder_{date_tag}.html"
    if payload.save_to_exports:
        save_export_artifact(
            db,
            proj,
            artifact_type="master_binder",
            fmt="pdf_html",
            filename=fname,
            raw_bytes=raw,
            options=payload.model_dump(),
        )
    return Response(content=raw, media_type="text/html; charset=utf-8")


@router.get("/{project_id}/production-workbook.xlsx")
def api_production_workbook_xlsx(
    project_id: str,
    save: bool = Query(default=True),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    raw = build_production_workbook_xlsx(db, proj)
    fname = f"{proj.slug}_production_workbook.xlsx"
    if save:
        save_export_artifact(
            db,
            proj,
            artifact_type="production_pack",
            fmt="xlsx",
            filename=fname,
            raw_bytes=raw,
        )
    return Response(
        content=raw,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@router.get("/{project_id}/deliverable/{kind}")
def api_export_deliverable(
    project_id: str,
    kind: str,
    paper_size: str = "A4",
    watermark: str = "",
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
    layout: str = "3x2",
    save: bool = False,
    download: bool = True,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    slug = proj.slug
    k = kind.lower().strip()

    raw: bytes
    media: str
    fname: str
    artifact_type: str
    fmt: str

    if k == "story-print":
        raw = build_story_bible_print_html(db, proj, paper_size=paper_size, watermark=watermark).encode("utf-8")
        media, fname, artifact_type, fmt = "text/html; charset=utf-8", f"{slug}_story_bible.html", "story_bible", "pdf_html"
    elif k == "story-md":
        raw = build_story_bible_markdown(db, proj).encode("utf-8")
        media, fname, artifact_type, fmt = "text/markdown; charset=utf-8", f"{slug}_story_bible.md", "story_bible", "md"
    elif k == "story-docx":
        raw = build_story_bible_docx(db, proj)
        media, fname, artifact_type, fmt = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", f"{slug}_story_bible.docx", "story_bible", "docx"
    elif k == "story-pdf":
        raw = build_story_bible_pdf(db, proj)
        media, fname, artifact_type, fmt = "application/pdf", f"{slug}_story_bible.pdf", "story_bible", "pdf"
    elif k == "mindmap-md":
        boards = db.query(MindMapBoard).filter(MindMapBoard.project_id == project_id).all()
        md = "\n\n".join(_mindmap_tree_markdown(b) for b in boards) if boards else "# No Mind Maps created yet."
        raw = md.encode("utf-8")
        media, fname, artifact_type, fmt = "text/markdown; charset=utf-8", f"{slug}_mind_maps.md", "story_bible", "md"
    elif k == "mindmap-json":
        boards = db.query(MindMapBoard).filter(MindMapBoard.project_id == project_id).all()
        payload = [{"id": b.id, "title": b.title, "graph": json.loads(b.graph_json or "{}")} for b in boards]
        raw = json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")
        media, fname, artifact_type, fmt = "application/json; charset=utf-8", f"{slug}_mind_maps.json", "story_bible", "json"
    elif k == "screenplay-print":
        raw = build_screenplay_print_html(db, proj, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues, watermark=watermark).encode("utf-8")
        media, fname, artifact_type, fmt = "text/html; charset=utf-8", f"{slug}_screenplay_print.html", "screenplay", "pdf_html"
    elif k == "screenplay-fdx":
        raw = build_screenplay_fdx(db, proj, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues)
        media, fname, artifact_type, fmt = "application/xml; charset=utf-8", f"{slug}_screenplay.fdx", "screenplay", "fdx"
    elif k == "screenplay-docx":
        raw = build_screenplay_docx(db, proj, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues)
        media, fname, artifact_type, fmt = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", f"{slug}_screenplay.docx", "screenplay", "docx"
    elif k == "screenplay-fountain":
        raw = build_screenplay_fountain(db, proj, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues).encode("utf-8")
        media, fname, artifact_type, fmt = "text/plain; charset=utf-8", f"{slug}_screenplay.fountain", "screenplay", "fountain"
    elif k == "screenplay-txt":
        raw = build_screenplay_txt(db, proj, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues).encode("utf-8")
        media, fname, artifact_type, fmt = "text/plain; charset=utf-8", f"{slug}_screenplay.txt", "screenplay", "txt"
    elif k == "screenplay-pdf":
        raw = build_screenplay_pdf(db, proj)
        media, fname, artifact_type, fmt = "application/pdf", f"{slug}_screenplay.pdf", "screenplay", "pdf"
    elif k == "shots-print":
        shots = db.query(Shot).filter(Shot.project_id == project_id).order_by(Shot.sort_order, Shot.shot_number).all()
        enriched = serialize_enriched_shots(db, project_id, shots, project_slug=proj.slug)
        raw = build_shots_print_html(proj, enriched).encode("utf-8")
        media, fname, artifact_type, fmt = "text/html; charset=utf-8", f"{slug}_shots_print.html", "production_pack", "pdf_html"
    elif k == "shots-csv":
        raw = build_shot_list_csv(db, proj)
        media, fname, artifact_type, fmt = "text/csv; charset=utf-8", f"{slug}_shot_list.csv", "production_pack", "csv"
    elif k == "shots-pdf":
        raw = build_shot_list_pdf(db, proj)
        media, fname, artifact_type, fmt = "application/pdf", f"{slug}_shot_list.pdf", "production_pack", "pdf"
    elif k == "storyboard-print":
        panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number).all()
        enriched = serialize_enriched_panels(db, proj, panels)
        raw = build_storyboard_print_html(proj, enriched, layout=layout).encode("utf-8")
        media, fname, artifact_type, fmt = "text/html; charset=utf-8", f"{slug}_storyboard_print.html", "production_pack", "pdf_html"
    elif k == "storyboard-pdf":
        raw = build_storyboard_pdf(db, proj)
        media, fname, artifact_type, fmt = "application/pdf", f"{slug}_storyboard.pdf", "production_pack", "pdf"
    elif k == "call-sheet-print":
        tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).all()
        blocks = db.query(ShootBlock).filter(ShootBlock.project_id == project_id).order_by(ShootBlock.shoot_date).all()
        raw = build_call_sheet_html(db, proj, tasks, blocks).encode("utf-8")
        media, fname, artifact_type, fmt = "text/html; charset=utf-8", f"{slug}_call_sheet_print.html", "production_pack", "pdf_html"
    elif k == "shoot-ics":
        tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).all()
        blocks = db.query(ShootBlock).filter(ShootBlock.project_id == project_id).order_by(ShootBlock.shoot_date).all()
        raw = build_production_ics(proj, tasks, blocks).encode("utf-8")
        media, fname, artifact_type, fmt = "text/calendar; charset=utf-8", f"{slug}_shoot_schedule.ics", "production_pack", "ics"
    elif k == "tasks-csv":
        raw = build_tasks_csv(db, proj)
        media, fname, artifact_type, fmt = "text/csv; charset=utf-8", f"{slug}_tasks.csv", "production_pack", "csv"
    elif k == "progress-print":
        raw = build_progress_report_print_html(db, proj, paper_size=paper_size, watermark=watermark).encode("utf-8")
        media, fname, artifact_type, fmt = "text/html; charset=utf-8", f"{slug}_progress_report.html", "production_pack", "pdf_html"
    elif k == "progress-pdf":
        raw = build_progress_report_pdf(db, proj)
        media, fname, artifact_type, fmt = "application/pdf", f"{slug}_progress_report.pdf", "production_pack", "pdf"
    elif k in ("nle-fcpxml", "nle-edl", "nle-srt", "nle-vtt"):
        seq, tracks = ensure_default_sequence_and_tracks(db, project_id)
        elems = db.query(TimelineElement).filter(TimelineElement.project_id == project_id, TimelineElement.sequence_id == seq.id).order_by(TimelineElement.start_ms).all()
        tmarkers = db.query(TimelineMarker).filter(TimelineMarker.project_id == project_id, TimelineMarker.sequence_id == seq.id).all()
        if k == "nle-fcpxml":
            raw = build_timeline_fcpxml(proj, seq, tracks, elems, tmarkers).encode("utf-8")
            media, fname, artifact_type, fmt = "application/xml; charset=utf-8", f"{slug}_rough_cut.fcpxml", "nle_handoff", "fcpxml"
        elif k == "nle-edl":
            raw = build_timeline_edl(seq, tracks, elems, tmarkers).encode("utf-8")
            media, fname, artifact_type, fmt = "text/plain; charset=utf-8", f"{slug}_rough_cut.edl", "nle_handoff", "edl"
        elif k == "nle-srt":
            raw = build_project_subtitles(db, proj, tracks, elems, fmt="srt").encode("utf-8")
            media, fname, artifact_type, fmt = "application/x-subrip; charset=utf-8", f"{slug}_subtitles.srt", "nle_handoff", "srt"
        else:
            raw = build_project_subtitles(db, proj, tracks, elems, fmt="vtt").encode("utf-8")
            media, fname, artifact_type, fmt = "text/vtt; charset=utf-8", f"{slug}_subtitles.vtt", "nle_handoff", "vtt"
    elif k in ("nle-markers-csv", "nle-audacity"):
        track = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).first()
        markers = db.query(AudioMarker).filter(AudioMarker.audio_track_id == track.id).all() if track else []
        sections = db.query(AudioSection).filter(AudioSection.audio_track_id == track.id).all() if track else []
        title = track.title if track else proj.title
        if k == "nle-markers-csv":
            raw = build_markers_csv(title, markers, sections).encode("utf-8")
            media, fname, artifact_type, fmt = "text/csv; charset=utf-8", f"{slug}_audio_markers.csv", "nle_handoff", "csv"
        else:
            raw = build_audacity_labels(markers, sections).encode("utf-8")
            media, fname, artifact_type, fmt = "text/plain; charset=utf-8", f"{slug}_audacity_labels.txt", "nle_handoff", "txt"
    elif k == "animatic-mp4":
        panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number).all()
        res = render_storyboard_animatic_mp4(db, proj, panels)
        if not res.get("ok"):
            raise HTTPException(status_code=422, detail=res.get("error") or "ffmpeg unavailable for MP4 animatic rendering.")
        fp = (app_cfg.PROJECTS_DIR / proj.slug / res["relative_path"]).resolve()
        raw = fp.read_bytes()
        media, fname, artifact_type, fmt = "video/mp4", f"{slug}_animatic.mp4", "nle_handoff", "mp4"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported deliverable kind '{kind}'.")

    if save:
        save_export_artifact(db, proj, artifact_type=artifact_type, fmt=fmt, filename=fname, raw_bytes=raw)

    headers = {}
    if download and fmt != "pdf_html":
        headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    return Response(content=raw, media_type=media, headers=headers)


@router.post("/{project_id}/backup")
def api_create_backup(project_id: str, payload: BackupRequestPayload, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    mode = "metadata_only" if payload.mode == "metadata_only" else "full"
    if payload.save_copy_in_backups:
        saved = save_project_backup_archive(db, proj, mode=mode)
        return Response(
            content=saved["raw_bytes"],
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="{saved["filename"]}"',
                "X-Export-Record-Id": saved["record_id"],
            },
        )
    raw = create_project_backup_zip(db, proj, mode=mode)
    return Response(
        content=raw,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{proj.slug}_{mode}.zip"'},
    )


@router.get("/{project_id}/backup")
def api_download_backup(
    project_id: str,
    mode: str = "full",
    save: bool = True,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    bmode = "metadata_only" if mode == "metadata_only" else "full"
    if save:
        saved = save_project_backup_archive(db, proj, mode=bmode)
        return Response(
            content=saved["raw_bytes"],
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{saved["filename"]}"'},
        )
    raw = create_project_backup_zip(db, proj, mode=bmode)
    return Response(
        content=raw,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{proj.slug}_{bmode}.zip"'},
    )


@router.post("/restore/inspect")
async def api_inspect_restore_backup(file: UploadFile = File(...)):
    raw = await file.read()
    return inspect_project_backup_zip(raw)


@router.post("/restore/confirm", status_code=201)
def api_confirm_restore_backup(payload: RestoreConfirmPayload, db: Session = Depends(get_db)):
    zip_bytes = load_cached_restore_zip(payload.restore_token)
    proj = restore_project_from_backup_zip(db, zip_bytes, override_title=payload.new_title)
    return _serialize_project(db, proj)
