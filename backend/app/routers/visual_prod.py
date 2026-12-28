from __future__ import annotations

import json
import re

from fastapi import APIRouter, Body, Depends, File, HTTPException, Response, UploadFile
from sqlalchemy.orm import Session

import app.config as app_cfg
from app.database import get_db
from app.models.visual_prod import ProductionTask, ShootBlock, Shot, StoryboardPanel
from app.routers.projects import get_project_or_404
from app.schemas.production import (
    ProductionTaskCreate,
    ProductionTaskOut,
    ProductionTaskUpdate,
    ShootBlockCreate,
    ShootBlockOut,
    ShootBlockUpdate,
    ShotCreate,
    ShotOut,
    ShotUpdate,
    StoryboardPanelCreate,
    StoryboardPanelOut,
    StoryboardPanelUpdate,
)
from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.gmail_service import gmail_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.sync_service import (
    get_project_workspace_summary,
    upsert_project_calendar_event,
)
from app.services.production_service import (
    CHECKLIST_PACKS,
    apply_checklist_pack,
    build_call_sheet_html,
    build_production_csv,
    build_production_ics,
    compute_production_telemetry,
    normalize_task_priority,
    normalize_task_status,
    scan_slate_gaps,
    sync_paired_task_fields,
)
from app.services.project_bootstrap import log_activity
from app.services.shot_service import (
    build_shots_csv,
    build_shots_print_html,
    inherit_scene_defaults_for_shot,
    next_shot_code,
    serialize_enriched_shots,
    suggest_scene_shot_coverage,
    sync_paired_shot_fields,
)
from app.services.storyboard_service import (
    build_storyboard_print_html,
    duplicate_storyboard_panel,
    list_mind_studio_sketches_for_project,
    promote_panel_to_shot,
    pull_panels_from_shots,
    render_storyboard_animatic_mp4,
    serialize_enriched_panels,
    sync_paired_panel_fields,
)
from app.services.storage import resolve_project_subpath, save_data_url_png, save_uploaded_file

router = APIRouter(prefix="/api", tags=["visual-production"])


# --- SHOT LIST ---
@router.get("/projects/{project_id}/shots", response_model=list[ShotOut])
def list_shots(
    project_id: str,
    scene_id: str = "",
    status: str = "",
    priority: str = "",
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    q = db.query(Shot).filter(Shot.project_id == project_id)
    if scene_id:
        q = q.filter(Shot.scene_id == scene_id)
    if status:
        q = q.filter(Shot.status == status)
    if priority:
        q = q.filter(Shot.priority == priority)
    shots = q.order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number).all()
    return serialize_enriched_shots(db, project_id, shots, project_slug=proj.slug)


