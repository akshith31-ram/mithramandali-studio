from __future__ import annotations

import csv
import io
import json
import re
from typing import Any, Optional
import xml.etree.ElementTree as ET

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.audio_timeline import (
    AudioMarker,
    AudioSection,
    AudioTrack,
    ScreenplayAudioLock,
    TimelineElement,
    TimelineMarker,
    TimelineSequence,
    TimelineTrack,
)
from app.models.planning import Beat
from app.models.project import Project
from app.models.screenplay import Scene, SceneElement
from app.models.visual_prod import Shot, StoryboardPanel
from app.services.audio_service import format_smpte, format_srt_ts, format_vtt_ts
from app.services.project_bootstrap import DEFAULT_TIMELINE_TRACKS, log_activity

_CUE_STRIP_RE = re.compile(r"\[\[(?:SHOT|SFX|BGM|BEAT|AUDIO)\s*:[^\]]*\]\]", re.IGNORECASE)


def _parse_target_duration_sec(raw: str | None) -> int:
    if not raw:
        return 600
    m = re.search(r"(\d+)", raw)
    if not m:
        return 600
    val = int(m.group(1))
    if "sec" in raw.lower():
        return max(15, val)
    return max(30, val * 60)


def infer_track_kind(track_type: str = "", name: str = "") -> str:
    raw = f"{track_type} {name}".lower()
    if "dialogue" in raw or raw.strip() in ("vo", "dialogue") or " vo" in raw:
        return "dialogue"
    if "audio" in raw or "bgm" in raw or "sfx" in raw or "music" in raw or "ambience" in raw:
        return "audio"
    if "shot" in raw:
        return "shot"
    if "visual" in raw or "vfx" in raw or "board" in raw or "storyboard" in raw:
        return "visual_fx"
    if "note" in raw:
        return "notes"
    return "scene"


def ensure_default_sequence_and_tracks(
    db: Session, project_id: str, sequence_id: Optional[str] = None
) -> tuple[TimelineSequence, list[TimelineTrack]]:
    seqs = (
        db.query(TimelineSequence)
        .filter(TimelineSequence.project_id == project_id)
        .order_by(TimelineSequence.created_at)
        .all()
    )
    if not seqs:
        proj = db.query(Project).filter(Project.id == project_id).first()
        tsec = _parse_target_duration_sec(proj.target_duration if proj else "10 min")
        seq = TimelineSequence(
            project_id=project_id,
            name="Rough Cut v1",
            fps=24.0,
            target_duration_sec=tsec,
            overlap_mode="push",
            snap_enabled=True,
            is_active=True,
        )
        db.add(seq)
        db.flush()
        seqs = [seq]

    target_seq: TimelineSequence | None = None
    if sequence_id:
        target_seq = next((s for s in seqs if s.id == sequence_id), None)
    if not target_seq:
        target_seq = next((s for s in seqs if s.is_active), seqs[0])

    # Attach any legacy orphan tracks or clips cleanly
    orphan_tracks = (
        db.query(TimelineTrack)
        .filter(TimelineTrack.project_id == project_id, TimelineTrack.sequence_id.is_(None))
        .all()
    )
    for otr in orphan_tracks:
        otr.sequence_id = seqs[0].id
        if not otr.track_kind:
            otr.track_kind = infer_track_kind(otr.track_type, otr.name)
        if not otr.key:
            otr.key = otr.track_kind

    orphan_els = (
        db.query(TimelineElement)
        .filter(TimelineElement.project_id == project_id, TimelineElement.sequence_id.is_(None))
        .all()
    )
    for oel in orphan_els:
        oel.sequence_id = seqs[0].id

    tracks = (
        db.query(TimelineTrack)
        .filter(TimelineTrack.project_id == project_id, TimelineTrack.sequence_id == target_seq.id)
        .order_by(TimelineTrack.sort_order)
        .all()
    )
    if not tracks:
        for name, track_type, track_kind, color, order in DEFAULT_TIMELINE_TRACKS:
            db.add(
                TimelineTrack(
                    project_id=project_id,
                    sequence_id=target_seq.id,
                    key=track_kind,
                    name=name,
                    track_type=track_type,
                    track_kind=track_kind,
                    color=color,
                    sort_order=order,
                )
            )
        db.flush()
        tracks = (
            db.query(TimelineTrack)
            .filter(TimelineTrack.project_id == project_id, TimelineTrack.sequence_id == target_seq.id)
            .order_by(TimelineTrack.sort_order)
            .all()
        )

    db.commit()
    db.refresh(target_seq)
    return target_seq, tracks


def _estimate_scene_duration_ms(sc: Scene) -> int:
    if sc.estimated_duration_sec and sc.estimated_duration_sec > 0:
        return int(sc.estimated_duration_sec) * 1000
    words = 0
    for el in sc.elements:
        clean = _CUE_STRIP_RE.sub(" ", el.content or "").strip()
        if clean:
            words += len(re.findall(r"\S+", clean))
    if words > 0:
        return max(3000, int(round((words / 2.3) * 1000)))
    return 8000


