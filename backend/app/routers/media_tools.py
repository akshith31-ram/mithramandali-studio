from __future__ import annotations

import base64
import datetime as dt
import importlib.util
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

import app.config as app_cfg
from app.database import get_db
from app.models.audio_timeline import AudioTrack
from app.models.project import Project
from app.models.visual_prod import StoryboardPanel
from app.services.capabilities import find_piper_binary, find_piper_voices

router = APIRouter(prefix="/api/media", tags=["media-tools"])


class ExportAnimaticRequest(BaseModel):
    project_id: str
    aspect_ratio: str = "16:9"  # "16:9" | "9:16"
    audio_track_id: str | None = None


class TtsRequest(BaseModel):
    text: str
    voice: str = "en"  # "en" | "te"
    project_id: str | None = None
    model_path: str | None = None


def _has_module(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def _format_hms_ms(seconds: float) -> str:
    safe = max(0.0, float(seconds))
    hrs = int(safe // 3600)
    mins = int((safe % 3600) // 60)
    secs = int(safe % 60)
    ms = int(round((safe - int(safe)) * 1000))
    if ms >= 1000:
        ms = 999
    return f"{hrs:02d}:{mins:02d}:{secs:02d}.{ms:03d}"


def _format_srt_ts(seconds: float) -> str:
    return _format_hms_ms(seconds).replace(".", ",")


def _resolve_project_dir(slug: str) -> Path:
    root = app_cfg.PROJECTS_DIR.resolve()
    proj_dir = (root / slug).resolve()
    if not str(proj_dir).startswith(str(root)):
        raise HTTPException(status_code=400, detail="Invalid project path.")
    proj_dir.mkdir(parents=True, exist_ok=True)
    return proj_dir


@router.get("/capabilities")
def get_media_capabilities() -> dict[str, Any]:
    ffmpeg_path = shutil.which("ffmpeg")
    return {
        "ffmpeg": bool(ffmpeg_path),
        "ffmpeg_path": ffmpeg_path or None,
        "scenedetect": _has_module("scenedetect"),
        "faster_whisper": _has_module("faster_whisper"),
    }


@router.post("/export-animatic")
def export_animatic(payload: ExportAnimaticRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return {
            "ok": False,
            "available": False,
            "message": (
                "ffmpeg.exe not found on PATH. Install it locally (e.g. `winget install Gyan.FFmpeg`) "
                "or place ffmpeg.exe inside C:\\Apps\\MithramandaliStudio\\bin and restart the app."
            ),
        }

    project = db.query(Project).filter(Project.id == payload.project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")

    panels = (
        db.query(StoryboardPanel)
        .filter(StoryboardPanel.project_id == project.id)
        .order_by(StoryboardPanel.sort_order.asc(), StoryboardPanel.panel_number.asc())
        .all()
    )
    if not panels:
        return {"ok": False, "available": True, "message": "No storyboard panels found to export."}

    proj_dir = _resolve_project_dir(project.slug)
    exports_dir = proj_dir / "exports"
    exports_dir.mkdir(parents=True, exist_ok=True)

    is_vertical = payload.aspect_ratio.strip() == "9:16"
    target_w, target_h = (720, 1280) if is_vertical else (1280, 720)
    stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
    out_name = f"animatic_{'9x16' if is_vertical else '16x9'}_{stamp}.mp4"
    out_path = exports_dir / out_name

    # Resolve optional audio track (strictly read-only query)
    audio_path: Path | None = None
    if payload.audio_track_id:
        track = (
            db.query(AudioTrack)
            .filter(AudioTrack.id == payload.audio_track_id, AudioTrack.project_id == project.id)
            .first()
        )
        if track and track.file_path:
            cand = (proj_dir / track.file_path).resolve()
            if cand.exists() and str(cand).startswith(str(proj_dir)):
                audio_path = cand

    tmp_dir = Path(tempfile.mkdtemp(prefix="mm_animatic_"))
    try:
        concat_lines: list[str] = []
        last_img: Path | None = None
        rendered_count = 0

        for idx, p in enumerate(panels):
            src_img: Path | None = None
            for rel in (p.artwork_path, p.image_path):
                if rel:
                    cand = (proj_dir / rel).resolve()
                    if cand.exists() and str(cand).startswith(str(proj_dir)):
                        src_img = cand
                        break

            if src_img is None and p.sketch_data_url and p.sketch_data_url.startswith("data:image/"):
                try:
                    header, b64 = p.sketch_data_url.split(",", 1)
                    ext = ".png" if "png" in header else ".jpg"
                    tmp_img = tmp_dir / f"panel_{idx:03d}{ext}"
                    tmp_img.write_bytes(base64.b64decode(b64))
                    src_img = tmp_img
                except Exception:
                    src_img = None

            if src_img is None:
                # Generate a clean slate placeholder frame using ffmpeg lavfi
                placeholder = tmp_dir / f"slate_{idx:03d}.png"
                cmd_ph = [
                    ffmpeg_bin,
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    f"color=c=0x111216:s={target_w}x{target_h}:d=1",
                    "-frames:v",
                    "1",
                    str(placeholder),
                ]
                subprocess.run(cmd_ph, capture_output=True, check=False)
                if placeholder.exists():
                    src_img = placeholder

            if src_img is None:
                continue

            dur = max(0.5, float(p.duration_sec or 3.0))
            escaped = str(src_img).replace("'", "'\\''")
            concat_lines.append(f"file '{escaped}'")
            concat_lines.append(f"duration {dur:.3f}")
            last_img = src_img
            rendered_count += 1

        if rendered_count == 0 or last_img is None:
            return {"ok": False, "available": True, "message": "No panel images could be prepared."}

        # FFmpeg concat demuxer requires repeating the final file entry
        escaped_last = str(last_img).replace("'", "'\\''")
        concat_lines.append(f"file '{escaped_last}'")

        manifest = tmp_dir / "concat.txt"
        manifest.write_text("\n".join(concat_lines), encoding="utf-8")

        vf = (
            f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
            f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:color=0x0A0B0E,format=yuv420p"
        )
        cmd = [ffmpeg_bin, "-y", "-f", "concat", "-safe", "0", "-i", str(manifest)]
        if audio_path is not None:
            cmd += ["-i", str(audio_path), "-shortest", "-c:a", "aac", "-b:a", "192k"]
        cmd += ["-vf", vf, "-r", "24", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-movflags", "+faststart", str(out_path)]

        res = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if res.returncode != 0 or not out_path.exists():
            return {
                "ok": False,
                "available": True,
                "message": f"ffmpeg failed to export animatic: {(res.stderr or '').strip()[-400:]}",
            }

        rel_out = f"exports/{out_name}"
        return {
            "ok": True,
            "available": True,
            "filename": out_name,
            "rel_path": rel_out,
            "url": f"/api/media/{project.slug}/{rel_out}",
            "panels_count": rendered_count,
            "aspect_ratio": "9:16" if is_vertical else "16:9",
            "size_bytes": out_path.stat().st_size,
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.post("/detect-scenes")
async def detect_scenes(
    project_id: str = Form(...),
    threshold: float = Form(27.0),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    if not _has_module("scenedetect"):
        return JSONResponse(
            status_code=501,
            content={
                "code": "FEATURE_UNAVAILABLE",
                "feature": "scenedetect",
                "hint": "pip install scenedetect[opencv]",
            },
        )

    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")

    proj_dir = _resolve_project_dir(project.slug)
    ref_cuts_dir = proj_dir / "assets" / "ref_cuts"
    ref_cuts_dir.mkdir(parents=True, exist_ok=True)

    stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
    tmp_dir = Path(tempfile.mkdtemp(prefix="mm_scenedetect_"))
    try:
        suffix = Path(file.filename or "ref.mp4").suffix or ".mp4"
        tmp_vid = tmp_dir / f"input{suffix}"
        tmp_vid.write_bytes(await file.read())

        from scenedetect import ContentDetector, detect, save_images  # type: ignore
        from scenedetect.scene_manager import open_video  # type: ignore

        scene_list = detect(str(tmp_vid), ContentDetector(threshold=threshold))
        cuts: list[dict[str, Any]] = []
        frames: list[dict[str, Any]] = []
        durations_ms: list[int] = []

        video = open_video(str(tmp_vid))
        batch_dir = ref_cuts_dir / f"ref_{stamp}"
        batch_dir.mkdir(parents=True, exist_ok=True)
        try:
            saved = save_images(
                scene_list,
                video,
                num_images=1,
                output_dir=str(batch_dir),
                image_name_template="cut_$SCENE_NUMBER",
            )
        except Exception:
            saved = {}

        for i, (start_tc, end_tc) in enumerate(scene_list, start=1):
            s_sec = start_tc.get_seconds()
            e_sec = end_tc.get_seconds()
            dur_ms = max(0, int(round((e_sec - s_sec) * 1000)))
            durations_ms.append(dur_ms)
            thumb_rel = None
            thumb_url = None
            imgs = saved.get(i - 1) if isinstance(saved, dict) else None
            if imgs:
                thumb_name = Path(imgs[0]).name
                thumb_rel = f"assets/ref_cuts/ref_{stamp}/{thumb_name}"
                thumb_url = f"/media/{project.slug}/{thumb_rel}"
                frames.append(
                    {
                        "index": i,
                        "rel_path": thumb_rel,
                        "url": thumb_url,
                    }
                )
            cuts.append(
                {
                    "index": i,
                    "start": _format_hms_ms(s_sec),
                    "end": _format_hms_ms(e_sec),
                    "start_ms": int(round(s_sec * 1000)),
                    "end_ms": int(round(e_sec * 1000)),
                    "duration_sec": round(dur_ms / 1000.0, 2),
                    "duration_ms": dur_ms,
                    "thumbnail_rel_path": thumb_rel,
                    "thumbnail_url": thumb_url,
                }
            )

        avg_shot_ms = int(round(sum(durations_ms) / len(durations_ms))) if durations_ms else 0
        return {
            "ok": True,
            "available": True,
            "cut_count": len(cuts),
            "avg_shot_ms": avg_shot_ms,
            "avg_shot_length_sec": round(avg_shot_ms / 1000.0, 2),
            "cuts": cuts,
            "frames": frames,
            "output_dir": str(batch_dir),
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.post("/transcribe")
async def transcribe_audio(
    file: UploadFile = File(...),
    project_id: str | None = Form(None),
    model_size: str = Form("small"),
    language: str | None = Form(None),
    db: Session = Depends(get_db),
):
    if not _has_module("faster_whisper"):
        return JSONResponse(
            status_code=501,
            content={
                "code": "FEATURE_UNAVAILABLE",
                "feature": "whisper",
                "hint": "pip install faster-whisper (requires CUDA 12 + cuDNN 9 for GPU)",
            },
        )

    tmp_dir = Path(tempfile.mkdtemp(prefix="mm_whisper_"))
    try:
        suffix = Path(file.filename or "audio.webm").suffix or ".webm"
        tmp_audio = tmp_dir / f"input{suffix}"
        tmp_audio.write_bytes(await file.read())

        from faster_whisper import WhisperModel  # type: ignore

        local_model_dir = app_cfg.DATA_ROOT / "models" / "whisper" / model_size
        model_ref = str(local_model_dir) if local_model_dir.exists() else model_size

        # Auto-select CUDA (RTX 5050) with clean CPU fallback — strictly local_files_only=True
        model = None
        used_device = "cpu"
        try:
            model = WhisperModel(
                model_ref,
                device="cuda",
                compute_type="float16",
                local_files_only=True,
            )
            used_device = "cuda"
        except Exception:
            try:
                model = WhisperModel(
                    model_ref,
                    device="cpu",
                    compute_type="int8",
                    local_files_only=True,
                )
                used_device = "cpu"
            except Exception as exc:
                return JSONResponse(
                    status_code=501,
                    content={
                        "code": "FEATURE_UNAVAILABLE",
                        "feature": "whisper",
                        "hint": f"No local Whisper model cached for '{model_size}' (offline mode): {exc}",
                    },
                )

        kwargs: dict[str, Any] = {"beam_size": 5}
        if language:
            kwargs["language"] = language
        segments_iter, info = model.transcribe(str(tmp_audio), **kwargs)

        text_parts: list[str] = []
        srt_blocks: list[str] = []
        segments_out: list[dict[str, Any]] = []

        for idx, seg in enumerate(segments_iter, start=1):
            clean = (seg.text or "").strip()
            if not clean:
                continue
            text_parts.append(clean)
            srt_blocks.append(f"{idx}\n{_format_srt_ts(seg.start)} --> {_format_srt_ts(seg.end)}\n{clean}\n")
            segments_out.append(
                {
                    "index": idx,
                    "start": round(seg.start, 2),
                    "end": round(seg.end, 2),
                    "text": clean,
                }
            )

        srt_content = "\n".join(srt_blocks)
        saved_srt_url: str | None = None
        if project_id and srt_content:
            project = db.query(Project).filter(Project.id == project_id).first()
            if project:
                proj_dir = _resolve_project_dir(project.slug)
                exports_dir = proj_dir / "exports"
                exports_dir.mkdir(parents=True, exist_ok=True)
                stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
                srt_name = f"transcript_{stamp}.srt"
                (exports_dir / srt_name).write_text(srt_content, encoding="utf-8")
                saved_srt_url = f"/media/{project.slug}/exports/{srt_name}"

        return {
            "ok": True,
            "available": True,
            "device": used_device,
            "detected_language": getattr(info, "language", None),
            "text": " ".join(text_parts),
            "srt": srt_content,
            "srt_url": saved_srt_url,
            "segments": segments_out,
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.post("/tts")
def synthesize_scratch_tts(payload: TtsRequest, db: Session = Depends(get_db)):
    """Offline scratch narrator TTS using local Piper binary/module + local .onnx voice model (EN / TE)."""
    text = (payload.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is required for TTS synthesis.")

    piper_bin = find_piper_binary()
    has_piper_mod = _has_module("piper")
    voices = find_piper_voices()

    selected_model: Path | None = None
    if payload.model_path:
        cand = Path(payload.model_path)
        if cand.exists() and cand.suffix.lower() == ".onnx":
            selected_model = cand
    if selected_model is None and voices:
        want_te = (payload.voice or "en").lower().startswith("te")
        for v in voices:
            name_low = Path(v).name.lower()
            if want_te and ("te_" in name_low or "telugu" in name_low):
                selected_model = Path(v)
                break
            if not want_te and ("en_" in name_low or "english" in name_low):
                selected_model = Path(v)
                break
        if selected_model is None:
            selected_model = Path(voices[0])

    if (not piper_bin and not has_piper_mod) or selected_model is None:
        return JSONResponse(
            status_code=501,
            content={
                "code": "FEATURE_UNAVAILABLE",
                "feature": "tts",
                "hint": "Install Piper + local .onnx voice model",
            },
        )

    out_path: Path
    if payload.project_id:
        project = db.query(Project).filter(Project.id == payload.project_id).first()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found.")
        proj_dir = _resolve_project_dir(project.slug)
        exports_dir = proj_dir / "exports"
        exports_dir.mkdir(parents=True, exist_ok=True)
        stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
        out_name = f"scratch_vo_{stamp}.wav"
        out_path = exports_dir / out_name
        media_url = f"/media/{project.slug}/exports/{out_name}"
    else:
        tmp_dir = Path(tempfile.mkdtemp(prefix="mm_piper_"))
        out_path = tmp_dir / "scratch_vo.wav"
        media_url = None

    if piper_bin:
        res = subprocess.run(
            [piper_bin, "--model", str(selected_model), "--output_file", str(out_path)],
            input=text,
            text=True,
            capture_output=True,
            check=False,
        )
        if res.returncode != 0 or not out_path.exists():
            raise HTTPException(
                status_code=500,
                detail=f"Piper synthesis failed: {(res.stderr or '').strip()[-300:]}",
            )
    else:
        import wave

        from piper.voice import PiperVoice  # type: ignore

        voice = PiperVoice.load(str(selected_model))
        with wave.open(str(out_path), "wb") as wf:
            voice.synthesize(text, wf)

    if media_url:
        return {
            "ok": True,
            "voice_model": selected_model.name,
            "url": media_url,
            "output_path": str(out_path),
        }
    return FileResponse(out_path, media_type="audio/wav", filename="scratch_vo.wav")
