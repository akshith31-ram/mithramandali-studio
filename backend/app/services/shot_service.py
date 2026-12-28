from __future__ import annotations

import csv
import html
import io
import json
import re
from typing import Any, Optional
from urllib.parse import quote

import httpx
from sqlalchemy.orm import Session

from app.config import load_app_settings
from app.models.audio_timeline import AudioMarker
from app.models.project import Project
from app.models.screenplay import Scene, SceneCharacterLink, SceneElement
from app.models.story import Character, WorldItem
from app.models.visual_prod import Shot, StoryboardPanel
from app.schemas.production import ShotOut
from app.services.ai_service import gather_project_context


def _parse_json_list(raw: Optional[str]) -> list[Any]:
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return val if isinstance(val, list) else []
    except Exception:
        return []


def _compute_framing_mismatch_hint(title: str, shot_size: str) -> str:
    t = (title or "").lower()
    sz = (shot_size or "").lower()
    if ("close-up" in t or "closeup" in t or re.search(r"\bcu\b", t)) and (
        "close" not in sz and "ecu" not in sz and "cu" not in sz and "insert" not in sz
    ):
        return f"Title mentions Close-up while Shot Size is '{shot_size}'."
    if ("extreme wide" in t or re.search(r"\bews\b", t)) and "wide" not in sz and "ews" not in sz:
        return f"Title mentions Extreme Wide while Shot Size is '{shot_size}'."
    if (re.search(r"\bwide\b", t) or re.search(r"\bws\b", t)) and (
        "close" in sz or "cu" in sz or "ecu" in sz
    ):
        return f"Title mentions Wide framing while Shot Size is '{shot_size}'."
    return ""


def _media_url(slug: str, rel_path: str) -> str:
    if not slug or not rel_path:
        return ""
    encoded = "/".join(quote(part, safe="") for part in rel_path.split("/"))
    return f"/media/{quote(slug, safe='')}/{encoded}"


def inherit_scene_defaults_for_shot(db: Session, project_id: str, data: dict[str, Any]) -> dict[str, Any]:
    scene_id = data.get("scene_id")
    if not scene_id:
        return data
    sc = db.query(Scene).filter(Scene.id == scene_id, Scene.project_id == project_id).first()
    if not sc:
        return data

    if not str(data.get("scene_number_label") or "").strip():
        data["scene_number_label"] = str(sc.scene_number)

    # Inherit location if omitted
    if not data.get("location_id") and not str(data.get("location_name") or "").strip():
        if sc.location_id:
            loc = db.query(WorldItem).filter(WorldItem.id == sc.location_id).first()
            if loc:
                data["location_id"] = loc.id
                data["location_name"] = loc.name
        elif sc.location_text and sc.location_text.strip().upper() != "LOCATION":
            data["location_name"] = sc.location_text.strip().title()

    # Inherit characters if omitted
    existing_cids = _parse_json_list(data.get("character_ids_json"))
    if not data.get("character_id") and not str(data.get("character_name") or "").strip() and not existing_cids:
        links = db.query(SceneCharacterLink).filter(SceneCharacterLink.scene_id == sc.id).all()
        cids: list[str] = [lnk.character_id for lnk in links]
        names: list[str] = []
        if cids:
            chars = db.query(Character).filter(Character.id.in_(cids)).all()
            cmap = {c.id: c.name for c in chars}
            names = [cmap[cid] for cid in cids if cid in cmap]
        else:
            # Fallback: extract speaking character cues from SceneElements and match project Characters
            char_els = (
                db.query(SceneElement)
                .filter(SceneElement.scene_id == sc.id, SceneElement.element_type == "character")
                .order_by(SceneElement.sort_order)
                .all()
            )
            proj_chars = db.query(Character).filter(Character.project_id == project_id).all()
            by_lower = {c.name.strip().lower(): c for c in proj_chars}
            seen: set[str] = set()
            for el in char_els:
                cname = (el.content or "").strip()
                if not cname or cname.lower() in seen:
                    continue
                seen.add(cname.lower())
                matched = by_lower.get(cname.lower())
                if matched:
                    cids.append(matched.id)
                    names.append(matched.name)
                else:
                    names.append(cname.title())
        if cids:
            data["character_id"] = cids[0]
            data["character_ids_json"] = json.dumps(cids)
        if names:
            data["character_name"] = ", ".join(names[:4])

    return data


