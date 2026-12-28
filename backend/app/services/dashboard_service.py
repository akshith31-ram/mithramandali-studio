from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.models.audio_timeline import AudioMarker, AudioSection, AudioTrack
from app.models.mind_studio import MindMapBoard
from app.models.planning import Beat, MindMap, MindMapNode
from app.models.project import ActivityLog, Note
from app.models.screenplay import Scene, SceneElement
from app.models.story import Character, Idea, PlotBeat, StoryFoundation, WorldItem
from app.models.visual_prod import Asset, ProductionTask, Shot, StoryboardPanel

PLACEHOLDER_CHAR_RE = re.compile(r"^character\s*\d+$", re.IGNORECASE)

MODULE_ROUTE_MAP = {
    "Projects": "projects",
    "Story Lab": "story-lab",
    "Mind Studio": "mind-maps",
    "Mind Maps": "mind-maps",
    "Beat Board": "beat-board",
    "Screenplay": "screenplay",
    "Audio Studio": "audio-studio",
    "Timeline": "timeline",
    "Shot List": "shot-list",
    "Storyboard": "storyboard",
    "Production Manager": "production",
    "Production": "production",
    "Asset Library": "assets",
    "Assets": "assets",
    "Export Center": "export-center",
    "AI Assistant": "ai-assistant",
    "Google Workspace": "settings",
    "Settings": "settings",
}

CATEGORY_MODULE_MAP = {
    "story": {"Story Lab", "Mind Studio", "Mind Maps", "Beat Board"},
    "script": {"Screenplay"},
    "shots": {"Shot List"},
    "boards": {"Storyboard", "Mind Studio", "Mind Maps", "Beat Board"},
    "tasks": {"Production Manager", "Production"},
    "audio": {"Audio Studio", "Timeline"},
}


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _is_fleshed_character(c: Character) -> bool:
    if PLACEHOLDER_CHAR_RE.match((c.name or "").strip()):
        return False
    has_depth = any(
        bool((getattr(c, field, "") or "").strip())
        for field in ("backstory", "want", "need", "motivation", "personality", "dialogue_style")
    )
    return bool((c.name or "").strip()) and has_depth


def _count_mind_map_nodes(boards: list[MindMapBoard], legacy_maps_count: int, db: Session, project_id: str) -> int:
    total_nodes = 0
    for b in boards:
        try:
            parsed = json.loads(b.graph_json or "{}")
            nodes = parsed.get("nodes") or []
            if isinstance(nodes, list):
                total_nodes += len(nodes)
        except Exception:
            pass
    if legacy_maps_count > 0:
        total_nodes += db.query(MindMapNode).join(MindMap, MindMapNode.mind_map_id == MindMap.id).filter(MindMap.project_id == project_id).count()
    return total_nodes


