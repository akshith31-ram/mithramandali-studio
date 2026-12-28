from __future__ import annotations

import json
import mimetypes
from pathlib import Path
import re
from typing import Any, Optional

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session

import app.config as app_cfg
from app.database import get_db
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
from app.models.screenplay import Scene, SceneElement
from app.models.story import Idea
from app.models.visual_prod import Shot
from app.routers.projects import get_project_or_404
from app.schemas.production import (
    AudioMarkerCreate,
    AudioMarkerOut,
    AudioMarkerUpdate,
    AudioSectionCreate,
    AudioSectionOut,
    AudioSectionUpdate,
    AudioTrackOut,
    ScreenplayAudioLockOut,
    TimelineElementCreate,
    TimelineElementOut,
    TimelineElementUpdate,
    TimelineMarkerCreate,
    TimelineMarkerOut,
    TimelineSequenceCreate,
    TimelineSequenceOut,
    TimelineSequenceUpdate,
    TimelineTrackCreate,
    TimelineTrackOut,
)
from app.services.audio_service import (
    analyze_beats_librosa,
    analyze_loudness_and_silences,
    analyze_transcript_whisper,
    build_audacity_labels,
    build_cmx_3600_edl,
    build_markers_csv,
    build_srt,
    build_vtt,
    get_audio_capabilities,
    probe_and_extract_peaks,
)
from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.sync_service import get_project_workspace_summary
from app.services.project_bootstrap import DEFAULT_TIMELINE_TRACKS, log_activity
from app.services.storage import delete_project_file_safely, resolve_project_subpath, save_uploaded_file
from app.services.timeline_service import (
    apply_batch_clip_mutations,
    auto_assemble_rough_cut,
    build_timeline_csv,
    build_timeline_edl,
    build_timeline_fcpxml,
    build_timeline_srt,
    build_timeline_vtt,
    build_unplaced_studio_bin,
    ensure_default_sequence_and_tracks,
    infer_track_kind,
)

router = APIRouter(prefix="/api", tags=["audio-timeline"])

ALLOWED_AUDIO_EXTS = {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".webm"}
CUE_PATTERN = re.compile(r"\[\[(SFX|BGM|BEAT|AUDIO)\s*:\s*([^\]]+)\]\]", re.IGNORECASE)


def _serialize_track(tr: AudioTrack) -> AudioTrackOut:
    out = AudioTrackOut.model_validate(tr)
    out.duration_sec = round((tr.duration_ms or 0) / 1000.0, 3)
    return out


def _fmt_ms_tc(ms: int) -> str:
    safe = max(0, int(ms))
    rem_ms = safe % 1000
    s_tot = safe // 1000
    mm = s_tot // 60
    ss = s_tot % 60
    return f"{mm:02d}:{ss:02d}.{rem_ms:03d}"


@router.get("/audio/capabilities")
def audio_capabilities():
    return get_audio_capabilities()


@router.get("/projects/{project_id}/audio")
def list_audio_workspace(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    tracks = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).order_by(AudioTrack.created_at.desc()).all()
    markers = (
        db.query(AudioMarker)
        .filter(AudioMarker.project_id == project_id)
        .order_by(AudioMarker.timestamp_ms, AudioMarker.sort_order)
        .all()
    )
    sections = db.query(AudioSection).filter(AudioSection.project_id == project_id).order_by(AudioSection.start_ms).all()
    locks = (
        db.query(ScreenplayAudioLock)
        .filter(ScreenplayAudioLock.project_id == project_id)
        .order_by(ScreenplayAudioLock.start_sec)
        .all()
    )
    return {
        "tracks": [_serialize_track(t) for t in tracks],
        "markers": [AudioMarkerOut.model_validate(m) for m in markers],
        "sections": [AudioSectionOut.model_validate(s) for s in sections],
        "locks": [ScreenplayAudioLockOut.model_validate(lk) for lk in locks],
    }


async def _handle_audio_upload(
    project_id: str,
    title: str,
    duration_ms: int,
    notes: str,
    role: str,
    scene_id: str,
    source_type: str,
    file: UploadFile,
    db: Session,
) -> AudioTrackOut:
    proj = get_project_or_404(db, project_id)
    rel_path, orig_name, size_bytes, mime = await save_uploaded_file(
        proj.slug, "audio", file, allowed_exts=ALLOWED_AUDIO_EXTS
    )
    abs_path = resolve_project_subpath(proj.slug, rel_path)
    probe = probe_and_extract_peaks(abs_path)
    final_duration_ms = probe["duration_ms"] if probe["duration_ms"] > 0 else max(0, duration_ms)
    existing_count = db.query(AudioTrack).filter(AudioTrack.project_id == project_id).count()

    clean_scene_id = scene_id.strip() or None
    if clean_scene_id:
        sc = db.query(Scene).filter(Scene.id == clean_scene_id, Scene.project_id == project_id).first()
        if not sc:
            clean_scene_id = None

    track = AudioTrack(
        project_id=project_id,
        title=title.strip() or Path(orig_name).stem or orig_name,
        role=(role or "bgm_score").strip() or "bgm_score",
        scene_id=clean_scene_id,
        file_path=rel_path,
        original_filename=orig_name,
        mime_type=mime,
        duration_ms=final_duration_ms,
        sample_rate=probe["sample_rate"],
        channels=probe["channels"],
        codec=probe["codec"],
        file_size_bytes=size_bytes,
        peaks_json=json.dumps(probe["peaks"]),
        source_type=(source_type or "upload").strip() or "upload",
        notes=notes,
        is_primary=(existing_count == 0),
    )
    db.add(track)
    log_activity(db, project_id, "Audio Studio", "audio_uploaded", f"Added audio '{track.title}' ({track.role}).")
    db.commit()
    db.refresh(track)
    return _serialize_track(track)


