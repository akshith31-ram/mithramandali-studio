from __future__ import annotations

from datetime import datetime, timezone
import difflib
import hashlib
import json
import re
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models.google_workspace import GoogleWorkspaceLink
from app.models.project import Project
from app.models.screenplay import Scene, SceneCharacterLink, SceneElement
from app.models.story import Character, StoryFoundation
from app.models.visual_prod import ProductionTask, Shot
from app.services.google_workspace.calendar_service import calendar_service
from app.services.google_workspace.docs_service import docs_service
from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.sheets_service import sheets_service
from app.services.google_workspace.tasks_service import tasks_service
from app.services.google_workspace.types import err_result, ok_result
from app.services.project_bootstrap import log_activity

SHOT_SHEET_HEADERS = [
    "shot_id",
    "Shot #",
    "Scene #",
    "Title",
    "Size",
    "Angle",
    "Movement",
    "Lens",
    "Start TC",
    "End TC",
    "Duration (s)",
    "Location",
    "Character",
    "Audio Cue",
    "Priority",
    "Status",
    "Notes",
]

SUBFOLDER_KEYS = (
    ("scripts", "Scripts"),
    ("shots", "Shots"),
    ("references", "References"),
    ("exports", "Exports"),
)

SCENE_HEADER_RE = re.compile(
    r"^(?:===\s*)?(?:SCENE\s+(\d+)\s*:\s*)?((?:INT\.|EXT\.|INT\./EXT\.|I/E\.).*?)(?:\s*===)?$",
    re.IGNORECASE,
)


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _parse_metadata(raw: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw or "{}")
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def serialize_link(link: GoogleWorkspaceLink, *, computed_status: Optional[str] = None) -> dict[str, Any]:
    return {
        "id": link.id,
        "project_id": link.project_id,
        "entity_type": link.entity_type,
        "local_entity_id": link.local_entity_id,
        "google_resource_id": link.google_resource_id,
        "google_parent_id": link.google_parent_id,
        "google_url": link.google_url,
        "title": link.title,
        "auto_sync": bool(link.auto_sync),
        "last_synced_at": link.last_synced_at.isoformat() if link.last_synced_at else None,
        "sync_status": computed_status or link.sync_status,
        "remote_revision_id": link.remote_revision_id,
        "local_hash": link.local_hash,
        "metadata": _parse_metadata(link.metadata_json),
    }


def _find_link(
    db: Session,
    project_id: str,
    entity_type: str,
    local_entity_id: str = "",
) -> GoogleWorkspaceLink | None:
    return (
        db.query(GoogleWorkspaceLink)
        .filter(
            GoogleWorkspaceLink.project_id == project_id,
            GoogleWorkspaceLink.entity_type == entity_type,
            GoogleWorkspaceLink.local_entity_id == local_entity_id,
        )
        .first()
    )


def _upsert_link(
    db: Session,
    *,
    project_id: str,
    entity_type: str,
    local_entity_id: str,
    google_resource_id: str,
    google_parent_id: str = "",
    google_url: str = "",
    title: str = "",
    auto_sync: Optional[bool] = None,
    sync_status: str = "synced",
    remote_revision_id: str = "",
    local_hash: str = "",
    metadata: Optional[dict[str, Any]] = None,
    mark_synced_now: bool = True,
) -> GoogleWorkspaceLink:
    link = _find_link(db, project_id, entity_type, local_entity_id)
    now = datetime.now(timezone.utc)
    if not link:
        link = GoogleWorkspaceLink(
            project_id=project_id,
            entity_type=entity_type,
            local_entity_id=local_entity_id,
            google_resource_id=google_resource_id,
            google_parent_id=google_parent_id,
            google_url=google_url,
            title=title,
            auto_sync=bool(auto_sync) if auto_sync is not None else False,
            last_synced_at=now if mark_synced_now else None,
            sync_status=sync_status,
            remote_revision_id=remote_revision_id,
            local_hash=local_hash,
            metadata_json=json.dumps(metadata or {}),
        )
        db.add(link)
    else:
        link.google_resource_id = google_resource_id
        if google_parent_id:
            link.google_parent_id = google_parent_id
        if google_url:
            link.google_url = google_url
        if title:
            link.title = title
        if auto_sync is not None:
            link.auto_sync = bool(auto_sync)
        link.sync_status = sync_status
        if remote_revision_id:
            link.remote_revision_id = remote_revision_id
        if local_hash:
            link.local_hash = local_hash
        if metadata is not None:
            link.metadata_json = json.dumps(metadata)
        if mark_synced_now:
            link.last_synced_at = now
        link.sync_version += 1
    db.flush()
    return link


def _get_ordered_scenes(db: Session, project_id: str) -> list[Scene]:
    return (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )


def _get_ordered_shots(db: Session, project_id: str) -> list[Shot]:
    return (
        db.query(Shot)
        .filter(Shot.project_id == project_id)
        .order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number)
        .all()
    )


def format_screenplay_for_doc(
    project: Project,
    foundation: Optional[StoryFoundation],
    scenes: list[Scene],
) -> str:
    """Renders screenplay into a clean human-editable and round-trip parseable Google Doc text."""
    lines: list[str] = [
        f"MITHRAMANDALI STUDIO — {project.title}",
        f"Type: {project.project_type} | Genre: {project.genre or '-'} | Language: {project.language}",
    ]
    if foundation and foundation.logline:
        lines.append(f"LOGLINE: {foundation.logline}")
    lines.append("")

    for sc in scenes:
        lines.append(f"=== SCENE {sc.scene_number}: {sc.slugline.strip()} ===")
        lines.append(
            f"[Meta: act={sc.act_label or 'Act 1'} | status={sc.status or 'Draft'} | dur={sc.estimated_duration_sec}s]"
        )
        if sc.description.strip():
            lines.append(f"[Summary: {sc.description.strip()}]")
        if sc.notes.strip():
            lines.append(f"[Note: {sc.notes.strip()}]")
        for el in sc.elements:
            txt = (el.content or "").strip()
            if not txt:
                continue
            etype = el.element_type
            if etype == "character":
                ext = (getattr(el, "extension", "") or "").strip().upper()
                lines.append(f"\n{txt.upper()} ({ext})" if ext else f"\n{txt.upper()}")
            elif etype == "vo":
                lines.append(f"\n{txt.upper()} (V.O.)")
            elif etype == "os":
                lines.append(f"\n{txt.upper()} (O.S.)")
            elif etype == "parenthetical":
                lines.append(f"({txt.strip('()')})")
            elif etype == "dialogue":
                lines.append(f"    {txt}")
            elif etype == "transition":
                lines.append(f"\n{txt.upper()}")
            else:
                lines.append(f"\n{txt}")
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def compute_screenplay_hash(scenes: list[Scene]) -> str:
    payload = [
        {
            "n": sc.scene_number,
            "slug": sc.slugline,
            "act": sc.act_label,
            "status": sc.status,
            "dur": sc.estimated_duration_sec,
            "desc": sc.description,
            "notes": sc.notes,
            "els": [{"t": el.element_type, "c": el.content} for el in sc.elements],
        }
        for sc in scenes
    ]
    return _sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False))


