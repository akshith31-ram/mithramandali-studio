from __future__ import annotations

import csv
import html
import io
from pathlib import Path
import re
from typing import Iterable

from sqlalchemy.orm import Session

from app.config import PROJECTS_DIR
from app.models.planning import Act, Beat
from app.models.project import Project
from app.models.screenplay import Scene, SceneElement
from app.models.story import (
    Character,
    CharacterRelationship,
    SnowflakeStage,
    StoryFoundation,
    Storyline,
    WorldItem,
)
from app.models.visual_prod import ProductionTask, Shot, StoryboardPanel


_STUDIO_CUE_RE = re.compile(r"\s*\[\[(?:SHOT|SFX|BEAT):[^\]]+\]\]\s*")
_TELUGU_RE = re.compile(r"[\u0C00-\u0C7F]")
_EXT_SUFFIX_RE = re.compile(r"\s*\((V\.O\.|O\.S\.|CONT'D)\)\s*$", re.IGNORECASE)


def _fetch_project_scenes(db: Session, project_id: str) -> list[Scene]:
    return (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )


def _clean_script_text(txt: str, include_studio_cues: bool) -> str:
    raw = (txt or "").strip()
    if not raw:
        return ""
    if not include_studio_cues:
        raw = _STUDIO_CUE_RE.sub(" ", raw).strip()
        raw = re.sub(r" {2,}", " ", raw)
    return raw


def _format_character_cue(el: SceneElement, prev_speaker: str | None = None) -> tuple[str, str]:
    """Returns (formatted_cue, clean_base_name) preserving V.O. / O.S. / CONT'D cleanly."""
    raw = (el.content or "").strip().upper()
    ext = (getattr(el, "extension", "") or "").strip().upper()
    if not ext:
        if el.element_type == "vo":
            ext = "V.O."
        elif el.element_type == "os":
            ext = "O.S."
    m = _EXT_SUFFIX_RE.search(raw)
    if m:
        if not ext:
            ext = m.group(1).upper()
        raw = _EXT_SUFFIX_RE.sub("", raw).strip()
    if not ext and prev_speaker and raw == prev_speaker:
        ext = "CONT'D"
    formatted = f"{raw} ({ext})" if ext and raw else raw
    return formatted, raw


def _is_redundant_heading(idx: int, el: SceneElement, sc: Scene) -> bool:
    if idx != 0 or el.element_type != "scene_heading":
        return False
    el_norm = (el.content or "").strip().upper()
    sc_norm = (sc.slugline or "").strip().upper()
    return not el_norm or el_norm == sc_norm


def build_screenplay_fountain(
    db: Session,
    project: Project,
    *,
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
) -> str:
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).first()
    lines = [
        f"Title: {project.title}",
        "Credit: Written in MITHRAMANDALI STUDIO",
        f"Draft date: {project.creation_date}",
    ]
    if foundation and foundation.logline:
        lines.append(f"Notes: {foundation.logline}")
    lines.append("")

    scenes = _fetch_project_scenes(db, project.id)
    for sc in scenes:
        slug = (sc.slugline or "INT. LOCATION - DAY").strip().upper()
        heading_line = f".{slug} #{sc.scene_number}#" if include_scene_numbers else f".{slug}"
        lines.append(heading_line)
        lines.append("")
        elements = (
            db.query(SceneElement)
            .filter(SceneElement.scene_id == sc.id)
            .order_by(SceneElement.sort_order)
            .all()
        )
        prev_speaker: str | None = None
        for idx, el in enumerate(elements):
            if _is_redundant_heading(idx, el, sc):
                continue
            txt = _clean_script_text(el.content, include_studio_cues)
            if not txt:
                continue
            t = el.element_type
            if t == "scene_heading":
                lines.append(f".{txt.upper()}")
                prev_speaker = None
            elif t in ("character", "vo", "os"):
                cue, base = _format_character_cue(el, prev_speaker)
                prev_speaker = base or prev_speaker
                lines.append(f"@{cue}")
            elif t == "parenthetical":
                wrapped = txt if txt.startswith("(") else f"({txt})"
                lines.append(wrapped)
            elif t == "transition":
                lines.append(f"> {txt.upper()}")
                prev_speaker = None
            else:
                lines.append(txt)
            lines.append("")
    return "\n".join(lines).strip() + "\n"