def compute_project_readiness(db: Session, project_id: str) -> dict[str, Any]:
    chars = db.query(Character).filter(Character.project_id == project_id).all()
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    boards_mm = db.query(MindMapBoard).filter(MindMapBoard.project_id == project_id).all()
    legacy_mm = db.query(MindMap).filter(MindMap.project_id == project_id).count()
    beats = db.query(Beat).filter(Beat.project_id == project_id).all()
    plot_beats = db.query(PlotBeat).filter(PlotBeat.project_id == project_id).all()
    scenes = db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.scene_number).all()
    audio_tracks = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).count()
    audio_markers = db.query(AudioMarker).filter(AudioMarker.project_id == project_id).count()
    audio_sections = db.query(AudioSection).filter(AudioSection.project_id == project_id).count()
    shots = db.query(Shot).filter(Shot.project_id == project_id).all()
    panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).all()
    tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).all()
    assets_count = db.query(Asset).filter(Asset.project_id == project_id).count()
    ideas_count = db.query(Idea).filter(Idea.project_id == project_id).count()
    world_count = db.query(WorldItem).filter(WorldItem.project_id == project_id).count()

    # 1. Characters & Story Foundation (Weight 15)
    fleshed_chars = [c for c in chars if _is_fleshed_character(c)]
    placeholder_chars = [c for c in chars if not _is_fleshed_character(c)]
    has_foundation = bool(
        foundation
        and (
            (foundation.logline or "").strip()
            or (foundation.premise or "").strip()
            or (foundation.core_idea or "").strip()
        )
    )
    char_score = (5.0 if has_foundation else 0.0) + min(10.0, len(fleshed_chars) * 3.5 + min(2.0, len(placeholder_chars) * 1.0))

    # 2. Mind Maps (Weight 10)
    mind_maps_count = len(boards_mm) + legacy_mm
    mm_nodes = _count_mind_map_nodes(boards_mm, legacy_mm, db, project_id)
    if mind_maps_count == 0:
        mm_score = 0.0
    else:
        extra_nodes = max(0, mm_nodes - (4 if boards_mm else 0))
        mm_score = 2.5 + min(7.5, extra_nodes * 1.5 + (1.5 if mm_nodes > 0 else 0.0))

    # 3. Beats (Weight 12)
    beats_total = len(beats) + len(plot_beats)
    beats_locked = sum(
        1 for b in beats if (b.status or "").lower() in ("completed", "locked", "final", "done")
    ) + sum(
        1 for pb in plot_beats if (pb.status or "").lower() in ("completed", "locked", "final", "done")
    )
    beats_draft = max(0, beats_total - beats_locked)
    beats_score = min(12.0, beats_locked * 2.5 + min(6.0, beats_draft * 1.25))

    # 4. Screenplay Scenes (Weight 20) — drafts count capped so placeholder draft doesn't inflate readiness
    scenes_locked = 0
    scenes_draft = 0
    for sc in scenes:
        st = (sc.status or "Draft").strip().lower()
        if st in ("locked", "final", "approved"):
            scenes_locked += 1
        else:
            scenes_draft += 1
    nonempty_scenes = 0
    if scenes:
        sc_ids = [s.id for s in scenes]
        elem_counts: dict[str, int] = {}
        for el in db.query(SceneElement).filter(SceneElement.scene_id.in_(sc_ids)).all():
            if (el.content or "").strip():
                elem_counts[el.scene_id] = elem_counts.get(el.scene_id, 0) + 1
        nonempty_scenes = sum(1 for sc in scenes if elem_counts.get(sc.id, 0) >= 2 or bool((sc.description or "").strip()))
    scenes_score = min(
        20.0,
        scenes_locked * 5.0 + min(8.0, scenes_draft * 2.0) + min(4.0, nonempty_scenes * 1.0),
    )

    # 5. Audio & SFX (Weight 8)
    audio_cues = audio_markers + audio_sections
    audio_score = (4.0 if audio_tracks > 0 else 0.0) + min(4.0, audio_cues * 1.0)

    # 6. Shot List (Weight 15)
    shots_total = len(shots)
    shots_done = sum(1 for s in shots if (s.status or "").lower() in ("completed", "shot", "done", "ready"))
    shots_planned = max(0, shots_total - shots_done)
    shots_score = min(15.0, shots_done * 3.0 + min(8.0, shots_planned * 1.5))

    # 7. Storyboard (Weight 10)
    boards_total = len(panels)
    boards_with_art = sum(
        1
        for p in panels
        if bool((p.image_path or "").strip() or (p.sketch_data_url or "").strip() or (p.description or "").strip())
    )
    boards_score = min(10.0, boards_with_art * 2.5 + min(3.0, (boards_total - boards_with_art) * 1.0))

    # 8. Production Tasks (Weight 10)
    tasks_total = len(tasks)
    tasks_done = sum(1 for t in tasks if (t.status or "").lower() == "completed")
    tasks_pending = max(0, tasks_total - tasks_done)
    tasks_score = (10.0 * (tasks_done / tasks_total)) if tasks_total > 0 else 0.0

    stage_breakdown = [
        {
            "key": "characters",
            "index": "01",
            "label": "Characters",
            "route": "story-lab",
            "count": len(chars),
            "planned": len(placeholder_chars),
            "completed": len(fleshed_chars),
            "weight": 15,
            "score": round(char_score, 1),
            "sub_label": f"{len(fleshed_chars)} fleshed • {len(placeholder_chars)} placeholder",
            "gap": "Flesh out character bios & logline" if char_score < 12 else "Ready",
        },
        {
            "key": "mind_maps",
            "index": "02",
            "label": "Mind Maps",
            "route": "mind-maps",
            "count": mind_maps_count,
            "planned": mind_maps_count,
            "completed": 1 if mm_nodes >= 5 else 0,
            "weight": 10,
            "score": round(mm_score, 1),
            "sub_label": f"{mind_maps_count} boards • {mm_nodes} nodes",
            "gap": "Expand Mind Studio graph nodes" if mm_score < 7 else "Ready",
        },
        {
            "key": "beats",
            "index": "03",
            "label": "Beats",
            "route": "beat-board",
            "count": beats_total,
            "planned": beats_draft,
            "completed": beats_locked,
            "weight": 12,
            "score": round(beats_score, 1),
            "sub_label": f"{beats_locked} locked • {beats_draft} draft",
            "gap": "Lock act beat cards" if beats_score < 9 else "Ready",
        },
        {
            "key": "scenes",
            "index": "04",
            "label": "Scenes",
            "route": "screenplay",
            "count": len(scenes),
            "planned": scenes_draft,
            "completed": scenes_locked,
            "weight": 20,
            "score": round(scenes_score, 1),
            "sub_label": f"{scenes_locked} locked • {scenes_draft} draft",
            "gap": "Write & lock screenplay scenes" if scenes_score < 15 else "Ready",
        },
        {
            "key": "audio",
            "index": "05",
            "label": "Audio",
            "route": "audio-studio",
            "count": audio_tracks,
            "planned": audio_tracks,
            "completed": min(audio_tracks, 1) if audio_cues > 0 else 0,
            "weight": 8,
            "score": round(audio_score, 1),
            "sub_label": f"{audio_tracks} tracks • {audio_cues} cues",
            "gap": "Upload track & mark cues" if audio_score < 6 else "Ready",
        },
        {
            "key": "shots",
            "index": "06",
            "label": "Shots",
            "route": "shot-list",
            "count": shots_total,
            "planned": shots_planned,
            "completed": shots_done,
            "weight": 15,
            "score": round(shots_score, 1),
            "sub_label": f"{shots_done} ready • {shots_planned} planned",
            "gap": "Break scenes into shots" if shots_score < 10 else "Ready",
        },
        {
            "key": "boards",
            "index": "07",
            "label": "Boards",
            "route": "storyboard",
            "count": boards_total,
            "planned": max(0, boards_total - boards_with_art),
            "completed": boards_with_art,
            "weight": 10,
            "score": round(boards_score, 1),
            "sub_label": f"{boards_with_art} framed • {boards_total} total",
            "gap": "Attach frames to storyboard" if boards_score < 7 else "Ready",
        },
        {
            "key": "tasks",
            "index": "08",
            "label": "Tasks",
            "route": "production",
            "count": tasks_total,
            "planned": tasks_pending,
            "completed": tasks_done,
            "weight": 10,
            "score": round(tasks_score, 1),
            "sub_label": f"{tasks_done} done • {tasks_pending} pending",
            "gap": "Close open prep tasks" if tasks_total == 0 or tasks_pending > 0 else "All Done",
        },
    ]

    readiness_score = max(0, min(100, int(round(sum(s["score"] for s in stage_breakdown)))))

    # Concrete Next Actions (max 3)
    next_actions: list[dict[str, Any]] = []
    if placeholder_chars:
        first_ph = placeholder_chars[0]
        next_actions.append({
            "id": f"char-{first_ph.id}",
            "title": f"Rename/flesh out '{first_ph.name}'",
            "reason": "Character lacks Want, Motivation, or Backstory",
            "route": "story-lab",
            "entity_id": first_ph.id,
            "priority": "high",
        })
    elif not chars:
        next_actions.append({
            "id": "add-char",
            "title": "Add your Protagonist in Story Lab",
            "reason": "Characters drive scenes and dialogue cues",
            "route": "story-lab",
            "entity_id": "",
            "priority": "high",
        })

    if not has_foundation and len(next_actions) < 3:
        next_actions.append({
            "id": "story-foundation",
            "title": "Lock Logline & Stakes in Story Lab",
            "reason": "Foundation anchors all Beat & Screenplay stages",
            "route": "story-lab",
            "entity_id": "",
            "priority": "high",
        })

    if shots_total == 0 and len(next_actions) < 3:
        next_actions.append({
            "id": "create-shot",
            "title": "Create a Shot List entry",
            "reason": "0 shots planned across scenes yet",
            "route": "shot-list",
            "entity_id": "",
            "priority": "high",
        })

    if audio_tracks == 0 and len(next_actions) < 3:
        next_actions.append({
            "id": "add-audio",
            "title": "Add Audio / SFX cues",
            "reason": "No reference track or timestamp cues added",
            "route": "audio-studio",
            "entity_id": "",
            "priority": "medium",
        })

    if len(scenes) > 0 and scenes_locked == 0 and len(next_actions) < 3:
        next_actions.append({
            "id": f"scene-{scenes[0].id}",
            "title": f"Polish & lock Scene {scenes[0].scene_number}",
            "reason": "All scenes are still in Draft status",
            "route": "screenplay",
            "entity_id": scenes[0].id,
            "priority": "medium",
        })

    if boards_total == 0 and len(next_actions) < 3:
        next_actions.append({
            "id": "add-board",
            "title": "Frame first Storyboard panel",
            "reason": "No visual frames attached yet",
            "route": "storyboard",
            "entity_id": "",
            "priority": "medium",
        })

    if tasks_pending > 0 and len(next_actions) < 3:
        pending_t = next((t for t in tasks if (t.status or "").lower() != "completed"), None)
        if pending_t:
            next_actions.append({
                "id": f"task-{pending_t.id}",
                "title": f"Finish task: {pending_t.title}",
                "reason": f"{pending_t.department} • {pending_t.priority} priority",
                "route": "production",
                "entity_id": pending_t.id,
                "priority": "medium",
            })

    pipeline_counts = {
        "characters": len(chars),
        "mind_maps": mind_maps_count,
        "beats": beats_total,
        "scenes": len(scenes),
        "audio": audio_tracks,
        "shots": shots_total,
        "boards": boards_total,
        "tasks": tasks_total,
        "characters_fleshed": len(fleshed_chars),
        "characters_placeholder": len(placeholder_chars),
        "mind_map_nodes": mm_nodes,
        "beats_locked": beats_locked,
        "beats_draft": beats_draft,
        "scenes_draft": scenes_draft,
        "scenes_locked": scenes_locked,
        "audio_cues": audio_cues,
        "shots_planned": shots_planned,
        "shots_done": shots_done,
        "boards_with_art": boards_with_art,
        "tasks_pending": tasks_pending,
        "tasks_done": tasks_done,
        "assets": assets_count,
        "ideas": ideas_count,
        "world_entries": world_count,
    }

    return {
        "pipeline_counts": pipeline_counts,
        "stage_breakdown": stage_breakdown,
        "readiness_score": readiness_score,
        "next_actions": next_actions[:3],
    }


