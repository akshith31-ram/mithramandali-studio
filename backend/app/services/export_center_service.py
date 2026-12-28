from __future__ import annotations

import hashlib
import html
import io
import json
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from sqlalchemy.orm import Session

import app.config as app_cfg
from app.config import ensure_project_directories
from app.models.audio_timeline import AudioMarker, AudioSection, AudioTrack, TimelineElement, TimelineMarker, TimelineSequence, TimelineTrack
from app.models.export_record import ExportRecord
from app.models.google_workspace import GoogleWorkspaceLink
from app.models.mind_studio import MindMapBoard
from app.models.planning import Act, Beat
from app.models.project import Project
from app.models.screenplay import Scene, SceneElement
from app.models.story import Character, StoryFoundation, WorldItem
from app.models.visual_prod import Asset, ProductionTask, ShootBlock, Shot, StoryboardPanel
from app.services.audio_service import build_audacity_labels, build_cmx_3600_edl, build_markers_csv, build_srt, build_vtt, get_audio_capabilities
from app.services.dashboard_service import compute_project_readiness
from app.services.export_service import (
    build_screenplay_docx,
    build_screenplay_fdx,
    build_screenplay_fountain,
    build_screenplay_print_html,
    build_shot_list_csv,
    build_story_bible_docx,
    build_story_bible_markdown,
    build_tasks_csv,
)
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.production_service import build_call_sheet_html, build_production_ics
from app.services.shot_service import build_shots_print_html, serialize_enriched_shots
from app.services.storyboard_service import build_storyboard_print_html, serialize_enriched_panels
from app.services.timeline_service import (
    build_timeline_edl,
    build_timeline_fcpxml,
    build_timeline_srt,
    build_timeline_vtt,
    ensure_default_sequence_and_tracks,
)

_TELUGU_RE = re.compile(r"[\u0C00-\u0C7F]")


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("_")
    return cleaned or "export"


