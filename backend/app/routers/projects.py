from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

import app.config as app_cfg
from app.database import get_db
from app.models.audio_timeline import AudioTrack
from app.models.google_workspace import GoogleWorkspaceLink
from app.models.planning import Act, Beat, MindMap, MindMapEdge, MindMapNode, Sequence
from app.models.project import ActivityLog, Note, Project, ProjectSettings
from app.models.screenplay import Scene, SceneElement
from app.models.story import (
    Character,
    CharacterRelationship,
    Idea,
    SnowflakeStage,
    StoryFoundation,
    Storyline,
    WorldItem,
)
from app.models.visual_prod import Asset, ProductionTask, Shot, StoryboardPanel
from app.schemas.projects import (
    ActivityLogOut,
    NoteCreate,
    NoteOut,
    NotePromotePayload,
    NoteUpdate,
    ProjectCreate,
    ProjectOut,
    ProjectProgressSummary,
    ProjectSettingsOut,
    ProjectSettingsUpdate,
    ProjectStorageSummary,
    ProjectUpdate,
)
from app.services.backup_service import save_project_backup_archive
from app.services.dashboard_service import (
    build_project_search_index,
    compute_project_readiness,
    get_grouped_project_activity,
)
from app.services.project_bootstrap import bootstrap_project_defaults, log_activity
from app.services.storage import (
    clone_project_folder,
    compute_project_storage_summary,
    delete_project_file_safely,
    delete_project_folder_safely,
    make_unique_project_slug,
    resolve_project_subpath,
    save_uploaded_file,
)
from app.services.turso_sync import (
    get_runtime_mode as get_sync_runtime_mode,
    is_turso_configured,
    seconds_since_last_sync,
    sync_all,
)

router = APIRouter(prefix="/api", tags=["projects"])


def _compute_progress(db: Session, project_id: str) -> ProjectProgressSummary:
    readiness = compute_project_readiness(db, project_id)
    pc = readiness["pipeline_counts"]
    score = int(readiness["readiness_score"])
    return ProjectProgressSummary(
        characters_count=pc["characters"],
        mind_maps_count=pc["mind_maps"],
        beats_count=pc["beats"],
        scenes_count=pc["scenes"],
        shots_count=pc["shots"],
        storyboard_panels_count=pc["boards"],
        audio_tracks_count=pc["audio"],
        tasks_total=pc["tasks"],
        tasks_completed=pc["tasks_done"],
        assets_count=pc["assets"],
        completion_pct=score,
        readiness_score=score,
    )


def _serialize_project(db: Session, proj: Project) -> ProjectOut:
    out = ProjectOut.model_validate(proj)
    if not out.poster_path and out.cover_image_path:
        out.poster_path = out.cover_image_path
    out.progress = _compute_progress(db, proj.id)
    out.settings = ProjectSettingsOut.model_validate(proj.settings) if proj.settings else None
    out.storage_summary = ProjectStorageSummary.model_validate(compute_project_storage_summary(proj.slug))
    out.drive_linked = (
        db.query(GoogleWorkspaceLink)
        .filter(GoogleWorkspaceLink.project_id == proj.id)
        .first()
        is not None
    )
    latest_act = (
        db.query(ActivityLog.created_at)
        .filter(ActivityLog.project_id == proj.id)
        .order_by(ActivityLog.created_at.desc())
        .first()
    )
    out.last_activity_at = latest_act[0] if latest_act else proj.updated_at
    return out


def get_project_or_404(db: Session, project_id: str) -> Project:
    proj = db.query(Project).filter(Project.id == project_id).first()
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found.")
    return proj