def build_unplaced_studio_bin(db: Session, project_id: str, seq_id: str) -> dict[str, Any]:
    elements = (
        db.query(TimelineElement)
        .filter(TimelineElement.project_id == project_id, TimelineElement.sequence_id == seq_id)
        .all()
    )
    placed_counts: dict[tuple[str, str], int] = {}

    def _inc(etype: str | None, eid: str | None) -> None:
        if etype and eid:
            placed_counts[(etype, eid)] = placed_counts.get((etype, eid), 0) + 1

    for el in elements:
        _inc(el.linked_entity_type, el.linked_entity_id)
        if not el.linked_entity_type:
            if el.shot_id:
                _inc("shot", el.shot_id)
            elif el.scene_id:
                _inc("scene", el.scene_id)
            elif el.audio_section_id:
                _inc("audio_section", el.audio_section_id)
            elif el.audio_marker_id:
                _inc("audio_marker", el.audio_marker_id)

    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    beats = db.query(Beat).filter(Beat.project_id == project_id).order_by(Beat.sort_order).all()
    shots = (
        db.query(Shot)
        .filter(Shot.project_id == project_id)
        .order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number)
        .all()
    )
    boards = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    audio_tracks = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).order_by(AudioTrack.created_at.desc()).all()
    audio_sections = db.query(AudioSection).filter(AudioSection.project_id == project_id).order_by(AudioSection.start_ms).all()
    audio_markers = db.query(AudioMarker).filter(AudioMarker.project_id == project_id).order_by(AudioMarker.timestamp_ms).all()
    locks = db.query(ScreenplayAudioLock).filter(ScreenplayAudioLock.project_id == project_id).order_by(ScreenplayAudioLock.start_sec).all()

    scene_items = [
        {
            "id": sc.id,
            "entity_type": "scene",
            "title": sc.scene_title or sc.slugline,
            "subtitle": sc.slugline,
            "scene_number": sc.scene_number,
            "duration_ms": _estimate_scene_duration_ms(sc),
            "color": "#8F171B",
            "placed_count": placed_counts.get(("scene", sc.id), 0),
        }
        for sc in scenes
    ]

    beat_items = [
        {
            "id": b.id,
            "entity_type": "beat",
            "title": b.title,
            "subtitle": b.description[:80] if b.description else b.beat_type,
            "scene_id": b.linked_scene_id,
            "duration_ms": max(2000, (b.estimated_duration_sec or 45) * 1000),
            "color": b.color or "#D1A75A",
            "placed_count": placed_counts.get(("beat", b.id), 0),
        }
        for b in beats
    ]

    shot_items = [
        {
            "id": sh.id,
            "entity_type": "shot",
            "title": f"{sh.shot_number} • {sh.title}",
            "subtitle": f"{sh.shot_size} · {sh.camera_angle} · {sh.camera_movement}",
            "scene_id": sh.scene_id,
            "duration_ms": max(1500, (sh.estimated_duration_sec or 4) * 1000),
            "reference_image_path": sh.reference_image_path or "",
            "color": "#5A8FD1",
            "placed_count": placed_counts.get(("shot", sh.id), 0),
        }
        for sh in shots
    ]

    board_items = [
        {
            "id": bp.id,
            "entity_type": "storyboard",
            "title": f"Panel {bp.panel_number} • {bp.title}",
            "subtitle": bp.audio_or_dialogue_cue or bp.camera_movement or "Storyboard panel",
            "scene_id": bp.scene_id,
            "shot_id": bp.shot_id,
            "duration_ms": 4000,
            "image_path": bp.image_path or "",
            "sketch_data_url": bp.sketch_data_url or "",
            "color": "#6FAF8E",
            "placed_count": placed_counts.get(("storyboard", bp.id), 0),
        }
        for bp in boards
    ]

    audio_items: list[dict[str, Any]] = []
    for at in audio_tracks:
        audio_items.append(
            {
                "id": at.id,
                "entity_type": "audio_track",
                "title": at.title,
                "subtitle": f"{at.role} · {at.bpm or '—'} BPM",
                "duration_ms": max(2000, at.duration_ms or 5000),
                "peaks_json": at.peaks_json or "[]",
                "file_path": at.file_path,
                "color": "#D1A75A",
                "placed_count": placed_counts.get(("audio_track", at.id), 0),
            }
        )
    for sec in audio_sections:
        audio_items.append(
            {
                "id": sec.id,
                "entity_type": "audio_section",
                "title": sec.title,
                "subtitle": f"Section • {sec.start_ms}ms–{sec.end_ms}ms",
                "audio_track_id": sec.audio_track_id,
                "source_in_ms": sec.start_ms,
                "source_out_ms": sec.end_ms,
                "duration_ms": max(500, sec.end_ms - sec.start_ms),
                "color": sec.color or "#D1A75A",
                "placed_count": placed_counts.get(("audio_section", sec.id), 0),
            }
        )
    for mk in audio_markers:
        if mk.category == "dialogue_lock":
            continue
        dur = max(1500, (mk.end_ms - mk.timestamp_ms) if (mk.end_ms and mk.end_ms > mk.timestamp_ms) else 2500)
        audio_items.append(
            {
                "id": mk.id,
                "entity_type": "audio_marker",
                "title": mk.title,
                "subtitle": f"Marker ({mk.category})",
                "audio_track_id": mk.audio_track_id,
                "source_in_ms": mk.timestamp_ms,
                "source_out_ms": mk.timestamp_ms + dur,
                "duration_ms": dur,
                "color": mk.color or "#D1A75A",
                "placed_count": placed_counts.get(("audio_marker", mk.id), 0),
            }
        )

    dialogue_items: list[dict[str, Any]] = []
    locked_refs = {lk.line_ref: lk for lk in locks}
    for lk in locks:
        dur_ms = max(1000, int(round((lk.end_sec - lk.start_sec) * 1000)))
        dialogue_items.append(
            {
                "id": lk.id,
                "entity_type": "dialogue_lock",
                "title": f"{lk.character_name}: {lk.line_text[:48]}" if lk.character_name else lk.line_text[:48],
                "subtitle": lk.line_text,
                "scene_id": lk.scene_id,
                "track_id": lk.track_id,
                "source_in_ms": int(round(lk.start_sec * 1000)),
                "source_out_ms": int(round(lk.end_sec * 1000)),
                "duration_ms": dur_ms,
                "locked_audio": True,
                "color": "#C96A4A",
                "placed_count": placed_counts.get(("dialogue_lock", lk.id), 0),
            }
        )

    # Also include unlocked Screenplay dialogue lines so filmmakers can block dialogue animatics early
    for sc in scenes:
        els = (
            db.query(SceneElement)
            .filter(SceneElement.scene_id == sc.id)
            .order_by(SceneElement.sort_order)
            .all()
        )
        last_char = ""
        for el in els:
            txt = (el.content or "").strip()
            if el.element_type == "character":
                last_char = txt
            elif el.element_type in ("dialogue", "vo", "os") and txt:
                lref = f"el:{el.id}"
                if lref in locked_refs:
                    continue
                words = len(re.findall(r"\S+", txt))
                est_ms = max(1500, int(round((words / 2.3) * 1000)))
                dialogue_items.append(
                    {
                        "id": el.id,
                        "entity_type": "dialogue_line",
                        "title": f"{last_char or el.element_type.upper()}: {txt[:48]}",
                        "subtitle": txt,
                        "scene_id": sc.id,
                        "duration_ms": est_ms,
                        "locked_audio": False,
                        "color": "#C96A4A",
                        "placed_count": placed_counts.get(("dialogue_line", el.id), 0),
                    }
                )

    return {
        "scenes": scene_items,
        "beats": beat_items,
        "shots": shot_items,
        "boards": board_items,
        "audio": audio_items,
        "dialogue": dialogue_items,
    }


