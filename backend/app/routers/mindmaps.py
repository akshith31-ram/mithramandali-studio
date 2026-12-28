from __future__ import annotations

import base64
import json
import uuid
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.mind_studio import MindMapBoard, MindMapSketch
from app.models.planning import Act, Beat
from app.models.screenplay import Scene, SceneElement
from app.models.visual_prod import Shot
from app.routers.projects import get_project_or_404
from app.services.ai_service import (
    braindump_to_mind_subtree,
    expand_mind_map_node,
    gather_project_context,
)
from app.services.google_workspace.docs_service import docs_service
from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.sync_service import (
    _find_link,
    _parse_metadata,
    _sha256,
    _upsert_link,
    get_project_workspace_summary,
    serialize_link,
)
from app.services.project_bootstrap import log_activity

router = APIRouter(prefix="/api", tags=["mind-studio"])

MAX_IMPORT_BYTES = 5 * 1024 * 1024


def _make_node(
    node_id: str,
    label: str,
    x: int,
    y: int,
    *,
    node_type: str = "ideaNode",
    category: str = "Idea",
    color: str = "#D1A75A",
    notes: str = "",
    tags: Optional[list[str]] = None,
    is_root: bool = False,
) -> dict[str, Any]:
    return {
        "id": node_id,
        "type": node_type,
        "position": {"x": x, "y": y},
        "data": {
            "label": label,
            "category": category,
            "color": color,
            "branchColor": color,
            "notes": notes,
            "tags": tags or [],
            **({"isRoot": True} if is_root else {}),
        },
    }