def compute_shots_hash(shots: list[Shot]) -> str:
    payload = [
        [
            sh.id,
            sh.shot_number,
            sh.scene_number_label,
            sh.title,
            sh.shot_size,
            sh.camera_angle,
            sh.camera_movement,
            sh.lens_info,
            sh.start_timestamp,
            sh.end_timestamp,
            sh.estimated_duration_sec,
            sh.location_name,
            sh.character_name,
            sh.audio_cue,
            sh.priority,
            sh.status,
            sh.notes,
        ]
        for sh in shots
    ]
    return _sha256(json.dumps(payload, ensure_ascii=False))


def parse_doc_text_to_scenes(doc_text: str) -> list[dict[str, Any]]:
    """Parses structured Google Doc screenplay text back into Scene + SceneElement dictionaries."""
    scenes: list[dict[str, Any]] = []
    current: Optional[dict[str, Any]] = None
    in_dialogue = False

    for raw_line in doc_text.splitlines():
        line = raw_line.rstrip()
        stripped = line.strip()

        if not stripped:
            in_dialogue = False
            continue

        if stripped.startswith(("MITHRAMANDALI STUDIO —", "Type:", "LOGLINE:")) and current is None:
            continue

        hdr = SCENE_HEADER_RE.match(stripped)
        if hdr:
            slug = hdr.group(2).strip()
            parts = slug.split(maxsplit=1)
            int_ext = parts[0].upper() if parts else "INT."
            rest = parts[1] if len(parts) > 1 else "LOCATION - DAY"
            if " - " in rest:
                loc_txt, tod_txt = rest.rsplit(" - ", 1)
            else:
                loc_txt, tod_txt = rest, "DAY"
            current = {
                "slugline": slug,
                "int_ext": int_ext,
                "location_text": loc_txt.strip() or "LOCATION",
                "time_of_day": tod_txt.strip() or "DAY",
                "act_label": "Act 1",
                "status": "Draft",
                "estimated_duration_sec": 60,
                "description": "",
                "notes": "",
                "elements": [],
            }
            scenes.append(current)
            in_dialogue = False
            continue

        if current is None:
            current = {
                "slugline": "INT. STUDIO SCENE - DAY",
                "int_ext": "INT.",
                "location_text": "STUDIO SCENE",
                "time_of_day": "DAY",
                "act_label": "Act 1",
                "status": "Draft",
                "estimated_duration_sec": 60,
                "description": "",
                "notes": "",
                "elements": [],
            }
            scenes.append(current)

        if stripped.startswith("[Meta:") and stripped.endswith("]"):
            meta_body = stripped[6:-1]
            for chunk in meta_body.split("|"):
                if "=" in chunk:
                    k, v = chunk.split("=", 1)
                    k = k.strip().lower()
                    v = v.strip()
                    if k == "act" and v:
                        current["act_label"] = v
                    elif k == "status" and v:
                        current["status"] = v
                    elif k == "dur":
                        num = "".join(ch for ch in v if ch.isdigit())
                        if num:
                            current["estimated_duration_sec"] = int(num)
            continue

        if stripped.startswith("[Summary:") and stripped.endswith("]"):
            current["description"] = stripped[9:-1].strip()
            continue

        if stripped.startswith("[Note:") and stripped.endswith("]"):
            current["notes"] = stripped[6:-1].strip()
            continue

        if stripped.endswith("TO:") and stripped.isupper() and len(stripped) <= 40:
            current["elements"].append({"element_type": "transition", "content": stripped})
            in_dialogue = False
            continue

        if stripped.startswith("(") and stripped.endswith(")") and len(stripped) <= 80:
            current["elements"].append({"element_type": "parenthetical", "content": stripped[1:-1].strip()})
            in_dialogue = True
            continue

        # Character cues: uppercase line <= 42 chars (or ending in V.O./O.S.)
        is_char_candidate = (
            stripped.endswith("(V.O.)")
            or stripped.endswith("(O.S.)")
            or (
                stripped.isupper()
                and any(c.isalpha() for c in stripped)
                and len(stripped) <= 42
                and not stripped.endswith((".", "!", "?"))
                and not line.startswith("    ")
            )
        )
        if is_char_candidate:
            if stripped.endswith("(V.O.)"):
                current["elements"].append({"element_type": "vo", "content": stripped[:-6].strip()})
            elif stripped.endswith("(O.S.)"):
                current["elements"].append({"element_type": "os", "content": stripped[:-6].strip()})
            else:
                current["elements"].append({"element_type": "character", "content": stripped})
            in_dialogue = True
            continue

        if in_dialogue or line.startswith("    "):
            current["elements"].append({"element_type": "dialogue", "content": stripped})
        else:
            current["elements"].append({"element_type": "action", "content": stripped})

    for sc in scenes:
        if not sc["elements"]:
            sc["elements"].append({"element_type": "action", "content": ""})
    return scenes


def _sync_scene_characters_inline(db: Session, project_id: str, scene_id: str, elements: list[SceneElement]) -> None:
    db.query(SceneCharacterLink).filter(SceneCharacterLink.scene_id == scene_id).delete()
    chars = db.query(Character).filter(Character.project_id == project_id).all()
    name_to_id = {c.name.strip().upper(): c.id for c in chars}
    seen: set[str] = set()
    for el in elements:
        if el.element_type in ("character", "vo", "os"):
            clean = el.content.strip().upper().replace("(V.O.)", "").replace("(O.S.)", "").strip()
            cid = name_to_id.get(clean)
            if cid and cid not in seen:
                seen.add(cid)
                db.add(SceneCharacterLink(scene_id=scene_id, character_id=cid))


def get_project_workspace_summary(db: Session, project_id: str) -> dict[str, Any]:
    """Returns persisted Google Workspace links & live local edit status for a project."""
    oauth_status = oauth_manager.get_public_status()
    links = (
        db.query(GoogleWorkspaceLink)
        .filter(GoogleWorkspaceLink.project_id == project_id)
        .order_by(GoogleWorkspaceLink.created_at)
        .all()
    )

    folders: dict[str, Any] = {}
    screenplay_doc: dict[str, Any] | None = None
    shots_sheet: dict[str, Any] | None = None
    tasks_list: dict[str, Any] | None = None
    calendar_events: list[dict[str, Any]] = []
    drive_attachments: list[dict[str, Any]] = []
    task_links_count = 0

    scenes = _get_ordered_scenes(db, project_id)
    shots = _get_ordered_shots(db, project_id)
    cur_script_hash = compute_screenplay_hash(scenes)
    cur_shots_hash = compute_shots_hash(shots)

    for lnk in links:
        if lnk.entity_type == "project_folder":
            folders[lnk.local_entity_id or "root"] = serialize_link(lnk)
        elif lnk.entity_type == "screenplay_doc":
            status_override = None
            if lnk.sync_status == "synced" and lnk.local_hash and lnk.local_hash != cur_script_hash:
                status_override = "local_changes"
            screenplay_doc = serialize_link(lnk, computed_status=status_override)
        elif lnk.entity_type == "shots_sheet":
            status_override = None
            if lnk.sync_status == "synced" and lnk.local_hash and lnk.local_hash != cur_shots_hash:
                status_override = "local_changes"
            shots_sheet = serialize_link(lnk, computed_status=status_override)
        elif lnk.entity_type == "tasks_list":
            tasks_list = serialize_link(lnk)
        elif lnk.entity_type == "task_item":
            task_links_count += 1
        elif lnk.entity_type == "calendar_event":
            calendar_events.append(serialize_link(lnk))
        elif lnk.entity_type == "drive_attachment":
            drive_attachments.append(serialize_link(lnk))

    return {
        "project_id": project_id,
        "connected": oauth_status["connected"],
        "account_email": oauth_status["account_email"],
        "folders": folders,
        "screenplay_doc": screenplay_doc,
        "shots_sheet": shots_sheet,
        "tasks_list": tasks_list,
        "task_links_count": task_links_count,
        "calendar_events": calendar_events,
        "drive_attachments": drive_attachments,
    }


