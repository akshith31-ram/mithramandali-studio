from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import re
from typing import Any, Literal, Optional
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.google_workspace import GoogleWorkspaceLink
from app.models.mind_studio import MindMapBoard
from app.models.planning import Act, Beat, Sequence
from app.models.screenplay import Scene, SceneCharacterLink, SceneElement
from app.models.story import (
    Character,
    CharacterRelationship,
    Idea,
    PlotColumn,
    PlotThread,
    SnowflakeStage,
    StoryFoundation,
    Storyline,
    WorldItem,
)
from app.routers.mindmaps import _default_starter_graph
from app.routers.planning import _convert_single_beat_to_scene, _ensure_threads_seeded
from app.routers.projects import get_project_or_404
from app.schemas.story import (
    IdeaOut,
    PlotBeatCreate,
    PlotBeatOut,
    PlotBeatsReorderPayload,
    PlotBeatUpdate,
    PlotColumnCreate,
    PlotColumnOut,
    PlotColumnUpdate,
    PlotMatrixOut,
    PlotThreadCreate,
    PlotThreadOut,
    PlotThreadUpdate,
)
from app.services.ai_service import gather_project_context, run_idea_ai_spark, run_story_lab_ai_assist
from app.services.google_workspace.docs_service import docs_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.sync_service import _find_link, _parse_metadata, _sha256, _upsert_link, serialize_link
from app.services.project_bootstrap import SNOWFLAKE_STAGE_TITLES, log_activity
from app.services.storage import delete_project_file_safely, save_uploaded_file

router = APIRouter(prefix="/api/story-lab", tags=["story-lab-v2"])

DEFAULT_PLOT_COLUMNS = [
    ("Hook", "Hook"),
    ("Inciting Incident", "Inciting Incident"),
    ("Turn 1", "Turn 1"),
    ("Midpoint", "Midpoint"),
    ("All Is Lost", "All Is Lost"),
    ("Climax", "Climax"),
    ("Resolution", "Resolution"),
]


class IdeaReorderItem(BaseModel):
    id: str
    status: str = "spark"
    sort_order: int = 0


class IdeasReorderPayload(BaseModel):
    moves: list[IdeaReorderItem]


class PromoteIdeaSnowflakePayload(BaseModel):
    idea_id: str
    step_number: int = Field(default=1, ge=1, le=10)


class PromoteIdeaMindMapPayload(BaseModel):
    idea_id: str
    board_id: Optional[str] = None


class PromoteIdeaFoundationPayload(BaseModel):
    idea_id: str
    target_field: Literal["core_idea", "premise", "logline", "synopsis"] = "premise"


class PromoteBeatToScenePayload(BaseModel):
    beat_id: str
    int_ext: str = ""
    time_of_day: str = "NIGHT"


class PromoteSnowflakeScenesPayload(BaseModel):
    stage_number: int = Field(default=8, ge=1, le=10)