def _template_graph(template_key: str, board_title: str, project_title: str) -> str:
    center_label = project_title or board_title or "Central Film Concept"
    root_id = "node_root"

    if template_key == "empty":
        return json.dumps(
            {
                "nodes": [],
                "edges": [],
                "viewport": {"x": 0, "y": 0, "zoom": 1},
                "collapsedNodeIds": [],
                "layoutMode": "LR",
            }
        )

    if template_key == "blank_root":
        return json.dumps(
            {
                "nodes": [
                    _make_node(
                        root_id,
                        center_label,
                        80,
                        220,
                        category="Main idea",
                        color="#8F171B",
                        notes="Press Tab to add a child branch, Enter for sibling, or double-click to edit.",
                        tags=["Root"],
                        is_root=True,
                    )
                ],
                "edges": [],
                "viewport": {"x": 0, "y": 0, "zoom": 1},
                "collapsedNodeIds": [],
                "layoutMode": "LR",
            }
        )

    if template_key == "short_film_beats":
        nodes = [
            _make_node(
                root_id,
                center_label,
                60,
                260,
                category="Main idea",
                color="#8F171B",
                notes="Short film narrative spine",
                tags=["Root", "Beats"],
                is_root=True,
            ),
            _make_node("b_hook", "Cold Open / Hook", 380, 40, category="Plot point", color="#D1A75A", notes="First 15s visual/conflict grab", tags=["Hook"]),
            _make_node("b_hook_sub", "Immediate Stakes", 700, 40, category="Conflict", color="#D1A75A", notes="What goes wrong in frame 1?"),
            _make_node("b_inciting", "Inciting Incident", 380, 160, category="Plot point", color="#3EA373", notes="The moment normal life breaks", tags=["Act 1"]),
            _make_node("b_mid", "Midpoint Reversal", 380, 280, category="Conflict", color="#22B8CF", notes="New truth raises tension 2x", tags=["Act 2"]),
            _make_node("b_climax", "Climax & Choice", 380, 400, category="Scene", color="#A855F7", notes="Irreversible showdown", tags=["Climax"]),
            _make_node("b_payoff", "Final Image / Payoff", 380, 520, category="Visual idea", color="#E08E45", notes="Closing resonance frame", tags=["Ending"]),
        ]
        edges = [
            {"id": "e-root-hook", "source": root_id, "target": "b_hook", "type": "default"},
            {"id": "e-hook-sub", "source": "b_hook", "target": "b_hook_sub", "type": "default"},
            {"id": "e-root-inciting", "source": root_id, "target": "b_inciting", "type": "default"},
            {"id": "e-root-mid", "source": root_id, "target": "b_mid", "type": "default"},
            {"id": "e-root-climax", "source": root_id, "target": "b_climax", "type": "default"},
            {"id": "e-root-payoff", "source": root_id, "target": "b_payoff", "type": "default"},
        ]
        return json.dumps({"nodes": nodes, "edges": edges, "viewport": {"x": 0, "y": 0, "zoom": 1}, "collapsedNodeIds": [], "layoutMode": "LR"})

    if template_key == "character_conflict":
        nodes = [
            _make_node(root_id, f"{center_label} — Character Web", 60, 220, category="Main idea", color="#8F171B", tags=["Cast"], is_root=True),
            _make_node("c_protag", "Protagonist Want vs Need", 380, 60, category="Character", color="#D1A75A", notes="External goal vs internal flaw"),
            _make_node("c_antag", "Antagonist / Pressure Force", 380, 190, category="Conflict", color="#8F171B", notes="Why they collide directly"),
            _make_node("c_foil", "Key Ally / Foil", 380, 320, category="Character", color="#3EA373", notes="Tenglish banter / contrast"),
            _make_node("c_secret", "Hidden Friction & Turn", 380, 450, category="Plot point", color="#A855F7", notes="Unspoken secret waiting to detonate"),
        ]
        edges = [
            {"id": "e-c1", "source": root_id, "target": "c_protag", "type": "default"},
            {"id": "e-c2", "source": root_id, "target": "c_antag", "type": "default"},
            {"id": "e-c3", "source": root_id, "target": "c_foil", "type": "default"},
            {"id": "e-c4", "source": root_id, "target": "c_secret", "type": "default"},
        ]
        return json.dumps({"nodes": nodes, "edges": edges, "viewport": {"x": 0, "y": 0, "zoom": 1}, "collapsedNodeIds": [], "layoutMode": "LR"})

    if template_key == "visual_scene_breakdown":
        nodes = [
            _make_node(root_id, f"{center_label} — Visual Bible", 60, 220, category="Main idea", color="#8F171B", tags=["Lookdev"], is_root=True),
            _make_node("v_loc", "Locations & Atmosphere", 380, 60, category="Location", color="#3EA373", notes="Practical spaces & texture"),
            _make_node("v_light", "Lighting & Color Script", 380, 180, category="Visual idea", color="#D1A75A", notes="Warm tungsten vs cool shadows"),
            _make_node("v_cam", "Camera Grammar & Lenses", 380, 300, category="Shot", color="#22B8CF", notes="Wide vs tight hand-held energy"),
            _make_node("v_sketch", "Key Frame Blocking Sketch", 700, 300, node_type="sketchNode", category="Visual idea", color="#22B8CF", notes="Click Draw / Edit to block camera"),
        ]
        edges = [
            {"id": "e-v1", "source": root_id, "target": "v_loc", "type": "default"},
            {"id": "e-v2", "source": root_id, "target": "v_light", "type": "default"},
            {"id": "e-v3", "source": root_id, "target": "v_cam", "type": "default"},
            {"id": "e-v4", "source": "v_cam", "target": "v_sketch", "type": "default"},
        ]
        return json.dumps({"nodes": nodes, "edges": edges, "viewport": {"x": 0, "y": 0, "zoom": 1}, "collapsedNodeIds": [], "layoutMode": "LR"})

    if template_key == "teaser_sfx_map":
        nodes = [
            _make_node(root_id, f"{center_label} — 30s Teaser Map", 60, 220, category="Main idea", color="#8F171B", tags=["Teaser", "SFX"], is_root=True),
            _make_node("t_hook", "0–5s Hook Frame", 380, 60, category="Shot", color="#D1A75A", notes="Instant curiosity visual + cold audio cut"),
            _make_node("t_rhythm", "5–15s Beat & SFX Hits", 380, 180, category="Visual idea", color="#22B8CF", notes="Quick cuts synced to percussive hits"),
            _make_node("t_dialogue", "15–25s Tenglish Punch / Rise", 380, 300, category="Dialogue", color="#3EA373", notes="One killer line before music drop"),
            _make_node("t_drop", "25–30s Title Drop & Silence", 380, 420, category="Plot point", color="#8F171B", notes="Hard smash cut to title card"),
        ]
        edges = [
            {"id": "e-t1", "source": root_id, "target": "t_hook", "type": "default"},
            {"id": "e-t2", "source": root_id, "target": "t_rhythm", "type": "default"},
            {"id": "e-t3", "source": root_id, "target": "t_dialogue", "type": "default"},
            {"id": "e-t4", "source": root_id, "target": "t_drop", "type": "default"},
        ]
        return json.dumps({"nodes": nodes, "edges": edges, "viewport": {"x": 0, "y": 0, "zoom": 1}, "collapsedNodeIds": [], "layoutMode": "LR"})

    # Default backward-compatible 4-node starter graph
    b1, b2, b3 = "node_premise", "node_chars", "node_visual"
    payload = {
        "nodes": [
            _make_node(
                root_id,
                board_title or center_label,
                80,
                220,
                category="Main idea",
                color="#8F171B",
                notes="Double-click to rename. Press Tab to add a child branch, Enter for sibling.",
                tags=["Root"],
                is_root=True,
            ),
            _make_node(b1, "Story Hooks & Stakes", 400, 80, category="Plot point", color="#D1A75A", tags=["Act 1"]),
            _make_node(b2, "Character Dynamics", 400, 220, category="Character", color="#3EA373", tags=["Cast"]),
            _make_node(b3, "Key Visual Setpieces", 400, 360, category="Visual idea", color="#22B8CF", tags=["Visual"]),
        ],
        "edges": [
            {"id": f"e-{root_id}-{b1}", "source": root_id, "target": b1, "type": "default"},
            {"id": f"e-{root_id}-{b2}", "source": root_id, "target": b2, "type": "default"},
            {"id": f"e-{root_id}-{b3}", "source": root_id, "target": b3, "type": "default"},
        ],
        "viewport": {"x": 0, "y": 0, "zoom": 1},
        "collapsedNodeIds": [],
        "layoutMode": "LR",
    }
    return json.dumps(payload)


