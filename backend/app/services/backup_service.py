from __future__ import annotations

import hashlib
import io
import json
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

import app.config as app_cfg
from app.config import ensure_project_directories
from app.models.ai_copilot import AIMessage, AIStagingAction, AIThread
from app.models.audio_timeline import (
    AudioMarker,
    AudioSection,
    AudioTrack,
    ScreenplayAudioLock,
    TimelineElement,
    TimelineMarker,
    TimelineSequence,
    TimelineTrack,
)
from app.models.export_record import ExportRecord
from app.models.mind_studio import MindMapBoard, MindMapSketch
from app.models.planning import Act, Beat, MindMap, MindMapEdge, MindMapNode, Sequence
from app.models.project import Note, Project, ProjectSettings
from app.models.screenplay import Scene, SceneCharacterLink, SceneElement, ScreenplaySnapshot
from app.models.story import (
    Character,
    CharacterRelationship,
    Idea,
    PlotBeat,
    PlotColumn,
    PlotThread,
    SnowflakeStage,
    StoryFoundation,
    Storyline,
    WorldItem,
)
from app.models.visual_prod import (
    AISuggestion,
    Asset,
    AssetEntityLink,
    AssetFolder,
    AssetLink,
    ProductionTask,
    ShootBlock,
    Shot,
    StoryboardPanel,
)
from app.services.project_bootstrap import log_activity
from app.services.storage import make_unique_project_slug