def reconcile_track_overlaps(
    db: Session,
    track_id: str,
    *,
    mode: str = "push",
    prioritized_ids: set[str] | None = None,
    ripple_after_ms: Optional[int] = None,
    ripple_delta_ms: int = 0,
) -> list[TimelineElement]:
    if mode == "stack":
        return (
            db.query(TimelineElement)
            .filter(TimelineElement.track_id == track_id)
            .order_by(TimelineElement.start_ms)
            .all()
        )

    clips = (
        db.query(TimelineElement)
        .filter(TimelineElement.track_id == track_id)
        .order_by(TimelineElement.start_ms, TimelineElement.end_ms)
        .all()
    )
    prio = prioritized_ids or set()

    if mode == "ripple" and ripple_after_ms is not None and ripple_delta_ms != 0:
        for c in clips:
            if c.id in prio or c.locked:
                continue
            if c.start_ms >= ripple_after_ms:
                dur = max(100, c.end_ms - c.start_ms)
                new_s = max(0, c.start_ms + ripple_delta_ms)
                c.start_ms = new_s
                c.end_ms = new_s + dur

    # Push pass: resolve collisions left-to-right; locked clips are immovable anchors
    clips.sort(key=lambda c: (c.start_ms, 0 if c.id in prio else (0 if c.locked else 1), c.end_ms))
    locked_clips = [c for c in clips if c.locked]
    mutable_clips = [c for c in clips if not c.locked]

    cursor_end = 0
    for c in mutable_clips:
        dur = max(100, c.end_ms - c.start_ms)
        s = max(0, c.start_ms)
        if s < cursor_end:
            s = cursor_end
        # Avoid colliding into any locked clip anchor
        while True:
            clash_locked = next((lk for lk in locked_clips if lk.start_ms < s + dur and lk.end_ms > s), None)
            if not clash_locked:
                break
            s = clash_locked.end_ms
        c.start_ms = s
        c.end_ms = s + dur
        cursor_end = c.end_ms

    db.flush()
    return (
        db.query(TimelineElement)
        .filter(TimelineElement.track_id == track_id)
        .order_by(TimelineElement.start_ms)
        .all()
    )


