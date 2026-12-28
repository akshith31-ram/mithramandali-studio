from __future__ import annotations

import json
import re
from datetime import date
from typing import Any, AsyncGenerator, Optional

import httpx
from sqlalchemy.orm import Session

from app.config import load_app_settings
from app.models.ai_copilot import AIMessage, AIStagingAction, AIThread
from app.models.audio_timeline import AudioMarker, AudioTrack
from app.models.google_workspace import GoogleWorkspaceLink
from app.models.planning import Act, Beat
from app.models.project import Note, Project
from app.models.screenplay import Scene, SceneElement
from app.models.story import Character, Idea, StoryFoundation, WorldItem
from app.models.visual_prod import ProductionTask, Shot, StoryboardPanel
from app.routers.projects import get_project_or_404, log_activity
from app.routers.screenplay import _create_snapshot_record, _sync_scene_characters

try:
    from google import genai as google_genai_sdk  # optional modern Google GenAI SDK
except Exception:
    google_genai_sdk = None


AI_MODE_SPECS: dict[str, dict[str, str]] = {
    "story_doctor": {
        "label": "Story Doctor",
        "description": "Diagnose stakes, reversals, character motivation, and structural gaps.",
        "instruction": (
            "Act as a senior script doctor. Ground every critique in verified characters, beats, "
            "and scenes. Flag missing stakes or flat beats without inventing off-screen backstory."
        ),
    },
    "dialogue_punchup": {
        "label": "Dialogue & Tenglish Punch-Up",
        "description": "Sharpen English / Tenglish / Telugu subtext, rhythm, and character voice.",
        "instruction": (
            "Act as a bilingual Telugu/Tenglish/English dialogue specialist. Preserve Telugu Unicode "
            "cleanly and match each character's established voice notes. Keep suggestions non-destructive."
        ),
    },
    "cinematography": {
        "label": "Shot & Visual Co-Pilot",
        "description": "Plan lens sizes, lighting contrast, transitions, and coverage from scene goals.",
        "instruction": (
            "Act as an experienced cinematographer & 1st AD. Suggest practical setups, shot sizes, "
            "lens choices, and audio/SFX cues tied strictly to the selected scenes and shots."
        ),
    },
    "pacing_audio": {
        "label": "Pacing & Audio Timing",
        "description": "Align scene word-pace, shot durations, and music/SFX marker timings.",
        "instruction": (
            "Act as a supervising editor & sound designer. Compare script read-time against shot "
            "durations and audio cues, spotting drag or rushed beats."
        ),
    },
    "workspace_ops": {
        "label": "Workspace Ops",
        "description": "Coordinate Google Drive, Docs, Sheets, Calendar, Gmail drafts, and Tasks safely.",
        "instruction": (
            "Act as a line producer coordinating studio Google Workspace links. Never execute "
            "write/destructive actions automatically; propose confirmation steps clearly."
        ),
    },
    "general": {
        "label": "General Studio",
        "description": "Open pre-production brainstorming grounded in your active slate.",
        "instruction": (
            "Act as a practical pre-production partner inside MITHRAMANDALI STUDIO. Be concise, "
            "specific to this slate, and never hallucinate unrecorded facts."
        ),
    },
}


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    return max(1, int(len(text) / 3.8))


def _safe_json_loads(raw: str, fallback: Any) -> Any:
    try:
        return json.loads(raw) if raw else fallback
    except Exception:
        return fallback


def build_project_entities_catalog(db: Session, project_id: str) -> dict[str, Any]:
    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    characters = (
        db.query(Character)
        .filter(Character.project_id == project_id)
        .order_by(Character.sort_order, Character.name)
        .all()
    )
    beats = (
        db.query(Beat)
        .filter(Beat.project_id == project_id)
        .order_by(Beat.sort_order)
        .all()
    )
    shots = (
        db.query(Shot)
        .filter(Shot.project_id == project_id)
        .order_by(Shot.sort_order, Shot.shot_number)
        .all()
    )
    tracks = (
        db.query(AudioTrack)
        .filter(AudioTrack.project_id == project_id)
        .order_by(AudioTrack.created_at.desc())
        .all()
    )
    ws_links = (
        db.query(GoogleWorkspaceLink)
        .filter(GoogleWorkspaceLink.project_id == project_id)
        .all()
    )
    return {
        "scenes": [
            {
                "id": s.id,
                "label": f"Sc {s.scene_number}: {s.scene_title or s.slugline}",
                "slugline": s.slugline,
                "status": s.status,
                "duration_sec": s.estimated_duration_sec,
            }
            for s in scenes
        ],
        "characters": [
            {"id": c.id, "label": c.name, "role": c.role, "archetype": c.archetype}
            for c in characters
        ],
        "beats": [
            {"id": b.id, "label": b.title, "beat_type": b.beat_type, "status": b.status}
            for b in beats
        ],
        "shots": [
            {
                "id": sh.id,
                "label": f"{sh.shot_code or sh.shot_number}: {sh.title}",
                "shot_size": sh.shot_size,
                "lens": sh.lens_info,
                "duration_sec": sh.estimated_duration_sec,
            }
            for sh in shots
        ],
        "audio_tracks": [
            {
                "id": t.id,
                "label": t.title,
                "role": t.role,
                "duration_sec": round((t.duration_ms or 0) / 1000.0, 1),
            }
            for t in tracks
        ],
        "workspace_links": [
            {
                "id": lnk.id,
                "entity_type": lnk.entity_type,
                "title": lnk.google_title or lnk.entity_type,
                "google_resource_id": lnk.google_resource_id,
                "google_url": lnk.google_url,
            }
            for lnk in ws_links
        ],
    }