def _row_to_dict(obj: Any) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for col in obj.__table__.columns:
        val = getattr(obj, col.name)
        if isinstance(val, datetime):
            val = val.isoformat()
        out[col.name] = val
    return out


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def create_project_backup_zip(db: Session, project: Project, *, mode: str = "full") -> bytes:
    backup_mode = "metadata_only" if mode == "metadata_only" else "full"
    scenes = db.query(Scene).filter(Scene.project_id == project.id).all()
    scene_ids = [s.id for s in scenes]
    mind_maps = db.query(MindMap).filter(MindMap.project_id == project.id).all()
    map_ids = [m.id for m in mind_maps]
    assets = db.query(Asset).filter(Asset.project_id == project.id).all()
    asset_ids = [a.id for a in assets]

    tables_data: dict[str, Any] = {
        "project_settings": [_row_to_dict(r) for r in db.query(ProjectSettings).filter(ProjectSettings.project_id == project.id).all()],
        "notes": [_row_to_dict(r) for r in db.query(Note).filter(Note.project_id == project.id).all()],
        "ideas": [_row_to_dict(r) for r in db.query(Idea).filter(Idea.project_id == project.id).all()],
        "story_foundations": [_row_to_dict(r) for r in db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).all()],
        "snowflake_stages": [_row_to_dict(r) for r in db.query(SnowflakeStage).filter(SnowflakeStage.project_id == project.id).all()],
        "characters": [_row_to_dict(r) for r in db.query(Character).filter(Character.project_id == project.id).all()],
        "character_relationships": [_row_to_dict(r) for r in db.query(CharacterRelationship).filter(CharacterRelationship.project_id == project.id).all()],
        "world_items": [_row_to_dict(r) for r in db.query(WorldItem).filter(WorldItem.project_id == project.id).all()],
        "storylines": [_row_to_dict(r) for r in db.query(Storyline).filter(Storyline.project_id == project.id).all()],
        "plot_columns": [_row_to_dict(r) for r in db.query(PlotColumn).filter(PlotColumn.project_id == project.id).all()],
        "plot_threads": [_row_to_dict(r) for r in db.query(PlotThread).filter(PlotThread.project_id == project.id).all()],
        "plot_beats": [_row_to_dict(r) for r in db.query(PlotBeat).filter(PlotBeat.project_id == project.id).all()],
        "mind_maps": [_row_to_dict(m) for m in mind_maps],
        "mind_map_boards": [_row_to_dict(r) for r in db.query(MindMapBoard).filter(MindMapBoard.project_id == project.id).all()],
        "mind_map_sketches": [_row_to_dict(r) for r in db.query(MindMapSketch).join(MindMapBoard, MindMapSketch.board_id == MindMapBoard.id).filter(MindMapBoard.project_id == project.id).all()],
        "mind_map_nodes": [_row_to_dict(r) for r in db.query(MindMapNode).filter(MindMapNode.mind_map_id.in_(map_ids)).all()] if map_ids else [],
        "mind_map_edges": [_row_to_dict(r) for r in db.query(MindMapEdge).filter(MindMapEdge.mind_map_id.in_(map_ids)).all()] if map_ids else [],
        "acts": [_row_to_dict(r) for r in db.query(Act).filter(Act.project_id == project.id).all()],
        "sequences": [_row_to_dict(r) for r in db.query(Sequence).filter(Sequence.project_id == project.id).all()],
        "beats": [_row_to_dict(r) for r in db.query(Beat).filter(Beat.project_id == project.id).all()],
        "scenes": [_row_to_dict(s) for s in scenes],
        "scene_elements": [_row_to_dict(r) for r in db.query(SceneElement).filter(SceneElement.scene_id.in_(scene_ids)).all()] if scene_ids else [],
        "scene_character_links": [_row_to_dict(r) for r in db.query(SceneCharacterLink).filter(SceneCharacterLink.scene_id.in_(scene_ids)).all()] if scene_ids else [],
        "screenplay_snapshots": [_row_to_dict(r) for r in db.query(ScreenplaySnapshot).filter(ScreenplaySnapshot.project_id == project.id).all()],
        "audio_tracks": [_row_to_dict(r) for r in db.query(AudioTrack).filter(AudioTrack.project_id == project.id).all()],
        "audio_markers": [_row_to_dict(r) for r in db.query(AudioMarker).filter(AudioMarker.project_id == project.id).all()],
        "audio_sections": [_row_to_dict(r) for r in db.query(AudioSection).filter(AudioSection.project_id == project.id).all()],
        "screenplay_audio_locks": [_row_to_dict(r) for r in db.query(ScreenplayAudioLock).filter(ScreenplayAudioLock.project_id == project.id).all()],
        "timeline_sequences": [_row_to_dict(r) for r in db.query(TimelineSequence).filter(TimelineSequence.project_id == project.id).all()],
        "timeline_tracks": [_row_to_dict(r) for r in db.query(TimelineTrack).filter(TimelineTrack.project_id == project.id).all()],
        "timeline_elements": [_row_to_dict(r) for r in db.query(TimelineElement).filter(TimelineElement.project_id == project.id).all()],
        "timeline_markers": [_row_to_dict(r) for r in db.query(TimelineMarker).filter(TimelineMarker.project_id == project.id).all()],
        "shots": [_row_to_dict(r) for r in db.query(Shot).filter(Shot.project_id == project.id).all()],
        "storyboard_panels": [_row_to_dict(r) for r in db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project.id).all()],
        "production_tasks": [_row_to_dict(r) for r in db.query(ProductionTask).filter(ProductionTask.project_id == project.id).all()],
        "shoot_blocks": [_row_to_dict(r) for r in db.query(ShootBlock).filter(ShootBlock.project_id == project.id).all()],
        "asset_folders": [_row_to_dict(r) for r in db.query(AssetFolder).filter(AssetFolder.project_id == project.id).all()],
        "assets": [_row_to_dict(a) for a in assets],
        "asset_links": [_row_to_dict(r) for r in db.query(AssetLink).filter(AssetLink.asset_id.in_(asset_ids)).all()] if asset_ids else [],
        "asset_entity_links": [_row_to_dict(r) for r in db.query(AssetEntityLink).filter(AssetEntityLink.project_id == project.id).all()],
        "ai_suggestions": [_row_to_dict(r) for r in db.query(AISuggestion).filter(AISuggestion.project_id == project.id).all()],
        "ai_threads": [_row_to_dict(r) for r in db.query(AIThread).filter(AIThread.project_id == project.id).all()],
        "ai_messages": [_row_to_dict(r) for r in db.query(AIMessage).filter(AIMessage.project_id == project.id).all()],
        "ai_staging_actions": [_row_to_dict(r) for r in db.query(AIStagingAction).filter(AIStagingAction.project_id == project.id).all()],
    }

    proj_dir = (app_cfg.PROJECTS_DIR / project.slug).resolve()
    file_checksums: dict[str, str] = {}
    media_files: list[tuple[Path, str]] = []
    media_bytes = 0
    if backup_mode == "full":
        for sub in ("audio", "assets", "storyboards", "exports"):
            sub_dir = proj_dir / sub
            if sub_dir.exists():
                for file_path in sub_dir.rglob("*"):
                    if file_path.is_file():
                        arcname = f"files/{file_path.relative_to(proj_dir).as_posix()}"
                        raw_f = file_path.read_bytes()
                        file_checksums[arcname] = _sha256_bytes(raw_f)
                        media_bytes += len(raw_f)
                        media_files.append((file_path, arcname))

    record_counts = {k: len(v) for k, v in tables_data.items() if isinstance(v, list)}
    payload = {
        "schema_version": 2,
        "backup_mode": backup_mode,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "project": _row_to_dict(project),
        "record_counts": record_counts,
        "media_file_count": len(media_files),
        "media_bytes": media_bytes,
        "file_checksums": file_checksums,
        **tables_data,
    }

    buf = io.BytesIO()
    manifest_json = json.dumps(payload, indent=2, ensure_ascii=False)
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("slate_manifest.json", manifest_json)
        zf.writestr("project_backup.json", manifest_json)
        for file_path, arcname in media_files:
            zf.write(file_path, arcname)
    return buf.getvalue()