def sync_paired_shot_fields(data: dict[str, Any]) -> dict[str, Any]:
    if "shot_code" in data and data["shot_code"] and not data.get("shot_number"):
        data["shot_number"] = data["shot_code"]
    elif "shot_number" in data and data["shot_number"] and not data.get("shot_code"):
        data["shot_code"] = data["shot_number"]

    if "vfx_notes" in data and data["vfx_notes"] is not None:
        data.setdefault("vfx", data["vfx_notes"])
        if data["vfx_notes"].strip() and "vfx_required" not in data:
            data["vfx_required"] = True
    elif "vfx" in data and data["vfx"]:
        data.setdefault("vfx_notes", data["vfx"])
        data.setdefault("vfx_required", True)

    if "audio_cue_note" in data and data["audio_cue_note"] is not None:
        data.setdefault("audio_cue", data["audio_cue_note"])
    elif "audio_cue" in data and data["audio_cue"]:
        data.setdefault("audio_cue_note", data["audio_cue"])

    return data


def serialize_enriched_shots(
    db: Session,
    project_id: str,
    shots: list[Shot],
    project_slug: str = "",
) -> list[ShotOut]:
    if not shots:
        return []
    if not project_slug:
        proj = db.query(Project).filter(Project.id == project_id).first()
        project_slug = proj.slug if proj else ""

    panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).all()
    panel_by_shot: dict[str, StoryboardPanel] = {}
    for p in panels:
        if p.shot_id and p.shot_id not in panel_by_shot:
            panel_by_shot[p.shot_id] = p

    scenes = {sc.id: sc for sc in db.query(Scene).filter(Scene.project_id == project_id).all()}
    chars = {c.id: c.name for c in db.query(Character).filter(Character.project_id == project_id).all()}
    world_locs = {w.id: w.name for w in db.query(WorldItem).filter(WorldItem.project_id == project_id).all()}
    markers = {m.id: m for m in db.query(AudioMarker).filter(AudioMarker.project_id == project_id).all()}

    enriched: list[ShotOut] = []
    for sh in shots:
        out = ShotOut.model_validate(sh)
        out.shot_code = sh.shot_code or sh.shot_number
        if not out.vfx_notes and sh.vfx:
            out.vfx_notes = sh.vfx
        if not out.audio_cue_note and sh.audio_cue:
            out.audio_cue_note = sh.audio_cue

        panel = panel_by_shot.get(sh.id)
        if panel:
            out.storyboard_panel_id = panel.id
            art_rel = panel.artwork_path or panel.image_path
            if art_rel:
                out.storyboard_thumbnail_url = _media_url(project_slug, art_rel)
            elif panel.sketch_data_url:
                out.storyboard_thumbnail_url = panel.sketch_data_url
        if not out.storyboard_thumbnail_url and sh.reference_image_path:
            out.storyboard_thumbnail_url = _media_url(project_slug, sh.reference_image_path)

        sc = scenes.get(sh.scene_id) if sh.scene_id else None
        if sc:
            out.scene_title = sc.scene_title or sc.slugline
            out.scene_target_seconds = max(0, sc.estimated_duration_sec or 0)
            if not out.location_name:
                if sc.location_id and sc.location_id in world_locs:
                    out.location_name = world_locs[sc.location_id]
                elif sc.location_text and sc.location_text.strip().upper() != "LOCATION":
                    out.location_name = sc.location_text.strip().title()

        if not out.location_name and sh.location_id and sh.location_id in world_locs:
            out.location_name = world_locs[sh.location_id]

        cids = [str(x) for x in _parse_json_list(sh.character_ids_json)]
        if sh.character_id and sh.character_id not in cids:
            cids.insert(0, sh.character_id)
        cnames = [chars[cid] for cid in cids if cid in chars]
        if not cnames and sh.character_name:
            cnames = [x.strip() for x in sh.character_name.split(",") if x.strip()]
        out.character_names = cnames
        if not out.character_name and cnames:
            out.character_name = ", ".join(cnames)

        if sh.audio_marker_id and sh.audio_marker_id in markers:
            mk = markers[sh.audio_marker_id]
            out.audio_marker_label = f"{mk.title} ({mk.timestamp_ms}ms)"

        out.framing_mismatch_hint = _compute_framing_mismatch_hint(sh.title, sh.shot_size)
        enriched.append(out)
    return enriched