def set_link_auto_sync(db: Session, project_id: str, entity_type: str, auto_sync: bool) -> dict[str, Any]:
    lnk = (
        db.query(GoogleWorkspaceLink)
        .filter(GoogleWorkspaceLink.project_id == project_id, GoogleWorkspaceLink.entity_type == entity_type)
        .first()
    )
    if not lnk:
        return err_result(f"No linked Google resource found for '{entity_type}'.")
    lnk.auto_sync = bool(auto_sync)
    db.commit()
    db.refresh(lnk)
    return ok_result(serialize_link(lnk))


def unlink_resource(db: Session, link_id: str) -> dict[str, Any]:
    lnk = db.query(GoogleWorkspaceLink).filter(GoogleWorkspaceLink.id == link_id).first()
    if not lnk:
        return err_result("Link not found.")
    db.delete(lnk)
    db.commit()
    return ok_result({"deleted": True, "id": link_id})


# ── 1. Project Drive Workspace & Attachments ──────────────────────────────


async def initialize_drive_workspace(db: Session, project: Project) -> dict[str, Any]:
    """Creates structured Drive folders (<Project>/Scripts, Shots, References, Exports) idempotently."""
    existing_root = _find_link(db, project.id, "project_folder", "root")
    if existing_root:
        root_id = existing_root.google_resource_id
    else:
        root_res = await drive_service.create_folder(name=f"{project.title} — Mithramandali")
        if not root_res["ok"]:
            return root_res
        root_data = root_res["data"]
        root_id = root_data["id"]
        _upsert_link(
            db,
            project_id=project.id,
            entity_type="project_folder",
            local_entity_id="root",
            google_resource_id=root_id,
            google_url=root_data.get("webViewLink") or f"https://drive.google.com/drive/folders/{root_id}",
            title=root_data.get("name") or project.title,
            sync_status="synced",
        )

    for key, label in SUBFOLDER_KEYS:
        existing_sub = _find_link(db, project.id, "project_folder", key)
        if existing_sub:
            continue
        sub_res = await drive_service.create_folder(name=label, parent_id=root_id)
        if not sub_res["ok"]:
            return sub_res
        sub = sub_res["data"]
        _upsert_link(
            db,
            project_id=project.id,
            entity_type="project_folder",
            local_entity_id=key,
            google_resource_id=sub["id"],
            google_parent_id=root_id,
            google_url=sub.get("webViewLink") or f"https://drive.google.com/drive/folders/{sub['id']}",
            title=label,
            sync_status="synced",
        )

    log_activity(db, project.id, "Google Workspace", "drive_initialized", f"Initialized Drive folders for '{project.title}'.")
    db.commit()
    return ok_result(get_project_workspace_summary(db, project.id))


def attach_drive_file(
    db: Session,
    *,
    project_id: str,
    file_id: str,
    name: str,
    mime_type: str = "",
    web_view_link: str = "",
    target_type: str = "project",
    target_id: str = "",
    notes: str = "",
) -> dict[str, Any]:
    if not file_id.strip():
        return err_result("Drive file_id is required.")
    clean_target = target_type.strip() or "project"
    clean_tid = target_id.strip() or project_id
    composite = f"{clean_target}:{clean_tid}:{file_id.strip()}"
    lnk = _upsert_link(
        db,
        project_id=project_id,
        entity_type="drive_attachment",
        local_entity_id=composite,
        google_resource_id=file_id.strip(),
        google_url=web_view_link or f"https://drive.google.com/file/d/{file_id.strip()}/view",
        title=name.strip() or "Drive File",
        sync_status="linked",
        metadata={
            "target_type": clean_target,
            "target_id": clean_tid,
            "mime_type": mime_type,
            "notes": notes,
        },
    )
    db.commit()
    return ok_result(serialize_link(lnk))


# ── 2. Screenplay <-> Google Docs Two-Way Sync ────────────────────────────


async def link_or_create_screenplay_doc(
    db: Session,
    project: Project,
    *,
    existing_doc_id: str = "",
    title: str = "",
) -> dict[str, Any]:
    scenes = _get_ordered_scenes(db, project.id)
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).first()

    if existing_doc_id.strip():
        read_res = await docs_service.read_doc(existing_doc_id.strip())
        if not read_res["ok"]:
            return read_res
        doc = read_res["data"]
        lnk = _upsert_link(
            db,
            project_id=project.id,
            entity_type="screenplay_doc",
            local_entity_id="screenplay",
            google_resource_id=doc["documentId"],
            google_url=doc["webViewLink"],
            title=doc["title"] or title or f"{project.title} — Screenplay",
            sync_status="remote_changes" if doc.get("plainText") else "synced",
            remote_revision_id=str(doc.get("revisionId") or ""),
            local_hash=compute_screenplay_hash(scenes),
        )
        db.commit()
        return ok_result(serialize_link(lnk))

    scripts_folder = _find_link(db, project.id, "project_folder", "scripts")
    folder_id = scripts_folder.google_resource_id if scripts_folder else ""
    doc_title = title.strip() or f"{project.title} — Screenplay"
    text = format_screenplay_for_doc(project, foundation, scenes)

    created = await docs_service.create_doc(title=doc_title, initial_text=text, folder_id=folder_id)
    if not created["ok"]:
        return created
    doc_id = created["data"]["documentId"]
    read_res = await docs_service.read_doc(doc_id)
    rev_id = str(read_res["data"].get("revisionId") or "") if read_res["ok"] else ""

    lnk = _upsert_link(
        db,
        project_id=project.id,
        entity_type="screenplay_doc",
        local_entity_id="screenplay",
        google_resource_id=doc_id,
        google_parent_id=folder_id,
        google_url=created["data"]["webViewLink"],
        title=doc_title,
        sync_status="synced",
        remote_revision_id=rev_id,
        local_hash=compute_screenplay_hash(scenes),
    )
    log_activity(db, project.id, "Screenplay", "google_doc_linked", f"Linked screenplay to Google Doc '{doc_title}'.")
    db.commit()
    return ok_result(serialize_link(lnk))