def _sha256(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def serialize_export_record(rec: ExportRecord) -> dict[str, Any]:
    try:
        opts = json.loads(rec.options_json or "{}")
    except Exception:
        opts = {}
    return {
        "id": rec.id,
        "project_id": rec.project_id,
        "artifact_type": rec.artifact_type,
        "format": rec.format,
        "filename": rec.filename,
        "relative_path": rec.relative_path,
        "file_size_bytes": rec.file_size_bytes,
        "sha256_hash": rec.sha256_hash,
        "options": opts,
        "drive_file_id": rec.drive_file_id,
        "created_at": rec.created_at.isoformat(),
    }


def save_export_artifact(
    db: Session,
    project: Project,
    *,
    artifact_type: str,
    fmt: str,
    filename: str,
    raw_bytes: bytes,
    options: Optional[dict[str, Any]] = None,
    subfolder: str = "exports",
) -> ExportRecord:
    proj_dir = ensure_project_directories(project.slug).resolve()
    target_dir = (proj_dir / subfolder).resolve()
    target_dir.mkdir(parents=True, exist_ok=True)
    safe_name = _safe_filename(filename)
    dest = (target_dir / safe_name).resolve()
    if proj_dir not in dest.parents:
        raise ValueError("Invalid export target path.")
    dest.write_bytes(raw_bytes)
    rec = ExportRecord(
        project_id=project.id,
        artifact_type=artifact_type,
        format=fmt,
        filename=safe_name,
        relative_path=f"{subfolder}/{safe_name}",
        file_size_bytes=len(raw_bytes),
        sha256_hash=_sha256(raw_bytes),
        options_json=json.dumps(options or {}, ensure_ascii=False),
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return rec


def compute_export_preflight(db: Session, project: Project) -> dict[str, Any]:
    pid = project.id
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == pid).first()
    characters = db.query(Character).filter(Character.project_id == pid).all()
    world_items = db.query(WorldItem).filter(WorldItem.project_id == pid).all()
    acts = db.query(Act).filter(Act.project_id == pid).all()
    beats = db.query(Beat).filter(Beat.project_id == pid).all()
    scenes = db.query(Scene).filter(Scene.project_id == pid).order_by(Scene.sort_order, Scene.scene_number).all()
    shots = db.query(Shot).filter(Shot.project_id == pid).all()
    panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == pid).order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number).all()
    tracks = db.query(AudioTrack).filter(AudioTrack.project_id == pid).all()
    sequences = db.query(TimelineSequence).filter(TimelineSequence.project_id == pid).all()
    tasks = db.query(ProductionTask).filter(ProductionTask.project_id == pid).all()
    blocks = db.query(ShootBlock).filter(ShootBlock.project_id == pid).all()
    assets = db.query(Asset).filter(Asset.project_id == pid).all()
    boards = db.query(MindMapBoard).filter(MindMapBoard.project_id == pid).all()

    char_names_upper = {c.name.strip().upper() for c in characters if c.name.strip()}
    telugu_detected = False
    unlinked_cues: set[str] = set()
    for sc in scenes:
        if _TELUGU_RE.search(sc.scene_title or "") or _TELUGU_RE.search(sc.description or ""):
            telugu_detected = True
        els = db.query(SceneElement).filter(SceneElement.scene_id == sc.id).all()
        for el in els:
            if _TELUGU_RE.search(el.content or ""):
                telugu_detected = True
            if el.element_type in ("character", "vo", "os"):
                cue = re.sub(r"\s*\([^)]*\)\s*$", "", (el.content or "").strip()).upper()
                if cue and cue not in char_names_upper:
                    unlinked_cues.add(cue)
    if not telugu_detected and foundation and _TELUGU_RE.search((foundation.logline or "") + (foundation.premise or "")):
        telugu_detected = True

    warnings: list[dict[str, str]] = []
    missing_art_panels = [p for p in panels if not (p.artwork_path or p.image_path or p.sketch_data_url)]
    if missing_art_panels:
        labels = ", ".join(f"P{p.panel_number}" for p in missing_art_panels[:4])
        warnings.append(
            {
                "id": "warn-panel-art",
                "severity": "info",
                "route": "storyboard",
                "label": f"{len(missing_art_panels)} Storyboard panel(s) missing artwork ({labels})",
            }
        )
    if unlinked_cues:
        warnings.append(
            {
                "id": "warn-unlinked-cues",
                "severity": "warning",
                "route": "screenplay",
                "label": f"Unlinked Screenplay cue(s): {', '.join(sorted(unlinked_cues)[:3])}",
            }
        )
    empty_acts = [a for a in acts if not any(b.act_id == a.id for b in beats)]
    if empty_acts:
        warnings.append(
            {
                "id": "warn-empty-acts",
                "severity": "info",
                "route": "beat-board",
                "label": f"{len(empty_acts)} Beat Board act(s) are empty",
            }
        )
    if not tracks:
        warnings.append(
            {
                "id": "warn-no-audio",
                "severity": "info",
                "route": "audio-studio",
                "label": "No Audio Studio tracks added yet",
            }
        )
    if telugu_detected:
        warnings.append(
            {
                "id": "warn-telugu-print",
                "severity": "info",
                "route": "export-center",
                "label": "Telugu Unicode detected — use Telugu-Safe Print PDF for accurate ligatures",
            }
        )

    proj_dir = (app_cfg.PROJECTS_DIR / project.slug).resolve()
    media_bytes: dict[str, int] = {"audio": 0, "assets": 0, "storyboards": 0, "exports": 0, "backups": 0}
    for sub in media_bytes:
        sub_dir = proj_dir / sub
        if sub_dir.exists():
            media_bytes[sub] = sum(f.stat().st_size for f in sub_dir.rglob("*") if f.is_file())

    non_backup_media = media_bytes["audio"] + media_bytes["assets"] + media_bytes["storyboards"] + media_bytes["exports"]
    db_estimate_bytes = max(12288, (len(scenes) * 1800) + (len(shots) * 600) + (len(panels) * 900) + (len(tasks) * 400) + (len(beats) * 450))

    ws_links = db.query(GoogleWorkspaceLink).filter(GoogleWorkspaceLink.project_id == pid).all()
    link_map = {lnk.entity_type: lnk for lnk in ws_links}
    oauth_status = oauth_manager.get_public_status()
    google_connected = bool(oauth_status.get("connected"))

    def _ws_entry(keys: tuple[str, ...], fallback_label: str) -> dict[str, Any]:
        for k in keys:
            if k in link_map:
                lnk = link_map[k]
                return {
                    "linked": True,
                    "title": lnk.google_title or fallback_label,
                    "url": lnk.google_url,
                    "sync_status": lnk.sync_status,
                }
        return {"linked": False, "title": fallback_label, "url": "", "sync_status": "offline" if not google_connected else "unlinked"}

    readiness = compute_project_readiness(db, pid)
    caps = get_audio_capabilities()

    return {
        "project_id": pid,
        "project_title": project.title,
        "telugu_detected": telugu_detected,
        "ffmpeg_available": bool(caps.get("ffmpeg")),
        "readiness_score": readiness.get("readiness_score", 0),
        "counts": {
            "story_bible": 1 if foundation else 0,
            "characters": len(characters),
            "world_items": len(world_items),
            "mind_maps": len(boards),
            "beats": len(beats),
            "scenes": len(scenes),
            "shots": len(shots),
            "storyboards": len(panels),
            "audio_tracks": len(tracks),
            "timeline_sequences": len(sequences),
            "tasks": len(tasks),
            "shoot_blocks": len(blocks),
            "assets": len(assets),
        },
        "warnings": warnings,
        "backup_estimate": {
            "db_estimate_bytes": db_estimate_bytes,
            "media_bytes": media_bytes,
            "full_backup_estimate_bytes": db_estimate_bytes + non_backup_media,
            "metadata_backup_estimate_bytes": db_estimate_bytes,
            "last_backup_at": project.last_backup_at.isoformat() if project.last_backup_at else None,
        },
        "workspace_links": {
            "connected": google_connected,
            "account_email": oauth_status.get("account_email", ""),
            "drive_folder": _ws_entry(("project_folder", "drive_root"), "Drive Workspace"),
            "story_bible_doc": _ws_entry(("story_bible_doc", "mind_map_outline_doc"), "Story Bible Doc"),
            "screenplay_doc": _ws_entry(("screenplay_doc",), "Screenplay Doc"),
            "shots_sheet": _ws_entry(("shots_sheet", "beat_sheet"), "Shot Sheet"),
            "tasks_list": _ws_entry(("tasks_list",), "Tasks"),
            "calendar_blocks": _ws_entry(("calendar_event", "shoot_block_event"), "Calendar"),
        },
    }


