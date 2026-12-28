from __future__ import annotations

import csv
from datetime import date, datetime, timedelta, timezone
import html
import io
import json
import re
from typing import Any, Optional
import uuid

from sqlalchemy.orm import Session

from app.models.audio_timeline import AudioTrack
from app.models.project import Project
from app.models.screenplay import Scene
from app.models.story import WorldItem
from app.models.visual_prod import ProductionTask, ShootBlock, Shot, StoryboardPanel


STATUS_MAP = {
    "not_started": "Not started",
    "not started": "Not started",
    "in_progress": "In progress",
    "in progress": "In progress",
    "review": "Review",
    "completed": "Completed",
    "on_hold": "On hold",
    "on hold": "On hold",
}

PRIORITY_MAP = {
    "low": "Low",
    "medium": "Medium",
    "high": "High",
    "urgent": "Urgent",
    "critical": "Critical",
}

CHECKLIST_PACKS: dict[str, dict[str, Any]] = {
    "short_film_prep": {
        "label": "Short Film Pre-Prod Pack",
        "tasks": [
            {"title": "Lock Final Script & Scene Breakdown", "department": "Direction", "priority": "High", "is_gear_or_prop": False, "checklist": ["Finalize script lock", "Confirm scene numbers", "Share PDF with crew"]},
            {"title": "Scout & Confirm Primary Locations", "department": "Logistics", "priority": "High", "is_gear_or_prop": False, "checklist": ["Check ambient noise", "Confirm power outlets", "Get permission / timing window"]},
            {"title": "Lock Hero Cast & Wardrobe Tests", "department": "Cast & Wardrobe", "priority": "Medium", "is_gear_or_prop": True, "estimated_cost": 1500.0, "checklist": ["Check costume continuity", "Test palette under tungsten"]},
            {"title": "Finalize Camera & Lens Package", "department": "Cinematography", "priority": "High", "is_gear_or_prop": True, "estimated_cost": 5000.0, "checklist": ["Verify prime lenses", "Format dual SD/CFast cards", "Charge 4x batteries"]},
            {"title": "Prep Practical Lights & Extension Cords", "department": "Lighting & Grip", "priority": "Medium", "is_gear_or_prop": True, "estimated_cost": 800.0, "checklist": ["Desk lamp warm bulb", "Gaffer tape & clamps"]},
        ],
    },
    "teaser_vfx_prep": {
        "label": "Teaser & VFX Plate Pack",
        "tasks": [
            {"title": "Capture Clean Plates & HDRI Reference", "department": "VFX & 3D", "priority": "High", "is_gear_or_prop": False, "checklist": ["Shoot locked empty plate", "Capture chrome ball / grey ref"]},
            {"title": "Prep Tracking Markers & Screen Greens", "department": "VFX & 3D", "priority": "Medium", "is_gear_or_prop": True, "estimated_cost": 400.0, "checklist": ["Print tracking crosses", "Prep matte green phone overlay"]},
            {"title": "Export Teaser Cut & Motion Title Cards", "department": "Editing & Post", "priority": "Medium", "is_gear_or_prop": False, "checklist": ["Assemble rhythm cut", "Drop Telugu title font cards"]},
        ],
    },
    "sound_foley_pack": {
        "label": "Sound & Foley Prep Pack",
        "tasks": [
            {"title": "Record 60s Room Tone at Every Location", "department": "Sound", "priority": "High", "is_gear_or_prop": False, "checklist": ["Silence fans/AC", "Label mic distance & gain"]},
            {"title": "Capture Wild Foley & Prop SFX Pass", "department": "Sound", "priority": "Medium", "is_gear_or_prop": True, "estimated_cost": 300.0, "checklist": ["Teacup clink", "Chair scrape", "Footsteps & door latch"]},
            {"title": "Test Lav Mic Placement Under Wardrobe", "department": "Sound", "priority": "Medium", "is_gear_or_prop": True, "checklist": ["Check rustle noise", "Sync backup boom recorder"]},
        ],
    },
    "shoot_day_gear_check": {
        "label": "Shoot Day Kit & Call Check",
        "tasks": [
            {"title": "Pack Camera, Batteries, Cards & Tripod Plate", "department": "Cinematography", "priority": "Urgent", "is_gear_or_prop": True, "checklist": ["Body + cage", "Spare tripod plate", "Microfiber & blower"]},
            {"title": "Pack Props Continuity Kit & Slate", "department": "Art & Props", "priority": "High", "is_gear_or_prop": True, "checklist": ["Clapperboard + dry-erase marker", "Hero props backup"]},
            {"title": "Confirm Call Sheet, Transport & Chai/Food", "department": "Logistics", "priority": "High", "is_gear_or_prop": False, "estimated_cost": 1200.0, "checklist": ["Share call time", "Water & kettle snacks", "Backup power bank"]},
        ],
    },
}