def build_screenplay_fdx(
    db: Session,
    project: Project,
    *,
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
) -> bytes:
    fountain_txt = build_screenplay_fountain(
        db,
        project,
        include_scene_numbers=include_scene_numbers,
        include_studio_cues=include_studio_cues,
    )
    from screenplain.export import fdx as sp_fdx
    from screenplain.parsers import fountain as sp_fountain

    sp = sp_fountain.parse(io.StringIO(fountain_txt))
    out = io.StringIO()
    sp_fdx.to_fdx(sp, out)
    return out.getvalue().encode("utf-8")


def build_screenplay_txt(
    db: Session,
    project: Project,
    *,
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
) -> str:
    lines = [
        project.title.upper(),
        f"{project.project_type} | {project.language} | {project.target_duration}",
        "=" * 64,
        "",
    ]
    for sc in _fetch_project_scenes(db, project.id):
        prefix = f"{sc.scene_number}. " if include_scene_numbers else ""
        lines.append(f"{prefix}{sc.slugline.upper()}")
        lines.append("")
        elements = (
            db.query(SceneElement)
            .filter(SceneElement.scene_id == sc.id)
            .order_by(SceneElement.sort_order)
            .all()
        )
        prev_speaker: str | None = None
        for idx, el in enumerate(elements):
            if _is_redundant_heading(idx, el, sc):
                continue
            txt = _clean_script_text(el.content, include_studio_cues)
            if not txt:
                continue
            t = el.element_type
            if t in ("character", "vo", "os"):
                cue, base = _format_character_cue(el, prev_speaker)
                prev_speaker = base or prev_speaker
                lines.append(f"                    {cue}")
            elif t == "parenthetical":
                wrapped = txt if txt.startswith("(") else f"({txt})"
                lines.append(f"                {wrapped}")
            elif t == "dialogue":
                lines.append(f"          {txt}")
                lines.append("")
            elif t == "transition":
                lines.append(f"                                        {txt.upper()}")
                lines.append("")
                prev_speaker = None
            else:
                lines.append(txt)
                lines.append("")
        lines.append("")
    return "\n".join(lines)


