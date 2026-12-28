from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.project import Project
from app.models.story import (
    Character,
    CharacterRelationship,
    Idea,
    SnowflakeStage,
    StoryFoundation,
    Storyline,
    WorldItem,
)
from app.routers.projects import get_project_or_404
from app.schemas.projects import ProjectCreate, ProjectOut
from app.schemas.story import (
    CharacterCreate,
    CharacterOut,
    CharacterUpdate,
    IdeaCreate,
    IdeaOut,
    IdeaUpdate,
    RelationshipCreate,
    RelationshipOut,
    RelationshipUpdate,
    SnowflakeStageOut,
    SnowflakeStageUpdate,
    StoryFoundationOut,
    StoryFoundationUpdate,
    StorylineCreate,
    StorylineOut,
    StorylineUpdate,
    WorldItemCreate,
    WorldItemOut,
    WorldItemUpdate,
)
from app.services.project_bootstrap import (
    SNOWFLAKE_STAGE_TITLES,
    bootstrap_project_defaults,
    log_activity,
)
from app.services.storage import make_unique_project_slug, save_uploaded_file

router = APIRouter(prefix="/api", tags=["story-lab"])


# --- IDEA VAULT ---
def _detect_idea_language(title: str, content: str) -> str:
    import re as _re
    combined = f"{title} {content}"
    telugu_chars = len(_re.findall(r"[\u0C00-\u0C7F]", combined))
    if telugu_chars == 0:
        return "tenglish"
    latin_chars = len(_re.findall(r"[A-Za-z]", combined))
    if latin_chars > 0:
        return "mixed"
    return "telugu"


@router.get("/ideas", response_model=list[IdeaOut])
def list_ideas(
    project_id: str | None = None,
    category: str = "",
    q: str = "",
    db: Session = Depends(get_db),
):
    query = db.query(Idea)
    if project_id:
        query = query.filter((Idea.project_id == project_id) | (Idea.project_id.is_(None)))
    if category:
        query = query.filter(Idea.category == category)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            (Idea.title.ilike(like)) | (Idea.content.ilike(like)) | (Idea.tags.ilike(like))
        )
    return [
        IdeaOut.model_validate(i)
        for i in query.order_by(Idea.is_pinned.desc(), Idea.is_favorite.desc(), Idea.sort_order.asc(), Idea.updated_at.desc()).all()
    ]


@router.post("/ideas", response_model=IdeaOut, status_code=201)
def create_idea(payload: IdeaCreate, db: Session = Depends(get_db)):
    if payload.project_id:
        get_project_or_404(db, payload.project_id)
    data = payload.model_dump()
    if data.get("is_pinned") is None:
        data["is_pinned"] = bool(data.get("is_favorite", False))
    else:
        data["is_favorite"] = bool(data["is_pinned"])
    if not data.get("language_tag"):
        data["language_tag"] = _detect_idea_language(data.get("title", ""), data.get("content", ""))
    if data.get("tags") and (not data.get("tags_json") or data.get("tags_json") == "[]"):
        import json as _json
        data["tags_json"] = _json.dumps([t.strip() for t in data["tags"].split(",") if t.strip()])
    elif data.get("tags_json") and data["tags_json"] != "[]" and not data.get("tags"):
        import json as _json
        try:
            parsed = _json.loads(data["tags_json"])
            if isinstance(parsed, list):
                data["tags"] = ", ".join(str(x) for x in parsed)
        except Exception:
            pass
    idea = Idea(**data)
    db.add(idea)
    if idea.project_id:
        log_activity(db, idea.project_id, "Story Lab", "idea_added", f"Saved idea '{idea.title}'.", "idea", idea.id)
    db.commit()
    db.refresh(idea)
    return IdeaOut.model_validate(idea)