async def push_screenplay_to_doc(db: Session, project: Project) -> dict[str, Any]:
    lnk = _find_link(db, project.id, "screenplay_doc", "screenplay")
    if not lnk:
        return err_result("Screenplay is not linked to a Google Doc yet.")
    scenes = _get_ordered_scenes(db, project.id)
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).first()
    text = format_screenplay_for_doc(project, foundation, scenes)

    rep = await docs_service.replace_doc_content(document_id=lnk.google_resource_id, full_text=text)
    if not rep["ok"]:
        return rep

    new_rev = str(rep["data"].get("revisionId") or "")
    lnk.remote_revision_id = new_rev
    lnk.local_hash = compute_screenplay_hash(scenes)
    lnk.sync_status = "synced"
    lnk.last_synced_at = datetime.now(timezone.utc)
    lnk.title = rep["data"].get("title") or lnk.title
    db.commit()
    db.refresh(lnk)
    return ok_result({"link": serialize_link(lnk), "scenes_pushed": len(scenes)})


async def preview_pull_screenplay_from_doc(db: Session, project: Project) -> dict[str, Any]:
    lnk = _find_link(db, project.id, "screenplay_doc", "screenplay")
    if not lnk:
        return err_result("Screenplay is not linked to a Google Doc yet.")
    read_res = await docs_service.read_doc(lnk.google_resource_id)
    if not read_res["ok"]:
        return read_res

    remote_text = read_res["data"].get("plainText") or ""
    parsed_scenes = parse_doc_text_to_scenes(remote_text)
    local_scenes = _get_ordered_scenes(db, project.id)
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).first()
    local_text = format_screenplay_for_doc(project, foundation, local_scenes)

    diff_lines = list(
        difflib.unified_diff(
            local_text.splitlines(),
            remote_text.splitlines(),
            fromfile="Local Studio Screenplay",
            tofile=f"Google Doc ({lnk.title})",
            lineterm="",
            n=2,
        )
    )
    has_local_edits = bool(lnk.local_hash and lnk.local_hash != compute_screenplay_hash(local_scenes))
    return ok_result(
        {
            "document_id": lnk.google_resource_id,
            "title": read_res["data"].get("title") or lnk.title,
            "remote_revision_id": read_res["data"].get("revisionId"),
            "local_scenes_count": len(local_scenes),
            "remote_scenes_count": len(parsed_scenes),
            "has_local_edits": has_local_edits,
            "parsed_scene_slugs": [s["slugline"] for s in parsed_scenes[:20]],
            "diff_preview": "\n".join(diff_lines[:140]) if diff_lines else "No text differences detected.",
        }
    )


async def apply_pull_screenplay_from_doc(db: Session, project: Project) -> dict[str, Any]:
    lnk = _find_link(db, project.id, "screenplay_doc", "screenplay")
    if not lnk:
        return err_result("Screenplay is not linked to a Google Doc yet.")
    read_res = await docs_service.read_doc(lnk.google_resource_id)
    if not read_res["ok"]:
        return read_res

    remote_text = read_res["data"].get("plainText") or ""
    parsed_scenes = parse_doc_text_to_scenes(remote_text)

    # Clear & rebuild local scenes cleanly while preserving character auto-linking
    db.query(Scene).filter(Scene.project_id == project.id).delete()
    db.flush()

    created_scenes: list[Scene] = []
    for idx, sc_data in enumerate(parsed_scenes):
        sc = Scene(
            project_id=project.id,
            scene_number=idx + 1,
            slugline=sc_data["slugline"][:240],
            int_ext=sc_data["int_ext"][:20],
            location_text=sc_data["location_text"][:160],
            time_of_day=sc_data["time_of_day"][:40],
            act_label=sc_data["act_label"][:80],
            description=sc_data["description"],
            notes=sc_data["notes"],
            status=sc_data["status"][:40],
            estimated_duration_sec=int(sc_data["estimated_duration_sec"]),
            sort_order=idx,
        )
        db.add(sc)
        db.flush()
        created_els: list[SceneElement] = []
        for el_idx, el in enumerate(sc_data["elements"]):
            row = SceneElement(
                scene_id=sc.id,
                element_type=el["element_type"],
                content=el["content"],
                sort_order=el_idx,
            )
            db.add(row)
            created_els.append(row)
        db.flush()
        _sync_scene_characters_inline(db, project.id, sc.id, created_els)
        created_scenes.append(sc)

    db.flush()
    reloaded = _get_ordered_scenes(db, project.id)
    lnk.remote_revision_id = str(read_res["data"].get("revisionId") or "")
    lnk.local_hash = compute_screenplay_hash(reloaded)
    lnk.sync_status = "synced"
    lnk.last_synced_at = datetime.now(timezone.utc)
    log_activity(db, project.id, "Screenplay", "google_doc_pulled", f"Pulled {len(created_scenes)} scenes from Google Doc.")
    db.commit()
    return ok_result({"link": serialize_link(lnk), "scenes_imported": len(created_scenes)})


# ── 3. Shot List <-> Google Sheets Two-Way Live Table Sync ────────────────


def _shot_to_row(sh: Shot) -> list[Any]:
    return [
        sh.id,
        sh.shot_number,
        sh.scene_number_label,
        sh.title,
        sh.shot_size,
        sh.camera_angle,
        sh.camera_movement,
        sh.lens_info,
        sh.start_timestamp,
        sh.end_timestamp,
        sh.estimated_duration_sec,
        sh.location_name,
        sh.character_name,
        sh.audio_cue,
        sh.priority,
        sh.status,
        sh.notes,
    ]


async def link_or_create_shots_sheet(
    db: Session,
    project: Project,
    *,
    existing_sheet_id: str = "",
    title: str = "",
) -> dict[str, Any]:
    shots = _get_ordered_shots(db, project.id)
    if existing_sheet_id.strip():
        tabs_res = await sheets_service.list_tabs(existing_sheet_id.strip())
        if not tabs_res["ok"]:
            return tabs_res
        lnk = _upsert_link(
            db,
            project_id=project.id,
            entity_type="shots_sheet",
            local_entity_id="shots",
            google_resource_id=existing_sheet_id.strip(),
            google_url=tabs_res["data"].get("spreadsheetUrl")
            or f"https://docs.google.com/spreadsheets/d/{existing_sheet_id.strip()}/edit",
            title=tabs_res["data"].get("title") or title or f"{project.title} — Shot List",
            sync_status="remote_changes",
            local_hash=compute_shots_hash(shots),
            metadata={"tab_name": (tabs_res["data"].get("tabs") or [{}])[0].get("title") or "ShotList"},
        )
        db.commit()
        return ok_result(serialize_link(lnk))

    shots_folder = _find_link(db, project.id, "project_folder", "shots")
    folder_id = shots_folder.google_resource_id if shots_folder else ""
    sheet_title = title.strip() or f"{project.title} — Live Shot Sheet"
    created = await sheets_service.create_spreadsheet(
        title=sheet_title,
        sheet_titles=["ShotList"],
        folder_id=folder_id,
    )
    if not created["ok"]:
        return created
    sheet_id = created["data"]["spreadsheetId"]

    rows = [SHOT_SHEET_HEADERS] + [_shot_to_row(sh) for sh in shots]
    upd = await sheets_service.update_range(spreadsheet_id=sheet_id, range_a1="ShotList!A1", values=rows)
    if not upd["ok"]:
        return upd

    lnk = _upsert_link(
        db,
        project_id=project.id,
        entity_type="shots_sheet",
        local_entity_id="shots",
        google_resource_id=sheet_id,
        google_parent_id=folder_id,
        google_url=created["data"]["spreadsheetUrl"],
        title=sheet_title,
        sync_status="synced",
        local_hash=compute_shots_hash(shots),
        metadata={"tab_name": "ShotList"},
    )
    log_activity(db, project.id, "Shot List", "google_sheet_linked", f"Bound Shot List to live Google Sheet '{sheet_title}'.")
    db.commit()
    return ok_result(serialize_link(lnk))