def save_project_backup_archive(db: Session, project: Project, *, mode: str = "full") -> dict[str, Any]:
    raw = create_project_backup_zip(db, project, mode=mode)
    proj_dir = ensure_project_directories(project.slug)
    backups_dir = proj_dir / "backups"
    backups_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    suffix = "meta" if mode == "metadata_only" else "backup"
    filename = f"{project.slug}_{suffix}_{ts}.zip"
    dest = (backups_dir / filename).resolve()
    dest.write_bytes(raw)
    sha = _sha256_bytes(raw)
    now = datetime.now(timezone.utc)
    project.last_backup_at = now

    rec = ExportRecord(
        project_id=project.id,
        artifact_type="backup_zip",
        format="zip",
        filename=filename,
        relative_path=f"backups/{filename}",
        file_size_bytes=len(raw),
        sha256_hash=sha,
        options_json=json.dumps({"mode": mode}, ensure_ascii=False),
    )
    db.add(rec)
    log_activity(db, project.id, "Export Center", "backup_created", f"Created local ZIP backup '{filename}' ({mode}).")
    db.commit()
    db.refresh(project)
    db.refresh(rec)
    return {
        "ok": True,
        "record_id": rec.id,
        "filename": filename,
        "relative_path": f"backups/{filename}",
        "bytes": len(raw),
        "sha256_hash": sha,
        "last_backup_at": now.isoformat(),
        "download_url": f"/api/projects/{project.id}/backups/{filename}",
        "export_download_url": f"/api/exports/download/{rec.id}",
        "raw_bytes": raw,
    }


def _validate_zip_entry_safe(member: str) -> None:
    norm = member.replace("\\", "/")
    if norm.startswith("/") or ":" in norm.split("/")[0]:
        raise HTTPException(status_code=400, detail=f"Unsafe absolute path in ZIP archive: '{member}'.")
    parts = [p for p in norm.split("/") if p]
    if ".." in parts:
        raise HTTPException(status_code=400, detail=f"Unsafe path traversal entry detected in ZIP: '{member}'.")


