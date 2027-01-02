from __future__ import annotations

from datetime import datetime, timezone
import json
import math
from pathlib import Path
import re
from typing import Any, Literal, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.planning import Act, Beat
from app.models.screenplay import Scene, SceneCharacterLink, SceneElement, ScreenplaySnapshot
from app.models.story import Character
from app.models.visual_prod import Shot
from app.routers.projects import get_project_or_404
from app.schemas.planning import (
    SceneCreate,
    SceneElementIn,
    SceneOut,
    SceneUpdate,
    ScreenplaySnapshotCreate,
    ScreenplaySnapshotOut,
)
from app.schemas.production import ShotOut
from app.services.ai_service import gather_project_context, rewrite_screenplay_selection_ai
from app.services.export_service import (
    build_screenplay_docx,
    build_screenplay_fdx,
    build_screenplay_fountain,
    build_screenplay_pdf,
    build_screenplay_print_html,
    build_screenplay_txt,
)
from app.services.project_bootstrap import log_activity

router = APIRouter(prefix="/api", tags=["screenplay"])

_EXT_SUFFIX_RE = re.compile(r"\s*\((V\.O\.|O\.S\.|CONT'D)\)\s*$", re.IGNORECASE)
_STUDIO_CUE_STRIP_RE = re.compile(r"\s*\[\[(?:SHOT|SFX|BEAT):[^\]]+\]\]\s*")

_FRONTEND_FONTS_DIR = Path(__file__).resolve().parents[3] / "frontend" / "node_modules" / "@fontsource"
_BUNDLED_FONTS: dict[str, Path] = {
    "courier-prime-400.woff2": _FRONTEND_FONTS_DIR / "courier-prime" / "files" / "courier-prime-latin-400-normal.woff2",
    "courier-prime-700.woff2": _FRONTEND_FONTS_DIR / "courier-prime" / "files" / "courier-prime-latin-700-normal.woff2",
    "noto-sans-telugu-400.woff2": _FRONTEND_FONTS_DIR / "noto-sans-telugu" / "files" / "noto-sans-telugu-telugu-400-normal.woff2",
    "noto-sans-telugu-600.woff2": _FRONTEND_FONTS_DIR / "noto-sans-telugu" / "files" / "noto-sans-telugu-telugu-600-normal.woff2",
}


class SearchReplaceRequest(BaseModel):
    find_text: str
    replace_text: str
    case_sensitive: bool = False
    whole_word: bool = False
    scene_id: Optional[str] = None


class RenameCharacterRequest(BaseModel):
    old_name: str = Field(min_length=1, max_length=120)
    new_name: str = Field(min_length=1, max_length=120)
    include_dialogue: bool = False
    dry_run: bool = False


class ScreenplayAIRewriteRequest(BaseModel):
    scene_id: Optional[str] = None
    selected_text: str = Field(min_length=1)
    element_type: str = "action"
    mode: Literal[
        "punch_up_tenglish",
        "natural_telugu_flow",
        "tighten_action",
        "comedy_tag",
        "custom_instruction",
    ] = "punch_up_tenglish"
    custom_instruction: str = ""


class SpawnShotFromScriptRequest(BaseModel):
    scene_id: str
    selected_text: str = Field(min_length=1, max_length=500)
    shot_size: str = "MS"
    camera_movement: str = "Static"
    lens_info: str = "35mm"


def _strip_cue_extension(raw_name: str, explicit_ext: str = "", element_type: str = "character") -> tuple[str, str]:
    txt = (raw_name or "").strip()
    ext = (explicit_ext or "").strip().upper()
    if not ext:
        if element_type == "vo":
            ext = "V.O."
        elif element_type == "os":
            ext = "O.S."
    m = _EXT_SUFFIX_RE.search(txt)
    if m:
        if not ext:
            ext = m.group(1).upper()
        txt = _EXT_SUFFIX_RE.sub("", txt).strip()
    return txt, ext


def _normalize_element_fields(el: SceneElementIn) -> tuple[str, str, str]:
    etype = (el.element_type or "action").strip().lower()
    content = el.content or ""
    ext = (el.extension or "").strip().upper()
    if etype in ("character", "vo", "os"):
        clean_name, ext = _strip_cue_extension(content, ext, etype)
        return "character", clean_name, ext
    return etype, content, ""