async def push_shots_to_sheet(db: Session, project: Project) -> dict[str, Any]:
    """Updates existing rows by shot_id without touching columns beyond Q, and appends new local shots."""
    lnk = _find_link(db, project.id, "shots_sheet", "shots")
    if not lnk:
        return err_result("Shot List is not linked to a Google Sheet yet.")

    meta = _parse_metadata(lnk.metadata_json)
    tab = str(meta.get("tab_name") or "ShotList")
    shots = _get_ordered_shots(db, project.id)

    cur_ids_res = await sheets_service.read_range(
        spreadsheet_id=lnk.google_resource_id,
        range_a1=f"{tab}!A1:A500",
        has_header=False,
    )
    if not cur_ids_res["ok"]:
        return cur_ids_res

    existing_vals: list[list[Any]] = cur_ids_res["data"].get("values") or []
    id_to_row_num: dict[str, int] = {}
    for row_idx, row in enumerate(existing_vals, start=1):
        if row_idx == 1:
            continue
        if row and str(row[0]).strip():
            id_to_row_num[str(row[0]).strip()] = row_idx

    batch_updates: list[dict[str, Any]] = []
    if not existing_vals:
        batch_updates.append({"range": f"{tab}!A1:Q1", "values": [SHOT_SHEET_HEADERS]})

    new_rows: list[list[Any]] = []
    updated_count = 0
    for sh in shots:
        row_data = _shot_to_row(sh)
        if sh.id in id_to_row_num:
            rnum = id_to_row_num[sh.id]
            batch_updates.append({"range": f"{tab}!A{rnum}:Q{rnum}", "values": [row_data]})
            updated_count += 1
        else:
            new_rows.append(row_data)

    if batch_updates:
        b_res = await sheets_service.batch_update_values(spreadsheet_id=lnk.google_resource_id, data=batch_updates)
        if not b_res["ok"]:
            return b_res
    if new_rows:
        app_res = await sheets_service.append_rows(
            spreadsheet_id=lnk.google_resource_id,
            range_a1=f"{tab}!A:Q",
            rows=new_rows,
        )
        if not app_res["ok"]:
            return app_res

    lnk.local_hash = compute_shots_hash(shots)
    lnk.sync_status = "synced"
    lnk.last_synced_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(lnk)
    return ok_result(
        {
            "link": serialize_link(lnk),
            "updated_rows": updated_count,
            "appended_rows": len(new_rows),
        }
    )


async def pull_shots_from_sheet(db: Session, project: Project) -> dict[str, Any]:
    """Reconciles edits made in Google Sheets back into SQLite Shots using shot_id matching."""
    lnk = _find_link(db, project.id, "shots_sheet", "shots")
    if not lnk:
        return err_result("Shot List is not linked to a Google Sheet yet.")

    meta = _parse_metadata(lnk.metadata_json)
    tab = str(meta.get("tab_name") or "ShotList")
    read_res = await sheets_service.read_range(
        spreadsheet_id=lnk.google_resource_id,
        range_a1=f"{tab}!A1:Q500",
        has_header=True,
    )
    if not read_res["ok"]:
        return read_res

    rows: list[dict[str, Any]] = read_res["data"].get("rows") or []
    local_shots = {sh.id: sh for sh in _get_ordered_shots(db, project.id)}
    scenes_by_num = {str(sc.scene_number): sc.id for sc in _get_ordered_scenes(db, project.id)}

    updated_count = 0
    created_count = 0
    next_sort = len(local_shots)

    for rec in rows:
        title = str(rec.get("Title") or "").strip()
        shot_num = str(rec.get("Shot #") or "").strip()
        if not title and not shot_num:
            continue
        sid = str(rec.get("shot_id") or "").strip()
        try:
            dur_val = max(1, int(float(rec.get("Duration (s)") or 4)))
        except Exception:
            dur_val = 4

        scene_lbl = str(rec.get("Scene #") or "1").strip()
        matched_scene_id = scenes_by_num.get(scene_lbl)

        if sid and sid in local_shots:
            sh = local_shots[sid]
            sh.shot_number = shot_num or sh.shot_number
            sh.scene_number_label = scene_lbl or sh.scene_number_label
            if matched_scene_id:
                sh.scene_id = matched_scene_id
            sh.title = title or sh.title
            sh.shot_size = str(rec.get("Size") or sh.shot_size)
            sh.camera_angle = str(rec.get("Angle") or sh.camera_angle)
            sh.camera_movement = str(rec.get("Movement") or sh.camera_movement)
            sh.lens_info = str(rec.get("Lens") or sh.lens_info)
            sh.start_timestamp = str(rec.get("Start TC") or sh.start_timestamp)
            sh.end_timestamp = str(rec.get("End TC") or sh.end_timestamp)
            sh.estimated_duration_sec = dur_val
            sh.location_name = str(rec.get("Location") or "")
            sh.character_name = str(rec.get("Character") or "")
            sh.audio_cue = str(rec.get("Audio Cue") or "")
            sh.priority = str(rec.get("Priority") or sh.priority)
            sh.status = str(rec.get("Status") or sh.status)
            sh.notes = str(rec.get("Notes") or "")
            updated_count += 1
        else:
            new_shot = Shot(
                project_id=project.id,
                scene_id=matched_scene_id,
                shot_number=shot_num or f"{next_sort + 1}A",
                scene_number_label=scene_lbl or "1",
                title=title or f"Shot {shot_num or next_sort + 1}",
                shot_size=str(rec.get("Size") or "Medium shot"),
                camera_angle=str(rec.get("Angle") or "Eye-level"),
                camera_movement=str(rec.get("Movement") or "Static shot"),
                lens_info=str(rec.get("Lens") or "35mm"),
                start_timestamp=str(rec.get("Start TC") or "00:00.000"),
                end_timestamp=str(rec.get("End TC") or "00:04.000"),
                estimated_duration_sec=dur_val,
                location_name=str(rec.get("Location") or ""),
                character_name=str(rec.get("Character") or ""),
                audio_cue=str(rec.get("Audio Cue") or ""),
                priority=str(rec.get("Priority") or "Normal"),
                status=str(rec.get("Status") or "Planned"),
                notes=str(rec.get("Notes") or ""),
                sort_order=next_sort,
            )
            db.add(new_shot)
            next_sort += 1
            created_count += 1

    db.flush()
    reloaded = _get_ordered_shots(db, project.id)
    lnk.local_hash = compute_shots_hash(reloaded)
    lnk.sync_status = "synced"
    lnk.last_synced_at = datetime.now(timezone.utc)
    log_activity(
        db,
        project.id,
        "Shot List",
        "google_sheet_pulled",
        f"Pulled Sheet updates: {updated_count} updated, {created_count} added.",
    )
    db.commit()
    return ok_result(
        {
            "link": serialize_link(lnk),
            "updated_count": updated_count,
            "created_count": created_count,
            "total_shots": len(reloaded),
        }
    )


