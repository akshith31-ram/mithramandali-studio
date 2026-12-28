from __future__ import annotations

import importlib.util
import os
import platform
import shutil
import sqlite3
import subprocess
import time
from typing import Any, Optional
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

import app.config as app_cfg
from app.config import load_app_settings, save_app_settings
from app.models.project import Project
from app.services.audio_service import get_audio_capabilities

VALID_PALETTES = {"mithra-obsidian", "35mm-noir", "anamorphic-slate", "celluloid-oled", "archival-paper"}
VALID_FONT_PAIRINGS = {"editorial-cinema", "linear-precision", "classic-script"}
VALID_LANGUAGES = {"Tenglish", "Telugu", "English"}
VALID_PAPER_SIZES = {"A4", "Letter"}
VALID_CURRENCIES = {"INR", "USD", "EUR"}


def mask_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 8:
        return "••••••••"
    return f"{secret[:4]}••••{secret[-4:]}"


def _normalize_provider(raw: str) -> str:
    p = (raw or "none").strip().lower()
    if p == "offline":
        return "none"
    if p == "openai":
        return "openai_compatible"
    if p in ("none", "gemini", "openai_compatible", "ollama"):
        return p
    raise HTTPException(status_code=400, detail=f"Unsupported AI provider '{raw}'.")