def next_shot_code(existing_codes: list[str], scene_num_label: str) -> str:
    prefix = (scene_num_label or "1").strip()
    used_letters: set[str] = set()
    pattern = re.compile(rf"^{re.escape(prefix)}([A-Z]+)$", re.IGNORECASE)
    for code in existing_codes:
        m = pattern.match((code or "").strip())
        if m:
            used_letters.add(m.group(1).upper())
    for idx in range(26):
        cand = chr(65 + idx)
        if cand not in used_letters:
            return f"{prefix}{cand}"
    return f"{prefix}A{len(existing_codes) + 1}"


def build_shots_csv(shots: list[ShotOut]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Scene #",
            "Shot Code",
            "Title",
            "Shot Size",
            "Angle",
            "Movement",
            "Support",
            "Lens",
            "FPS",
            "Setup Group",
            "Shoot Day",
            "Lighting Setup",
            "Lighting Mood",
            "VFX Required",
            "VFX Notes",
            "Audio Cue",
            "Start TC",
            "End TC",
            "Est (s)",
            "Characters",
            "Location",
            "Gear Tags",
            "Priority",
            "Status",
            "Takes",
            "Action / Notes",
        ]
    )
    for s in shots:
        gear = ", ".join(str(g) for g in _parse_json_list(s.gear_tags_json))
        takes = _parse_json_list(s.takes_json)
        takes_summary = "; ".join(f"T{t.get('take_num', i + 1)}:{t.get('status', 'ok')}" for i, t in enumerate(takes))
        writer.writerow(
            [
                s.scene_number_label,
                s.shot_code or s.shot_number,
                s.title,
                s.shot_size,
                s.camera_angle,
                s.camera_movement,
                s.camera_support,
                s.lens_info,
                s.fps,
                s.setup_group,
                s.shoot_day,
                s.lighting,
                s.lighting_mood,
                "Yes" if s.vfx_required else "No",
                s.vfx_notes or s.vfx,
                s.audio_cue_note or s.audio_cue or s.audio_marker_label,
                s.start_timestamp,
                s.end_timestamp,
                s.estimated_duration_sec,
                ", ".join(s.character_names) or s.character_name,
                s.location_name,
                gear,
                s.priority,
                s.status,
                takes_summary,
                s.action or s.notes,
            ]
        )
    return buf.getvalue()


def build_shots_print_html(project: Project, shots: list[ShotOut]) -> str:
    rows_html: list[str] = []
    for s in shots:
        gear = ", ".join(str(g) for g in _parse_json_list(s.gear_tags_json))
        thumb = (
            f'<img src="{html.escape(s.storyboard_thumbnail_url)}" alt="" class="thumb" />'
            if s.storyboard_thumbnail_url
            else '<div class="thumb-empty">No Frame</div>'
        )
        vfx_badge = (
            f'<div class="pill vfx">VFX: {html.escape(s.vfx_notes or s.vfx or "Plate")}</div>'
            if s.vfx_required
            else ""
        )
        audio_line = s.audio_cue_note or s.audio_cue or s.audio_marker_label
        rows_html.append(
            f"""
            <tr>
              <td class="mono"><strong>Sc {html.escape(s.scene_number_label)} / {html.escape(s.shot_code or s.shot_number)}</strong><br/>
                  <span class="muted">{html.escape(s.shoot_day or "Day 1")}</span><br/>
                  <span class="muted">{html.escape(s.setup_group or "")}</span>
              </td>
              <td>{thumb}</td>
              <td>
                <div class="title">{html.escape(s.title)}</div>
                <div class="action">{html.escape(s.action or s.description or s.notes)}</div>
                <div class="muted">Subject: {html.escape(", ".join(s.character_names) or s.character_name or "-")} • Loc: {html.escape(s.location_name or "-")}</div>
              </td>
              <td>
                <div><strong>{html.escape(s.shot_size)}</strong> • {html.escape(s.lens_info)}</div>
                <div>{html.escape(s.camera_angle)} • {html.escape(s.camera_movement)}</div>
                <div class="muted">{html.escape(s.camera_support)} @ {s.fps} fps ({html.escape(s.aspect_ratio)})</div>
              </td>
              <td>
                <div>{html.escape(s.lighting or s.lighting_mood)}</div>
                {vfx_badge}
                {f'<div class="muted">Audio: {html.escape(audio_line)}</div>' if audio_line else ''}
                {f'<div class="muted">Gear: {html.escape(gear)}</div>' if gear else ''}
              </td>
              <td class="mono">
                {html.escape(s.start_timestamp)}<br/>→ {html.escape(s.end_timestamp)}<br/>({s.estimated_duration_sec}s)
              </td>
              <td>
                <div class="status">{html.escape(s.status)}</div>
                <div class="takes">[ ] T1 &nbsp; [ ] T2 &nbsp; [ ] ★</div>
              </td>
            </tr>
            """
        )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{html.escape(project.title)} — On-Set Shot Sheet</title>