def auto_assemble_rough_cut(
    db: Session,
    project_id: str,
    seq_id: str,
    *,
    mode: str = "append_unplaced",
    include_scenes: bool = True,
    include_shots: bool = True,
    include_storyboards: bool = True,
    include_audio_locks: bool = True,
    clear_unlocked: bool = False,
) -> dict[str, Any]:
    seq, tracks = ensure_default_sequence_and_tracks(db, project_id, seq_id)

    def _lane(kind: str) -> TimelineTrack | None:
        unlocked = [t for t in tracks if t.track_kind == kind and not t.is_locked]
        return unlocked[0] if unlocked else None

    if clear_unlocked:
        unlocked_track_ids = [t.id for t in tracks if not t.is_locked]
        if unlocked_track_ids:
            db.query(TimelineElement).filter(
                TimelineElement.sequence_id == seq.id,
                TimelineElement.track_id.in_(unlocked_track_ids),
                TimelineElement.locked == False,  # noqa: E712
            ).delete(synchronize_session=False)
            db.flush()

    existing = (
        db.query(TimelineElement)
        .filter(TimelineElement.project_id == project_id, TimelineElement.sequence_id == seq.id)
        .all()
    )
    placed_keys = {
        (el.linked_entity_type, el.linked_entity_id)
        for el in existing
        if el.linked_entity_type and el.linked_entity_id
    }

    def _track_tail_ms(tr: TimelineTrack | None) -> int:
        if not tr:
            return 0
        vals = [e.end_ms for e in existing if e.track_id == tr.id]
        return max(vals) if vals else 0

    scene_tr = _lane("scene")
    shot_tr = _lane("shot")
    vfx_tr = _lane("visual_fx")
    dial_tr = _lane("dialogue")
    audio_tr = _lane("audio")

    counts = {"scenes": 0, "shots": 0, "storyboards": 0, "dialogue": 0, "audio": 0}
    created: list[TimelineElement] = []

    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    shots = (
        db.query(Shot)
        .filter(Shot.project_id == project_id)
        .order_by(Shot.sort_order, Shot.scene_number_label, Shot.shot_number)
        .all()
    )
    boards = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project_id)
        .order_by(StoryboardPanel.sort_order, StoryboardPanel.panel_number)
        .all()
    )
    locks = (
        db.query(ScreenplayAudioLock)
        .filter(ScreenplayAudioLock.project_id == project_id)
        .order_by(ScreenplayAudioLock.start_sec)
        .all()
    )
    audio_tracks = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).order_by(AudioTrack.created_at).all()

    scene_windows: dict[str, tuple[int, int]] = {}
    for el in existing:
        if el.linked_entity_type == "scene" and el.linked_entity_id:
            scene_windows[el.linked_entity_id] = (el.start_ms, el.end_ms)

    # 1. Place Scenes sequentially
    scene_cursor = _track_tail_ms(scene_tr)
    if include_scenes and scene_tr:
        for sc in scenes:
            if ("scene", sc.id) in placed_keys:
                continue
            sc_shots = [s for s in shots if s.scene_id == sc.id]
            shots_total_ms = sum(max(1500, (s.estimated_duration_sec or 4) * 1000) for s in sc_shots)
            dur_ms = max(_estimate_scene_duration_ms(sc), shots_total_ms, 4000)
            start_ms = scene_cursor
            end_ms = start_ms + dur_ms
            el = TimelineElement(
                project_id=project_id,
                sequence_id=seq.id,
                track_id=scene_tr.id,
                title=f"Sc {sc.scene_number}: {sc.scene_title or sc.slugline}"[:190],
                element_type="Scene",
                start_ms=start_ms,
                end_ms=end_ms,
                source_out_ms=dur_ms,
                color=scene_tr.color,
                notes=sc.slugline,
                scene_id=sc.id,
                linked_entity_type="scene",
                linked_entity_id=sc.id,
                source_snapshot_duration_ms=dur_ms,
            )
            db.add(el)
            created.append(el)
            existing.append(el)
            scene_windows[sc.id] = (start_ms, end_ms)
            placed_keys.add(("scene", sc.id))
            scene_cursor = end_ms
            counts["scenes"] += 1

    # 2. Place Shots under parent Scene window (or sequentially at tail)
    shot_windows: dict[str, tuple[int, int]] = {}
    for el in existing:
        if el.linked_entity_type == "shot" and el.linked_entity_id:
            shot_windows[el.linked_entity_id] = (el.start_ms, el.end_ms)

    shot_tail = _track_tail_ms(shot_tr)
    scene_shot_cursors: dict[str, int] = {sid: win[0] for sid, win in scene_windows.items()}
    if include_shots and shot_tr:
        for sh in shots:
            if ("shot", sh.id) in placed_keys:
                continue
            dur_ms = max(1500, (sh.estimated_duration_sec or 4) * 1000)
            if sh.scene_id and sh.scene_id in scene_shot_cursors:
                start_ms = max(shot_tail if False else 0, scene_shot_cursors[sh.scene_id])
                scene_shot_cursors[sh.scene_id] = start_ms + dur_ms
            else:
                start_ms = shot_tail
                shot_tail = start_ms + dur_ms
            end_ms = start_ms + dur_ms
            el = TimelineElement(
                project_id=project_id,
                sequence_id=seq.id,
                track_id=shot_tr.id,
                title=f"{sh.shot_number}: {sh.title}"[:190],
                element_type="Shot",
                start_ms=start_ms,
                end_ms=end_ms,
                source_out_ms=dur_ms,
                color=shot_tr.color,
                notes=f"{sh.shot_size} • {sh.camera_angle}",
                scene_id=sh.scene_id,
                shot_id=sh.id,
                linked_entity_type="shot",
                linked_entity_id=sh.id,
                source_snapshot_duration_ms=dur_ms,
            )
            db.add(el)
            created.append(el)
            existing.append(el)
            shot_windows[sh.id] = (start_ms, end_ms)
            placed_keys.add(("shot", sh.id))
            shot_tail = max(shot_tail, end_ms)
            counts["shots"] += 1
        reconcile_track_overlaps(db, shot_tr.id, mode="push")

    # 3. Place Storyboard Panels aligned to Shot (or Scene) on Visuals & Effects lane
    vfx_tail = _track_tail_ms(vfx_tr)
    if include_storyboards and vfx_tr:
        for bp in boards:
            if ("storyboard", bp.id) in placed_keys:
                continue
            if bp.shot_id and bp.shot_id in shot_windows:
                start_ms, end_ms = shot_windows[bp.shot_id]
            elif bp.scene_id and bp.scene_id in scene_windows:
                start_ms = max(vfx_tail, scene_windows[bp.scene_id][0])
                end_ms = start_ms + 4000
            else:
                start_ms = vfx_tail
                end_ms = start_ms + 4000
            el = TimelineElement(
                project_id=project_id,
                sequence_id=seq.id,
                track_id=vfx_tr.id,
                title=f"Panel {bp.panel_number}: {bp.title}"[:190],
                element_type="Storyboard",
                start_ms=start_ms,
                end_ms=end_ms,
                source_out_ms=max(1000, end_ms - start_ms),
                color=vfx_tr.color,
                notes=bp.audio_or_dialogue_cue or bp.description or "",
                scene_id=bp.scene_id,
                shot_id=bp.shot_id,
                linked_entity_type="storyboard",
                linked_entity_id=bp.id,
                source_snapshot_duration_ms=max(1000, end_ms - start_ms),
            )
            db.add(el)
            created.append(el)
            placed_keys.add(("storyboard", bp.id))
            vfx_tail = max(vfx_tail, end_ms)
            counts["storyboards"] += 1
        reconcile_track_overlaps(db, vfx_tr.id, mode="push")

    # 4. Place Screenplay Audio Locks on Dialogue lane + primary AudioTrack on Audio lane
    if include_audio_locks and dial_tr:
        dial_tail = _track_tail_ms(dial_tr)
        for lk in locks:
            if ("dialogue_lock", lk.id) in placed_keys:
                continue
            dur_ms = max(800, int(round((lk.end_sec - lk.start_sec) * 1000)))
            src_in = max(0, int(round(lk.start_sec * 1000)))
            src_out = src_in + dur_ms
            start_ms = max(dial_tail, src_in) if mode == "append_unplaced" and dial_tail > 0 else src_in
            end_ms = start_ms + dur_ms
            el = TimelineElement(
                project_id=project_id,
                sequence_id=seq.id,
                track_id=dial_tr.id,
                title=f"{lk.character_name}: {lk.line_text[:48]}" if lk.character_name else lk.line_text[:48],
                element_type="Dialogue",
                start_ms=start_ms,
                end_ms=end_ms,
                source_in_ms=src_in,
                source_out_ms=src_out,
                color=dial_tr.color,
                notes=lk.line_text,
                scene_id=lk.scene_id,
                linked_entity_type="dialogue_lock",
                linked_entity_id=lk.id,
                source_snapshot_duration_ms=dur_ms,
            )
            db.add(el)
            created.append(el)
            placed_keys.add(("dialogue_lock", lk.id))
            dial_tail = end_ms
            counts["dialogue"] += 1
        reconcile_track_overlaps(db, dial_tr.id, mode="push")

    if audio_tr and audio_tracks:
        primary = next((a for a in audio_tracks if a.is_primary), audio_tracks[0])
        if ("audio_track", primary.id) not in placed_keys and _track_tail_ms(audio_tr) == 0:
            dur_ms = max(2000, primary.duration_ms or 5000)
            el = TimelineElement(
                project_id=project_id,
                sequence_id=seq.id,
                track_id=audio_tr.id,
                title=primary.title,
                element_type="Audio",
                start_ms=0,
                end_ms=dur_ms,
                source_in_ms=0,
                source_out_ms=dur_ms,
                color=audio_tr.color,
                notes=f"{primary.role}",
                linked_entity_type="audio_track",
                linked_entity_id=primary.id,
                source_snapshot_duration_ms=dur_ms,
            )
            db.add(el)
            created.append(el)
            counts["audio"] += 1

    log_activity(
        db,
        project_id,
        "Timeline",
        "auto_assemble",
        f"Auto-assembled rough cut '{seq.name}' ({len(created)} clips placed).",
        "timeline_sequence",
        seq.id,
    )
    db.commit()
    for c in created:
        db.refresh(c)

    return {
        "placed_count": len(created),
        "breakdown": counts,
        "clips": created,
    }