def build_dynamic_starter_prompts(
    project: Project,
    characters: list[Character],
    scenes: list[Scene],
    shots: list[Shot],
    beats: list[Beat],
) -> list[dict[str, str]]:
    prompts: list[dict[str, str]] = []
    if scenes:
        sc = scenes[0]
        sc_label = f"Sc {sc.scene_number} ({sc.scene_title or sc.slugline})"
        prompts.append(
            {
                "mode": "dialogue_punchup",
                "title": f"Sharpen {sc_label} subtext",
                "prompt": f"Review {sc_label} and propose 3 punchier Tenglish/English dialogue turns without breaking character voices.",
            }
        )
    if characters:
        names = ", ".join(c.name for c in characters[:2])
        prompts.append(
            {
                "mode": "story_doctor",
                "title": f"Test stakes for {names}",
                "prompt": f"Audit {names} in '{project.title}' — where can internal flaws clash harder with scene stakes?",
            }
        )
    if shots:
        sh = shots[0]
        prompts.append(
            {
                "mode": "cinematography",
                "title": f"Coverage around {sh.shot_code or sh.shot_number}: {sh.title}",
                "prompt": f"Suggest 2 complementary insert or reaction shots to cut cleanly with '{sh.shot_code or sh.shot_number}: {sh.title}'.",
            }
        )
    if beats or not prompts:
        prompts.append(
            {
                "mode": "pacing_audio",
                "title": f"Pacing audit for {project.title}",
                "prompt": f"Evaluate scene pacing, estimated runtime ({project.target_duration} target), and sound cue timing for '{project.title}'.",
            }
        )
    prompts.append(
        {
            "mode": "workspace_ops",
            "title": f"Check Workspace links for {project.title}",
            "prompt": f"Summarize linked Google Drive, Docs, Sheets, and Tasks status for '{project.title}' and list next sync steps.",
        }
    )
    return prompts[:4]


def build_context_preview(
    db: Session,
    project_id: str,
    scope: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    proj = get_project_or_404(db, project_id)
    scope = scope or {}
    scene_ids = set(scope.get("scene_ids") or [])
    char_ids = set(scope.get("character_ids") or [])
    beat_ids = set(scope.get("beat_ids") or [])
    shot_ids = set(scope.get("shot_ids") or [])
    track_ids = set(scope.get("audio_track_ids") or [])
    include_foundation = scope.get("include_foundation", True)
    include_ws = scope.get("include_workspace_links", True)
    excerpt = (scope.get("excerpt") or "").strip()

    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    all_chars = (
        db.query(Character).filter(Character.project_id == project_id).order_by(Character.sort_order).all()
    )
    all_scenes = (
        db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.sort_order, Scene.scene_number).all()
    )
    all_beats = db.query(Beat).filter(Beat.project_id == project_id).order_by(Beat.sort_order).all()
    all_shots = db.query(Shot).filter(Shot.project_id == project_id).order_by(Shot.sort_order).all()
    all_tracks = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).all()
    ws_links = db.query(GoogleWorkspaceLink).filter(GoogleWorkspaceLink.project_id == project_id).all()

    chars = [c for c in all_chars if not char_ids or c.id in char_ids][:10]
    scenes = [s for s in all_scenes if not scene_ids or s.id in scene_ids][:8]
    beats = [b for b in all_beats if not beat_ids or b.id in beat_ids][:12]
    shots = [sh for sh in all_shots if not shot_ids or sh.id in shot_ids][:14]
    tracks = [t for t in all_tracks if not track_ids or t.id in track_ids][:8]

    lines: list[str] = [
        f"### SLATE: {proj.title} ({proj.project_type}, {proj.language}, {proj.aspect_ratio}, Target: {proj.target_duration})",
        f"- Status: {proj.status} | Format: {proj.format_preset}",
    ]
    if proj.logline_short:
        lines.append(f"- Short Logline: {proj.logline_short}")

    facts_badges: list[str] = [f"Slate:{proj.title}"]

    if include_foundation and foundation:
        f_parts = []
        if foundation.logline:
            f_parts.append(f"Logline: {foundation.logline}")
        if foundation.premise:
            f_parts.append(f"Premise: {foundation.premise}")
        if foundation.theme:
            f_parts.append(f"Theme: {foundation.theme}")
        if foundation.stakes:
            f_parts.append(f"Stakes: {foundation.stakes}")
        if f_parts:
            lines.append("\n### STORY FOUNDATION (VERIFIED)")
            lines.extend(f"- {p}" for p in f_parts)
            facts_badges.append("Foundation")

    if chars:
        lines.append(f"\n### CHARACTERS ({len(chars)})")
        for c in chars:
            details = [c.role]
            if c.want:
                details.append(f"Want: {c.want[:90]}")
            if c.fatal_flaw:
                details.append(f"Flaw: {c.fatal_flaw[:80]}")
            if c.dialogue_style:
                details.append(f"Voice: {c.dialogue_style[:90]}")
            lines.append(f"- **{c.name}** ({' | '.join(details)})")
        facts_badges.append(f"{len(chars)} Characters")

    if beats:
        lines.append(f"\n### BEATS ({len(beats)})")
        for b in beats:
            lines.append(
                f"- [{b.beat_type}] **{b.title}** ({b.estimated_duration_sec}s, tension {b.tension_level}/10): {(b.description or '')[:120]}"
            )
        facts_badges.append(f"{len(beats)} Beats")

    if scenes:
        lines.append(f"\n### SCENES ({len(scenes)})")
        for sc in scenes:
            lines.append(
                f"- **Sc {sc.scene_number}: {sc.scene_title or sc.slugline}** (`{sc.slugline}`, {sc.estimated_duration_sec}s, status={sc.status})"
            )
            els = (
                db.query(SceneElement)
                .filter(SceneElement.scene_id == sc.id)
                .order_by(SceneElement.sort_order)
                .limit(18)
                .all()
            )
            for el in els:
                txt = (el.content or "").strip()
                if not txt:
                    continue
                if el.element_type == "character":
                    ext = f" ({el.extension})" if el.extension else ""
                    lines.append(f"  - {txt.upper()}{ext}:")
                elif el.element_type == "dialogue":
                    lines.append(f"    \"{txt[:180]}\"")
                else:
                    lines.append(f"  - [{el.element_type}] {txt[:140]}")
        facts_badges.append(f"{len(scenes)} Scenes")

    if shots:
        lines.append(f"\n### SHOTS ({len(shots)})")
        for sh in shots:
            lines.append(
                f"- **{sh.shot_code or sh.shot_number}: {sh.title}** — {sh.shot_size}, {sh.lens_info}, {sh.camera_movement}, {sh.estimated_duration_sec}s | Lighting: {sh.lighting or 'TBD'}"
            )
        facts_badges.append(f"{len(shots)} Shots")

    if tracks:
        lines.append(f"\n### AUDIO TRACKS ({len(tracks)})")
        for t in tracks:
            m_count = db.query(AudioMarker).filter(AudioMarker.audio_track_id == t.id).count()
            lines.append(
                f"- **{t.title}** ({t.role}, {round((t.duration_ms or 0)/1000.0, 1)}s, {m_count} markers)"
            )
        facts_badges.append(f"{len(tracks)} Audio")

    if include_ws and ws_links:
        lines.append(f"\n### LINKED GOOGLE WORKSPACE RESOURCES ({len(ws_links)})")
        for lnk in ws_links:
            lines.append(
                f"- `{lnk.entity_type}`: {lnk.google_title or lnk.entity_type} (ID: `{lnk.google_resource_id}`)"
            )
        facts_badges.append(f"{len(ws_links)} Workspace Links")

    if excerpt:
        lines.append(f"\n### USER EXCERPT FOR REVIEW\n```\n{excerpt}\n```")

    verified_markdown = "\n".join(lines)
    mode_spec = AI_MODE_SPECS.get(scope.get("mode") or "story_doctor", AI_MODE_SPECS["story_doctor"])
    user_prompt = (scope.get("user_prompt") or "").strip() or "<Write your request here>"
    copyable_prompt = (
        f"[SYSTEM ROLE — {mode_spec['label']}]\n"
        f"{mode_spec['instruction']}\n"
        "STRICT GROUNDING RULE: Rely ONLY on the verified SQLite project facts below. "
        "Do NOT invent characters, scenes, or workspace IDs not listed.\n\n"
        f"{verified_markdown}\n\n"
        f"[FILMMAKER PROMPT]\n{user_prompt}"
    )

    return {
        "project_id": project_id,
        "project_title": proj.title,
        "verified_facts_markdown": verified_markdown,
        "facts_summary": " • ".join(facts_badges),
        "estimated_tokens": estimate_tokens(verified_markdown + "\n" + user_prompt),
        "copyable_prompt": copyable_prompt,
        "entities": build_project_entities_catalog(db, project_id),
        "starter_prompts": build_dynamic_starter_prompts(proj, all_chars, all_scenes, all_shots, all_beats),
    }


