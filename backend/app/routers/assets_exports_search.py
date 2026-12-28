from __future__ import annotations

import json
import os
from pathlib import Path
import platform
import re
import subprocess

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.config import load_app_settings, save_app_settings
from app.database import get_db
from app.models.planning import Beat
from app.models.project import Note, Project
from app.models.screenplay import Scene, SceneElement
from app.models.story import Character, Idea
from app.models.visual_prod import (
    AISuggestion,
    Asset,
    AssetEntityLink,
    AssetFolder,
    AssetLink,
    ProductionTask,
    Shot,
)
from app.routers.projects import _serialize_project, get_project_or_404
from app.schemas.production import (
    AISuggestRequest,
    AISuggestionOut,
    AssetFolderCreate,
    AssetFolderOut,
    AssetFolderUpdate,
    AssetLinkIn,
    AssetOut,
    AssetUpdate,
)
from app.schemas.projects import ProjectOut
from app.services.ai_service import gather_project_context, generate_ai_suggestion
from app.services.asset_service import (
    apply_standard_folders,
    build_assets_zip,
    classify_asset,
    compute_sha256,
    extract_asset_metadata_and_thumb,
    mime_for_path,
    parse_tags_list,
    resolve_entity_label,
    scan_local_assets_folder,
    serialize_assets_v2,
    serialize_folders_with_counts,
)
from app.services.backup_service import (
    create_project_backup_zip,
    restore_project_from_backup_zip,
)
from app.services.export_service import (
    build_progress_report_pdf,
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
from app.services.project_bootstrap import log_activity
from app.services.storage import (
    delete_project_file_safely,
    resolve_project_subpath,
    save_uploaded_file,
)

router = APIRouter(prefix="/api", tags=["assets-exports-search-ai"])


def _serialize_asset(db: Session, asset: Asset) -> AssetOut:
    proj = db.query(Project).filter(Project.id == asset.project_id).first()
    if proj is None:
        links = db.query(AssetLink).filter(AssetLink.asset_id == asset.id).all()
        out = AssetOut.model_validate(asset)
        out.links = links  # type: ignore[assignment]
        return out
    return serialize_assets_v2(db, proj, [asset])[0]


async def _ingest_uploaded_file(
    db: Session,
    proj: Project,
    upload: UploadFile,
    *,
    title: str = "",
    folder_name: str = "General",
    folder_id: str | None = None,
    explicit_category: str = "",
    tags: str = "",
    description: str = "",
    allow_duplicate: bool = True,
) -> tuple[Asset | None, Asset | None]:
    rel_path, orig_name, size, raw_mime = await save_uploaded_file(proj.slug, "assets", upload)
    fp = resolve_project_subpath(proj.slug, rel_path)
    sha = compute_sha256(fp)
    dup = (
        db.query(Asset)
        .filter(Asset.project_id == proj.id, Asset.sha256_hash == sha)
        .first()
    )
    if dup and not allow_duplicate:
        delete_project_file_safely(proj.slug, rel_path)
        return None, dup

    mime = mime_for_path(fp, raw_mime)
    cat = classify_asset(orig_name, mime, explicit_category)
    meta, thumb_rel = extract_asset_metadata_and_thumb(proj.slug, fp, cat)
    tags_list = parse_tags_list(None, tags)

    resolved_folder_name = folder_name.strip() or "General"
    if folder_id:
        fld = (
            db.query(AssetFolder)
            .filter(AssetFolder.id == folder_id, AssetFolder.project_id == proj.id)
            .first()
        )
        if fld:
            resolved_folder_name = fld.name

    asset = Asset(
        project_id=proj.id,
        title=title.strip() or Path(orig_name).stem or orig_name,
        filename=orig_name,
        stored_path=rel_path,
        folder=resolved_folder_name,
        folder_id=folder_id or None,
        category=cat,
        mime_type=mime,
        file_size_bytes=size,
        tags=", ".join(tags_list),
        tags_json=json.dumps(tags_list),
        description=description,
        notes=description,
        source_type="local",
        thumbnail_path=thumb_rel,
        sha256_hash=sha,
        metadata_json=json.dumps(meta),
    )
    db.add(asset)
    log_activity(db, proj.id, "Asset Library", "asset_uploaded", f"Uploaded '{asset.title}' ({asset.category}).")
    db.commit()
    db.refresh(asset)
    return asset, dup


# --- ASSET LIBRARY ---
@router.get("/projects/{project_id}/assets", response_model=list[AssetOut])
def list_assets(
    project_id: str,
    category: str = "",
    folder: str = "",
    folder_id: str = "",
    source_type: str = "",
    starred: bool = False,
    q: str = "",
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    query = db.query(Asset).filter(Asset.project_id == project_id)
    if category:
        query = query.filter(Asset.category == category)
    if folder:
        query = query.filter(Asset.folder == folder)
    if folder_id:
        query = query.filter(Asset.folder_id == folder_id)
    if source_type:
        query = query.filter(Asset.source_type == source_type)
    if starred:
        query = query.filter(Asset.is_starred.is_(True))
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            (Asset.title.ilike(like))
            | (Asset.filename.ilike(like))
            | (Asset.tags.ilike(like))
            | (Asset.description.ilike(like))
            | (Asset.notes.ilike(like))
        )
    items = query.order_by(Asset.created_at.desc()).all()
    return serialize_assets_v2(db, proj, items)


@router.post("/projects/{project_id}/assets/upload", response_model=AssetOut, status_code=201)
async def upload_asset(
    project_id: str,
    title: str = Form(default=""),
    folder: str = Form(default="General"),
    folder_id: str = Form(default=""),
    category: str = Form(default=""),
    tags: str = Form(default=""),
    description: str = Form(default=""),
    allow_duplicate: bool = Form(default=True),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    asset, dup = await _ingest_uploaded_file(
        db,
        proj,
        file,
        title=title,
        folder_name=folder,
        folder_id=folder_id or None,
        explicit_category=category,
        tags=tags,
        description=description,
        allow_duplicate=allow_duplicate,
    )
    if asset is None and dup is not None:
        raise HTTPException(status_code=409, detail=f"Duplicate file already exists as '{dup.title}'.")
    assert asset is not None
    out = serialize_assets_v2(db, proj, [asset])[0]
    if dup is not None:
        out.duplicate_of_id = dup.id
    return out


@router.post("/assets/{project_id}/upload")
async def upload_multiple_assets(
    project_id: str,
    folder: str = Form(default="General"),
    folder_id: str = Form(default=""),
    category: str = Form(default=""),
    tags: str = Form(default=""),
    allow_duplicate: bool = Form(default=False),
    files: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    uploaded: list[Asset] = []
    duplicates: list[dict] = []
    dup_ref_ids: dict[str, str] = {}

    for up in files:
        asset, dup = await _ingest_uploaded_file(
            db,
            proj,
            up,
            folder_name=folder,
            folder_id=folder_id or None,
            explicit_category=category,
            tags=tags,
            allow_duplicate=allow_duplicate,
        )
        if asset is None and dup is not None:
            duplicates.append({
                "filename": up.filename,
                "existing_id": dup.id,
                "existing_title": dup.title,
            })
        elif asset is not None:
            uploaded.append(asset)
            if dup is not None:
                dup_ref_ids[asset.id] = dup.id

    serialized = serialize_assets_v2(db, proj, uploaded)
    for item in serialized:
        if item.id in dup_ref_ids:
            item.duplicate_of_id = dup_ref_ids[item.id]

    return {
        "uploaded": serialized,
        "duplicates": duplicates,
        "uploaded_count": len(serialized),
        "duplicate_count": len(duplicates),
    }


def _stream_file_range(fp: Path, request: Request, media_type: str):
    file_size = fp.stat().st_size
    range_header = request.headers.get("range")
    headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-cache",
    }

    if range_header:
        m = re.match(r"bytes=(\d+)-(\d*)", range_header.strip())
        if not m:
            raise HTTPException(status_code=416, detail="Invalid Range header.")
        start = int(m.group(1))
        end = int(m.group(2)) if m.group(2) else file_size - 1
        if start >= file_size or end < start:
            raise HTTPException(status_code=416, detail="Requested range not satisfiable.")
        end = min(end, file_size - 1)
        length = end - start + 1

        def _iter_range():
            with fp.open("rb") as f:
                f.seek(start)
                rem = length
                while rem > 0:
                    chunk = f.read(min(65536, rem))
                    if not chunk:
                        break
                    rem -= len(chunk)
                    yield chunk

        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
        headers["Content-Length"] = str(length)
        return StreamingResponse(_iter_range(), status_code=206, media_type=media_type, headers=headers)

    def _iter_full():
        with fp.open("rb") as f:
            while True:
                chunk = f.read(65536)
                if not chunk:
                    break
                yield chunk

    headers["Content-Length"] = str(file_size)
    return StreamingResponse(_iter_full(), status_code=200, media_type=media_type, headers=headers)


@router.get("/assets/{project_id}/{asset_id}/file")
def stream_asset_file(
    project_id: str,
    asset_id: str,
    request: Request,
    download: bool = False,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.project_id == project_id).first()
    if not asset or not asset.stored_path:
        raise HTTPException(status_code=404, detail="Asset file not found.")
    fp = resolve_project_subpath(proj.slug, asset.stored_path)
    if not fp.exists() or not fp.is_file():
        raise HTTPException(status_code=404, detail="Asset binary missing on disk.")
    media = mime_for_path(fp, asset.mime_type)
    resp = _stream_file_range(fp, request, media)
    if download:
        resp.headers["Content-Disposition"] = f'attachment; filename="{asset.filename}"'
    return resp


@router.get("/assets/{project_id}/{asset_id}/thumb")
def get_asset_thumbnail(project_id: str, asset_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.project_id == project_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found.")
    rel = asset.thumbnail_path or (asset.stored_path if asset.category in ("image", "logo") else "")
    if not rel:
        raise HTTPException(status_code=404, detail="No thumbnail for this asset.")
    fp = resolve_project_subpath(proj.slug, rel)
    if not fp.exists() or not fp.is_file():
        raise HTTPException(status_code=404, detail="Thumbnail missing on disk.")
    return Response(content=fp.read_bytes(), media_type=mime_for_path(fp, "image/webp"))


@router.post("/assets/{project_id}/scan-local")
def scan_local_assets_route(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    return scan_local_assets_folder(db, proj)


@router.get("/assets/{project_id}/folders", response_model=list[AssetFolderOut])
def list_asset_folders_route(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    return serialize_folders_with_counts(db, project_id)


@router.post("/assets/{project_id}/folders", response_model=AssetFolderOut, status_code=201)
def create_asset_folder_route(
    project_id: str, payload: AssetFolderCreate, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    count = db.query(AssetFolder).filter(AssetFolder.project_id == project_id).count()
    fld = AssetFolder(
        project_id=project_id,
        name=payload.name.strip(),
        parent_folder_id=payload.parent_folder_id,
        color=payload.color,
        sort_order=count,
    )
    db.add(fld)
    db.commit()
    db.refresh(fld)
    return AssetFolderOut.model_validate(fld)


@router.patch("/assets/{project_id}/folders/{folder_id}", response_model=AssetFolderOut)
def update_asset_folder_route(
    project_id: str, folder_id: str, payload: AssetFolderUpdate, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    fld = db.query(AssetFolder).filter(AssetFolder.id == folder_id, AssetFolder.project_id == project_id).first()
    if not fld:
        raise HTTPException(status_code=404, detail="Folder not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(fld, k, v)
    if payload.name:
        db.query(Asset).filter(Asset.folder_id == folder_id).update({"folder": payload.name})
    db.commit()
    db.refresh(fld)
    return AssetFolderOut.model_validate(fld)


@router.delete("/assets/{project_id}/folders/{folder_id}")
def delete_asset_folder_route(project_id: str, folder_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    fld = db.query(AssetFolder).filter(AssetFolder.id == folder_id, AssetFolder.project_id == project_id).first()
    if not fld:
        raise HTTPException(status_code=404, detail="Folder not found.")
    db.query(Asset).filter(Asset.folder_id == folder_id).update({"folder_id": None, "folder": "General"})
    db.delete(fld)
    db.commit()
    return {"deleted": True}


@router.post("/assets/{project_id}/folders/apply-presets", response_model=list[AssetFolderOut])
def apply_standard_asset_folders_route(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    apply_standard_folders(db, project_id)
    return serialize_folders_with_counts(db, project_id)


@router.post("/assets/{project_id}/bulk")
def bulk_assets_action_route(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    asset_ids = [str(x) for x in (payload.get("asset_ids") or [])]
    action = str(payload.get("action") or "").strip().lower()
    rows = db.query(Asset).filter(Asset.project_id == project_id, Asset.id.in_(asset_ids)).all()

    if action == "move_folder":
        folder_id = payload.get("folder_id") or None
        folder_name = str(payload.get("folder") or "General")
        if folder_id:
            fld = db.query(AssetFolder).filter(AssetFolder.id == folder_id, AssetFolder.project_id == project_id).first()
            if fld:
                folder_name = fld.name
        for a in rows:
            a.folder_id = folder_id
            a.folder = folder_name
        db.commit()
        return {"ok": True, "updated_count": len(rows)}

    if action == "add_tags":
        new_tags = [str(t).strip() for t in (payload.get("tags") or []) if str(t).strip()]
        for a in rows:
            cur = parse_tags_list(a.tags_json, a.tags)
            merged = list(dict.fromkeys([*cur, *new_tags]))
            a.tags_json = json.dumps(merged)
            a.tags = ", ".join(merged)
        db.commit()
        return {"ok": True, "updated_count": len(rows)}

    if action == "star":
        val = bool(payload.get("is_starred", True))
        for a in rows:
            a.is_starred = val
        db.commit()
        return {"ok": True, "updated_count": len(rows)}

    if action == "link_entity":
        etype = str(payload.get("entity_type") or "")
        eid = str(payload.get("entity_id") or "")
        role = str(payload.get("role") or "reference")
        lbl = resolve_entity_label(db, project_id, etype, eid)
        for a in rows:
            exists = db.query(AssetEntityLink).filter(
                AssetEntityLink.asset_id == a.id,
                AssetEntityLink.entity_type == etype,
                AssetEntityLink.entity_id == eid,
            ).first()
            if not exists:
                db.add(AssetEntityLink(project_id=project_id, asset_id=a.id, entity_type=etype, entity_id=eid, entity_label=lbl, role=role))
            legacy = db.query(AssetLink).filter(
                AssetLink.asset_id == a.id,
                AssetLink.linked_entity_type == etype,
                AssetLink.linked_entity_id == eid,
            ).first()
            if not legacy:
                db.add(AssetLink(asset_id=a.id, linked_entity_type=etype, linked_entity_id=eid))
        db.commit()
        return {"ok": True, "updated_count": len(rows)}

    if action == "delete":
        force_unlink = bool(payload.get("force_unlink", False))
        linked_ids = {
            bl.asset_id
            for bl in db.query(AssetEntityLink).filter(AssetEntityLink.asset_id.in_([a.id for a in rows])).all()
        }
        if linked_ids and not force_unlink:
            raise HTTPException(
                status_code=409,
                detail=f"{len(linked_ids)} selected asset(s) are linked across scenes/shots. Confirm force_unlink to delete.",
            )
        for a in rows:
            if a.stored_path:
                delete_project_file_safely(proj.slug, a.stored_path)
            if a.thumbnail_path:
                delete_project_file_safely(proj.slug, a.thumbnail_path)
            db.delete(a)
        db.commit()
        return {"ok": True, "deleted_count": len(rows)}

    raise HTTPException(status_code=400, detail=f"Unknown bulk action '{action}'.")


@router.post("/assets/{project_id}/download-zip")
def download_assets_zip_route(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    asset_ids = [str(x) for x in (payload.get("asset_ids") or [])]
    rows = db.query(Asset).filter(Asset.project_id == project_id, Asset.id.in_(asset_ids)).all()
    if not rows:
        raise HTTPException(status_code=404, detail="No assets selected for ZIP export.")
    zip_bytes = build_assets_zip(proj, rows)
    slug_name = re.sub(r"[^A-Za-z0-9_-]+", "_", proj.title).strip("_") or "assets"
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{slug_name}_assets.zip"'},
    )


@router.get("/assets/{project_id}/{asset_id}/backlinks")
def get_asset_backlinks_route(project_id: str, asset_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.project_id == project_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found.")
    rows = db.query(AssetEntityLink).filter(AssetEntityLink.asset_id == asset_id).all()
    out = []
    for bl in rows:
        out.append({
            "id": bl.id,
            "project_id": bl.project_id,
            "asset_id": bl.asset_id,
            "entity_type": bl.entity_type,
            "entity_id": bl.entity_id,
            "entity_label": bl.entity_label or resolve_entity_label(db, project_id, bl.entity_type, bl.entity_id),
            "role": bl.role,
        })
    return {"backlinks": out}


@router.post("/assets/{project_id}/{asset_id}/reveal")
def reveal_asset_in_explorer_route(project_id: str, asset_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.project_id == project_id).first()
    if not asset or not asset.stored_path:
        raise HTTPException(status_code=404, detail="Local asset not found.")
    fp = resolve_project_subpath(proj.slug, asset.stored_path)
    if not fp.exists():
        raise HTTPException(status_code=404, detail="Asset file missing on disk.")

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
    return {"opened": opened, "path": str(fp)}


@router.post("/assets/{project_id}/attach-drive", response_model=AssetOut, status_code=201)
def attach_drive_asset_route(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    title = str(payload.get("title") or payload.get("name") or "Drive Asset").strip()
    drive_id = str(payload.get("drive_file_id") or "").strip()
    view_url = str(payload.get("drive_view_url") or payload.get("webViewLink") or "").strip()
    mime = str(payload.get("mime_type") or "application/octet-stream").strip()
    cat = classify_asset(title, mime)

    asset = Asset(
        project_id=project_id,
        title=title[:200],
        filename=title[:255],
        stored_path="",
        folder=str(payload.get("folder") or "Drive References"),
        folder_id=payload.get("folder_id") or None,
        category=cat,
        mime_type=mime,
        file_size_bytes=int(payload.get("size_bytes") or 0),
        source_type="google_drive",
        drive_file_id=drive_id,
        drive_view_url=view_url,
        notes=str(payload.get("notes") or ""),
        metadata_json=json.dumps({"drive_file_id": drive_id, "drive_view_url": view_url}),
        tags_json="[]",
    )
    db.add(asset)
    log_activity(db, project_id, "Asset Library", "drive_asset_linked", f"Linked Google Drive file '{asset.title}'.")
    db.commit()
    db.refresh(asset)
    return serialize_assets_v2(db, proj, [asset])[0]


@router.post("/assets/{project_id}/{asset_id}/push-drive")
async def push_local_asset_to_drive(project_id: str, asset_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.project_id == project_id).first()
    if not asset or not asset.stored_path:
        raise HTTPException(status_code=404, detail="Local asset not found.")
    if not oauth_manager.get_public_status().get("connected"):
        return {
            "ok": False,
            "offline": True,
            "error": "Offline / Google Drive not connected. Connect in Settings -> Google Workspace.",
        }
    fp = resolve_project_subpath(proj.slug, asset.stored_path)
    if not fp.exists():
        raise HTTPException(status_code=404, detail="Asset file missing on disk.")
    summary = get_project_workspace_summary(db, project_id)
    folder_id = ""
    if summary.get("folders"):
        fld = summary["folders"].get("references") or summary["folders"].get("root")
        if fld:
            folder_id = fld["google_resource_id"]
    res = await drive_service.upload_file(
        name=asset.filename,
        content_bytes=fp.read_bytes(),
        mime_type=mime_for_path(fp, asset.mime_type),
        parent_id=folder_id,
        description=asset.notes or f"Uploaded from {proj.title} Asset Vault",
    )
    if res.get("ok") and res.get("data"):
        asset.drive_file_id = res["data"].get("id", "")
        asset.drive_view_url = res["data"].get("webViewLink", "")
        db.commit()
    return res


@router.patch("/assets/{asset_id}", response_model=AssetOut)
def update_asset(asset_id: str, payload: AssetUpdate, db: Session = Depends(get_db)):
    asset = db.query(Asset).filter(Asset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found.")
    data = payload.model_dump(exclude_unset=True)
    if "folder_id" in data and data["folder_id"]:
        fld = db.query(AssetFolder).filter(AssetFolder.id == data["folder_id"]).first()
        if fld:
            data.setdefault("folder", fld.name)
    if "notes" in data and "description" not in data:
        data["description"] = data["notes"]
    elif "description" in data and "notes" not in data:
        data["notes"] = data["description"]
    if "tags_json" in data and "tags" not in data:
        data["tags"] = ", ".join(parse_tags_list(data["tags_json"]))
    elif "tags" in data and "tags_json" not in data:
        data["tags_json"] = json.dumps(parse_tags_list(None, data["tags"]))

    for k, v in data.items():
        setattr(asset, k, v)
    db.commit()
    db.refresh(asset)
    return _serialize_asset(db, asset)


@router.post("/assets/{asset_id}/links", response_model=AssetOut)
def link_asset(asset_id: str, payload: AssetLinkIn, db: Session = Depends(get_db)):
    asset = db.query(Asset).filter(Asset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found.")
    exists = (
        db.query(AssetLink)
        .filter(
            AssetLink.asset_id == asset_id,
            AssetLink.linked_entity_type == payload.linked_entity_type,
            AssetLink.linked_entity_id == payload.linked_entity_id,
        )
        .first()
    )
    if not exists:
        db.add(
            AssetLink(
                asset_id=asset_id,
                linked_entity_type=payload.linked_entity_type,
                linked_entity_id=payload.linked_entity_id,
            )
        )
    ent_exists = (
        db.query(AssetEntityLink)
        .filter(
            AssetEntityLink.asset_id == asset_id,
            AssetEntityLink.entity_type == payload.linked_entity_type,
            AssetEntityLink.entity_id == payload.linked_entity_id,
        )
        .first()
    )
    if not ent_exists:
        lbl = payload.entity_label or resolve_entity_label(
            db, asset.project_id, payload.linked_entity_type, payload.linked_entity_id
        )
        db.add(
            AssetEntityLink(
                project_id=asset.project_id,
                asset_id=asset_id,
                entity_type=payload.linked_entity_type,
                entity_id=payload.linked_entity_id,
                entity_label=lbl,
                role=payload.role or "reference",
            )
        )
    db.commit()
    db.refresh(asset)
    return _serialize_asset(db, asset)


@router.delete("/assets/links/{link_id}")
def unlink_asset(link_id: str, db: Session = Depends(get_db)):
    link = db.query(AssetLink).filter(AssetLink.id == link_id).first()
    ent_link = db.query(AssetEntityLink).filter(AssetEntityLink.id == link_id).first()
    if not link and not ent_link:
        raise HTTPException(status_code=404, detail="Asset link not found.")
    if link:
        db.query(AssetEntityLink).filter(
            AssetEntityLink.asset_id == link.asset_id,
            AssetEntityLink.entity_type == link.linked_entity_type,
            AssetEntityLink.entity_id == link.linked_entity_id,
        ).delete()
        db.delete(link)
    if ent_link:
        db.query(AssetLink).filter(
            AssetLink.asset_id == ent_link.asset_id,
            AssetLink.linked_entity_type == ent_link.entity_type,
            AssetLink.linked_entity_id == ent_link.entity_id,
        ).delete()
        db.delete(ent_link)
    db.commit()
    return {"deleted": True}


@router.delete("/assets/{asset_id}")
def delete_asset(
    asset_id: str,
    force_unlink: bool = True,
    db: Session = Depends(get_db),
):
    asset = db.query(Asset).filter(Asset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found.")
    if not force_unlink:
        cnt = db.query(AssetEntityLink).filter(AssetEntityLink.asset_id == asset_id).count()
        if cnt > 0:
            raise HTTPException(
                status_code=409,
                detail=f"Asset is linked to {cnt} project item(s). Confirm force_unlink to delete.",
            )
    proj = get_project_or_404(db, asset.project_id)
    if asset.stored_path:
        delete_project_file_safely(proj.slug, asset.stored_path)
    if asset.thumbnail_path:
        delete_project_file_safely(proj.slug, asset.thumbnail_path)
    db.delete(asset)
    db.commit()
    return {"deleted": True}


# --- GLOBAL SEARCH ---
@router.get("/search")
def global_search(
    q: str = Query(min_length=1),
    project_id: str | None = None,
    entity_type: str = "",
    db: Session = Depends(get_db),
):
    like = f"%{q.strip()}%"
    results: list[dict] = []

    def want(kind: str) -> bool:
        return not entity_type or entity_type == kind

    if want("project"):
        for p in db.query(Project).filter((Project.title.ilike(like)) | (Project.short_description.ilike(like))).limit(10).all():
            results.append({"type": "project", "module": "projects", "project_id": p.id, "id": p.id, "title": p.title, "subtitle": f"{p.project_type} • {p.status}"})

    if want("idea"):
        iq = db.query(Idea).filter((Idea.title.ilike(like)) | (Idea.content.ilike(like)) | (Idea.tags.ilike(like)))
        if project_id:
            iq = iq.filter((Idea.project_id == project_id) | (Idea.project_id.is_(None)))
        for i in iq.limit(12).all():
            results.append({"type": "idea", "module": "story-lab", "project_id": i.project_id, "id": i.id, "title": i.title, "subtitle": f"Idea ({i.category}): {i.content[:90]}"})

    if want("character"):
        cq = db.query(Character).filter((Character.name.ilike(like)) | (Character.personality.ilike(like)) | (Character.role.ilike(like)))
        if project_id:
            cq = cq.filter(Character.project_id == project_id)
        for c in cq.limit(12).all():
            results.append({"type": "character", "module": "story-lab", "project_id": c.project_id, "id": c.id, "title": c.name, "subtitle": f"Character • {c.role}"})

    if want("beat"):
        bq = db.query(Beat).filter((Beat.title.ilike(like)) | (Beat.description.ilike(like)) | (Beat.tags.ilike(like)))
        if project_id:
            bq = bq.filter(Beat.project_id == project_id)
        for b in bq.limit(12).all():
            results.append({"type": "beat", "module": "beat-board", "project_id": b.project_id, "id": b.id, "title": b.title, "subtitle": f"Beat • {b.status}"})

    if want("scene"):
        sq = db.query(Scene).filter((Scene.slugline.ilike(like)) | (Scene.description.ilike(like)) | (Scene.tags.ilike(like)))
        if project_id:
            sq = sq.filter(Scene.project_id == project_id)
        for s in sq.limit(12).all():
            results.append({"type": "scene", "module": "screenplay", "project_id": s.project_id, "id": s.id, "title": f"Sc {s.scene_number}: {s.slugline}", "subtitle": f"Scene • {s.status}"})

    if want("dialogue"):
        eq = db.query(SceneElement, Scene).join(Scene, SceneElement.scene_id == Scene.id).filter(SceneElement.content.ilike(like))
        if project_id:
            eq = eq.filter(Scene.project_id == project_id)
        for el, sc in eq.limit(15).all():
            results.append({"type": "dialogue", "module": "screenplay", "project_id": sc.project_id, "id": sc.id, "title": el.content[:80], "subtitle": f"{el.element_type.upper()} in Scene {sc.scene_number}"})

    if want("shot"):
        shq = db.query(Shot).filter((Shot.title.ilike(like)) | (Shot.shot_number.ilike(like)) | (Shot.action.ilike(like)))
        if project_id:
            shq = shq.filter(Shot.project_id == project_id)
        for sh in shq.limit(12).all():
            results.append({"type": "shot", "module": "shot-list", "project_id": sh.project_id, "id": sh.id, "title": f"Shot {sh.shot_number}: {sh.title}", "subtitle": f"{sh.shot_size} • {sh.status}"})

    if want("asset"):
        aq = db.query(Asset).filter((Asset.title.ilike(like)) | (Asset.tags.ilike(like)) | (Asset.filename.ilike(like)))
        if project_id:
            aq = aq.filter(Asset.project_id == project_id)
        for a in aq.limit(12).all():
            results.append({"type": "asset", "module": "assets", "project_id": a.project_id, "id": a.id, "title": a.title, "subtitle": f"Asset • {a.category}"})

    if want("task"):
        tq = db.query(ProductionTask).filter((ProductionTask.title.ilike(like)) | (ProductionTask.description.ilike(like)))
        if project_id:
            tq = tq.filter(ProductionTask.project_id == project_id)
        for t in tq.limit(12).all():
            results.append({"type": "task", "module": "production", "project_id": t.project_id, "id": t.id, "title": t.title, "subtitle": f"{t.department} • {t.status}"})

    if want("note"):
        nq = db.query(Note).filter((Note.title.ilike(like)) | (Note.content.ilike(like)))
        if project_id:
            nq = nq.filter((Note.project_id == project_id) | (Note.project_id.is_(None)))
        for n in nq.limit(12).all():
            results.append({"type": "note", "module": "dashboard", "project_id": n.project_id, "id": n.id, "title": n.title, "subtitle": f"Note • {n.category}"})

    return {"query": q, "count": len(results), "results": results}


# --- EXPORT CENTER & BACKUP/RESTORE ---
@router.get("/projects/{project_id}/export/{doc_type}")
def export_project_document(project_id: str, doc_type: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    slug = proj.slug
    if doc_type == "story-pdf":
        return Response(content=build_story_bible_pdf(db, proj), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{slug}_story_bible.pdf"'})
    if doc_type == "story-docx":
        return Response(content=build_story_bible_docx(db, proj), media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document", headers={"Content-Disposition": f'attachment; filename="{slug}_story_bible.docx"'})
    if doc_type == "story-md":
        return Response(content=build_story_bible_markdown(db, proj).encode("utf-8"), media_type="text/markdown; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{slug}_story_bible.md"'})
    if doc_type == "shots-csv":
        return Response(content=build_shot_list_csv(db, proj), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{slug}_shot_list.csv"'})
    if doc_type == "shots-pdf":
        return Response(content=build_shot_list_pdf(db, proj), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{slug}_shot_list.pdf"'})
    if doc_type == "storyboard-pdf":
        return Response(content=build_storyboard_pdf(db, proj), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{slug}_storyboard.pdf"'})
    if doc_type == "tasks-csv":
        return Response(content=build_tasks_csv(db, proj), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{slug}_tasks.csv"'})
    if doc_type == "progress-pdf":
        return Response(content=build_progress_report_pdf(db, proj), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{slug}_progress_report.pdf"'})
    raise HTTPException(status_code=400, detail=f"Unsupported export document type '{doc_type}'.")


@router.get("/projects/{project_id}/backup")
def download_project_backup(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    data = create_project_backup_zip(db, proj)
    return Response(
        content=data,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{proj.slug}_backup.zip"'},
    )


@router.post("/projects/restore", response_model=ProjectOut, status_code=201)
async def restore_project_backup(file: UploadFile = File(...), db: Session = Depends(get_db)):
    raw = await file.read()
    proj = restore_project_from_backup_zip(db, raw)
    return _serialize_project(db, proj)


# --- APP SETTINGS & OPTIONAL AI CREATIVE ASSISTANT ---
from app.services.settings_service import serialize_safe_settings, update_settings_payload


@router.get("/settings")
def get_app_settings():
    return serialize_safe_settings()


@router.put("/settings")
def update_app_settings(payload: dict):
    return update_settings_payload(payload)


@router.get("/projects/{project_id}/ai-suggestions", response_model=list[AISuggestionOut])
def list_ai_suggestions(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rows = (
        db.query(AISuggestion)
        .filter(AISuggestion.project_id == project_id)
        .order_by(AISuggestion.created_at.desc())
        .all()
    )
    return [AISuggestionOut.model_validate(r) for r in rows]


@router.post("/ai/suggest", response_model=AISuggestionOut, status_code=201)
async def create_ai_suggestion(payload: AISuggestRequest, db: Session = Depends(get_db)):
    get_project_or_404(db, payload.project_id)
    context_text, facts_used = gather_project_context(db, payload.project_id)
    try:
        provider_name, model_name, suggestion_text = await generate_ai_suggestion(
            feature_area=payload.feature_area,
            user_prompt=payload.prompt,
            project_context=context_text,
            original_excerpt=payload.original_excerpt,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    row = AISuggestion(
        project_id=payload.project_id,
        provider_name=provider_name,
        model_name=model_name,
        feature_area=payload.feature_area,
        prompt_summary=payload.prompt[:400],
        target_entity_type=payload.target_entity_type,
        target_entity_id=payload.target_entity_id,
        original_excerpt=payload.original_excerpt,
        suggested_content=suggestion_text,
        facts_used=facts_used,
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return AISuggestionOut.model_validate(row)


@router.post("/ai/suggestions/{suggestion_id}/decision", response_model=AISuggestionOut)
def decide_ai_suggestion(suggestion_id: str, payload: dict, db: Session = Depends(get_db)):
    row = db.query(AISuggestion).filter(AISuggestion.id == suggestion_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Suggestion not found.")
    decision = payload.get("status")
    if decision not in ("accepted", "rejected", "pending"):
        raise HTTPException(status_code=400, detail="Invalid suggestion decision.")
    row.status = decision
    db.commit()
    db.refresh(row)
    return AISuggestionOut.model_validate(row)
