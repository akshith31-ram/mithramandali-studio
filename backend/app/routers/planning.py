from __future__ import annotations

import json
import re
from typing import Any, Literal, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.planning import Act, Beat, MindMap, MindMapEdge, MindMapNode, Sequence
from app.models.screenplay import Scene, SceneCharacterLink, SceneElement
from app.models.story import Character, PlotThread, WorldItem
from app.routers.projects import get_project_or_404
from app.schemas.planning import (
    ActCreate,
    ActOut,
    ActUpdate,
    BeatCreate,
    BeatOut,
    BeatUpdate,
    MindMapCreate,
    MindMapEdgeOut,
    MindMapGraphSave,
    MindMapNodeOut,
    MindMapOut,
    SceneOut,
    SequenceCreate,
    SequenceOut,
    SequenceUpdate,
)
from app.schemas.story import PlotThreadOut
from app.services.ai_service import gather_project_context, suggest_beats_ai
from app.services.google_workspace.sync_service import get_beats_sheet_status, sync_beats_sheet
from app.services.project_bootstrap import log_activity

router = APIRouter(prefix="/api", tags=["planning"])


def _serialize_mind_map(db: Session, mm: MindMap) -> MindMapOut:
    nodes = db.query(MindMapNode).filter(MindMapNode.mind_map_id == mm.id).all()
    edges = db.query(MindMapEdge).filter(MindMapEdge.mind_map_id == mm.id).all()
    out = MindMapOut.model_validate(mm)
    out.nodes = [MindMapNodeOut.model_validate(n) for n in nodes]
    out.edges = [MindMapEdgeOut.model_validate(e) for e in edges]
    return out


