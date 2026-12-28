from __future__ import annotations

import base64
import html
import json
import math
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import uuid
import zlib
from typing import Any, Optional
from urllib.parse import quote

from sqlalchemy.orm import Session

import app.config as app_cfg
from app.models.audio_timeline import AudioTrack
from app.models.mind_studio import MindMapBoard, MindMapSketch
from app.models.project import Project
from app.models.screenplay import Scene
from app.models.visual_prod import Shot, StoryboardPanel
from app.schemas.production import StoryboardPanelOut
from app.services.shot_service import next_shot_code
from app.services.storage import resolve_project_subpath


def _media_url(slug: str, rel_path: str) -> str:
    if not slug or not rel_path:
        return ""
    encoded = "/".join(quote(part, safe="") for part in rel_path.split("/"))
    return f"/media/{quote(slug, safe='')}/{encoded}"


def sync_paired_panel_fields(data: dict[str, Any]) -> dict[str, Any]:
    """Keep legacy StoryboardPanel columns and Studio v2 columns synchronized."""
    if "artwork_path" in data and data.get("artwork_path"):
        data.setdefault("image_path", data["artwork_path"])
    elif "image_path" in data and data.get("image_path"):
        data.setdefault("artwork_path", data["image_path"])

    if "action_notes" in data and data["action_notes"] is not None:
        data.setdefault("description", data["action_notes"])
    elif "description" in data and data["description"] is not None:
        data.setdefault("action_notes", data["description"])

    if "camera_note" in data and data["camera_note"] is not None:
        data.setdefault("camera_movement", data["camera_note"])
    elif "camera_movement" in data and data["camera_movement"] is not None:
        data.setdefault("camera_note", data["camera_movement"])

    if "dialogue_snippet" in data and data["dialogue_snippet"] is not None:
        if not data.get("audio_or_dialogue_cue"):
            sfx = str(data.get("sfx_notes") or "").strip()
            dlg = str(data.get("dialogue_snippet") or "").strip()
            data["audio_or_dialogue_cue"] = f"{dlg}{(' | SFX: ' + sfx) if sfx else ''}" if dlg else sfx
    elif "audio_or_dialogue_cue" in data and data["audio_or_dialogue_cue"] is not None:
        data.setdefault("dialogue_snippet", data["audio_or_dialogue_cue"])

    has_art = bool(
        data.get("artwork_path") or data.get("image_path") or data.get("sketch_data_url")
    )
    if has_art and data.get("status") in (None, "", "empty"):
        data["status"] = "rough"
    return data


def serialize_enriched_panels(
    db: Session,
    project: Project,
    panels: list[StoryboardPanel],
) -> list[StoryboardPanelOut]:
    shots = {
        sh.id: sh
        for sh in db.query(Shot).filter(Shot.project_id == project.id).all()
    }
    scenes = {
        sc.id: sc
        for sc in db.query(Scene).filter(Scene.project_id == project.id).all()
    }
    proj_ar = (project.aspect_ratio or "16:9").strip() or "16:9"

    enriched: list[StoryboardPanelOut] = []
    for p in panels:
        out = StoryboardPanelOut.model_validate(p)
        art_rel = p.artwork_path or p.image_path
        if art_rel and not out.artwork_path:
            out.artwork_path = art_rel
        if art_rel and not out.image_path:
            out.image_path = art_rel

        if not out.action_notes and p.description:
            out.action_notes = p.description
        if not out.camera_note and p.camera_movement:
            out.camera_note = p.camera_movement
        if not out.dialogue_snippet and p.audio_or_dialogue_cue:
            out.dialogue_snippet = p.audio_or_dialogue_cue

        if art_rel:
            out.artwork_url = _media_url(project.slug, art_rel)
        elif p.sketch_data_url:
            out.artwork_url = p.sketch_data_url
        else:
            out.artwork_url = ""

        out.reference_image_url = (
            _media_url(project.slug, p.reference_image_path)
            if p.reference_image_path
            else ""
        )

        sh = shots.get(p.shot_id) if p.shot_id else None
        if sh:
            out.is_shot_linked = True
            out.shot_code = sh.shot_code or sh.shot_number
            out.shot_size = sh.shot_size
            out.camera_angle = sh.camera_angle
            out.movement = sh.camera_movement
            out.lens_mm = sh.lens_info
            out.fps = sh.fps or 24
            if not p.duration_sec and sh.estimated_duration_sec:
                out.duration_sec = float(sh.estimated_duration_sec)
        else:
            out.is_shot_linked = False
            out.shot_code = p.shot_number_label or f"{p.panel_number}A"

        sc = scenes.get(p.scene_id) if p.scene_id else None
        if sc:
            out.scene_title = sc.scene_title or sc.slugline

        out.effective_aspect_ratio = (p.aspect_ratio_override or "").strip() or proj_ar
        if out.status == "empty" and out.artwork_url:
            out.status = "rough"
        enriched.append(out)
    return enriched