def _restore_cache_dir() -> Path:
    d = (app_cfg.DATABASE_DIR / "restore_cache").resolve()
    d.mkdir(parents=True, exist_ok=True)
    return d


def inspect_project_backup_zip(zip_bytes: bytes) -> dict[str, Any]:
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=400, detail="Invalid ZIP backup file.") from exc

    warnings: list[str] = []
    with zf:
        for member in zf.namelist():
            _validate_zip_entry_safe(member)

        manifest_name = (
            "slate_manifest.json"
            if "slate_manifest.json" in zf.namelist()
            else "project_backup.json"
            if "project_backup.json" in zf.namelist()
            else ""
        )
        if not manifest_name:
            raise HTTPException(status_code=400, detail="Missing slate_manifest.json inside backup ZIP.")

        data = json.loads(zf.read(manifest_name).decode("utf-8"))
        proj_data = data.get("project") or {}
        checksums: dict[str, str] = data.get("file_checksums") or {}
        media_members = [m for m in zf.namelist() if m.startswith("files/") and not m.endswith("/")]
        media_size = sum(zf.getinfo(m).file_size for m in media_members)

        checksum_verified = bool(checksums)
        for m in media_members:
            if m in checksums:
                actual = _sha256_bytes(zf.read(m))
                if actual != checksums[m]:
                    checksum_verified = False
                    warnings.append(f"Checksum mismatch for {m}")

        if not media_members:
            warnings.append("Metadata-only archive (no local media files bundled).")

        record_counts = data.get("record_counts") or {
            "ideas": len(data.get("ideas", [])),
            "characters": len(data.get("characters", [])),
            "beats": len(data.get("beats", [])),
            "scenes": len(data.get("scenes", [])),
            "shots": len(data.get("shots", [])),
            "storyboard_panels": len(data.get("storyboard_panels", [])),
            "audio_tracks": len(data.get("audio_tracks", [])),
            "production_tasks": len(data.get("production_tasks", [])),
            "assets": len(data.get("assets", [])),
        }

    token = uuid.uuid4().hex
    cache_path = _restore_cache_dir() / f"{token}.zip"
    cache_path.write_bytes(zip_bytes)

    return {
        "valid": True,
        "restore_token": token,
        "source_title": proj_data.get("title", "Untitled Slate"),
        "source_slug": proj_data.get("slug", ""),
        "exported_at": data.get("exported_at", ""),
        "schema_version": data.get("schema_version", 1),
        "backup_mode": data.get("backup_mode", "full" if media_members else "metadata_only"),
        "record_counts": record_counts,
        "media_file_count": len(media_members),
        "total_size_bytes": len(zip_bytes),
        "media_size_bytes": media_size,
        "checksum_verified": checksum_verified,
        "warnings": warnings,
    }


def load_cached_restore_zip(restore_token: str) -> bytes:
    clean = "".join(c for c in restore_token if c.isalnum())
    if not clean or clean != restore_token:
        raise HTTPException(status_code=400, detail="Invalid restore token.")
    fp = (_restore_cache_dir() / f"{clean}.zip").resolve()
    if not fp.exists() or not fp.is_file():
        raise HTTPException(status_code=404, detail="Restore session expired; please re-drop the ZIP file.")
    raw = fp.read_bytes()
    try:
        fp.unlink()
    except Exception:
        pass
    return raw