def normalize_task_status(val: Optional[str]) -> str:
    if not val:
        return "Not started"
    key = val.strip().lower()
    return STATUS_MAP.get(key, val.strip())


def normalize_task_priority(val: Optional[str]) -> str:
    if not val:
        return "Medium"
    key = val.strip().lower()
    return PRIORITY_MAP.get(key, val.strip())


def sync_paired_task_fields(data: dict[str, Any]) -> dict[str, Any]:
    if "status" in data and data["status"] is not None:
        data["status"] = normalize_task_status(str(data["status"]))
    if "priority" in data and data["priority"] is not None:
        data["priority"] = normalize_task_priority(str(data["priority"]))

    # Keep linked_entity_type / linked_entity_id in sync with legacy scene_id / shot_id / asset_id
    ltype = data.get("linked_entity_type")
    lid = data.get("linked_entity_id")
    if ltype and lid:
        if ltype == "scene" and "scene_id" not in data:
            data["scene_id"] = lid
        elif ltype == "shot" and "shot_id" not in data:
            data["shot_id"] = lid
        elif ltype == "asset" and "asset_id" not in data:
            data["asset_id"] = lid
    else:
        if data.get("shot_id"):
            data.setdefault("linked_entity_type", "shot")
            data.setdefault("linked_entity_id", data["shot_id"])
        elif data.get("scene_id"):
            data.setdefault("linked_entity_type", "scene")
            data.setdefault("linked_entity_id", data["scene_id"])
        elif data.get("asset_id"):
            data.setdefault("linked_entity_type", "asset")
            data.setdefault("linked_entity_id", data["asset_id"])
    return data


def _parse_checklist(raw: Optional[str]) -> list[dict[str, Any]]:
    if not raw:
        return []
    try:
        arr = json.loads(raw)
        if not isinstance(arr, list):
            return []
        out: list[dict[str, Any]] = []
        for idx, item in enumerate(arr):
            if isinstance(item, dict) and str(item.get("text") or "").strip():
                out.append({
                    "id": str(item.get("id") or f"chk_{idx}"),
                    "text": str(item["text"]).strip(),
                    "done": bool(item.get("done", False)),
                })
        return out
    except Exception:
        return []


def _parse_json_ids(raw: Optional[str]) -> list[str]:
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return [str(x) for x in val] if isinstance(val, list) else []
    except Exception:
        return []