def run_deterministic_local_audit(db: Session, project_id: str) -> dict[str, Any]:
    """100% offline SQLite diagnostic engine checking story, script, shot, audio, and schedule integrity."""
    proj = get_project_or_404(db, project_id)
    findings: list[dict[str, Any]] = []

    foundation = db.query(StoryFoundation).filter(StoryFoundation.project_id == project_id).first()
    if not foundation or not (foundation.logline or "").strip() or not (foundation.stakes or "").strip():
        missing = []
        if not foundation or not (foundation.logline or "").strip():
            missing.append("logline")
        if not foundation or not (foundation.stakes or "").strip():
            missing.append("stakes")
        findings.append(
            {
                "id": "audit-foundation",
                "severity": "warning",
                "module": "Story Lab",
                "route": "story-lab",
                "entity_id": "",
                "title": f"Story Foundation missing {', '.join(missing)}",
                "detail": "Locking your logline and stakes improves Beat Board and AI grounding.",
                "suggested_task": {
                    "title": f"Complete Story Foundation ({', '.join(missing)})",
                    "department": "Direction",
                    "priority": "high",
                    "description": "Fill missing Story Foundation logline/stakes fields in Story Lab.",
                    "linked_entity_type": "",
                    "linked_entity_id": "",
                    "linked_entity_label": "Story Foundation",
                },
            }
        )

    characters = db.query(Character).filter(Character.project_id == project_id).all()
    char_names_upper = {c.name.strip().upper(): c for c in characters if c.name.strip()}
    for c in characters:
        is_placeholder = bool(re.match(r"^character\s*\d+$", (c.name or "").strip(), re.I))
        missing_bio = not (c.want or "").strip() and not (c.fatal_flaw or "").strip() and not (c.motivation or "").strip()
        if is_placeholder or missing_bio:
            findings.append(
                {
                    "id": f"audit-char-{c.id}",
                    "severity": "warning" if is_placeholder else "info",
                    "module": "Story Lab • Characters",
                    "route": "story-lab",
                    "entity_id": c.id,
                    "title": (
                        f"Placeholder character '{c.name}' needs real name & arc"
                        if is_placeholder
                        else f"Character '{c.name}' lacks Want / Fatal Flaw"
                    ),
                    "detail": "Flesh out character want, fatal flaw, and Tenglish dialogue cadence for sharper scripts.",
                    "suggested_task": {
                        "title": f"Flesh out character profile: {c.name}",
                        "department": "Direction",
                        "priority": "medium",
                        "description": f"Update name/want/fatal flaw for {c.name} in Story Lab.",
                        "linked_entity_type": "",
                        "linked_entity_id": "",
                        "linked_entity_label": c.name,
                    },
                }
            )

    scenes = (
        db.query(Scene).filter(Scene.project_id == project_id).order_by(Scene.sort_order, Scene.scene_number).all()
    )
    unlinked_cues: set[str] = set()
    for sc in scenes:
        els = db.query(SceneElement).filter(SceneElement.scene_id == sc.id).all()
        for el in els:
            if el.element_type in ("character", "vo", "os"):
                cue = re.sub(r"\s*\([^)]*\)\s*$", "", (el.content or "").strip()).upper()
                if cue and cue not in char_names_upper:
                    unlinked_cues.add(cue)

        sc_shots = db.query(Shot).filter(Shot.scene_id == sc.id).all()
        if not sc_shots:
            findings.append(
                {
                    "id": f"audit-scene-noshots-{sc.id}",
                    "severity": "warning",
                    "module": "Shot List",
                    "route": "shot-list",
                    "entity_id": sc.id,
                    "title": f"Sc {sc.scene_number} ({sc.scene_title or sc.slugline}) has 0 shots planned",
                    "detail": "Create coverage in Shot List so camera setups and lens plans match this scene.",
                    "suggested_task": {
                        "title": f"Break down shots for Sc {sc.scene_number}: {sc.scene_title or sc.slugline}",
                        "department": "Cinematography",
                        "priority": "high",
                        "description": "Add camera setups in Shot List.",
                        "linked_entity_type": "scene",
                        "linked_entity_id": sc.id,
                        "linked_entity_label": f"Sc {sc.scene_number}: {sc.scene_title or sc.slugline}",
                    },
                }
            )
        else:
            shots_sec = sum(max(0, sh.estimated_duration_sec or 0) for sh in sc_shots)
            target_sec = max(0, sc.estimated_duration_sec or 0)
            if target_sec > 0 and shots_sec < int(target_sec * 0.5):
                findings.append(
                    {
                        "id": f"audit-scene-gap-{sc.id}",
                        "severity": "info",
                        "module": "Timeline & Pacing",
                        "route": "shot-list",
                        "entity_id": sc.id,
                        "title": f"Sc {sc.scene_number} shot coverage is {shots_sec}s vs {target_sec}s scene target",
                        "detail": f"Planned shots cover {shots_sec}s out of {target_sec}s target runtime for '{sc.scene_title or sc.slugline}'.",
                        "suggested_task": {
                            "title": f"Add coverage shots for Sc {sc.scene_number} ({shots_sec}s/{target_sec}s)",
                            "department": "Cinematography",
                            "priority": "medium",
                            "description": "Review shot durations or add inserts/cutaways.",
                            "linked_entity_type": "scene",
                            "linked_entity_id": sc.id,
                            "linked_entity_label": f"Sc {sc.scene_number}",
                        },
                    }
                )

    for cue in sorted(unlinked_cues)[:5]:
        findings.append(
            {
                "id": f"audit-cue-{cue}",
                "severity": "warning",
                "module": "Screenplay",
                "route": "screenplay",
                "entity_id": "",
                "title": f"Screenplay cue '{cue}' is unlinked in Story Lab Characters",
                "detail": f"'{cue}' speaks in Screenplay without a matching Character profile in Story Lab.",
                "suggested_task": {
                    "title": f"Create or rename character '{cue}'",
                    "department": "Direction",
                    "priority": "medium",
                    "description": f"Align Screenplay cue '{cue}' with Story Lab Characters.",
                    "linked_entity_type": "",
                    "linked_entity_id": "",
                    "linked_entity_label": cue,
                },
            }
        )

    acts = db.query(Act).filter(Act.project_id == project_id).all()
    beats = db.query(Beat).filter(Beat.project_id == project_id).all()
    for act in acts:
        if not any(b.act_id == act.id for b in beats):
            findings.append(
                {
                    "id": f"audit-act-{act.id}",
                    "severity": "info",
                    "module": "Beat Board",
                    "route": "beat-board",
                    "entity_id": act.id,
                    "title": f"Beat Board '{act.title}' is empty",
                    "detail": "Add narrative beat cards so act pacing stays balanced.",
                    "suggested_task": {
                        "title": f"Populate beats in {act.title}",
                        "department": "Direction",
                        "priority": "low",
                        "description": f"Draft story beats under {act.title}.",
                        "linked_entity_type": "",
                        "linked_entity_id": "",
                        "linked_entity_label": act.title,
                    },
                }
            )

    shots = db.query(Shot).filter(Shot.project_id == project_id).all()
    boarded_shot_ids = {
        p.shot_id
        for p in db.query(StoryboardPanel).filter(StoryboardPanel.project_id == project_id).all()
        if p.shot_id
    }
    unboarded = [sh for sh in shots if sh.id not in boarded_shot_ids]
    if unboarded:
        findings.append(
            {
                "id": "audit-unboarded-shots",
                "severity": "info",
                "module": "Storyboard",
                "route": "storyboard",
                "entity_id": unboarded[0].id,
                "title": f"{len(unboarded)} shot(s) do not have Storyboard frames yet",
                "detail": f"First unboarded: {unboarded[0].shot_code or unboarded[0].shot_number} ({unboarded[0].title}). Use 'Pull from Shots' in Storyboard.",
                "suggested_task": {
                    "title": f"Storyboard {len(unboarded)} unboarded shot(s)",
                    "department": "Art & Props",
                    "priority": "medium",
                    "description": "Pull shots into Storyboard and rough-sketch framing.",
                    "linked_entity_type": "shot",
                    "linked_entity_id": unboarded[0].id,
                    "linked_entity_label": unboarded[0].title,
                },
            }
        )

    audio_count = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).count()
    if audio_count == 0:
        findings.append(
            {
                "id": "audit-audio-empty",
                "severity": "info",
                "module": "Audio Studio",
                "route": "audio-studio",
                "entity_id": "",
                "title": "No Audio Studio tracks or scratch VO recorded yet",
                "detail": "Record scratch dialogue or upload BGM/SFX tracks to spot markers and lock scene timing.",
                "suggested_task": {
                    "title": "Record scratch VO or add BGM reference in Audio Studio",
                    "department": "Sound",
                    "priority": "medium",
                    "description": "Upload audio or record scratch VO for timing analysis.",
                    "linked_entity_type": "",
                    "linked_entity_id": "",
                    "linked_entity_label": "Audio Studio",
                },
            }
        )

    today_str = date.today().isoformat()
    tasks = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).all()
    overdue = [
        t
        for t in tasks
        if t.due_date and t.due_date < today_str and (t.status or "").lower() not in ("completed", "done")
    ]
    if overdue:
        findings.append(
            {
                "id": "audit-overdue-tasks",
                "severity": "warning",
                "module": "Production Manager",
                "route": "production",
                "entity_id": overdue[0].id,
                "title": f"{len(overdue)} production task(s) are past due date",
                "detail": f"First overdue: '{overdue[0].title}' (due {overdue[0].due_date}).",
                "suggested_task": None,
            }
        )

    return {
        "project_id": project_id,
        "project_title": proj.title,
        "finding_count": len(findings),
        "warnings_count": sum(1 for f in findings if f["severity"] == "warning"),
        "findings": findings,
        "summary_markdown": (
            f"### Offline Slate Audit — {proj.title}\n"
            f"Inspected SQLite records locally (**0 external API calls**). "
            f"Found **{len(findings)}** diagnostic item(s) across Story Lab, Screenplay, Shot List, Storyboard, Audio Studio, and Production Manager."
        ),
    }