def serialize_safe_settings(cfg: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    cfg = cfg or load_app_settings()
    ai = cfg.get("ai", {})
    provider = ai.get("provider", "none")
    active_key = (
        ai.get("gemini_api_key", "")
        if provider == "gemini"
        else ai.get("openai_api_key", "")
        if provider == "openai_compatible"
        else ""
    )
    active_model = (
        ai.get("gemini_model", "gemini-2.5-flash")
        if provider == "gemini"
        else ai.get("openai_model", "gpt-4o-mini")
        if provider == "openai_compatible"
        else ai.get("ollama_model", "llama3.1")
        if provider == "ollama"
        else "deterministic-local"
    )
    active_base = (
        ai.get("openai_base_url", "https://api.openai.com/v1")
        if provider == "openai_compatible"
        else ai.get("ollama_base_url", "http://127.0.0.1:11434/v1")
        if provider == "ollama"
        else ""
    )
    return {
        "theme": cfg.get("theme", "dark"),
        "palette": cfg.get("palette", "mithra-obsidian"),
        "font_pairing": cfg.get("font_pairing", "editorial-cinema"),
        "autosave_enabled": bool(cfg.get("autosave_enabled", True)),
        "autosave_delay_ms": int(cfg.get("autosave_delay_ms", 900)),
        "default_language": cfg.get("default_language", "Tenglish"),
        "screenplay_font_size_px": int(cfg.get("screenplay_font_size_px", 14)),
        "default_paper_size": cfg.get("default_paper_size", "A4"),
        "default_currency": cfg.get("default_currency", "INR"),
        "default_timezone": cfg.get("default_timezone", "Asia/Kolkata"),
        "reduced_motion_override": bool(cfg.get("reduced_motion_override", False)),
        "ai_confirm_before_writes": bool(cfg.get("ai_confirm_before_writes", True)),
        "ai": {
            "enabled": bool(ai.get("enabled", False)),
            "provider": provider,
            "gemini_api_key_masked": mask_secret(ai.get("gemini_api_key", "")),
            "has_gemini_key": bool(ai.get("gemini_api_key")),
            "gemini_model": ai.get("gemini_model", "gemini-2.5-flash"),
            "openai_base_url": ai.get("openai_base_url", "https://api.openai.com/v1"),
            "openai_api_key_masked": mask_secret(ai.get("openai_api_key", "")),
            "has_openai_key": bool(ai.get("openai_api_key")),
            "openai_model": ai.get("openai_model", "gpt-4o-mini"),
            "ollama_base_url": ai.get("ollama_base_url", "http://127.0.0.1:11434/v1"),
            "ollama_model": ai.get("ollama_model", "llama3.1"),
            "model_name": active_model,
            "base_url": active_base,
            "has_api_key": bool(active_key),
            "api_key_masked": mask_secret(active_key),
            "temperature": float(ai.get("temperature", 0.7)),
            "max_context_tokens": int(ai.get("max_context_tokens", 8000)),
        },
    }


def update_settings_payload(payload: dict[str, Any]) -> dict[str, Any]:
    cfg = load_app_settings()

    if "theme" in payload and payload["theme"] in ("dark", "light"):
        cfg["theme"] = payload["theme"]
    if "palette" in payload:
        if payload["palette"] not in VALID_PALETTES:
            raise HTTPException(status_code=400, detail="Invalid color palette.")
        cfg["palette"] = payload["palette"]
    if "font_pairing" in payload:
        if payload["font_pairing"] not in VALID_FONT_PAIRINGS:
            raise HTTPException(status_code=400, detail="Invalid typography pairing.")
        cfg["font_pairing"] = payload["font_pairing"]
    if "autosave_enabled" in payload:
        cfg["autosave_enabled"] = bool(payload["autosave_enabled"])
    if "autosave_delay_ms" in payload:
        delay = int(payload["autosave_delay_ms"])
        if delay < 300 or delay > 10000:
            raise HTTPException(status_code=422, detail="autosave_delay_ms must be between 300 and 10000.")
        cfg["autosave_delay_ms"] = delay
    if "screenplay_font_size_px" in payload:
        fs = int(payload["screenplay_font_size_px"])
        if fs < 11 or fs > 22:
            raise HTTPException(status_code=422, detail="screenplay_font_size_px must be between 11 and 22.")
        cfg["screenplay_font_size_px"] = fs
    if "default_language" in payload:
        lang = str(payload["default_language"]).strip() or "Tenglish"
        cfg["default_language"] = lang
    if "default_paper_size" in payload:
        ps = str(payload["default_paper_size"])
        if ps not in VALID_PAPER_SIZES:
            raise HTTPException(status_code=422, detail="default_paper_size must be A4 or Letter.")
        cfg["default_paper_size"] = ps
    if "default_currency" in payload:
        cur = str(payload["default_currency"])
        if cur not in VALID_CURRENCIES:
            raise HTTPException(status_code=422, detail="default_currency must be INR, USD, or EUR.")
        cfg["default_currency"] = cur
    if "default_timezone" in payload:
        cfg["default_timezone"] = str(payload["default_timezone"]).strip() or "Asia/Kolkata"
    if "reduced_motion_override" in payload:
        cfg["reduced_motion_override"] = bool(payload["reduced_motion_override"])
    if "ai_confirm_before_writes" in payload:
        cfg["ai_confirm_before_writes"] = bool(payload["ai_confirm_before_writes"])

    if "ai" in payload and isinstance(payload["ai"], dict):
        ai_in = payload["ai"]
        if "enabled" in ai_in:
            cfg["ai"]["enabled"] = bool(ai_in["enabled"])
        if "provider" in ai_in:
            cfg["ai"]["provider"] = _normalize_provider(str(ai_in["provider"]))
        for k in ("gemini_model", "openai_base_url", "openai_model", "ollama_base_url", "ollama_model"):
            if k in ai_in and ai_in[k] is not None:
                cfg["ai"][k] = str(ai_in[k]).strip()
        if "temperature" in ai_in:
            temp = float(ai_in["temperature"])
            if temp < 0.0 or temp > 2.0:
                raise HTTPException(status_code=422, detail="AI temperature must be between 0.0 and 2.0.")
            cfg["ai"]["temperature"] = temp
        if "max_context_tokens" in ai_in:
            mct = int(ai_in["max_context_tokens"])
            if mct < 500 or mct > 128000:
                raise HTTPException(status_code=422, detail="max_context_tokens must be between 500 and 128000.")
            cfg["ai"]["max_context_tokens"] = mct
        if "gemini_api_key" in ai_in and ai_in["gemini_api_key"] != "__KEEP__":
            cfg["ai"]["gemini_api_key"] = str(ai_in["gemini_api_key"] or "").strip()
        if "openai_api_key" in ai_in and ai_in["openai_api_key"] != "__KEEP__":
            cfg["ai"]["openai_api_key"] = str(ai_in["openai_api_key"] or "").strip()

    save_app_settings(cfg)
    return serialize_safe_settings(cfg)


def export_non_secret_settings() -> dict[str, Any]:
    safe = serialize_safe_settings()
    ai = dict(safe.get("ai", {}))
    # Strictly strip any credential or masked-secret metadata from exported preferences
    for secret_k in (
        "gemini_api_key",
        "openai_api_key",
        "gemini_api_key_masked",
        "openai_api_key_masked",
        "api_key_masked",
        "has_gemini_key",
        "has_openai_key",
        "has_api_key",
    ):
        ai.pop(secret_k, None)
    safe["ai"] = ai
    safe["exported_by"] = "MITHRAMANDALI STUDIO"
    safe["secrets_stripped"] = True
    return safe


def import_non_secret_settings(payload: dict[str, Any]) -> dict[str, Any]:
    cleaned = dict(payload or {})
    if isinstance(cleaned.get("ai"), dict):
        ai_clean = dict(cleaned["ai"])
        for secret_k in ("gemini_api_key", "openai_api_key", "api_key"):
            ai_clean.pop(secret_k, None)
        cleaned["ai"] = ai_clean
    return update_settings_payload(cleaned)


def clear_ai_api_keys(provider: str = "all") -> dict[str, Any]:
    cfg = load_app_settings()
    if provider in ("all", "gemini"):
        cfg["ai"]["gemini_api_key"] = ""
    if provider in ("all", "openai", "openai_compatible"):
        cfg["ai"]["openai_api_key"] = ""
    save_app_settings(cfg)
    return serialize_safe_settings(cfg)


def _validate_ollama_url(raw_url: str, configured_url: str) -> str:
    candidate = (raw_url or configured_url or "http://127.0.0.1:11434").strip().rstrip("/")
    parsed = urlparse(candidate)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Invalid Ollama endpoint URL.")
    allowed_hosts = {"localhost", "127.0.0.1", "::1"}
    cfg_host = urlparse(configured_url).hostname if configured_url else None
    if cfg_host:
        allowed_hosts.add(cfg_host)
    if parsed.hostname not in allowed_hosts:
        raise HTTPException(status_code=400, detail="Ollama endpoint must be localhost/loopback or configured base URL.")
    return candidate


async def discover_ollama_models(base_url: Optional[str] = None) -> dict[str, Any]:
    cfg = load_app_settings()
    configured_base = cfg.get("ai", {}).get("ollama_base_url", "http://127.0.0.1:11434/v1")
    clean_url = _validate_ollama_url(base_url or configured_base, configured_base)
    root_url = clean_url[:-3] if clean_url.endswith("/v1") else clean_url
    tags_url = f"{root_url}/api/tags"
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            resp = await client.get(tags_url)
            if resp.status_code >= 400:
                return {"ok": False, "base_url": clean_url, "models": [], "error": f"Ollama returned HTTP {resp.status_code}"}
            data = resp.json()
            names = [str(m.get("name")) for m in (data.get("models") or []) if m.get("name")]
            return {"ok": True, "base_url": clean_url, "models": names, "error": None}
    except Exception as exc:
        return {
            "ok": False,
            "base_url": clean_url,
            "models": [],
            "error": f"Local Ollama not reachable at {root_url} ({type(exc).__name__}). Start Ollama to pull local models.",
        }


async def test_ai_provider_connection(override: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    cfg = load_app_settings()
    ai_cfg = dict(cfg.get("ai", {}))
    if override:
        for k, v in override.items():
            if v is not None and v != "__KEEP__":
                ai_cfg[k] = v

    provider = _normalize_provider(str(ai_cfg.get("provider", "none")))
    t0 = time.perf_counter()

    if provider == "none":
        return {
            "ok": True,
            "provider": "offline",
            "model": "deterministic-local",
            "latency_ms": 0,
            "error": None,
            "detail": "Offline Local-First Mode active (no external API required).",
        }

    if provider == "gemini":
        key = (ai_cfg.get("gemini_api_key") or "").strip()
        model = (ai_cfg.get("gemini_model") or "gemini-2.5-flash").strip()
        if not key:
            return {"ok": False, "provider": "gemini", "model": model, "latency_ms": 0, "error": "Gemini API key is not configured."}
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}"
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(url, params={"key": key})
                ms = int((time.perf_counter() - t0) * 1000)
                if resp.status_code >= 400:
                    return {"ok": False, "provider": "gemini", "model": model, "latency_ms": ms, "error": f"Gemini HTTP {resp.status_code}: {resp.text[:180]}"}
                return {"ok": True, "provider": "gemini", "model": model, "latency_ms": ms, "error": None}
        except Exception as exc:
            return {"ok": False, "provider": "gemini", "model": model, "latency_ms": int((time.perf_counter() - t0) * 1000), "error": str(exc)}

    if provider == "openai_compatible":
        base = (ai_cfg.get("openai_base_url") or "https://api.openai.com/v1").rstrip("/")
        key = (ai_cfg.get("openai_api_key") or "").strip()
        model = (ai_cfg.get("openai_model") or "gpt-4o-mini").strip()
        if not key:
            return {"ok": False, "provider": "openai_compatible", "model": model, "latency_ms": 0, "error": "API key is missing for OpenAI-compatible provider."}
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(f"{base}/models", headers={"Authorization": f"Bearer {key}"})
                ms = int((time.perf_counter() - t0) * 1000)
                if resp.status_code >= 400:
                    return {"ok": False, "provider": "openai_compatible", "model": model, "latency_ms": ms, "error": f"Provider HTTP {resp.status_code}: {resp.text[:180]}"}
                return {"ok": True, "provider": "openai_compatible", "model": model, "latency_ms": ms, "error": None}
        except Exception as exc:
            return {"ok": False, "provider": "openai_compatible", "model": model, "latency_ms": int((time.perf_counter() - t0) * 1000), "error": str(exc)}

    # ollama / local OpenAI endpoint
    model = (ai_cfg.get("ollama_model") or "llama3.1").strip()
    disc = await discover_ollama_models(ai_cfg.get("ollama_base_url"))
    ms = int((time.perf_counter() - t0) * 1000)
    if disc["ok"]:
        return {"ok": True, "provider": "ollama", "model": model, "latency_ms": ms, "error": None, "models": disc["models"]}
    return {"ok": False, "provider": "ollama", "model": model, "latency_ms": ms, "error": disc["error"]}


def collect_system_diagnostics(db: Session) -> dict[str, Any]:
    db_file = app_cfg.DB_PATH.resolve()
    db_size = db_file.stat().st_size if db_file.exists() else 0
    journal_mode = "unknown"
    alembic_rev = "unknown"
    try:
        conn = sqlite3.connect(str(db_file)) if db_file.exists() else None
        if conn:
            journal_mode = str(conn.execute("PRAGMA journal_mode").fetchone()[0]).upper()
            row = conn.execute("SELECT version_num FROM alembic_version LIMIT 1").fetchone()
            if row:
                alembic_rev = str(row[0])
            conn.close()
    except Exception:
        pass

    projects = db.query(Project).order_by(Project.title).all()
    proj_breakdown: list[dict[str, Any]] = []
    total_projects_bytes = 0
    for p in projects:
        pdir = (app_cfg.PROJECTS_DIR / p.slug).resolve()
        sub_sizes: dict[str, int] = {}
        ptotal = 0
        for sub in app_cfg.PROJECT_SUBFOLDERS:
            sdir = pdir / sub
            b = sum(f.stat().st_size for f in sdir.rglob("*") if f.is_file()) if sdir.exists() else 0
            sub_sizes[sub] = b
            ptotal += b
        total_projects_bytes += ptotal
        proj_breakdown.append({"project_id": p.id, "title": p.title, "slug": p.slug, "total_bytes": ptotal, "folders": sub_sizes})

    audio_caps = get_audio_capabilities()
    ollama_ok = False
    try:
        base = load_app_settings().get("ai", {}).get("ollama_base_url", "http://127.0.0.1:11434/v1").rstrip("/")
        root = base[:-3] if base.endswith("/v1") else base
        r = httpx.get(f"{root}/api/tags", timeout=1.0)
        ollama_ok = r.status_code < 400
    except Exception:
        ollama_ok = False

    capabilities = [
        {"key": "sqlite", "label": "SQLite WAL", "ready": db_file.exists(), "optional": False, "impact": "Core offline database for all 15 modules"},
        {"key": "ffmpeg", "label": "FFmpeg / ffprobe", "ready": bool(audio_caps.get("ffmpeg") and audio_caps.get("ffprobe")), "optional": True, "impact": "Audio LUFS loudness, waveform extraction & Storyboard MP4 animatics"},
        {"key": "pillow", "label": "Pillow", "ready": importlib.util.find_spec("PIL") is not None, "optional": False, "impact": "Asset Vault .webp thumbnails & dominant color palette swatches"},
        {"key": "screenplain", "label": "screenplain (.fdx)", "ready": importlib.util.find_spec("screenplain") is not None, "optional": False, "impact": "Final Draft .fdx screenplay exports"},
        {"key": "openpyxl", "label": "openpyxl (.xlsx)", "ready": importlib.util.find_spec("openpyxl") is not None, "optional": False, "impact": "Styled multi-sheet Production Workbook (.xlsx) with formulas"},
        {"key": "python_docx", "label": "python-docx (.docx)", "ready": importlib.util.find_spec("docx") is not None, "optional": False, "impact": "Word .docx Story Bible & Screenplay exports"},
        {"key": "ollama", "label": "Local Ollama LLM", "ready": ollama_ok, "optional": True, "impact": "100% free local AI Co-Pilot without internet or API keys"},
        {"key": "librosa", "label": "librosa", "ready": bool(audio_caps.get("librosa")), "optional": True, "impact": "Optional BPM tempo & musical onset detection in Audio Studio"},
        {"key": "faster_whisper", "label": "faster-whisper", "ready": bool(audio_caps.get("faster_whisper")), "optional": True, "impact": "Optional offline dialogue transcript spotting in Audio Studio"},
    ]

    return {
        "sqlite": {
            "db_path": str(db_file),
            "db_size_bytes": db_size,
            "journal_mode": journal_mode,
            "alembic_revision": alembic_rev,
            "project_count": len(projects),
        },
        "storage": {
            "data_root": str(app_cfg.DATA_ROOT.resolve()),
            "total_projects_bytes": total_projects_bytes,
            "projects": proj_breakdown,
        },
        "capabilities": capabilities,
    }


def run_sqlite_integrity_check(*, vacuum: bool = False) -> dict[str, Any]:
    db_file = app_cfg.DB_PATH.resolve()
    if not db_file.exists():
        return {"ok": True, "integrity": "ok", "before_bytes": 0, "after_bytes": 0}
    before = db_file.stat().st_size
    conn = sqlite3.connect(str(db_file))
    try:
        res = conn.execute("PRAGMA integrity_check").fetchone()
        status = str(res[0]) if res else "unknown"
        if vacuum and status.lower() == "ok":
            conn.execute("VACUUM")
        conn.commit()
    finally:
        conn.close()
    after = db_file.stat().st_size
    return {"ok": status.lower() == "ok", "integrity": status, "before_bytes": before, "after_bytes": after}


def open_local_data_dir() -> dict[str, Any]:
    data_dir = app_cfg.DATA_ROOT.resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    opened = False
    try:
        sys_name = platform.system().lower()
        if sys_name == "windows" and os.environ.get("PYTEST_CURRENT_TEST") is None:
            subprocess.Popen(["explorer", str(data_dir)])
            opened = True
        elif sys_name == "darwin" and os.environ.get("PYTEST_CURRENT_TEST") is None:
            subprocess.Popen(["open", str(data_dir)])
            opened = True
    except Exception:
        opened = False
    return {"ok": True, "opened": opened, "path": str(data_dir)}