def pull_panels_from_shots(
    db: Session,
    proj: Project,
    shot_ids: list[str] | None = None,
    pull_all_unboarded: bool = False,
) -> dict[str, Any]:
    existing_panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == proj.id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    boarded_shot_ids = {p.shot_id for p in existing_panels if p.shot_id}
    all_shots = (
        db.query(Shot)
        .filter(Shot.project_id == proj.id)
        .order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number)
        .all()
    )

    if pull_all_unboarded:
        candidates = all_shots
    else:
        wanted = set(shot_ids or [])
        candidates = [sh for sh in all_shots if sh.id in wanted]

    next_num = len(existing_panels) + 1
    created_ids: list[str] = []
    skipped_count = 0

    for sh in candidates:
        if sh.id in boarded_shot_ids:
            skipped_count += 1
            continue
        code = sh.shot_code or sh.shot_number
        cam_note = f"{sh.shot_size} / {sh.camera_movement}".strip(" /")
        action_txt = sh.action or sh.description or ""
        cue_txt = sh.audio_cue_note or sh.audio_cue or ""
        art_rel = sh.reference_image_path or ""
        panel = StoryboardPanel(
            project_id=proj.id,
            shot_id=sh.id,
            scene_id=sh.scene_id,
            panel_number=next_num,
            shot_number_label=code,
            scene_number_label=sh.scene_number_label or "1",
            title=sh.title,
            description=action_txt,
            action_notes=action_txt,
            camera_movement=cam_note,
            camera_note=cam_note,
            audio_or_dialogue_cue=cue_txt,
            dialogue_snippet=cue_txt,
            image_path=art_rel,
            artwork_path=art_rel,
            duration_sec=float(sh.estimated_duration_sec or 3.0),
            status="rough" if art_rel else "empty",
            sort_order=next_num - 1,
        )
        db.add(panel)
        db.flush()
        created_ids.append(panel.id)
        boarded_shot_ids.add(sh.id)
        next_num += 1

    db.commit()
    refreshed = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == proj.id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    return {
        "created_count": len(created_ids),
        "skipped_count": skipped_count,
        "created_panel_ids": created_ids,
        "panels": serialize_enriched_panels(db, proj, refreshed),
    }


def promote_panel_to_shot(
    db: Session,
    proj: Project,
    panel: StoryboardPanel,
) -> dict[str, Any]:
    if panel.shot_id:
        existing = (
            db.query(Shot)
            .filter(Shot.id == panel.shot_id, Shot.project_id == proj.id)
            .first()
        )
        if existing:
            enriched = serialize_enriched_panels(db, proj, [panel])[0]
            return {
                "created": False,
                "shot_id": existing.id,
                "shot_code": existing.shot_code or existing.shot_number,
                "panel": enriched,
            }

    existing_shots = (
        db.query(Shot)
        .filter(Shot.project_id == proj.id)
        .order_by(Shot.sort_order)
        .all()
    )
    existing_codes = {
        (sh.shot_code or sh.shot_number or "").strip().upper()
        for sh in existing_shots
    }
    preferred = (panel.shot_number_label or "").strip()
    if not preferred or preferred.upper() in existing_codes:
        preferred = next_shot_code(
            [sh.shot_code or sh.shot_number for sh in existing_shots],
            panel.scene_number_label or "1",
        )

    cam_raw = (panel.camera_note or panel.camera_movement or "").strip()
    shot_size = "Medium (MS)"
    cam_move = "Static"
    if "/" in cam_raw:
        left, right = [p.strip() for p in cam_raw.split("/", 1)]
        if left:
            shot_size = left
        if right:
            cam_move = right
    elif cam_raw:
        cam_move = cam_raw

    dur_sec = max(1, int(round(panel.duration_sec or 3.0)))
    shot = Shot(
        project_id=proj.id,
        scene_id=panel.scene_id,
        shot_number=preferred,
        shot_code=preferred,
        scene_number_label=panel.scene_number_label or "1",
        title=panel.title or f"Shot {preferred}",
        description=panel.action_notes or panel.description or "",
        action=panel.action_notes or panel.description or "",
        shot_size=shot_size,
        camera_movement=cam_move,
        audio_cue=panel.dialogue_snippet or panel.audio_or_dialogue_cue or "",
        audio_cue_note=panel.dialogue_snippet or panel.audio_or_dialogue_cue or "",
        estimated_duration_sec=dur_sec,
        aspect_ratio=panel.aspect_ratio_override or proj.aspect_ratio or "16:9",
        reference_image_path=panel.artwork_path or panel.image_path or "",
        status="Boarded" if (panel.artwork_path or panel.image_path or panel.sketch_data_url) else "Planned",
        sort_order=len(existing_shots),
    )
    db.add(shot)
    db.flush()

    panel.shot_id = shot.id
    panel.shot_number_label = preferred
    db.commit()
    db.refresh(panel)
    enriched = serialize_enriched_panels(db, proj, [panel])[0]
    return {
        "created": True,
        "shot_id": shot.id,
        "shot_code": preferred,
        "panel": enriched,
    }