def apply_batch_clip_mutations(
    db: Session,
    project_id: str,
    seq_id: str,
    *,
    creates: list[dict[str, Any]] | None = None,
    updates: list[dict[str, Any]] | None = None,
    deletes: list[str] | None = None,
    split_op: dict[str, Any] | None = None,
    overlap_mode: Optional[str] = None,
) -> list[TimelineElement]:
    seq, tracks = ensure_default_sequence_and_tracks(db, project_id, seq_id)
    mode = (overlap_mode or seq.overlap_mode or "push").lower()
    if mode not in ("push", "ripple", "stack"):
        mode = "push"

    tracks_by_id = {t.id: t for t in tracks}
    touched_tracks: set[str] = set()
    prioritized_by_track: dict[str, set[str]] = {}
    ripple_info_by_track: dict[str, tuple[int, int]] = {}

    try:
        # 1. Deletes
        for del_id in deletes or []:
            el = db.query(TimelineElement).filter(
                TimelineElement.id == del_id,
                TimelineElement.project_id == project_id,
                TimelineElement.sequence_id == seq.id,
            ).first()
            if not el:
                continue
            tr = tracks_by_id.get(el.track_id)
            if tr and tr.is_locked:
                raise HTTPException(status_code=409, detail=f"Track '{tr.name}' is locked.")
            if el.locked:
                raise HTTPException(status_code=409, detail=f"Clip '{el.title}' is locked.")
            dur = el.end_ms - el.start_ms
            if mode == "ripple":
                ripple_info_by_track[el.track_id] = (el.end_ms, -dur)
            touched_tracks.add(el.track_id)
            db.delete(el)

        # 2. Creates
        for item in creates or []:
            tr_id = str(item.get("track_id") or "")
            tr = tracks_by_id.get(tr_id)
            if not tr:
                raise HTTPException(status_code=404, detail="Target timeline track not found in sequence.")
            if tr.is_locked:
                raise HTTPException(status_code=409, detail=f"Track '{tr.name}' is locked.")
            s_ms = max(0, int(item.get("start_ms", 0)))
            e_ms = max(s_ms + 250, int(item.get("end_ms", s_ms + 4000)))
            el = TimelineElement(
                project_id=project_id,
                sequence_id=seq.id,
                track_id=tr_id,
                title=str(item.get("title") or "Clip")[:200],
                element_type=str(item.get("element_type") or tr.track_type or "Scene"),
                start_ms=s_ms,
                end_ms=e_ms,
                source_in_ms=max(0, int(item.get("source_in_ms", 0))),
                source_out_ms=item.get("source_out_ms") or (e_ms - s_ms),
                color=str(item.get("color") or tr.color),
                notes=str(item.get("notes") or ""),
                scene_id=item.get("scene_id"),
                shot_id=item.get("shot_id"),
                audio_section_id=item.get("audio_section_id"),
                audio_marker_id=item.get("audio_marker_id"),
                linked_entity_type=item.get("linked_entity_type"),
                linked_entity_id=item.get("linked_entity_id"),
                source_snapshot_duration_ms=item.get("source_snapshot_duration_ms"),
                opacity=float(item.get("opacity", 1.0)),
                gain=float(item.get("gain", 1.0)),
                locked=bool(item.get("locked", False)),
            )
            db.add(el)
            db.flush()
            touched_tracks.add(tr_id)
            prioritized_by_track.setdefault(tr_id, set()).add(el.id)
            if mode == "ripple":
                ripple_info_by_track[tr_id] = (s_ms, e_ms - s_ms)

        # 3. Updates (move / trim / edit)
        for upd in updates or []:
            eid = str(upd.get("id") or "")
            el = db.query(TimelineElement).filter(
                TimelineElement.id == eid,
                TimelineElement.project_id == project_id,
                TimelineElement.sequence_id == seq.id,
            ).first()
            if not el:
                raise HTTPException(status_code=404, detail=f"Clip '{eid}' not found.")
            target_tr_id = str(upd.get("track_id") or el.track_id)
            tr = tracks_by_id.get(target_tr_id)
            if tr and tr.is_locked:
                raise HTTPException(status_code=409, detail=f"Track '{tr.name}' is locked.")
            if el.locked and ("start_ms" in upd or "end_ms" in upd or "track_id" in upd):
                raise HTTPException(status_code=409, detail=f"Clip '{el.title}' is locked.")

            old_end = el.end_ms
            new_s = max(0, int(upd["start_ms"])) if "start_ms" in upd and upd["start_ms"] is not None else el.start_ms
            new_e = max(new_s + 200, int(upd["end_ms"])) if "end_ms" in upd and upd["end_ms"] is not None else el.end_ms

            if "track_id" in upd and upd["track_id"]:
                touched_tracks.add(el.track_id)
                el.track_id = target_tr_id
            el.start_ms = new_s
            el.end_ms = new_e
            for fld in ("title", "color", "notes", "opacity", "gain", "locked", "source_in_ms", "source_out_ms", "linked_entity_type", "linked_entity_id", "scene_id", "shot_id"):
                if fld in upd:
                    setattr(el, fld, upd[fld])

            touched_tracks.add(el.track_id)
            prioritized_by_track.setdefault(el.track_id, set()).add(el.id)
            if mode == "ripple" and new_e != old_end and ("start_ms" in upd or "end_ms" in upd):
                ripple_info_by_track[el.track_id] = (old_end, new_e - old_end)

        # 4. Split at playhead
        if split_op:
            eid = str(split_op.get("clip_id") or "")
            split_ms = int(split_op.get("split_ms", 0))
            el = db.query(TimelineElement).filter(
                TimelineElement.id == eid,
                TimelineElement.project_id == project_id,
                TimelineElement.sequence_id == seq.id,
            ).first()
            if not el:
                raise HTTPException(status_code=404, detail="Clip to split not found.")
            tr = tracks_by_id.get(el.track_id)
            if tr and tr.is_locked:
                raise HTTPException(status_code=409, detail=f"Track '{tr.name}' is locked.")
            if el.locked:
                raise HTTPException(status_code=409, detail=f"Clip '{el.title}' is locked.")
            if not (el.start_ms + 200 <= split_ms <= el.end_ms - 200):
                raise HTTPException(status_code=400, detail="Playhead must sit inside the clip to split.")

            orig_end = el.end_ms
            left_dur = split_ms - el.start_ms
            el.end_ms = split_ms
            right_clip = TimelineElement(
                project_id=project_id,
                sequence_id=seq.id,
                track_id=el.track_id,
                title=f"{el.title} (Part 2)"[:200],
                element_type=el.element_type,
                start_ms=split_ms,
                end_ms=orig_end,
                source_in_ms=(el.source_in_ms or 0) + left_dur,
                source_out_ms=el.source_out_ms,
                color=el.color,
                notes=el.notes,
                scene_id=el.scene_id,
                shot_id=el.shot_id,
                audio_section_id=el.audio_section_id,
                audio_marker_id=el.audio_marker_id,
                linked_entity_type=el.linked_entity_type,
                linked_entity_id=el.linked_entity_id,
                source_snapshot_duration_ms=el.source_snapshot_duration_ms,
                opacity=el.opacity,
                gain=el.gain,
                locked=False,
            )
            db.add(right_clip)
            touched_tracks.add(el.track_id)

        db.flush()
        for tid in touched_tracks:
            r_after, r_delta = ripple_info_by_track.get(tid, (None, 0))
            reconcile_track_overlaps(
                db,
                tid,
                mode=mode,
                prioritized_ids=prioritized_by_track.get(tid),
                ripple_after_ms=r_after,
                ripple_delta_ms=r_delta,
            )

        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"Batch timeline update failed: {exc}") from exc

    return (
        db.query(TimelineElement)
        .filter(TimelineElement.project_id == project_id, TimelineElement.sequence_id == seq.id)
        .order_by(TimelineElement.start_ms)
        .all()
    )