# --- MIND MAPS ---
@router.get("/projects/{project_id}/mind-maps", response_model=list[MindMapOut])
def list_mind_maps(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    maps = db.query(MindMap).filter(MindMap.project_id == project_id).order_by(MindMap.created_at).all()
    return [_serialize_mind_map(db, m) for m in maps]


@router.post("/projects/{project_id}/mind-maps", response_model=MindMapOut, status_code=201)
def create_mind_map(project_id: str, payload: MindMapCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    mm = MindMap(project_id=project_id, title=payload.title, description=payload.description)
    db.add(mm)
    db.flush()
    db.add(
        MindMapNode(
            mind_map_id=mm.id,
            category="Main idea",
            label=payload.title,
            description="Central idea node",
            color="#8F171B",
            pos_x=260.0,
            pos_y=160.0,
        )
    )
    log_activity(db, project_id, "Mind Maps", "created", f"Created mind map '{mm.title}'.")
    db.commit()
    db.refresh(mm)
    return _serialize_mind_map(db, mm)


@router.put("/mind-maps/{map_id}/graph", response_model=MindMapOut)
def save_mind_map_graph(map_id: str, payload: MindMapGraphSave, db: Session = Depends(get_db)):
    mm = db.query(MindMap).filter(MindMap.id == map_id).first()
    if not mm:
        raise HTTPException(status_code=404, detail="Mind map not found.")
    if payload.title is not None:
        mm.title = payload.title
    if payload.description is not None:
        mm.description = payload.description
    mm.viewport_x = payload.viewport_x
    mm.viewport_y = payload.viewport_y
    mm.viewport_zoom = payload.viewport_zoom

    db.query(MindMapEdge).filter(MindMapEdge.mind_map_id == mm.id).delete()
    db.query(MindMapNode).filter(MindMapNode.mind_map_id == mm.id).delete()
    db.flush()

    id_map: dict[str, str] = {}
    for n in payload.nodes:
        nid = n.id or str(uuid.uuid4())
        id_map[nid] = nid
        db.add(
            MindMapNode(
                id=nid,
                mind_map_id=mm.id,
                category=n.category,
                label=n.label,
                description=n.description,
                notes=n.notes,
                color=n.color,
                pos_x=n.pos_x,
                pos_y=n.pos_y,
                linked_entity_type=n.linked_entity_type,
                linked_entity_id=n.linked_entity_id,
            )
        )
    db.flush()
    for e in payload.edges:
        if e.source_node_id in id_map and e.target_node_id in id_map:
            db.add(
                MindMapEdge(
                    id=e.id or str(uuid.uuid4()),
                    mind_map_id=mm.id,
                    source_node_id=e.source_node_id,
                    target_node_id=e.target_node_id,
                    label=e.label,
                )
            )
    mm.sync_version += 1
    db.commit()
    db.refresh(mm)
    return _serialize_mind_map(db, mm)


@router.delete("/mind-maps/{map_id}")
def delete_mind_map(map_id: str, db: Session = Depends(get_db)):
    mm = db.query(MindMap).filter(MindMap.id == map_id).first()
    if not mm:
        raise HTTPException(status_code=404, detail="Mind map not found.")
    db.delete(mm)
    db.commit()
    return {"deleted": True}


# --- BEAT BOARD: ACTS, SEQUENCES, BEATS ---

DEFAULT_PLOT_THREADS = [
    ("A-Plot: Main Story", "A-Plot", "#8F171B"),
    ("B-Plot: Relationship / Arc", "B-Plot", "#D1A75A"),
    ("Comic / Relief", "Comic", "#5A8FD1"),
    ("Twist / Setup", "Twist", "#6FAF8E"),
]

STRUCTURE_TEMPLATES: dict[str, dict[str, Any]] = {
    "three_act": {
        "label": "Classic Three-Act",
        "acts": [
            {"title": "Act 1", "description": "Setup, hook & inciting incident", "target_pct": 25.0, "color": "#8F171B"},
            {"title": "Act 2", "description": "Confrontation, midpoint & all is lost", "target_pct": 50.0, "color": "#D1A75A"},
            {"title": "Act 3", "description": "Climax & resolution", "target_pct": 25.0, "color": "#5A8FD1"},
        ],
        "placeholders": [
            (0, "Opening Hook", "hook", 7, "+ -> -", 35),
            (1, "Midpoint Shift", "midpoint", 8, "- -> +", 60),
            (2, "Final Climax", "climax", 9, "- -> +", 60),
        ],
    },
    "short_film_10m": {
        "label": "Short Film (10 min)",
        "acts": [
            {"title": "Act 1 — Setup & Hook", "description": "Immediate character want & world in first 2 minutes", "target_pct": 25.0, "color": "#8F171B"},
            {"title": "Act 2 — Escalation", "description": "Tightening obstacles & ironic midpoint turn", "target_pct": 50.0, "color": "#D1A75A"},
            {"title": "Act 3 — Payoff", "description": "Peak confrontation & lingering final image", "target_pct": 25.0, "color": "#5A8FD1"},
        ],
        "placeholders": [
            (0, "Cold Open / Inciting Spark", "hook", 7, "+ -> -", 45),
            (1, "Complication Escalates", "reversal", 7, "+ -> -", 60),
            (1, "Midpoint Trap", "midpoint", 8, "+ -> -", 60),
            (2, "Climax & Final Button", "climax", 9, "- -> +", 60),
        ],
    },
    "save_the_cat_15": {
        "label": "Save the Cat (4 Quadrants)",
        "acts": [
            {"title": "Act 1 — Thesis", "description": "Opening image, catalyst & debate", "target_pct": 25.0, "color": "#8F171B"},
            {"title": "Act 2A — Promise of Premise", "description": "Fun & games leading to midpoint", "target_pct": 25.0, "color": "#D1A75A"},
            {"title": "Act 2B — Bad Guys Close In", "description": "All is lost & dark night of the soul", "target_pct": 25.0, "color": "#C96A4A"},
            {"title": "Act 3 — Synthesis", "description": "Break into 3, finale & final image", "target_pct": 25.0, "color": "#5A8FD1"},
        ],
        "placeholders": [
            (0, "Catalyst / Break into Two", "inciting", 7, "+ -> -", 45),
            (1, "Midpoint False Victory/Defeat", "midpoint", 8, "+ -> -", 60),
            (2, "All Is Lost", "reversal", 9, "+ -> -", 50),
            (3, "Finale Synthesis", "climax", 10, "- -> +", 75),
        ],
    },
    "teaser_90s": {
        "label": "90s Teaser / Trailer",
        "acts": [
            {"title": "Act 1 — Cold Hook", "description": "0-20s scroll-stopping visual & voice hook", "target_pct": 20.0, "color": "#8F171B"},
            {"title": "Act 2 — Rhythm Build", "description": "Montage escalation & sound risers", "target_pct": 50.0, "color": "#D1A75A"},
            {"title": "Act 3 — Sting & Title", "description": "Hard cut silence, punchline & title card", "target_pct": 30.0, "color": "#6FAF8E"},
        ],
        "placeholders": [
            (0, "0-5s Pattern Interrupt", "hook", 8, "+ -> -", 15),
            (1, "Rapid Montage Escalation", "setup", 7, "+ -> -", 45),
            (2, "Final Audio Drop & Title", "climax", 10, "- -> +", 25),
        ],
    },
    "reel_30s": {
        "label": "30s Reel / Comedy Short",
        "acts": [
            {"title": "Act 1 — 3s Hook", "description": "Immediate stakes & question in 3 seconds", "target_pct": 15.0, "color": "#8F171B"},
            {"title": "Act 2 — Setup & Head Fake", "description": "Misdirection & deadpan escalation", "target_pct": 45.0, "color": "#D1A75A"},
            {"title": "Act 3 — Punchline & Loop", "description": "Payoff & seamless rewatch hook", "target_pct": 40.0, "color": "#6FAF8E"},
        ],
        "placeholders": [
            (0, "3s Visual + Dialogue Hook", "hook", 8, "+ -> -", 5),
            (1, "Deadpan Misdirection", "reversal", 7, "+ -> -", 14),
            (2, "Final Punchline + Loop Cut", "climax", 9, "- -> +", 11),
        ],
    },
}


class ApplyTemplatePayload(BaseModel):
    template_key: Literal["three_act", "short_film_10m", "save_the_cat_15", "teaser_90s", "reel_30s"]
    include_placeholders: bool = False


class BulkConvertPayload(BaseModel):
    sequence_id: Optional[str] = None
    beat_ids: Optional[list[str]] = None


class SyncSceneOrderPayload(BaseModel):
    confirm_locked: bool = False


class BeatAISuggestPayload(BaseModel):
    mode: Literal["suggest_next_beat", "tighten_pacing", "check_structure_gaps", "tension_audit"] = "suggest_next_beat"
    focus_act_id: Optional[str] = None


class BeatSheetsSyncPayload(BaseModel):
    action: Literal["status", "link", "push", "pull"] = "push"
    existing_sheet_id: str = ""
    title: str = ""


def _parse_target_duration_sec(raw: str) -> int:
    txt = (raw or "").strip().lower()
    if not txt:
        return 600
    if ":" in txt:
        parts = txt.split(":")
        try:
            nums = [int(re.sub(r"\D", "", p) or "0") for p in parts]
            if len(nums) == 2:
                return max(15, nums[0] * 60 + nums[1])
            if len(nums) == 3:
                return max(15, nums[0] * 3600 + nums[1] * 60 + nums[2])
        except Exception:
            pass
    total = 0
    hr_m = re.search(r"(\d+)\s*h", txt)
    min_m = re.search(r"(\d+)\s*(?:m|min|mins|minute|minutes)\b", txt)
    sec_m = re.search(r"(\d+)\s*(?:s|sec|secs|second|seconds)\b", txt)
    if hr_m:
        total += int(hr_m.group(1)) * 3600
    if min_m:
        total += int(min_m.group(1)) * 60
    if sec_m:
        total += int(sec_m.group(1))
    if total > 0:
        return total
    digits = re.search(r"(\d+)", txt)
    if digits:
        return max(15, int(digits.group(1)) * 60)
    return 600


def _ensure_threads_seeded(db: Session, project_id: str) -> list[PlotThread]:
    threads = (
        db.query(PlotThread)
        .filter(PlotThread.project_id == project_id)
        .order_by(PlotThread.sort_order, PlotThread.created_at)
        .all()
    )
    if not threads:
        for idx, (title, ttype, color) in enumerate(DEFAULT_PLOT_THREADS):
            db.add(
                PlotThread(
                    project_id=project_id,
                    title=title,
                    thread_type=ttype,
                    color=color,
                    sort_order=idx,
                )
            )
        db.flush()
        threads = (
            db.query(PlotThread)
            .filter(PlotThread.project_id == project_id)
            .order_by(PlotThread.sort_order, PlotThread.created_at)
            .all()
        )
    return threads


def _ordered_beats(db: Session, project_id: str, acts: list[Act]) -> list[Beat]:
    act_order = {a.id: a.sort_order for a in acts}
    beats = db.query(Beat).filter(Beat.project_id == project_id).order_by(Beat.sort_order, Beat.created_at).all()
    beats.sort(key=lambda b: (act_order.get(b.act_id, 999), b.sort_order, b.created_at))
    return beats


def _check_scene_order_mismatch(ordered_beats: list[Beat], scenes: list[Scene]) -> tuple[bool, list[str]]:
    beat_scene_seq = [b.linked_scene_id for b in ordered_beats if b.linked_scene_id]
    valid_scene_ids = {s.id for s in scenes}
    beat_scene_seq = [sid for sid in beat_scene_seq if sid in valid_scene_ids]
    if len(beat_scene_seq) <= 1:
        return False, []
    beat_set = set(beat_scene_seq)
    screenplay_seq = [s.id for s in scenes if s.id in beat_set]
    if beat_scene_seq == screenplay_seq:
        return False, []
    mismatched = [sid for a, b in zip(beat_scene_seq, screenplay_seq) if a != b for sid in (a,)]
    return True, mismatched


def _convert_single_beat_to_scene(db: Session, beat: Beat) -> tuple[Scene, bool]:
    if beat.linked_scene_id:
        existing = db.query(Scene).filter(Scene.id == beat.linked_scene_id).first()
        if existing:
            return existing, True

    act = db.query(Act).filter(Act.id == beat.act_id).first()
    seq = db.query(Sequence).filter(Sequence.id == beat.sequence_id).first() if beat.sequence_id else None
    loc = db.query(WorldItem).filter(WorldItem.id == beat.location_id).first() if beat.location_id else None

    int_ext = (beat.int_ext or "INT.").strip().upper() or "INT."
    raw_loc = (beat.location_label or (loc.name if loc else "") or "LOCATION").strip()
    loc_name = raw_loc.upper()[:120]
    time_of_day = (beat.time_of_day or "DAY").strip().upper() or "DAY"
    slugline = f"{int_ext} {loc_name} - {time_of_day}"[:240]

    max_num = db.query(Scene).filter(Scene.project_id == beat.project_id).count()
    scene = Scene(
        project_id=beat.project_id,
        scene_number=max_num + 1,
        scene_title=(beat.title or "").strip()[:200],
        slugline=slugline,
        int_ext=int_ext[:20],
        location_text=loc_name[:160],
        time_of_day=time_of_day[:40],
        act_label=act.title if act else "Act 1",
        sequence_label=seq.title if seq else "",
        description=beat.description,
        notes=beat.notes,
        estimated_duration_sec=max(5, beat.estimated_duration_sec or 45),
        tags=beat.tags,
        sort_order=max_num,
        beat_id=beat.id,
        location_id=beat.location_id,
    )
    db.add(scene)
    db.flush()

    action_text = beat.description or beat.important_visual or f"Beat: {beat.title}"
    db.add(SceneElement(scene_id=scene.id, element_type="scene_heading", content=slugline, sort_order=0))
    db.add(SceneElement(scene_id=scene.id, element_type="action", content=action_text, sort_order=1))

    # Link Story Lab Characters by ID or name match
    linked_cids: set[str] = set()
    try:
        parsed_ids = json.loads(beat.character_ids_json or "[]")
        if isinstance(parsed_ids, list):
            for cid in parsed_ids:
                if isinstance(cid, str) and cid:
                    linked_cids.add(cid)
    except Exception:
        pass
    all_chars = db.query(Character).filter(Character.project_id == beat.project_id).all()
    char_by_name = {c.name.strip().lower(): c.id for c in all_chars}
    valid_char_ids = {c.id for c in all_chars}
    for nm in (beat.characters_involved or "").split(","):
        clean = nm.strip().lower()
        if clean and clean in char_by_name:
            linked_cids.add(char_by_name[clean])
    for cid in linked_cids:
        if cid in valid_char_ids:
            db.add(SceneCharacterLink(scene_id=scene.id, character_id=cid))

    beat.linked_scene_id = scene.id
    return scene, False


@router.get("/projects/{project_id}/beat-board")
def get_beat_board(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    if not acts:
        for idx, (act_title, pct, color) in enumerate(
            (("Act 1", 25.0, "#8F171B"), ("Act 2", 50.0, "#D1A75A"), ("Act 3", 25.0, "#5A8FD1"))
        ):
            db.add(Act(project_id=project_id, title=act_title, target_pct=pct, color=color, sort_order=idx))
        db.commit()
        acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()

    threads = _ensure_threads_seeded(db, project_id)
    db.commit()
    sequences = db.query(Sequence).filter(Sequence.project_id == project_id).order_by(Sequence.sort_order).all()
    beats = _ordered_beats(db, project_id, acts)
    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    mismatch, mismatched_ids = _check_scene_order_mismatch(beats, scenes)

    return {
        "acts": [ActOut.model_validate(a) for a in acts],
        "sequences": [SequenceOut.model_validate(s) for s in sequences],
        "threads": [PlotThreadOut.model_validate(t) for t in threads],
        "beats": [BeatOut.model_validate(b) for b in beats],
        "scenes_summary": [
            {
                "id": s.id,
                "scene_number": s.scene_number,
                "slugline": s.slugline,
                "status": s.status,
                "sort_order": s.sort_order,
            }
            for s in scenes
        ],
        "scene_order_mismatch": mismatch,
        "out_of_order_scene_ids": mismatched_ids,
        "project_target_duration_sec": _parse_target_duration_sec(proj.target_duration),
        "workspace_status": get_beats_sheet_status(db, project_id),
    }


@router.post("/projects/{project_id}/acts", response_model=ActOut, status_code=201)
def create_act(project_id: str, payload: ActCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    count = db.query(Act).filter(Act.project_id == project_id).count()
    act = Act(
        project_id=project_id,
        title=payload.title.strip(),
        description=payload.description,
        target_pct=payload.target_pct,
        color=payload.color or "#D1A75A",
        sort_order=count,
    )
    db.add(act)
    db.commit()
    db.refresh(act)
    return ActOut.model_validate(act)


@router.patch("/acts/{act_id}", response_model=ActOut)
def update_act(act_id: str, payload: ActUpdate, db: Session = Depends(get_db)):
    act = db.query(Act).filter(Act.id == act_id).first()
    if not act:
        raise HTTPException(status_code=404, detail="Act not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(act, k, v.strip() if isinstance(v, str) and k == "title" else v)
    db.commit()
    db.refresh(act)
    return ActOut.model_validate(act)


@router.delete("/acts/{act_id}")
def delete_act(act_id: str, db: Session = Depends(get_db)):
    act = db.query(Act).filter(Act.id == act_id).first()
    if not act:
        raise HTTPException(status_code=404, detail="Act not found.")
    db.delete(act)
    db.commit()
    return {"deleted": True}


@router.post("/projects/{project_id}/sequences", response_model=SequenceOut, status_code=201)
def create_sequence(project_id: str, payload: SequenceCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    count = db.query(Sequence).filter(Sequence.act_id == payload.act_id).count()
    seq = Sequence(
        project_id=project_id,
        act_id=payload.act_id,
        title=payload.title.strip(),
        description=payload.description,
        goal=payload.goal,
        color=payload.color or "#5A8FD1",
        sort_order=count,
    )
    db.add(seq)
    db.commit()
    db.refresh(seq)
    return SequenceOut.model_validate(seq)


@router.patch("/sequences/{seq_id}", response_model=SequenceOut)
def update_sequence(seq_id: str, payload: SequenceUpdate, db: Session = Depends(get_db)):
    seq = db.query(Sequence).filter(Sequence.id == seq_id).first()
    if not seq:
        raise HTTPException(status_code=404, detail="Sequence not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(seq, k, v.strip() if isinstance(v, str) and k == "title" else v)
    db.commit()
    db.refresh(seq)
    return SequenceOut.model_validate(seq)


@router.delete("/sequences/{seq_id}")
def delete_sequence(seq_id: str, db: Session = Depends(get_db)):
    seq = db.query(Sequence).filter(Sequence.id == seq_id).first()
    if not seq:
        raise HTTPException(status_code=404, detail="Sequence not found.")
    db.query(Beat).filter(Beat.sequence_id == seq_id).update({"sequence_id": None})
    db.delete(seq)
    db.commit()
    return {"deleted": True}


@router.post("/projects/{project_id}/beats", response_model=BeatOut, status_code=201)
def create_beat(project_id: str, payload: BeatCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    threads = _ensure_threads_seeded(db, project_id)
    data = payload.model_dump()
    if not data.get("thread_id") and threads:
        data["thread_id"] = threads[0].id
    # Sync tags & tags_json consistently
    if data.get("tags") and data.get("tags_json") in ("", "[]"):
        data["tags_json"] = json.dumps([t.strip() for t in data["tags"].split(",") if t.strip()])
    elif data.get("tags_json") not in ("", "[]") and not data.get("tags"):
        try:
            data["tags"] = ", ".join(str(x) for x in json.loads(data["tags_json"]))
        except Exception:
            pass
    count = db.query(Beat).filter(Beat.project_id == project_id, Beat.act_id == payload.act_id).count()
    beat = Beat(project_id=project_id, sort_order=count, **data)
    db.add(beat)
    log_activity(db, project_id, "Beat Board", "beat_created", f"Created beat '{beat.title}'.", "beat", beat.id)
    db.commit()
    db.refresh(beat)
    return BeatOut.model_validate(beat)


@router.patch("/beats/{beat_id}", response_model=BeatOut)
def update_beat(beat_id: str, payload: BeatUpdate, db: Session = Depends(get_db)):
    beat = db.query(Beat).filter(Beat.id == beat_id).first()
    if not beat:
        raise HTTPException(status_code=404, detail="Beat not found.")
    updates = payload.model_dump(exclude_unset=True)
    if "tags" in updates and "tags_json" not in updates:
        updates["tags_json"] = json.dumps([t.strip() for t in (updates["tags"] or "").split(",") if t.strip()])
    elif "tags_json" in updates and "tags" not in updates:
        try:
            updates["tags"] = ", ".join(str(x) for x in json.loads(updates["tags_json"] or "[]"))
        except Exception:
            pass
    for k, v in updates.items():
        setattr(beat, k, v)
    db.commit()
    db.refresh(beat)
    return BeatOut.model_validate(beat)


@router.post("/beats/{beat_id}/duplicate", response_model=BeatOut, status_code=201)
def duplicate_beat(beat_id: str, db: Session = Depends(get_db)):
    src = db.query(Beat).filter(Beat.id == beat_id).first()
    if not src:
        raise HTTPException(status_code=404, detail="Beat not found.")
    count = db.query(Beat).filter(Beat.project_id == src.project_id, Beat.act_id == src.act_id).count()
    copy = Beat(
        project_id=src.project_id,
        act_id=src.act_id,
        sequence_id=src.sequence_id,
        thread_id=src.thread_id,
        beat_type=src.beat_type,
        title=f"{src.title} (Copy)"[:200],
        description=src.description,
        characters_involved=src.characters_involved,
        story_purpose=src.story_purpose,
        emotional_tone=src.emotional_tone,
        tension_level=src.tension_level,
        value_shift=src.value_shift,
        conflict=src.conflict,
        important_visual=src.important_visual,
        int_ext=src.int_ext,
        time_of_day=src.time_of_day,
        location_id=src.location_id,
        location_label=src.location_label,
        character_ids_json=src.character_ids_json,
        estimated_duration_sec=src.estimated_duration_sec,
        notes=src.notes,
        status="Planned",
        color=src.color,
        tags=src.tags,
        tags_json=src.tags_json,
        sort_order=count,
    )
    db.add(copy)
    db.commit()
    db.refresh(copy)
    return BeatOut.model_validate(copy)


@router.post("/projects/{project_id}/beats/reorder")
def reorder_beats(project_id: str, items: list[dict], db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    for idx, item in enumerate(items):
        beat = db.query(Beat).filter(Beat.id == item.get("id"), Beat.project_id == project_id).first()
        if beat:
            if "act_id" in item and item["act_id"]:
                beat.act_id = item["act_id"]
            if "sequence_id" in item:
                beat.sequence_id = item["sequence_id"]
            if "thread_id" in item:
                beat.thread_id = item["thread_id"]
            beat.sort_order = item.get("sort_order", idx)
    db.commit()
    return {"reordered": True}


@router.post("/beats/{beat_id}/convert-to-scene", response_model=SceneOut, status_code=201)
def convert_beat_to_scene(beat_id: str, db: Session = Depends(get_db)):
    beat = db.query(Beat).filter(Beat.id == beat_id).first()
    if not beat:
        raise HTTPException(status_code=404, detail="Beat not found.")
    scene, already_linked = _convert_single_beat_to_scene(db, beat)
    if not already_linked:
        log_activity(
            db,
            beat.project_id,
            "Beat Board",
            "converted_to_scene",
            f"Converted beat '{beat.title}' into Scene {scene.scene_number}: {scene.slugline}.",
            "beat",
            beat.id,
        )
        db.commit()
        db.refresh(scene)
    return SceneOut.model_validate(scene)


@router.post("/beats/{beat_id}/unlink-scene")
def unlink_beat_scene(beat_id: str, db: Session = Depends(get_db)):
    beat = db.query(Beat).filter(Beat.id == beat_id).first()
    if not beat:
        raise HTTPException(status_code=404, detail="Beat not found.")
    beat.linked_scene_id = None
    db.commit()
    return {"unlinked": True}


@router.delete("/beats/{beat_id}")
def delete_beat(beat_id: str, db: Session = Depends(get_db)):
    beat = db.query(Beat).filter(Beat.id == beat_id).first()
    if beat:
        db.delete(beat)
        db.commit()
        return {"ok": True, "deleted_id": beat_id}
    # Fallback for Dual-Script beats shadowed by Beat Board route order
    import sqlite3
    import app.config as app_cfg
    from app.services.dual_script_db import ensure_dual_script_tables

    ensure_dual_script_tables()
    con = sqlite3.connect(str(app_cfg.DB_PATH), timeout=15)
    try:
        cur = con.execute("SELECT id FROM script_beats WHERE id = ?", (beat_id,)).fetchone()
        if not cur:
            raise HTTPException(status_code=404, detail="Beat not found.")
        con.execute("DELETE FROM scene_fx_cues WHERE beat_id = ?", (beat_id,))
        con.execute("DELETE FROM script_beat_shots WHERE beat_id = ?", (beat_id,))
        con.execute("DELETE FROM script_beats WHERE id = ?", (beat_id,))
        con.commit()
        return {"ok": True, "deleted_id": beat_id}
    finally:
        con.close()


@router.post("/beats/{project_id}/apply-template")
def apply_beat_structure_template(project_id: str, payload: ApplyTemplatePayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    tpl = STRUCTURE_TEMPLATES[payload.template_key]
    existing_acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()

    target_acts: list[Act] = []
    for idx, act_spec in enumerate(tpl["acts"]):
        if idx < len(existing_acts):
            act = existing_acts[idx]
            act.title = act_spec["title"]
            act.description = act_spec["description"]
            act.target_pct = act_spec["target_pct"]
            act.color = act_spec["color"]
            act.sort_order = idx
        else:
            act = Act(
                project_id=project_id,
                title=act_spec["title"],
                description=act_spec["description"],
                target_pct=act_spec["target_pct"],
                color=act_spec["color"],
                sort_order=idx,
            )
            db.add(act)
            db.flush()
        target_acts.append(act)

    added_beats = 0
    if payload.include_placeholders:
        threads = _ensure_threads_seeded(db, project_id)
        default_tid = threads[0].id if threads else None
        existing_titles = {b.title.strip().lower() for b in db.query(Beat).filter(Beat.project_id == project_id).all()}
        for act_idx, title, b_type, tens, vshift, dur in tpl["placeholders"]:
            if title.strip().lower() in existing_titles:
                continue
            target_act = target_acts[min(act_idx, len(target_acts) - 1)]
            cnt = db.query(Beat).filter(Beat.project_id == project_id, Beat.act_id == target_act.id).count()
            db.add(
                Beat(
                    project_id=project_id,
                    act_id=target_act.id,
                    thread_id=default_tid,
                    beat_type=b_type,
                    title=title,
                    description=f"Template beat ({tpl['label']})",
                    tension_level=tens,
                    value_shift=vshift,
                    estimated_duration_sec=dur,
                    status="Idea",
                    color=target_act.color,
                    sort_order=cnt,
                )
            )
            added_beats += 1

    log_activity(db, project_id, "Beat Board", "template_applied", f"Applied structure template '{tpl['label']}'.")
    db.commit()
    return {"ok": True, "template_key": payload.template_key, "acts_count": len(target_acts), "added_beats": added_beats}


@router.post("/beats/{project_id}/bulk-convert")
def bulk_convert_beats_to_scenes(project_id: str, payload: BulkConvertPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    ordered = _ordered_beats(db, project_id, acts)
    if payload.sequence_id:
        ordered = [b for b in ordered if b.sequence_id == payload.sequence_id]
    if payload.beat_ids:
        id_set = set(payload.beat_ids)
        ordered = [b for b in ordered if b.id in id_set]

    created_scenes: list[dict[str, Any]] = []
    skipped = 0
    for b in ordered:
        scene, already = _convert_single_beat_to_scene(db, b)
        if already:
            skipped += 1
        else:
            created_scenes.append({"beat_id": b.id, "scene_id": scene.id, "scene_number": scene.scene_number, "slugline": scene.slugline})

    if created_scenes:
        log_activity(db, project_id, "Beat Board", "bulk_converted_to_scenes", f"Converted {len(created_scenes)} beats into Screenplay scenes.")
        db.commit()
    return {"converted_count": len(created_scenes), "skipped_count": skipped, "created_scenes": created_scenes}


@router.post("/beats/{project_id}/sync-scene-order")
def sync_scene_order_with_beats(project_id: str, payload: SyncSceneOrderPayload, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    ordered_beats = _ordered_beats(db, project_id, acts)
    scenes = db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.sort_order, Scene.scene_number).all()
    scene_by_id = {s.id: s for s in scenes}

    locked = [
        {"id": s.id, "scene_number": s.scene_number, "slugline": s.slugline}
        for s in scenes
        if (s.status or "").strip().lower() == "locked"
    ]
    if locked and not payload.confirm_locked:
        return {
            "ok": False,
            "requires_confirmation": True,
            "locked_scenes": locked,
            "message": f"{len(locked)} screenplay scene(s) are Locked. Confirm to reorder scenes to match Beat Board.",
        }

    target_order: list[Scene] = []
    seen_ids: set[str] = set()
    for b in ordered_beats:
        if b.linked_scene_id and b.linked_scene_id in scene_by_id and b.linked_scene_id not in seen_ids:
            target_order.append(scene_by_id[b.linked_scene_id])
            seen_ids.add(b.linked_scene_id)
    for s in scenes:
        if s.id not in seen_ids:
            target_order.append(s)

    for idx, sc in enumerate(target_order):
        sc.sort_order = idx
        sc.scene_number = idx + 1

    log_activity(db, project_id, "Beat Board", "synced_scene_order", "Reordered Screenplay scenes to match Beat Board pacing.")
    db.commit()
    return {"ok": True, "reordered_count": len(target_order), "requires_confirmation": False}


@router.post("/beats/{project_id}/ai-suggest")
async def ai_suggest_beats(project_id: str, payload: BeatAISuggestPayload, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    acts = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).all()
    beats = _ordered_beats(db, project_id, acts)
    act_map = {a.id: a.title for a in acts}
    acts_summary = "\n".join(f"- {a.title} (target {a.target_pct:.0f}%): {a.description}" for a in acts)
    beats_summary = "\n".join(
        f"- [{act_map.get(b.act_id, 'Act')}] {b.title} ({b.estimated_duration_sec}s, tension {b.tension_level}/10, {b.value_shift}): {b.description[:120]}"
        for b in beats
    )
    focus_act = next((a.title for a in acts if a.id == payload.focus_act_id), "")
    project_context, _ = gather_project_context(db, project_id)
    return await suggest_beats_ai(
        mode=payload.mode,
        project_context=project_context,
        beats_summary=beats_summary,
        acts_summary=acts_summary,
        target_duration_sec=_parse_target_duration_sec(proj.target_duration),
        focus_act_title=focus_act,
    )


@router.post("/beats/{project_id}/google-sheets/sync")
async def beat_board_google_sheets_sync(project_id: str, payload: BeatSheetsSyncPayload, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    return await sync_beats_sheet(
        db,
        proj,
        action=payload.action,
        existing_sheet_id=payload.existing_sheet_id,
        title=payload.title,
    )