def duplicate_storyboard_panel(
    db: Session,
    proj: Project,
    src: StoryboardPanel,
) -> StoryboardPanelOut:
    all_panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == proj.id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    existing_labels = [p.shot_number_label for p in all_panels]
    next_label = next_shot_code(existing_labels, src.scene_number_label or "1")

    clone = StoryboardPanel(
        project_id=proj.id,
        shot_id=None,  # Duplicated beat starts unlinked so it doesn't collide 1:1 on shot_id
        scene_id=src.scene_id,
        asset_id=src.asset_id,
        panel_number=src.panel_number + 1,
        shot_number_label=next_label,
        scene_number_label=src.scene_number_label,
        title=f"{src.title} (Copy)" if "(Copy)" not in src.title else src.title,
        description=src.description,
        action_notes=src.action_notes,
        camera_movement=src.camera_movement,
        camera_note=src.camera_note,
        audio_or_dialogue_cue=src.audio_or_dialogue_cue,
        dialogue_snippet=src.dialogue_snippet,
        sfx_notes=src.sfx_notes,
        image_path=src.image_path,
        artwork_path=src.artwork_path,
        sketch_data_url=src.sketch_data_url,
        reference_image_path=src.reference_image_path,
        reference_opacity=src.reference_opacity,
        sketch_vector_json=src.sketch_vector_json,
        aspect_ratio_override=src.aspect_ratio_override,
        duration_sec=src.duration_sec,
        transition_out=src.transition_out,
        status=src.status if src.status != "approved" else "clean",
        version_history_json="[]",
        sort_order=src.sort_order + 1,
    )
    db.add(clone)
    db.flush()

    # Insert right after src and renumber deterministically
    ordered: list[StoryboardPanel] = []
    for p in all_panels:
        ordered.append(p)
        if p.id == src.id:
            ordered.append(clone)
    if clone not in ordered:
        ordered.append(clone)

    for idx, p in enumerate(ordered):
        p.sort_order = idx
        p.panel_number = idx + 1

    db.commit()
    db.refresh(clone)
    return serialize_enriched_panels(db, proj, [clone])[0]


def list_mind_studio_sketches_for_project(db: Session, project_id: str) -> list[dict[str, Any]]:
    boards = (
        db.query(MindMapBoard)
        .filter(MindMapBoard.project_id == project_id)
        .order_by(MindMapBoard.sort_order)
        .all()
    )
    board_map = {b.id: b.title for b in boards}
    if not board_map:
        return []
    sketches = (
        db.query(MindMapSketch)
        .filter(MindMapSketch.board_id.in_(list(board_map.keys())))
        .all()
    )
    out: list[dict[str, Any]] = []
    for sk in sketches:
        if not sk.svg_preview:
            continue
        svg_b64 = base64.b64encode(sk.svg_preview.encode("utf-8")).decode("ascii")
        out.append(
            {
                "id": sk.id,
                "board_id": sk.board_id,
                "board_title": board_map.get(sk.board_id, "Mind Studio"),
                "node_id": sk.node_id,
                "title": sk.title,
                "preview_data_url": f"data:image/svg+xml;base64,{svg_b64}",
            }
        )
    return out