@router.get("/dashboard")
def get_dashboard(db: Session = Depends(get_db)):
    projects = (
        db.query(Project)
        .filter(Project.is_archived == False)  # noqa: E712
        .order_by(Project.last_opened_at.desc())
        .limit(8)
        .all()
    )
    archived_count = db.query(Project).filter(Project.is_archived == True).count()  # noqa: E712
    pending_tasks = (
        db.query(ProductionTask)
        .filter(ProductionTask.status != "Completed")
        .order_by(ProductionTask.due_date.asc(), ProductionTask.updated_at.desc())
        .limit(10)
        .all()
    )
    recent_scenes = (
        db.query(Scene)
        .order_by(Scene.updated_at.desc())
        .limit(8)
        .all()
    )
    recent_notes = (
        db.query(Note)
        .order_by(Note.pinned.desc(), Note.updated_at.desc())
        .limit(8)
        .all()
    )
    recent_activity = (
        db.query(ActivityLog)
        .order_by(ActivityLog.created_at.desc())
        .limit(12)
        .all()
    )
    return {
        "recent_projects": [_serialize_project(db, p) for p in projects],
        "active_projects_count": db.query(Project).filter(Project.is_archived == False).count(),  # noqa: E712
        "archived_projects_count": archived_count,
        "pending_tasks": [
            {
                "id": t.id,
                "project_id": t.project_id,
                "title": t.title,
                "department": t.department,
                "priority": t.priority,
                "status": t.status,
                "due_date": t.due_date,
            }
            for t in pending_tasks
        ],
        "recent_scenes": [
            {
                "id": s.id,
                "project_id": s.project_id,
                "scene_number": s.scene_number,
                "slugline": s.slugline,
                "status": s.status,
                "updated_at": s.updated_at,
            }
            for s in recent_scenes
        ],
        "notes": [NoteOut.model_validate(n) for n in recent_notes],
        "activities": [ActivityLogOut.model_validate(a) for a in recent_activity],
    }


@router.get("/projects", response_model=list[ProjectOut])
def list_projects(
    archived: str = Query(default="active", pattern="^(active|archived|all)$"),
    q: str = "",
    db: Session = Depends(get_db),
):
    # On-demand cloud hydration guard if Render booted empty or woke up before sync finished
    if get_sync_runtime_mode() == "cloud" and is_turso_configured():
        total_local = db.query(Project).count()
        elapsed = seconds_since_last_sync()
        if total_local == 0 and (elapsed is None or elapsed >= 30.0):
            try:
                sync_all()
                db.expire_all()
            except Exception:
                pass
    query = db.query(Project)
    if archived == "active":
        query = query.filter(Project.is_archived == False)  # noqa: E712
    elif archived == "archived":
        query = query.filter(Project.is_archived == True)  # noqa: E712
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            (Project.title.ilike(like))
            | (Project.genre.ilike(like))
            | (Project.short_description.ilike(like))
        )
    items = query.order_by(Project.last_opened_at.desc()).all()
    return [_serialize_project(db, p) for p in items]