def apply_checklist_pack(
    db: Session,
    proj: Project,
    pack_key: str,
) -> dict[str, Any]:
    pack = CHECKLIST_PACKS.get(pack_key)
    if not pack:
        return {"ok": False, "error": f"Unknown pack '{pack_key}'.", "created_count": 0, "skipped_count": 0, "tasks": []}

    existing = db.query(ProductionTask).filter(ProductionTask.project_id == proj.id).all()
    existing_titles = {t.title.strip().lower() for t in existing}
    next_sort = len(existing)
    created_count = 0
    skipped_count = 0

    for item in pack["tasks"]:
        title = item["title"].strip()
        if title.lower() in existing_titles:
            skipped_count += 1
            continue
        checklist_items = [
            {"id": f"chk_{uuid.uuid4().hex[:6]}", "text": txt, "done": False}
            for txt in item.get("checklist", [])
        ]
        t = ProductionTask(
            project_id=proj.id,
            title=title,
            department=item.get("department", "Direction"),
            priority=item.get("priority", "Medium"),
            status="Not started",
            is_gear_or_prop=bool(item.get("is_gear_or_prop", False)),
            estimated_cost=item.get("estimated_cost"),
            currency="INR",
            checklist_json=json.dumps(checklist_items),
            sort_order=next_sort,
        )
        db.add(t)
        existing_titles.add(title.lower())
        next_sort += 1
        created_count += 1

    db.commit()
    all_tasks = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == proj.id)
        .order_by(ProductionTask.sort_order, ProductionTask.due_date)
        .all()
    )
    return {
        "ok": True,
        "pack_key": pack_key,
        "pack_label": pack["label"],
        "created_count": created_count,
        "skipped_count": skipped_count,
        "tasks": all_tasks,
    }


def scan_slate_gaps(db: Session, proj: Project) -> list[dict[str, Any]]:
    tasks = db.query(ProductionTask).filter(ProductionTask.project_id == proj.id).all()
    existing_titles = {t.title.strip().lower() for t in tasks}
    linked_pairs = {(t.linked_entity_type, t.linked_entity_id) for t in tasks if t.linked_entity_type and t.linked_entity_id}

    scenes = db.query(Scene).filter(Scene.project_id == proj.id).order_by(Scene.scene_number).all()
    shots = db.query(Shot).filter(Shot.project_id == proj.id).order_by(Shot.sort_order).all()
    panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == proj.id).all()
    world_items = db.query(WorldItem).filter(WorldItem.project_id == proj.id).all()
    audio_tracks = db.query(AudioTrack).filter(AudioTrack.project_id == proj.id).all()

    boarded_shot_ids = {p.shot_id for p in panels if p.shot_id}
    suggestions: list[dict[str, Any]] = []

    def _add(item: dict[str, Any]) -> None:
        if item["title"].strip().lower() in existing_titles:
            return
        suggestions.append(item)

    for sc in scenes:
        if ("scene", sc.id) not in linked_pairs:
            lbl = f"Sc {sc.scene_number}: {sc.scene_title or sc.slugline}"
            _add({
                "key": f"gap_sc_{sc.id}",
                "title": f"Prep blocking & prop checklist for Scene {sc.scene_number}",
                "department": "Direction",
                "priority": "High",
                "reason": f"Scene {sc.scene_number} ({sc.slugline}) has no linked prep task yet.",
                "is_gear_or_prop": True,
                "estimated_cost": None,
                "linked_entity_type": "scene",
                "linked_entity_id": sc.id,
                "linked_entity_label": lbl[:180],
            })

    for sh in shots:
        code = sh.shot_code or sh.shot_number
        if sh.vfx_required and ("shot", sh.id) not in linked_pairs:
            _add({
                "key": f"gap_vfx_{sh.id}",
                "title": f"Prep VFX clean plate & tracking markers for Shot {code}",
                "department": "VFX & 3D",
                "priority": "High",
                "reason": f"Shot {code} ({sh.title}) requires VFX ({sh.vfx_notes or sh.vfx or 'flagged'}).",
                "is_gear_or_prop": True,
                "estimated_cost": None,
                "linked_entity_type": "shot",
                "linked_entity_id": sh.id,
                "linked_entity_label": f"Shot {code}: {sh.title}"[:180],
            })
        if sh.lighting and not any(code.lower() in t.title.lower() and "light" in t.title.lower() for t in tasks):
            _add({
                "key": f"gap_light_{sh.id}",
                "title": f"Rig lighting setup for Shot {code} ({sh.lighting[:40]})",
                "department": "Lighting & Grip",
                "priority": "Medium",
                "reason": f"Shot {code} specifies lighting: {sh.lighting}",
                "is_gear_or_prop": True,
                "estimated_cost": None,
                "linked_entity_type": "shot",
                "linked_entity_id": sh.id,
                "linked_entity_label": f"Shot {code}: {sh.title}"[:180],
            })
        if sh.id not in boarded_shot_ids:
            _add({
                "key": f"gap_sb_{sh.id}",
                "title": f"Sketch Storyboard frame for Shot {code}",
                "department": "Cinematography",
                "priority": "Medium",
                "reason": f"Shot {code} ({sh.title}) is not boarded in Storyboard yet.",
                "is_gear_or_prop": False,
                "estimated_cost": None,
                "linked_entity_type": "shot",
                "linked_entity_id": sh.id,
                "linked_entity_label": f"Shot {code}: {sh.title}"[:180],
            })

    for w in world_items:
        if (w.item_type or "").lower() in ("location", "prop") and ("location", w.id) not in linked_pairs:
            # Skip if any task already mentions this location name
            if any(w.name.strip().lower() in t.title.lower() for t in tasks):
                continue
            is_prop = (w.item_type or "").lower() == "prop"
            _add({
                "key": f"gap_world_{w.id}",
                "title": f"{'Source/prep prop' if is_prop else 'Scout & confirm location'}: {w.name}",
                "department": "Art & Props" if is_prop else "Logistics",
                "priority": "Medium",
                "reason": f"World item '{w.name}' ({w.item_type}) has no linked prep task.",
                "is_gear_or_prop": is_prop,
                "estimated_cost": None,
                "linked_entity_type": "location",
                "linked_entity_id": w.id,
                "linked_entity_label": f"{w.item_type}: {w.name}"[:180],
            })

    if scenes and not audio_tracks and not any((t.department or "").lower() in ("sound", "music") for t in tasks):
        _add({
            "key": "gap_audio_scratch",
            "title": "Record scratch dialogue & room tone cues in Audio Studio",
            "department": "Sound",
            "priority": "Medium",
            "reason": "No Audio Studio tracks recorded or linked yet.",
            "is_gear_or_prop": False,
            "estimated_cost": None,
            "linked_entity_type": None,
            "linked_entity_id": None,
            "linked_entity_label": "Audio Studio",
        })

    return suggestions[:16]