# ── 4. Production Tasks <-> Google Tasks Two-Way Sync ──────────────────────


async def sync_project_tasks(db: Session, project: Project, *, prefer_remote: bool = False) -> dict[str, Any]:
    """Binds/reuses 'Mithramandali - <Project>' Google Tasks list and reconciles open & completed tasks."""
    target_title = f"Mithramandali - {project.title}"
    list_link = _find_link(db, project.id, "tasks_list", "tasks_list")

    if not list_link:
        lists_res = await tasks_service.list_task_lists()
        if not lists_res["ok"]:
            return lists_res
        found = next(
            (tl for tl in lists_res["data"]["taskLists"] if (tl.get("title") or "").strip() == target_title),
            None,
        )
        if found:
            tlist_id = found["id"]
        else:
            cr_res = await tasks_service.create_task_list(target_title)
            if not cr_res["ok"]:
                return cr_res
            tlist_id = cr_res["data"]["id"]

        list_link = _upsert_link(
            db,
            project_id=project.id,
            entity_type="tasks_list",
            local_entity_id="tasks_list",
            google_resource_id=tlist_id,
            title=target_title,
            sync_status="synced",
        )

    tlist_id = list_link.google_resource_id
    remote_res = await tasks_service.list_open_tasks(tasklist_id=tlist_id, show_completed=True, max_results=100)
    if not remote_res["ok"]:
        return remote_res

    remote_tasks = {t["id"]: t for t in remote_res["data"].get("tasks", []) if t.get("id")}
    local_tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project.id).order_by(ProductionTask.sort_order).all()

    task_links = {
        lnk.local_entity_id: lnk
        for lnk in db.query(GoogleWorkspaceLink)
        .filter(GoogleWorkspaceLink.project_id == project.id, GoogleWorkspaceLink.entity_type == "task_item")
        .all()
    }
    linked_remote_ids = {lnk.google_resource_id for lnk in task_links.values()}

    pushed_new = 0
    pushed_updates = 0
    pulled_updates = 0
    imported_remote = 0

    for t in local_tasks:
        lnk = task_links.get(t.id)
        local_done = t.status == "Completed"
        notes_payload = f"[{t.department} | {t.priority}] {t.description}".strip()
        if not lnk or lnk.google_resource_id not in remote_tasks:
            cr = await tasks_service.create_task(
                title=t.title,
                notes=notes_payload,
                due_date=t.due_date or None,
                tasklist_id=tlist_id,
            )
            if not cr["ok"]:
                return cr
            gid = cr["data"]["id"]
            if local_done:
                await tasks_service.complete_task(task_id=gid, tasklist_id=tlist_id)
            _upsert_link(
                db,
                project_id=project.id,
                entity_type="task_item",
                local_entity_id=t.id,
                google_resource_id=gid,
                google_parent_id=tlist_id,
                title=t.title,
                sync_status="synced",
            )
            linked_remote_ids.add(gid)
            pushed_new += 1
        else:
            rt = remote_tasks[lnk.google_resource_id]
            remote_done = rt.get("status") == "completed"
            remote_due = (rt.get("due") or "")[:10]
            if local_done != remote_done:
                if prefer_remote:
                    t.status = "Completed" if remote_done else "In progress"
                    pulled_updates += 1
                else:
                    await tasks_service.update_task(
                        task_id=rt["id"],
                        tasklist_id=tlist_id,
                        title=t.title,
                        due_date=t.due_date or None,
                        completed=local_done,
                    )
                    pushed_updates += 1
            elif prefer_remote and (rt.get("title") != t.title or (remote_due and remote_due != t.due_date)):
                t.title = rt.get("title") or t.title
                if remote_due:
                    t.due_date = remote_due
                pulled_updates += 1
            elif rt.get("title") != t.title or (t.due_date and t.due_date != remote_due):
                await tasks_service.update_task(
                    task_id=rt["id"],
                    tasklist_id=tlist_id,
                    title=t.title,
                    due_date=t.due_date or None,
                    completed=local_done,
                )
                pushed_updates += 1

    # Import new tasks created directly in Google Tasks
    next_sort = len(local_tasks)
    for rid, rt in remote_tasks.items():
        if rid in linked_remote_ids:
            continue
        rtitle = (rt.get("title") or "").strip()
        if not rtitle:
            continue
        due_str = (rt.get("due") or "")[:10]
        new_t = ProductionTask(
            project_id=project.id,
            title=rtitle[:200],
            description=rt.get("notes") or "",
            department="Direction",
            priority="Medium",
            status="Completed" if rt.get("status") == "completed" else "Not started",
            due_date=due_str,
            sort_order=next_sort,
        )
        db.add(new_t)
        db.flush()
        _upsert_link(
            db,
            project_id=project.id,
            entity_type="task_item",
            local_entity_id=new_t.id,
            google_resource_id=rid,
            google_parent_id=tlist_id,
            title=rtitle,
            sync_status="synced",
        )
        next_sort += 1
        imported_remote += 1

    list_link.last_synced_at = datetime.now(timezone.utc)
    list_link.sync_status = "synced"
    db.commit()
    return ok_result(
        {
            "task_list_id": tlist_id,
            "task_list_title": target_title,
            "pushed_new": pushed_new,
            "pushed_updates": pushed_updates,
            "pulled_updates": pulled_updates,
            "imported_from_google": imported_remote,
        }
    )


# ── 5. Shoot Schedule / Milestone <-> Google Calendar Upsert ─────────────


async def upsert_project_calendar_event(
    db: Session,
    project: Project,
    *,
    local_entity_id: str,
    summary: str,
    start_iso: str,
    end_iso: str,
    description: str = "",
    location: str = "",
    timezone_name: str = "Asia/Kolkata",
    calendar_id: str = "primary",
    attendees: list[str] | None = None,
) -> dict[str, Any]:
    """Creates or updates a bound Google Calendar event so rescheduling never creates duplicates."""
    existing = _find_link(db, project.id, "calendar_event", local_entity_id)
    if existing:
        res = await calendar_service.update_event(
            event_id=existing.google_resource_id,
            summary=summary,
            description=description,
            location=location,
            start_iso=start_iso,
            end_iso=end_iso,
            timezone_name=timezone_name,
            calendar_id=existing.google_parent_id or calendar_id,
        )
        if not res["ok"]:
            return res
        ev = res["data"]
        _upsert_link(
            db,
            project_id=project.id,
            entity_type="calendar_event",
            local_entity_id=local_entity_id,
            google_resource_id=existing.google_resource_id,
            google_parent_id=existing.google_parent_id or calendar_id,
            google_url=ev.get("htmlLink") or existing.google_url,
            title=summary,
            sync_status="synced",
            metadata={"start_iso": start_iso, "end_iso": end_iso, "location": location},
        )
        db.commit()
        return ok_result({"action": "updated", "event": ev})

    res = await calendar_service.create_event(
        summary=summary,
        start_iso=start_iso,
        end_iso=end_iso,
        description=description,
        location=location,
        timezone_name=timezone_name,
        attendees=attendees,
        calendar_id=calendar_id,
    )
    if not res["ok"]:
        return res
    ev = res["data"]
    _upsert_link(
        db,
        project_id=project.id,
        entity_type="calendar_event",
        local_entity_id=local_entity_id,
        google_resource_id=ev["id"],
        google_parent_id=calendar_id,
        google_url=ev.get("htmlLink") or "",
        title=summary,
        sync_status="synced",
        metadata={"start_iso": start_iso, "end_iso": end_iso, "location": location},
    )
    log_activity(db, project.id, "Production Schedule", "calendar_event_synced", f"Synced calendar block '{summary}'.")
    db.commit()
    return ok_result({"action": "created", "event": ev})