class ExternalIdeaPayload(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    category: str = "Mind Studio"
    content: str = ""
    tags: str = ""
    source_board_id: str = ""
    source_node_id: str = ""


class CharacterGraphPosItem(BaseModel):
    character_id: str
    x: float
    y: float


class CharacterGraphPositionsPayload(BaseModel):
    positions: list[CharacterGraphPosItem]


class PlotColumnReorderPayload(BaseModel):
    column_ids: list[str]


class StoryLabAIAssistPayload(BaseModel):
    mode: Literal[
        "sharpen_logline",
        "expand_snowflake_step",
        "critique_snowflake_step",
        "expand_idea",
        "check_character_depth",
        "suggest_plot_beats",
    ]
    input_text: str = ""
    prior_context: str = ""
    step_title: str = ""


def _parse_json_list(raw: str) -> list[Any]:
    try:
        parsed = json.loads(raw or "[]")
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def _parse_json_dict(raw: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw or "{}")
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def _tiptap_has_mention_or_name(raw_json: str, plain_text: str, entity_id: str, entity_name: str) -> bool:
    if raw_json and raw_json not in ("{}", ""):
        try:
            tree = json.loads(raw_json)
            stack: list[Any] = [tree]
            while stack:
                node = stack.pop()
                if isinstance(node, dict):
                    if node.get("type") == "mention":
                        attrs = node.get("attrs") or {}
                        if attrs.get("id") == entity_id:
                            return True
                    for child in node.get("content") or []:
                        stack.append(child)
                    for value in node.values():
                        if isinstance(value, dict):
                            stack.append(value)
                elif isinstance(node, list):
                    stack.extend(node)
        except Exception:
            pass
    if entity_name and plain_text:
        pattern = re.compile(rf"(?<![\w]){re.escape(entity_name)}(?![\w])", re.IGNORECASE)
        return bool(pattern.search(plain_text))
    return False


def _btype_to_column_key(beat_type: str, act_title: str = "") -> str:
    mapping = {
        "hook": "Hook",
        "inciting": "Inciting Incident",
        "setup": "Turn 1",
        "midpoint": "Midpoint",
        "reversal": "All Is Lost",
        "climax": "Climax",
        "resolution": "Resolution",
    }
    bt = (beat_type or "beat").strip()
    if bt.lower() in mapping:
        return mapping[bt.lower()]
    if bt and bt.lower() != "beat":
        return bt
    at = (act_title or "").lower()
    if "act 2" in at:
        return "Midpoint"
    if "act 3" in at:
        return "Climax"
    return "Hook"


def _column_to_act_and_btype(db: Session, project_id: str, column_key: str) -> tuple[str, str]:
    acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    if not acts:
        for idx, (title, pct, color) in enumerate(
            (("Act 1", 25.0, "#8F171B"), ("Act 2", 50.0, "#D1A75A"), ("Act 3", 25.0, "#5A8FD1"))
        ):
            db.add(Act(project_id=project_id, title=title, target_pct=pct, color=color, sort_order=idx))
        db.flush()
        acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    ck = (column_key or "Hook").strip()
    low = ck.lower()
    act_id = acts[0].id
    if ("midpoint" in low or "all is lost" in low) and len(acts) >= 2:
        act_id = acts[1].id
    elif ("climax" in low or "resolution" in low) and len(acts) >= 3:
        act_id = acts[2].id
    rev_map = {
        "hook": "hook",
        "inciting incident": "inciting",
        "turn 1": "setup",
        "midpoint": "midpoint",
        "all is lost": "reversal",
        "climax": "climax",
        "resolution": "resolution",
    }
    return act_id, rev_map.get(low, ck[:40] or "beat")


def _beat_to_plot_beat_out(b: Beat, default_thread_id: str, act_map: dict[str, str]) -> PlotBeatOut:
    return PlotBeatOut(
        id=b.id,
        project_id=b.project_id,
        thread_id=b.thread_id or default_thread_id,
        column_key=_btype_to_column_key(b.beat_type, act_map.get(b.act_id, "")),
        sort_order=b.sort_order,
        title=b.title,
        summary=b.description,
        status=b.status,
        target_seconds=b.estimated_duration_sec,
        linked_scene_id=b.linked_scene_id,
        linked_character_ids_json=b.character_ids_json,
        linked_location_id=b.location_id,
        updated_at=b.updated_at,
    )


def _ensure_plot_matrix_seeded(db: Session, project_id: str) -> tuple[list[PlotColumn], list[PlotThread]]:
    cols = (
        db.query(PlotColumn)
        .filter(PlotColumn.project_id == project_id)
        .order_by(PlotColumn.sort_order, PlotColumn.created_at)
        .all()
    )
    if not cols:
        for idx, (key, title) in enumerate(DEFAULT_PLOT_COLUMNS):
            col = PlotColumn(project_id=project_id, column_key=key, title=title, sort_order=idx)
            db.add(col)
        db.flush()
        cols = (
            db.query(PlotColumn)
            .filter(PlotColumn.project_id == project_id)
            .order_by(PlotColumn.sort_order, PlotColumn.created_at)
            .all()
        )

    threads = (
        db.query(PlotThread)
        .filter(PlotThread.project_id == project_id)
        .order_by(PlotThread.sort_order, PlotThread.created_at)
        .all()
    )
    if not threads:
        legacy_lines = (
            db.query(Storyline)
            .filter(Storyline.project_id == project_id)
            .order_by(Storyline.created_at)
            .all()
        )
        if legacy_lines:
            for idx, ln in enumerate(legacy_lines):
                th = PlotThread(
                    project_id=project_id,
                    title=ln.title,
                    thread_type=ln.plot_type or "A-Plot",
                    color=ln.color or "#8F171B",
                    sort_order=idx,
                    character_id=ln.character_id,
                    notes=ln.summary or "",
                )
                db.add(th)
        else:
            db.add(PlotThread(project_id=project_id, title="A-Plot: Main Story", thread_type="A-Plot", color="#8F171B", sort_order=0))
            db.add(PlotThread(project_id=project_id, title="B-Plot: Relationship / Subplot", thread_type="B-Plot", color="#D1A75A", sort_order=1))
        db.flush()
        threads = (
            db.query(PlotThread)
            .filter(PlotThread.project_id == project_id)
            .order_by(PlotThread.sort_order, PlotThread.created_at)
            .all()
        )
    return cols, threads


# --- UNIFIED ENTITY FEED & BACKLINKS ---
@router.get("/{project_id}/entities")
def get_project_entities(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    chars = (
        db.query(Character)
        .filter(Character.project_id == project_id)
        .order_by(Character.sort_order, Character.name)
        .all()
    )
    world_items = (
        db.query(WorldItem)
        .filter(WorldItem.project_id == project_id)
        .order_by(WorldItem.name)
        .all()
    )
    ideas = (
        db.query(Idea)
        .filter(Idea.project_id == project_id)
        .order_by(Idea.sort_order, Idea.updated_at.desc())
        .all()
    )
    acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    act_map = {a.id: a.title for a in acts}
    beats = (
        db.query(Beat)
        .filter(Beat.project_id == project_id)
        .order_by(Beat.sort_order, Beat.created_at)
        .all()
    )
    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )

    locations = [w for w in world_items if w.item_type.lower() == "location"]
    return {
        "characters": [
            {
                "id": c.id,
                "name": c.name,
                "role": c.role,
                "archetype": c.archetype,
                "want": c.want,
                "dialogue_style": c.dialogue_style,
                "color": c.color,
                "reference_image_path": c.reference_image_path,
            }
            for c in chars
        ],
        "locations": [
            {
                "id": loc.id,
                "name": loc.name,
                "item_type": loc.item_type,
                "summary": loc.summary or loc.description[:140],
                "time_period": loc.time_period,
                "description": loc.description,
            }
            for loc in locations
        ],
        "world_entries": [
            {
                "id": w.id,
                "name": w.name,
                "item_type": w.item_type,
                "summary": w.summary or w.description[:140],
                "tags_json": w.tags_json,
                "description": w.description,
            }
            for w in world_items
        ],
        "ideas": [
            {
                "id": i.id,
                "title": i.title,
                "category": i.category,
                "status": i.status,
                "tags": i.tags,
            }
            for i in ideas
        ],
        "beats": [
            {
                "id": b.id,
                "title": b.title,
                "column_key": _btype_to_column_key(b.beat_type, act_map.get(b.act_id, "")),
                "thread_id": b.thread_id,
                "linked_scene_id": b.linked_scene_id,
            }
            for b in beats
        ],
        "scenes": [
            {
                "id": s.id,
                "scene_number": s.scene_number,
                "slugline": s.slugline,
                "status": s.status,
            }
            for s in scenes
        ],
    }


@router.get("/{project_id}/backlinks")
def get_entity_backlinks(
    project_id: str,
    entity_type: str = Query(..., pattern="^(character|world|location|prop|rule|lore)$"),
    entity_id: str = Query(...),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    entity_name = ""
    if entity_type == "character":
        char = db.query(Character).filter(Character.project_id == project_id, Character.id == entity_id).first()
        if not char:
            raise HTTPException(status_code=404, detail="Character not found.")
        entity_name = char.name
    else:
        item = db.query(WorldItem).filter(WorldItem.project_id == project_id, WorldItem.id == entity_id).first()
        if not item:
            raise HTTPException(status_code=404, detail="World entry not found.")
        entity_name = item.name

    items: list[dict[str, Any]] = []
    counts = {"foundation": 0, "snowflake": 0, "characters": 0, "world": 0, "beats": 0, "scenes": 0}

    found = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    if found:
        combined_found = " ".join([
            found.logline, found.premise, found.core_idea, found.theme, found.stakes,
            found.beginning, found.middle, found.ending, found.ending_vision, found.synopsis,
        ])
        if _tiptap_has_mention_or_name(found.rich_json, combined_found, entity_id, entity_name):
            counts["foundation"] += 1
            items.append({
                "source_type": "foundation",
                "source_id": found.id,
                "title": "Story Foundation",
                "excerpt": (found.logline or found.premise or found.core_idea)[:140],
                "tab": "foundation",
            })

    stages = db.query(SnowflakeStage).filter(SnowflakeStage.project_id == project_id).order_by(SnowflakeStage.stage_number).all()
    for st in stages:
        if _tiptap_has_mention_or_name(st.content_json, f"{st.content} {st.notes}", entity_id, entity_name):
            counts["snowflake"] += 1
            items.append({
                "source_type": "snowflake",
                "source_id": st.id,
                "title": f"Step {st.stage_number}: {st.title}",
                "excerpt": st.content[:140],
                "tab": "snowflake",
            })

    chars = db.query(Character).filter(Character.project_id == project_id).all()
    for c in chars:
        if entity_type == "character" and c.id == entity_id:
            continue
        if _tiptap_has_mention_or_name(c.bio_tiptap_json, f"{c.relationships_summary} {c.notes} {c.backstory}", entity_id, entity_name):
            counts["characters"] += 1
            items.append({
                "source_type": "character",
                "source_id": c.id,
                "title": f"Character: {c.name}",
                "excerpt": (c.role or c.notes or c.backstory)[:140],
                "tab": "characters",
            })

    world_entries = db.query(WorldItem).filter(WorldItem.project_id == project_id).all()
    for w in world_entries:
        if entity_type != "character" and w.id == entity_id:
            continue
        if _tiptap_has_mention_or_name(w.content_tiptap_json, f"{w.summary} {w.description} {w.notes} {w.world_rules}", entity_id, entity_name):
            counts["world"] += 1
            items.append({
                "source_type": "world",
                "source_id": w.id,
                "title": f"{w.item_type}: {w.name}",
                "excerpt": (w.summary or w.description)[:140],
                "tab": "world",
            })

    acts_by_id = {a.id: a.title for a in db.query(Act).filter(Act.project_id == project_id).all()}
    beats = db.query(Beat).filter(Beat.project_id == project_id).all()
    for b in beats:
        char_ids = _parse_json_list(b.character_ids_json)
        hit = False
        if entity_type == "character" and entity_id in char_ids:
            hit = True
        elif entity_type != "character" and b.location_id == entity_id:
            hit = True
        elif _tiptap_has_mention_or_name("", f"{b.title} {b.description} {b.characters_involved}", entity_id, entity_name):
            hit = True
        if hit:
            counts["beats"] += 1
            col_lbl = _btype_to_column_key(b.beat_type, acts_by_id.get(b.act_id, ""))
            items.append({
                "source_type": "beat",
                "source_id": b.id,
                "title": f"Beat [{col_lbl}]: {b.title}",
                "excerpt": b.description[:140],
                "tab": "storylines",
            })

    scenes = db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.scene_number).all()
    for sc in scenes:
        el_texts = " ".join(el.content for el in sc.elements)
        hit = False
        if entity_type == "character":
            if any(el.character_id == entity_id for el in sc.elements):
                hit = True
            else:
                char_link = db.query(SceneCharacterLink).filter(
                    SceneCharacterLink.scene_id == sc.id,
                    SceneCharacterLink.character_id == entity_id,
                ).first()
                if char_link:
                    hit = True
        elif sc.location_id == entity_id:
            hit = True
        if not hit:
            hit = _tiptap_has_mention_or_name("", f"{sc.slugline} {sc.description} {el_texts}", entity_id, entity_name)
        if hit:
            counts["scenes"] += 1
            items.append({
                "source_type": "scene",
                "source_id": sc.id,
                "title": f"Scene {sc.scene_number}: {sc.slugline}",
                "excerpt": (sc.description or el_texts)[:140],
                "tab": "screenplay",
            })

    return {
        "entity_type": entity_type,
        "entity_id": entity_id,
        "entity_name": entity_name,
        "total_count": len(items),
        "counts": counts,
        "items": items,
    }


class IdeaPromoteUnifiedPayload(BaseModel):
    target: Literal["foundation", "snowflake", "beat_board", "screenplay_scene", "mind_map"]
    step_number: int = Field(default=1, ge=1, le=10)
    target_field: Literal["core_idea", "premise", "logline", "synopsis"] = "premise"


class IdeaAISparkPayload(BaseModel):
    mode: Literal["twist_it", "tenglish_dialogue_variants", "visual_metaphor", "auto_tag"]


# --- STORY LAB TAB COUNTS & IDEA VAULT ENHANCED ENDPOINTS ---
@router.get("/{project_id}/tab-counts")
def get_story_lab_tab_counts(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    ideas_count = db.query(Idea).filter(Idea.project_id == project_id).count()
    found = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    foundation_filled = 0
    if found:
        foundation_filled = sum(
            1
            for f in (found.logline, found.premise, found.core_idea, found.theme, found.stakes, found.synopsis)
            if (f or "").strip()
        )
    snowflake_done = db.query(SnowflakeStage).filter(
        SnowflakeStage.project_id == project_id,
        (SnowflakeStage.is_completed == True) | (SnowflakeStage.content != ""),  # noqa: E712
    ).count()
    chars_count = db.query(Character).filter(Character.project_id == project_id).count()
    rels_count = db.query(CharacterRelationship).filter(CharacterRelationship.project_id == project_id).count()
    world_count = db.query(WorldItem).filter(WorldItem.project_id == project_id).count()
    beats_count = db.query(Beat).filter(Beat.project_id == project_id).count()
    storylines_count = db.query(Storyline).filter(Storyline.project_id == project_id).count()
    return {
        "ideas": ideas_count,
        "foundation": foundation_filled,
        "snowflake": snowflake_done,
        "characters": chars_count,
        "relationships": rels_count,
        "world": world_count,
        "storylines": max(beats_count, storylines_count),
    }


@router.get("/{project_id}/ideas", response_model=list[IdeaOut])
def list_project_ideas(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rows = (
        db.query(Idea)
        .filter((Idea.project_id == project_id) | (Idea.project_id.is_(None)))
        .order_by(Idea.is_pinned.desc(), Idea.is_favorite.desc(), Idea.sort_order.asc(), Idea.updated_at.desc())
        .all()
    )
    return [IdeaOut.model_validate(i) for i in rows]


@router.get("/{project_id}/ideas/tags")
def list_project_idea_tags(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rows = db.query(Idea).filter((Idea.project_id == project_id) | (Idea.project_id.is_(None))).all()
    counts: dict[str, int] = {}
    for row in rows:
        tag_set: set[str] = set()
        for t in _parse_json_list(row.tags_json):
            clean = str(t).strip().lstrip("#")
            if clean:
                tag_set.add(clean)
        for t in (row.tags or "").split(","):
            clean = t.strip().lstrip("#")
            if clean:
                tag_set.add(clean)
        for t in tag_set:
            counts[t] = counts.get(t, 0) + 1
    ranked = [{"tag": k, "count": v} for k, v in sorted(counts.items(), key=lambda x: (-x[1], x[0].lower()))]
    return {"tags": ranked}


@router.post("/{project_id}/ideas/{idea_id}/attachments", response_model=IdeaOut)
async def upload_idea_attachment(
    project_id: str,
    idea_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    idea = db.query(Idea).filter(Idea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")

    orig_name = file.filename or "attachment"
    ext = Path(orig_name).suffix.lower()
    mime = (file.content_type or "").lower()

    image_exts = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
    audio_exts = {".webm", ".ogg", ".mp3", ".wav", ".m4a"}
    image_mimes = {"image/png", "image/jpeg", "image/webp", "image/gif"}
    audio_mimes = {"audio/webm", "audio/ogg", "audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/mp4", "audio/x-m4a", "video/webm"}

    if ext in image_exts or (not ext and mime in image_mimes):
        if mime and mime not in image_mimes:
            raise HTTPException(status_code=400, detail=f"Unsupported image MIME type '{mime}'.")
        kind = "image"
        subfolder = "assets"
        max_bytes = 5 * 1024 * 1024
        allowed_exts = image_exts
    elif ext in audio_exts or (not ext and mime in audio_mimes):
        if mime and mime not in audio_mimes:
            raise HTTPException(status_code=400, detail=f"Unsupported audio MIME type '{mime}'.")
        kind = "audio"
        subfolder = "audio"
        max_bytes = 15 * 1024 * 1024
        allowed_exts = audio_exts
    else:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported attachment type '{ext or mime or 'unknown'}'. Allowed: png/jpg/webp/gif or webm/ogg/mp3/wav/m4a.",
        )

    raw_bytes = await file.read()
    if len(raw_bytes) > max_bytes:
        limit_mb = max_bytes // (1024 * 1024)
        raise HTTPException(status_code=413, detail=f"Attachment exceeds {limit_mb} MB limit.")
    await file.seek(0)

    rel_path, clean_name, size_bytes, final_mime = await save_uploaded_file(
        proj.slug, subfolder, file, allowed_exts=allowed_exts
    )
    attachments = _parse_json_list(idea.attachments_json)
    attachments.append({
        "id": uuid.uuid4().hex[:10],
        "kind": kind,
        "rel_path": rel_path,
        "filename": clean_name,
        "mime": final_mime,
        "bytes": size_bytes,
        "created_at": datetime.now(timezone.utc).isoformat(),
    })
    idea.attachments_json = json.dumps(attachments)
    log_activity(db, project_id, "Story Lab", "idea_attachment_added", f"Attached {kind} to idea '{idea.title}'.", "idea", idea.id)
    db.commit()
    db.refresh(idea)
    return IdeaOut.model_validate(idea)


@router.delete("/{project_id}/ideas/{idea_id}/attachments/{attachment_id}", response_model=IdeaOut)
def delete_idea_attachment(
    project_id: str,
    idea_id: str,
    attachment_id: str,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    idea = db.query(Idea).filter(Idea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")
    attachments = _parse_json_list(idea.attachments_json)
    remaining: list[Any] = []
    removed_path = ""
    for item in attachments:
        if isinstance(item, dict) and item.get("id") == attachment_id:
            removed_path = str(item.get("rel_path") or "")
        else:
            remaining.append(item)
    if removed_path:
        delete_project_file_safely(proj.slug, removed_path)
    idea.attachments_json = json.dumps(remaining)
    db.commit()
    db.refresh(idea)
    return IdeaOut.model_validate(idea)


@router.post("/{project_id}/ideas/{idea_id}/promote")
def promote_idea_unified(
    project_id: str,
    idea_id: str,
    payload: IdeaPromoteUnifiedPayload,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    idea = db.query(Idea).filter(Idea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")

    created_id = ""
    label = ""
    now_iso = datetime.now(timezone.utc).isoformat()
    addition = f"{idea.title}: {idea.content}".strip(": ") if idea.content.strip() else idea.title

    if payload.target == "foundation":
        found = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
        if not found:
            found = StoryFoundation(project_id=project_id)
            db.add(found)
            db.flush()
        existing = getattr(found, payload.target_field, "") or ""
        setattr(found, payload.target_field, f"{existing.rstrip()}\n\n{addition}".strip() if existing.strip() else addition)
        created_id = found.id
        label = f"Foundation ({payload.target_field})"
    elif payload.target == "snowflake":
        stage = (
            db.query(SnowflakeStage)
            .filter(SnowflakeStage.project_id == project_id, SnowflakeStage.stage_number == payload.step_number)
            .first()
        )
        if not stage:
            default_title = dict(SNOWFLAKE_STAGE_TITLES).get(payload.step_number, f"Step {payload.step_number}")
            stage = SnowflakeStage(project_id=project_id, stage_number=payload.step_number, title=default_title)
            db.add(stage)
            db.flush()
        stage.content = f"{stage.content.rstrip()}\n\n{addition}".strip() if stage.content.strip() else addition
        if stage.status == "not_started":
            stage.status = "draft"
        created_id = stage.id
        label = f"Snowflake Step {payload.step_number}"
    elif payload.target == "beat_board":
        act = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).first()
        if not act:
            act = Act(project_id=project_id, title="Act 1", sort_order=0)
            db.add(act)
            db.flush()
        beat_count = db.query(Beat).filter(Beat.project_id == project_id).count()
        beat = Beat(
            project_id=project_id,
            act_id=act.id,
            title=idea.title[:200],
            description=idea.content,
            story_purpose=idea.category,
            status="Idea",
            color="#D1A75A",
            tags=idea.tags,
            sort_order=beat_count,
        )
        db.add(beat)
        db.flush()
        created_id = beat.id
        label = f"Beat Board ({act.title})"
    elif payload.target == "screenplay_scene":
        sc_count = db.query(Scene).filter(Scene.project_id == project_id).count()
        sc_num = sc_count + 1
        loc_upper = re.sub(r"[^A-Za-z0-9 ]+", "", idea.title).strip().upper()[:55] or "LOCATION"
        slugline = f"INT. {loc_upper} - NIGHT"
        sc = Scene(
            project_id=project_id,
            scene_number=sc_num,
            slugline=slugline,
            int_ext="INT.",
            location_text=loc_upper,
            time_of_day="NIGHT",
            act_label="Act 1",
            description=idea.content or idea.title,
            sort_order=sc_count,
        )
        db.add(sc)
        db.flush()
        db.add(SceneElement(scene_id=sc.id, element_type="scene_heading", content=slugline, sort_order=0))
        db.add(SceneElement(scene_id=sc.id, element_type="action", content=idea.content or idea.title, sort_order=1))
        created_id = sc.id
        label = f"Screenplay Sc {sc_num}"
    elif payload.target == "mind_map":
        board = db.query(MindMapBoard).filter(MindMapBoard.project_id == project_id).order_by(MindMapBoard.updated_at.desc()).first()
        if not board:
            board = MindMapBoard(
                project_id=project_id,
                title=f"{proj.title} — Mind Studio",
                graph_json=_default_starter_graph(proj.title),
                whiteboard_json="{}",
            )
            db.add(board)
            db.flush()
        graph = _parse_json_dict(board.graph_json)
        nodes = list(graph.get("nodes") or [])
        edges = list(graph.get("edges") or [])
        node_id = f"idea-{uuid.uuid4().hex[:8]}"
        root_node = next((n for n in nodes if n.get("data", {}).get("isRoot")), nodes[0] if nodes else None)
        nodes.append({
            "id": node_id,
            "type": "ideaNode",
            "position": {"x": 420 + (len(nodes) // 6) * 260, "y": 90 + (len(nodes) % 6) * 110},
            "data": {
                "label": idea.title,
                "category": idea.category or "Main idea",
                "color": "#D1A75A",
                "branchColor": "#D1A75A",
                "notes": idea.content or "",
                "tags": [t.strip() for t in (idea.tags or "").split(",") if t.strip()],
            },
        })
        if root_node:
            edges.append({"id": f"e-{root_node['id']}-{node_id}", "source": root_node["id"], "target": node_id, "type": "default"})
        graph["nodes"] = nodes
        graph["edges"] = edges
        board.graph_json = json.dumps(graph)
        created_id = node_id
        label = f"Mind Studio ({board.title})"

    targets_list = _parse_json_list(idea.promoted_targets_json)
    promo_entry = {"target": payload.target, "id": created_id, "label": label, "created_at": now_iso}
    targets_list.append(promo_entry)
    idea.promoted_targets_json = json.dumps(targets_list)
    idea.status = "promoted"
    log_activity(db, project_id, "Story Lab", "idea_promoted", f"Promoted spark '{idea.title}' -> {label}.", "idea", idea.id)
    db.commit()
    db.refresh(idea)
    return {"ok": True, "idea": IdeaOut.model_validate(idea), "promoted_target": promo_entry}


@router.post("/{project_id}/ideas/{idea_id}/ai-spark")
async def idea_ai_spark(
    project_id: str,
    idea_id: str,
    payload: IdeaAISparkPayload,
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    idea = db.query(Idea).filter(Idea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")
    project_context, _ = gather_project_context(db, project_id)
    return await run_idea_ai_spark(
        mode=payload.mode,
        project_context=project_context,
        idea_title=idea.title,
        idea_content=idea.content,
        idea_category=idea.category,
        language_tag=idea.language_tag,
    )


# --- IDEA VAULT KANBAN REORDER & EXTERNAL CAPTURE ---
@router.post("/{project_id}/ideas/reorder")
def reorder_ideas(project_id: str, payload: IdeasReorderPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    updated = 0
    for move_item in payload.moves:
        idea = db.query(Idea).filter(Idea.id == move_item.id).first()
        if idea:
            idea.status = move_item.status
            idea.sort_order = move_item.sort_order
            updated += 1
    db.commit()
    return {"updated": updated}


@router.post("/{project_id}/ideas/from-external", status_code=201)
def capture_idea_from_external(project_id: str, payload: ExternalIdeaPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    tags_list = [t.strip() for t in payload.tags.split(",") if t.strip()]
    count = db.query(Idea).filter(Idea.project_id == project_id).count()
    meta = {}
    if payload.source_board_id:
        meta["source_board_id"] = payload.source_board_id
    if payload.source_node_id:
        meta["source_node_id"] = payload.source_node_id
    idea = Idea(
        project_id=project_id,
        title=payload.title.strip(),
        category=payload.category,
        content=payload.content,
        tags=payload.tags,
        tags_json=json.dumps(tags_list),
        status="spark",
        sort_order=count,
        promoted_target_json=json.dumps({"origin": meta} if meta else {}),
    )
    db.add(idea)
    log_activity(db, project_id, "Story Lab", "idea_from_external", f"Saved external idea '{idea.title}' to Idea Vault.")
    db.commit()
    db.refresh(idea)
    return {
        "id": idea.id,
        "title": idea.title,
        "status": idea.status,
        "category": idea.category,
        "message": f"Saved '{idea.title}' into Story Lab Idea Vault.",
    }


# --- CROSS-APP PROMOTION BRIDGES ---
@router.post("/{project_id}/promote/idea-to-snowflake")
def promote_idea_to_snowflake(project_id: str, payload: PromoteIdeaSnowflakePayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    idea = db.query(Idea).filter(Idea.id == payload.idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")

    stage = (
        db.query(SnowflakeStage)
        .filter(SnowflakeStage.project_id == project_id, SnowflakeStage.stage_number == payload.step_number)
        .first()
    )
    if not stage:
        default_title = dict(SNOWFLAKE_STAGE_TITLES).get(payload.step_number, f"Step {payload.step_number}")
        stage = SnowflakeStage(project_id=project_id, stage_number=payload.step_number, title=default_title)
        db.add(stage)

    addition = f"{idea.title}: {idea.content}".strip(": ") if idea.content.strip() else idea.title
    stage.content = f"{stage.content.rstrip()}\n\n{addition}".strip() if stage.content.strip() else addition
    if stage.status == "not_started":
        stage.status = "draft"

    target_meta = _parse_json_dict(idea.promoted_target_json)
    target_meta["snowflake_step"] = payload.step_number
    idea.promoted_target_json = json.dumps(target_meta)
    idea.status = "promoted"
    log_activity(db, project_id, "Story Lab", "idea_promoted_snowflake", f"Promoted '{idea.title}' to Snowflake Step {payload.step_number}.")
    db.commit()
    return {"ok": True, "idea_id": idea.id, "step_number": payload.step_number, "step_title": stage.title}


@router.post("/{project_id}/promote/idea-to-foundation")
def promote_idea_to_foundation(project_id: str, payload: PromoteIdeaFoundationPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    idea = db.query(Idea).filter(Idea.id == payload.idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")
    found = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    if not found:
        found = StoryFoundation(project_id=project_id)
        db.add(found)
    text_val = idea.content.strip() or idea.title.strip()
    existing = getattr(found, payload.target_field, "") or ""
    setattr(found, payload.target_field, f"{existing.rstrip()}\n\n{text_val}".strip() if existing.strip() else text_val)

    target_meta = _parse_json_dict(idea.promoted_target_json)
    target_meta["foundation_field"] = payload.target_field
    idea.promoted_target_json = json.dumps(target_meta)
    idea.status = "promoted"
    db.commit()
    return {"ok": True, "idea_id": idea.id, "target_field": payload.target_field}


@router.post("/{project_id}/promote/idea-to-mindmap")
def promote_idea_to_mindmap(project_id: str, payload: PromoteIdeaMindMapPayload, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    idea = db.query(Idea).filter(Idea.id == payload.idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")

    board: Optional[MindMapBoard] = None
    if payload.board_id:
        board = db.query(MindMapBoard).filter(MindMapBoard.id == payload.board_id, MindMapBoard.project_id == project_id).first()
    if not board:
        board = db.query(MindMapBoard).filter(MindMapBoard.project_id == project_id).order_by(MindMapBoard.updated_at.desc()).first()
    if not board:
        board = MindMapBoard(
            project_id=project_id,
            title=f"{proj.title} — Mind Studio",
            graph_json=_default_starter_graph(proj.title),
            whiteboard_json="{}",
        )
        db.add(board)
        db.flush()

    try:
        graph = json.loads(board.graph_json or "{}")
    except Exception:
        graph = {}
    nodes = list(graph.get("nodes") or [])
    edges = list(graph.get("edges") or [])

    node_id = f"idea-{uuid.uuid4().hex[:8]}"
    root_node = next((n for n in nodes if n.get("data", {}).get("isRoot")), nodes[0] if nodes else None)
    offset_y = 90 + (len(nodes) % 6) * 110
    new_node = {
        "id": node_id,
        "type": "ideaNode",
        "position": {"x": 420 + (len(nodes) // 6) * 260, "y": offset_y},
        "data": {
            "label": idea.title,
            "category": idea.category or "Main idea",
            "color": "#D1A75A",
            "branchColor": "#D1A75A",
            "notes": idea.content or "",
            "tags": [t.strip() for t in idea.tags.split(",") if t.strip()],
        },
    }
    nodes.append(new_node)
    if root_node:
        edges.append({
            "id": f"e-{root_node['id']}-{node_id}",
            "source": root_node["id"],
            "target": node_id,
            "type": "default",
        })
    graph["nodes"] = nodes
    graph["edges"] = edges
    board.graph_json = json.dumps(graph)

    target_meta = _parse_json_dict(idea.promoted_target_json)
    target_meta["mindmap_board_id"] = board.id
    target_meta["mindmap_node_id"] = node_id
    idea.promoted_target_json = json.dumps(target_meta)
    idea.status = "promoted"
    log_activity(db, project_id, "Story Lab", "idea_promoted_mindmap", f"Sent idea '{idea.title}' to Mind Studio board '{board.title}'.")
    db.commit()
    return {"ok": True, "board_id": board.id, "board_title": board.title, "node_id": node_id}


@router.post("/{project_id}/promote/beat-to-scene")
def promote_beat_to_scene(project_id: str, payload: PromoteBeatToScenePayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    beat = db.query(Beat).filter(Beat.id == payload.beat_id, Beat.project_id == project_id).first()
    if not beat:
        raise HTTPException(status_code=404, detail="Beat not found.")

    if payload.int_ext.strip():
        beat.int_ext = payload.int_ext.strip().upper()[:20]
    if payload.time_of_day.strip():
        beat.time_of_day = payload.time_of_day.strip().upper()[:40]

    scene, already_linked = _convert_single_beat_to_scene(db, beat)
    if not already_linked:
        log_activity(db, project_id, "Story Lab", "beat_to_scene", f"Converted Beat '{beat.title}' into Scene {scene.scene_number}: {scene.slugline}.")
        db.commit()
    return {
        "scene_id": scene.id,
        "scene_number": scene.scene_number,
        "slugline": scene.slugline,
        "already_linked": already_linked,
    }


@router.post("/{project_id}/promote/snowflake-to-screenplay")
def push_snowflake_scenes_to_screenplay(project_id: str, payload: PromoteSnowflakeScenesPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    stage = (
        db.query(SnowflakeStage)
        .filter(SnowflakeStage.project_id == project_id, SnowflakeStage.stage_number == payload.stage_number)
        .first()
    )
    if not stage or not stage.content.strip():
        raise HTTPException(status_code=400, detail=f"Snowflake Step {payload.stage_number} is empty.")

    lines = [ln.strip("-*0123456789. \t") for ln in stage.content.splitlines() if ln.strip()]
    existing_scenes = db.query(Scene).filter(Scene.project_id == project_id).all()
    existing_slugs = {s.slugline.upper() for s in existing_scenes}
    next_num = len(existing_scenes) + 1
    created: list[dict[str, Any]] = []

    for line in lines[:25]:
        upper = line.upper()
        if upper.startswith(("INT.", "EXT.", "INT./EXT.")):
            slugline = upper[:200]
            action_txt = line
        else:
            slugline = f"INT. {upper[:75]} - DAY"
            action_txt = line
        if slugline in existing_slugs:
            continue
        existing_slugs.add(slugline)
        scene = Scene(
            project_id=project_id,
            scene_number=next_num,
            slugline=slugline,
            int_ext="EXT." if slugline.startswith("EXT.") else "INT.",
            location_text=slugline[:120],
            time_of_day="DAY",
            act_label="Act 1",
            description=action_txt,
            sort_order=next_num - 1,
        )
        db.add(scene)
        db.flush()
        db.add(SceneElement(scene_id=scene.id, element_type="scene_heading", content=slugline, sort_order=0))
        db.add(SceneElement(scene_id=scene.id, element_type="action", content=action_txt, sort_order=1))
        created.append({"scene_id": scene.id, "scene_number": next_num, "slugline": slugline})
        next_num += 1

    if created:
        log_activity(db, project_id, "Story Lab", "snowflake_to_screenplay", f"Pushed {len(created)} scenes from Snowflake Step {payload.stage_number}.")
        db.commit()
    return {"created_count": len(created), "scenes": created}


# --- CHARACTER GRAPH POSITIONS ---
@router.post("/{project_id}/characters/graph-positions")
def save_character_graph_positions(project_id: str, payload: CharacterGraphPositionsPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    updated = 0
    for pos in payload.positions:
        char = db.query(Character).filter(Character.project_id == project_id, Character.id == pos.character_id).first()
        if char:
            char.graph_x = pos.x
            char.graph_y = pos.y
            updated += 1
    db.commit()
    return {"updated": updated}


# --- PLOT MATRIX (COLUMNS, THREADS, BEATS -> UNIFIED WITH BEAT BOARD) ---
@router.get("/{project_id}/plot-matrix", response_model=PlotMatrixOut)
def get_plot_matrix(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    cols, threads = _ensure_plot_matrix_seeded(db, project_id)
    db.commit()
    default_tid = threads[0].id if threads else ""
    acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    act_map = {a.id: a.title for a in acts}
    beats = (
        db.query(Beat)
        .filter(Beat.project_id == project_id)
        .order_by(Beat.sort_order, Beat.created_at)
        .all()
    )
    return PlotMatrixOut(
        columns=[PlotColumnOut.model_validate(c) for c in cols],
        threads=[PlotThreadOut.model_validate(t) for t in threads],
        beats=[_beat_to_plot_beat_out(b, default_tid, act_map) for b in beats],
    )


@router.post("/{project_id}/plot-columns", response_model=PlotColumnOut, status_code=201)
def create_plot_column(project_id: str, payload: PlotColumnCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    cols, _ = _ensure_plot_matrix_seeded(db, project_id)
    key = payload.column_key.strip() or payload.title.strip()
    col = PlotColumn(
        project_id=project_id,
        column_key=key,
        title=payload.title.strip(),
        sort_order=payload.sort_order or len(cols),
    )
    db.add(col)
    db.commit()
    db.refresh(col)
    return PlotColumnOut.model_validate(col)


@router.patch("/plot-columns/{col_id}", response_model=PlotColumnOut)
def update_plot_column(col_id: str, payload: PlotColumnUpdate, db: Session = Depends(get_db)):
    col = db.query(PlotColumn).filter(PlotColumn.id == col_id).first()
    if not col:
        raise HTTPException(status_code=404, detail="Plot column not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(col, k, v)
    db.commit()
    db.refresh(col)
    return PlotColumnOut.model_validate(col)


@router.delete("/plot-columns/{col_id}")
def delete_plot_column(col_id: str, db: Session = Depends(get_db)):
    col = db.query(PlotColumn).filter(PlotColumn.id == col_id).first()
    if not col:
        raise HTTPException(status_code=404, detail="Plot column not found.")
    db.delete(col)
    db.commit()
    return {"deleted": True}


@router.post("/{project_id}/plot-columns/reorder")
def reorder_plot_columns(project_id: str, payload: PlotColumnReorderPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    for idx, cid in enumerate(payload.column_ids):
        col = db.query(PlotColumn).filter(PlotColumn.id == cid, PlotColumn.project_id == project_id).first()
        if col:
            col.sort_order = idx
    db.commit()
    return {"ok": True}


@router.post("/{project_id}/plot-threads", response_model=PlotThreadOut, status_code=201)
def create_plot_thread(project_id: str, payload: PlotThreadCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    _, threads = _ensure_plot_matrix_seeded(db, project_id)
    th = PlotThread(
        project_id=project_id,
        title=payload.title.strip(),
        thread_type=payload.thread_type,
        color=payload.color,
        sort_order=payload.sort_order or len(threads),
        character_id=payload.character_id,
        notes=payload.notes,
    )
    db.add(th)
    db.commit()
    db.refresh(th)
    return PlotThreadOut.model_validate(th)


@router.patch("/plot-threads/{thread_id}", response_model=PlotThreadOut)
def update_plot_thread(thread_id: str, payload: PlotThreadUpdate, db: Session = Depends(get_db)):
    th = db.query(PlotThread).filter(PlotThread.id == thread_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Plot thread not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(th, k, v)
    db.commit()
    db.refresh(th)
    return PlotThreadOut.model_validate(th)


@router.delete("/plot-threads/{thread_id}")
def delete_plot_thread(thread_id: str, db: Session = Depends(get_db)):
    th = db.query(PlotThread).filter(PlotThread.id == thread_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Plot thread not found.")
    db.delete(th)
    db.commit()
    return {"deleted": True}


@router.post("/{project_id}/plot-beats", response_model=PlotBeatOut, status_code=201)
def create_plot_beat(project_id: str, payload: PlotBeatCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    th = db.query(PlotThread).filter(PlotThread.id == payload.thread_id, PlotThread.project_id == project_id).first()
    if not th:
        raise HTTPException(status_code=404, detail="Plot thread not found.")
    act_id, beat_type = _column_to_act_and_btype(db, project_id, payload.column_key)
    existing = db.query(Beat).filter(Beat.project_id == project_id, Beat.act_id == act_id).count()
    beat = Beat(
        project_id=project_id,
        act_id=act_id,
        thread_id=payload.thread_id,
        beat_type=beat_type,
        title=payload.title,
        description=payload.summary,
        status=payload.status or "Planned",
        estimated_duration_sec=max(5, int(payload.target_seconds or 45)),
        linked_scene_id=payload.linked_scene_id,
        character_ids_json=payload.linked_character_ids_json or "[]",
        location_id=payload.linked_location_id,
        color=th.color or "#D1A75A",
        sort_order=payload.sort_order if payload.sort_order else existing,
    )
    db.add(beat)
    log_activity(db, project_id, "Story Lab", "plot_beat_added", f"Added beat '{beat.title}'.", "beat", beat.id)
    db.commit()
    db.refresh(beat)
    act_map = {a.id: a.title for a in db.query(Act).filter(Act.project_id == project_id).all()}
    return _beat_to_plot_beat_out(beat, payload.thread_id, act_map)


@router.patch("/plot-beats/{beat_id}", response_model=PlotBeatOut)
def update_plot_beat(beat_id: str, payload: PlotBeatUpdate, db: Session = Depends(get_db)):
    beat = db.query(Beat).filter(Beat.id == beat_id).first()
    if not beat:
        raise HTTPException(status_code=404, detail="Plot beat not found.")
    updates = payload.model_dump(exclude_unset=True)
    if "summary" in updates:
        beat.description = updates.pop("summary")
    if "target_seconds" in updates and updates["target_seconds"] is not None:
        beat.estimated_duration_sec = max(5, int(updates.pop("target_seconds")))
    if "linked_character_ids_json" in updates:
        beat.character_ids_json = updates.pop("linked_character_ids_json")
    if "linked_location_id" in updates:
        beat.location_id = updates.pop("linked_location_id")
    if "column_key" in updates:
        ck = updates.pop("column_key")
        act_id, btype = _column_to_act_and_btype(db, beat.project_id, ck)
        beat.act_id = act_id
        beat.beat_type = btype
    for k, v in updates.items():
        setattr(beat, k, v)
    db.commit()
    db.refresh(beat)
    threads = _ensure_threads_seeded(db, beat.project_id)
    default_tid = threads[0].id if threads else ""
    act_map = {a.id: a.title for a in db.query(Act).filter(Act.project_id == beat.project_id).all()}
    return _beat_to_plot_beat_out(beat, default_tid, act_map)


@router.delete("/plot-beats/{beat_id}")
def delete_plot_beat(beat_id: str, db: Session = Depends(get_db)):
    beat = db.query(Beat).filter(Beat.id == beat_id).first()
    if not beat:
        raise HTTPException(status_code=404, detail="Plot beat not found.")
    db.delete(beat)
    db.commit()
    return {"deleted": True}


@router.post("/{project_id}/plot-beats/reorder")
def reorder_plot_beats(project_id: str, payload: PlotBeatsReorderPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    updated = 0
    for m in payload.moves:
        beat = db.query(Beat).filter(Beat.id == m.id, Beat.project_id == project_id).first()
        if beat:
            beat.thread_id = m.thread_id
            act_id, btype = _column_to_act_and_btype(db, project_id, m.column_key)
            beat.act_id = act_id
            beat.beat_type = btype
            beat.sort_order = m.sort_order
            updated += 1
    db.commit()
    return {"updated": updated}


# --- AI CREATIVE ASSIST ---
@router.post("/{project_id}/ai-assist")
async def story_lab_ai_assist(project_id: str, payload: StoryLabAIAssistPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    project_context, _ = gather_project_context(db, project_id)
    return await run_story_lab_ai_assist(
        mode=payload.mode,
        project_context=project_context,
        input_text=payload.input_text,
        prior_context=payload.prior_context,
        step_title=payload.step_title,
    )


# --- GOOGLE DOCS STORY BIBLE COMPILE & SYNC ---
def _compile_story_bible_text(db: Session, project_id: str) -> str:
    proj = get_project_or_404(db, project_id)
    found = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    stages = db.query(SnowflakeStage).filter(SnowflakeStage.project_id == project_id).order_by(SnowflakeStage.stage_number).all()
    chars = db.query(Character).filter(Character.project_id == project_id).order_by(Character.sort_order).all()
    rels = db.query(CharacterRelationship).filter(CharacterRelationship.project_id == project_id).all()
    world_items = db.query(WorldItem).filter(WorldItem.project_id == project_id).order_by(WorldItem.item_type, WorldItem.name).all()
    cols, threads = _ensure_plot_matrix_seeded(db, project_id)
    acts_by_id = {a.id: a.title for a in db.query(Act).filter(Act.project_id == project_id).all()}
    beats = db.query(Beat).filter(Beat.project_id == project_id).order_by(Beat.sort_order, Beat.created_at).all()

    char_map = {c.id: c.name for c in chars}
    lines: list[str] = [
        f"MITHRAMANDALI STUDIO — STORY BIBLE: {proj.title}",
        f"Type: {proj.project_type} | Genre: {proj.genre or '-'} | Language: {proj.language}",
        "=" * 60,
        "",
        "SECTION B: STORY FOUNDATION",
    ]
    if found:
        for label, val in [
            ("Logline", found.logline),
            ("Premise", found.premise),
            ("Core Idea", found.core_idea),
            ("Theme", found.theme),
            ("Stakes", found.stakes),
            ("Central Conflict", found.central_conflict),
            ("Tone & Genre", f"{found.tone} {found.genre}".strip()),
            ("Ending Vision", found.ending_vision or found.ending),
            ("Synopsis", found.synopsis or found.full_summary),
        ]:
            if val:
                lines.append(f"{label}: {val}")
    lines.extend(["", "SECTION C: SNOWFLAKE METHOD (10 STEPS)"])
    for st in stages:
        if st.content.strip():
            lines.append(f"\n[Step {st.stage_number}: {st.title} ({st.status})]")
            lines.append(st.content.strip())

    lines.extend(["", "SECTION D: CHARACTER BIBLE & ARCS"])
    for c in chars:
        lines.append(f"\n* {c.name} ({c.role}{' — ' + c.archetype if c.archetype else ''})")
        if c.want or c.need or c.fatal_flaw:
            lines.append(f"  Want: {c.want or '-'} | Need: {c.need or '-'} | Flaw: {c.fatal_flaw or '-'}")
        if c.arc_start or c.arc_end:
            lines.append(f"  Arc ({c.arc_score}/10): {c.arc_start} -> {c.arc_end}")
        if c.dialogue_style:
            lines.append(f"  Voice & Cadence: {c.dialogue_style}")
        if c.backstory:
            lines.append(f"  Backstory: {c.backstory}")

    lines.extend(["", "SECTION E: CHARACTER RELATIONSHIPS"])
    for r in rels:
        src = char_map.get(r.source_character_id, r.source_character_id)
        tgt = char_map.get(r.target_character_id, r.target_character_id)
        lines.append(f"- {src} -> {tgt} [{r.bond_type}: {r.label or r.relationship_type}] (Tension {r.tension_level}/10): {r.description}")

    lines.extend(["", "SECTION F: WORLD BUILDING & LORE WIKI"])
    for w in world_items:
        lines.append(f"- [{w.item_type}] {w.name}: {w.summary or w.description}")

    lines.extend(["", "SECTION G: STORYLINES & PLOT MATRIX"])
    thread_map = {t.id: t.title for t in threads}
    lines.append("Columns: " + " -> ".join(c.title for c in cols))
    for b in beats:
        col_lbl = _btype_to_column_key(b.beat_type, acts_by_id.get(b.act_id, ""))
        lines.append(f"- [{thread_map.get(b.thread_id, 'Thread')} | {col_lbl}] {b.title} ({b.estimated_duration_sec}s): {b.description}")

    return "\n".join(lines).strip() + "\n"


@router.get("/{project_id}/google-docs/status")
def story_bible_doc_status(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    link = _find_link(db, project_id, "story_bible_doc", "story_bible")
    return {
        "connected": bool(oauth_manager.get_public_status().get("connected")),
        "linked": bool(link),
        "link": serialize_link(link) if link else None,
    }


@router.post("/{project_id}/google-docs/compile-sync")
async def compile_sync_story_bible_doc(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    compiled_text = _compile_story_bible_text(db, project_id)
    existing_link = _find_link(db, project_id, "story_bible_doc", "story_bible")

    if not oauth_manager.get_public_status().get("connected"):
        return {
            "ok": False,
            "offline": True,
            "connected": False,
            "link": serialize_link(existing_link) if existing_link else None,
            "document_id": existing_link.google_resource_id if existing_link else None,
            "web_view_link": existing_link.google_url if existing_link else "",
            "message": "Offline / Google Workspace not connected. Story Bible stays saved locally in SQLite.",
        }

    content_hash = _sha256(compiled_text)
    if existing_link and existing_link.google_resource_id:
        upd = await docs_service.replace_doc_content(
            document_id=existing_link.google_resource_id,
            full_text=compiled_text,
        )
        if not upd.get("ok"):
            return {"ok": False, "offline": False, "connected": True, "error": upd.get("error"), "link": serialize_link(existing_link)}
        link = _upsert_link(
            db,
            project_id=project_id,
            entity_type="story_bible_doc",
            local_entity_id="story_bible",
            google_resource_id=existing_link.google_resource_id,
            google_parent_id=existing_link.google_parent_id,
            google_url=existing_link.google_url or f"https://docs.google.com/document/d/{existing_link.google_resource_id}/edit",
            title=f"{proj.title} — Story Bible",
            sync_status="synced",
            remote_revision_id=str(upd["data"].get("revisionId") or ""),
            local_hash=content_hash,
        )
        log_activity(db, project_id, "Story Lab", "story_bible_synced", "Updated linked Story Bible Google Doc.")
        db.commit()
        return {
            "ok": True,
            "offline": False,
            "reused": True,
            "document_id": link.google_resource_id,
            "web_view_link": link.google_url,
            "link": serialize_link(link),
            "message": "Story Bible updated in existing Google Doc.",
        }

    folder_link = _find_link(db, project_id, "project_folder", "root")
    parent_id = ""
    if folder_link:
        meta = _parse_metadata(folder_link.metadata_json)
        parent_id = str((meta.get("subfolders") or {}).get("scripts") or folder_link.google_resource_id or "")

    created = await docs_service.create_doc(
        title=f"{proj.title} — Story Bible",
        initial_text=compiled_text,
        folder_id=parent_id,
    )
    if not created.get("ok"):
        return {"ok": False, "offline": False, "connected": True, "error": created.get("error")}

    doc_id = created["data"]["documentId"]
    web_url = created["data"].get("webViewLink") or f"https://docs.google.com/document/d/{doc_id}/edit"
    link = _upsert_link(
        db,
        project_id=project_id,
        entity_type="story_bible_doc",
        local_entity_id="story_bible",
        google_resource_id=doc_id,
        google_parent_id=parent_id,
        google_url=web_url,
        title=f"{proj.title} — Story Bible",
        sync_status="synced",
        local_hash=content_hash,
    )
    log_activity(db, project_id, "Story Lab", "story_bible_created", "Created and synced Story Bible Google Doc.")
    db.commit()
    return {
        "ok": True,
        "offline": False,
        "reused": False,
        "document_id": doc_id,
        "web_view_link": web_url,
        "link": serialize_link(link),
        "message": "Created and synced Story Bible Google Doc.",
    }