def compute_production_telemetry(db: Session, proj: Project) -> dict[str, Any]:
    tasks = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == proj.id)
        .order_by(ProductionTask.sort_order)
        .all()
    )
    shoot_blocks = (
        db.query(ShootBlock)
        .filter(ShootBlock.project_id == proj.id)
        .order_by(ShootBlock.shoot_date, ShootBlock.call_time)
        .all()
    )
    shots = db.query(Shot).filter(Shot.project_id == proj.id).all()

    today_iso = date.today().isoformat()
    soon_iso = (date.today() + timedelta(days=7)).isoformat()

    total_tasks = len(tasks)
    completed_tasks = sum(1 for t in tasks if (t.status or "").lower() == "completed")
    blocked_count = sum(1 for t in tasks if (t.status or "").lower() == "on hold")

    overdue_count = 0
    due_soon_count = 0
    gear_total = 0
    gear_ready = 0
    checklist_total = 0
    checklist_done = 0
    budget_estimated = 0.0
    budget_actual = 0.0

    status_buckets = {
        "Not started": 0,
        "In progress": 0,
        "Review": 0,
        "Completed": 0,
        "On hold": 0,
    }
    dept_map: dict[str, dict[str, Any]] = {}
    unscheduled_critical: list[dict[str, Any]] = []

    for t in tasks:
        st = normalize_task_status(t.status)
        status_buckets[st] = status_buckets.get(st, 0) + 1
        is_done = st == "Completed"
        is_overdue = bool(t.due_date and t.due_date < today_iso and not is_done)
        is_soon = bool(t.due_date and today_iso <= t.due_date <= soon_iso and not is_done)

        if is_overdue:
            overdue_count += 1
        if is_soon:
            due_soon_count += 1

        if t.is_gear_or_prop:
            gear_total += 1
            if is_done:
                gear_ready += 1

        chk = _parse_checklist(t.checklist_json)
        checklist_total += len(chk)
        checklist_done += sum(1 for c in chk if c["done"])

        est = float(t.estimated_cost or 0.0)
        act = float(t.actual_cost or 0.0)
        budget_estimated += est
        budget_actual += act

        dept = t.department or "Direction"
        if dept not in dept_map:
            dept_map[dept] = {
                "department": dept,
                "total": 0,
                "completed": 0,
                "remaining": 0,
                "in_progress": 0,
                "review": 0,
                "not_started": 0,
                "on_hold": 0,
                "overdue": 0,
                "estimated_cost": 0.0,
                "actual_cost": 0.0,
            }
        dm = dept_map[dept]
        dm["total"] += 1
        if is_done:
            dm["completed"] += 1
        else:
            dm["remaining"] += 1
        if st == "In progress":
            dm["in_progress"] += 1
        elif st == "Review":
            dm["review"] += 1
        elif st == "On hold":
            dm["on_hold"] += 1
        elif st == "Not started":
            dm["not_started"] += 1
        if is_overdue:
            dm["overdue"] += 1
        dm["estimated_cost"] += est
        dm["actual_cost"] += act

        if not t.due_date and not is_done and (t.priority or "").lower() in ("high", "urgent", "critical"):
            unscheduled_critical.append({
                "id": t.id,
                "title": t.title,
                "department": dept,
                "priority": t.priority,
            })

    scheduled_shot_ids: set[str] = set()
    for sb in shoot_blocks:
        scheduled_shot_ids.update(_parse_json_ids(sb.linked_shot_ids_json))

    dept_list = sorted(dept_map.values(), key=lambda x: (-x["total"], x["department"]))
    for d in dept_list:
        d["completion_pct"] = round((d["completed"] / d["total"]) * 100) if d["total"] else 0

    return {
        "total_tasks": total_tasks,
        "completed_tasks": completed_tasks,
        "completion_pct": round((completed_tasks / total_tasks) * 100) if total_tasks else 0,
        "overdue_count": overdue_count,
        "due_soon_count": due_soon_count,
        "blocked_count": blocked_count,
        "gear_total": gear_total,
        "gear_ready": gear_ready,
        "checklist_total": checklist_total,
        "checklist_done": checklist_done,
        "checklist_pct": round((checklist_done / checklist_total) * 100) if checklist_total else 0,
        "budget_estimated_inr": round(budget_estimated, 2),
        "budget_actual_inr": round(budget_actual, 2),
        "budget_variance_inr": round(budget_estimated - budget_actual, 2),
        "status_counts": [{"status": k, "count": v} for k, v in status_buckets.items()],
        "department_breakdown": dept_list,
        "shoot_blocks_count": len(shoot_blocks),
        "scheduled_shots_count": len(scheduled_shot_ids & {sh.id for sh in shots}),
        "total_shots_count": len(shots),
        "shoot_coverage_pct": round((len(scheduled_shot_ids & {sh.id for sh in shots}) / len(shots)) * 100) if shots else 0,
        "unscheduled_critical_tasks": unscheduled_critical,
    }