@router.patch("/ideas/{idea_id}", response_model=IdeaOut)
def update_idea(idea_id: str, payload: IdeaUpdate, db: Session = Depends(get_db)):
    idea = db.query(Idea).filter(Idea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")
    updates = payload.model_dump(exclude_unset=True)
    if "is_pinned" in updates and updates["is_pinned"] is not None:
        updates["is_favorite"] = bool(updates["is_pinned"])
    elif "is_favorite" in updates and updates["is_favorite"] is not None:
        updates["is_pinned"] = bool(updates["is_favorite"])
    import json as _json
    if "tags_json" in updates and "tags" not in updates:
        try:
            parsed = _json.loads(updates["tags_json"] or "[]")
            if isinstance(parsed, list):
                updates["tags"] = ", ".join(str(x) for x in parsed)
        except Exception:
            pass
    elif "tags" in updates and "tags_json" not in updates:
        updates["tags_json"] = _json.dumps([t.strip() for t in (updates["tags"] or "").split(",") if t.strip()])
    for k, v in updates.items():
        setattr(idea, k, v)
    db.commit()
    db.refresh(idea)
    return IdeaOut.model_validate(idea)


@router.delete("/ideas/{idea_id}")
def delete_idea(idea_id: str, db: Session = Depends(get_db)):
    idea = db.query(Idea).filter(Idea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")
    db.delete(idea)
    db.commit()
    return {"deleted": True}


@router.post("/ideas/{idea_id}/convert-to-project", response_model=ProjectOut, status_code=201)
def convert_idea_to_project(idea_id: str, payload: ProjectCreate | None = None, db: Session = Depends(get_db)):
    idea = db.query(Idea).filter(Idea.id == idea_id).first()
    if not idea:
        raise HTTPException(status_code=404, detail="Idea not found.")
    existing_slugs = {r[0] for r in db.query(Project.slug).all()}
    title = payload.title if payload else idea.title
    proj = Project(
        slug=make_unique_project_slug(title, existing_slugs),
        title=title,
        project_type=payload.project_type if payload else "Short film",
        short_description=(payload.short_description if payload else "") or idea.content[:280],
        genre=payload.genre if payload else "",
        language=payload.language if payload else "Tenglish",
        status="Developing",
    )
    db.add(proj)
    db.flush()
    bootstrap_project_defaults(db, proj, create_skeleton=True)
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == proj.id).first()
    if foundation:
        foundation.core_idea = idea.content or idea.title
    idea.project_id = proj.id
    idea.converted_project_id = proj.id
    db.commit()
    db.refresh(proj)
    return ProjectOut.model_validate(proj)


# --- STORY FOUNDATION ---
@router.get("/projects/{project_id}/foundation", response_model=StoryFoundationOut)
def get_foundation(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    found = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    if not found:
        found = StoryFoundation(project_id=project_id)
        db.add(found)
        db.commit()
        db.refresh(found)
    return StoryFoundationOut.model_validate(found)


@router.put("/projects/{project_id}/foundation", response_model=StoryFoundationOut)
def upsert_foundation(project_id: str, payload: StoryFoundationUpdate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    found = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    if not found:
        found = StoryFoundation(project_id=project_id)
        db.add(found)
    for k, v in payload.model_dump().items():
        setattr(found, k, v)
    found.sync_version += 1
    log_activity(db, project_id, "Story Lab", "foundation_saved", "Updated Story Foundation.")
    db.commit()
    db.refresh(found)
    return StoryFoundationOut.model_validate(found)


# --- SNOWFLAKE METHOD ---
@router.get("/projects/{project_id}/snowflake", response_model=list[SnowflakeStageOut])
def list_snowflake_stages(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    stages = (
        db.query(SnowflakeStage)
        .filter(SnowflakeStage.project_id == project_id)
        .order_by(SnowflakeStage.stage_number)
        .all()
    )
    existing_nums = {s.stage_number for s in stages}
    missing = [pair for pair in SNOWFLAKE_STAGE_TITLES if pair[0] not in existing_nums]
    if missing:
        for num, title in missing:
            db.add(SnowflakeStage(project_id=project_id, stage_number=num, title=title))
        db.commit()
        stages = (
            db.query(SnowflakeStage)
            .filter(SnowflakeStage.project_id == project_id)
            .order_by(SnowflakeStage.stage_number)
            .all()
        )
    return [SnowflakeStageOut.model_validate(s) for s in stages]


@router.put("/projects/{project_id}/snowflake/{stage_number}", response_model=SnowflakeStageOut)
def save_snowflake_stage(
    project_id: str,
    stage_number: int,
    payload: SnowflakeStageUpdate,
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    if stage_number < 1 or stage_number > 10:
        raise HTTPException(status_code=400, detail="Stage number must be between 1 and 10.")
    stage = (
        db.query(SnowflakeStage)
        .filter(SnowflakeStage.project_id == project_id, SnowflakeStage.stage_number == stage_number)
        .first()
    )
    if not stage:
        default_title = dict(SNOWFLAKE_STAGE_TITLES)[stage_number]
        stage = SnowflakeStage(project_id=project_id, stage_number=stage_number, title=default_title)
        db.add(stage)
    if payload.title:
        stage.title = payload.title
    stage.content = payload.content
    stage.notes = payload.notes
    stage.content_json = payload.content_json
    if payload.status in ("not_started", "draft", "locked"):
        stage.status = payload.status
    elif payload.is_completed:
        stage.status = "locked"
    elif payload.content.strip():
        stage.status = "draft"
    stage.is_completed = bool(payload.is_completed or stage.status == "locked")
    log_activity(db, project_id, "Story Lab", "snowflake_saved", f"Saved Snowflake Stage {stage_number}: {stage.title}.")
    db.commit()
    db.refresh(stage)
    return SnowflakeStageOut.model_validate(stage)


# --- CHARACTERS & RELATIONSHIPS ---
@router.get("/projects/{project_id}/characters", response_model=list[CharacterOut])
def list_characters(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    chars = (
        db.query(Character)
        .filter(Character.project_id == project_id)
        .order_by(Character.sort_order, Character.created_at)
        .all()
    )
    return [CharacterOut.model_validate(c) for c in chars]


@router.post("/projects/{project_id}/characters", response_model=CharacterOut, status_code=201)
def create_character(project_id: str, payload: CharacterCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    count = db.query(Character).filter(Character.project_id == project_id).count()
    char = Character(project_id=project_id, sort_order=count, **payload.model_dump())
    db.add(char)
    log_activity(db, project_id, "Story Lab", "character_created", f"Created character '{char.name}'.")
    db.commit()
    db.refresh(char)
    return CharacterOut.model_validate(char)


@router.patch("/characters/{character_id}", response_model=CharacterOut)
def update_character(character_id: str, payload: CharacterUpdate, db: Session = Depends(get_db)):
    char = db.query(Character).filter(Character.id == character_id).first()
    if not char:
        raise HTTPException(status_code=404, detail="Character not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(char, k, v)
    db.commit()
    db.refresh(char)
    return CharacterOut.model_validate(char)


@router.post("/characters/{character_id}/image", response_model=CharacterOut)
async def upload_character_image(
    character_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    char = db.query(Character).filter(Character.id == character_id).first()
    if not char:
        raise HTTPException(status_code=404, detail="Character not found.")
    proj = get_project_or_404(db, char.project_id)
    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "assets", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif"}
    )
    char.reference_image_path = rel_path
    db.commit()
    db.refresh(char)
    return CharacterOut.model_validate(char)


@router.delete("/characters/{character_id}")
def delete_character(character_id: str, db: Session = Depends(get_db)):
    char = db.query(Character).filter(Character.id == character_id).first()
    if not char:
        raise HTTPException(status_code=404, detail="Character not found.")
    db.delete(char)
    db.commit()
    return {"deleted": True}


@router.get("/projects/{project_id}/relationships", response_model=list[RelationshipOut])
def list_relationships(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    rels = db.query(CharacterRelationship).filter(CharacterRelationship.project_id == project_id).all()
    return [RelationshipOut.model_validate(r) for r in rels]


@router.post("/projects/{project_id}/relationships", response_model=RelationshipOut, status_code=201)
def create_relationship(project_id: str, payload: RelationshipCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    data = payload.model_dump()
    if not data.get("label"):
        data["label"] = data.get("relationship_type") or data.get("bond_type") or "Friends"
    if not data.get("relationship_type"):
        data["relationship_type"] = data["label"]
    rel = CharacterRelationship(project_id=project_id, **data)
    db.add(rel)
    db.commit()
    db.refresh(rel)
    return RelationshipOut.model_validate(rel)


@router.patch("/relationships/{rel_id}", response_model=RelationshipOut)
def update_relationship(rel_id: str, payload: RelationshipUpdate, db: Session = Depends(get_db)):
    rel = db.query(CharacterRelationship).filter(CharacterRelationship.id == rel_id).first()
    if not rel:
        raise HTTPException(status_code=404, detail="Relationship not found.")
    updates = payload.model_dump(exclude_unset=True)
    if "label" in updates and "relationship_type" not in updates and updates["label"]:
        updates["relationship_type"] = updates["label"]
    for k, v in updates.items():
        setattr(rel, k, v)
    db.commit()
    db.refresh(rel)
    return RelationshipOut.model_validate(rel)


@router.delete("/relationships/{rel_id}")
def delete_relationship(rel_id: str, db: Session = Depends(get_db)):
    rel = db.query(CharacterRelationship).filter(CharacterRelationship.id == rel_id).first()
    if not rel:
        raise HTTPException(status_code=404, detail="Relationship not found.")
    db.delete(rel)
    db.commit()
    return {"deleted": True}


# --- WORLD BUILDING ---
@router.get("/projects/{project_id}/world", response_model=list[WorldItemOut])
def list_world_items(project_id: str, item_type: str = "", db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    q = db.query(WorldItem).filter(WorldItem.project_id == project_id)
    if item_type:
        q = q.filter(WorldItem.item_type == item_type)
    return [WorldItemOut.model_validate(w) for w in q.order_by(WorldItem.updated_at.desc()).all()]


@router.post("/projects/{project_id}/world", response_model=WorldItemOut, status_code=201)
def create_world_item(project_id: str, payload: WorldItemCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    item = WorldItem(project_id=project_id, **payload.model_dump())
    db.add(item)
    log_activity(db, project_id, "Story Lab", "world_item_created", f"Added world item '{item.name}'.")
    db.commit()
    db.refresh(item)
    return WorldItemOut.model_validate(item)


@router.patch("/world/{item_id}", response_model=WorldItemOut)
def update_world_item(item_id: str, payload: WorldItemUpdate, db: Session = Depends(get_db)):
    item = db.query(WorldItem).filter(WorldItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="World item not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(item, k, v)
    db.commit()
    db.refresh(item)
    return WorldItemOut.model_validate(item)


@router.post("/world/{item_id}/image", response_model=WorldItemOut)
async def upload_world_image(
    item_id: str, file: UploadFile = File(...), db: Session = Depends(get_db)
):
    item = db.query(WorldItem).filter(WorldItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="World item not found.")
    proj = get_project_or_404(db, item.project_id)
    rel_path, _, _, _ = await save_uploaded_file(
        proj.slug, "assets", file, allowed_exts={".png", ".jpg", ".jpeg", ".webp", ".gif"}
    )
    item.reference_image_path = rel_path
    db.commit()
    db.refresh(item)
    return WorldItemOut.model_validate(item)


@router.delete("/world/{item_id}")
def delete_world_item(item_id: str, db: Session = Depends(get_db)):
    item = db.query(WorldItem).filter(WorldItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="World item not found.")
    db.delete(item)
    db.commit()
    return {"deleted": True}


# --- STORYLINES & PLOT ---
@router.get("/projects/{project_id}/storylines", response_model=list[StorylineOut])
def list_storylines(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    items = db.query(Storyline).filter(Storyline.project_id == project_id).order_by(Storyline.created_at).all()
    return [StorylineOut.model_validate(s) for s in items]


@router.post("/projects/{project_id}/storylines", response_model=StorylineOut, status_code=201)
def create_storyline(project_id: str, payload: StorylineCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    item = Storyline(project_id=project_id, **payload.model_dump())
    db.add(item)
    log_activity(db, project_id, "Story Lab", "storyline_created", f"Added storyline '{item.title}'.")
    db.commit()
    db.refresh(item)
    return StorylineOut.model_validate(item)


@router.patch("/storylines/{storyline_id}", response_model=StorylineOut)
def update_storyline(storyline_id: str, payload: StorylineUpdate, db: Session = Depends(get_db)):
    item = db.query(Storyline).filter(Storyline.id == storyline_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Storyline not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(item, k, v)
    db.commit()
    db.refresh(item)
    return StorylineOut.model_validate(item)


@router.delete("/storylines/{storyline_id}")
def delete_storyline(storyline_id: str, db: Session = Depends(get_db)):
    item = db.query(Storyline).filter(Storyline.id == storyline_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Storyline not found.")
    db.delete(item)
    db.commit()
    return {"deleted": True}