def build_ai_workspace_links_context(db: Session, project_id: str) -> str:
    """Produces concise linked Google IDs & URLs so the AI resolves project resources automatically."""
    summary = get_project_workspace_summary(db, project_id)
    lines = [f"Google Connection: {'Connected (' + summary['account_email'] + ')' if summary['connected'] else 'Offline / Disconnected'}"]
    if summary["folders"]:
        for key, fld in summary["folders"].items():
            lines.append(f"- Drive Folder [{key}]: id={fld['google_resource_id']} title='{fld['title']}'")
    if summary["screenplay_doc"]:
        d = summary["screenplay_doc"]
        lines.append(f"- Linked Screenplay Google Doc: document_id={d['google_resource_id']} title='{d['title']}' status={d['sync_status']} url={d['google_url']}")
    if summary["shots_sheet"]:
        s = summary["shots_sheet"]
        lines.append(f"- Linked Shot List Google Sheet: spreadsheet_id={s['google_resource_id']} title='{s['title']}' status={s['sync_status']} url={s['google_url']}")
    if summary["tasks_list"]:
        t = summary["tasks_list"]
        lines.append(f"- Linked Google Tasks List: tasklist_id={t['google_resource_id']} title='{t['title']}'")
    if summary["calendar_events"]:
        ev_strs = [f"{e['title']} (event_id={e['google_resource_id']})" for e in summary["calendar_events"][:5]]
        lines.append("- Linked Calendar Events: " + "; ".join(ev_strs))
    return "\n".join(lines)


# ── 6. Beat Board <-> Google Sheets Two-Way Live Sync ────────────────────

BEAT_SHEET_HEADERS = [
    "beat_id",
    "Act",
    "Sequence",
    "Title",
    "Type",
    "INT/EXT",
    "Location",
    "Time",
    "Duration (s)",
    "Tension (1-10)",
    "Value Shift",
    "Characters",
    "Status",
    "Summary",
    "Notes",
]


def _get_ordered_beats(db: Session, project_id: str) -> list[Any]:
    from app.models.planning import Beat

    return (
        db.query(Beat)
        .filter(Beat.project_id == project_id)
        .order_by(Beat.sort_order, Beat.created_at)
        .all()
    )


def _beat_to_row(beat: Any, act_map: dict[str, str], seq_map: dict[str, str]) -> list[Any]:
    return [
        beat.id,
        act_map.get(beat.act_id, "Act 1"),
        seq_map.get(beat.sequence_id or "", ""),
        beat.title,
        beat.beat_type,
        beat.int_ext,
        beat.location_label,
        beat.time_of_day,
        beat.estimated_duration_sec,
        beat.tension_level,
        beat.value_shift,
        beat.characters_involved,
        beat.status,
        beat.description,
        beat.notes,
    ]


def compute_beats_hash(beats: list[Any]) -> str:
    payload = [
        [
            b.id,
            b.act_id,
            b.sequence_id,
            b.title,
            b.beat_type,
            b.int_ext,
            b.location_label,
            b.time_of_day,
            b.estimated_duration_sec,
            b.tension_level,
            b.value_shift,
            b.characters_involved,
            b.status,
            b.description,
            b.notes,
            b.sort_order,
        ]
        for b in beats
    ]
    return _sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False))


def get_beats_sheet_status(db: Session, project_id: str) -> dict[str, Any]:
    oauth_status = oauth_manager.get_public_status()
    lnk = _find_link(db, project_id, "beat_sheet", "beats")
    beats = _get_ordered_beats(db, project_id)
    computed = None
    if lnk:
        cur_hash = compute_beats_hash(beats)
        computed = "local_changes" if (lnk.local_hash and cur_hash != lnk.local_hash) else lnk.sync_status
    return {
        "connected": bool(oauth_status.get("connected")),
        "linked": bool(lnk),
        "link": serialize_link(lnk, computed_status=computed) if lnk else None,
    }