# ── NLE & Subtitle Exporters (Pure Python, Zero Native Deps) ──────────────

def build_timeline_csv(
    tracks: list[TimelineTrack],
    elements: list[TimelineElement],
    fps: float = 24.0,
) -> str:
    tmap = {t.id: t for t in tracks}
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Track", "In TC", "Out TC", "Duration", "Title", "Linked Entity", "Notes"])
    for el in sorted(elements, key=lambda x: (tmap[x.track_id].sort_order if x.track_id in tmap else 99, x.start_ms)):
        tr_name = tmap[el.track_id].name if el.track_id in tmap else el.element_type
        s_sec = (el.start_ms or 0) / 1000.0
        e_sec = (el.end_ms or 0) / 1000.0
        linked = f"{el.linked_entity_type}:{el.linked_entity_id}" if el.linked_entity_type else "-"
        writer.writerow(
            [
                tr_name,
                format_smpte(s_sec, fps),
                format_smpte(e_sec, fps),
                f"{max(0.0, e_sec - s_sec):.2f}s",
                el.title,
                linked,
                el.notes or "",
            ]
        )
    return buf.getvalue()


def build_timeline_edl(
    seq: TimelineSequence,
    tracks: list[TimelineTrack],
    elements: list[TimelineElement],
    markers: list[TimelineMarker],
) -> str:
    clean_title = re.sub(r"[^A-Za-z0-9 _-]+", "", seq.name).strip().upper()[:48] or "MITHRAMANDALI_CUT"
    fps = seq.fps or 24.0
    tmap = {t.id: t for t in tracks}
    lines = [f"TITLE: {clean_title}", f"FCM: NON-DROP FRAME", ""]

    ordered = sorted(elements, key=lambda x: (x.start_ms, tmap[x.track_id].sort_order if x.track_id in tmap else 99))
    for idx, el in enumerate(ordered, start=1):
        tr = tmap.get(el.track_id)
        is_audio = tr and tr.track_kind in ("audio", "dialogue")
        channel = "A" if is_audio else "V"
        rec_in = format_smpte(el.start_ms / 1000.0, fps)
        rec_out = format_smpte(el.end_ms / 1000.0, fps)
        src_in = format_smpte((el.source_in_ms or 0) / 1000.0, fps)
        src_out = format_smpte(((el.source_in_ms or 0) + (el.end_ms - el.start_ms)) / 1000.0, fps)
        lines.append(f"{idx:03d}  AX       {channel:<4}  C        {src_in} {src_out} {rec_in} {rec_out}")
        lines.append(f"* FROM CLIP NAME: {el.title}")
        if el.notes:
            lines.append(f"* COMMENT: {el.notes}")
        lines.append("")

    for mk in sorted(markers, key=lambda m: m.timestamp_ms):
        tc = format_smpte(mk.timestamp_ms / 1000.0, fps)
        lines.append(f"* LOCATOR: {tc} GOLD {mk.label}" + (f" — {mk.notes}" if mk.notes else ""))

    return "\n".join(lines) + "\n"