def _ics_escape(txt: str) -> str:
    return (txt or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def _to_ics_dt(iso_date_or_dt: str, fallback_time: str = "09:00") -> tuple[str, bool]:
    raw = (iso_date_or_dt or "").strip()
    if "T" in raw:
        clean = re.sub(r"[-:]", "", raw.split("+")[0].split("Z")[0])
        if len(clean) >= 13:
            return clean[:15].ljust(15, "0"), False
    if re.match(r"^\d{4}-\d{2}-\d{2}$", raw):
        return raw.replace("-", ""), True
    today_s = date.today().isoformat().replace("-", "")
    return f"{today_s}T{fallback_time.replace(':', '')}00", False


def build_production_ics(
    proj: Project,
    tasks: list[ProductionTask],
    shoot_blocks: list[ShootBlock],
) -> str:
    now_utc = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Mithramandali Studio//Production Schedule//EN",
        "CALSCALE:GREGORIAN",
        f"X-WR-CALNAME:{_ics_escape(proj.title)} Production",
    ]

    for sb in shoot_blocks:
        if not sb.shoot_date:
            continue
        day_compact = sb.shoot_date.replace("-", "")
        call_compact = (sb.call_time or "08:00").replace(":", "").ljust(4, "0") + "00"
        wrap_compact = (sb.wrap_time or "18:00").replace(":", "").ljust(4, "0") + "00"
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:shoot-{sb.id}@mithramandali.studio",
            f"DTSTAMP:{now_utc}",
            f"DTSTART:{day_compact}T{call_compact}",
            f"DTEND:{day_compact}T{wrap_compact}",
            f"SUMMARY:{_ics_escape('[SHOOT] ' + sb.title)}",
            f"LOCATION:{_ics_escape(sb.location_label)}",
            f"DESCRIPTION:{_ics_escape(sb.crew_notes or sb.weather_or_backup_plan)}",
            "END:VEVENT",
        ])

    for t in tasks:
        date_src = t.scheduled_start_iso or t.due_date or t.start_date
        if not date_src:
            continue
        dt_val, is_all_day = _to_ics_dt(date_src)
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:task-{t.id}@mithramandali.studio",
            f"DTSTAMP:{now_utc}",
        ])
        if is_all_day:
            lines.append(f"DTSTART;VALUE=DATE:{dt_val}")
            # All-day end date is next day in RFC 5545
            try:
                d_obj = date.fromisoformat(date_src[:10]) + timedelta(days=1)
                lines.append(f"DTEND;VALUE=DATE:{d_obj.isoformat().replace('-', '')}")
            except Exception:
                pass
        else:
            lines.append(f"DTSTART:{dt_val}")
        lines.extend([
            f"SUMMARY:{_ics_escape(f'[{t.department}] {t.title}')}",
            f"DESCRIPTION:{_ics_escape(f'Status: {t.status} | Priority: {t.priority} | Assignee: {t.assignee_name}\\n{t.description}')}",
            "END:VEVENT",
        ])

    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


