from __future__ import annotations

import csv
import io
import json
import math
from pathlib import Path
import re
import shutil
import struct
import subprocess
from typing import Any, Optional
import wave


def get_audio_capabilities() -> dict[str, bool]:
    ffmpeg_ok = bool(shutil.which("ffmpeg"))
    ffprobe_ok = bool(shutil.which("ffprobe"))

    try:
        import librosa  # type: ignore  # noqa: F401
        librosa_ok = True
    except ImportError:
        librosa_ok = False

    try:
        import faster_whisper  # type: ignore  # noqa: F401
        whisper_ok = True
    except ImportError:
        whisper_ok = False

    return {
        "ffmpeg": ffmpeg_ok,
        "ffprobe": ffprobe_ok,
        "librosa": librosa_ok,
        "faster_whisper": whisper_ok,
    }


def _peaks_from_pcm16(raw_pcm: bytes, channels: int = 1, num_peaks: int = 400) -> list[float]:
    if not raw_pcm:
        return []
    sample_count = len(raw_pcm) // 2
    if sample_count <= 0:
        return []
    ch = max(1, channels)
    frame_count = sample_count // ch
    if frame_count <= 0:
        return []
    step = max(1, frame_count // num_peaks)
    peaks: list[float] = []
    # Unpack efficiently using stride
    total_bytes = frame_count * ch * 2
    view = memoryview(raw_pcm)[:total_bytes]
    # Sample at most ~12 points per bucket to stay ultra-fast even on 1h WAVs
    inner_stride = max(1, step // 12)
    for start_frame in range(0, frame_count, step):
        end_frame = min(frame_count, start_frame + step)
        peak_val = 0
        for f in range(start_frame, end_frame, inner_stride):
            byte_idx = f * ch * 2
            val = struct.unpack_from("<h", view, byte_idx)[0]
            abs_v = -val if val < 0 else val
            if abs_v > peak_val:
                peak_val = abs_v
        peaks.append(round(min(1.0, peak_val / 32768.0), 4))
    return peaks[:num_peaks]


def _probe_wav_stdlib(abs_path: Path, num_peaks: int = 400) -> dict[str, Any] | None:
    try:
        with wave.open(str(abs_path), "rb") as wf:
            ch = wf.getnchannels()
            sw = wf.getsampwidth()
            sr = wf.getframerate()
            n_frames = wf.getnframes()
            dur_sec = round(n_frames / float(sr), 4) if sr > 0 else 0.0
            peaks: list[float] = []
            if sw == 2 and n_frames > 0:
                raw = wf.readframes(min(n_frames, sr * 180))  # cap memory to 3 min PCM directly
                peaks = _peaks_from_pcm16(raw, channels=ch, num_peaks=num_peaks)
            return {
                "duration_sec": dur_sec,
                "duration_ms": int(round(dur_sec * 1000)),
                "sample_rate": sr,
                "channels": ch,
                "codec": f"pcm_s{sw * 8}le",
                "peaks": peaks,
            }
    except Exception:
        return None


def probe_and_extract_peaks(abs_path: Path, num_peaks: int = 400) -> dict[str, Any]:
    """Extracts metadata + normalized waveform peaks using stdlib WAV or ffprobe/ffmpeg."""
    info: dict[str, Any] = {
        "duration_sec": 0.0,
        "duration_ms": 0,
        "sample_rate": 0,
        "channels": 0,
        "codec": "",
        "peaks": [],
    }

    if abs_path.suffix.lower() == ".wav":
        wav_info = _probe_wav_stdlib(abs_path, num_peaks=num_peaks)
        if wav_info:
            info.update(wav_info)

    ffprobe_bin = shutil.which("ffprobe")
    if ffprobe_bin and (info["duration_ms"] == 0 or not info["codec"]):
        try:
            res = subprocess.run(
                [
                    ffprobe_bin,
                    "-v",
                    "quiet",
                    "-print_format",
                    "json",
                    "-show_format",
                    "-show_streams",
                    str(abs_path),
                ],
                capture_output=True,
                text=True,
                timeout=20,
                shell=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                parsed = json.loads(res.stdout)
                fmt = parsed.get("format") or {}
                streams = parsed.get("streams") or []
                a_stream = next((s for s in streams if s.get("codec_type") == "audio"), streams[0] if streams else {})
                dur = float(fmt.get("duration") or a_stream.get("duration") or 0.0)
                if dur > 0:
                    info["duration_sec"] = round(dur, 4)
                    info["duration_ms"] = int(round(dur * 1000))
                if a_stream.get("sample_rate"):
                    info["sample_rate"] = int(a_stream["sample_rate"])
                if a_stream.get("channels"):
                    info["channels"] = int(a_stream["channels"])
                if a_stream.get("codec_name"):
                    info["codec"] = str(a_stream["codec_name"])
        except Exception:
            pass

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin and not info["peaks"]:
        try:
            res = subprocess.run(
                [
                    ffmpeg_bin,
                    "-v",
                    "error",
                    "-i",
                    str(abs_path),
                    "-ac",
                    "1",
                    "-ar",
                    "8000",
                    "-f",
                    "s16le",
                    "-",
                ],
                capture_output=True,
                timeout=30,
                shell=False,
            )
            if res.returncode == 0 and res.stdout:
                info["peaks"] = _peaks_from_pcm16(res.stdout, channels=1, num_peaks=num_peaks)
                if info["duration_ms"] == 0:
                    est_dur = len(res.stdout) / 2.0 / 8000.0
                    info["duration_sec"] = round(est_dur, 4)
                    info["duration_ms"] = int(round(est_dur * 1000))
        except Exception:
            pass

    return info


def analyze_loudness_and_silences(
    abs_path: Path,
    *,
    silence_db: float = -35.0,
    min_silence_sec: float = 0.45,
) -> dict[str, Any]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return {
            "ok": False,
            "available": False,
            "lufs_integrated": None,
            "true_peak_db": None,
            "silences": [],
            "hint": "ffmpeg not found on PATH — upload still plays via WaveSurfer.",
        }

    lufs: Optional[float] = None
    true_peak: Optional[float] = None
    silences: list[dict[str, float]] = []

    # 1. EBU R128 loudness + true peak
    try:
        res_l = subprocess.run(
            [
                ffmpeg_bin,
                "-hide_banner",
                "-nostats",
                "-i",
                str(abs_path),
                "-af",
                "ebur128=peak=true",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            timeout=45,
            shell=False,
        )
        stderr_txt = res_l.stderr or ""
        # Match summary Integrated loudness: I: -14.2 LUFS
        m_i = re.findall(r"\bI:\s*(-?\d+(?:\.\d+)?)\s*LUFS", stderr_txt)
        if m_i:
            lufs = float(m_i[-1])
        m_p = re.findall(r"\bPeak:\s*(-?\d+(?:\.\d+)?)\s*dBFS", stderr_txt)
        if m_p:
            true_peak = float(m_p[-1])
    except Exception:
        pass

    # 2. Silence detection
    try:
        res_s = subprocess.run(
            [
                ffmpeg_bin,
                "-hide_banner",
                "-i",
                str(abs_path),
                "-af",
                f"silencedetect=noise={silence_db}dB:d={min_silence_sec}",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            timeout=45,
            shell=False,
        )
        s_txt = res_s.stderr or ""
        cur_start: Optional[float] = None
        for ln in s_txt.splitlines():
            ms = re.search(r"silence_start:\s*([0-9.]+)", ln)
            if ms:
                cur_start = float(ms.group(1))
                continue
            me = re.search(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)", ln)
            if me:
                end_s = float(me.group(1))
                dur_s = float(me.group(2))
                start_s = cur_start if cur_start is not None else max(0.0, round(end_s - dur_s, 3))
                silences.append(
                    {"start_sec": round(start_s, 3), "end_sec": round(end_s, 3), "duration_sec": round(dur_s, 3)}
                )
                cur_start = None
    except Exception:
        pass

    return {
        "ok": True,
        "available": True,
        "lufs_integrated": lufs,
        "true_peak_db": true_peak,
        "clipping_warning": bool(true_peak is not None and true_peak >= -0.3),
        "silences": silences,
        "hint": (
            f"Loudness: {lufs:.1f} LUFS (streaming target ~ -14 LUFS)"
            if lufs is not None
            else "Analyzed via ffmpeg."
        ),
    }


def analyze_beats_librosa(abs_path: Path) -> dict[str, Any]:
    try:
        import librosa  # type: ignore
    except ImportError:
        return {
            "ok": False,
            "available": False,
            "bpm": None,
            "beats": [],
            "onsets": [],
            "hint": "librosa is not installed — use the manual Tap Tempo button or install librosa optionally.",
        }

    try:
        y, sr = librosa.load(str(abs_path), sr=22050, mono=True)
        tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr)
        beat_times = [round(float(t), 3) for t in librosa.frames_to_time(beat_frames, sr=sr)]
        onset_frames = librosa.onset.onset_detect(y=y, sr=sr)
        onset_times = [round(float(t), 3) for t in librosa.frames_to_time(onset_frames, sr=sr)]
        bpm_val = float(tempo[0]) if hasattr(tempo, "__len__") else float(tempo)
        return {
            "ok": True,
            "available": True,
            "bpm": round(bpm_val, 1),
            "beats": beat_times[:800],
            "onsets": onset_times[:800],
            "hint": f"Detected {round(bpm_val, 1)} BPM ({len(beat_times)} beats, {len(onset_times)} hits).",
        }
    except Exception as exc:
        return {
            "ok": False,
            "available": True,
            "bpm": None,
            "beats": [],
            "onsets": [],
            "hint": f"Beat detection failed: {exc}",
        }


def analyze_transcript_whisper(abs_path: Path, language: str = "auto") -> dict[str, Any]:
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError:
        return {
            "ok": False,
            "available": False,
            "segments": [],
            "hint": "faster-whisper is not installed — install optionally for offline speech transcription.",
        }

    try:
        model = WhisperModel("base", device="cpu", compute_type="int8")
        lang_arg = None if language in ("", "auto") else language
        segs, _info = model.transcribe(str(abs_path), language=lang_arg)
        out = [
            {
                "start_sec": round(float(s.start), 3),
                "end_sec": round(float(s.end), 3),
                "text": (s.text or "").strip(),
            }
            for s in segs
            if (s.text or "").strip()
        ]
        return {
            "ok": True,
            "available": True,
            "segments": out,
            "hint": f"Transcribed {len(out)} dialogue segments locally.",
        }
    except Exception as exc:
        return {
            "ok": False,
            "available": True,
            "segments": [],
            "hint": f"Transcription failed: {exc}",
        }


# ── Timecode & NLE / Subtitle Exporters ───────────────────────────────────

def format_smpte(seconds: float, fps: float = 24.0) -> str:
    safe = max(0.0, float(seconds or 0.0))
    nom = round(fps) if fps > 0 else 24
    total_frames = int(round(safe * (fps if fps > 0 else 24.0)))
    ff = total_frames % max(1, nom)
    total_sec = total_frames // max(1, nom)
    ss = total_sec % 60
    mm = (total_sec // 60) % 60
    hh = total_sec // 3600
    return f"{hh:02d}:{mm:02d}:{ss:02d}:{ff:02d}"


def format_srt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(float(seconds or 0.0) * 1000)))
    ms = ms_total % 1000
    s_total = ms_total // 1000
    ss = s_total % 60
    mm = (s_total // 60) % 60
    hh = s_total // 3600
    return f"{hh:02d}:{mm:02d}:{ss:02d},{ms:03d}"


def format_vtt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(float(seconds or 0.0) * 1000)))
    ms = ms_total % 1000
    s_total = ms_total // 1000
    ss = s_total % 60
    mm = (s_total // 60) % 60
    hh = s_total // 3600
    return f"{hh:02d}:{mm:02d}:{ss:02d}.{ms:03d}"


def _collect_export_rows(markers: list[Any], sections: list[Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for m in markers:
        start_s = (m.timestamp_ms or 0) / 1000.0
        end_s = ((m.end_ms if m.end_ms is not None else m.timestamp_ms) or 0) / 1000.0
        rows.append(
            {
                "start_sec": start_s,
                "end_sec": max(start_s, end_s),
                "kind": getattr(m, "kind", "marker") or "marker",
                "category": m.category,
                "label": m.title,
                "notes": m.notes or m.description or "",
                "color": m.color or "#D1A75A",
            }
        )
    for sec in sections:
        start_s = (sec.start_ms or 0) / 1000.0
        end_s = max(start_s, (sec.end_ms or sec.start_ms or 0) / 1000.0)
        rows.append(
            {
                "start_sec": start_s,
                "end_sec": end_s,
                "kind": "section",
                "category": "Section",
                "label": sec.title,
                "notes": sec.description or "",
                "color": sec.color or "#8F171B",
            }
        )
    rows.sort(key=lambda r: (r["start_sec"], r["kind"]))
    return rows


def build_markers_csv(track_title: str, markers: list[Any], sections: list[Any], fps: float = 24.0) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        ["Timecode In", "Timecode Out", "Duration", "Kind", "Category", "Label", "Notes", "Color"]
    )
    for r in _collect_export_rows(markers, sections):
        dur = max(0.0, r["end_sec"] - r["start_sec"])
        writer.writerow(
            [
                format_smpte(r["start_sec"], fps),
                format_smpte(r["end_sec"], fps),
                f"{dur:.2f}s",
                r["kind"],
                r["category"],
                r["label"],
                r["notes"],
                r["color"],
            ]
        )
    return buf.getvalue()


def build_cmx_3600_edl(track_title: str, markers: list[Any], sections: list[Any], fps: float = 24.0) -> str:
    clean_title = re.sub(r"[^A-Za-z0-9 _-]+", "", track_title).strip().upper()[:48] or "MITHRAMANDALI_AUDIO"
    fcm = "DROP FRAME" if math.isclose(fps, 29.97, abs_tol=0.05) else "NON-DROP FRAME"
    lines = [f"TITLE: {clean_title}", f"FCM: {fcm}", ""]
    rows = _collect_export_rows(markers, sections)
    if not rows:
        lines.append(f"001  AX       AA/V  C        00:00:00:00 00:00:01:00 00:00:00:00 00:00:01:00")
        lines.append(f"* FROM CLIP NAME: {clean_title}")
        return "\n".join(lines) + "\n"

    for idx, r in enumerate(rows, start=1):
        rec_in = format_smpte(r["start_sec"], fps)
        rec_out_sec = r["end_sec"] if r["end_sec"] > r["start_sec"] else r["start_sec"] + (1.0 / max(1.0, fps))
        rec_out = format_smpte(rec_out_sec, fps)
        lines.append(f"{idx:03d}  AX       A     C        {rec_in} {rec_out} {rec_in} {rec_out}")
        lines.append(f"* FROM CLIP NAME: {r['label']} | C:ResolveColorGold | M:{r['label']} | D:1")
        if r["notes"]:
            lines.append(f"* COMMENT: {r['notes']}")
        lines.append("")
    return "\n".join(lines)


def build_audacity_labels(markers: list[Any], sections: list[Any]) -> str:
    lines = []
    for r in _collect_export_rows(markers, sections):
        lines.append(f"{r['start_sec']:.3f}\t{r['end_sec']:.3f}\t[{r['category']}] {r['label']}")
    return "\n".join(lines) + ("\n" if lines else "")


def _collect_subtitle_cues(track: Any, locks: list[Any], markers: list[Any]) -> list[tuple[float, float, str]]:
    cues: list[tuple[float, float, str]] = []
    if locks:
        for lk in sorted(locks, key=lambda x: x.start_sec):
            end_s = lk.end_sec if lk.end_sec > lk.start_sec else lk.start_sec + 2.0
            speaker = f"{lk.character_name}: " if lk.character_name else ""
            cues.append((lk.start_sec, end_s, f"{speaker}{lk.line_text}".strip()))
        return cues

    # Fallback to transcript segments or dialogue markers
    try:
        trans = json.loads(getattr(track, "transcript_json", "[]") or "[]")
        if isinstance(trans, list) and trans:
            for seg in trans:
                cues.append((float(seg.get("start_sec", 0)), float(seg.get("end_sec", 2)), str(seg.get("text", ""))))
            return cues
    except Exception:
        pass

    for m in sorted(markers, key=lambda x: x.timestamp_ms):
        s_sec = (m.timestamp_ms or 0) / 1000.0
        e_sec = ((m.end_ms if m.end_ms and m.end_ms > m.timestamp_ms else m.timestamp_ms + 2000) or 2000) / 1000.0
        cues.append((s_sec, e_sec, m.title))
    return cues


def build_srt(track: Any, locks: list[Any], markers: list[Any]) -> str:
    cues = _collect_subtitle_cues(track, locks, markers)
    blocks = []
    for idx, (s, e, txt) in enumerate(cues, start=1):
        if not txt.strip():
            continue
        blocks.append(f"{idx}\n{format_srt_ts(s)} --> {format_srt_ts(e)}\n{txt.strip()}\n")
    return "\n".join(blocks)


def build_vtt(track: Any, locks: list[Any], markers: list[Any]) -> str:
    cues = _collect_subtitle_cues(track, locks, markers)
    blocks = ["WEBVTT", ""]
    for idx, (s, e, txt) in enumerate(cues, start=1):
        if not txt.strip():
            continue
        blocks.append(f"{idx}\n{format_vtt_ts(s)} --> {format_vtt_ts(e)}\n{txt.strip()}\n")
    return "\n".join(blocks)