def build_timeline_fcpxml(
    project: Project,
    seq: TimelineSequence,
    tracks: list[TimelineTrack],
    elements: list[TimelineElement],
    markers: list[TimelineMarker],
) -> str:
    fps = int(round(seq.fps or 24.0)) or 24
    frame_dur = f"100/{fps * 100}s"

    def _sec_rat(ms: int) -> str:
        return f"{max(0, ms)}/1000s"

    root = ET.Element("fcpxml", version="1.10")
    resources = ET.SubElement(root, "resources")
    ET.SubElement(
        resources,
        "format",
        id="r1",
        name=f"FFVideoFormat1080p{fps}",
        frameDuration=frame_dur,
        width="1920",
        height="1080",
    )

    library = ET.SubElement(root, "library")
    event = ET.SubElement(library, "event", name=project.title)
    fc_proj = ET.SubElement(event, "project", name=seq.name)
    total_ms = max([e.end_ms for e in elements], default=0)
    sequence_el = ET.SubElement(
        fc_proj,
        "sequence",
        format="r1",
        duration=_sec_rat(total_ms),
        tcStart="0s",
        tcFormat="NDF",
    )
    spine = ET.SubElement(sequence_el, "spine")

    tmap = {t.id: t for t in tracks}
    # Primary lane (scenes) forms spine, secondary lanes sit cleanly as attached gap/clips with explicit lane index
    ordered = sorted(elements, key=lambda x: (x.start_ms, tmap[x.track_id].sort_order if x.track_id in tmap else 0))
    for el in ordered:
        tr = tmap.get(el.track_id)
        dur_ms = max(100, el.end_ms - el.start_ms)
        lane_num = str(tr.sort_order if tr else 0)
        clip_el = ET.SubElement(
            spine,
            "clip",
            name=el.title,
            lane=lane_num,
            offset=_sec_rat(el.start_ms),
            duration=_sec_rat(dur_ms),
            start=_sec_rat(el.source_in_ms or 0),
        )
        if el.notes:
            ET.SubElement(clip_el, "note").text = el.notes

    for mk in sorted(markers, key=lambda m: m.timestamp_ms):
        ET.SubElement(
            spine,
            "marker",
            start=_sec_rat(mk.timestamp_ms),
            duration=frame_dur,
            value=mk.label,
            note=mk.notes or "",
        )

    ET.indent(root, space="  ")
    xml_bytes = ET.tostring(root, encoding="utf-8", xml_declaration=True)
    return xml_bytes.decode("utf-8")