def _extract_staging_blocks(raw_text: str) -> tuple[str, list[dict[str, Any]]]:
    """Extracts optional ```staging_json ... ``` blocks from model output for non-destructive staging."""
    cards: list[dict[str, Any]] = []
    pattern = re.compile(r"```staging_json\s*(\{.*?\}|\[.*?\])\s*```", re.S)

    def _repl(match: re.Match[str]) -> str:
        raw_json = match.group(1)
        try:
            parsed = json.loads(raw_json)
            items = parsed if isinstance(parsed, list) else [parsed]
            for it in items:
                if isinstance(it, dict) and (it.get("proposed_text") or it.get("title")):
                    cards.append(
                        {
                            "action_type": str(it.get("action_type") or "idea_vault"),
                            "title": str(it.get("title") or "AI Proposed Update")[:200],
                            "target_entity_type": str(it.get("target_entity_type") or ""),
                            "target_entity_id": str(it.get("target_entity_id") or ""),
                            "original_text": str(it.get("original_text") or ""),
                            "proposed_text": str(it.get("proposed_text") or ""),
                            "rationale": str(it.get("rationale") or ""),
                            "payload": it.get("payload") if isinstance(it.get("payload"), dict) else {},
                        }
                    )
        except Exception:
            pass
        return ""

    clean_text = pattern.sub(_repl, raw_text).strip()
    return clean_text, cards