def build_production_csv(tasks: list[ProductionTask]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([
        "Title", "Department", "Status", "Priority", "Assignee",
        "Start Date", "Due Date", "Checklist Done", "Checklist Total",
        "Gear/Prop", "Est Cost (INR)", "Actual Cost (INR)", "Linked Entity", "Notes",
    ])
    for t in tasks:
        chk = _parse_checklist(t.checklist_json)
        chk_done = sum(1 for c in chk if c["done"])
        w.writerow([
            t.title,
            t.department,
            t.status,
            t.priority,
            t.assignee_name,
            t.start_date,
            t.due_date,
            chk_done,
            len(chk),
            "Yes" if t.is_gear_or_prop else "No",
            t.estimated_cost if t.estimated_cost is not None else "",
            t.actual_cost if t.actual_cost is not None else "",
            t.linked_entity_label or "",
            t.description or t.notes or "",
        ])
    return buf.getvalue()


def build_call_sheet_html(
    db: Session,
    proj: Project,
    tasks: list[ProductionTask],
    shoot_blocks: list[ShootBlock],
    shoot_block_id: Optional[str] = None,
) -> str:
    blocks = (
        [sb for sb in shoot_blocks if sb.id == shoot_block_id]
        if shoot_block_id
        else shoot_blocks
    )
    scenes_by_id = {sc.id: sc for sc in db.query(Scene).filter(Scene.project_id == proj.id).all()}
    shots_by_id = {sh.id: sh for sh in db.query(Shot).filter(Shot.project_id == proj.id).all()}

    block_sections: list[str] = []
    if blocks:
        for sb in blocks:
            sc_ids = _parse_json_ids(sb.linked_scene_ids_json)
            sh_ids = _parse_json_ids(sb.linked_shot_ids_json)
            sc_rows = "".join(
                f"<tr><td>Sc {scenes_by_id[sid].scene_number}</td><td>{html.escape(scenes_by_id[sid].slugline)}</td><td>{html.escape(scenes_by_id[sid].scene_title or '-')}</td></tr>"
                for sid in sc_ids if sid in scenes_by_id
            ) or '<tr><td colspan="3">No specific scenes bound to this block.</td></tr>'
            sh_rows = "".join(
                f"<tr><td>{html.escape(shots_by_id[sid].shot_code or shots_by_id[sid].shot_number)}</td><td>{html.escape(shots_by_id[sid].title)}</td><td>{html.escape(shots_by_id[sid].shot_size)} • {html.escape(shots_by_id[sid].lens_info)}</td><td>{html.escape(shots_by_id[sid].lighting or '-')}</td></tr>"
                for sid in sh_ids if sid in shots_by_id
            ) or '<tr><td colspan="4">No specific shots bound to this block.</td></tr>'

            day_tasks = [t for t in tasks if (t.due_date == sb.shoot_date or not t.due_date) and t.status != "Completed"]
            task_rows = "".join(
                f"<li><strong>[{html.escape(t.department)}]</strong> {html.escape(t.title)} <em>({html.escape(t.assignee_name)})</em></li>"
                for t in day_tasks[:18]
            ) or "<li>All prep tasks marked completed!</li>"

            block_sections.append(
                f"""
                <section class="call-page">
                  <header class="call-header">
                    <div>
                      <div class="eyebrow">MITHRAMANDALI STUDIO • SHOOT CALL SHEET</div>
                      <h1>{html.escape(proj.title)} — {html.escape(sb.title)}</h1>
                    </div>
                    <div class="time-grid">
                      <div><span>DATE</span><strong>{html.escape(sb.shoot_date or 'TBD')}</strong></div>
                      <div><span>CALL</span><strong>{html.escape(sb.call_time or '08:00')}</strong></div>
                      <div><span>WRAP</span><strong>{html.escape(sb.wrap_time or '18:00')}</strong></div>
                    </div>
                  </header>
                  <div class="info-strip">
                    <div><strong>Location:</strong> {html.escape(sb.location_label or 'TBD')}</div>
                    <div><strong>Weather / Backup Plan:</strong> {html.escape(sb.weather_or_backup_plan or 'Standard indoor cover')}</div>
                  </div>
                  {f'<div class="notes-box"><strong>Crew &amp; Safety Notes:</strong> {html.escape(sb.crew_notes)}</div>' if sb.crew_notes else ''}
                  <h2>Scheduled Scenes</h2>
                  <table><thead><tr><th>#</th><th>Slugline</th><th>Scene Title</th></tr></thead><tbody>{sc_rows}</tbody></table>
                  <h2>Scheduled Shot List</h2>
                  <table><thead><tr><th>Shot</th><th>Title</th><th>Framing / Lens</th><th>Lighting</th></tr></thead><tbody>{sh_rows}</tbody></table>
                  <h2>Open Department Checklists &amp; Gear</h2>
                  <ul class="task-list">{task_rows}</ul>
                </section>
                """
            )
    else:
        open_rows = "".join(
            f"<tr><td>{html.escape(t.department)}</td><td>{html.escape(t.title)}</td><td>{html.escape(t.priority)}</td><td>{html.escape(t.status)}</td><td>{html.escape(t.due_date or '-')}</td><td>{html.escape(t.assignee_name)}</td></tr>"
            for t in tasks
        ) or '<tr><td colspan="6">No tasks added yet.</td></tr>'
        block_sections.append(
            f"""
            <section class="call-page">
              <header class="call-header">
                <div>
                  <div class="eyebrow">MITHRAMANDALI STUDIO • PRODUCTION CALL &amp; PREP SHEET</div>
                  <h1>{html.escape(proj.title)}</h1>
                </div>
                <div class="time-grid">
                  <div><span>TOTAL TASKS</span><strong>{len(tasks)}</strong></div>
                </div>
              </header>
              <h2>Department Operations Schedule</h2>
              <table><thead><tr><th>Department</th><th>Task</th><th>Priority</th><th>Status</th><th>Due</th><th>Assignee</th></tr></thead><tbody>{open_rows}</tbody></table>
            </section>
            """
        )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>{html.escape(proj.title)} — Call Sheet</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Noto+Sans+Telugu:wght@400;600;700&display=swap');
    * {{ box-sizing: border-box; }}
    body {{ margin: 0; padding: 20px; background: #f4f4f6; color: #16181d; font-family: 'Noto Sans Telugu', 'Inter', system-ui, sans-serif; }}
    .toolbar {{ max-width: 1020px; margin: 0 auto 14px; background: #14171f; color: #f4f1ea; padding: 10px 16px; border-radius: 6px; display: flex; justify-content: space-between; align-items: center; font-size: 13px; }}
    .toolbar button {{ background: #8f171b; color: #fff; border: 0; padding: 7px 14px; border-radius: 4px; cursor: pointer; font-weight: 600; }}
    .call-page {{ max-width: 1020px; margin: 0 auto 24px; background: #fff; border: 1px solid #d4d8e0; padding: 22px 24px; page-break-after: always; }}
    .call-page:last-child {{ page-break-after: auto; }}
    .call-header {{ display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #14171f; padding-bottom: 10px; margin-bottom: 12px; }}
    .eyebrow {{ font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: #8f171b; font-weight: 700; }}
    h1 {{ margin: 2px 0 0; font-size: 20px; }}
    h2 {{ font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; color: #8f171b; margin: 16px 0 6px; }}
    .time-grid {{ display: flex; gap: 12px; }}
    .time-grid div {{ border: 1px solid #cbd2df; border-radius: 4px; padding: 4px 10px; text-align: center; }}
    .time-grid span {{ display: block; font-size: 9px; color: #64748b; }}
    .time-grid strong {{ font-size: 14px; }}
    .info-strip {{ display: flex; justify-content: space-between; gap: 12px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 8px 12px; border-radius: 4px; font-size: 12px; margin-bottom: 10px; }}
    .notes-box {{ background: #fffbeb; border: 1px solid #fde68a; padding: 8px 12px; border-radius: 4px; font-size: 12px; margin-bottom: 10px; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 10px; }}
    th, td {{ border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }}
    th {{ background: #f1f5f9; font-size: 11px; text-transform: uppercase; }}
    .task-list {{ margin: 6px 0; padding-left: 18px; font-size: 12px; line-height: 1.5; }}
    @media print {{
      body {{ background: #fff; padding: 0; }}
      .toolbar {{ display: none; }}
      .call-page {{ border: 0; margin: 0; max-width: none; padding: 10mm; }}
    }}
  </style>
</head>
<body>
  <div class="toolbar">
    <span>Mithramandali Studio Call Sheet • Press Ctrl+P to Print / Save PDF</span>
    <button onclick="window.print()">Print / Save PDF</button>
  </div>
  {''.join(block_sections)}
</body>
</html>
"""