@router.post("/projects/{project_id}/shots", response_model=ShotOut, status_code=201)
def create_shot(project_id: str, payload: ShotCreate, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    count = db.query(Shot).filter(Shot.project_id == project_id).count()
    data = sync_paired_shot_fields(payload.model_dump())
    data = inherit_scene_defaults_for_shot(db, project_id, data)
    shot = Shot(project_id=project_id, sort_order=count, **data)
    db.add(shot)
    log_activity(db, project_id, "Shot List", "shot_created", f"Added Shot {shot.shot_code or shot.shot_number}: {shot.title}.")
    db.commit()
    db.refresh(shot)
    return serialize_enriched_shots(db, project_id, [shot], project_slug=proj.slug)[0]


@router.patch("/shots/{shot_id}", response_model=ShotOut)
def update_shot(shot_id: str, payload: ShotUpdate, db: Session = Depends(get_db)):
    shot = db.query(Shot).filter(Shot.id == shot_id).first()
    if not shot:
        raise HTTPException(status_code=404, detail="Shot not found.")
    proj = get_project_or_404(db, shot.project_id)
    data = sync_paired_shot_fields(payload.model_dump(exclude_unset=True))
    if "scene_id" in data and data["scene_id"]:
        data = inherit_scene_defaults_for_shot(db, shot.project_id, data)
    for k, v in data.items():
        setattr(shot, k, v)
    db.commit()
    db.refresh(shot)
    return serialize_enriched_shots(db, shot.project_id, [shot], project_slug=proj.slug)[0]


@router.post("/shots/{shot_id}/image", response_model=ShotOut)
async def upload_shot_reference(
    shot_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    shot = db.query(Shot).filter(Shot.id == shot_id).first()
    if not shot:
        raise HTTPException(status_code=404, detail="Shot not found.")
    proj = get_project_or_404(db, shot.project_id)
    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "assets", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif"}
    )
    shot.reference_image_path = rel_path
    db.commit()
    db.refresh(shot)
    return serialize_enriched_shots(db, shot.project_id, [shot], project_slug=proj.slug)[0]


@router.post("/shots/{project_id}/shots/{shot_id}/reference-image", response_model=ShotOut)
async def upload_shot_reference_scoped(
    project_id: str, shot_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    shot = db.query(Shot).filter(Shot.id == shot_id, Shot.project_id == project_id).first()
    if not shot:
        raise HTTPException(status_code=404, detail="Shot not found.")
    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "assets", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif"}
    )
    shot.reference_image_path = rel_path
    db.commit()
    db.refresh(shot)
    return serialize_enriched_shots(db, project_id, [shot], project_slug=proj.slug)[0]


@router.post("/shots/{project_id}/shots/{shot_id}/duplicate", response_model=ShotOut, status_code=201)
def duplicate_shot(project_id: str, shot_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    src = db.query(Shot).filter(Shot.id == shot_id, Shot.project_id == project_id).first()
    if not src:
        raise HTTPException(status_code=404, detail="Shot not found.")

    same_scene = (
        db.query(Shot)
        .filter(Shot.project_id == project_id, Shot.scene_number_label == src.scene_number_label)
        .all()
    )
    new_code = next_shot_code([s.shot_code or s.shot_number for s in same_scene], src.scene_number_label)
    total = db.query(Shot).filter(Shot.project_id == project_id).count()

    clone = Shot(
        project_id=project_id,
        scene_id=src.scene_id,
        shot_number=new_code,
        shot_code=new_code,
        scene_number_label=src.scene_number_label,
        title=f"{src.title} (Copy)"[:200],
        description=src.description,
        start_timestamp=src.start_timestamp,
        end_timestamp=src.end_timestamp,
        estimated_duration_sec=src.estimated_duration_sec,
        shot_size=src.shot_size,
        camera_angle=src.camera_angle,
        camera_movement=src.camera_movement,
        lens_info=src.lens_info,
        aspect_ratio=src.aspect_ratio,
        fps=src.fps,
        camera_support=src.camera_support,
        setup_group=src.setup_group,
        shoot_day=src.shoot_day,
        subject=src.subject,
        character_id=src.character_id,
        character_name=src.character_name,
        character_ids_json=src.character_ids_json,
        location_id=src.location_id,
        location_name=src.location_name,
        action=src.action,
        composition=src.composition,
        lighting=src.lighting,
        lighting_mood=src.lighting_mood,
        props=src.props,
        vfx=src.vfx,
        vfx_required=src.vfx_required,
        vfx_notes=src.vfx_notes,
        transition=src.transition,
        audio_cue=src.audio_cue,
        audio_cue_note=src.audio_cue_note,
        audio_marker_id=src.audio_marker_id,
        gear_tags_json=src.gear_tags_json,
        blocking_diagram_json=src.blocking_diagram_json,
        takes_json="[]",
        difficulty=src.difficulty,
        priority=src.priority,
        status="Planned",
        reference_image_path=src.reference_image_path,
        notes=src.notes,
        sort_order=total,
    )
    db.add(clone)
    log_activity(db, project_id, "Shot List", "shot_duplicated", f"Cloned Shot {src.shot_number} -> {new_code}.")
    db.commit()
    db.refresh(clone)
    return serialize_enriched_shots(db, project_id, [clone], project_slug=proj.slug)[0]


@router.patch("/shots/{project_id}/bulk")
def bulk_update_shots(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    shot_ids = [str(x) for x in (payload.get("shot_ids") or []) if x]
    if not shot_ids:
        raise HTTPException(status_code=400, detail="shot_ids is required.")

    rows = db.query(Shot).filter(Shot.project_id == project_id, Shot.id.in_(shot_ids)).all()
    if payload.get("delete") is True:
        for r in rows:
            db.delete(r)
        db.commit()
        return {"deleted_count": len(rows)}

    allowed_fields = (
        "status",
        "priority",
        "setup_group",
        "shoot_day",
        "lighting",
        "lighting_mood",
        "vfx_required",
        "camera_support",
        "fps",
    )
    for r in rows:
        for fld in allowed_fields:
            if fld in payload and payload[fld] is not None:
                setattr(r, fld, payload[fld])
    db.commit()
    return {
        "updated_count": len(rows),
        "shots": serialize_enriched_shots(db, project_id, rows, project_slug=proj.slug),
    }


@router.post("/shots/{project_id}/reorder")
def reorder_shots(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    shot_ids = [str(x) for x in (payload.get("shot_ids") or []) if x]
    auto_renumber = bool(payload.get("auto_renumber", False))
    target_scene_id = payload.get("scene_id")
    target_setup_group = payload.get("setup_group")

    rows = db.query(Shot).filter(Shot.project_id == project_id).all()
    by_id = {r.id: r for r in rows}

    for idx, sid in enumerate(shot_ids):
        sh = by_id.get(sid)
        if not sh:
            continue
        sh.sort_order = idx
        if target_scene_id is not None and sid == payload.get("moved_shot_id"):
            sh.scene_id = target_scene_id or None
            inherit_scene_defaults_for_shot(db, project_id, {"scene_id": sh.scene_id, "scene_number_label": ""})
        if target_setup_group is not None and sid == payload.get("moved_shot_id"):
            sh.setup_group = str(target_setup_group)

    if auto_renumber:
        ordered = sorted(rows, key=lambda x: x.sort_order)
        per_scene_idx: dict[str, int] = {}
        for sh in ordered:
            sc_lbl = sh.scene_number_label or "1"
            c = per_scene_idx.get(sc_lbl, 0)
            per_scene_idx[sc_lbl] = c + 1
            code = f"{sc_lbl}{chr(65 + (c % 26))}"
            sh.shot_number = code
            sh.shot_code = code

    db.commit()
    refreshed = db.query(Shot).filter(Shot.project_id == project_id).order_by(Shot.sort_order).all()
    return {"shots": serialize_enriched_shots(db, project_id, refreshed, project_slug=proj.slug)}


@router.post("/shots/{project_id}/shots/{shot_id}/ensure-storyboard")
def ensure_storyboard_for_shot(project_id: str, shot_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    shot = db.query(Shot).filter(Shot.id == shot_id, Shot.project_id == project_id).first()
    if not shot:
        raise HTTPException(status_code=404, detail="Shot not found.")

    existing = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id, StoryboardPanel.shot_id == shot_id)
        .first()
    )
    if existing:
        return {"panel_id": existing.id, "shot_id": shot.id, "title": existing.title, "created": False}

    count = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).count()
    action_txt = shot.action or shot.description
    cam_note = f"{shot.shot_size} / {shot.camera_movement}".strip(" /")
    cue_txt = shot.audio_cue_note or shot.audio_cue
    art_rel = shot.reference_image_path or ""
    panel = StoryboardPanel(
        project_id=project_id,
        shot_id=shot.id,
        scene_id=shot.scene_id,
        panel_number=count + 1,
        shot_number_label=shot.shot_code or shot.shot_number,
        scene_number_label=shot.scene_number_label,
        title=shot.title,
        description=action_txt,
        action_notes=action_txt,
        camera_movement=cam_note,
        camera_note=cam_note,
        audio_or_dialogue_cue=cue_txt,
        dialogue_snippet=cue_txt,
        image_path=art_rel,
        artwork_path=art_rel,
        duration_sec=float(shot.estimated_duration_sec or 3.0),
        status="rough" if art_rel else "empty",
        sort_order=count,
    )
    db.add(panel)
    db.commit()
    db.refresh(panel)
    return {"panel_id": panel.id, "shot_id": shot.id, "title": panel.title, "created": True}


@router.post("/shots/{project_id}/ai-breakdown")
async def ai_shot_coverage_breakdown(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    scene_id = str(payload.get("scene_id") or "").strip()
    if not scene_id:
        raise HTTPException(status_code=400, detail="scene_id is required for AI shot breakdown.")
    director_note = str(payload.get("director_note") or "")
    return await suggest_scene_shot_coverage(db, project_id, scene_id, director_note=director_note)


@router.get("/shots/{project_id}/export")
def export_shots(
    project_id: str,
    format: str = "csv",
    download: bool = False,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    shots = (
        db.query(Shot)
        .filter(Shot.project_id == project_id)
        .order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number)
        .all()
    )
    enriched = serialize_enriched_shots(db, project_id, shots, project_slug=proj.slug)
    fmt = format.lower().strip()
    slug_name = re.sub(r"[^A-Za-z0-9_-]+", "_", proj.title).strip("_") or "shot_list"

    if fmt == "csv":
        body = build_shots_csv(enriched)
        media = "text/csv; charset=utf-8"
        ext = "csv"
    elif fmt == "print_html":
        body = build_shots_print_html(proj, enriched)
        media = "text/html; charset=utf-8"
        ext = "html"
    elif fmt == "json":
        body = json.dumps([s.model_dump(mode="json") for s in enriched], ensure_ascii=False, indent=2)
        media = "application/json; charset=utf-8"
        ext = "json"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported shot export format '{format}'.")

    headers = {}
    if download and fmt != "print_html":
        headers["Content-Disposition"] = f'attachment; filename="{slug_name}_shots.{ext}"'
    return Response(content=body.encode("utf-8"), media_type=media, headers=headers)


@router.delete("/shots/{shot_id}")
def delete_shot(shot_id: str, db: Session = Depends(get_db)):
    shot = db.query(Shot).filter(Shot.id == shot_id).first()
    if not shot:
        raise HTTPException(status_code=404, detail="Shot not found.")
    db.delete(shot)
    db.commit()
    return {"deleted": True}


# --- STORYBOARD ---
@router.get("/projects/{project_id}/storyboards", response_model=list[StoryboardPanelOut])
def list_storyboard_panels(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    return serialize_enriched_panels(db, proj, panels)


@router.post("/projects/{project_id}/storyboards", response_model=StoryboardPanelOut, status_code=201)
def create_storyboard_panel(
    project_id: str, payload: StoryboardPanelCreate, db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    count = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).count()
    data = sync_paired_panel_fields(payload.model_dump())
    if data.get("sketch_data_url") and not data.get("artwork_path"):
        rel = save_data_url_png(proj.slug, "storyboards", data["sketch_data_url"])
        data["image_path"] = rel
        data["artwork_path"] = rel
    panel = StoryboardPanel(project_id=project_id, sort_order=count, **data)
    if not payload.panel_number:
        panel.panel_number = count + 1
    db.add(panel)
    log_activity(db, project_id, "Storyboard", "panel_created", f"Created storyboard panel '{panel.title}'.")
    db.commit()
    db.refresh(panel)
    return serialize_enriched_panels(db, proj, [panel])[0]


@router.post("/projects/{project_id}/storyboards/from-shot/{shot_id}", response_model=StoryboardPanelOut, status_code=201)
def create_panel_from_shot(project_id: str, shot_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    shot = db.query(Shot).filter(Shot.id == shot_id, Shot.project_id == project_id).first()
    if not shot:
        raise HTTPException(status_code=404, detail="Shot not found.")
    count = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).count()
    action_txt = shot.action or shot.description
    cam_note = f"{shot.shot_size} / {shot.camera_movement}".strip(" /")
    cue_txt = shot.audio_cue_note or shot.audio_cue
    art_rel = shot.reference_image_path or ""
    panel = StoryboardPanel(
        project_id=project_id,
        shot_id=shot.id,
        scene_id=shot.scene_id,
        panel_number=count + 1,
        shot_number_label=shot.shot_code or shot.shot_number,
        scene_number_label=shot.scene_number_label,
        title=shot.title,
        description=action_txt,
        action_notes=action_txt,
        camera_movement=cam_note,
        camera_note=cam_note,
        audio_or_dialogue_cue=cue_txt,
        dialogue_snippet=cue_txt,
        image_path=art_rel,
        artwork_path=art_rel,
        duration_sec=float(shot.estimated_duration_sec or 3.0),
        status="rough" if art_rel else "empty",
        sort_order=count,
    )
    db.add(panel)
    db.commit()
    db.refresh(panel)
    return serialize_enriched_panels(db, proj, [panel])[0]


@router.patch("/storyboards/{panel_id}", response_model=StoryboardPanelOut)
def update_storyboard_panel(
    panel_id: str, payload: StoryboardPanelUpdate, db: Session = Depends(get_db)
):
    panel = db.query(StoryboardPanel).filter(StoryboardPanel.id == panel_id).first()
    if not panel:
        raise HTTPException(status_code=404, detail="Storyboard panel not found.")
    proj = get_project_or_404(db, panel.project_id)
    data = sync_paired_panel_fields(payload.model_dump(exclude_unset=True))
    if data.get("sketch_data_url"):
        rel = save_data_url_png(proj.slug, "storyboards", data["sketch_data_url"])
        data["image_path"] = rel
        data["artwork_path"] = rel
        if panel.status == "empty" and "status" not in data:
            data["status"] = "rough"
    for k, v in data.items():
        setattr(panel, k, v)
    db.commit()
    db.refresh(panel)
    return serialize_enriched_panels(db, proj, [panel])[0]


@router.post("/storyboards/{panel_id}/image", response_model=StoryboardPanelOut)
async def upload_storyboard_image(
    panel_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    panel = db.query(StoryboardPanel).filter(StoryboardPanel.id == panel_id).first()
    if not panel:
        raise HTTPException(status_code=404, detail="Storyboard panel not found.")
    proj = get_project_or_404(db, panel.project_id)
    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "storyboards", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif"}
    )
    panel.image_path = rel_path
    panel.artwork_path = rel_path
    if panel.status == "empty":
        panel.status = "rough"
    db.commit()
    db.refresh(panel)
    return serialize_enriched_panels(db, proj, [panel])[0]


@router.post("/storyboards/{project_id}/panels/{panel_id}/artwork", response_model=StoryboardPanelOut)
async def upload_or_save_panel_artwork(
    panel_id: str,
    project_id: str,
    file: UploadFile | None = File(default=None),
    role: str = "artwork",
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    panel = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.id == panel_id, StoryboardPanel.project_id == project_id)
        .first()
    )
    if not panel:
        raise HTTPException(status_code=404, detail="Storyboard panel not found.")
    if file is None:
        raise HTTPException(status_code=400, detail="File upload required for multipart artwork endpoint.")

    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "storyboards", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
    )
    if role == "underlay":
        panel.reference_image_path = rel_path
    else:
        panel.image_path = rel_path
        panel.artwork_path = rel_path
        if panel.status == "empty":
            panel.status = "rough"
    db.commit()
    db.refresh(panel)
    return serialize_enriched_panels(db, proj, [panel])[0]


@router.post("/storyboards/{project_id}/panels/{panel_id}/sketch", response_model=StoryboardPanelOut)
def save_panel_sketch_json(
    project_id: str,
    panel_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    panel = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.id == panel_id, StoryboardPanel.project_id == project_id)
        .first()
    )
    if not panel:
        raise HTTPException(status_code=404, detail="Storyboard panel not found.")

    if payload.get("clear_artwork"):
        panel.artwork_path = ""
        panel.image_path = ""
        panel.sketch_data_url = ""
        panel.sketch_vector_json = ""
        panel.status = "empty"

    if payload.get("sketch_data_url"):
        rel = save_data_url_png(proj.slug, "storyboards", str(payload["sketch_data_url"]), prefix="panel")
        panel.image_path = rel
        panel.artwork_path = rel
        panel.sketch_data_url = str(payload["sketch_data_url"])
        if panel.status == "empty":
            panel.status = "rough"

    if "sketch_vector_json" in payload and payload["sketch_vector_json"] is not None:
        panel.sketch_vector_json = (
            payload["sketch_vector_json"]
            if isinstance(payload["sketch_vector_json"], str)
            else json.dumps(payload["sketch_vector_json"])
        )

    if payload.get("reference_data_url"):
        ref_rel = save_data_url_png(proj.slug, "storyboards", str(payload["reference_data_url"]), prefix="ref")
        panel.reference_image_path = ref_rel
    elif "reference_image_path" in payload and payload["reference_image_path"] is not None:
        panel.reference_image_path = str(payload["reference_image_path"])

    if "reference_opacity" in payload and payload["reference_opacity"] is not None:
        panel.reference_opacity = max(0.0, min(1.0, float(payload["reference_opacity"])))

    if "status" in payload and payload["status"]:
        panel.status = str(payload["status"])

    if payload.get("save_version_snapshot"):
        try:
            hist = json.loads(panel.version_history_json or "[]")
            if not isinstance(hist, list):
                hist = []
        except Exception:
            hist = []
        from datetime import datetime, timezone

        hist.insert(
            0,
            {
                "label": str(payload.get("version_label") or f"Pass {len(hist) + 1}"),
                "artwork_path": panel.artwork_path or panel.image_path,
                "status": panel.status,
                "saved_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        panel.version_history_json = json.dumps(hist[:8])

    db.commit()
    db.refresh(panel)
    return serialize_enriched_panels(db, proj, [panel])[0]


@router.post("/storyboards/{project_id}/pull-from-shots")
def pull_storyboards_from_shots(
    project_id: str,
    payload: dict = Body(default={}),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    shot_ids = payload.get("shot_ids")
    pull_all = bool(payload.get("pull_all_unboarded", False))
    res = pull_panels_from_shots(
        db,
        proj,
        shot_ids=[str(x) for x in shot_ids] if isinstance(shot_ids, list) else None,
        pull_all_unboarded=pull_all,
    )
    if res["created_count"] > 0:
        log_activity(
            db,
            project_id,
            "Storyboard",
            "pulled_from_shots",
            f"Pulled {res['created_count']} storyboard panels from Shot List.",
        )
        db.commit()
    return res


@router.post("/storyboards/{project_id}/panels/{panel_id}/promote-to-shot")
def promote_storyboard_panel_to_shot(
    project_id: str, panel_id: str, db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    panel = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.id == panel_id, StoryboardPanel.project_id == project_id)
        .first()
    )
    if not panel:
        raise HTTPException(status_code=404, detail="Storyboard panel not found.")
    res = promote_panel_to_shot(db, proj, panel)
    if res["created"]:
        log_activity(
            db,
            project_id,
            "Storyboard",
            "promoted_to_shot",
            f"Linked Storyboard P{panel.panel_number} to new Shot {res['shot_code']}.",
        )
        db.commit()
    return res


@router.post("/storyboards/{project_id}/panels/{panel_id}/duplicate", response_model=StoryboardPanelOut, status_code=201)
def duplicate_panel_route(
    project_id: str, panel_id: str, db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    panel = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.id == panel_id, StoryboardPanel.project_id == project_id)
        .first()
    )
    if not panel:
        raise HTTPException(status_code=404, detail="Storyboard panel not found.")
    out = duplicate_storyboard_panel(db, proj, panel)
    log_activity(db, project_id, "Storyboard", "panel_duplicated", f"Duplicated panel '{panel.title}'.")
    db.commit()
    return out


@router.post("/storyboards/{project_id}/reorder")
def reorder_storyboards_v2(
    project_id: str,
    payload: dict | list[str] = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    if isinstance(payload, list):
        panel_ids = [str(x) for x in payload]
        target_scene_id = None
        moved_panel_id = None
        target_scene_label = None
    else:
        panel_ids = [str(x) for x in (payload.get("panel_ids") or [])]
        target_scene_id = payload.get("scene_id")
        moved_panel_id = payload.get("moved_panel_id")
        target_scene_label = payload.get("scene_number_label")

    rows = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).all()
    row_map = {p.id: p for p in rows}
    seen: set[str] = set()
    idx = 0
    for pid in panel_ids:
        p = row_map.get(pid)
        if not p:
            continue
        p.sort_order = idx
        p.panel_number = idx + 1
        if moved_panel_id and pid == moved_panel_id and target_scene_id is not None:
            p.scene_id = target_scene_id or None
            if target_scene_label is not None:
                p.scene_number_label = str(target_scene_label)
        seen.add(pid)
        idx += 1

    for p in sorted(rows, key=lambda x: x.sort_order):
        if p.id not in seen:
            p.sort_order = idx
            p.panel_number = idx + 1
            idx += 1

    db.commit()
    refreshed = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    return {"reordered": True, "panels": serialize_enriched_panels(db, proj, refreshed)}


@router.post("/projects/{project_id}/storyboards/reorder")
def reorder_storyboards(project_id: str, panel_ids: list[str], db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    for idx, pid in enumerate(panel_ids):
        p = db.query(StoryboardPanel).filter(StoryboardPanel.id == pid, StoryboardPanel.project_id == project_id).first()
        if p:
            p.sort_order = idx
            p.panel_number = idx + 1
    db.commit()
    return {"reordered": True}


@router.get("/storyboards/{project_id}/mind-sketches")
def get_mind_studio_sketches_route(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    return list_mind_studio_sketches_for_project(db, project_id)


@router.get("/storyboards/{project_id}/export")
def export_storyboard(
    project_id: str,
    format: str = "print_html",
    layout: str = "3x2",
    download: bool = False,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    enriched = serialize_enriched_panels(db, proj, panels)
    fmt = format.lower().strip()
    slug_name = re.sub(r"[^A-Za-z0-9_-]+", "_", proj.title).strip("_") or "storyboard"

    if fmt == "print_html":
        body = build_storyboard_print_html(proj, enriched, layout=layout)
        media = "text/html; charset=utf-8"
        ext = "html"
    elif fmt == "json":
        body = json.dumps([p.model_dump(mode="json") for p in enriched], ensure_ascii=False, indent=2)
        media = "application/json; charset=utf-8"
        ext = "json"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported storyboard export format '{format}'.")

    headers = {}
    if download and fmt != "print_html":
        headers["Content-Disposition"] = f'attachment; filename="{slug_name}_storyboard.{ext}"'
    return Response(content=body.encode("utf-8"), media_type=media, headers=headers)


@router.post("/storyboards/{project_id}/export/animatic")
def export_storyboard_animatic(
    project_id: str,
    payload: dict = Body(default={}),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    audio_track_id = payload.get("audio_track_id")
    res = render_storyboard_animatic_mp4(db, proj, panels, audio_track_id=audio_track_id)
    if res.get("ok"):
        log_activity(
            db,
            project_id,
            "Storyboard",
            "animatic_rendered",
            f"Rendered {res['panel_count']}-panel MP4 animatic ({res['duration_sec']}s).",
        )
        db.commit()
    return res


@router.post("/storyboards/{project_id}/save-drive")
async def save_storyboard_to_drive(
    project_id: str,
    payload: dict = Body(default={}),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    status = oauth_manager.get_public_status()
    if not status.get("connected"):
        return {
            "ok": False,
            "offline": True,
            "connected": False,
            "error": "Offline / Google Workspace not connected. Connect in Settings to upload to Drive.",
        }

    layout = str(payload.get("layout") or "3x2")
    panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    enriched = serialize_enriched_panels(db, proj, panels)
    html_str = build_storyboard_print_html(proj, enriched, layout=layout)

    summary = get_project_workspace_summary(db, project_id)
    folder_id = ""
    if summary.get("folders"):
        target_fld = summary["folders"].get("exports") or summary["folders"].get("references") or summary["folders"].get("root")
        if target_fld:
            folder_id = target_fld["google_resource_id"]

    slug_name = re.sub(r"[^A-Za-z0-9_-]+", "_", proj.title).strip("_") or "storyboard"
    return await drive_service.upload_file(
        name=f"{slug_name}_storyboard_{layout}.html",
        content_bytes=html_str.encode("utf-8"),
        mime_type="text/html",
        parent_id=folder_id,
        description=f"Storyboard Sheet ({layout}) for {proj.title}",
    )


@router.delete("/storyboards/{panel_id}")
def delete_storyboard_panel(panel_id: str, db: Session = Depends(get_db)):
    panel = db.query(StoryboardPanel).filter(StoryboardPanel.id == panel_id).first()
    if not panel:
        raise HTTPException(status_code=404, detail="Storyboard panel not found.")
    db.delete(panel)
    db.commit()
    return {"deleted": True}


# --- PRODUCTION TASKS ---
@router.get("/projects/{project_id}/tasks", response_model=list[ProductionTaskOut])
def list_tasks(
    project_id: str,
    department: str = "",
    status: str = "",
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    q = db.query(ProductionTask).filter(ProductionTask.project_id == project_id)
    if department:
        q = q.filter(ProductionTask.department == department)
    if status:
        q = q.filter(ProductionTask.status == status)
    tasks = q.order_by(ProductionTask.sort_order, ProductionTask.due_date).all()
    return [ProductionTaskOut.model_validate(t) for t in tasks]


@router.post("/projects/{project_id}/tasks", response_model=ProductionTaskOut, status_code=201)
def create_task(project_id: str, payload: ProductionTaskCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    count = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).count()
    data = sync_paired_task_fields(payload.model_dump())
    task = ProductionTask(project_id=project_id, sort_order=count, **data)
    db.add(task)
    log_activity(db, project_id, "Production Manager", "task_created", f"Added task '{task.title}' [{task.department}].")
    db.commit()
    db.refresh(task)
    return ProductionTaskOut.model_validate(task)


@router.patch("/tasks/{task_id}", response_model=ProductionTaskOut)
def update_task(task_id: str, payload: ProductionTaskUpdate, db: Session = Depends(get_db)):
    task = db.query(ProductionTask).filter(ProductionTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")
    data = sync_paired_task_fields(payload.model_dump(exclude_unset=True))
    for k, v in data.items():
        setattr(task, k, v)
    db.commit()
    db.refresh(task)
    return ProductionTaskOut.model_validate(task)


@router.delete("/tasks/{task_id}")
def delete_task(task_id: str, db: Session = Depends(get_db)):
    task = db.query(ProductionTask).filter(ProductionTask.id == task_id).first()
    if not task:
        raise HTTPException(status_code=404, detail="Task not found.")
    db.delete(task)
    db.commit()
    return {"deleted": True}


# --- PRODUCTION OPERATIONS v2 ---
@router.post("/production/{project_id}/tasks/reorder")
def reorder_production_tasks(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    task_ids = [str(x) for x in (payload.get("task_ids") or [])]
    moved_task_id = payload.get("moved_task_id")
    target_status = payload.get("status")

    rows = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).all()
    row_map = {t.id: t for t in rows}
    seen: set[str] = set()
    idx = 0
    for tid in task_ids:
        t = row_map.get(tid)
        if not t:
            continue
        t.sort_order = idx
        if moved_task_id and tid == moved_task_id and target_status:
            t.status = normalize_task_status(str(target_status))
        seen.add(tid)
        idx += 1

    for t in sorted(rows, key=lambda x: x.sort_order):
        if t.id not in seen:
            t.sort_order = idx
            idx += 1

    db.commit()
    refreshed = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == project_id)
        .order_by(ProductionTask.sort_order, ProductionTask.due_date)
        .all()
    )
    return {"reordered": True, "tasks": [ProductionTaskOut.model_validate(t) for t in refreshed]}


@router.patch("/production/{project_id}/tasks/bulk")
def bulk_update_production_tasks(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    task_ids = [str(x) for x in (payload.get("task_ids") or [])]
    if not task_ids:
        return {"updated_count": 0, "tasks": []}

    rows = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == project_id, ProductionTask.id.in_(task_ids))
        .all()
    )
    for t in rows:
        if payload.get("status"):
            t.status = normalize_task_status(str(payload["status"]))
        if payload.get("department"):
            t.department = str(payload["department"])
        if payload.get("priority"):
            t.priority = normalize_task_priority(str(payload["priority"]))
        if "due_date" in payload and payload["due_date"] is not None:
            t.due_date = str(payload["due_date"])
        if payload.get("assignee_name"):
            t.assignee_name = str(payload["assignee_name"])

    db.commit()
    all_rows = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == project_id)
        .order_by(ProductionTask.sort_order, ProductionTask.due_date)
        .all()
    )
    return {"updated_count": len(rows), "tasks": [ProductionTaskOut.model_validate(t) for t in all_rows]}


@router.post("/production/{project_id}/apply-checklist-pack")
def apply_checklist_pack_route(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    pack_key = str(payload.get("pack_key") or "").strip()
    if pack_key not in CHECKLIST_PACKS:
        raise HTTPException(status_code=400, detail=f"Unknown checklist pack '{pack_key}'.")
    res = apply_checklist_pack(db, proj, pack_key)
    if res.get("created_count", 0) > 0:
        log_activity(
            db,
            project_id,
            "Production Manager",
            "pack_applied",
            f"Applied '{res['pack_label']}' (+{res['created_count']} tasks).",
        )
        db.commit()
    return {
        "ok": True,
        "pack_key": res["pack_key"],
        "pack_label": res["pack_label"],
        "created_count": res["created_count"],
        "skipped_count": res["skipped_count"],
        "tasks": [ProductionTaskOut.model_validate(t) for t in res["tasks"]],
    }


@router.get("/production/{project_id}/scan-slate-gaps")
def get_slate_gaps_route(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    return {"suggestions": scan_slate_gaps(db, proj)}


@router.post("/production/{project_id}/scan-slate-gaps")
def insert_slate_gaps_route(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    items = payload.get("items") or []
    existing = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).all()
    existing_titles = {t.title.strip().lower() for t in existing}
    next_sort = len(existing)
    created: list[ProductionTask] = []

    for item in items:
        title = str(item.get("title") or "").strip()
        if not title or title.lower() in existing_titles:
            continue
        t = ProductionTask(
            project_id=project_id,
            title=title[:200],
            description=str(item.get("reason") or ""),
            department=str(item.get("department") or "Direction"),
            priority=normalize_task_priority(str(item.get("priority") or "Medium")),
            status="Not started",
            is_gear_or_prop=bool(item.get("is_gear_or_prop", False)),
            estimated_cost=item.get("estimated_cost"),
            linked_entity_type=item.get("linked_entity_type"),
            linked_entity_id=item.get("linked_entity_id"),
            linked_entity_label=str(item.get("linked_entity_label") or ""),
            scene_id=item.get("linked_entity_id") if item.get("linked_entity_type") == "scene" else None,
            shot_id=item.get("linked_entity_id") if item.get("linked_entity_type") == "shot" else None,
            sort_order=next_sort,
        )
        db.add(t)
        created.append(t)
        existing_titles.add(title.lower())
        next_sort += 1

    if created:
        log_activity(
            db,
            project_id,
            "Production Manager",
            "gaps_inserted",
            f"Added {len(created)} prep task(s) from Slate Gap Scan.",
        )
    db.commit()
    for t in created:
        db.refresh(t)
    return {"created_count": len(created), "tasks": [ProductionTaskOut.model_validate(t) for t in created]}


@router.get("/production/{project_id}/shoot-blocks", response_model=list[ShootBlockOut])
def list_shoot_blocks(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    blocks = (
        db.query(ShootBlock)
        .filter(ShootBlock.project_id == project_id)
        .order_by(ShootBlock.shoot_date, ShootBlock.call_time, ShootBlock.sort_order)
        .all()
    )
    return [ShootBlockOut.model_validate(b) for b in blocks]


@router.post("/production/{project_id}/shoot-blocks", response_model=ShootBlockOut, status_code=201)
def create_shoot_block(
    project_id: str, payload: ShootBlockCreate, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    count = db.query(ShootBlock).filter(ShootBlock.project_id == project_id).count()
    block = ShootBlock(project_id=project_id, sort_order=count, **payload.model_dump())
    db.add(block)
    log_activity(
        db,
        project_id,
        "Production Manager",
        "shoot_block_created",
        f"Scheduled shoot block '{block.title}' ({block.shoot_date or 'TBD'}).",
    )
    db.commit()
    db.refresh(block)
    return ShootBlockOut.model_validate(block)


@router.patch("/production/{project_id}/shoot-blocks/{block_id}", response_model=ShootBlockOut)
def update_shoot_block(
    project_id: str, block_id: str, payload: ShootBlockUpdate, db: Session = Depends(get_db)
):
    block = (
        db.query(ShootBlock)
        .filter(ShootBlock.id == block_id, ShootBlock.project_id == project_id)
        .first()
    )
    if not block:
        raise HTTPException(status_code=404, detail="Shoot block not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(block, k, v)
    db.commit()
    db.refresh(block)
    return ShootBlockOut.model_validate(block)


@router.delete("/production/{project_id}/shoot-blocks/{block_id}")
def delete_shoot_block(project_id: str, block_id: str, db: Session = Depends(get_db)):
    block = (
        db.query(ShootBlock)
        .filter(ShootBlock.id == block_id, ShootBlock.project_id == project_id)
        .first()
    )
    if not block:
        raise HTTPException(status_code=404, detail="Shoot block not found.")
    db.delete(block)
    db.commit()
    return {"deleted": True}


@router.post("/production/{project_id}/shoot-blocks/{block_id}/sync-calendar")
async def sync_shoot_block_to_calendar(
    project_id: str, block_id: str, db: Session = Depends(get_db)
):
    proj = get_project_or_404(db, project_id)
    block = (
        db.query(ShootBlock)
        .filter(ShootBlock.id == block_id, ShootBlock.project_id == project_id)
        .first()
    )
    if not block:
        raise HTTPException(status_code=404, detail="Shoot block not found.")
    status = oauth_manager.get_public_status()
    if not status.get("connected"):
        return {
            "ok": False,
            "offline": True,
            "error": "Offline / Google Calendar not connected. Connect in Settings -> Google Workspace.",
        }
    day = block.shoot_date or ""
    if not day:
        raise HTTPException(status_code=400, detail="Set shoot_date on this shoot block before syncing.")
    start_iso = f"{day}T{(block.call_time or '08:00')}:00+05:30"
    end_iso = f"{day}T{(block.wrap_time or '18:00')}:00+05:30"
    res = await upsert_project_calendar_event(
        db,
        proj,
        local_entity_id=f"shoot_block:{block.id}",
        summary=f"{proj.title} — {block.title}",
        start_iso=start_iso,
        end_iso=end_iso,
        description=block.crew_notes or block.weather_or_backup_plan,
        location=block.location_label,
        timezone_name="Asia/Kolkata",
    )
    if res.get("ok") and res.get("data", {}).get("event", {}).get("id"):
        block.google_calendar_event_id = res["data"]["event"]["id"]
        db.commit()
    return res


@router.get("/production/{project_id}/telemetry")
def get_production_telemetry_route(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    return compute_production_telemetry(db, proj)


@router.get("/production/{project_id}/export")
def export_production_operations(
    project_id: str,
    format: str = "ics",
    shoot_block_id: str = "",
    download: bool = False,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    tasks = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == project_id)
        .order_by(ProductionTask.sort_order, ProductionTask.due_date)
        .all()
    )
    blocks = (
        db.query(ShootBlock)
        .filter(ShootBlock.project_id == project_id)
        .order_by(ShootBlock.shoot_date, ShootBlock.call_time)
        .all()
    )
    fmt = format.lower().strip()
    slug_name = re.sub(r"[^A-Za-z0-9_-]+", "_", proj.title).strip("_") or "production"

    if fmt == "ics":
        body = build_production_ics(proj, tasks, blocks)
        media = "text/calendar; charset=utf-8"
        ext = "ics"
    elif fmt == "csv":
        body = build_production_csv(tasks)
        media = "text/csv; charset=utf-8"
        ext = "csv"
    elif fmt == "call_sheet_html":
        body = build_call_sheet_html(db, proj, tasks, blocks, shoot_block_id=shoot_block_id or None)
        media = "text/html; charset=utf-8"
        ext = "html"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported export format '{format}'.")

    headers = {}
    if download or fmt in ("ics", "csv"):
        headers["Content-Disposition"] = f'attachment; filename="{slug_name}_{fmt}.{ext}"'
    return Response(content=body.encode("utf-8"), media_type=media, headers=headers)


@router.post("/production/{project_id}/draft-call-sheet-email")
async def draft_call_sheet_email_route(
    project_id: str,
    payload: dict = Body(default={}),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    status = oauth_manager.get_public_status()
    if not status.get("connected"):
        return {
            "ok": False,
            "offline": True,
            "error": "Offline / Gmail not connected. Connect Google Workspace in Settings to create crew drafts.",
        }
    to_addr = str(payload.get("to") or "").strip()
    shoot_block_id = str(payload.get("shoot_block_id") or "").strip()
    block = None
    if shoot_block_id:
        block = (
            db.query(ShootBlock)
            .filter(ShootBlock.id == shoot_block_id, ShootBlock.project_id == project_id)
            .first()
        )
    subject = str(payload.get("subject") or f"Call Sheet: {proj.title}" + (f" — {block.title}" if block else ""))
    body_lines = [
        f"Hi Crew,",
        f"",
        f"Here is the latest schedule summary for {proj.title}:",
    ]
    if block:
        body_lines.extend([
            f"Shoot Day: {block.title} ({block.shoot_date or 'TBD'})",
            f"Call Time: {block.call_time} | Wrap: {block.wrap_time}",
            f"Location: {block.location_label or 'TBD'}",
            f"Backup/Weather: {block.weather_or_backup_plan or 'Indoor cover'}",
        ])
    if payload.get("notes"):
        body_lines.extend(["", str(payload["notes"])])
    body_lines.extend(["", "Sent from MITHRAMANDALI STUDIO"])
    return await gmail_service.create_draft(
        to=to_addr,
        subject=subject,
        body_text="\n".join(body_lines),
    )