def _sse_event(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


async def stream_copilot_turn(
    db: Session,
    project_id: str,
    thread: AIThread,
    user_message: str,
    mode: str,
    scope: dict[str, Any],
    include_workspace_tools: bool = True,
    save_user_message: bool = True,
) -> AsyncGenerator[str, None]:
    scope_dict = dict(scope or {})
    scope_dict["mode"] = mode
    scope_dict["user_prompt"] = user_message
    ctx = build_context_preview(db, project_id, scope_dict)

    if save_user_message:
        u_msg = AIMessage(
            thread_id=thread.id,
            project_id=project_id,
            role="user",
            content_markdown=user_message,
            verified_facts_json=json.dumps(
                {"facts_summary": ctx["facts_summary"], "estimated_tokens": ctx["estimated_tokens"]},
                ensure_ascii=False,
            ),
            proposed_actions_json="[]",
            provider_used="user",
            model_used="",
            usage_json="{}",
        )
        db.add(u_msg)
        if thread.title in ("New Co-Pilot Session", "Untitled Co-Pilot Session", ""):
            thread.title = user_message.strip()[:70]
        thread.mode = mode
        db.commit()

    yield _sse_event(
        "context_ready",
        {
            "facts_summary": ctx["facts_summary"],
            "estimated_tokens": ctx["estimated_tokens"],
            "verified_facts_markdown": ctx["verified_facts_markdown"],
        },
    )

    settings = load_app_settings()
    ai_cfg = settings.get("ai", {})
    provider = thread.provider_override.strip() or ai_cfg.get("provider", "none")
    if not ai_cfg.get("enabled") and not thread.provider_override.strip():
        provider = "none"

    mode_spec = AI_MODE_SPECS.get(mode, AI_MODE_SPECS["story_doctor"])
    history_rows = (
        db.query(AIMessage)
        .filter(AIMessage.thread_id == thread.id)
        .order_by(AIMessage.created_at.asc())
        .all()
    )[-10:]

    sys_prompt = (
        f"You are the MITHRAMANDALI STUDIO Creative Co-Pilot ({mode_spec['label']}).\n"
        f"{mode_spec['instruction']}\n"
        "SAFEGUARD RULES:\n"
        "1. Rely ONLY on VERIFIED STUDIO FACTS below; never invent characters, scenes, or Google IDs.\n"
        "2. Approved screenplay lines are never directly overwritten.\n"
        "3. When proposing an actionable Idea, Beat, Shot, Task, or Scene edit, you may optionally append a "
        "```staging_json\n{\"action_type\":\"idea_vault|beat_board|screenplay_scene_diff|shot_list|production_task\",\"title\":\"...\",\"original_text\":\"...\",\"proposed_text\":\"...\",\"rationale\":\"...\"}\n``` block.\n"
    )

    # Check if user asked for Workspace ops or tools while provider is active
    planned_tool_calls: list[dict[str, Any]] = []
    if include_workspace_tools and (
        mode == "workspace_ops"
        or re.search(r"\b(google|drive|doc|docs|sheet|sheets|calendar|gmail|email|task|tasks)\b", user_message, re.I)
    ):
        try:
            from app.services.ai_service import plan_workspace_tool_calls

            plan_res = await plan_workspace_tool_calls(
                instruction=user_message,
                project_context=ctx["verified_facts_markdown"],
                auto_execute_reads=False,
            )
            if plan_res.get("ok") and isinstance(plan_res.get("data"), dict):
                planned_tool_calls = plan_res["data"].get("tool_calls") or []
        except Exception:
            planned_tool_calls = []

    for tc in planned_tool_calls:
        yield _sse_event("tool_call_proposed", {"tool_call": tc})

    full_text = ""
    model_used = ""
    provider_used = provider

    if provider == "none":
        provider_used = "offline"
        model_used = "deterministic-local"
        audit = run_deterministic_local_audit(db, project_id)
        offline_lines = [
            f"### Offline Local Mode — {ctx['project_title']}",
            "No cloud AI API is enabled in Settings, so everything stays 100% private and local.",
            "",
            f"- **Grounded Context Ready**: {ctx['facts_summary']} (~{ctx['estimated_tokens']} tokens)",
            "- Click **Copy Grounded Prompt** in the composer above to paste this exact SQLite context into any external AI, or connect **Ollama / LM Studio / Gemini / OpenAI** in Settings.",
        ]
        if audit["findings"]:
            offline_lines.append("")
            offline_lines.append(f"#### Quick Local SQLite Checks ({audit['finding_count']} found)")
            for f in audit["findings"][:4]:
                offline_lines.append(f"- **[{f['module']}]** {f['title']} — _{f['detail']}_")
        full_text = "\n".join(offline_lines)
        yield _sse_event("delta", {"text": full_text})
    else:
        prompt_messages: list[dict[str, str]] = [
            {"role": "system", "content": sys_prompt + "\n\nVERIFIED STUDIO FACTS:\n" + ctx["verified_facts_markdown"]}
        ]
        for h in history_rows:
            if h.role in ("user", "assistant") and h.content_markdown.strip():
                prompt_messages.append({"role": h.role, "content": h.content_markdown})
        if not prompt_messages or prompt_messages[-1]["role"] != "user":
            prompt_messages.append({"role": "user", "content": user_message})

        try:
            if provider == "gemini":
                key = (ai_cfg.get("gemini_api_key") or "").strip()
                model_used = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
                if not key:
                    raise ValueError("Gemini API key is missing in Settings.")

                if google_genai_sdk is not None:
                    client = google_genai_sdk.Client(api_key=key)
                    contents_str = "\n\n".join(
                        f"{m['role'].upper()}: {m['content']}" for m in prompt_messages[1:]
                    )
                    stream = await client.aio.models.generate_content_stream(
                        model=model_used,
                        contents=contents_str,
                        config={"system_instruction": prompt_messages[0]["content"]},
                    )
                    async for chunk in stream:
                        delta = getattr(chunk, "text", None) or ""
                        if delta:
                            full_text += delta
                            yield _sse_event("delta", {"text": delta})
                else:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_used}:streamGenerateContent"
                    gemini_contents = [
                        {
                            "role": "model" if m["role"] == "assistant" else "user",
                            "parts": [{"text": m["content"]}],
                        }
                        for m in prompt_messages[1:]
                    ]
                    async with httpx.AsyncClient(timeout=60.0) as client:
                        async with client.stream(
                            "POST",
                            url,
                            params={"alt": "sse", "key": key},
                            json={
                                "systemInstruction": {"parts": [{"text": prompt_messages[0]["content"]}]},
                                "contents": gemini_contents,
                            },
                        ) as resp:
                            if resp.status_code >= 400:
                                err_body = await resp.aread()
                                raise RuntimeError(f"Gemini error ({resp.status_code}): {err_body.decode('utf-8', 'ignore')[:280]}")
                            async for line in resp.aiter_lines():
                                if not line.startswith("data:"):
                                    continue
                                raw_json = line[5:].strip()
                                if not raw_json or raw_json == "[DONE]":
                                    continue
                                data = _safe_json_loads(raw_json, {})
                                parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                                for p in parts:
                                    delta = p.get("text") or ""
                                    if delta:
                                        full_text += delta
                                        yield _sse_event("delta", {"text": delta})

            elif provider == "openai_compatible":
                base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
                key = (ai_cfg.get("openai_api_key") or "").strip()
                model_used = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
                headers = {"Authorization": f"Bearer {key}"} if key else {}
                async with httpx.AsyncClient(timeout=60.0) as client:
                    async with client.stream(
                        "POST",
                        f"{base}/chat/completions",
                        headers=headers,
                        json={"model": model_used, "stream": True, "messages": prompt_messages},
                    ) as resp:
                        if resp.status_code >= 400:
                            err_body = await resp.aread()
                            raise RuntimeError(f"Provider error ({resp.status_code}): {err_body.decode('utf-8', 'ignore')[:280]}")
                        async for line in resp.aiter_lines():
                            if not line.startswith("data:"):
                                continue
                            raw_json = line[5:].strip()
                            if not raw_json or raw_json == "[DONE]":
                                continue
                            data = _safe_json_loads(raw_json, {})
                            delta = (data.get("choices") or [{}])[0].get("delta", {}).get("content") or ""
                            if delta:
                                full_text += delta
                                yield _sse_event("delta", {"text": delta})

            elif provider == "ollama":
                base = (ai_cfg.get("ollama_base_url") or "http://127.0.0.1:11434").rstrip("/")
                model_used = (ai_cfg.get("ollama_model") or "llama3.1").strip()
                is_openai_v1 = base.endswith("/v1") or ":1234" in base
                async with httpx.AsyncClient(timeout=90.0) as client:
                    if is_openai_v1:
                        endpoint = base if base.endswith("/v1") else f"{base}/v1"
                        async with client.stream(
                            "POST",
                            f"{endpoint}/chat/completions",
                            json={"model": model_used, "stream": True, "messages": prompt_messages},
                        ) as resp:
                            if resp.status_code >= 400:
                                err_body = await resp.aread()
                                raise RuntimeError(f"Local LLM error ({resp.status_code}): {err_body.decode('utf-8', 'ignore')[:280]}")
                            async for line in resp.aiter_lines():
                                if not line.startswith("data:"):
                                    continue
                                raw_json = line[5:].strip()
                                if not raw_json or raw_json == "[DONE]":
                                    continue
                                data = _safe_json_loads(raw_json, {})
                                delta = (data.get("choices") or [{}])[0].get("delta", {}).get("content") or ""
                                if delta:
                                    full_text += delta
                                    yield _sse_event("delta", {"text": delta})
                    else:
                        async with client.stream(
                            "POST",
                            f"{base}/api/chat",
                            json={"model": model_used, "stream": True, "messages": prompt_messages},
                        ) as resp:
                            if resp.status_code >= 400:
                                err_body = await resp.aread()
                                raise RuntimeError(f"Ollama error ({resp.status_code}): {err_body.decode('utf-8', 'ignore')[:280]}")
                            async for line in resp.aiter_lines():
                                if not line.strip():
                                    continue
                                data = _safe_json_loads(line, {})
                                delta = data.get("message", {}).get("content") or ""
                                if delta:
                                    full_text += delta
                                    yield _sse_event("delta", {"text": delta})
            else:
                raise ValueError(f"Unsupported AI provider '{provider}'.")
        except Exception as exc:
            err_msg = str(exc)
            yield _sse_event("error", {"message": err_msg})
            full_text = f"**Provider Error ({provider}):** {err_msg}\n\nYour local SQLite data was not altered."
            provider_used = f"{provider}_error"

    clean_markdown, staging_specs = _extract_staging_blocks(full_text)
    if not clean_markdown:
        clean_markdown = full_text

    a_msg = AIMessage(
        thread_id=thread.id,
        project_id=project_id,
        role="assistant",
        content_markdown=clean_markdown,
        verified_facts_json=json.dumps(
            {"facts_summary": ctx["facts_summary"], "estimated_tokens": ctx["estimated_tokens"]},
            ensure_ascii=False,
        ),
        proposed_actions_json="[]",
        provider_used=provider_used,
        model_used=model_used,
        usage_json=json.dumps(
            {"prompt_tokens_est": ctx["estimated_tokens"], "completion_tokens_est": estimate_tokens(clean_markdown)},
            ensure_ascii=False,
        ),
    )
    db.add(a_msg)
    db.flush()

    created_actions: list[dict[str, Any]] = []
    for sp in staging_specs:
        act_row = AIStagingAction(
            project_id=project_id,
            thread_id=thread.id,
            message_id=a_msg.id,
            action_type=sp["action_type"],
            title=sp["title"],
            target_entity_type=sp["target_entity_type"],
            target_entity_id=sp["target_entity_id"],
            original_text=sp["original_text"],
            proposed_text=sp["proposed_text"],
            payload_json=json.dumps(sp.get("payload") or {}, ensure_ascii=False),
            rationale=sp.get("rationale") or "",
            status="pending",
        )
        db.add(act_row)
        db.flush()
        card_payload = {
            "id": act_row.id,
            "kind": "staging",
            "action_type": act_row.action_type,
            "title": act_row.title,
            "target_entity_type": act_row.target_entity_type,
            "target_entity_id": act_row.target_entity_id,
            "original_text": act_row.original_text,
            "proposed_text": act_row.proposed_text,
            "rationale": act_row.rationale,
            "status": act_row.status,
        }
        created_actions.append(card_payload)
        yield _sse_event("staging_card", {"action": card_payload})

    for tc in planned_tool_calls:
        created_actions.append({"kind": "workspace_tool", **tc})

    a_msg.proposed_actions_json = json.dumps(created_actions, ensure_ascii=False)
    db.commit()
    db.refresh(a_msg)

    yield _sse_event(
        "done",
        {
            "message": {
                "id": a_msg.id,
                "thread_id": a_msg.thread_id,
                "project_id": a_msg.project_id,
                "role": a_msg.role,
                "content_markdown": a_msg.content_markdown,
                "verified_facts": _safe_json_loads(a_msg.verified_facts_json, {}),
                "proposed_actions": created_actions,
                "provider_used": a_msg.provider_used,
                "model_used": a_msg.model_used,
                "usage": _safe_json_loads(a_msg.usage_json, {}),
                "created_at": a_msg.created_at.isoformat(),
            }
        },
    )