def build_project_search_index(db: Session, project_id: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []

    for sc in db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.scene_number).all():
        items.append({
            "id": sc.id,
            "type": "scene",
            "title": f"Scene {sc.scene_number}: {sc.slugline}",
            "subtitle": (sc.description or sc.act_label or "Screenplay scene")[:100],
            "route": "screenplay",
            "status": sc.status,
            "project_id": project_id,
        })

    for sh in db.query(Shot).filter(Shot.project_id == project_id).order_by(Shot.sort_order, Shot.shot_number).all():
        items.append({
            "id": sh.id,
            "type": "shot",
            "title": f"{sh.shot_number} — {sh.title}" if sh.title else sh.shot_number,
            "subtitle": f"{sh.shot_size} • {sh.camera_angle or 'Eye level'} • {sh.location_name or 'Shot List'}",
            "route": "shot-list",
            "status": sh.status,
            "project_id": project_id,
        })

    for p in db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).order_by(StoryboardPanel.sort_order).all():
        has_art = bool((p.image_path or "").strip() or (p.sketch_data_url or "").strip())
        items.append({
            "id": p.id,
            "type": "board",
            "title": f"Panel #{p.panel_number}: {p.title or p.description[:50] or 'Storyboard Frame'}",
            "subtitle": p.audio_or_dialogue_cue or p.camera_movement or "Storyboard panel",
            "route": "storyboard",
            "status": "framed" if has_art else "draft",
            "project_id": project_id,
        })

    for ch in db.query(Character).filter(Character.project_id == project_id).order_by(Character.sort_order).all():
        items.append({
            "id": ch.id,
            "type": "character",
            "title": ch.name,
            "subtitle": f"{ch.role}{(' • ' + ch.want[:60]) if ch.want else ''}",
            "route": "story-lab",
            "status": "fleshed" if _is_fleshed_character(ch) else "placeholder",
            "project_id": project_id,
        })

    for b in db.query(Beat).filter(Beat.project_id == project_id).order_by(Beat.sort_order).all():
        items.append({
            "id": b.id,
            "type": "beat",
            "title": b.title,
            "subtitle": b.emotional_tone or b.description[:80] or "Beat Board card",
            "route": "beat-board",
            "status": b.status,
            "project_id": project_id,
        })

    for pb in db.query(PlotBeat).filter(PlotBeat.project_id == project_id).order_by(PlotBeat.sort_order).all():
        items.append({
            "id": pb.id,
            "type": "beat",
            "title": pb.title,
            "subtitle": f"{pb.column_key} • {pb.summary[:70]}" if pb.summary else pb.column_key,
            "route": "story-lab",
            "status": pb.status,
            "project_id": project_id,
        })

    for idea in db.query(Idea).filter(Idea.project_id == project_id).order_by(Idea.updated_at.desc()).all():
        items.append({
            "id": idea.id,
            "type": "idea",
            "title": idea.title,
            "subtitle": f"{idea.category} • {idea.tags or idea.content[:60]}",
            "route": "story-lab",
            "status": idea.status,
            "project_id": project_id,
        })

    for t in db.query(ProductionTask).filter(ProductionTask.project_id == project_id).order_by(ProductionTask.due_date.asc()).all():
        items.append({
            "id": t.id,
            "type": "task",
            "title": t.title,
            "subtitle": f"{t.department} • {t.priority}{(' • Due ' + t.due_date) if t.due_date else ''}",
            "route": "production",
            "status": t.status,
            "project_id": project_id,
        })

    for n in db.query(Note).filter(Note.project_id == project_id).order_by(Note.pinned.desc(), Note.updated_at.desc()).all():
        items.append({
            "id": n.id,
            "type": "note",
            "title": n.title,
            "subtitle": f"{n.category} • {n.content[:70]}",
            "route": "dashboard",
            "status": "pinned" if n.pinned else "note",
            "project_id": project_id,
        })

    for mm in db.query(MindMapBoard).filter(MindMapBoard.project_id == project_id).order_by(MindMapBoard.updated_at.desc()).all():
        items.append({
            "id": mm.id,
            "type": "mind_map",
            "title": mm.title,
            "subtitle": "Mind Studio visual board",
            "route": "mind-maps",
            "status": "active",
            "project_id": project_id,
        })

    return items