def build_screenplay_print_html(
    db: Session,
    project: Project,
    *,
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
    watermark: str = "",
) -> str:
    """Offline Print-Ready HTML screenplay view using bundled Courier Prime + Noto Sans Telugu for accurate Telugu PDF shaping."""
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).first()
    scenes = _fetch_project_scenes(db, project.id)
    blocks_html: list[str] = []

    for sc in scenes:
        sc_num_str = f"{sc.scene_number}. " if include_scene_numbers else ""
        sc_title_attr = f'<span class="sc-title">[{html.escape(sc.scene_title)}]</span>' if sc.scene_title else ""
        blocks_html.append(
            f'<section class="scene-block" id="scene-{sc.scene_number}">'
            f'<div class="sp-heading"><span class="sc-num">{sc_num_str}</span>{html.escape(sc.slugline.upper())} {sc_title_attr}</div>'
        )
        elements = (
            db.query(SceneElement)
            .filter(SceneElement.scene_id == sc.id)
            .order_by(SceneElement.sort_order)
            .all()
        )
        prev_speaker: str | None = None
        for idx, el in enumerate(elements):
            if _is_redundant_heading(idx, el, sc):
                continue
            txt = _clean_script_text(el.content, include_studio_cues)
            if not txt:
                continue
            has_te = bool(_TELUGU_RE.search(txt))
            te_cls = " has-telugu" if has_te else ""
            t = el.element_type
            if t == "scene_heading":
                blocks_html.append(f'<p class="sp-heading{te_cls}">{html.escape(txt.upper())}</p>')
                prev_speaker = None
            elif t in ("character", "vo", "os"):
                cue, base = _format_character_cue(el, prev_speaker)
                prev_speaker = base or prev_speaker
                blocks_html.append(f'<p class="sp-character{te_cls}">{html.escape(cue)}</p>')
            elif t == "parenthetical":
                wrapped = txt if txt.startswith("(") else f"({txt})"
                blocks_html.append(f'<p class="sp-parenthetical{te_cls}">{html.escape(wrapped)}</p>')
            elif t == "dialogue":
                blocks_html.append(f'<p class="sp-dialogue{te_cls}">{html.escape(txt)}</p>')
            elif t == "transition":
                blocks_html.append(f'<p class="sp-transition{te_cls}">{html.escape(txt.upper())}</p>')
                prev_speaker = None
            else:
                blocks_html.append(f'<p class="sp-action{te_cls}">{html.escape(txt)}</p>')
        blocks_html.append("</section>")

    wm_html = f'<div class="watermark">{html.escape(watermark.strip())}</div>' if watermark.strip() else ""
    logline_html = f'<p class="title-logline">{html.escape(foundation.logline)}</p>' if foundation and foundation.logline else ""

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{html.escape(project.title)} — Screenplay Print View</title>
<style>
  @font-face {{
    font-family: 'Courier Prime';
    font-style: normal;
    font-weight: 400;
    src: url('/api/screenplay/fonts/courier-prime-400.woff2') format('woff2');
  }}
  @font-face {{
    font-family: 'Courier Prime';
    font-style: normal;
    font-weight: 700;
    src: url('/api/screenplay/fonts/courier-prime-700.woff2') format('woff2');
  }}
  @font-face {{
    font-family: 'Noto Sans Telugu';
    font-style: normal;
    font-weight: 400;
    src: url('/api/screenplay/fonts/noto-sans-telugu-400.woff2') format('woff2');
  }}
  @font-face {{
    font-family: 'Noto Sans Telugu';
    font-style: normal;
    font-weight: 600;
    src: url('/api/screenplay/fonts/noto-sans-telugu-600.woff2') format('woff2');
  }}
  @page {{
    size: letter;
    margin: 1in 1in 1in 1.5in;
    @top-right {{
      content: counter(page) ".";
      font-family: "Courier Prime", "Courier New", monospace;
      font-size: 11pt;
    }}
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    background: #1a1b1e;
    color: #111;
    font-family: "Courier Prime", "Noto Sans Telugu", "Courier New", monospace;
    font-size: 12pt;
    line-height: 1.25;
  }}
  .no-print {{
    position: sticky;
    top: 0;
    z-index: 20;
    background: #111315;
    color: #f4f1ea;
    border-bottom: 1px solid #2b2f36;
    padding: 10px 20px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 13px;
  }}
  .no-print button {{
    background: #D1A75A;
    color: #111315;
    border: none;
    border-radius: 5px;
    padding: 7px 14px;
    font-weight: 600;
    cursor: pointer;
  }}
  .sheet {{
    width: 8.5in;
    min-height: 11in;
    margin: 24px auto;
    padding: 1in 1in 1in 1.5in;
    background: #ffffff;
    box-shadow: 0 20px 50px rgba(0,0,0,0.45);
    position: relative;
  }}
  .title-page {{
    text-align: center;
    padding: 2.2in 0 1.4in 0;
    border-bottom: 1px solid #e5e5e5;
    margin-bottom: 0.6in;
    page-break-after: always;
  }}
  .title-page h1 {{ font-size: 18pt; text-transform: uppercase; letter-spacing: 0.06em; margin: 0 0 12pt; }}
  .title-meta {{ font-size: 11pt; color: #444; margin: 4pt 0; }}
  .title-logline {{ font-size: 10.5pt; color: #333; max-width: 4.8in; margin: 18pt auto 0; }}
  .scene-block {{ margin-bottom: 14pt; }}
  .sp-heading {{ font-weight: 700; text-transform: uppercase; margin: 16pt 0 6pt; page-break-after: avoid; }}
  .sc-title {{ font-weight: 400; font-size: 9.5pt; color: #666; text-transform: none; margin-left: 6pt; }}
  .sp-action {{ margin: 0 0 8pt; }}
  .sp-character {{ font-weight: 700; text-transform: uppercase; margin: 10pt 0 0 2.0in; page-break-after: avoid; }}
  .sp-parenthetical {{ margin: 0 1.4in 0 1.5in; font-style: italic; }}
  .sp-dialogue {{ margin: 0 1.0in 8pt 1.0in; }}
  .sp-transition {{ text-align: right; font-weight: 700; text-transform: uppercase; margin: 10pt 0; }}
  .has-telugu {{
    font-family: "Noto Sans Telugu", "Courier Prime", sans-serif;
    line-height: 1.42;
  }}
  .watermark {{
    position: fixed;
    top: 44%;
    left: 50%;
    transform: translate(-50%, -50%) rotate(-32deg);
    font-size: 64pt;
    font-weight: 700;
    color: rgba(143, 23, 27, 0.09);
    pointer-events: none;
    text-transform: uppercase;
    z-index: 5;
  }}
  @media print {{
    body {{ background: #fff; }}
    .no-print {{ display: none !important; }}
    .sheet {{ width: auto; min-height: auto; margin: 0; padding: 0; box-shadow: none; }}
  }}
</style>
</head>
<body>
  <div class="no-print">
    <div><strong>{html.escape(project.title)}</strong> — Telugu-Safe Print-Ready Screenplay (Courier Prime + Noto Sans Telugu)</div>
    <button onclick="window.print()">Print / Save as PDF</button>
  </div>
  {wm_html}
  <main class="sheet">
    <header class="title-page">
      <h1>{html.escape(project.title)}</h1>
      <div class="title-meta">{html.escape(project.project_type)} | {html.escape(project.language)} | {html.escape(project.genre or 'Drama')}</div>
      <div class="title-meta">MITHRAMANDALI STUDIO • Draft: {html.escape(project.creation_date)}</div>
      {logline_html}
    </header>
    {''.join(blocks_html)}
  </main>
</body>
</html>"""


def build_screenplay_pdf(
    db: Session,
    project: Project,
    *,
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
    watermark: str = "",
) -> bytes:
    fountain_txt = build_screenplay_fountain(
        db,
        project,
        include_scene_numbers=include_scene_numbers,
        include_studio_cues=include_studio_cues,
    )
    # Use screenplain PDF cleanly when ASCII-compatible and no custom watermark requested
    if not _TELUGU_RE.search(fountain_txt) and not watermark.strip():
        try:
            from screenplain.export import pdf as sp_pdf
            from screenplain.parsers import fountain as sp_fountain

            sp = sp_fountain.parse(io.StringIO(fountain_txt))
            out = io.BytesIO()
            sp_pdf.to_pdf(sp, out)
            pdf_bytes = out.getvalue()
            if pdf_bytes.startswith(b"%PDF"):
                return pdf_bytes
        except Exception:
            pass

    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import inch
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=letter,
        leftMargin=1.5 * inch,
        rightMargin=1.0 * inch,
        topMargin=1.0 * inch,
        bottomMargin=1.0 * inch,
        title=project.title,
    )
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("TitleSP", parent=styles["Normal"], fontName="Courier-Bold", fontSize=18, leading=24, alignment=1)
    meta_st = ParagraphStyle("MetaSP", parent=styles["Normal"], fontName="Courier", fontSize=10, leading=14, alignment=1)
    slug_st = ParagraphStyle("SlugSP", parent=styles["Normal"], fontName="Courier-Bold", fontSize=11.5, leading=15, spaceBefore=14, spaceAfter=6)
    action_st = ParagraphStyle("ActionSP", parent=styles["Normal"], fontName="Courier", fontSize=11, leading=14, spaceAfter=8)
    char_st = ParagraphStyle("CharSP", parent=styles["Normal"], fontName="Courier-Bold", fontSize=11, leading=13, leftIndent=2.0 * inch, spaceBefore=6, spaceAfter=1)
    paren_st = ParagraphStyle("ParenSP", parent=styles["Normal"], fontName="Courier", fontSize=10.5, leading=13, leftIndent=1.5 * inch, rightIndent=1.5 * inch, spaceAfter=1)
    dial_st = ParagraphStyle("DialSP", parent=styles["Normal"], fontName="Courier", fontSize=11, leading=14, leftIndent=1.0 * inch, rightIndent=1.0 * inch, spaceAfter=8)
    trans_st = ParagraphStyle("TransSP", parent=styles["Normal"], fontName="Courier-Bold", fontSize=11, leading=14, alignment=2, spaceBefore=6, spaceAfter=8)

    story = [
        Spacer(1, 0.6 * inch),
        Paragraph(_esc(project.title.upper()), title_st),
        Spacer(1, 8),
        Paragraph(_esc(f"{project.project_type}  |  {project.genre or 'Drama'}  |  {project.language}"), meta_st),
        Paragraph(_esc(f"MITHRAMANDALI STUDIO  |  Draft: {project.creation_date}"), meta_st),
        Spacer(1, 0.4 * inch),
    ]

    for sc in _fetch_project_scenes(db, project.id):
        prefix = f"{sc.scene_number}. " if include_scene_numbers else ""
        story.append(Paragraph(_esc(f"{prefix}{sc.slugline.upper()}"), slug_st))
        elements = (
            db.query(SceneElement)
            .filter(SceneElement.scene_id == sc.id)
            .order_by(SceneElement.sort_order)
            .all()
        )
        prev_speaker: str | None = None
        for idx, el in enumerate(elements):
            if _is_redundant_heading(idx, el, sc):
                continue
            txt = _clean_script_text(el.content, include_studio_cues)
            if not txt:
                continue
            t = el.element_type
            if t == "scene_heading":
                story.append(Paragraph(_esc(txt.upper()), slug_st))
                prev_speaker = None
            elif t in ("character", "vo", "os"):
                cue, base = _format_character_cue(el, prev_speaker)
                prev_speaker = base or prev_speaker
                story.append(Paragraph(_esc(cue), char_st))
            elif t == "parenthetical":
                wrapped = txt if txt.startswith("(") else f"({txt})"
                story.append(Paragraph(_esc(wrapped), paren_st))
            elif t == "dialogue":
                story.append(Paragraph(_esc(txt), dial_st))
            elif t == "transition":
                story.append(Paragraph(_esc(txt.upper()), trans_st))
                prev_speaker = None
            else:
                story.append(Paragraph(_esc(txt), action_st))

    def _draw_chrome(canvas, _doc):
        canvas.saveState()
        canvas.setFont("Courier", 10)
        canvas.drawRightString(letter[0] - 1.0 * inch, letter[1] - 0.65 * inch, f"{canvas.getPageNumber()}.")
        if watermark.strip():
            canvas.setFont("Helvetica-Bold", 48)
            canvas.setFillColorRGB(0.56, 0.09, 0.11, alpha=0.10)
            canvas.translate(letter[0] / 2, letter[1] / 2)
            canvas.rotate(35)
            canvas.drawCentredString(0, 0, watermark.strip().upper()[:24])
        canvas.restoreState()

    doc.build(story, onFirstPage=_draw_chrome, onLaterPages=_draw_chrome)
    return buf.getvalue()


def _apply_screenplay_run_fonts(run, *, bold: bool = False, italic: bool = False) -> None:
    from docx.oxml.ns import qn
    from docx.shared import Pt

    run.font.name = "Courier Prime"
    run.font.size = Pt(12)
    run.bold = bold
    run.italic = italic
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.get_or_add_rFonts()
    rFonts.set(qn("w:ascii"), "Courier Prime")
    rFonts.set(qn("w:hAnsi"), "Courier Prime")
    rFonts.set(qn("w:cs"), "Noto Sans Telugu")
    rFonts.set(qn("w:eastAsia"), "Noto Sans Telugu")


def build_screenplay_docx(
    db: Session,
    project: Project,
    *,
    include_scene_numbers: bool = True,
    include_studio_cues: bool = True,
) -> bytes:
    from docx import Document
    from docx.shared import Inches, Pt

    doc = Document()
    for sec in doc.sections:
        sec.left_margin = Inches(1.5)
        sec.right_margin = Inches(1.0)
        sec.top_margin = Inches(1.0)
        sec.bottom_margin = Inches(1.0)

    normal = doc.styles["Normal"]
    normal.font.name = "Courier Prime"
    normal.font.size = Pt(12)

    h = doc.add_heading(project.title.upper(), level=0)
    h.alignment = 1
    sub = doc.add_paragraph(f"{project.project_type} | {project.language} | {project.target_duration}")
    sub.alignment = 1

    for sc in _fetch_project_scenes(db, project.id):
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(12)
        prefix = f"{sc.scene_number}. " if include_scene_numbers else ""
        run = p.add_run(f"{prefix}{sc.slugline.upper()}")
        _apply_screenplay_run_fonts(run, bold=True)
        elements = (
            db.query(SceneElement)
            .filter(SceneElement.scene_id == sc.id)
            .order_by(SceneElement.sort_order)
            .all()
        )
        prev_speaker: str | None = None
        for idx, el in enumerate(elements):
            if _is_redundant_heading(idx, el, sc):
                continue
            txt = _clean_script_text(el.content, include_studio_cues)
            if not txt:
                continue
            t = el.element_type
            ep = doc.add_paragraph()
            if t == "scene_heading":
                _apply_screenplay_run_fonts(ep.add_run(txt.upper()), bold=True)
                prev_speaker = None
            elif t in ("character", "vo", "os"):
                ep.paragraph_format.left_indent = Inches(2.0)
                ep.paragraph_format.space_after = Pt(2)
                cue, base = _format_character_cue(el, prev_speaker)
                prev_speaker = base or prev_speaker
                _apply_screenplay_run_fonts(ep.add_run(cue), bold=True)
            elif t == "parenthetical":
                ep.paragraph_format.left_indent = Inches(1.5)
                ep.paragraph_format.space_after = Pt(2)
                _apply_screenplay_run_fonts(ep.add_run(txt if txt.startswith("(") else f"({txt})"), italic=True)
            elif t == "dialogue":
                ep.paragraph_format.left_indent = Inches(1.0)
                ep.paragraph_format.right_indent = Inches(1.0)
                _apply_screenplay_run_fonts(ep.add_run(txt))
            elif t == "transition":
                ep.alignment = 2
                _apply_screenplay_run_fonts(ep.add_run(txt.upper()), bold=True)
                prev_speaker = None
            else:
                _apply_screenplay_run_fonts(ep.add_run(txt))

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def build_story_bible_markdown(db: Session, project: Project) -> str:
    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project.id).first()
    snowflake = db.query(SnowflakeStage).filter(SnowflakeStage.project_id == project.id).order_by(SnowflakeStage.stage_number).all()
    chars = db.query(Character).filter(Character.project_id == project.id).order_by(Character.sort_order).all()
    rels = db.query(CharacterRelationship).filter(CharacterRelationship.project_id == project.id).all()
    world = db.query(WorldItem).filter(WorldItem.project_id == project.id).all()
    storylines = db.query(Storyline).filter(Storyline.project_id == project.id).all()
    acts = db.query(Act).filter(Act.project_id == project.id).order_by(Act.sort_order).all()
    beats = db.query(Beat).filter(Beat.project_id == project.id).order_by(Beat.sort_order).all()

    out = [f"# {project.title} — Story & Pre-Production Bible", ""]
    out.append(f"- **Type**: {project.project_type} | **Genre**: {project.genre or 'N/A'} | **Language**: {project.language}")
    out.append(f"- **Status**: {project.status} | **Target Duration**: {project.target_duration}")
    if project.short_description:
        out.append(f"\n{project.short_description}\n")

    if foundation:
        out.extend(["## Story Foundation", ""])
        for field in (
            "core_idea", "premise", "logline", "theme", "central_conflict", "story_question",
            "target_audience", "tone", "emotional_experience", "beginning", "middle", "ending",
            "synopsis", "full_summary",
        ):
            val = getattr(foundation, field, "")
            if val:
                out.append(f"### {field.replace('_', ' ').title()}\n{val}\n")

    if any(s.content for s in snowflake):
        out.extend(["## Snowflake Method", ""])
        for s in snowflake:
            if s.content:
                out.append(f"### Stage {s.stage_number}: {s.title}\n{s.content}\n")

    if chars:
        out.extend(["## Characters", ""])
        char_map = {c.id: c.name for c in chars}
        for c in chars:
            out.append(f"### {c.name} ({c.role}{', ' + c.age if c.age else ''})")
            for lbl, val in (
                ("Personality", c.personality), ("Motivation", c.motivation), ("Goals", c.goals),
                ("Fears", c.fears), ("Internal Conflict", c.internal_conflict), ("External Conflict", c.external_conflict),
                ("Backstory", c.backstory), ("Arc", c.character_arc), ("Dialogue Style", c.dialogue_style),
                ("Appearance", c.appearance), ("Notes", c.notes),
            ):
                if val:
                    out.append(f"- **{lbl}**: {val}")
            out.append("")
        if rels:
            out.append("### Relationships")
            for r in rels:
                out.append(
                    f"- **{char_map.get(r.source_character_id, '?')} ↔ {char_map.get(r.target_character_id, '?')}** "
                    f"[{r.relationship_type}]: {r.description}"
                )
            out.append("")

    if world:
        out.extend(["## World Building", ""])
        for w in world:
            out.append(f"### [{w.item_type}] {w.name}")
            if w.time_period:
                out.append(f"- **Time Period**: {w.time_period}")
            if w.description:
                out.append(f"- **Description**: {w.description}")
            if w.world_rules:
                out.append(f"- **World Rules**: {w.world_rules}")
            if w.cultural_details:
                out.append(f"- **Cultural Details**: {w.cultural_details}")
            out.append("")

    if storylines:
        out.extend(["## Storylines & Plot Structure", ""])
        for sl in storylines:
            out.append(f"### [{sl.plot_type}] {sl.title}")
            for lbl, val in (("Summary", sl.summary), ("Conflicts", sl.conflicts), ("Turning Points", sl.turning_points), ("Climax", sl.climax), ("Resolution", sl.resolution)):
                if val:
                    out.append(f"- **{lbl}**: {val}")
            out.append("")

    if beats:
        out.extend(["## Beat Board", ""])
        act_map = {a.id: a.title for a in acts}
        for b in beats:
            out.append(f"- **[{act_map.get(b.act_id, 'Act')}] {b.title}** ({b.status}, ~{b.estimated_duration_sec}s): {b.description}")
        out.append("")

    return "\n".join(out)


def build_story_bible_pdf(db: Session, project: Project) -> bytes:
    md_text = build_story_bible_markdown(db, project)
    return _markdown_lines_to_pdf(project.title, md_text)


def build_story_bible_docx(db: Session, project: Project) -> bytes:
    from docx import Document

    md_text = build_story_bible_markdown(db, project)
    doc = Document()
    for line in md_text.splitlines():
        if line.startswith("# "):
            doc.add_heading(line[2:], level=0)
        elif line.startswith("## "):
            doc.add_heading(line[3:], level=1)
        elif line.startswith("### "):
            doc.add_heading(line[4:], level=2)
        elif line.startswith("- "):
            doc.add_paragraph(line[2:], style="List Bullet")
        elif line.strip():
            doc.add_paragraph(line)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def build_shot_list_csv(db: Session, project: Project) -> bytes:
    shots = (
        db.query(Shot)
        .filter(Shot.project_id == project.id)
        .order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number)
        .all()
    )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Shot #", "Scene #", "Title", "Size", "Angle", "Movement", "Lens",
        "Start", "End", "Duration(s)", "Subject", "Character", "Location",
        "Action", "Composition", "Lighting", "Props", "VFX", "Transition",
        "Audio Cue", "Difficulty", "Priority", "Status", "Notes",
    ])
    for s in shots:
        writer.writerow([
            s.shot_number, s.scene_number_label, s.title, s.shot_size, s.camera_angle,
            s.camera_movement, s.lens_info, s.start_timestamp, s.end_timestamp,
            s.estimated_duration_sec, s.subject, s.character_name, s.location_name,
            s.action, s.composition, s.lighting, s.props, s.vfx, s.transition,
            s.audio_cue, s.difficulty, s.priority, s.status, s.notes,
        ])
    return buf.getvalue().encode("utf-8-sig")


def build_shot_list_pdf(db: Session, project: Project) -> bytes:
    shots = (
        db.query(Shot)
        .filter(Shot.project_id == project.id)
        .order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number)
        .all()
    )
    buf = io.BytesIO()
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import inch
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    doc = SimpleDocTemplate(buf, pagesize=letter, leftMargin=0.5 * inch, rightMargin=0.5 * inch, topMargin=0.6 * inch, bottomMargin=0.6 * inch)
    styles = getSampleStyleSheet()
    h = ParagraphStyle("H", parent=styles["Heading1"], textColor=colors.HexColor("#8F171B"))
    cell_st = ParagraphStyle("C", parent=styles["Normal"], fontSize=8, leading=10)
    story = [
        Paragraph(_esc(f"{project.title} — Shot List ({len(shots)} shots)"), h),
        Spacer(1, 10),
    ]
    rows = [[
        Paragraph("<b>Sc / Shot</b>", cell_st),
        Paragraph("<b>Title & Action</b>", cell_st),
        Paragraph("<b>Framing / Lens</b>", cell_st),
        Paragraph("<b>Time / Cue</b>", cell_st),
        Paragraph("<b>Location / Status</b>", cell_st),
    ]]
    for s in shots:
        rows.append([
            Paragraph(_esc(f"Sc {s.scene_number_label} / {s.shot_number}"), cell_st),
            Paragraph(_esc(f"<b>{s.title}</b><br/>{s.action or s.description}"), cell_st),
            Paragraph(_esc(f"{s.shot_size} | {s.camera_angle}<br/>{s.camera_movement} ({s.lens_info})"), cell_st),
            Paragraph(_esc(f"{s.start_timestamp} -> {s.end_timestamp}<br/>{s.audio_cue}"), cell_st),
            Paragraph(_esc(f"{s.location_name or '-'}<br/>{s.status} ({s.priority})"), cell_st),
        ])
    t = Table(rows, colWidths=[0.9 * inch, 2.3 * inch, 1.5 * inch, 1.4 * inch, 1.4 * inch], repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F2229")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#F4F1EA")),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CCCCCC")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(t)
    doc.build(story)
    return buf.getvalue()


def build_storyboard_pdf(db: Session, project: Project) -> bytes:
    panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project.id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    buf = io.BytesIO()
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import inch
    from reportlab.platypus import Image as RLImage
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    doc = SimpleDocTemplate(buf, pagesize=letter, leftMargin=0.6 * inch, rightMargin=0.6 * inch, topMargin=0.6 * inch, bottomMargin=0.6 * inch)
    styles = getSampleStyleSheet()
    h = ParagraphStyle("SBH", parent=styles["Heading1"], textColor=colors.HexColor("#8F171B"))
    meta = ParagraphStyle("SBM", parent=styles["Normal"], fontSize=9.5, leading=13)
    story = [Paragraph(_esc(f"{project.title} — Storyboard ({len(panels)} panels)"), h), Spacer(1, 12)]

    for p in panels:
        story.append(Paragraph(_esc(f"<b>Panel {p.panel_number} | Sc {p.scene_number_label} / Shot {p.shot_number_label} — {p.title}</b>"), meta))
        if p.image_path:
            img_file = (PROJECTS_DIR / project.slug / p.image_path).resolve()
            if img_file.exists() and img_file.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
                try:
                    story.append(Spacer(1, 4))
                    story.append(RLImage(str(img_file), width=4.8 * inch, height=2.7 * inch, kind="proportional"))
                except Exception:
                    pass
        if p.description:
            story.append(Paragraph(_esc(f"Visual: {p.description}"), meta))
        if p.camera_movement or p.audio_or_dialogue_cue:
            story.append(Paragraph(_esc(f"Camera: {p.camera_movement or '-'}  |  Audio/Dialogue: {p.audio_or_dialogue_cue or '-'}"), meta))
        story.append(Spacer(1, 14))

    doc.build(story)
    return buf.getvalue()


def build_tasks_csv(db: Session, project: Project) -> bytes:
    tasks = (
        db.query(ProductionTask)
        .filter(ProductionTask.project_id == project.id)
        .order_by(ProductionTask.department, ProductionTask.sort_order)
        .all()
    )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Title", "Department", "Priority", "Status", "Start Date", "Due Date", "Assignee", "Description", "Notes"])
    for t in tasks:
        writer.writerow([t.title, t.department, t.priority, t.status, t.start_date, t.due_date, t.assignee_name, t.description, t.notes])
    return buf.getvalue().encode("utf-8-sig")


def build_progress_report_pdf(db: Session, project: Project) -> bytes:
    scenes = db.query(Scene).filter(Scene.project_id == project.id).count()
    beats = db.query(Beat).filter(Beat.project_id == project.id).count()
    chars = db.query(Character).filter(Character.project_id == project.id).count()
    shots = db.query(Shot).filter(Shot.project_id == project.id).count()
    panels = db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project.id).count()
    tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project.id).all()
    done_tasks = sum(1 for t in tasks if t.status == "Completed")
    md = "\n".join([
        f"# {project.title} — Production Progress Report",
        "",
        f"- **Type**: {project.project_type}",
        f"- **Status**: {project.status}",
        f"- **Genre / Language**: {project.genre or '-'} / {project.language}",
        f"- **Characters**: {chars}",
        f"- **Beat Board Cards**: {beats}",
        f"- **Screenplay Scenes**: {scenes}",
        f"- **Shot List Entries**: {shots}",
        f"- **Storyboard Panels**: {panels}",
        f"- **Production Tasks**: {done_tasks}/{len(tasks)} Completed",
        "",
        "## Task Breakdown",
        *[f"- [{t.status}] ({t.department} / {t.priority}) {t.title} — Due: {t.due_date or 'TBD'}" for t in tasks],
    ])
    return _markdown_lines_to_pdf(f"{project.title} Progress Report", md)


def _markdown_lines_to_pdf(title: str, md_text: str) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import inch
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=letter, leftMargin=0.8 * inch, rightMargin=0.8 * inch, topMargin=0.75 * inch, bottomMargin=0.75 * inch, title=title)
    styles = getSampleStyleSheet()
    h1 = ParagraphStyle("H1", parent=styles["Heading1"], textColor=colors.HexColor("#8F171B"), spaceBefore=10, spaceAfter=6)
    h2 = ParagraphStyle("H2", parent=styles["Heading2"], textColor=colors.HexColor("#7A5A1E"), spaceBefore=10, spaceAfter=4)
    h3 = ParagraphStyle("H3", parent=styles["Heading3"], spaceBefore=6, spaceAfter=2)
    body = ParagraphStyle("Body", parent=styles["Normal"], fontSize=10, leading=14, spaceAfter=4)

    story = []
    for line in md_text.splitlines():
        if line.startswith("# "):
            story.append(Paragraph(_esc(line[2:]), h1))
        elif line.startswith("## "):
            story.append(Paragraph(_esc(line[3:]), h2))
        elif line.startswith("### "):
            story.append(Paragraph(_esc(line[4:]), h3))
        elif line.startswith("- "):
            story.append(Paragraph(_esc(f"• {line[2:]}"), body))
        elif line.strip():
            story.append(Paragraph(_esc(line), body))
        else:
            story.append(Spacer(1, 4))
    doc.build(story)
    return buf.getvalue()


def _esc(text: str) -> str:
    return (
        (text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