@router.post("/projects", response_model=ProjectOut, status_code=201)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)):
    existing_slugs = {r[0] for r in db.query(Project.slug).all()}
    slug = make_unique_project_slug(payload.title, existing_slugs)
    proj = Project(
        slug=slug,
        title=payload.title.strip(),
        project_type=payload.project_type,
        short_description=payload.short_description,
        genre=payload.genre,
        language=payload.language,
        status=payload.status,
        target_duration=payload.target_duration,
        creation_date=payload.creation_date or datetime.now(timezone.utc).date().isoformat(),
        cover_image_path=payload.cover_image_path or payload.poster_path,
        format_preset=payload.format_preset,
        aspect_ratio=payload.aspect_ratio,
        logline_short=payload.logline_short,
        tags_json=payload.tags_json,
        accent_color=payload.accent_color,
        poster_path=payload.poster_path or payload.cover_image_path,
    )
    db.add(proj)
    db.flush()
    bootstrap_project_defaults(db, proj, create_skeleton=True)
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.get("/projects/{project_id}", response_model=ProjectOut)
def get_project(project_id: str, touch: bool = True, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    if touch:
        proj.last_opened_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(proj)
    return _serialize_project(db, proj)


@router.patch("/projects/{project_id}", response_model=ProjectOut)
def update_project(project_id: str, payload: ProjectUpdate, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(proj, k, v.strip() if isinstance(v, str) and k == "title" else v)
    proj.sync_version += 1
    log_activity(db, proj.id, "Projects", "updated", f"Updated project details for '{proj.title}'.")
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.patch("/projects/{project_id}/settings", response_model=ProjectSettingsOut)
def update_project_settings(
    project_id: str, payload: ProjectSettingsUpdate, db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    settings = proj.settings
    if not settings:
        settings = ProjectSettings(project_id=proj.id)
        db.add(settings)
    data = payload.model_dump(exclude_unset=True)
    for k in ("default_fps", "aspect_ratio", "screenplay_font_size", "autosave_interval_sec", "custom_notes"):
        if k in data:
            val = data[k]
            if k == "default_fps" and val is not None:
                val = int(round(float(val)))
            setattr(settings, k, val)
    # Single source of truth sync onto Project slate columns
    if "aspect_ratio" in data and data["aspect_ratio"]:
        proj.aspect_ratio = str(data["aspect_ratio"]).strip()
    if "language" in data and data["language"]:
        proj.language = str(data["language"]).strip()
    if "target_duration" in data and data["target_duration"]:
        proj.target_duration = str(data["target_duration"]).strip()
    if "status" in data and data["status"]:
        proj.status = str(data["status"]).strip()
    db.commit()
    db.refresh(settings)
    return ProjectSettingsOut.model_validate(settings)


@router.post("/projects/{project_id}/cover", response_model=ProjectOut)
async def upload_project_cover(
    project_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "assets", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif"}
    )
    proj.cover_image_path = rel_path
    proj.poster_path = rel_path
    log_activity(db, proj.id, "Projects", "cover_updated", f"Updated cover image for '{proj.title}'.")
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.post("/projects/{project_id}/poster", response_model=ProjectOut)
async def upload_project_poster(
    project_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    allowed_mimes = {"image/png", "image/jpeg", "image/webp", "image/gif"}
    mime = (file.content_type or "").lower()
    if mime and mime not in allowed_mimes:
        raise HTTPException(status_code=400, detail=f"Unsupported image MIME type '{mime}'.")
    raw_peek = await file.read()
    max_poster_bytes = 5 * 1024 * 1024
    if len(raw_peek) > max_poster_bytes:
        raise HTTPException(status_code=413, detail="Poster image exceeds 5 MB size cap.")
    await file.seek(0)
    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "assets", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif"}
    )
    proj.poster_path = rel_path
    proj.cover_image_path = rel_path
    log_activity(db, proj.id, "Projects", "poster_updated", f"Updated slate poster for '{proj.title}'.")
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.delete("/projects/{project_id}/poster", response_model=ProjectOut)
def delete_project_poster(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    old_path = proj.poster_path or proj.cover_image_path
    if old_path:
        delete_project_file_safely(proj.slug, old_path)
    proj.poster_path = ""
    proj.cover_image_path = ""
    log_activity(db, proj.id, "Projects", "poster_removed", f"Reverted slate cover for '{proj.title}'.")
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


class ArchiveTogglePayload(BaseModel):
    is_archived: bool | None = None


@router.patch("/projects/{project_id}/archive", response_model=ProjectOut)
def toggle_archive_project(
    project_id: str,
    payload: ArchiveTogglePayload | None = Body(default=None),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    next_archived = (not proj.is_archived) if (payload is None or payload.is_archived is None) else bool(payload.is_archived)
    proj.is_archived = next_archived
    if next_archived:
        proj.status = "archived"
        log_activity(db, proj.id, "Projects", "archived", f"Archived slate '{proj.title}'.")
    else:
        if (proj.status or "").lower() == "archived":
            proj.status = "developing"
        proj.last_opened_at = datetime.now(timezone.utc)
        log_activity(db, proj.id, "Projects", "reopened", f"Restored slate '{proj.title}' from archive.")
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.post("/projects/{project_id}/open-folder")
def open_project_folder(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    root = app_cfg.PROJECTS_DIR.resolve()
    proj_dir = (app_cfg.PROJECTS_DIR / proj.slug).resolve()
    if root not in proj_dir.parents:
        raise HTTPException(status_code=400, detail="Invalid project directory.")
    proj_dir.mkdir(parents=True, exist_ok=True)
    opened = False
    if os.environ.get("PYTEST_CURRENT_TEST") is None and os.environ.get("MITHRAMANDALI_HEADLESS") != "1":
        try:
            if sys.platform.startswith("win"):
                os.startfile(str(proj_dir))  # type: ignore[attr-defined]
                opened = True
            elif sys.platform == "darwin":
                subprocess.Popen(["open", str(proj_dir)])
                opened = True
            elif os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"):
                subprocess.Popen(["xdg-open", str(proj_dir)])
                opened = True
        except Exception:
            opened = False
    return {"opened": opened, "path": str(proj_dir)}


@router.post("/projects/{project_id}/backup")
def create_and_save_project_backup(
    project_id: str,
    download: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    info = save_project_backup_archive(db, proj)
    if download:
        return Response(
            content=info["raw_bytes"],
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{info["filename"]}"'},
        )
    return {
        "ok": True,
        "filename": info["filename"],
        "relative_path": info["relative_path"],
        "bytes": info["bytes"],
        "last_backup_at": info["last_backup_at"],
        "download_url": info["download_url"],
    }


@router.get("/projects/{project_id}/backups/{filename}")
def download_saved_backup_archive(project_id: str, filename: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    safe_name = Path(filename).name
    if not safe_name.endswith(".zip"):
        raise HTTPException(status_code=400, detail="Invalid backup archive filename.")
    target = resolve_project_subpath(proj.slug, f"backups/{safe_name}")
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Backup archive not found.")
    return FileResponse(target, media_type="application/zip", filename=safe_name)


@router.post("/projects/{project_id}/archive", response_model=ProjectOut)
def archive_project(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    proj.is_archived = True
    proj.status = "Archived"
    log_activity(db, proj.id, "Projects", "archived", f"Archived project '{proj.title}'.")
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.post("/projects/{project_id}/unarchive", response_model=ProjectOut)
def unarchive_project(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    proj.is_archived = False
    if proj.status == "Archived":
        proj.status = "Developing"
    proj.last_opened_at = datetime.now(timezone.utc)
    log_activity(db, proj.id, "Projects", "reopened", f"Reopened project '{proj.title}'.")
    db.commit()
    db.refresh(proj)
    return _serialize_project(db, proj)


@router.post("/projects/{project_id}/duplicate", response_model=ProjectOut, status_code=201)
def duplicate_project(project_id: str, db: Session = Depends(get_db)):
    src = get_project_or_404(db, project_id)
    existing_slugs = {r[0] for r in db.query(Project.slug).all()}
    new_title = f"{src.title} (Copy)"
    new_slug = make_unique_project_slug(new_title, existing_slugs)
    dup = Project(
        slug=new_slug,
        title=new_title,
        project_type=src.project_type,
        short_description=src.short_description,
        genre=src.genre,
        language=src.language,
        status=src.status,
        target_duration=src.target_duration,
        creation_date=datetime.now(timezone.utc).date().isoformat(),
        cover_image_path=src.cover_image_path,
        format_preset=src.format_preset,
        aspect_ratio=src.aspect_ratio,
        logline_short=src.logline_short,
        tags_json=src.tags_json,
        accent_color=src.accent_color,
        poster_path=src.poster_path,
        is_archived=False,
    )
    db.add(dup)
    db.flush()
    clone_project_folder(src.slug, dup.slug)

    id_map: dict[str, str] = {src.id: dup.id}

    def remap(old_id: str | None) -> str | None:
        if not old_id:
            return None
        if old_id not in id_map:
            id_map[old_id] = str(uuid.uuid4())
        return id_map[old_id]

    def clone_rows(model_cls, rows, fk_fields=("project_id",)):
        for row in rows:
            kwargs = {}
            for col in model_cls.__table__.columns:
                if col.name in ("created_at", "updated_at"):
                    continue
                val = getattr(row, col.name)
                if col.name == "id" or col.name in fk_fields:
                    kwargs[col.name] = remap(val)
                else:
                    kwargs[col.name] = val
            if hasattr(model_cls, "project_id"):
                kwargs["project_id"] = dup.id
            db.add(model_cls(**kwargs))

    clone_rows(ProjectSettings, db.query(ProjectSettings).filter(ProjectSettings.project_id == src.id).all())
    clone_rows(StoryFoundation, db.query(StoryFoundation).filter(StoryFoundation.project_id == src.id).all())
    clone_rows(SnowflakeStage, db.query(SnowflakeStage).filter(SnowflakeStage.project_id == src.id).all())
    clone_rows(Character, db.query(Character).filter(Character.project_id == src.id).all())
    clone_rows(
        CharacterRelationship,
        db.query(CharacterRelationship).filter(CharacterRelationship.project_id == src.id).all(),
        fk_fields=("project_id", "source_character_id", "target_character_id"),
    )
    clone_rows(WorldItem, db.query(WorldItem).filter(WorldItem.project_id == src.id).all())
    clone_rows(Storyline, db.query(Storyline).filter(Storyline.project_id == src.id).all(), fk_fields=("project_id", "character_id"))
    clone_rows(Act, db.query(Act).filter(Act.project_id == src.id).all())
    clone_rows(Sequence, db.query(Sequence).filter(Sequence.project_id == src.id).all(), fk_fields=("project_id", "act_id"))
    clone_rows(Beat, db.query(Beat).filter(Beat.project_id == src.id).all(), fk_fields=("project_id", "act_id", "sequence_id", "linked_scene_id"))
    scenes = db.query(Scene).filter(Scene.project_id == src.id).all()
    clone_rows(Scene, scenes, fk_fields=("project_id", "beat_id", "location_id"))
    scene_ids = [s.id for s in scenes]
    if scene_ids:
        for el in db.query(SceneElement).filter(SceneElement.scene_id.in_(scene_ids)).all():
            db.add(
                SceneElement(
                    id=remap(el.id),
                    scene_id=remap(el.scene_id),
                    element_type=el.element_type,
                    content=el.content,
                    character_id=remap(el.character_id),
                    sort_order=el.sort_order,
                    audio_start_ms=el.audio_start_ms,
                    audio_end_ms=el.audio_end_ms,
                )
            )
    maps = db.query(MindMap).filter(MindMap.project_id == src.id).all()
    clone_rows(MindMap, maps)
    map_ids = [m.id for m in maps]
    if map_ids:
        for n in db.query(MindMapNode).filter(MindMapNode.mind_map_id.in_(map_ids)).all():
            db.add(
                MindMapNode(
                    id=remap(n.id),
                    mind_map_id=remap(n.mind_map_id),
                    category=n.category,
                    label=n.label,
                    description=n.description,
                    notes=n.notes,
                    color=n.color,
                    pos_x=n.pos_x,
                    pos_y=n.pos_y,
                    linked_entity_type=n.linked_entity_type,
                    linked_entity_id=remap(n.linked_entity_id) if n.linked_entity_id else "",
                )
            )
        for e in db.query(MindMapEdge).filter(MindMapEdge.mind_map_id.in_(map_ids)).all():
            db.add(
                MindMapEdge(
                    id=remap(e.id),
                    mind_map_id=remap(e.mind_map_id),
                    source_node_id=remap(e.source_node_id),
                    target_node_id=remap(e.target_node_id),
                    label=e.label,
                )
            )
    clone_rows(Shot, db.query(Shot).filter(Shot.project_id == src.id).all(), fk_fields=("project_id", "scene_id", "character_id", "location_id"))
    clone_rows(StoryboardPanel, db.query(StoryboardPanel).filter(StoryboardPanel.project_id == src.id).all(), fk_fields=("project_id", "shot_id", "scene_id"))
    clone_rows(ProductionTask, db.query(ProductionTask).filter(ProductionTask.project_id == src.id).all(), fk_fields=("project_id", "scene_id", "shot_id"))
    clone_rows(Note, db.query(Note).filter(Note.project_id == src.id).all())

    log_activity(db, dup.id, "Projects", "duplicated", f"Duplicated from '{src.title}'.")
    db.commit()
    db.refresh(dup)
    return _serialize_project(db, dup)


@router.delete("/projects/{project_id}")
def delete_project(
    project_id: str,
    confirm_slug: str = Query(default=""),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    if confirm_slug.strip() != proj.slug:
        raise HTTPException(
            status_code=400,
            detail=f"Confirmation slug '{proj.slug}' is required to delete permanently.",
        )
    slug = proj.slug
    title = proj.title
    db.delete(proj)
    db.commit()
    delete_project_folder_safely(slug)
    return {"deleted": True, "title": title, "slug": slug}


@router.get("/projects/{project_id}/dashboard")
def get_project_dashboard(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    readiness = compute_project_readiness(db, project_id)
    pending_tasks = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == project_id, ProductionTask.status != "Completed")
        .order_by(ProductionTask.due_date.asc(), ProductionTask.updated_at.desc())
        .limit(12)
        .all()
    )
    recent_scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.updated_at.desc())
        .limit(8)
        .all()
    )
    notes = (
        db.query(Note)
        .filter(Note.project_id == project_id)
        .order_by(Note.pinned.desc(), Note.sort_order.asc(), Note.updated_at.desc())
        .limit(20)
        .all()
    )
    activities = get_grouped_project_activity(db, project_id, limit=25)
    return {
        "project": _serialize_project(db, proj),
        "pipeline_counts": readiness["pipeline_counts"],
        "stage_breakdown": readiness["stage_breakdown"],
        "readiness_score": readiness["readiness_score"],
        "next_actions": readiness["next_actions"],
        "pending_tasks": [
            {
                "id": t.id,
                "project_id": t.project_id,
                "title": t.title,
                "department": t.department,
                "priority": t.priority,
                "status": t.status,
                "due_date": t.due_date,
            }
            for t in pending_tasks
        ],
        "recent_scenes": [
            {
                "id": s.id,
                "project_id": s.project_id,
                "scene_number": s.scene_number,
                "slugline": s.slugline,
                "status": s.status,
                "updated_at": s.updated_at,
            }
            for s in recent_scenes
        ],
        "notes": [NoteOut.model_validate(n) for n in notes],
        "activities": activities,
    }


@router.get("/projects/{project_id}/search-index")
def get_project_search_index(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    return {"project_id": project_id, "items": build_project_search_index(db, project_id)}


@router.get("/projects/{project_id}/activity")
def get_project_activity(
    project_id: str,
    category: str = Query(default="all"),
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    return get_grouped_project_activity(db, project_id, category=category, limit=limit)


@router.get("/notes", response_model=list[NoteOut])
def list_notes(project_id: str | None = None, db: Session = Depends(get_db)):
    q = db.query(Note)
    if project_id:
        q = q.filter(Note.project_id == project_id)
    return [
        NoteOut.model_validate(n)
        for n in q.order_by(Note.pinned.desc(), Note.sort_order.asc(), Note.updated_at.desc()).all()
    ]


@router.post("/notes", response_model=NoteOut, status_code=201)
def create_note(payload: NoteCreate, db: Session = Depends(get_db)):
    if payload.project_id:
        get_project_or_404(db, payload.project_id)
    data = payload.model_dump(exclude={"is_pinned"})
    if payload.is_pinned is not None:
        data["pinned"] = bool(payload.is_pinned)
    note = Note(**data)
    db.add(note)
    db.commit()
    db.refresh(note)
    return NoteOut.model_validate(note)


@router.patch("/notes/{note_id}", response_model=NoteOut)
def update_note(note_id: str, payload: NoteUpdate, db: Session = Depends(get_db)):
    note = db.query(Note).filter(Note.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")
    updates = payload.model_dump(exclude_unset=True)
    if "is_pinned" in updates:
        pinned_val = updates.pop("is_pinned")
        if pinned_val is not None and "pinned" not in updates:
            updates["pinned"] = bool(pinned_val)
    for k, v in updates.items():
        setattr(note, k, v)
    db.commit()
    db.refresh(note)
    return NoteOut.model_validate(note)


@router.post("/projects/{project_id}/notes/{note_id}/promote")
def promote_note(
    project_id: str,
    note_id: str,
    payload: NotePromotePayload,
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    note = db.query(Note).filter(Note.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")

    if payload.target == "task":
        task = ProductionTask(
            project_id=project_id,
            title=note.title,
            description=note.content,
            department=payload.department or (note.category if note.category != "General" else "Direction"),
            priority=payload.priority or "Medium",
            status="Not started",
            notes=f"Promoted from pinned note ({note.category}).",
        )
        db.add(task)
        db.flush()
        log_activity(db, project_id, "Production Manager", "note_promoted_task", f"Promoted note '{note.title}' to Production Task.", "task", task.id)
        db.commit()
        return {
            "ok": True,
            "target": "task",
            "created_id": task.id,
            "title": task.title,
            "undo_endpoint": f"/api/tasks/{task.id}",
        }

    idea = Idea(
        project_id=project_id,
        title=note.title,
        category=note.category or "Story concept",
        content=note.content,
        status="spark",
    )
    db.add(idea)
    db.flush()
    log_activity(db, project_id, "Story Lab", "note_promoted_idea", f"Promoted note '{note.title}' to Story Lab Idea Vault.", "idea", idea.id)
    db.commit()
    return {
        "ok": True,
        "target": "idea",
        "created_id": idea.id,
        "title": idea.title,
        "undo_endpoint": f"/api/ideas/{idea.id}",
    }


@router.delete("/notes/{note_id}")
def delete_note(note_id: str, db: Session = Depends(get_db)):
    note = db.query(Note).filter(Note.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")
    db.delete(note)
    db.commit()
    return {"deleted": True}