def get_grouped_project_activity(
    db: Session,
    project_id: str,
    *,
    category: str = "",
    limit: int = 30,
) -> list[dict[str, Any]]:
    q = db.query(ActivityLog).filter(ActivityLog.project_id == project_id)
    cat_key = (category or "").strip().lower()
    if cat_key and cat_key != "all":
        allowed = CATEGORY_MODULE_MAP.get(cat_key)
        if allowed:
            q = q.filter(ActivityLog.module.in_(allowed))

    rows = q.order_by(ActivityLog.created_at.desc()).limit(max(limit * 4, 80)).all()
    grouped: list[dict[str, Any]] = []

    for row in rows:
        row_dt = _ensure_utc(row.created_at)
        target_route = MODULE_ROUTE_MAP.get(row.module, "dashboard")
        if grouped:
            last = grouped[-1]
            same_key = (
                last["module"] == row.module
                and last["action"] == row.action
                and last["entity_id"] == row.entity_id
            )
            last_dt = _ensure_utc(datetime.fromisoformat(last["_last_dt"]))
            within_5m = abs((last_dt - row_dt).total_seconds()) <= 300
            if same_key and within_5m:
                last["repeat_count"] += 1
                last["_last_dt"] = row_dt.isoformat()
                continue

        grouped.append({
            "id": row.id,
            "project_id": row.project_id,
            "module": row.module,
            "action": row.action,
            "summary": row.summary,
            "entity_type": row.entity_type,
            "entity_id": row.entity_id,
            "target_route": target_route,
            "target_id": row.entity_id,
            "repeat_count": 1,
            "created_at": row_dt.isoformat(),
            "_last_dt": row_dt.isoformat(),
        })
        if len(grouped) >= limit:
            break

    for item in grouped:
        item.pop("_last_dt", None)
    return grouped