def _default_starter_graph(title: str) -> str:
    return _template_graph("default", title, title)


def _serialize_sketch(sk: MindMapSketch) -> dict[str, Any]:
    return {
        "id": sk.id,
        "board_id": sk.board_id,
        "node_id": sk.node_id,
        "title": sk.title,
        "scene_json": sk.scene_json,
        "svg_preview": sk.svg_preview,
        "updated_at": sk.updated_at.isoformat() if sk.updated_at else None,
    }


def _is_google_connected() -> bool:
    return bool(oauth_manager.get_public_status().get("connected"))


def _board_workspace_status(db: Session, board: MindMapBoard) -> dict[str, Any]:
    connected = _is_google_connected()
    folder_link = _find_link(db, board.project_id, "project_folder", "root")
    outline_link = _find_link(db, board.project_id, "mind_map_outline_doc", board.id)
    drive_folder_id = ""
    if folder_link:
        meta = _parse_metadata(folder_link.metadata_json)
        drive_folder_id = str(
            (meta.get("subfolders") or {}).get("exports")
            or (meta.get("subfolders") or {}).get("scripts")
            or folder_link.google_resource_id
            or ""
        )
    return {
        "connected": connected,
        "drive_linked": bool(folder_link),
        "drive_folder_id": drive_folder_id,
        "outline_doc_link": serialize_link(outline_link) if outline_link else None,
    }


def _serialize_board(db: Session, board: MindMapBoard, include_sketches: bool = True) -> dict[str, Any]:
    sketches_map: dict[str, Any] = {}
    if include_sketches:
        rows = db.query(MindMapSketch).filter(MindMapSketch.board_id == board.id).all()
        for sk in rows:
            sketches_map[sk.node_id] = _serialize_sketch(sk)
    return {
        "id": board.id,
        "project_id": board.project_id,
        "title": board.title,
        "description": board.description or "",
        "board_tags_json": board.board_tags_json or "[]",
        "sort_order": board.sort_order or 0,
        "graph_json": board.graph_json,
        "whiteboard_json": board.whiteboard_json,
        "sketches": sketches_map,
        "workspace_status": _board_workspace_status(db, board),
        "created_at": board.created_at.isoformat() if board.created_at else None,
        "updated_at": board.updated_at.isoformat() if board.updated_at else None,
    }