def _collect_timeline_subtitle_cues(
    db: Session,
    tracks: list[TimelineTrack],
    elements: list[TimelineElement],
) -> list[tuple[float, float, str]]:
    tmap = {t.id: t for t in tracks}
    dial_clips = [
        el
        for el in sorted(elements, key=lambda x: x.start_ms)
        if (tmap.get(el.track_id) and tmap[el.track_id].track_kind == "dialogue")
        or el.linked_entity_type in ("dialogue_lock", "dialogue_line")
    ]
    cues: list[tuple[float, float, str]] = []
    for el in dial_clips:
        text = (el.notes or "").strip() or el.title
        if el.linked_entity_type == "dialogue_lock" and el.linked_entity_id:
            lk = db.query(ScreenplayAudioLock).filter(ScreenplayAudioLock.id == el.linked_entity_id).first()
            if lk and lk.line_text:
                prefix = f"{lk.character_name}: " if lk.character_name else ""
                text = f"{prefix}{lk.line_text}"
        cues.append((el.start_ms / 1000.0, el.end_ms / 1000.0, text))
    return cues


def build_timeline_srt(db: Session, tracks: list[TimelineTrack], elements: list[TimelineElement]) -> str:
    cues = _collect_timeline_subtitle_cues(db, tracks, elements)
    blocks = []
    for idx, (s, e, txt) in enumerate(cues, start=1):
        blocks.append(f"{idx}\n{format_srt_ts(s)} --> {format_srt_ts(e)}\n{txt}\n")
    return "\n".join(blocks)


def build_timeline_vtt(db: Session, tracks: list[TimelineTrack], elements: list[TimelineElement]) -> str:
    cues = _collect_timeline_subtitle_cues(db, tracks, elements)
    blocks = ["WEBVTT", ""]
    for idx, (s, e, txt) in enumerate(cues, start=1):
        blocks.append(f"{idx}\n{format_vtt_ts(s)} --> {format_vtt_ts(e)}\n{txt}\n")
    return "\n".join(blocks)