def apply_staging_action(
    db: Session,
    project_id: str,
    action_id: str,
    *,
    decision: str = "apply",
    target_scene_id: Optional[str] = None,
    override_title: Optional[str] = None,
    override_text: Optional[str] = None,
) -> AIStagingAction:
    get_project_or_404(db, project_id)
    row = (
        db.query(AIStagingAction)
        .filter(AIStagingAction.id == action_id, AIStagingAction.project_id == project_id)
        .first()
    )
    if not row:
        raise ValueError("Staging action not found.")

    if decision == "reject":
        row.status = "rejected"
        db.commit()
        db.refresh(row)
        return row

    if decision == "stage_only":
        row.status = "pending"
        db.commit()
        db.refresh(row)
        return row

    title = (override_title or row.title or "AI Co-Pilot Entry").strip()[:200]
    text = (override_text or row.proposed_text or "").strip()
    payload = _safe_json_loads(row.payload_json, {})
    atype = row.action_type

    if atype == "screenplay_scene_diff":
        sc_id = target_scene_id or row.target_entity_id
        if not sc_id:
            first_sc = (
                db.query(Scene)
                .filter(Scene.project_id == project_id)
                .order_by(Scene.sort_order, Scene.scene_number)
                .first()
            )
            sc_id = first_sc.id if first_sc else ""
        sc = db.query(Scene).filter(Scene.id == sc_id, Scene.project_id == project_id).first()
        if not sc:
            raise ValueError("Target screenplay scene not found.")

        snap = _create_snapshot_record(db, project_id, label=f"Pre-AI Diff ({sc.slugline})", scene_id=sc.id)
        row.applied_snapshot_id = snap.id

        next_order = len(sc.elements)
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        created_els: list[SceneElement] = []
        for idx, ln in enumerate(lines):
            if ln.startswith("(") and ln.endswith(")"):
                etype = "parenthetical"
                content = ln
            elif ln.isupper() and len(ln) <= 36 and not ln.endswith((".", "!", "?")):
                etype = "character"
                content = ln
            elif created_els and created_els[-1].element_type in ("character", "parenthetical"):
                etype = "dialogue"
                content = ln
            else:
                etype = "action"
                content = ln
            el = SceneElement(
                scene_id=sc.id,
                element_type=etype,
                content=content,
                sort_order=next_order + idx,
            )
            db.add(el)
            created_els.append(el)
        db.flush()
        _sync_scene_characters(db, project_id, sc.id, list(sc.elements) + created_els)
        sc.sync_version += 1
        row.applied_entity_id = sc.id
        log_activity(db, project_id, "Screenplay", "ai_staging_applied", f"Applied AI diff to '{sc.slugline}' with safety snapshot.")

    elif atype == "beat_board":
        act = db.query(Act).filter(Act.project_id == project_id).order_by(Act.sort_order).first()
        if not act:
            act = Act(project_id=project_id, title="Act 1", sort_order=0)
            db.add(act)
            db.flush()
        count = db.query(Beat).filter(Beat.project_id == project_id).count()
        beat = Beat(
            project_id=project_id,
            act_id=act.id,
            title=title,
            description=text,
            beat_type=str(payload.get("beat_type") or "beat"),
            status="Planned",
            sort_order=count,
        )
        db.add(beat)
        db.flush()
        row.applied_entity_id = beat.id
        log_activity(db, project_id, "Beat Board", "ai_staging_applied", f"Added staged beat '{beat.title}'.")

    elif atype == "shot_list":
        sc_id = target_scene_id or row.target_entity_id or None
        count = db.query(Shot).filter(Shot.project_id == project_id).count()
        shot = Shot(
            project_id=project_id,
            scene_id=sc_id,
            shot_number=f"{count + 1}A",
            shot_code=f"{count + 1}A",
            title=title,
            description=text,
            shot_size=str(payload.get("shot_size") or "MCU"),
            lens_info=str(payload.get("lens_info") or "35mm"),
            sort_order=count,
        )
        db.add(shot)
        db.flush()
        row.applied_entity_id = shot.id
        log_activity(db, project_id, "Shot List", "ai_staging_applied", f"Created staged shot '{shot.shot_code}: {shot.title}'.")

    elif atype == "production_task":
        count = db.query(ProductionTask).filter(ProductionTask.project_id == project_id).count()
        task = ProductionTask(
            project_id=project_id,
            title=title,
            description=text,
            department=str(payload.get("department") or "Direction"),
            priority=str(payload.get("priority") or "Medium"),
            status="Not started",
            sort_order=count,
        )
        db.add(task)
        db.flush()
        row.applied_entity_id = task.id
        log_activity(db, project_id, "Production Manager", "ai_staging_applied", f"Created staged task '{task.title}'.")

    elif atype == "project_note":
        note = Note(project_id=project_id, title=title, content=text, pinned=False)
        db.add(note)
        db.flush()
        row.applied_entity_id = note.id
        log_activity(db, project_id, "Notes", "ai_staging_applied", f"Saved AI note '{note.title}'.")

    else:  # idea_vault default
        count = db.query(Idea).filter(Idea.project_id == project_id).count()
        idea = Idea(
            project_id=project_id,
            title=title,
            category=str(payload.get("category") or "concept"),
            content=text,
            status="spark",
            sort_order=count,
        )
        db.add(idea)
        db.flush()
        row.applied_entity_id = idea.id
        log_activity(db, project_id, "Story Lab", "ai_staging_applied", f"Promoted AI spark '{idea.title}' to Idea Vault.")

    row.status = "applied"
    db.commit()
    db.refresh(row)
    return row