def restore_project_from_backup_zip(
    db: Session,
    zip_bytes: bytes,
    *,
    override_title: Optional[str] = None,
) -> Project:
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=400, detail="Invalid ZIP backup file.") from exc

    with zf:
        for member in zf.namelist():
            _validate_zip_entry_safe(member)

        manifest_name = (
            "slate_manifest.json"
            if "slate_manifest.json" in zf.namelist()
            else "project_backup.json"
            if "project_backup.json" in zf.namelist()
            else ""
        )
        if not manifest_name:
            raise HTTPException(status_code=400, detail="Missing slate_manifest.json inside backup ZIP.")
        data = json.loads(zf.read(manifest_name).decode("utf-8"))

        proj_data = data.get("project") or {}
        existing_slugs = {r[0] for r in db.query(Project.slug).all()}
        title = (override_title or "").strip() or f"{proj_data.get('title', 'Restored Project')}"
        if db.query(Project).filter(Project.title == title).first():
            title = f"{title} (Restored)"
        new_slug = make_unique_project_slug(title, existing_slugs)
        id_map: dict[str, str] = {}

        def remap(old_id: str | None) -> str | None:
            if not old_id:
                return None
            if old_id not in id_map:
                id_map[old_id] = str(uuid.uuid4())
            return id_map[old_id]

        new_project_id = remap(proj_data.get("id") or str(uuid.uuid4())) or str(uuid.uuid4())
        new_project = Project(
            id=new_project_id,
            slug=new_slug,
            title=title,
            project_type=proj_data.get("project_type", "Short film"),
            short_description=proj_data.get("short_description", ""),
            genre=proj_data.get("genre", ""),
            language=proj_data.get("language", "Tenglish"),
            status=proj_data.get("status", "developing"),
            target_duration=proj_data.get("target_duration", "10 min"),
            creation_date=proj_data.get("creation_date", datetime.now(timezone.utc).date().isoformat()),
            cover_image_path=proj_data.get("cover_image_path", ""),
            format_preset=proj_data.get("format_preset", "short_film"),
            aspect_ratio=proj_data.get("aspect_ratio", "16:9"),
            logline_short=proj_data.get("logline_short", ""),
            tags_json=proj_data.get("tags_json", "[]"),
            accent_color=proj_data.get("accent_color", "#8F171B"),
            poster_path=proj_data.get("poster_path", ""),
            is_archived=bool(proj_data.get("is_archived", False)),
        )
        db.add(new_project)
        db.flush()

        proj_dir = ensure_project_directories(new_slug).resolve()
        for member in zf.namelist():
            if member.startswith("files/") and not member.endswith("/"):
                rel = member[len("files/"):]
                dest = (proj_dir / rel).resolve()
                if proj_dir not in dest.parents:
                    raise HTTPException(status_code=400, detail=f"Invalid destination path '{member}'.")
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(zf.read(member))

        def insert_rows(
            model_cls,
            rows: list[dict],
            fk_fields: tuple[str, ...] = ("project_id",),
            skip_cols: tuple[str, ...] = ("created_at", "updated_at"),
        ):
            valid_cols = {c.name for c in model_cls.__table__.columns}
            for row in rows:
                kwargs: dict[str, Any] = {}
                for k, v in row.items():
                    if k in skip_cols or k not in valid_cols:
                        continue
                    if k == "id" or k in fk_fields:
                        kwargs[k] = remap(v)
                    else:
                        kwargs[k] = v
                if "project_id" in valid_cols:
                    kwargs["project_id"] = new_project_id
                db.add(model_cls(**kwargs))
            db.flush()

        insert_rows(ProjectSettings, data.get("project_settings", []))
        insert_rows(Note, data.get("notes", []))
        insert_rows(Idea, data.get("ideas", []), fk_fields=("project_id", "converted_project_id", "variant_of_id"))
        insert_rows(StoryFoundation, data.get("story_foundations", []))
        insert_rows(SnowflakeStage, data.get("snowflake_stages", []))
        insert_rows(Character, data.get("characters", []))
        insert_rows(CharacterRelationship, data.get("character_relationships", []), fk_fields=("project_id", "source_character_id", "target_character_id"))
        insert_rows(WorldItem, data.get("world_items", []))
        insert_rows(Storyline, data.get("storylines", []), fk_fields=("project_id", "character_id"))
        insert_rows(PlotColumn, data.get("plot_columns", []))
        insert_rows(PlotThread, data.get("plot_threads", []), fk_fields=("project_id", "character_id"))
        insert_rows(PlotBeat, data.get("plot_beats", []), fk_fields=("project_id", "thread_id", "linked_scene_id", "linked_location_id"))
        insert_rows(MindMap, data.get("mind_maps", []))
        insert_rows(MindMapBoard, data.get("mind_map_boards", []))
        insert_rows(MindMapSketch, data.get("mind_map_sketches", []), fk_fields=("board_id",))
        insert_rows(MindMapNode, data.get("mind_map_nodes", []), fk_fields=("mind_map_id",))
        insert_rows(MindMapEdge, data.get("mind_map_edges", []), fk_fields=("mind_map_id", "source_node_id", "target_node_id"))
        insert_rows(Act, data.get("acts", []))
        insert_rows(Sequence, data.get("sequences", []), fk_fields=("project_id", "act_id"))
        insert_rows(Beat, data.get("beats", []), fk_fields=("project_id", "act_id", "sequence_id", "thread_id", "location_id", "linked_scene_id"))
        insert_rows(Scene, data.get("scenes", []), fk_fields=("project_id", "beat_id", "location_id"))
        insert_rows(SceneElement, data.get("scene_elements", []), fk_fields=("scene_id", "character_id"))
        insert_rows(SceneCharacterLink, data.get("scene_character_links", []), fk_fields=("scene_id", "character_id"))
        insert_rows(ScreenplaySnapshot, data.get("screenplay_snapshots", []), fk_fields=("project_id", "scene_id"))
        insert_rows(AudioTrack, data.get("audio_tracks", []), fk_fields=("project_id", "scene_id"))
        insert_rows(AudioMarker, data.get("audio_markers", []), fk_fields=("project_id", "audio_track_id", "scene_id", "shot_id"))
        insert_rows(AudioSection, data.get("audio_sections", []), fk_fields=("project_id", "audio_track_id"))
        insert_rows(ScreenplayAudioLock, data.get("screenplay_audio_locks", []), fk_fields=("project_id", "scene_id", "audio_track_id"))
        insert_rows(TimelineSequence, data.get("timeline_sequences", []))
        insert_rows(TimelineTrack, data.get("timeline_tracks", []), fk_fields=("project_id", "sequence_id"))
        insert_rows(TimelineElement, data.get("timeline_elements", []), fk_fields=("project_id", "sequence_id", "track_id", "scene_id", "shot_id", "audio_section_id", "audio_marker_id"))
        insert_rows(TimelineMarker, data.get("timeline_markers", []), fk_fields=("project_id", "sequence_id"))
        insert_rows(Shot, data.get("shots", []), fk_fields=("project_id", "scene_id", "character_id", "location_id", "audio_marker_id"))
        insert_rows(StoryboardPanel, data.get("storyboard_panels", []), fk_fields=("project_id", "shot_id", "scene_id", "asset_id"))
        insert_rows(ProductionTask, data.get("production_tasks", []), fk_fields=("project_id", "scene_id", "shot_id", "asset_id"))
        insert_rows(ShootBlock, data.get("shoot_blocks", []), fk_fields=("project_id", "location_id"))
        insert_rows(AssetFolder, data.get("asset_folders", []), fk_fields=("project_id", "parent_folder_id"))
        insert_rows(Asset, data.get("assets", []), fk_fields=("project_id", "folder_id"))
        insert_rows(AssetLink, data.get("asset_links", []), fk_fields=("asset_id",))
        insert_rows(AssetEntityLink, data.get("asset_entity_links", []), fk_fields=("project_id", "asset_id"))
        insert_rows(AISuggestion, data.get("ai_suggestions", []))
        insert_rows(AIThread, data.get("ai_threads", []))
        insert_rows(AIMessage, data.get("ai_messages", []), fk_fields=("project_id", "thread_id"))
        insert_rows(AIStagingAction, data.get("ai_staging_actions", []), fk_fields=("project_id", "thread_id", "message_id"))

        log_activity(db, new_project.id, "Export Center", "restored", f"Restored project '{new_project.title}' from portable ZIP backup.")
        db.commit()
        db.refresh(new_project)
        return new_project