def _image_data_uri_for_print(proj: Project, panel: StoryboardPanelOut) -> str:
    art_rel = panel.artwork_path or panel.image_path
    if art_rel:
        try:
            fp = resolve_project_subpath(proj.slug, art_rel)
            if fp.exists() and fp.is_file():
                ext = fp.suffix.lower().lstrip(".") or "png"
                if ext == "jpg":
                    ext = "jpeg"
                if ext == "svg":
                    ext = "svg+xml"
                b64 = base64.b64encode(fp.read_bytes()).decode("ascii")
                return f"data:image/{ext};base64,{b64}"
        except Exception:
            pass
    if panel.sketch_data_url:
        return panel.sketch_data_url
    return ""


def _ar_css(ar: str) -> str:
    mapping = {
        "16:9": "16 / 9",
        "9:16": "9 / 16",
        "2.39:1": "2.39 / 1",
        "4:3": "4 / 3",
        "1:1": "1 / 1",
    }
    return mapping.get((ar or "").strip(), "16 / 9")


def build_storyboard_print_html(
    proj: Project,
    panels: list[StoryboardPanelOut],
    layout: str = "3x2",
) -> str:
    norm_layout = layout if layout in ("3x2", "2x2", "1x4") else "3x2"
    per_page = 6 if norm_layout == "3x2" else 4
    total_dur = sum(float(p.duration_sec or 3.0) for p in panels)
    pages: list[list[StoryboardPanelOut]] = [
        panels[i : i + per_page] for i in range(0, max(1, len(panels)), per_page)
    ]

    grid_class = {
        "3x2": "grid-3x2",
        "2x2": "grid-2x2",
        "1x4": "grid-1x4",
    }[norm_layout]

    page_blocks: list[str] = []
    for pg_idx, chunk in enumerate(pages, start=1):
        cards_html: list[str] = []
        for p in chunk:
            img_uri = _image_data_uri_for_print(proj, p)
            ar_val = _ar_css(p.effective_aspect_ratio or proj.aspect_ratio)
            img_html = (
                f'<img src="{img_uri}" alt="{html.escape(p.title)}" />'
                if img_uri
                else '<div class="empty-frame">NO ARTWORK</div>'
            )
            cam_parts = [
                x
                for x in [
                    p.shot_size,
                    p.movement or p.camera_note or p.camera_movement,
                    p.lens_mm,
                ]
                if x
            ]
            cam_line = " • ".join(dict.fromkeys(cam_parts)) or "Camera TBD"
            link_tag = (
                f"Shot {html.escape(p.shot_code)}"
                if p.is_shot_linked
                else f"Standalone ({html.escape(p.shot_code)})"
            )
            cards_html.append(
                f"""
                <article class="panel-card {'row-card' if norm_layout == '1x4' else ''}">
                  <div class="frame-box" style="aspect-ratio: {ar_val};">
                    {img_html}
                    <span class="badge badge-gold">P{p.panel_number}</span>
                    <span class="badge badge-dark">Sc {html.escape(p.scene_number_label)} • {link_tag}</span>
                    <span class="badge badge-dur">{p.duration_sec:.1f}s</span>
                  </div>
                  <div class="meta-box">
                    <div class="panel-head">
                      <strong>{html.escape(p.title)}</strong>
                      <span class="trans">{html.escape(p.transition_out or 'Cut')}</span>
                    </div>
                    <div class="cam-line">{html.escape(cam_line)}</div>
                    {f'<p class="action">{html.escape(p.action_notes or p.description)}</p>' if (p.action_notes or p.description) else ''}
                    {f'<p class="dialogue"><strong>Dialogue:</strong> {html.escape(p.dialogue_snippet or p.audio_or_dialogue_cue)}</p>' if (p.dialogue_snippet or p.audio_or_dialogue_cue) else ''}
                    {f'<p class="sfx"><strong>SFX:</strong> {html.escape(p.sfx_notes)}</p>' if p.sfx_notes else ''}
                  </div>
                </article>
                """
            )
        page_blocks.append(
            f"""
            <section class="sheet-page">
              <header class="sheet-header">
                <div>
                  <div class="eyebrow">MITHRAMANDALI STUDIO • DIRECTOR STORYBOARD</div>
                  <h1>{html.escape(proj.title)}</h1>
                </div>
                <div class="header-meta">
                  <span>Aspect: {html.escape(proj.aspect_ratio or '16:9')}</span>
                  <span>Panels: {len(panels)}</span>
                  <span>Est. Animatic: {total_dur:.1f}s</span>
                  <span>Page {pg_idx}/{len(pages)}</span>
                </div>
              </header>
              <div class="panel-grid {grid_class}">
                {''.join(cards_html)}
              </div>
            </section>
            """
        )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>{html.escape(proj.title)} — Storyboard ({norm_layout})</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Noto+Sans+Telugu:wght@400;600;700&display=swap');
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 20px;
      background: #f4f4f6;
      color: #16181d;
      font-family: 'Noto Sans Telugu', 'Inter', system-ui, sans-serif;
    }}
    .print-toolbar {{
      max-width: 1120px;
      margin: 0 auto 16px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #14171f;
      color: #f4f1ea;
      padding: 10px 16px;
      border-radius: 6px;
      font-size: 13px;
    }}
    .print-toolbar button {{
      background: #8f171b;
      color: #fff;
      border: 0;
      padding: 7px 14px;
      border-radius: 4px;
      cursor: pointer;
      font-weight: 600;
    }}
    .sheet-page {{
      max-width: 1120px;
      margin: 0 auto 24px;
      background: #ffffff;
      border: 1px solid #d7dbe2;
      padding: 20px 22px;
      page-break-after: always;
    }}
    .sheet-page:last-child {{ page-break-after: auto; }}
    .sheet-header {{
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 2px solid #14171f;
      padding-bottom: 8px;
      margin-bottom: 14px;
    }}
    .eyebrow {{
      font-size: 10px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #8f171b;
      font-weight: 700;
    }}
    h1 {{ margin: 2px 0 0; font-size: 19px; }}
    .header-meta {{
      display: flex;
      gap: 12px;
      font-size: 11px;
      color: #4b5262;
    }}
    .panel-grid {{ display: grid; gap: 12px; }}
    .grid-3x2 {{ grid-template-columns: repeat(3, minmax(0, 1fr)); }}
    .grid-2x2 {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }}
    .grid-1x4 {{ grid-template-columns: 1fr; }}
    .panel-card {{
      border: 1px solid #cfd5df;
      border-radius: 5px;
      overflow: hidden;
      background: #fafbfc;
      display: flex;
      flex-direction: column;
      break-inside: avoid;
    }}
    .panel-card.row-card {{
      display: grid;
      grid-template-columns: 280px 1fr;
    }}
    .frame-box {{
      position: relative;
      background: #101218;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      max-height: 220px;
    }}
    .frame-box img {{ width: 100%; height: 100%; object-fit: contain; display: block; }}
    .empty-frame {{ color: #7e8798; font-size: 11px; letter-spacing: 0.1em; }}
    .badge {{
      position: absolute;
      font-size: 10px;
      padding: 2px 6px;
      border-radius: 3px;
      font-weight: 700;
    }}
    .badge-gold {{ top: 6px; left: 6px; background: #d1a75a; color: #111318; }}
    .badge-dark {{ top: 6px; right: 6px; background: rgba(16,18,24,0.85); color: #f4f1ea; border: 1px solid rgba(255,255,255,0.2); }}
    .badge-dur {{ bottom: 6px; right: 6px; background: rgba(16,18,24,0.85); color: #d1a75a; }}
    .meta-box {{ padding: 8px 10px; font-size: 11.5px; line-height: 1.45; }}
    .panel-head {{ display: flex; justify-content: space-between; gap: 6px; margin-bottom: 3px; }}
    .trans {{ font-size: 10px; color: #8f171b; font-weight: 600; text-transform: uppercase; }}
    .cam-line {{ font-size: 10.5px; color: #565f70; margin-bottom: 4px; }}
    .action {{ margin: 4px 0; color: #1f242d; }}
    .dialogue {{ margin: 3px 0; color: #6a4c13; }}
    .sfx {{ margin: 3px 0; color: #475569; }}
    @media print {{
      body {{ background: #fff; padding: 0; }}
      .print-toolbar {{ display: none; }}
      .sheet-page {{ border: 0; margin: 0; max-width: none; padding: 10mm; }}
    }}
  </style>
</head>
<body>
  <div class="print-toolbar">
    <span>Storyboard Print Layout: <strong>{norm_layout.upper()}</strong> • Press Ctrl+P / Save as PDF</span>
    <button onclick="window.print()">Print / Save PDF</button>
  </div>
  {''.join(page_blocks)}
</body>
</html>
"""


def _write_solid_png(dest: Path, width: int, height: int, rgb: tuple[int, int, int] = (17, 19, 24)) -> None:
    """Write a minimal valid uncompressed PNG without needing Pillow."""
    raw_row = b"\x00" + bytes(rgb) * width
    raw = raw_row * height
    compressed = zlib.compress(raw, level=6)

    def _chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    png_bytes = b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", compressed) + _chunk(b"IEND", b"")
    dest.write_bytes(png_bytes)


def _target_dimensions(aspect_ratio: str) -> tuple[int, int]:
    ar = (aspect_ratio or "16:9").strip()
    if ar == "9:16":
        return (720, 1280)
    if ar == "2.39:1":
        return (1280, 536)
    if ar == "4:3":
        return (960, 720)
    if ar == "1:1":
        return (720, 720)
    return (1280, 720)


def render_storyboard_animatic_mp4(
    db: Session,
    proj: Project,
    panels: list[StoryboardPanel],
    audio_track_id: Optional[str] = None,
) -> dict[str, Any]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return {
            "ok": False,
            "ffmpeg_available": False,
            "hint": "FFmpeg is not installed on PATH. Use Fullscreen Present / Animatic mode or Export Print PDF instead.",
        }

    if not panels:
        return {
            "ok": False,
            "ffmpeg_available": True,
            "hint": "Create at least one storyboard panel before rendering an animatic.",
        }

    w, h = _target_dimensions(proj.aspect_ratio or "16:9")
    app_cfg.ensure_project_directories(proj.slug)
    out_filename = f"animatic_{uuid.uuid4().hex[:8]}.mp4"
    rel_out = f"exports/{out_filename}"
    dest_mp4 = resolve_project_subpath(proj.slug, rel_out)
    dest_mp4.parent.mkdir(parents=True, exist_ok=True)

    audio_file: Path | None = None
    if audio_track_id:
        tr = (
            db.query(AudioTrack)
            .filter(AudioTrack.id == audio_track_id, AudioTrack.project_id == proj.id)
            .first()
        )
        if tr and tr.file_path:
            cand = resolve_project_subpath(proj.slug, tr.file_path)
            if cand.exists() and cand.is_file():
                audio_file = cand

    total_duration = 0.0
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        concat_lines: list[str] = []
        last_frame: Path | None = None

        for idx, p in enumerate(panels):
            frame_path = tmp / f"panel_{idx:04d}.png"
            dur = max(0.5, float(p.duration_sec or 3.0))
            total_duration += dur
            copied = False

            art_rel = p.artwork_path or p.image_path
            if art_rel:
                try:
                    src = resolve_project_subpath(proj.slug, art_rel)
                    if src.exists() and src.is_file():
                        ext = src.suffix.lower()
                        if ext in (".png", ".jpg", ".jpeg", ".webp"):
                            target_src = tmp / f"panel_{idx:04d}{ext}"
                            shutil.copy2(src, target_src)
                            frame_path = target_src
                            copied = True
                except Exception:
                    copied = False

            if not copied and p.sketch_data_url and p.sketch_data_url.startswith("data:image/"):
                try:
                    _, _, b64 = p.sketch_data_url.partition(",")
                    frame_path.write_bytes(base64.b64decode(b64))
                    copied = True
                except Exception:
                    copied = False

            if not copied:
                _write_solid_png(frame_path, w, h)

            safe_path = frame_path.as_posix().replace("'", "'\\''")
            concat_lines.append(f"file '{safe_path}'")
            concat_lines.append(f"duration {dur:.3f}")
            last_frame = frame_path

        if last_frame is not None:
            safe_last = last_frame.as_posix().replace("'", "'\\''")
            concat_lines.append(f"file '{safe_last}'")

        concat_txt = tmp / "panels.txt"
        concat_txt.write_text("\n".join(concat_lines), encoding="utf-8")

        vf = (
            f"scale={w}:{h}:force_original_aspect_ratio=decrease,"
            f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=#111318,fps=24,format=yuv420p"
        )
        cmd = [
            ffmpeg_bin,
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_txt),
        ]
        if audio_file:
            cmd.extend(["-i", str(audio_file), "-c:a", "aac", "-shortest"])
        cmd.extend(
            [
                "-vf",
                vf,
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                str(dest_mp4),
            ]
        )

        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        if proc.returncode != 0:
            return {
                "ok": False,
                "ffmpeg_available": True,
                "hint": f"FFmpeg animatic render failed: {proc.stderr[-300:] if proc.stderr else 'unknown error'}",
            }

    return {
        "ok": True,
        "ffmpeg_available": True,
        "relative_path": rel_out,
        "download_url": _media_url(proj.slug, rel_out),
        "duration_sec": round(total_duration, 2),
        "panel_count": len(panels),
    }