def _compute_script_pace_seconds(elements: list[SceneElement]) -> int:
    total_sec = 0.0
    total_words = 0
    for el in elements:
        clean = _STUDIO_CUE_STRIP_RE.sub(" ", el.content or "").strip()
        if not clean:
            continue
        words = len(re.findall(r"\S+", clean))
        total_words += words
        t = el.element_type
        if t in ("dialogue", "parenthetical"):
            total_sec += words / 2.3 + (0.6 if t == "dialogue" else 0.4)
        elif t in ("character", "vo", "os"):
            total_sec += 0.4
        else:
            total_sec += words / 2.5
    if total_words == 0:
        return 0
    return max(2, int(round(total_sec)))


def _build_character_lookup(db: Session, project_id: str) -> tuple[list[Character], dict[str, Character]]:
    chars = db.query(Character).filter(Character.project_id == project_id).order_by(Character.sort_order, Character.name).all()
    lookup: dict[str, Character] = {}
    for c in chars:
        lookup[c.name.strip().upper()] = c
        try:
            aliases = json.loads(c.aliases_json or "[]")
            if isinstance(aliases, list):
                for al in aliases:
                    key = str(al).strip().upper()
                    if key and key not in lookup:
                        lookup[key] = c
        except Exception:
            pass
    return chars, lookup


def _sync_scene_characters(db: Session, project_id: str, scene_id: str, elements: list[SceneElement]) -> None:
    db.query(SceneCharacterLink).filter(SceneCharacterLink.scene_id == scene_id).delete()
    _, lookup = _build_character_lookup(db, project_id)
    seen_char_ids: set[str] = set()
    for el in elements:
        if el.element_type in ("character", "vo", "os"):
            clean_name, _ = _strip_cue_extension(el.content, getattr(el, "extension", ""), el.element_type)
            matched = lookup.get(clean_name.upper())
            cid = el.character_id or (matched.id if matched else None)
            if cid and cid not in seen_char_ids:
                seen_char_ids.add(cid)
                db.add(SceneCharacterLink(scene_id=scene_id, character_id=cid))


def _serialize_scene(db: Session, sc: Scene, shots_counts: Optional[dict[str, int]] = None) -> SceneOut:
    out = SceneOut.model_validate(sc)
    out.beat_target_seconds = max(0, sc.estimated_duration_sec or 0)
    out.script_pace_seconds = _compute_script_pace_seconds(sc.elements)
    if shots_counts is not None:
        out.linked_shots_count = shots_counts.get(sc.id, 0)
    else:
        out.linked_shots_count = db.query(Shot).filter(Shot.scene_id == sc.id).count()
    return out


def _renumber_scenes(db: Session, project_id: str) -> None:
    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    for idx, sc in enumerate(scenes):
        sc.sort_order = idx
        sc.scene_number = idx + 1


def _serialize_project_scenes_snapshot(scenes: list[Scene]) -> str:
    payload = [
        {
            "id": sc.id,
            "scene_number": sc.scene_number,
            "scene_title": sc.scene_title,
            "slugline": sc.slugline,
            "int_ext": sc.int_ext,
            "location_text": sc.location_text,
            "time_of_day": sc.time_of_day,
            "act_label": sc.act_label,
            "sequence_label": sc.sequence_label,
            "description": sc.description,
            "notes": sc.notes,
            "status": sc.status,
            "estimated_duration_sec": sc.estimated_duration_sec,
            "tags": sc.tags,
            "beat_id": sc.beat_id,
            "location_id": sc.location_id,
            "elements": [
                {
                    "element_type": el.element_type,
                    "content": el.content,
                    "extension": el.extension,
                    "dual_group": el.dual_group,
                    "character_id": el.character_id,
                }
                for el in sc.elements
            ],
        }
        for sc in scenes
    ]
    return json.dumps(payload, ensure_ascii=False)