def _wrap_print_html(
    title: str,
    body_html: str,
    *,
    paper_size: str = "A4",
    watermark: str = "",
) -> str:
    page_sz = "letter" if paper_size.lower() == "letter" else "A4"
    wm_html = f'<div class="wm">{html.escape(watermark.strip())}</div>' if watermark.strip() else ""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{html.escape(title)}</title>
<style>
  @font-face {{
    font-family: 'Courier Prime';
    font-weight: 400;
    src: url('/api/screenplay/fonts/courier-prime-400.woff2') format('woff2');
  }}
  @font-face {{
    font-family: 'Courier Prime';
    font-weight: 700;
    src: url('/api/screenplay/fonts/courier-prime-700.woff2') format('woff2');
  }}
  @font-face {{
    font-family: 'Noto Sans Telugu';
    font-weight: 400;
    src: url('/api/screenplay/fonts/noto-sans-telugu-400.woff2') format('woff2');
  }}
  @font-face {{
    font-family: 'Noto Sans Telugu';
    font-weight: 600;
    src: url('/api/screenplay/fonts/noto-sans-telugu-600.woff2') format('woff2');
  }}
  @page {{
    size: {page_sz};
    margin: 18mm 16mm 18mm 18mm;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    background: #ffffff;
    color: #16181d;
    font-family: 'Noto Sans Telugu', system-ui, -apple-system, sans-serif;
    font-size: 10.5pt;
    line-height: 1.55;
    padding: 24px 32px;
  }}
  .wm {{
    position: fixed;
    top: 44%;
    left: 50%;
    transform: translate(-50%, -50%) rotate(-32deg);
    font-size: 54pt;
    font-weight: 700;
    color: rgba(143, 23, 27, 0.08);
    letter-spacing: 0.14em;
    pointer-events: none;
    z-index: 0;
    text-transform: uppercase;
    white-space: nowrap;
  }}
  .binder-section {{
    position: relative;
    z-index: 1;
    break-before: page;
    page-break-before: always;
    padding-top: 8px;
  }}
  .binder-section:first-of-type {{
    break-before: auto;
    page-break-before: auto;
  }}
  .cover-page {{
    min-height: 82vh;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    border: 2px solid #8f171b;
    padding: 36px;
    background: linear-gradient(180deg, #faf8f4 0%, #ffffff 100%);
  }}
  .eyebrow {{
    font-size: 9pt;
    font-weight: 700;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: #8f171b;
  }}
  .cover-title {{
    font-size: 28pt;
    font-weight: 700;
    margin: 12px 0 6px;
    color: #111318;
  }}
  .section-title {{
    font-size: 15pt;
    font-weight: 700;
    color: #8f171b;
    border-bottom: 2px solid #d1a75a;
    padding-bottom: 4px;
    margin: 0 0 12px;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 14px;
    font-size: 9pt;
  }}
  th {{
    background: #1a1d24;
    color: #f4f1ea;
    text-align: left;
    padding: 6px 8px;
  }}
  td {{
    border-bottom: 1px solid #d8dce3;
    padding: 6px 8px;
    vertical-align: top;
  }}
  .script-wrap {{
    font-family: 'Courier Prime', 'Noto Sans Telugu', monospace;
    font-size: 11.5pt;
    max-width: 6.5in;
  }}
  .sp-heading {{ font-weight: 700; text-transform: uppercase; margin: 14px 0 6px; }}
  .sp-character {{ margin: 10px 0 0 2.0in; font-weight: 700; text-transform: uppercase; }}
  .sp-parenthetical {{ margin: 0 0 0 1.4in; font-style: italic; }}
  .sp-dialogue {{ margin: 0 1.0in 6px 1.0in; }}
  .sp-transition {{ text-align: right; text-transform: uppercase; margin: 10px 0; font-weight: 700; }}
  .sp-action {{ margin: 0 0 8px; }}
  .sb-grid {{ display: grid; gap: 10px; }}
  .sb-grid-3x2 {{ grid-template-columns: repeat(3, minmax(0, 1fr)); }}
  .sb-grid-2x2 {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }}
  .sb-card {{ border: 1px solid #cbd2dc; padding: 8px; border-radius: 4px; break-inside: avoid; }}
  .sb-card img {{ width: 100%; aspect-ratio: 16/9; object-fit: contain; background: #111318; border-radius: 2px; }}
  .kpi-row {{ display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 16px; }}
  .kpi-box {{ border: 1px solid #d1a75a; padding: 10px; border-radius: 4px; background: #fdfbf7; }}
  @media print {{
    body {{ padding: 0; }}
    .no-print {{ display: none !important; }}
  }}
</style>
</head>
<body>
{wm_html}
{body_html}
</body>
</html>"""


def build_story_bible_print_html(
    db: Session,
    project: Project,
    *,
    paper_size: str = "A4",
    watermark: str = "",
) -> str:
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).first()
    chars = db.query(Character).filter(Character.project_id == project.id).order_by(Character.sort_order).all()
    worlds = db.query(WorldItem).filter(WorldItem.project_id == project.id).all()
    beats = db.query(Beat).filter(Beat.project_id == project.id).order_by(Beat.sort_order).all()

    parts = [
        f'<div class="binder-section"><h1 class="section-title">{html.escape(project.title)} — Story & Development Bible</h1>'
    ]
    if foundation:
        parts.append(
            f"<p><strong>Logline:</strong> {html.escape(foundation.logline or '-')}</p>"
            f"<p><strong>Premise:</strong> {html.escape(foundation.premise or '-')}</p>"
            f"<p><strong>Theme:</strong> {html.escape(foundation.theme or '-')} | <strong>Stakes:</strong> {html.escape(foundation.stakes or '-')}</p>"
        )
    if chars:
        rows = "".join(
            f"<tr><td><strong>{html.escape(c.name)}</strong></td><td>{html.escape(c.role)}</td>"
            f"<td>{html.escape(c.want or '-')}</td><td>{html.escape(c.fatal_flaw or '-')}</td>"
            f"<td>{html.escape(c.dialogue_style or '-')}</td></tr>"
            for c in chars
        )
        parts.append(
            "<h3>Characters</h3><table><thead><tr><th>Name</th><th>Role</th><th>Want</th><th>Flaw</th><th>Voice</th></tr></thead>"
            f"<tbody>{rows}</tbody></table>"
        )
    if worlds:
        wrows = "".join(
            f"<tr><td>{html.escape(w.item_type)}</td><td><strong>{html.escape(w.name)}</strong></td><td>{html.escape(w.description or '-')}</td></tr>"
            for w in worlds
        )
        parts.append(
            "<h3>World & Locations</h3><table><thead><tr><th>Type</th><th>Name</th><th>Details</th></tr></thead>"
            f"<tbody>{wrows}</tbody></table>"
        )
    if beats:
        brows = "".join(
            f"<tr><td>{html.escape(b.beat_type)}</td><td><strong>{html.escape(b.title)}</strong></td>"
            f"<td>{b.estimated_duration_sec}s</td><td>{html.escape(b.description or '-')}</td></tr>"
            for b in beats
        )
        parts.append(
            "<h3>Beat Architecture</h3><table><thead><tr><th>Type</th><th>Beat</th><th>Dur</th><th>Description</th></tr></thead>"
            f"<tbody>{brows}</tbody></table>"
        )
    parts.append("</div>")
    return _wrap_print_html(f"{project.title} — Story Bible", "\n".join(parts), paper_size=paper_size, watermark=watermark)


def build_progress_report_print_html(
    db: Session,
    project: Project,
    *,
    paper_size: str = "A4",
    watermark: str = "",
) -> str:
    pre = compute_export_preflight(db, project)
    c = pre["counts"]
    tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project.id).order_by(ProductionTask.sort_order).all()
    done_count = sum(1 for t in tasks if (t.status or "").lower() in ("completed", "done"))
    trows = "".join(
        f"<tr><td>{html.escape(t.title)}</td><td>{html.escape(t.department)}</td>"
        f"<td>{html.escape(t.priority)}</td><td>{html.escape(t.status)}</td><td>{html.escape(t.due_date or '-')}</td></tr>"
        for t in tasks
    ) or '<tr><td colspan="5">No tasks logged yet.</td></tr>'
    body = f"""
    <div class="binder-section">
      <h1 class="section-title">{html.escape(project.title)} — Production Readiness Report</h1>
      <div class="kpi-row">
        <div class="kpi-box"><div class="eyebrow">Readiness</div><strong>{pre['readiness_score']}%</strong></div>
        <div class="kpi-box"><div class="eyebrow">Scenes / Shots</div><strong>{c['scenes']} / {c['shots']}</strong></div>
        <div class="kpi-box"><div class="eyebrow">Storyboards</div><strong>{c['storyboards']} frames</strong></div>
        <div class="kpi-box"><div class="eyebrow">Tasks Done</div><strong>{done_count} / {len(tasks)}</strong></div>
      </div>
      <table>
        <thead><tr><th>Task</th><th>Department</th><th>Priority</th><th>Status</th><th>Due</th></tr></thead>
        <tbody>{trows}</tbody>
      </table>
    </div>
    """
    return _wrap_print_html(f"{project.title} — Progress Report", body, paper_size=paper_size, watermark=watermark)


def build_master_binder_html(
    db: Session,
    project: Project,
    *,
    sections: list[str],
    paper_size: str = "A4",
    watermark: str = "",
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
    storyboard_layout: str = "3x2",
) -> str:
    sec_set = set(sections or ["cover", "story_bible", "screenplay", "shot_list", "storyboard", "call_sheet", "progress_report"])
    pre = compute_export_preflight(db, project)
    blocks: list[str] = []

    if "cover" in sec_set:
        toc_items = "".join(
            f"<li>{html.escape(label)}</li>"
            for key, label in (
                ("story_bible", f"Story & Development Bible ({pre['counts']['characters']} Characters, {pre['counts']['beats']} Beats)"),
                ("screenplay", f"Screenplay ({pre['counts']['scenes']} Scene(s))"),
                ("shot_list", f"Shot List ({pre['counts']['shots']} Shot(s))"),
                ("storyboard", f"Storyboard Frames ({pre['counts']['storyboards']} Panel(s))"),
                ("call_sheet", f"Shoot-Day Call Sheet ({pre['counts']['shoot_blocks']} Shoot Block(s))"),
                ("progress_report", f"Production Readiness Report ({pre['readiness_score']}%)"),
            )
            if key in sec_set
        )
        blocks.append(
            f"""
            <div class="binder-section cover-page">
              <div>
                <div class="eyebrow">MITHRAMANDALI STUDIO • MASTER PRE-PRODUCTION BINDER</div>
                <h1 class="cover-title">{html.escape(project.title)}</h1>
                <p>{html.escape(project.project_type)} • {html.escape(project.language)} • {html.escape(project.aspect_ratio)} • Target: {html.escape(project.target_duration)}</p>
                {f'<p><em>{html.escape(project.logline_short)}</em></p>' if project.logline_short else ''}
                <hr style="border:none;border-top:1px solid #d1a75a;margin:20px 0;" />
                <h3>Included Binder Sections</h3>
                <ul>{toc_items}</ul>
              </div>
              <div style="font-size:9pt;color:#555;">Generated {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} • Local-First Archive</div>
            </div>
            """
        )

    if "story_bible" in sec_set:
        inner = build_story_bible_print_html(db, project, paper_size=paper_size)
        m = re.search(r"<body>(.*)</body>", inner, re.S)
        if m:
            blocks.append(m.group(1))

    if "screenplay" in sec_set:
        scenes = db.query(Scene).filter(Scene.project_id == project.id).order_by(Scene.sort_order, Scene.scene_number).all()
        sp_parts = ['<div class="binder-section"><h1 class="section-title">Screenplay</h1><div class="script-wrap">']
        for sc in scenes:
            num = f"{sc.scene_number}. " if include_scene_numbers else ""
            sp_parts.append(f'<div class="sp-heading">{num}{html.escape(sc.slugline.upper())}</div>')
            els = db.query(SceneElement).filter(SceneElement.scene_id == sc.id).order_by(SceneElement.sort_order).all()
            for el in els:
                txt = (el.content or "").strip()
                if not include_studio_cues:
                    txt = re.sub(r"\[\[(?:SHOT|SFX):[^\]]+\]\]", "", txt).strip()
                if not txt:
                    continue
                if el.element_type in ("character", "vo", "os"):
                    ext = f" ({el.extension})" if el.extension else ""
                    sp_parts.append(f'<p class="sp-character">{html.escape(txt.upper())}{html.escape(ext)}</p>')
                elif el.element_type == "parenthetical":
                    sp_parts.append(f'<p class="sp-parenthetical">{html.escape(txt)}</p>')
                elif el.element_type == "dialogue":
                    sp_parts.append(f'<p class="sp-dialogue">{html.escape(txt)}</p>')
                elif el.element_type == "transition":
                    sp_parts.append(f'<p class="sp-transition">{html.escape(txt.upper())}</p>')
                else:
                    sp_parts.append(f'<p class="sp-action">{html.escape(txt)}</p>')
        if not scenes:
            sp_parts.append("<p>No screenplay scenes created yet.</p>")
        sp_parts.append("</div></div>")
        blocks.append("\n".join(sp_parts))

    if "shot_list" in sec_set:
        shots = db.query(Shot).filter(Shot.project_id == project.id).order_by(Shot.sort_order, Shot.shot_number).all()
        enriched_shots = serialize_enriched_shots(db, project.id, shots, project_slug=project.slug)
        srows = "".join(
            f"<tr><td><strong>{html.escape(s.shot_code or s.shot_number)}</strong></td><td>{html.escape(s.title)}</td>"
            f"<td>{html.escape(s.shot_size)} • {html.escape(s.lens_info)} • {html.escape(s.camera_movement)}</td>"
            f"<td>{s.estimated_duration_sec}s</td><td>{html.escape(s.lighting or '-')}</td><td>{html.escape(s.status)}</td></tr>"
            for s in enriched_shots
        ) or '<tr><td colspan="6">No shots planned yet.</td></tr>'
        blocks.append(
            f'<div class="binder-section"><h1 class="section-title">Shot List</h1>'
            f'<table><thead><tr><th>Code</th><th>Shot</th><th>Specs</th><th>Dur</th><th>Lighting</th><th>Status</th></tr></thead><tbody>{srows}</tbody></table></div>'
        )

    if "storyboard" in sec_set:
        panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project.id).order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number).all()
        enriched_panels = serialize_enriched_panels(db, project, panels)
        grid_cls = "sb-grid-2x2" if storyboard_layout == "2x2" else "sb-grid-3x2"
        cards = "".join(
            f'<div class="sb-card"><div><strong>P{p.panel_number} ({html.escape(p.shot_number_label)})</strong> — {html.escape(p.title)}</div>'
            + (f'<img src="{html.escape(p.artwork_url)}" alt="P{p.panel_number}" />' if p.artwork_url else '<div style="padding:18px 8px;background:#f3f4f6;text-align:center;font-size:8pt;color:#666;">No Artwork</div>')
            + f'<div style="font-size:8.5pt;margin-top:4px;">{html.escape(p.action_notes or p.description or "-")}</div>'
            + (f'<div style="font-size:8.5pt;color:#8f171b;">"{html.escape(p.dialogue_snippet)}"</div>' if p.dialogue_snippet else "")
            + "</div>"
            for p in enriched_panels
        ) or "<p>No storyboard panels yet.</p>"
        blocks.append(
            f'<div class="binder-section"><h1 class="section-title">Storyboard Contact Sheet ({storyboard_layout})</h1>'
            f'<div class="sb-grid {grid_cls}">{cards}</div></div>'
        )

    if "call_sheet" in sec_set:
        tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project.id).all()
        shoot_blocks = db.query(ShootBlock).filter(ShootBlock.project_id == project.id).order_by(ShootBlock.shoot_date).all()
        cs_html = build_call_sheet_html(db, project, tasks, shoot_blocks)
        m = re.search(r"<body>(.*)</body>", cs_html, re.S)
        blocks.append(f'<div class="binder-section"><h1 class="section-title">Shoot-Day Call Sheet</h1>{m.group(1) if m else cs_html}</div>')

    if "progress_report" in sec_set:
        pr_html = build_progress_report_print_html(db, project, paper_size=paper_size)
        m = re.search(r"<body>(.*)</body>", pr_html, re.S)
        if m:
            blocks.append(m.group(1))

    return _wrap_print_html(
        f"{project.title} — Master Pre-Production Binder",
        "\n".join(blocks),
        paper_size=paper_size,
        watermark=watermark,
    )


def build_production_workbook_xlsx(db: Session, project: Project) -> bytes:
    """Styled multi-sheet openpyxl Production Workbook with live SUM/COUNTA/COUNTIF formulas."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    header_fill = PatternFill(start_color="1A1D24", end_color="1A1D24", fill_type="solid")
    gold_font = Font(name="Calibri", size=11, bold=True, color="D1A75A")
    bold_font = Font(name="Calibri", size=11, bold=True, color="111318")

    def _style_sheet(ws, headers: list[str]):
        ws.append(headers)
        ws.freeze_panes = "A2"
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = gold_font
            cell.alignment = Alignment(vertical="center", horizontal="left")

    def _autofit(ws):
        for col in ws.columns:
            max_len = 10
            col_letter = get_column_letter(col[0].column)
            for cell in col:
                val = str(cell.value or "")
                if not val.startswith("="):
                    max_len = max(max_len, min(46, len(val) + 3))
            ws.column_dimensions[col_letter].width = max_len

    # 1. Summary sheet
    ws_sum = wb.active
    ws_sum.title = "Summary"
    _style_sheet(ws_sum, ["Metric", "Value", "Notes"])
    ws_sum.append(["Slate Title", project.title, f"{project.project_type} ({project.language})"])
    ws_sum.append(["Aspect Ratio / Runtime", f"{project.aspect_ratio} • {project.target_duration}", project.status])
    ws_sum.append(["Total Shots", "=MAX(0, COUNTA('Shot List'!A:A)-2)", "Computed from Shot List tab"])
    ws_sum.append(["Total Shot Duration (sec)", "='Shot List'!I2", "Linked from Shot List formula"])
    ws_sum.append(["Total Beats", "=MAX(0, COUNTA('Beat Sheet'!A:A)-1)", "Computed from Beat Sheet tab"])
    ws_sum.append(["Total Production Tasks", "=MAX(0, COUNTA('Production Tasks & Budget'!A:A)-2)", "Computed from Tasks tab"])
    ws_sum.append(["Completed Tasks", "=COUNTIF('Production Tasks & Budget'!D:D, \"Completed\")", "Live COUNTIF formula"])
    ws_sum.append(["Estimated Budget (INR)", "='Production Tasks & Budget'!G2", "Sum of task estimates"])
    ws_sum.append(["Actual Spend (INR)", "='Production Tasks & Budget'!H2", "Sum of actual spend"])
    _autofit(ws_sum)

    # 2. Shot List sheet
    ws_shots = wb.create_sheet("Shot List")
    _style_sheet(
        ws_shots,
        ["Code", "Scene #", "Title", "Size", "Angle", "Movement", "Lens", "FPS", "Duration (s)", "Lighting", "Location", "Characters", "VFX", "Priority", "Status"],
    )
    shots = db.query(Shot).filter(Shot.project_id == project.id).order_by(Shot.sort_order, Shot.shot_number).all()
    ws_shots.append(["TOTAL", "", "", "", "", "", "", "", f"=SUM(I3:I{max(3, len(shots) + 2)})", "", "", "", "", "", ""])
    ws_shots.cell(row=2, column=1).font = bold_font
    ws_shots.cell(row=2, column=9).font = bold_font
    for sh in shots:
        ws_shots.append([
            sh.shot_code or sh.shot_number,
            sh.scene_number_label,
            sh.title,
            sh.shot_size,
            sh.camera_angle,
            sh.camera_movement,
            sh.lens_info,
            sh.fps,
            sh.estimated_duration_sec,
            sh.lighting,
            sh.location_name,
            sh.character_name,
            "Yes" if sh.vfx_required else "No",
            sh.priority,
            sh.status,
        ])
    _autofit(ws_shots)

    # 3. Beat Sheet
    ws_beats = wb.create_sheet("Beat Sheet")
    _style_sheet(ws_beats, ["Act", "Title", "Type", "Tension (1-10)", "Value Shift", "Est (s)", "Location", "Status", "Description"])
    acts = {a.id: a.title for a in db.query(Act).filter(Act.project_id == project.id).all()}
    beats = db.query(Beat).filter(Beat.project_id == project.id).order_by(Beat.sort_order).all()
    for b in beats:
        ws_beats.append([
            acts.get(b.act_id, "Act"),
            b.title,
            b.beat_type,
            b.tension_level,
            b.value_shift,
            b.estimated_duration_sec,
            b.location_label,
            b.status,
            b.description,
        ])
    _autofit(ws_beats)

    # 4. Production Tasks & Budget
    ws_tasks = wb.create_sheet("Production Tasks & Budget")
    _style_sheet(ws_tasks, ["Title", "Department", "Priority", "Status", "Assignee", "Due Date", "Est Cost (INR)", "Actual Cost (INR)", "Notes"])
    tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project.id).order_by(ProductionTask.sort_order).all()
    last_row = max(3, len(tasks) + 2)
    ws_tasks.append(["TOTALS", "", "", "", "", "", f"=SUM(G3:G{last_row})", f"=SUM(H3:H{last_row})", ""])
    ws_tasks.cell(row=2, column=1).font = bold_font
    ws_tasks.cell(row=2, column=7).font = bold_font
    ws_tasks.cell(row=2, column=8).font = bold_font
    for t in tasks:
        ws_tasks.append([
            t.title,
            t.department,
            t.priority,
            t.status,
            t.assignee_name,
            t.due_date,
            float(t.estimated_cost or 0),
            float(t.actual_cost or 0),
            t.notes,
        ])
    _autofit(ws_tasks)

    # 5. Characters & Locations
    ws_chars = wb.create_sheet("Characters & Locations")
    _style_sheet(ws_chars, ["Category", "Name", "Role / Type", "Core Want / Rules", "Voice / Description"])
    for c in db.query(Character).filter(Character.project_id == project.id).order_by(Character.sort_order).all():
        ws_chars.append(["Character", c.name, c.role, c.want or c.motivation, c.dialogue_style or c.personality])
    for w in db.query(WorldItem).filter(WorldItem.project_id == project.id).all():
        ws_chars.append(["Location/World", w.name, w.item_type, w.world_rules, w.description])
    _autofit(ws_chars)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _fmt_srt_time(ms: int, sep: str = ",") -> str:
    hrs = ms // 3600000
    rem = ms % 3600000
    mins = rem // 60000
    rem %= 60000
    secs = rem // 1000
    millis = rem % 1000
    return f"{hrs:02d}:{mins:02d}:{secs:02d}{sep}{millis:03d}"


def build_project_subtitles(
    db: Session,
    project: Project,
    tracks: list[TimelineTrack],
    elements: list[TimelineElement],
    *,
    fmt: str = "srt",
) -> str:
    raw = build_timeline_vtt(db, tracks, elements) if fmt == "vtt" else build_timeline_srt(db, tracks, elements)
    if (fmt == "srt" and raw.strip()) or (fmt == "vtt" and len(raw.splitlines()) > 3):
        return raw
    # Fallback cleanly from Screenplay dialogue lines when Timeline has no placed dialogue clips yet
    scenes = db.query(Scene).filter(Scene.project_id == project.id).order_by(Scene.sort_order, Scene.scene_number).all()
    cues: list[tuple[int, int, str]] = []
    cursor_ms = 0
    for sc in scenes:
        els = db.query(SceneElement).filter(SceneElement.scene_id == sc.id).order_by(SceneElement.sort_order).all()
        speaker = ""
        for el in els:
            txt = (el.content or "").strip()
            if not txt:
                continue
            if el.element_type in ("character", "vo", "os"):
                speaker = txt.upper()
            elif el.element_type == "dialogue":
                dur_ms = max(2000, min(7000, len(txt.split()) * 420))
                line = f"{speaker}: {txt}" if speaker else txt
                cues.append((cursor_ms, cursor_ms + dur_ms, line))
                cursor_ms += dur_ms + 300
    if fmt == "vtt":
        out = ["WEBVTT", ""]
        for i, (s, e, t) in enumerate(cues, start=1):
            out.append(f"{i}\n{_fmt_srt_time(s, '.')} --> {_fmt_srt_time(e, '.')}\n{t}\n")
        return "\n".join(out)
    out = []
    for i, (s, e, t) in enumerate(cues, start=1):
        out.append(f"{i}\n{_fmt_srt_time(s, ',')} --> {_fmt_srt_time(e, ',')}\n{t}\n")
    return "\n".join(out)


def build_deliverables_pack_zip(
    db: Session,
    project: Project,
    *,
    sections: list[str],
    paper_size: str = "A4",
    watermark: str = "",
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
    storyboard_layout: str = "3x2",
) -> bytes:
    slug = _safe_filename(project.slug)
    sec_set = set(sections or ["cover", "story_bible", "screenplay", "shot_list", "storyboard", "call_sheet", "progress_report"])
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            f"{slug}_Master_Binder_Print.html",
            build_master_binder_html(
                db,
                project,
                sections=sections,
                paper_size=paper_size,
                watermark=watermark,
                include_scene_numbers=include_scene_numbers,
                include_studio_cues=include_studio_cues,
                storyboard_layout=storyboard_layout,
            ).encode("utf-8"),
        )
        if "story_bible" in sec_set:
            zf.writestr(f"01_Story_Bible/{slug}_story_bible.md", build_story_bible_markdown(db, project).encode("utf-8"))
            zf.writestr(f"01_Story_Bible/{slug}_story_bible.docx", build_story_bible_docx(db, project))
            zf.writestr(f"01_Story_Bible/{slug}_story_bible_print.html", build_story_bible_print_html(db, project, paper_size=paper_size, watermark=watermark).encode("utf-8"))
        if "screenplay" in sec_set:
            zf.writestr(f"02_Screenplay/{slug}_screenplay.fdx", build_screenplay_fdx(db, project, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues))
            zf.writestr(f"02_Screenplay/{slug}_screenplay.fountain", build_screenplay_fountain(db, project, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues).encode("utf-8"))
            zf.writestr(f"02_Screenplay/{slug}_screenplay.docx", build_screenplay_docx(db, project, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues))
            zf.writestr(f"02_Screenplay/{slug}_screenplay_print.html", build_screenplay_print_html(db, project, include_scene_numbers=include_scene_numbers, include_studio_cues=include_studio_cues, watermark=watermark).encode("utf-8"))
        if sec_set.intersection({"shot_list", "storyboard", "call_sheet", "progress_report"}):
            zf.writestr(f"03_Production_Pack/{slug}_production_workbook.xlsx", build_production_workbook_xlsx(db, project))
            zf.writestr(f"03_Production_Pack/{slug}_shot_list.csv", build_shot_list_csv(db, project))
            zf.writestr(f"03_Production_Pack/{slug}_tasks.csv", build_tasks_csv(db, project))
            tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project.id).all()
            blocks = db.query(ShootBlock).filter(ShootBlock.project_id == project.id).all()
            zf.writestr(f"03_Production_Pack/{slug}_shoot_schedule.ics", build_production_ics(project, tasks, blocks).encode("utf-8"))
            zf.writestr(f"03_Production_Pack/{slug}_call_sheet_print.html", build_call_sheet_html(db, project, tasks, blocks).encode("utf-8"))

        # 04_NLE_Handoff
        seq, tracks = ensure_default_sequence_and_tracks(db, project.id)
        elems = db.query(TimelineElement).filter(TimelineElement.project_id == project.id, TimelineElement.sequence_id == seq.id).order_by(TimelineElement.start_ms).all()
        tmarkers = db.query(TimelineMarker).filter(TimelineMarker.project_id == project.id, TimelineMarker.sequence_id == seq.id).all()
        zf.writestr(f"04_NLE_Handoff/{slug}_rough_cut.fcpxml", build_timeline_fcpxml(project, seq, tracks, elems, tmarkers).encode("utf-8"))
        zf.writestr(f"04_NLE_Handoff/{slug}_rough_cut.edl", build_timeline_edl(seq, tracks, elems, tmarkers).encode("utf-8"))
        zf.writestr(f"04_NLE_Handoff/{slug}_subtitles.srt", build_project_subtitles(db, project, tracks, elems, fmt="srt").encode("utf-8"))
        zf.writestr(f"04_NLE_Handoff/{slug}_subtitles.vtt", build_project_subtitles(db, project, tracks, elems, fmt="vtt").encode("utf-8"))

        first_track = db.query(AudioTrack).filter(AudioTrack.project_id == project.id).first()
        if first_track:
            amarkers = db.query(AudioMarker).filter(AudioMarker.audio_track_id == first_track.id).all()
            asections = db.query(AudioSection).filter(AudioSection.audio_track_id == first_track.id).all()
            zf.writestr(f"04_NLE_Handoff/{slug}_audio_markers.csv", build_markers_csv(first_track.title, amarkers, asections).encode("utf-8"))
            zf.writestr(f"04_NLE_Handoff/{slug}_audacity_labels.txt", build_audacity_labels(amarkers, asections).encode("utf-8"))

    return buf.getvalue()