<style>
  @page {{ size: landscape; margin: 12mm; }}
  body {{ font-family: "Plus Jakarta Sans", "Noto Sans Telugu", system-ui, sans-serif; color: #111; margin: 0; padding: 18px; background: #fff; }}
  header {{ display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #8F171B; padding-bottom: 10px; margin-bottom: 14px; }}
  h1 {{ margin: 0; font-size: 20px; }}
  .eyebrow {{ font-size: 11px; text-transform: uppercase; letter-spacing: 0.12em; color: #8F171B; font-weight: 700; }}
  .meta {{ font-size: 12px; color: #555; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 11px; }}
  th, td {{ border: 1px solid #d4d4d8; padding: 6px 8px; vertical-align: top; text-align: left; }}
  th {{ background: #f4f4f5; text-transform: uppercase; font-size: 10px; letter-spacing: 0.06em; }}
  .mono {{ font-family: "JetBrains Mono", monospace; white-space: nowrap; }}
  .title {{ font-weight: 700; font-size: 12px; margin-bottom: 2px; }}
  .action {{ margin-bottom: 4px; }}
  .muted {{ color: #666; font-size: 10px; }}
  .thumb {{ width: 96px; height: 54px; object-fit: cover; border-radius: 3px; border: 1px solid #ccc; }}
  .thumb-empty {{ width: 96px; height: 54px; border: 1px dashed #ccc; display: flex; align-items: center; justify-content: center; color: #999; font-size: 10px; }}
  .pill.vfx {{ display: inline-block; margin-top: 2px; padding: 1px 5px; background: #fef3c7; border: 1px solid #f59e0b; border-radius: 3px; font-size: 10px; }}
  .takes {{ margin-top: 6px; font-family: monospace; font-size: 10px; }}
  .print-btn {{ padding: 6px 12px; background: #8F171B; color: #fff; border: none; border-radius: 4px; cursor: pointer; font-weight: 600; }}
  @media print {{ .print-btn {{ display: none; }} body {{ padding: 0; }} }}
</style>
</head>
<body>
  <header>
    <div>
      <div class="eyebrow">MITHRAMANDALI STUDIO • ON-SET SHOT SHEET</div>
      <h1>{html.escape(project.title)}</h1>
      <div class="meta">{html.escape(project.project_type)} • {html.escape(project.language)} • {len(shots)} Shots</div>
    </div>
    <button class="print-btn" onclick="window.print()">Print / Save PDF</button>
  </header>
  <table>
    <thead>
      <tr>
        <th>Sc / Shot</th>
        <th>Frame</th>
        <th>Title, Action &amp; Subject</th>
        <th>Camera &amp; Lens</th>
        <th>Lighting, VFX &amp; Gear</th>
        <th>Timing</th>
        <th>Status &amp; Takes</th>
      </tr>
    </thead>
    <tbody>
      {"".join(rows_html)}
    </tbody>
  </table>
</body>
</html>"""


async def suggest_scene_shot_coverage(
    db: Session,
    project_id: str,
    scene_id: str,
    director_note: str = "",
) -> dict[str, Any]:
    sc = db.query(Scene).filter(Scene.id == scene_id, Scene.project_id == project_id).first()
    if not sc:
        return {
            "ok": False,
            "configured": False,
            "provider": "offline",
            "shots": [],
            "message": "Selected screenplay scene not found.",
        }

    settings = load_app_settings()
    ai_cfg = settings.get("ai") or {}
    provider = (ai_cfg.get("provider") or "offline").lower()
    if provider == "offline":
        return {
            "ok": False,
            "configured": False,
            "provider": "offline",
            "shots": [],
            "message": "No AI provider configured in Settings. Shot List works 100% offline—configure Gemini, OpenAI, or Ollama in Settings to generate AI Shot Coverage.",
        }

    elements = (
        db.query(SceneElement)
        .filter(SceneElement.scene_id == sc.id)
        .order_by(SceneElement.sort_order)
        .all()
    )
    scene_lines = [f"SCENE {sc.scene_number}: {sc.slugline}"]
    if sc.scene_title:
        scene_lines.append(f"Title: {sc.scene_title}")
    for el in elements[:40]:
        if (el.content or "").strip():
            scene_lines.append(f"[{el.element_type}] {el.content.strip()}")

    project_context, _ = gather_project_context(db, project_id)
    sys_msg = (
        "You are an experienced cinematographer breaking down a scene into an on-set shot list for MITHRAMANDALI STUDIO. "
        "Respond strictly with valid JSON matching:\n"
        '{"shots": [{"shot_code": "1A", "title": "...", "shot_size": "MS", "camera_angle": "Eye-level", "movement": "Static", "lens_mm": "35mm", "est_seconds": 4, "lighting_hint": "...", "vfx_hint": "", "rationale": "..."}]}'
    )
    user_msg = (
        f"PROJECT CONTEXT:\n{project_context}\n\n"
        f"SCENE BREAKDOWN TARGET:\n" + "\n".join(scene_lines)
        + (f"\n\nDIRECTOR NOTE: {director_note}" if director_note.strip() else "")
    )

    def _parse_shots(raw_txt: str) -> list[dict[str, Any]]:
        m = re.search(r"\{.*\}", raw_txt.strip(), re.S)
        if not m:
            return []
        try:
            obj = json.loads(m.group(0))
            items = obj.get("shots") if isinstance(obj, dict) else []
            return items if isinstance(items, list) else []
        except Exception:
            return []

    try:
        raw_text = ""
        if provider == "gemini":
            key = (ai_cfg.get("gemini_api_key") or "").strip()
            model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "gemini", "shots": [], "message": "Gemini API key missing in Settings."}
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            async with httpx.AsyncClient(timeout=45.0) as client:
                resp = await client.post(
                    url,
                    params={"key": key},
                    json={"systemInstruction": {"parts": [{"text": sys_msg}]}, "contents": [{"role": "user", "parts": [{"text": user_msg}]}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "gemini", "shots": [], "message": f"Gemini error ({resp.status_code}): {resp.text[:200]}"}
                raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        elif provider == "openai_compatible":
            base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
            key = (ai_cfg.get("openai_api_key") or "").strip()
            model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
            if not key:
                return {"ok": False, "configured": False, "provider": "openai_compatible", "shots": [], "message": "OpenAI API key missing in Settings."}
            async with httpx.AsyncClient(timeout=45.0) as client:
                resp = await client.post(
                    f"{base}/chat/completions",
                    headers={"Authorization": f"Bearer {key}"},
                    json={"model": model, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "openai_compatible", "shots": [], "message": f"OpenAI error ({resp.status_code}): {resp.text[:200]}"}
                raw_text = resp.json()["choices"][0]["message"]["content"]
        elif provider == "ollama":
            base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
            model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
            async with httpx.AsyncClient(timeout=60.0) as client:
                resp = await client.post(
                    f"{base}/api/chat",
                    json={"model": model, "stream": False, "messages": [{"role": "system", "content": sys_msg}, {"role": "user", "content": user_msg}]},
                )
                if resp.status_code >= 400:
                    return {"ok": False, "configured": True, "provider": "ollama", "shots": [], "message": f"Ollama error ({resp.status_code}): {resp.text[:200]}"}
                raw_text = resp.json().get("message", {}).get("content", "")
        elif provider == "none" or not provider:
            return {"ok": False, "configured": False, "provider": "none", "shots": [], "message": "AI Breakdown is offline — configure Gemini, OpenAI, or Ollama in Settings."}
        else:
            return {"ok": False, "configured": False, "provider": provider, "shots": [], "message": f"Unknown AI provider '{provider}'."}

        parsed = _parse_shots(raw_text)
        return {
            "ok": True,
            "configured": True,
            "provider": provider,
            "scene_id": sc.id,
            "scene_number": sc.scene_number,
            "shots": parsed,
            "message": f"Suggested {len(parsed)} coverage shot(s) for Scene {sc.scene_number}.",
        }
    except Exception as exc:
        return {
            "ok": False,
            "configured": True,
            "provider": provider,
            "shots": [],
            "message": f"AI Shot Breakdown failed: {exc}",
        }