async def sync_beats_sheet(
    db: Session,
    project: Project,
    *,
    action: str = "push",
    existing_sheet_id: str = "",
    title: str = "",
) -> dict[str, Any]:
    from app.models.planning import Act, Beat, Sequence

    status_info = get_beats_sheet_status(db, project.id)
    if action == "status":
        return ok_result(status_info)

    if not status_info["connected"]:
        return {
            "ok": False,
            "offline": True,
            "connected": False,
            "link": status_info["link"],
            "error": "Offline / Google Workspace not connected. Beats remain saved locally in SQLite.",
        }

    acts = db.query(Act).filter(Act.project_id == project.id).order_by(Act.sort_order).all()
    seqs = db.query(Sequence).filter(Sequence.project_id == project.id).order_by(Sequence.sort_order).all()
    act_map = {a.id: a.title for a in acts}
    seq_map = {s.id: s.title for s in seqs}
    beats = _get_ordered_beats(db, project.id)

    lnk = _find_link(db, project.id, "beat_sheet", "beats")

    if action == "link" or not lnk:
        if existing_sheet_id.strip():
            tabs_res = await sheets_service.list_tabs(existing_sheet_id.strip())
            if not tabs_res["ok"]:
                return tabs_res
            tab_name = (tabs_res["data"].get("tabs") or [{}])[0].get("title") or "BeatSheet"
            lnk = _upsert_link(
                db,
                project_id=project.id,
                entity_type="beat_sheet",
                local_entity_id="beats",
                google_resource_id=existing_sheet_id.strip(),
                google_url=tabs_res["data"].get("spreadsheetUrl")
                or f"https://docs.google.com/spreadsheets/d/{existing_sheet_id.strip()}/edit",
                title=tabs_res["data"].get("title") or title or f"{project.title} — Beat Sheet",
                sync_status="remote_changes",
                local_hash=compute_beats_hash(beats),
                metadata={"tab_name": tab_name},
            )
            db.commit()
            if action == "link":
                return ok_result({"link": serialize_link(lnk), "action": "linked"})
        else:
            scripts_folder = _find_link(db, project.id, "project_folder", "scripts")
            shots_folder = _find_link(db, project.id, "project_folder", "shots")
            folder_id = (
                scripts_folder.google_resource_id
                if scripts_folder
                else (shots_folder.google_resource_id if shots_folder else "")
            )
            sheet_title = title.strip() or f"{project.title} — Beat Sheet"
            created = await sheets_service.create_spreadsheet(
                title=sheet_title,
                sheet_titles=["BeatSheet"],
                folder_id=folder_id,
            )
            if not created["ok"]:
                return created
            sheet_id = created["data"]["spreadsheetId"]
            rows = [BEAT_SHEET_HEADERS] + [_beat_to_row(b, act_map, seq_map) for b in beats]
            upd = await sheets_service.update_range(spreadsheet_id=sheet_id, range_a1="BeatSheet!A1", values=rows)
            if not upd["ok"]:
                return upd
            lnk = _upsert_link(
                db,
                project_id=project.id,
                entity_type="beat_sheet",
                local_entity_id="beats",
                google_resource_id=sheet_id,
                google_parent_id=folder_id,
                google_url=created["data"]["spreadsheetUrl"],
                title=sheet_title,
                sync_status="synced",
                local_hash=compute_beats_hash(beats),
                metadata={"tab_name": "BeatSheet"},
            )
            log_activity(db, project.id, "Beat Board", "google_sheet_linked", f"Bound Beat Board to Google Sheet '{sheet_title}'.")
            db.commit()
            return ok_result({"link": serialize_link(lnk), "updated_rows": 0, "appended_rows": len(beats), "action": "created"})

    meta = _parse_metadata(lnk.metadata_json)
    tab = str(meta.get("tab_name") or "BeatSheet")

    if action == "pull":
        read_res = await sheets_service.read_range(
            spreadsheet_id=lnk.google_resource_id,
            range_a1=f"{tab}!A1:O500",
            has_header=True,
        )
        if not read_res["ok"]:
            return read_res
        rows: list[dict[str, Any]] = read_res["data"].get("rows") or []
        local_beats = {b.id: b for b in beats}
        act_by_title = {a.title.strip().lower(): a.id for a in acts}
        seq_by_title = {s.title.strip().lower(): s.id for s in seqs}
        fallback_act_id = acts[0].id if acts else None
        if not fallback_act_id:
            a0 = Act(project_id=project.id, title="Act 1", target_pct=25.0, color="#8F171B", sort_order=0)
            db.add(a0)
            db.flush()
            fallback_act_id = a0.id
            act_by_title["act 1"] = a0.id

        updated_count = 0
        created_count = 0
        next_sort = len(local_beats)
        for rec in rows:
            b_title = str(rec.get("Title") or "").strip()
            if not b_title:
                continue
            bid = str(rec.get("beat_id") or "").strip()
            act_name = str(rec.get("Act") or "").strip().lower()
            target_act_id = act_by_title.get(act_name, fallback_act_id)
            seq_name = str(rec.get("Sequence") or "").strip().lower()
            target_seq_id = seq_by_title.get(seq_name) if seq_name else None
            try:
                dur = max(5, int(float(rec.get("Duration (s)") or 45)))
            except Exception:
                dur = 45
            try:
                tens = min(10, max(1, int(float(rec.get("Tension (1-10)") or 5))))
            except Exception:
                tens = 5
            b_type = str(rec.get("Type") or "beat").strip()[:40] or "beat"
            int_ext = str(rec.get("INT/EXT") or "INT.").strip()[:20] or "INT."
            loc_lbl = str(rec.get("Location") or "").strip()[:160]
            tod = str(rec.get("Time") or "DAY").strip()[:40] or "DAY"
            vshift = str(rec.get("Value Shift") or "+ -> -").strip()[:24] or "+ -> -"
            chars_txt = str(rec.get("Characters") or "").strip()[:300]
            b_status = str(rec.get("Status") or "Planned").strip()[:40] or "Planned"
            b_desc = str(rec.get("Summary") or "").strip()
            b_notes = str(rec.get("Notes") or "").strip()

            if bid and bid in local_beats:
                bt = local_beats[bid]
                bt.act_id = target_act_id
                bt.sequence_id = target_seq_id
                bt.title = b_title[:200]
                bt.beat_type = b_type
                bt.int_ext = int_ext
                bt.location_label = loc_lbl
                bt.time_of_day = tod
                bt.estimated_duration_sec = dur
                bt.tension_level = tens
                bt.value_shift = vshift
                bt.characters_involved = chars_txt
                bt.status = b_status
                bt.description = b_desc
                bt.notes = b_notes
                updated_count += 1
            else:
                bt = Beat(
                    project_id=project.id,
                    act_id=target_act_id,
                    sequence_id=target_seq_id,
                    title=b_title[:200],
                    beat_type=b_type,
                    int_ext=int_ext,
                    location_label=loc_lbl,
                    time_of_day=tod,
                    estimated_duration_sec=dur,
                    tension_level=tens,
                    value_shift=vshift,
                    characters_involved=chars_txt,
                    status=b_status,
                    description=b_desc,
                    notes=b_notes,
                    sort_order=next_sort,
                )
                db.add(bt)
                created_count += 1
                next_sort += 1
        db.flush()
        reloaded = _get_ordered_beats(db, project.id)
        lnk.local_hash = compute_beats_hash(reloaded)
        lnk.sync_status = "synced"
        lnk.last_synced_at = datetime.now(timezone.utc)
        log_activity(db, project.id, "Beat Board", "google_sheet_pulled", f"Pulled {updated_count} updated and {created_count} new beats from Sheet.")
        db.commit()
        return ok_result({"link": serialize_link(lnk), "updated": updated_count, "created": created_count, "action": "pulled"})

    # Push matched by beat_id
    cur_ids_res = await sheets_service.read_range(
        spreadsheet_id=lnk.google_resource_id,
        range_a1=f"{tab}!A1:A500",
        has_header=False,
    )
    if not cur_ids_res["ok"]:
        return cur_ids_res
    existing_vals: list[list[Any]] = cur_ids_res["data"].get("values") or []
    id_to_row_num: dict[str, int] = {}
    for row_idx, row in enumerate(existing_vals, start=1):
        if row_idx == 1:
            continue
        if row and str(row[0]).strip():
            id_to_row_num[str(row[0]).strip()] = row_idx

    batch_updates: list[dict[str, Any]] = []
    if not existing_vals:
        batch_updates.append({"range": f"{tab}!A1:O1", "values": [BEAT_SHEET_HEADERS]})
    new_rows: list[list[Any]] = []
    updated_count = 0
    for b in beats:
        row_data = _beat_to_row(b, act_map, seq_map)
        if b.id in id_to_row_num:
            rnum = id_to_row_num[b.id]
            batch_updates.append({"range": f"{tab}!A{rnum}:O{rnum}", "values": [row_data]})
            updated_count += 1
        else:
            new_rows.append(row_data)

    if batch_updates:
        b_res = await sheets_service.batch_update_values(spreadsheet_id=lnk.google_resource_id, data=batch_updates)
        if not b_res["ok"]:
            return b_res
    if new_rows:
        app_res = await sheets_service.append_rows(
            spreadsheet_id=lnk.google_resource_id,
            range_a1=f"{tab}!A:O",
            rows=new_rows,
        )
        if not app_res["ok"]:
            return app_res

    lnk.local_hash = compute_beats_hash(beats)
    lnk.sync_status = "synced"
    lnk.last_synced_at = datetime.now(timezone.utc)
    log_activity(db, project.id, "Beat Board", "google_sheet_pushed", f"Pushed {updated_count} updated and {len(new_rows)} new beats to Google Sheet.")
    db.commit()
    db.refresh(lnk)
    return ok_result({"link": serialize_link(lnk), "updated_rows": updated_count, "appended_rows": len(new_rows), "action": "pushed"})
