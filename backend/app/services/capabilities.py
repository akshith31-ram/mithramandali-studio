from __future__ import annotations

import importlib.util
import shutil
from pathlib import Path
from typing import Any

import app.config as app_cfg


def _has_module(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def find_piper_binary() -> str | None:
    found = shutil.which("piper")
    if found:
        return found
    for candidate in (
        Path(r"C:\Apps\MithramandaliStudio\bin\piper.exe"),
        Path(r"C:\Apps\MithramandaliStudio\bin\piper\piper.exe"),
        app_cfg.DATA_ROOT / "bin" / "piper.exe",
    ):
        if candidate.exists() and candidate.is_file():
            return str(candidate)
    return None


def find_piper_voices() -> list[str]:
    voices: list[str] = []
    for root in (
        app_cfg.DATA_ROOT / "models" / "piper",
        Path(r"C:\Apps\MithramandaliStudio\bin\piper"),
        Path(r"C:\Apps\MithramandaliStudio\models\piper"),
    ):
        if root.exists() and root.is_dir():
            for p in sorted(root.rglob("*.onnx")):
                voices.append(str(p))
    return voices


def detect_capabilities() -> dict[str, Any]:
    """Lazy-checks optional local media tools without importing them at module top level."""
    ffmpeg_path = shutil.which("ffmpeg")
    piper_bin = find_piper_binary()
    piper_voices = find_piper_voices()
    has_piper_mod = _has_module("piper")
    tts_ready = bool((has_piper_mod or piper_bin) and piper_voices)
    return {
        "ffmpeg": bool(ffmpeg_path),
        "ffmpeg_path": ffmpeg_path or None,
        "otio": _has_module("opentimelineio"),
        "whisper": _has_module("faster_whisper"),
        "tts": tts_ready,
        "piper_voices_count": len(piper_voices),
        "scenedetect": _has_module("scenedetect"),
    }