def _create_snapshot_record(
    db: Session,
    project_id: str,
    *,
    label: str,
    scene_id: Optional[str] = None,
) -> ScreenplaySnapshot:
    proj = get_project_or_404(db, project_id)
    if scene_id:
        sc = db.query(Scene).filter(Scene.id == scene_id, Scene.project_id == project_id).first()
        if not sc:
            raise HTTPException(status_code=404, detail="Scene not found.")
        scenes = [sc]
    else:
        scenes = (
            db.query(Scene)
            .filter(Scene.project_id == project_id)
            .order_by(Scene.sort_order, Scene.scene_number)
            .all()
        )
    fountain_text = build_screenplay_fountain(db, proj)
    snap = ScreenplaySnapshot(
        project_id=project_id,
        scene_id=scene_id,
        label=label.strip()[:200] or "Manual Snapshot",
        fountain_text=fountain_text,
        tiptap_json=_serialize_project_scenes_snapshot(scenes),
    )
    db.add(snap)
    db.flush()
    return snap


@router.get("/screenplay/fonts/{font_name}")
def serve_bundled_screenplay_font(font_name: str):
    path = _BUNDLED_FONTS.get(font_name)
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail="Font not found.")
    return FileResponse(path, media_type="font/woff2")


@router.get("/projects/{project_id}/scenes", response_model=list[SceneOut])
def list_scenes(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    shots = db.query(Shot).filter(Shot.project_id == project_id).all()
    shot_counts: dict[str, int] = {}
    for sh in shots:
        if sh.scene_id:
            shot_counts[sh.scene_id] = shot_counts.get(sh.scene_id, 0) + 1
    return [_serialize_scene(db, s, shot_counts) for s in scenes]


@router.post("/projects/{project_id}/scenes", response_model=SceneOut, status_code=201)
def create_scene(project_id: str, payload: SceneCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    count = db.query(Scene).filter(Scene.project_id == project_id).count()
    slugline = payload.slugline.strip() or f"{payload.int_ext} {payload.location_text} - {payload.time_of_day}".strip()
    sc = Scene(
        project_id=project_id,
        scene_number=count + 1,
        scene_title=payload.scene_title.strip()[:200],
        slugline=slugline,
        int_ext=payload.int_ext,
        location_text=payload.location_text,
        time_of_day=payload.time_of_day,
        act_label=payload.act_label,
        sequence_label=payload.sequence_label,
        chapter_label=payload.chapter_label,
        description=payload.description,
        notes=payload.notes,
        status=payload.status,
        estimated_duration_sec=payload.estimated_duration_sec,
        tags=payload.tags,
        tiptap_json=payload.tiptap_json or "{}",
        sort_order=count,
        beat_id=payload.beat_id,
        location_id=payload.location_id,
    )
    db.add(sc)
    db.flush()

    created_els: list[SceneElement] = []
    if payload.elements:
        for idx, el in enumerate(payload.elements):
            etype, content, ext = _normalize_element_fields(el)
            row = SceneElement(
                id=el.id or str(uuid.uuid4()),
                scene_id=sc.id,
                element_type=etype,
                content=content,
                extension=ext,
                dual_group=el.dual_group,
                character_id=el.character_id,
                sort_order=idx,
                audio_start_ms=el.audio_start_ms,
                audio_end_ms=el.audio_end_ms,
            )
            db.add(row)
            created_els.append(row)
    else:
        row = SceneElement(scene_id=sc.id, element_type="action", content="", sort_order=0)
        db.add(row)
        created_els.append(row)

    _sync_scene_characters(db, project_id, sc.id, created_els)
    if sc.beat_id:
        beat = db.query(Beat).filter(Beat.id == sc.beat_id).first()
        if beat:
            beat.linked_scene_id = sc.id

    log_activity(db, project_id, "Screenplay", "scene_created", f"Created Scene {sc.scene_number}: {sc.slugline}", "scene", sc.id)
    db.commit()
    db.refresh(sc)
    return _serialize_scene(db, sc)


@router.patch("/scenes/{scene_id}", response_model=SceneOut)
def update_scene(scene_id: str, payload: SceneUpdate, db: Session = Depends(get_db)):
    sc = db.query(Scene).filter(Scene.id == scene_id).first()
    if not sc:
        raise HTTPException(status_code=404, detail="Scene not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(sc, k, v)
    sc.sync_version += 1
    db.commit()
    db.refresh(sc)
    return _serialize_scene(db, sc)


@router.put("/scenes/{scene_id}/elements", response_model=SceneOut)
def save_scene_elements(scene_id: str, elements: list[SceneElementIn], db: Session = Depends(get_db)):
    sc = db.query(Scene).filter(Scene.id == scene_id).first()
    if not sc:
        raise HTTPException(status_code=404, detail="Scene not found.")
    db.query(SceneElement).filter(SceneElement.scene_id == sc.id).delete()
    db.flush()

    created_els: list[SceneElement] = []
    for idx, el in enumerate(elements):
        etype, content, ext = _normalize_element_fields(el)
        row = SceneElement(
            id=el.id or str(uuid.uuid4()),
            scene_id=sc.id,
            element_type=etype,
            content=content,
            extension=ext,
            dual_group=el.dual_group,
            character_id=el.character_id,
            sort_order=idx,
            audio_start_ms=el.audio_start_ms,
            audio_end_ms=el.audio_end_ms,
        )
        db.add(row)
        created_els.append(row)

    _sync_scene_characters(db, sc.project_id, sc.id, created_els)
    sc.sync_version += 1
    sc.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(sc)
    return _serialize_scene(db, sc)


@router.post("/scenes/{scene_id}/duplicate", response_model=SceneOut, status_code=201)
def duplicate_scene(scene_id: str, db: Session = Depends(get_db)):
    src = db.query(Scene).filter(Scene.id == scene_id).first()
    if not src:
        raise HTTPException(status_code=404, detail="Scene not found.")
    count = db.query(Scene).filter(Scene.project_id == src.project_id).count()
    dup = Scene(
        project_id=src.project_id,
        scene_number=count + 1,
        scene_title=f"{src.scene_title} (Copy)".strip() if src.scene_title else "",
        slugline=f"{src.slugline} (COPY)",
        int_ext=src.int_ext,
        location_text=src.location_text,
        time_of_day=src.time_of_day,
        act_label=src.act_label,
        sequence_label=src.sequence_label,
        chapter_label=src.chapter_label,
        description=src.description,
        notes=src.notes,
        status="Draft",
        estimated_duration_sec=src.estimated_duration_sec,
        tags=src.tags,
        tiptap_json=src.tiptap_json,
        sort_order=count,
        location_id=src.location_id,
    )
    db.add(dup)
    db.flush()
    for el in src.elements:
        db.add(
            SceneElement(
                scene_id=dup.id,
                element_type=el.element_type,
                content=el.content,
                extension=el.extension,
                dual_group=el.dual_group,
                character_id=el.character_id,
                sort_order=el.sort_order,
                audio_start_ms=el.audio_start_ms,
                audio_end_ms=el.audio_end_ms,
            )
        )
    db.commit()
    db.refresh(dup)
    return _serialize_scene(db, dup)


@router.post("/projects/{project_id}/scenes/reorder")
def reorder_scenes(project_id: str, scene_ids: list[str], db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    for idx, sid in enumerate(scene_ids):
        sc = db.query(Scene).filter(Scene.id == sid, Scene.project_id == project_id).first()
        if sc:
            sc.sort_order = idx
            sc.scene_number = idx + 1
    db.commit()
    return {"reordered": True}


@router.delete("/scenes/{scene_id}")
def delete_scene(scene_id: str, db: Session = Depends(get_db)):
    sc = db.query(Scene).filter(Scene.id == scene_id).first()
    if not sc:
        raise HTTPException(status_code=404, detail="Scene not found.")
    pid = sc.project_id
    db.query(Beat).filter(Beat.linked_scene_id == sc.id).update({"linked_scene_id": None})
    db.delete(sc)
    db.flush()
    _renumber_scenes(db, pid)
    db.commit()
    return {"deleted": True}


@router.get("/projects/{project_id}/screenplay/characters-summary")
def screenplay_characters_summary(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    scenes = db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.sort_order, Scene.scene_number).all()
    story_chars, lookup = _build_character_lookup(db, project_id)

    tracker: dict[str, dict[str, Any]] = {}
    matched_story_ids: set[str] = set()

    for sc in scenes:
        els = sc.elements
        last_speaker_key: Optional[str] = None
        for el in els:
            if el.element_type in ("character", "vo", "os"):
                base_name, _ = _strip_cue_extension(el.content, getattr(el, "extension", ""), el.element_type)
                upper_name = base_name.strip().upper()
                if not upper_name:
                    last_speaker_key = None
                    continue
                story_match = lookup.get(upper_name)
                if story_match:
                    matched_story_ids.add(story_match.id)
                key = f"story:{story_match.id}" if story_match else f"script:{upper_name}"
                entry = tracker.setdefault(
                    key,
                    {
                        "name": upper_name,
                        "cue_count": 0,
                        "dialogue_cues": 0,
                        "scene_ids": set(),
                        "word_count": 0,
                        "story_lab_character_id": story_match.id if story_match else None,
                        "story_lab_name": story_match.name if story_match else None,
                        "status": "linked" if story_match else "unlinked",
                    },
                )
                entry["cue_count"] += 1
                entry["dialogue_cues"] += 1
                entry["scene_ids"].add(sc.id)
                last_speaker_key = key
            elif el.element_type == "dialogue" and last_speaker_key and last_speaker_key in tracker:
                words = len(re.findall(r"\S+", el.content or ""))
                tracker[last_speaker_key]["word_count"] += words
            elif el.element_type in ("action", "scene_heading", "transition"):
                last_speaker_key = None

    # Include Story Lab Tab D characters that don't speak in script yet
    for c in story_chars:
        if c.id not in matched_story_ids:
            tracker[f"story:{c.id}"] = {
                "name": c.name.strip().upper(),
                "cue_count": 0,
                "dialogue_cues": 0,
                "scene_ids": set(),
                "word_count": 0,
                "story_lab_character_id": c.id,
                "story_lab_name": c.name,
                "status": "story_lab_only",
            }

    rows = [
        {
            "name": v["name"],
            "cue_count": v["cue_count"],
            "dialogue_cues": v["dialogue_cues"],
            "scene_count": len(v["scene_ids"]),
            "word_count": v["word_count"],
            "story_lab_character_id": v["story_lab_character_id"],
            "story_lab_name": v["story_lab_name"],
            "status": v["status"],
        }
        for v in tracker.values()
    ]
    status_rank = {"unlinked": 0, "linked": 1, "story_lab_only": 2}
    rows.sort(key=lambda r: (-r["cue_count"], status_rank.get(r["status"], 3), r["name"]))
    return rows


@router.post("/projects/{project_id}/screenplay/replace")
def search_replace_screenplay(
    project_id: str, payload: SearchReplaceRequest, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    if not payload.find_text:
        raise HTTPException(status_code=400, detail="find_text cannot be empty.")
    q = db.query(Scene).filter(Scene.project_id == project_id)
    if payload.scene_id:
        q = q.filter(Scene.id == payload.scene_id)
    scenes = q.all()

    flags = 0 if payload.case_sensitive else re.IGNORECASE
    escaped = re.escape(payload.find_text)
    pattern = re.compile(rf"\b{escaped}\b" if payload.whole_word else escaped, flags)

    replacements = 0
    for sc in scenes:
        for el in sc.elements:
            if not el.content:
                continue
            new_text, count = pattern.subn(payload.replace_text, el.content)
            if count:
                el.content = new_text
                replacements += count
        _sync_scene_characters(db, project_id, sc.id, sc.elements)
    db.commit()
    return {"replacements": replacements}


@router.post("/screenplay/{project_id}/rename-character")
def rename_character_in_screenplay(
    project_id: str, payload: RenameCharacterRequest, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    old_clean = payload.old_name.strip()
    new_clean = payload.new_name.strip()
    if not old_clean or not new_clean:
        raise HTTPException(status_code=400, detail="old_name and new_name are required.")

    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    old_upper = old_clean.upper()
    word_pat = re.compile(rf"\b{re.escape(old_clean)}\b", re.IGNORECASE)

    cue_matches = 0
    dialogue_matches = 0
    preview_scenes: list[dict[str, Any]] = []
    for sc in scenes:
        sc_cues = 0
        sc_dial = 0
        for el in sc.elements:
            if el.element_type in ("character", "vo", "os"):
                base, _ = _strip_cue_extension(el.content, getattr(el, "extension", ""), el.element_type)
                if base.strip().upper() == old_upper:
                    cue_matches += 1
                    sc_cues += 1
            elif payload.include_dialogue and el.content:
                matches = len(word_pat.findall(el.content))
                if matches:
                    dialogue_matches += matches
                    sc_dial += matches
        if sc_cues or sc_dial:
            preview_scenes.append(
                {
                    "scene_id": sc.id,
                    "scene_number": sc.scene_number,
                    "slugline": sc.slugline,
                    "cue_matches": sc_cues,
                    "dialogue_matches": sc_dial,
                }
            )

    if payload.dry_run:
        return {
            "ok": True,
            "dry_run": True,
            "cue_matches": cue_matches,
            "dialogue_matches": dialogue_matches,
            "preview_scenes": preview_scenes,
            "snapshot_id": None,
        }

    if cue_matches == 0 and dialogue_matches == 0:
        return {
            "ok": True,
            "dry_run": False,
            "cue_matches": 0,
            "dialogue_matches": 0,
            "preview_scenes": [],
            "snapshot_id": None,
        }

    # Auto-create a rollback snapshot before renaming
    snap = _create_snapshot_record(db, project_id, label=f"Pre-Rename: {old_upper} -> {new_clean.upper()}")

    for sc in scenes:
        changed = False
        for el in sc.elements:
            if el.element_type in ("character", "vo", "os"):
                base, ext = _strip_cue_extension(el.content, getattr(el, "extension", ""), el.element_type)
                if base.strip().upper() == old_upper:
                    el.element_type = "character"
                    el.content = new_clean.upper()
                    el.extension = ext
                    changed = True
            elif payload.include_dialogue and el.content:
                updated_txt, n = word_pat.subn(new_clean, el.content)
                if n:
                    el.content = updated_txt
                    changed = True
        if changed:
            sc.sync_version += 1
            _sync_scene_characters(db, project_id, sc.id, sc.elements)

    log_activity(
        db,
        project_id,
        "Screenplay",
        "character_renamed",
        f"Renamed character '{old_upper}' to '{new_clean.upper()}' across {cue_matches} cue(s).",
    )
    db.commit()
    return {
        "ok": True,
        "dry_run": False,
        "cue_matches": cue_matches,
        "dialogue_matches": dialogue_matches,
        "preview_scenes": preview_scenes,
        "snapshot_id": snap.id,
    }


@router.post("/screenplay/{project_id}/ai-rewrite")
async def screenplay_ai_rewrite(
    project_id: str, payload: ScreenplayAIRewriteRequest, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    project_context, _ = gather_project_context(db, project_id)
    scene_ctx = ""
    if payload.scene_id:
        sc = db.query(Scene).filter(Scene.id == payload.scene_id, Scene.project_id == project_id).first()
        if sc:
            lines = [f"Scene {sc.scene_number}: {sc.slugline}"]
            for el in sc.elements[:14]:
                if el.content.strip():
                    lines.append(f"[{el.element_type}] {el.content.strip()}")
            scene_ctx = "\n".join(lines)

    return await rewrite_screenplay_selection_ai(
        mode=payload.mode,
        selected_text=payload.selected_text,
        element_type=payload.element_type,
        project_context=project_context,
        scene_context=scene_ctx,
        custom_instruction=payload.custom_instruction,
    )


@router.get("/screenplay/{project_id}/snapshots", response_model=list[ScreenplaySnapshotOut])
def list_screenplay_snapshots(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rows = (
        db.query(ScreenplaySnapshot)
        .filter(ScreenplaySnapshot.project_id == project_id)
        .order_by(ScreenplaySnapshot.created_at.desc())
        .limit(40)
        .all()
    )
    return [ScreenplaySnapshotOut.model_validate(r) for r in rows]


@router.post("/screenplay/{project_id}/snapshots", response_model=ScreenplaySnapshotOut, status_code=201)
def create_screenplay_snapshot(
    project_id: str, payload: ScreenplaySnapshotCreate, db: Session = Depends(get_db)
):
    snap = _create_snapshot_record(db, project_id, label=payload.label, scene_id=payload.scene_id)
    log_activity(db, project_id, "Screenplay", "snapshot_created", f"Saved snapshot '{snap.label}'.")
    db.commit()
    db.refresh(snap)
    return ScreenplaySnapshotOut.model_validate(snap)


@router.post("/screenplay/snapshots/{snapshot_id}/restore")
def restore_screenplay_snapshot(snapshot_id: str, db: Session = Depends(get_db)):
    snap = db.query(ScreenplaySnapshot).filter(ScreenplaySnapshot.id == snapshot_id).first()
    if not snap:
        raise HTTPException(status_code=404, detail="Snapshot not found.")

    try:
        saved_scenes = json.loads(snap.tiptap_json or "[]")
    except Exception:
        saved_scenes = []
    if not isinstance(saved_scenes, list) or not saved_scenes:
        raise HTTPException(status_code=400, detail="Snapshot contains no restorable scene data.")

    # Auto-create safety backup before restoring
    safety = _create_snapshot_record(
        db,
        snap.project_id,
        label=f"Auto-Safety before Restore ({snap.label[:60]})",
        scene_id=snap.scene_id,
    )

    if snap.scene_id and len(saved_scenes) == 1:
        sc = db.query(Scene).filter(Scene.id == snap.scene_id, Scene.project_id == snap.project_id).first()
        if sc:
            sc_data = saved_scenes[0]
            sc.scene_title = sc_data.get("scene_title", sc.scene_title)
            sc.slugline = sc_data.get("slugline", sc.slugline)
            sc.description = sc_data.get("description", sc.description)
            sc.notes = sc_data.get("notes", sc.notes)
            db.query(SceneElement).filter(SceneElement.scene_id == sc.id).delete()
            db.flush()
            created_els: list[SceneElement] = []
            for idx, el in enumerate(sc_data.get("elements") or []):
                row = SceneElement(
                    scene_id=sc.id,
                    element_type=el.get("element_type", "action"),
                    content=el.get("content", ""),
                    extension=el.get("extension", ""),
                    dual_group=el.get("dual_group"),
                    character_id=el.get("character_id"),
                    sort_order=idx,
                )
                db.add(row)
                created_els.append(row)
            _sync_scene_characters(db, snap.project_id, sc.id, created_els)
            sc.sync_version += 1
    else:
        db.query(Scene).filter(Scene.project_id == snap.project_id).delete()
        db.flush()
        for idx, sc_data in enumerate(saved_scenes):
            sc = Scene(
                id=sc_data.get("id") or str(uuid.uuid4()),
                project_id=snap.project_id,
                scene_number=idx + 1,
                scene_title=sc_data.get("scene_title", ""),
                slugline=sc_data.get("slugline", "INT. LOCATION - DAY"),
                int_ext=sc_data.get("int_ext", "INT."),
                location_text=sc_data.get("location_text", "LOCATION"),
                time_of_day=sc_data.get("time_of_day", "DAY"),
                act_label=sc_data.get("act_label", "Act 1"),
                sequence_label=sc_data.get("sequence_label", ""),
                description=sc_data.get("description", ""),
                notes=sc_data.get("notes", ""),
                status=sc_data.get("status", "Draft"),
                estimated_duration_sec=int(sc_data.get("estimated_duration_sec") or 60),
                tags=sc_data.get("tags", ""),
                beat_id=sc_data.get("beat_id"),
                location_id=sc_data.get("location_id"),
                sort_order=idx,
            )
            db.add(sc)
            db.flush()
            created_els = []
            for eidx, el in enumerate(sc_data.get("elements") or []):
                row = SceneElement(
                    scene_id=sc.id,
                    element_type=el.get("element_type", "action"),
                    content=el.get("content", ""),
                    extension=el.get("extension", ""),
                    dual_group=el.get("dual_group"),
                    character_id=el.get("character_id"),
                    sort_order=eidx,
                )
                db.add(row)
                created_els.append(row)
            _sync_scene_characters(db, snap.project_id, sc.id, created_els)

    log_activity(db, snap.project_id, "Screenplay", "snapshot_restored", f"Restored screenplay snapshot '{snap.label}'.")
    db.commit()
    return {"ok": True, "restored_snapshot_id": snap.id, "safety_snapshot_id": safety.id}


@router.delete("/screenplay/snapshots/{snapshot_id}")
def delete_screenplay_snapshot(snapshot_id: str, db: Session = Depends(get_db)):
    snap = db.query(ScreenplaySnapshot).filter(ScreenplaySnapshot.id == snapshot_id).first()
    if not snap:
        raise HTTPException(status_code=404, detail="Snapshot not found.")
    db.delete(snap)
    db.commit()
    return {"deleted": True}


@router.post("/screenplay/{project_id}/spawn-shot", response_model=ShotOut, status_code=201)
def spawn_shot_from_screenplay(
    project_id: str, payload: SpawnShotFromScriptRequest, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    sc = db.query(Scene).filter(Scene.id == payload.scene_id, Scene.project_id == project_id).first()
    if not sc:
        raise HTTPException(status_code=404, detail="Scene not found.")

    scene_shots_count = db.query(Shot).filter(Shot.project_id == project_id, Shot.scene_id == sc.id).count()
    total_count = db.query(Shot).filter(Shot.project_id == project_id).count()
    letter_idx = scene_shots_count % 26
    shot_num = f"{sc.scene_number}{chr(65 + letter_idx)}"
    clean_sel = payload.selected_text.strip()
    shot_title = (clean_sel[:64] + "...") if len(clean_sel) > 64 else clean_sel

    shot = Shot(
        project_id=project_id,
        scene_id=sc.id,
        shot_number=shot_num,
        scene_number_label=str(sc.scene_number),
        title=shot_title,
        shot_size=payload.shot_size,
        camera_movement=payload.camera_movement,
        lens_info=payload.lens_info,
        action=clean_sel,
        description=f"Spawned from Scene {sc.scene_number}: {sc.slugline}",
        location_name=sc.location_text,
        sort_order=total_count,
    )
    db.add(shot)
    log_activity(db, project_id, "Screenplay", "shot_spawned", f"Spawned Shot {shot_num} from Scene {sc.scene_number}.")
    db.commit()
    db.refresh(shot)
    return ShotOut.model_validate(shot)


@router.get("/projects/{project_id}/screenplay/print", response_class=HTMLResponse)
def print_ready_screenplay_html(
    project_id: str,
    scene_numbers: bool = Query(default=True),
    include_studio_cues: bool = Query(default=True),
    watermark: str = Query(default=""),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    html_doc = build_screenplay_print_html(
        db,
        proj,
        include_scene_numbers=scene_numbers,
        include_studio_cues=include_studio_cues,
        watermark=watermark,
    )
    return HTMLResponse(content=html_doc, media_type="text/html; charset=utf-8")


@router.get("/projects/{project_id}/screenplay/export")
def export_screenplay(
    project_id: str,
    format: str = Query(default="pdf", pattern="^(pdf|docx|fdx|fountain|txt|html)$"),
    scene_numbers: bool = Query(default=True),
    include_studio_cues: bool = Query(default=True),
    watermark: str = Query(default=""),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    safe_name = proj.slug
    if format == "fountain":
        content = build_screenplay_fountain(
            db, proj, include_scene_numbers=scene_numbers, include_studio_cues=include_studio_cues
        )
        return Response(
            content=content.encode("utf-8"),
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}_screenplay.fountain"'},
        )
    if format == "fdx":
        data = build_screenplay_fdx(
            db, proj, include_scene_numbers=scene_numbers, include_studio_cues=include_studio_cues
        )
        return Response(
            content=data,
            media_type="application/xml; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}_screenplay.fdx"'},
        )
    if format == "html":
        html_doc = build_screenplay_print_html(
            db,
            proj,
            include_scene_numbers=scene_numbers,
            include_studio_cues=include_studio_cues,
            watermark=watermark,
        )
        return HTMLResponse(content=html_doc, media_type="text/html; charset=utf-8")
    if format == "txt":
        content = build_screenplay_txt(
            db, proj, include_scene_numbers=scene_numbers, include_studio_cues=include_studio_cues
        )
        return Response(
            content=content.encode("utf-8"),
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}_screenplay.txt"'},
        )
    if format == "docx":
        data = build_screenplay_docx(
            db, proj, include_scene_numbers=scene_numbers, include_studio_cues=include_studio_cues
        )
        return Response(
            content=data,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}_screenplay.docx"'},
        )
    data = build_screenplay_pdf(
        db,
        proj,
        include_scene_numbers=scene_numbers,
        include_studio_cues=include_studio_cues,
        watermark=watermark,
    )
    return Response(
        content=data,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}_screenplay.pdf"'},
    )