@router.post("/projects/{project_id}/audio/upload", response_model=AudioTrackOut, status_code=201)
async def upload_audio_track(
    project_id: str,
    title: str = Form(default=""),
    duration_ms: int = Form(default=0),
    notes: str = Form(default=""),
    role: str = Form(default="bgm_score"),
    scene_id: str = Form(default=""),
    source_type: str = Form(default="upload"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    return await _handle_audio_upload(project_id, title, duration_ms, notes, role, scene_id, source_type, file, db)


@router.post("/audio/{project_id}/tracks", response_model=AudioTrackOut, status_code=201)
async def create_audio_track(
    project_id: str,
    title: str = Form(default=""),
    duration_ms: int = Form(default=0),
    notes: str = Form(default=""),
    role: str = Form(default="bgm_score"),
    scene_id: str = Form(default=""),
    source_type: str = Form(default="upload"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    return await _handle_audio_upload(project_id, title, duration_ms, notes, role, scene_id, source_type, file, db)


@router.patch("/audio/tracks/{track_id}", response_model=AudioTrackOut)
def update_audio_track(track_id: str, payload: dict, db: Session = Depends(get_db)):
    track = db.query(AudioTrack).filter(AudioTrack.id == track_id).first()
    if not track:
        raise HTTPException(status_code=404, detail="Audio track not found.")
    for k in ("title", "role", "scene_id", "bpm", "duration_ms", "notes", "is_primary"):
        if k in payload:
            setattr(track, k, payload[k])
    db.commit()
    db.refresh(track)
    return _serialize_track(track)


@router.delete("/audio/tracks/{track_id}")
def delete_audio_track(track_id: str, db: Session = Depends(get_db)):
    track = db.query(AudioTrack).filter(AudioTrack.id == track_id).first()
    if not track:
        raise HTTPException(status_code=404, detail="Audio track not found.")
    proj = get_project_or_404(db, track.project_id)
    delete_project_file_safely(proj.slug, track.file_path)
    db.delete(track)
    db.commit()
    return {"deleted": True}


@router.get("/audio/{project_id}/tracks/{track_id}/stream")
def stream_audio_track(project_id: str, track_id: str, request: Request, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    track = db.query(AudioTrack).filter(AudioTrack.id == track_id, AudioTrack.project_id == project_id).first()
    if not track:
        raise HTTPException(status_code=404, detail="Audio track not found.")

    abs_path = resolve_project_subpath(proj.slug, track.file_path)
    if not abs_path.exists() or not abs_path.is_file():
        raise HTTPException(status_code=404, detail="Audio file missing on disk.")

    file_size = abs_path.stat().st_size
    media_type = track.mime_type or mimetypes.guess_type(abs_path.name)[0] or "audio/mpeg"
    range_header = request.headers.get("range") or request.headers.get("Range")

    if not range_header:
        return FileResponse(
            path=abs_path,
            media_type=media_type,
            headers={"Accept-Ranges": "bytes", "Cache-Control": "no-store"},
        )

    m = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
    if not m:
        raise HTTPException(status_code=416, detail="Invalid Range header.")

    start_str, end_str = m.group(1), m.group(2)
    if start_str == "" and end_str == "":
        raise HTTPException(status_code=416, detail="Empty Range header.")

    if start_str == "":
        suffix_len = int(end_str)
        start = max(0, file_size - suffix_len)
        end = max(0, file_size - 1)
    else:
        start = int(start_str)
        end = int(end_str) if end_str != "" else max(0, file_size - 1)

    if start >= file_size or end < start:
        return Response(
            status_code=416,
            headers={"Content-Range": f"bytes */{file_size}", "Accept-Ranges": "bytes"},
        )

    end = min(end, file_size - 1)
    chunk_len = (end - start) + 1

    def _iter_file(path: Path, offset: int, length: int):
        remaining = length
        with path.open("rb") as fh:
            fh.seek(offset)
            while remaining > 0:
                data = fh.read(min(65536, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    return StreamingResponse(
        _iter_file(abs_path, start, chunk_len),
        status_code=206,
        media_type=media_type,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(chunk_len),
            "Cache-Control": "no-store",
        },
    )


@router.post("/audio/{project_id}/scan-local")
def scan_local_audio_folder(project_id: str, db: Session = Depends(get_db)):
    proj = get_project_or_404(db, project_id)
    audio_dir = (app_cfg.PROJECTS_DIR / proj.slug / "audio").resolve()
    if not audio_dir.exists():
        return {"imported_count": 0, "tracks": []}

    existing_paths = {
        t.file_path.replace("\\", "/")
        for t in db.query(AudioTrack).filter(AudioTrack.project_id == project_id).all()
    }

    # Check Idea Vault audio attachments so voice sparks get recognized cleanly
    idea_title_by_rel: dict[str, str] = {}
    for idea in db.query(Idea).filter(Idea.project_id == project_id).all():
        try:
            atts = json.loads(idea.attachments_json or "[]")
            for a in atts:
                rel = str(a.get("rel_path") or "").replace("\\", "/")
                if rel:
                    idea_title_by_rel[rel] = idea.title
        except Exception:
            pass

    created: list[AudioTrack] = []
    for fpath in sorted(audio_dir.iterdir()):
        if not fpath.is_file() or fpath.suffix.lower() not in ALLOWED_AUDIO_EXTS:
            continue
        rel_path = f"audio/{fpath.name}"
        if rel_path in existing_paths:
            continue

        probe = probe_and_extract_peaks(fpath)
        mime = mimetypes.guess_type(fpath.name)[0] or "audio/mpeg"
        is_idea = rel_path in idea_title_by_rel
        track = AudioTrack(
            project_id=project_id,
            title=f"Voice Spark: {idea_title_by_rel[rel_path]}" if is_idea else fpath.stem,
            role="voice_spark" if is_idea else "scratch",
            file_path=rel_path,
            original_filename=fpath.name,
            mime_type=mime,
            duration_ms=probe["duration_ms"],
            sample_rate=probe["sample_rate"],
            channels=probe["channels"],
            codec=probe["codec"],
            file_size_bytes=fpath.stat().st_size,
            peaks_json=json.dumps(probe["peaks"]),
            source_type="idea_vault" if is_idea else "upload",
            notes="Imported from project audio/ folder scan.",
            is_primary=(len(existing_paths) == 0 and len(created) == 0),
        )
        db.add(track)
        created.append(track)
        existing_paths.add(rel_path)

    if created:
        log_activity(db, project_id, "Audio Studio", "audio_scanned", f"Imported {len(created)} local audio clip(s) from audio/ folder.")
        db.commit()
        for t in created:
            db.refresh(t)

    return {"imported_count": len(created), "tracks": [_serialize_track(t) for t in created]}


@router.post("/audio/{project_id}/tracks/{track_id}/analyze")
def analyze_audio_track(
    project_id: str,
    track_id: str,
    payload: dict = Body(default={}),
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    track = db.query(AudioTrack).filter(AudioTrack.id == track_id, AudioTrack.project_id == project_id).first()
    if not track:
        raise HTTPException(status_code=404, detail="Audio track not found.")

    abs_path = resolve_project_subpath(proj.slug, track.file_path)
    if not abs_path.exists():
        raise HTTPException(status_code=404, detail="Audio file missing on disk.")

    mode = str(payload.get("mode") or "all").lower()
    silence_db = float(payload.get("silence_db", -35.0))
    min_silence_sec = float(payload.get("min_silence_sec", 0.45))
    language = str(payload.get("language") or "auto")

    results: dict[str, Any] = {}

    if mode in ("peaks", "all"):
        probe = probe_and_extract_peaks(abs_path)
        if probe["duration_ms"] > 0:
            track.duration_ms = probe["duration_ms"]
        if probe["sample_rate"] > 0:
            track.sample_rate = probe["sample_rate"]
        if probe["channels"] > 0:
            track.channels = probe["channels"]
        if probe["codec"]:
            track.codec = probe["codec"]
        if probe["peaks"]:
            track.peaks_json = json.dumps(probe["peaks"])
        results["peaks"] = probe

    if mode in ("loudness", "all"):
        loud = analyze_loudness_and_silences(abs_path, silence_db=silence_db, min_silence_sec=min_silence_sec)
        if loud.get("ok"):
            if loud.get("lufs_integrated") is not None:
                track.lufs_integrated = loud["lufs_integrated"]
            if loud.get("true_peak_db") is not None:
                track.true_peak_db = loud["true_peak_db"]
            track.silences_json = json.dumps(loud.get("silences") or [])
        results["loudness"] = loud

    if mode in ("beats", "all"):
        beats = analyze_beats_librosa(abs_path)
        if beats.get("ok"):
            if beats.get("bpm") is not None:
                track.bpm = beats["bpm"]
            track.beats_json = json.dumps(beats.get("beats") or [])
            track.onsets_json = json.dumps(beats.get("onsets") or [])
        results["beats"] = beats

    if mode in ("transcribe", "all"):
        trans = analyze_transcript_whisper(abs_path, language=language)
        if trans.get("ok"):
            track.transcript_json = json.dumps(trans.get("segments") or [])
        results["transcribe"] = trans

    db.commit()
    db.refresh(track)
    return {"track": _serialize_track(track), "results": results}


@router.get("/audio/{project_id}/spotting-queue")
def get_audio_spotting_queue(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    scenes = (
        db.query(Scene)
        .filter(Scene.project_id == project_id)
        .order_by(Scene.sort_order, Scene.scene_number)
        .all()
    )
    locks = db.query(ScreenplayAudioLock).filter(ScreenplayAudioLock.project_id == project_id).all()
    locks_by_ref = {lk.line_ref: ScreenplayAudioLockOut.model_validate(lk).model_dump() for lk in locks}

    dialogue_lines: list[dict[str, Any]] = []
    cues: list[dict[str, Any]] = []

    for sc in scenes:
        elements = (
            db.query(SceneElement)
            .filter(SceneElement.scene_id == sc.id)
            .order_by(SceneElement.sort_order)
            .all()
        )
        last_char = ""
        last_ext = ""
        for el in elements:
            text = (el.content or "").strip()
            if el.element_type == "character":
                last_char = text
                last_ext = (el.extension or "").strip()
            elif el.element_type in ("dialogue", "vo", "os") and text:
                line_ref = f"el:{el.id}"
                words = len([w for w in re.split(r"\s+", text) if w])
                est_sec = round(max(1.2, words / 2.3), 1)
                dialogue_lines.append(
                    {
                        "scene_id": sc.id,
                        "scene_number": sc.scene_number,
                        "scene_title": sc.scene_title or sc.slugline,
                        "slugline": sc.slugline,
                        "line_ref": line_ref,
                        "element_id": el.id,
                        "character": last_char or el.element_type.upper(),
                        "extension": last_ext,
                        "text": text,
                        "word_count": words,
                        "est_sec": est_sec,
                        "lock": locks_by_ref.get(line_ref),
                    }
                )

            # Inline [[SFX: ...]] / [[BGM: ...]] / [[BEAT: ...]] cues in any block
            if text:
                for idx, m in enumerate(CUE_PATTERN.finditer(text)):
                    cue_ref = f"cue:{el.id}:{idx}"
                    cues.append(
                        {
                            "scene_id": sc.id,
                            "scene_number": sc.scene_number,
                            "scene_title": sc.scene_title or sc.slugline,
                            "slugline": sc.slugline,
                            "line_ref": cue_ref,
                            "cue_type": m.group(1).upper(),
                            "text": m.group(2).strip(),
                            "lock": locks_by_ref.get(cue_ref),
                        }
                    )

    return {"dialogue_lines": dialogue_lines, "cues": cues}


@router.post("/audio/{project_id}/locks", response_model=ScreenplayAudioLockOut, status_code=201)
def create_or_update_audio_lock(
    project_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    track_id = str(payload.get("track_id") or "").strip()
    scene_id = str(payload.get("scene_id") or "").strip()
    line_ref = str(payload.get("line_ref") or "").strip()
    character_name = str(payload.get("character_name") or "").strip()
    line_text = str(payload.get("line_text") or "").strip()
    start_sec = max(0.0, float(payload.get("start_sec", 0.0)))
    end_sec = float(payload.get("end_sec", 0.0))

    if not track_id or not scene_id or not line_ref:
        raise HTTPException(status_code=400, detail="track_id, scene_id, and line_ref are required.")
    if end_sec <= start_sec:
        raise HTTPException(status_code=400, detail="end_sec must be greater than start_sec.")

    track = db.query(AudioTrack).filter(AudioTrack.id == track_id, AudioTrack.project_id == project_id).first()
    if not track:
        raise HTTPException(status_code=404, detail="Audio track not found.")
    scene = db.query(Scene).filter(Scene.id == scene_id, Scene.project_id == project_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found.")

    start_ms = int(round(start_sec * 1000))
    end_ms = int(round(end_sec * 1000))

    existing = (
        db.query(ScreenplayAudioLock)
        .filter(ScreenplayAudioLock.project_id == project_id, ScreenplayAudioLock.line_ref == line_ref)
        .first()
    )
    marker_title = (f"{character_name}: {line_text}" if character_name else line_text or "Locked Dialogue")[:150]

    if existing:
        existing.track_id = track_id
        existing.scene_id = scene_id
        existing.character_name = character_name
        existing.line_text = line_text
        existing.start_sec = round(start_sec, 3)
        existing.end_sec = round(end_sec, 3)
        if existing.marker_id:
            mk = db.query(AudioMarker).filter(AudioMarker.id == existing.marker_id).first()
            if mk:
                mk.audio_track_id = track_id
                mk.timestamp_ms = start_ms
                mk.end_ms = end_ms
                mk.title = marker_title
                mk.scene_id = scene_id
        lock = existing
    else:
        mk = AudioMarker(
            project_id=project_id,
            audio_track_id=track_id,
            kind="section",
            timestamp_ms=start_ms,
            end_ms=end_ms,
            title=marker_title,
            description=f"Locked to Scene {scene.scene_number}",
            category="dialogue_lock",
            color="#D1A75A",
            scene_id=scene_id,
            linked_line_ref=line_ref,
        )
        db.add(mk)
        db.flush()
        lock = ScreenplayAudioLock(
            project_id=project_id,
            track_id=track_id,
            scene_id=scene_id,
            line_ref=line_ref,
            character_name=character_name,
            line_text=line_text,
            start_sec=round(start_sec, 3),
            end_sec=round(end_sec, 3),
            marker_id=mk.id,
        )
        db.add(lock)

    if line_ref.startswith("el:"):
        el_id = line_ref[3:]
        el = db.query(SceneElement).filter(SceneElement.id == el_id, SceneElement.scene_id == scene_id).first()
        if el:
            el.audio_start_ms = start_ms
            el.audio_end_ms = end_ms

    log_activity(db, project_id, "Audio Studio", "dialogue_locked", f"Locked audio timing ({start_sec:.2f}s–{end_sec:.2f}s) to {marker_title[:60]}.")
    db.commit()
    db.refresh(lock)
    return ScreenplayAudioLockOut.model_validate(lock)


@router.delete("/audio/locks/{lock_id}")
def delete_audio_lock(lock_id: str, db: Session = Depends(get_db)):
    lock = db.query(ScreenplayAudioLock).filter(ScreenplayAudioLock.id == lock_id).first()
    if not lock:
        raise HTTPException(status_code=404, detail="Audio lock not found.")
    if lock.line_ref.startswith("el:"):
        el = db.query(SceneElement).filter(SceneElement.id == lock.line_ref[3:]).first()
        if el:
            el.audio_start_ms = None
            el.audio_end_ms = None
    if lock.marker_id:
        mk = db.query(AudioMarker).filter(AudioMarker.id == lock.marker_id).first()
        if mk:
            db.delete(mk)
    db.delete(lock)
    db.commit()
    return {"deleted": True}


@router.post("/audio/{project_id}/markers/{marker_id}/spawn-shot")
def spawn_shot_from_marker(project_id: str, marker_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    marker = db.query(AudioMarker).filter(AudioMarker.id == marker_id, AudioMarker.project_id == project_id).first()
    if not marker:
        raise HTTPException(status_code=404, detail="Audio marker not found.")

    start_ms = marker.timestamp_ms or 0
    end_ms = marker.end_ms if marker.end_ms and marker.end_ms > start_ms else start_ms + 4000
    dur_sec = max(1, int(round((end_ms - start_ms) / 1000.0)))

    scene_num_label = "1"
    if marker.scene_id:
        sc = db.query(Scene).filter(Scene.id == marker.scene_id).first()
        if sc:
            scene_num_label = str(sc.scene_number)

    existing_shots = db.query(Shot).filter(Shot.project_id == project_id).count()
    shot_num = f"{scene_num_label}{chr(65 + (existing_shots % 26))}"

    shot = Shot(
        project_id=project_id,
        scene_id=marker.scene_id,
        shot_number=shot_num,
        scene_number_label=scene_num_label,
        title=f"Audio Hit: {marker.title}"[:200],
        description=marker.notes or marker.description or f"Spawned from Audio Studio marker '{marker.title}'.",
        start_timestamp=_fmt_ms_tc(start_ms),
        end_timestamp=_fmt_ms_tc(end_ms),
        estimated_duration_sec=dur_sec,
        audio_cue=f"[{marker.category}] {marker.title}"[:200],
        audio_marker_id=marker.id,
        sort_order=existing_shots,
    )
    db.add(shot)
    db.flush()
    marker.shot_id = shot.id
    log_activity(db, project_id, "Audio Studio", "shot_spawned", f"Spawned Shot {shot.shot_number} at {shot.start_timestamp} from audio marker '{marker.title}'.")
    db.commit()
    db.refresh(marker)
    return {
        "shot_id": shot.id,
        "shot_number": shot.shot_number,
        "title": shot.title,
        "marker": AudioMarkerOut.model_validate(marker),
    }


@router.get("/audio/{project_id}/tracks/{track_id}/export")
def export_audio_cues(
    project_id: str,
    track_id: str,
    format: str = "csv",
    fps: float = 24.0,
    download: bool = False,
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    track = db.query(AudioTrack).filter(AudioTrack.id == track_id, AudioTrack.project_id == project_id).first()
    if not track:
        raise HTTPException(status_code=404, detail="Audio track not found.")

    markers = db.query(AudioMarker).filter(AudioMarker.audio_track_id == track_id).order_by(AudioMarker.timestamp_ms).all()
    sections = db.query(AudioSection).filter(AudioSection.audio_track_id == track_id).order_by(AudioSection.start_ms).all()
    locks = db.query(ScreenplayAudioLock).filter(ScreenplayAudioLock.track_id == track_id).order_by(ScreenplayAudioLock.start_sec).all()

    fmt = format.lower().strip()
    slug_name = re.sub(r"[^A-Za-z0-9_-]+", "_", track.title).strip("_") or "audio_cues"

    if fmt == "csv":
        body = build_markers_csv(track.title, markers, sections, fps=fps)
        media = "text/csv; charset=utf-8"
        ext = "csv"
    elif fmt == "edl":
        body = build_cmx_3600_edl(track.title, markers, sections, fps=fps)
        media = "text/plain; charset=utf-8"
        ext = "edl"
    elif fmt == "audacity":
        body = build_audacity_labels(markers, sections)
        media = "text/plain; charset=utf-8"
        ext = "txt"
    elif fmt == "srt":
        body = build_srt(track, locks, markers)
        media = "application/x-subrip; charset=utf-8"
        ext = "srt"
    elif fmt == "vtt":
        body = build_vtt(track, locks, markers)
        media = "text/vtt; charset=utf-8"
        ext = "vtt"
    elif fmt == "json":
        payload = {
            "track": _serialize_track(track).model_dump(mode="json"),
            "markers": [AudioMarkerOut.model_validate(m).model_dump(mode="json") for m in markers],
            "sections": [AudioSectionOut.model_validate(s).model_dump(mode="json") for s in sections],
            "locks": [ScreenplayAudioLockOut.model_validate(lk).model_dump(mode="json") for lk in locks],
        }
        body = json.dumps(payload, ensure_ascii=False, indent=2)
        media = "application/json; charset=utf-8"
        ext = "json"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported audio export format '{format}'.")

    headers = {}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{slug_name}_cues.{ext}"'
    return Response(content=body.encode("utf-8"), media_type=media, headers=headers)


@router.post("/audio/{project_id}/tracks/{track_id}/save-drive")
async def save_cue_sheet_to_drive(
    project_id: str,
    track_id: str,
    fps: float = 24.0,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    track = db.query(AudioTrack).filter(AudioTrack.id == track_id, AudioTrack.project_id == project_id).first()
    if not track:
        raise HTTPException(status_code=404, detail="Audio track not found.")

    status = oauth_manager.get_public_status()
    if not status.get("connected"):
        return {
            "ok": False,
            "offline": True,
            "detail": "Google Workspace is disconnected — export locally via CSV/EDL/SRT.",
        }

    markers = db.query(AudioMarker).filter(AudioMarker.audio_track_id == track_id).order_by(AudioMarker.timestamp_ms).all()
    sections = db.query(AudioSection).filter(AudioSection.audio_track_id == track_id).order_by(AudioSection.start_ms).all()
    csv_text = build_markers_csv(track.title, markers, sections, fps=fps)

    ws_summary = get_project_workspace_summary(db, project_id)
    folders = ws_summary.get("folders") or {}
    exports_folder = folders.get("exports") or folders.get("root") or {}
    parent_id = exports_folder.get("google_resource_id", "")

    clean_name = re.sub(r"[^A-Za-z0-9 _-]+", "", track.title).strip() or "Audio"
    res = await drive_service.upload_file(
        name=f"{proj.title} - {clean_name} Cue Sheet.csv",
        content_bytes=csv_text.encode("utf-8"),
        mime_type="text/csv",
        parent_id=parent_id,
        description="Mithramandali Audio Studio Cue Sheet",
    )
    return {
        "ok": bool(res.get("ok")),
        "offline": False,
        "data": res.get("data"),
        "error": res.get("error"),
    }


@router.post("/audio/tracks/{track_id}/markers", response_model=AudioMarkerOut, status_code=201)
def create_audio_marker(track_id: str, payload: AudioMarkerCreate, db: Session = Depends(get_db)):
    audio_track = db.query(AudioTrack).filter(AudioTrack.id == track_id).first()
    if not audio_track:
        raise HTTPException(status_code=404, detail="Audio track not found.")
    marker = AudioMarker(project_id=audio_track.project_id, audio_track_id=track_id, **payload.model_dump())
    db.add(marker)
    log_activity(db, audio_track.project_id, "Audio Studio", "marker_created", f"Added marker '{marker.title}' at {marker.timestamp_ms}ms.")
    db.commit()
    db.refresh(marker)
    return AudioMarkerOut.model_validate(marker)


@router.patch("/audio/markers/{marker_id}", response_model=AudioMarkerOut)
def update_audio_marker(marker_id: str, payload: AudioMarkerUpdate, db: Session = Depends(get_db)):
    marker = db.query(AudioMarker).filter(AudioMarker.id == marker_id).first()
    if not marker:
        raise HTTPException(status_code=404, detail="Marker not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(marker, k, v)
    db.commit()
    db.refresh(marker)
    return AudioMarkerOut.model_validate(marker)


@router.delete("/audio/markers/{marker_id}")
def delete_audio_marker(marker_id: str, db: Session = Depends(get_db)):
    marker = db.query(AudioMarker).filter(AudioMarker.id == marker_id).first()
    if not marker:
        raise HTTPException(status_code=404, detail="Marker not found.")
    db.delete(marker)
    db.commit()
    return {"deleted": True}


@router.post("/audio/tracks/{track_id}/sections", response_model=AudioSectionOut, status_code=201)
def create_audio_section(track_id: str, payload: AudioSectionCreate, db: Session = Depends(get_db)):
    audio_track = db.query(AudioTrack).filter(AudioTrack.id == track_id).first()
    if not audio_track:
        raise HTTPException(status_code=404, detail="Audio track not found.")
    if payload.end_ms <= payload.start_ms:
        raise HTTPException(status_code=400, detail="Section end_ms must exceed start_ms.")
    count = db.query(AudioSection).filter(AudioSection.audio_track_id == track_id).count()
    sec = AudioSection(
        project_id=audio_track.project_id,
        audio_track_id=track_id,
        sort_order=count,
        **payload.model_dump(),
    )
    db.add(sec)
    db.commit()
    db.refresh(sec)
    return AudioSectionOut.model_validate(sec)


@router.patch("/audio/sections/{section_id}", response_model=AudioSectionOut)
def update_audio_section(section_id: str, payload: AudioSectionUpdate, db: Session = Depends(get_db)):
    sec = db.query(AudioSection).filter(AudioSection.id == section_id).first()
    if not sec:
        raise HTTPException(status_code=404, detail="Section not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(sec, k, v)
    if sec.end_ms <= sec.start_ms:
        raise HTTPException(status_code=400, detail="Section end_ms must exceed start_ms.")
    db.commit()
    db.refresh(sec)
    return AudioSectionOut.model_validate(sec)


@router.delete("/audio/sections/{section_id}")
def delete_audio_section(section_id: str, db: Session = Depends(get_db)):
    sec = db.query(AudioSection).filter(AudioSection.id == section_id).first()
    if not sec:
        raise HTTPException(status_code=404, detail="Section not found.")
    db.delete(sec)
    db.commit()
    return {"deleted": True}


# --- TIMELINE PLANNER ---
def _check_track_overlap(
    db: Session, track_id: str, start_ms: int, end_ms: int, exclude_id: str | None = None
) -> TimelineElement | None:
    q = db.query(TimelineElement).filter(
        TimelineElement.track_id == track_id,
        TimelineElement.start_ms < end_ms,
        TimelineElement.end_ms > start_ms,
    )
    if exclude_id:
        q = q.filter(TimelineElement.id != exclude_id)
    return q.first()


def _serialize_sequence_workspace(db: Session, project_id: str, seq: TimelineSequence, tracks: list[TimelineTrack]):
    seqs = (
        db.query(TimelineSequence)
        .filter(TimelineSequence.project_id == project_id)
        .order_by(TimelineSequence.created_at)
        .all()
    )
    elements = (
        db.query(TimelineElement)
        .filter(TimelineElement.project_id == project_id, TimelineElement.sequence_id == seq.id)
        .order_by(TimelineElement.start_ms)
        .all()
    )
    audio_markers = (
        db.query(AudioMarker)
        .filter(AudioMarker.project_id == project_id)
        .order_by(AudioMarker.timestamp_ms)
        .all()
    )
    tl_markers = (
        db.query(TimelineMarker)
        .filter(TimelineMarker.project_id == project_id, TimelineMarker.sequence_id == seq.id)
        .order_by(TimelineMarker.timestamp_ms)
        .all()
    )
    return {
        "sequence": TimelineSequenceOut.model_validate(seq),
        "sequences": [TimelineSequenceOut.model_validate(s) for s in seqs],
        "tracks": [TimelineTrackOut.model_validate(t) for t in tracks],
        "elements": [TimelineElementOut.model_validate(e) for e in elements],
        "markers": [AudioMarkerOut.model_validate(m) for m in audio_markers],
        "timeline_markers": [TimelineMarkerOut.model_validate(tm) for tm in tl_markers],
    }


@router.get("/projects/{project_id}/timeline")
def get_timeline(project_id: str, sequence_id: Optional[str] = None, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    seq, tracks = ensure_default_sequence_and_tracks(db, project_id, sequence_id)
    return _serialize_sequence_workspace(db, project_id, seq, tracks)


@router.get("/timeline/{project_id}/sequences", response_model=list[TimelineSequenceOut])
def list_timeline_sequences(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    ensure_default_sequence_and_tracks(db, project_id)
    seqs = (
        db.query(TimelineSequence)
        .filter(TimelineSequence.project_id == project_id)
        .order_by(TimelineSequence.created_at)
        .all()
    )
    return [TimelineSequenceOut.model_validate(s) for s in seqs]


@router.post("/timeline/{project_id}/sequences", response_model=TimelineSequenceOut, status_code=201)
def create_timeline_sequence(project_id: str, payload: TimelineSequenceCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    # Mark others inactive so newly created sequence becomes active
    db.query(TimelineSequence).filter(TimelineSequence.project_id == project_id).update({"is_active": False})
    seq = TimelineSequence(
        project_id=project_id,
        name=payload.name.strip() or "New Cut",
        fps=payload.fps or 24.0,
        target_duration_sec=max(30, payload.target_duration_sec or 600),
        overlap_mode=payload.overlap_mode if payload.overlap_mode in ("push", "ripple", "stack") else "push",
        snap_enabled=True,
        is_active=True,
    )
    db.add(seq)
    db.flush()

    if payload.duplicate_from_id:
        src_seq = db.query(TimelineSequence).filter(
            TimelineSequence.id == payload.duplicate_from_id,
            TimelineSequence.project_id == project_id,
        ).first()
        if src_seq:
            seq.fps = src_seq.fps
            seq.target_duration_sec = src_seq.target_duration_sec
            seq.overlap_mode = src_seq.overlap_mode
            src_tracks = (
                db.query(TimelineTrack)
                .filter(TimelineTrack.sequence_id == src_seq.id)
                .order_by(TimelineTrack.sort_order)
                .all()
            )
            track_id_map: dict[str, str] = {}
            for st in src_tracks:
                nt = TimelineTrack(
                    project_id=project_id,
                    sequence_id=seq.id,
                    key=st.key,
                    name=st.name,
                    track_type=st.track_type,
                    track_kind=st.track_kind,
                    color=st.color,
                    is_muted=st.is_muted,
                    is_solo=st.is_solo,
                    is_locked=st.is_locked,
                    is_hidden=st.is_hidden,
                    volume=st.volume,
                    sort_order=st.sort_order,
                )
                db.add(nt)
                db.flush()
                track_id_map[st.id] = nt.id

            src_els = db.query(TimelineElement).filter(TimelineElement.sequence_id == src_seq.id).all()
            for sel in src_els:
                new_tid = track_id_map.get(sel.track_id)
                if not new_tid:
                    continue
                db.add(
                    TimelineElement(
                        project_id=project_id,
                        sequence_id=seq.id,
                        track_id=new_tid,
                        title=sel.title,
                        element_type=sel.element_type,
                        start_ms=sel.start_ms,
                        end_ms=sel.end_ms,
                        source_in_ms=sel.source_in_ms,
                        source_out_ms=sel.source_out_ms,
                        color=sel.color,
                        notes=sel.notes,
                        scene_id=sel.scene_id,
                        shot_id=sel.shot_id,
                        audio_section_id=sel.audio_section_id,
                        audio_marker_id=sel.audio_marker_id,
                        linked_entity_type=sel.linked_entity_type,
                        linked_entity_id=sel.linked_entity_id,
                        source_snapshot_duration_ms=sel.source_snapshot_duration_ms,
                        opacity=sel.opacity,
                        gain=sel.gain,
                        locked=sel.locked,
                    )
                )

            src_mks = db.query(TimelineMarker).filter(TimelineMarker.sequence_id == src_seq.id).all()
            for mk in src_mks:
                db.add(
                    TimelineMarker(
                        project_id=project_id,
                        sequence_id=seq.id,
                        timestamp_ms=mk.timestamp_ms,
                        label=mk.label,
                        color=mk.color,
                        notes=mk.notes,
                    )
                )

    db.commit()
    ensure_default_sequence_and_tracks(db, project_id, seq.id)
    db.refresh(seq)
    return TimelineSequenceOut.model_validate(seq)


@router.patch("/timeline/sequences/{seq_id}", response_model=TimelineSequenceOut)
def update_timeline_sequence(seq_id: str, payload: TimelineSequenceUpdate, db: Session = Depends(get_db)):
    seq = db.query(TimelineSequence).filter(TimelineSequence.id == seq_id).first()
    if not seq:
        raise HTTPException(status_code=404, detail="Timeline sequence not found.")
    data = payload.model_dump(exclude_unset=True)
    if data.get("is_active") is True:
        db.query(TimelineSequence).filter(TimelineSequence.project_id == seq.project_id).update({"is_active": False})
    for k, v in data.items():
        setattr(seq, k, v)
    db.commit()
    db.refresh(seq)
    return TimelineSequenceOut.model_validate(seq)


@router.delete("/timeline/sequences/{seq_id}")
def delete_timeline_sequence(seq_id: str, db: Session = Depends(get_db)):
    seq = db.query(TimelineSequence).filter(TimelineSequence.id == seq_id).first()
    if not seq:
        raise HTTPException(status_code=404, detail="Timeline sequence not found.")
    total = db.query(TimelineSequence).filter(TimelineSequence.project_id == seq.project_id).count()
    if total <= 1:
        raise HTTPException(status_code=400, detail="Cannot delete the last remaining sequence on a project.")
    pid = seq.project_id
    db.delete(seq)
    db.commit()
    first = db.query(TimelineSequence).filter(TimelineSequence.project_id == pid).first()
    if first:
        first.is_active = True
        db.commit()
    return {"deleted": True}


@router.get("/timeline/{project_id}/sequences/{seq_id}")
def get_timeline_sequence_workspace(project_id: str, seq_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    seq, tracks = ensure_default_sequence_and_tracks(db, project_id, seq_id)
    return _serialize_sequence_workspace(db, project_id, seq, tracks)


@router.get("/timeline/{project_id}/sequences/{seq_id}/bin")
def get_timeline_studio_bin(project_id: str, seq_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    seq, _ = ensure_default_sequence_and_tracks(db, project_id, seq_id)
    return build_unplaced_studio_bin(db, project_id, seq.id)


@router.post("/timeline/{project_id}/sequences/{seq_id}/auto-assemble")
def auto_assemble_timeline(
    project_id: str,
    seq_id: str,
    payload: dict = Body(default={}),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    res = auto_assemble_rough_cut(
        db,
        project_id,
        seq_id,
        mode=str(payload.get("mode") or "append_unplaced"),
        include_scenes=bool(payload.get("include_scenes", True)),
        include_shots=bool(payload.get("include_shots", True)),
        include_storyboards=bool(payload.get("include_storyboards", True)),
        include_audio_locks=bool(payload.get("include_audio_locks", True)),
        clear_unlocked=bool(payload.get("clear_unlocked", False)),
    )
    return {
        "placed_count": res["placed_count"],
        "breakdown": res["breakdown"],
        "clips": [TimelineElementOut.model_validate(c) for c in res["clips"]],
    }


@router.patch("/timeline/{project_id}/sequences/{seq_id}/clips/batch")
def batch_mutate_timeline_clips(
    project_id: str,
    seq_id: str,
    payload: dict = Body(...),
    db: Session = Depends(get_db),
):
    get_project_or_404(db, project_id)
    clips = apply_batch_clip_mutations(
        db,
        project_id,
        seq_id,
        creates=payload.get("creates"),
        updates=payload.get("updates"),
        deletes=payload.get("deletes"),
        split_op=payload.get("split_op"),
        overlap_mode=payload.get("overlap_mode"),
    )
    return {"elements": [TimelineElementOut.model_validate(c) for c in clips]}


@router.post("/timeline/{project_id}/sequences/{seq_id}/markers", response_model=TimelineMarkerOut, status_code=201)
def create_timeline_marker(
    project_id: str, seq_id: str, payload: TimelineMarkerCreate, db: Session = Depends(get_db)
):
    get_project_or_404(db, project_id)
    seq, _ = ensure_default_sequence_and_tracks(db, project_id, seq_id)
    mk = TimelineMarker(
        project_id=project_id,
        sequence_id=seq.id,
        timestamp_ms=max(0, payload.timestamp_ms),
        label=payload.label.strip() or "Marker",
        color=payload.color or "#D1A75A",
        notes=payload.notes or "",
    )
    db.add(mk)
    db.commit()
    db.refresh(mk)
    return TimelineMarkerOut.model_validate(mk)


@router.delete("/timeline/markers/{marker_id}")
def delete_timeline_marker(marker_id: str, db: Session = Depends(get_db)):
    mk = db.query(TimelineMarker).filter(TimelineMarker.id == marker_id).first()
    if not mk:
        raise HTTPException(status_code=404, detail="Timeline marker not found.")
    db.delete(mk)
    db.commit()
    return {"deleted": True}


@router.get("/timeline/{project_id}/sequences/{seq_id}/export")
def export_timeline_sequence(
    project_id: str,
    seq_id: str,
    format: str = "fcpxml",
    download: bool = False,
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    seq, tracks = ensure_default_sequence_and_tracks(db, project_id, seq_id)
    elements = (
        db.query(TimelineElement)
        .filter(TimelineElement.project_id == project_id, TimelineElement.sequence_id == seq.id)
        .order_by(TimelineElement.start_ms)
        .all()
    )
    markers = (
        db.query(TimelineMarker)
        .filter(TimelineMarker.project_id == project_id, TimelineMarker.sequence_id == seq.id)
        .order_by(TimelineMarker.timestamp_ms)
        .all()
    )

    fmt = format.lower().strip()
    slug_name = re.sub(r"[^A-Za-z0-9_-]+", "_", seq.name).strip("_") or "rough_cut"

    if fmt == "edl":
        body = build_timeline_edl(seq, tracks, elements, markers)
        media = "text/plain; charset=utf-8"
        ext = "edl"
    elif fmt == "fcpxml":
        body = build_timeline_fcpxml(proj, seq, tracks, elements, markers)
        media = "application/xml; charset=utf-8"
        ext = "fcpxml"
    elif fmt == "csv":
        body = build_timeline_csv(tracks, elements, fps=seq.fps or 24.0)
        media = "text/csv; charset=utf-8"
        ext = "csv"
    elif fmt == "srt":
        body = build_timeline_srt(db, tracks, elements)
        media = "application/x-subrip; charset=utf-8"
        ext = "srt"
    elif fmt == "vtt":
        body = build_timeline_vtt(db, tracks, elements)
        media = "text/vtt; charset=utf-8"
        ext = "vtt"
    elif fmt == "json":
        payload = {
            "sequence": TimelineSequenceOut.model_validate(seq).model_dump(mode="json"),
            "tracks": [TimelineTrackOut.model_validate(t).model_dump(mode="json") for t in tracks],
            "elements": [TimelineElementOut.model_validate(e).model_dump(mode="json") for e in elements],
            "markers": [TimelineMarkerOut.model_validate(m).model_dump(mode="json") for m in markers],
        }
        body = json.dumps(payload, ensure_ascii=False, indent=2)
        media = "application/json; charset=utf-8"
        ext = "json"
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported timeline export format '{format}'.")

    headers = {}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{slug_name}.{ext}"'
    return Response(content=body.encode("utf-8"), media_type=media, headers=headers)


@router.post("/timeline/{project_id}/sequences/{seq_id}/save-drive")
async def save_timeline_to_drive(
    project_id: str,
    seq_id: str,
    format: str = "fcpxml",
    db: Session = Depends(get_db),
):
    proj = get_project_or_404(db, project_id)
    seq, tracks = ensure_default_sequence_and_tracks(db, project_id, seq_id)
    status = oauth_manager.get_public_status()
    if not status.get("connected"):
        return {
            "ok": False,
            "offline": True,
            "detail": "Google Workspace is disconnected — export locally via FCPXML/EDL/CSV.",
        }

    elements = db.query(TimelineElement).filter(TimelineElement.sequence_id == seq.id).order_by(TimelineElement.start_ms).all()
    markers = db.query(TimelineMarker).filter(TimelineMarker.sequence_id == seq.id).order_by(TimelineMarker.timestamp_ms).all()
    fmt = format.lower().strip()
    if fmt == "edl":
        text = build_timeline_edl(seq, tracks, elements, markers)
        mime, ext = "text/plain", "edl"
    elif fmt == "csv":
        text = build_timeline_csv(tracks, elements, fps=seq.fps or 24.0)
        mime, ext = "text/csv", "csv"
    else:
        text = build_timeline_fcpxml(proj, seq, tracks, elements, markers)
        mime, ext = "application/xml", "fcpxml"

    ws_summary = get_project_workspace_summary(db, project_id)
    folders = ws_summary.get("folders") or {}
    exports_folder = folders.get("exports") or folders.get("root") or {}
    parent_id = exports_folder.get("google_resource_id", "")

    res = await drive_service.upload_file(
        name=f"{proj.title} - {seq.name}.{ext}",
        content_bytes=text.encode("utf-8"),
        mime_type=mime,
        parent_id=parent_id,
        description="Mithramandali Studio Pre-Production Rough Cut Export",
    )
    return {
        "ok": bool(res.get("ok")),
        "offline": False,
        "data": res.get("data"),
        "error": res.get("error"),
    }


@router.post("/projects/{project_id}/timeline/tracks", response_model=TimelineTrackOut, status_code=201)
def create_timeline_track(project_id: str, payload: TimelineTrackCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    seq, tracks = ensure_default_sequence_and_tracks(db, project_id, payload.sequence_id)
    kind = payload.track_kind or infer_track_kind(payload.track_type, payload.name)
    key = re.sub(r"[^a-z0-9]+", "_", payload.name.lower()).strip("_") or kind
    tr = TimelineTrack(
        project_id=project_id,
        sequence_id=seq.id,
        key=key,
        name=payload.name.strip(),
        track_type=payload.track_type,
        track_kind=kind,
        color=payload.color,
        sort_order=len(tracks),
    )
    db.add(tr)
    db.commit()
    db.refresh(tr)
    return TimelineTrackOut.model_validate(tr)


@router.patch("/timeline/tracks/{track_id}", response_model=TimelineTrackOut)
def toggle_timeline_track(track_id: str, payload: dict, db: Session = Depends(get_db)):
    tr = db.query(TimelineTrack).filter(TimelineTrack.id == track_id).first()
    if not tr:
        raise HTTPException(status_code=404, detail="Timeline track not found.")
    for k in ("name", "is_locked", "is_muted", "is_solo", "is_hidden", "volume", "color", "track_kind"):
        if k in payload:
            setattr(tr, k, payload[k])
    db.commit()
    db.refresh(tr)
    return TimelineTrackOut.model_validate(tr)


@router.delete("/timeline/tracks/{track_id}")
def delete_timeline_track(track_id: str, db: Session = Depends(get_db)):
    tr = db.query(TimelineTrack).filter(TimelineTrack.id == track_id).first()
    if not tr:
        raise HTTPException(status_code=404, detail="Timeline track not found.")
    db.delete(tr)
    db.commit()
    return {"deleted": True}


@router.post("/projects/{project_id}/timeline/elements", response_model=TimelineElementOut, status_code=201)
def create_timeline_element(project_id: str, payload: TimelineElementCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    tr = db.query(TimelineTrack).filter(TimelineTrack.id == payload.track_id, TimelineTrack.project_id == project_id).first()
    if not tr:
        raise HTTPException(status_code=404, detail="Timeline track not found.")
    if tr.is_locked:
        raise HTTPException(status_code=409, detail="Timeline track is locked.")
    if payload.end_ms <= payload.start_ms:
        raise HTTPException(status_code=400, detail="End time must be greater than start time.")
    clash = _check_track_overlap(db, payload.track_id, payload.start_ms, payload.end_ms)
    if clash:
        raise HTTPException(
            status_code=409,
            detail=f"Overlap prevented: '{clash.title}' already occupies this time range on '{tr.name}'.",
        )
    data = payload.model_dump()
    if not data.get("sequence_id"):
        data["sequence_id"] = tr.sequence_id
    if not data.get("source_out_ms"):
        data["source_out_ms"] = data["end_ms"] - data["start_ms"]
    el = TimelineElement(project_id=project_id, **data)
    db.add(el)
    db.commit()
    db.refresh(el)
    return TimelineElementOut.model_validate(el)


@router.patch("/timeline/elements/{element_id}", response_model=TimelineElementOut)
def update_timeline_element(element_id: str, payload: TimelineElementUpdate, db: Session = Depends(get_db)):
    el = db.query(TimelineElement).filter(TimelineElement.id == element_id).first()
    if not el:
        raise HTTPException(status_code=404, detail="Timeline element not found.")
    target_track_id = payload.track_id or el.track_id
    tr = db.query(TimelineTrack).filter(TimelineTrack.id == target_track_id).first()
    if tr and tr.is_locked:
        raise HTTPException(status_code=409, detail="Target timeline track is locked.")
    if el.locked and any(k in payload.model_dump(exclude_unset=True) for k in ("start_ms", "end_ms", "track_id")):
        raise HTTPException(status_code=409, detail="Clip is locked.")
    new_start = payload.start_ms if payload.start_ms is not None else el.start_ms
    new_end = payload.end_ms if payload.end_ms is not None else el.end_ms
    if new_end <= new_start:
        raise HTTPException(status_code=400, detail="End time must be greater than start time.")
    if not payload.allow_overlap:
        clash = _check_track_overlap(db, target_track_id, new_start, new_end, exclude_id=el.id)
        if clash:
            raise HTTPException(
                status_code=409,
                detail=f"Overlap prevented with '{clash.title}' ({clash.start_ms}ms - {clash.end_ms}ms).",
            )
    data = payload.model_dump(exclude_unset=True, exclude={"allow_overlap"})
    for k, v in data.items():
        setattr(el, k, v)
    db.commit()
    db.refresh(el)
    return TimelineElementOut.model_validate(el)


@router.delete("/timeline/elements/{element_id}")
def delete_timeline_element(element_id: str, db: Session = Depends(get_db)):
    el = db.query(TimelineElement).filter(TimelineElement.id == element_id).first()
    if not el:
        raise HTTPException(status_code=404, detail="Timeline element not found.")
    db.delete(el)
    db.commit()
    return {"deleted": True}