class BoardCreatePayload(BaseModel):
    project_id: str
    title: str = "New Brainstorm Board"
    template_key: Literal[
        "default",
        "empty",
        "blank_root",
        "short_film_beats",
        "character_conflict",
        "visual_scene_breakdown",
        "teaser_sfx_map",
    ] = "default"
    description: str = ""
    board_tags_json: str = "[]"
    graph_json: Optional[str] = None
    whiteboard_json: str = "{}"


class BoardUpdatePayload(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    board_tags_json: Optional[str] = None
    sort_order: Optional[int] = None
    graph_json: Optional[str] = None
    whiteboard_json: Optional[str] = None


class SketchUpsertPayload(BaseModel):
    title: str = "Visual Sketch"
    scene_json: str = "{}"
    svg_preview: str = ""


class AIExpandPayload(BaseModel):
    node_id: str
    node_text: str
    ancestor_path: list[str] = Field(default_factory=list)
    expand_mode: Literal["ideas", "scenes", "beats", "shots"] = "ideas"


class AIBraindumpPayload(BaseModel):
    raw_notes: str = Field(min_length=1, max_length=20000)
    target_parent_id: Optional[str] = None
    target_parent_label: str = ""


class ImportPayload(BaseModel):
    format: Literal["json", "markdown_tree", "excalidraw"]
    raw_content: str = Field(min_length=1)


class PromoteNodePayload(BaseModel):
    node_id: str
    target_type: Literal["scene", "shot", "beat"]
    title: str
    notes: str = ""


class DriveSnapshotPayload(BaseModel):
    filename: str
    mime_type: str = "image/png"
    content_base64: str


class OutlineDocPushPayload(BaseModel):
    outline_markdown: str = Field(min_length=1)


@router.get("/mindmaps")
def list_mindmap_boards(project_id: str = Query(...), db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    boards = (
        db.query(MindMapBoard)
        .filter(MindMapBoard.project_id == project_id)
        .order_by(MindMapBoard.sort_order.asc(), MindMapBoard.created_at.asc())
        .all()
    )
    return [_serialize_board(db, b, include_sketches=True) for b in boards]


@router.post("/mindmaps", status_code=201)
def create_mindmap_board(payload: BoardCreatePayload, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, payload.project_id)
    title = payload.title.strip() or "Untitled Mind Studio Board"
    existing_count = db.query(MindMapBoard).filter(MindMapBoard.project_id == payload.project_id).count()
    board = MindMapBoard(
        project_id=payload.project_id,
        title=title,
        description=payload.description,
        board_tags_json=payload.board_tags_json,
        sort_order=existing_count,
        graph_json=payload.graph_json or _template_graph(payload.template_key, title, proj.title),
        whiteboard_json=payload.whiteboard_json or "{}",
    )
    db.add(board)
    log_activity(db, payload.project_id, "Mind Studio", "board_created", f"Created Mind Studio board '{title}'.")
    db.commit()
    db.refresh(board)
    return _serialize_board(db, board, include_sketches=True)


@router.get("/mindmaps/{board_id}")
def get_mindmap_board(board_id: str, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    return _serialize_board(db, board, include_sketches=True)


def _apply_board_updates(board: MindMapBoard, payload: BoardUpdatePayload, db: Session) -> dict[str, Any]:
    if payload.title is not None and payload.title.strip():
        board.title = payload.title.strip()
    if payload.description is not None:
        board.description = payload.description
    if payload.board_tags_json is not None:
        board.board_tags_json = payload.board_tags_json
    if payload.sort_order is not None:
        board.sort_order = payload.sort_order
    if payload.graph_json is not None:
        board.graph_json = payload.graph_json
    if payload.whiteboard_json is not None:
        board.whiteboard_json = payload.whiteboard_json
    board.sync_version += 1
    db.commit()
    db.refresh(board)
    return _serialize_board(db, board, include_sketches=True)


@router.put("/mindmaps/{board_id}")
def update_mindmap_board(board_id: str, payload: BoardUpdatePayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    return _apply_board_updates(board, payload, db)


@router.patch("/mindmaps/{board_id}")
def patch_mindmap_board(board_id: str, payload: BoardUpdatePayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    return _apply_board_updates(board, payload, db)


@router.post("/mindmaps/{board_id}/duplicate", status_code=201)
def duplicate_mindmap_board(board_id: str, db: Session = Depends(get_db)):
    source = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    count = db.query(MindMapBoard).filter(MindMapBoard.project_id == source.project_id).count()
    clone = MindMapBoard(
        project_id=source.project_id,
        title=f"{source.title} (Copy)"[:180],
        description=source.description,
        board_tags_json=source.board_tags_json,
        sort_order=count,
        graph_json=source.graph_json,
        whiteboard_json=source.whiteboard_json,
    )
    db.add(clone)
    db.flush()

    source_sketches = db.query(MindMapSketch).filter(MindMapSketch.board_id == source.id).all()
    for sk in source_sketches:
        db.add(
            MindMapSketch(
                board_id=clone.id,
                node_id=sk.node_id,
                title=sk.title,
                scene_json=sk.scene_json,
                svg_preview=sk.svg_preview,
            )
        )
    log_activity(db, source.project_id, "Mind Studio", "board_duplicated", f"Duplicated Mind Studio board '{source.title}'.")
    db.commit()
    db.refresh(clone)
    return _serialize_board(db, clone, include_sketches=True)


@router.delete("/mindmaps/{board_id}")
def delete_mindmap_board(board_id: str, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    db.delete(board)
    db.commit()
    return {"deleted": True, "id": board_id}


@router.put("/mindmaps/{board_id}/sketches/{node_id}")
def upsert_node_sketch(
    board_id: str,
    node_id: str,
    payload: SketchUpsertPayload,
    db: Session = Depends(get_db),
):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    sk = (
        db.query(MindMapSketch)
        .filter(MindMapSketch.board_id == board_id, MindMapSketch.node_id == node_id)
        .first()
    )
    if not sk:
        sk = MindMapSketch(
            board_id=board_id,
            node_id=node_id,
            title=payload.title.strip() or "Sketch",
            scene_json=payload.scene_json,
            svg_preview=payload.svg_preview,
        )
        db.add(sk)
    else:
        sk.title = payload.title.strip() or sk.title
        sk.scene_json = payload.scene_json
        sk.svg_preview = payload.svg_preview
        sk.sync_version += 1
    db.commit()
    db.refresh(sk)
    return _serialize_sketch(sk)


@router.delete("/mindmaps/{board_id}/sketches/{node_id}")
def delete_node_sketch(board_id: str, node_id: str, db: Session = Depends(get_db)):
    sk = (
        db.query(MindMapSketch)
        .filter(MindMapSketch.board_id == board_id, MindMapSketch.node_id == node_id)
        .first()
    )
    if sk:
        db.delete(sk)
        db.commit()
    return {"deleted": True}


@router.post("/mindmaps/{board_id}/ai-expand")
async def ai_expand_node(board_id: str, payload: AIExpandPayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    project_context, _ = gather_project_context(db, board.project_id)
    return await expand_mind_map_node(
        node_text=payload.node_text,
        ancestor_path=payload.ancestor_path,
        expand_mode=payload.expand_mode,
        project_context=project_context,
    )


@router.post("/mindmaps/{board_id}/ai-braindump")
async def ai_braindump_to_subtree(board_id: str, payload: AIBraindumpPayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    project_context, _ = gather_project_context(db, board.project_id)
    return await braindump_to_mind_subtree(
        raw_notes=payload.raw_notes,
        target_parent_label=payload.target_parent_label,
        project_context=project_context,
    )


def _parse_markdown_tree_lines(raw_md: str, fallback_title: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    lines = [ln for ln in raw_md.splitlines() if ln.strip()]
    if not lines:
        raise HTTPException(status_code=400, detail="Markdown outline cannot be empty.")

    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []
    stack: list[tuple[int, str]] = []
    root_id = f"md_root_{uuid.uuid4().hex[:6]}"
    root_created = False

    for idx, raw_ln in enumerate(lines):
        stripped = raw_ln.strip()
        heading_match = stripped.startswith("#")
        if heading_match:
            hashes = len(stripped) - len(stripped.lstrip("#"))
            text = stripped.lstrip("#").strip()
            depth = hashes - 1
        elif stripped.startswith(("- ", "* ")):
            leading_spaces = len(raw_ln) - len(raw_ln.lstrip(" \t"))
            depth = (leading_spaces // 2) + 1
            text = stripped[2:].strip()
        else:
            depth = 1 if root_created else 0
            text = stripped

        clean_label = text.replace("**", "").strip()
        if not clean_label:
            continue
        notes = ""
        if " — " in clean_label:
            parts = clean_label.split(" — ", 1)
            clean_label = parts[0].strip()
            notes = parts[1].strip()

        if not root_created and depth == 0:
            root_created = True
            nodes.append(_make_node(root_id, clean_label[:120], 80, 220, category="Main idea", color="#8F171B", notes=notes, is_root=True))
            stack = [(0, root_id)]
            continue

        if not root_created:
            root_created = True
            nodes.append(_make_node(root_id, fallback_title[:120], 80, 220, category="Main idea", color="#8F171B", is_root=True))
            stack = [(0, root_id)]

        nid = f"md_{idx}_{uuid.uuid4().hex[:5]}"
        nodes.append(_make_node(nid, clean_label[:120], 80 + depth * 280, 80 + (idx % 6) * 100, notes=notes))
        while stack and stack[-1][0] >= depth:
            stack.pop()
        parent_id = stack[-1][1] if stack else root_id
        edges.append({"id": f"e-{parent_id}-{nid}", "source": parent_id, "target": nid, "type": "default"})
        stack.append((depth, nid))

    if not nodes:
        raise HTTPException(status_code=400, detail="No valid outline items found in Markdown.")
    return nodes, edges


@router.post("/mindmaps/{board_id}/import-payload")
def import_mindmap_payload(board_id: str, payload: ImportPayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")

    raw_bytes = payload.raw_content.encode("utf-8", errors="ignore")
    if len(raw_bytes) > MAX_IMPORT_BYTES:
        raise HTTPException(status_code=413, detail="Imported payload exceeds 5 MB limit.")

    if payload.format == "markdown_tree":
        nodes, edges = _parse_markdown_tree_lines(payload.raw_content, board.title)
        board.graph_json = json.dumps({"nodes": nodes, "edges": edges, "viewport": {"x": 0, "y": 0, "zoom": 1}, "collapsedNodeIds": [], "layoutMode": "LR"})
    elif payload.format == "json":
        try:
            parsed = json.loads(payload.raw_content)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid JSON payload: {exc}")
        if not isinstance(parsed, dict) or not isinstance(parsed.get("nodes"), list) or not isinstance(parsed.get("edges"), list):
            raise HTTPException(status_code=400, detail="Mind Studio JSON must contain 'nodes' and 'edges' arrays.")
        for n in parsed["nodes"]:
            if not isinstance(n, dict) or not isinstance(n.get("id"), str) or not isinstance(n.get("data"), dict):
                raise HTTPException(status_code=400, detail="Malformed node object inside imported JSON.")
        board.graph_json = json.dumps({
            "nodes": parsed["nodes"],
            "edges": parsed["edges"],
            "viewport": parsed.get("viewport") or {"x": 0, "y": 0, "zoom": 1},
            "collapsedNodeIds": parsed.get("collapsedNodeIds") or [],
            "layoutMode": parsed.get("layoutMode") or "LR",
        })
    elif payload.format == "excalidraw":
        try:
            parsed = json.loads(payload.raw_content)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid Excalidraw JSON: {exc}")
        if not isinstance(parsed, dict) or not isinstance(parsed.get("elements"), list):
            raise HTTPException(status_code=400, detail="Excalidraw payload must contain an 'elements' array.")
        board.whiteboard_json = json.dumps({
            "elements": parsed["elements"],
            "appState": parsed.get("appState") if isinstance(parsed.get("appState"), dict) else {},
            "files": parsed.get("files") if isinstance(parsed.get("files"), dict) else {},
        })

    board.sync_version += 1
    log_activity(db, board.project_id, "Mind Studio", "board_imported", f"Imported {payload.format} into '{board.title}'.")
    db.commit()
    db.refresh(board)
    return _serialize_board(db, board, include_sketches=True)


@router.post("/mindmaps/{board_id}/promote")
def promote_node_to_studio(board_id: str, payload: PromoteNodePayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")

    clean_title = payload.title.strip() or "Promoted Idea"
    if payload.target_type == "scene":
        count = db.query(Scene).filter(Scene.project_id == board.project_id).count()
        slug = clean_title.upper()
        if not slug.startswith(("INT.", "EXT.", "I/E.")):
            slug = f"INT. {slug} - DAY"
        sc = Scene(
            project_id=board.project_id,
            scene_number=count + 1,
            slugline=slug[:240],
            int_ext="INT.",
            location_text=clean_title[:160],
            time_of_day="DAY",
            description=payload.notes,
            sort_order=count,
        )
        db.add(sc)
        db.flush()
        db.add(
            SceneElement(
                scene_id=sc.id,
                element_type="action",
                content=payload.notes or f"Expanded from Mind Studio node: {clean_title}",
                sort_order=0,
            )
        )
        log_activity(db, board.project_id, "Mind Studio", "promoted_to_scene", f"Promoted '{clean_title}' to Scene {sc.scene_number}.")
        db.commit()
        return {
            "ok": True,
            "target_type": "scene",
            "record_id": sc.id,
            "label": f"Sc {sc.scene_number}: {sc.slugline}",
            "module": "screenplay",
        }

    if payload.target_type == "beat":
        act = db.query(Act).filter(Act.project_id == board.project_id).order_by(Act.sort_order).first()
        if not act:
            act = Act(project_id=board.project_id, title="Act 1", sort_order=0)
            db.add(act)
            db.flush()
        beat_count = db.query(Beat).filter(Beat.project_id == board.project_id).count()
        beat = Beat(
            project_id=board.project_id,
            act_id=act.id,
            title=clean_title[:200],
            description=payload.notes,
            story_purpose="From Mind Studio",
            status="Planned",
            color="#D1A75A",
            sort_order=beat_count,
        )
        db.add(beat)
        db.flush()
        log_activity(db, board.project_id, "Mind Studio", "promoted_to_beat", f"Promoted '{clean_title}' to Beat Board.")
        db.commit()
        return {
            "ok": True,
            "target_type": "beat",
            "record_id": beat.id,
            "label": f"Beat: {beat.title}",
            "module": "beat-board",
        }

    # Promote to Shot
    shot_count = db.query(Shot).filter(Shot.project_id == board.project_id).count()
    sh = Shot(
        project_id=board.project_id,
        shot_number=f"{shot_count + 1}A",
        scene_number_label="1",
        title=clean_title[:200],
        description=payload.notes,
        action=payload.notes,
        sort_order=shot_count,
    )
    db.add(sh)
    db.flush()
    log_activity(db, board.project_id, "Mind Studio", "promoted_to_shot", f"Promoted '{clean_title}' to Shot {sh.shot_number}.")
    db.commit()
    return {
        "ok": True,
        "target_type": "shot",
        "record_id": sh.id,
        "label": f"Shot {sh.shot_number}: {sh.title}",
        "module": "shot-list",
    }


@router.post("/mindmaps/{board_id}/snapshot-drive")
async def save_snapshot_to_drive(board_id: str, payload: DriveSnapshotPayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")

    if not _is_google_connected():
        return {
            "ok": False,
            "offline": True,
            "connected": False,
            "error": "Offline / Google Workspace not connected. Connect in Settings to upload snapshots to Drive.",
        }

    raw_b64 = payload.content_base64.split(",", 1)[-1].strip()
    try:
        raw_bytes = base64.b64decode(raw_b64)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 snapshot content.")

    summary = get_project_workspace_summary(db, board.project_id)
    folder_id = ""
    if summary.get("folders"):
        exports_fld = summary["folders"].get("exports") or summary["folders"].get("references") or summary["folders"].get("root")
        if exports_fld:
            folder_id = exports_fld["google_resource_id"]

    return await drive_service.upload_file(
        name=payload.filename.strip() or f"{board.title}.png",
        content_bytes=raw_bytes,
        mime_type=payload.mime_type,
        parent_id=folder_id,
        description=f"Mind Studio snapshot for board '{board.title}'",
    )


@router.get("/mindmaps/{board_id}/google-docs/status")
def mind_outline_doc_status(board_id: str, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    return _board_workspace_status(db, board)


@router.post("/mindmaps/{board_id}/google-docs/push")
async def push_mind_outline_to_google_doc(board_id: str, payload: OutlineDocPushPayload, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")

    existing_link = _find_link(db, board.project_id, "mind_map_outline_doc", board.id)
    if not _is_google_connected():
        return {
            "ok": False,
            "offline": True,
            "connected": False,
            "link": serialize_link(existing_link) if existing_link else None,
            "message": "Offline / Google Workspace not connected. Outline stays saved locally in SQLite.",
        }

    content_hash = _sha256(payload.outline_markdown)
    if existing_link and existing_link.google_resource_id:
        upd = await docs_service.replace_doc_content(
            document_id=existing_link.google_resource_id,
            full_text=payload.outline_markdown,
        )
        if not upd.get("ok"):
            return {"ok": False, "offline": False, "connected": True, "error": upd.get("error"), "link": serialize_link(existing_link)}
        link = _upsert_link(
            db,
            project_id=board.project_id,
            entity_type="mind_map_outline_doc",
            local_entity_id=board.id,
            google_resource_id=existing_link.google_resource_id,
            google_parent_id=existing_link.google_parent_id,
            google_url=existing_link.google_url or f"https://docs.google.com/document/d/{existing_link.google_resource_id}/edit",
            title=f"{board.title} — Outline",
            sync_status="synced",
            remote_revision_id=str((upd.get("data") or {}).get("revisionId") or ""),
            local_hash=content_hash,
        )
        db.commit()
        return {"ok": True, "reused": True, "link": serialize_link(link), "message": "Updated linked Mind Outline Google Doc."}

    folder_link = _find_link(db, board.project_id, "project_folder", "root")
    parent_id = ""
    if folder_link:
        meta = _parse_metadata(folder_link.metadata_json)
        parent_id = str((meta.get("subfolders") or {}).get("scripts") or folder_link.google_resource_id or "")

    created = await docs_service.create_doc(
        title=f"{board.title} — Mind Outline",
        initial_text=payload.outline_markdown,
        folder_id=parent_id,
    )
    if not created.get("ok"):
        return {"ok": False, "offline": False, "connected": True, "error": created.get("error")}

    doc_id = created["data"]["documentId"]
    web_url = created["data"].get("webViewLink") or f"https://docs.google.com/document/d/{doc_id}/edit"
    link = _upsert_link(
        db,
        project_id=board.project_id,
        entity_type="mind_map_outline_doc",
        local_entity_id=board.id,
        google_resource_id=doc_id,
        google_parent_id=parent_id,
        google_url=web_url,
        title=f"{board.title} — Mind Outline",
        sync_status="synced",
        local_hash=content_hash,
    )
    db.commit()
    return {"ok": True, "reused": False, "link": serialize_link(link), "message": "Created and synced Mind Outline Google Doc."}


@router.post("/mindmaps/{board_id}/google-docs/pull-preview")
async def pull_preview_mind_outline_from_google_doc(board_id: str, db: Session = Depends(get_db)):
    board = db.query(MindMapBoard).filter(MindMapBoard.id == board_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Mind Studio board not found.")
    existing_link = _find_link(db, board.project_id, "mind_map_outline_doc", board.id)
    if not _is_google_connected():
        return {"ok": False, "offline": True, "message": "Offline / Google Workspace not connected."}
    if not existing_link or not existing_link.google_resource_id:
        return {"ok": False, "offline": False, "message": "No linked Outline Google Doc found for this board yet. Push Outline first."}
    res = await docs_service.read_doc(existing_link.google_resource_id)
    if not res.get("ok"):
        return {"ok": False, "error": res.get("error") or "Failed to read linked Google Doc."}
    data = res.get("data") or {}
    return {
        "ok": True,
        "document_id": data.get("documentId"),
        "title": data.get("title"),
        "markdown": data.get("markdown") or data.get("plainText") or "",
        "web_view_link": data.get("webViewLink") or existing_link.google_url,
    }
