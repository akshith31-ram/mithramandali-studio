from __future__ import annotations

import asyncio
import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

import app.config as app_cfg
from app.config import ensure_studio_directories, get_studio_logger
from app.database import SessionLocal, engine
from app.models import Base
from app.models.project import Project
from app.routers import (
    ai_copilot,
    assets_exports_search,
    audio_timeline,
    calendar_notes,
    edit_studio,
    exports_center,
    google_workspace,
    media_tools,
    mindmaps,
    planning,
    projects,
    screenplay,
    script_beats,
    settings_center,
    startup_backup,
    story,
    story_lab,
    sync,
    visual_prod,
)
from app.services.dual_script_db import ensure_dual_script_tables
from app.services.startup_backup_service import run_startup_backup
from app.services.turso_sync import (
    get_last_sync_status_label,
    get_redacted_last_sync_error,
    is_turso_configured,
    schedule_background_push,
    sync_all,
)

FRONTEND_DIST = app_cfg.STUDIO_ROOT / "frontend" / "dist"


def get_runtime_mode() -> str:
    raw = (os.environ.get("STUDIO_RUNTIME") or "desktop").strip().lower()
    return "cloud" if raw == "cloud" else "desktop"


def get_access_pin() -> str:
    return (os.environ.get("STUDIO_ACCESS_PIN") or "").strip()


def get_cors_origins() -> list[str]:
    base = [
        "https://mithramandali-studio.onrender.com",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:4173",
        "http://localhost:4173",
        "http://127.0.0.1:8765",
        "http://localhost:8765",
    ]
    extra = (os.environ.get("STUDIO_CORS_ORIGINS") or "").strip()
    if extra:
        for item in extra.split(","):
            origin = item.strip().rstrip("/")
            if origin and origin not in base:
                base.append(origin)
    return base


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_studio_directories()
    logger = get_studio_logger()
    logger.info("Starting MITHRAMANDALI STUDIO API | DATA_ROOT=%s | DB=%s", app_cfg.DATA_ROOT, app_cfg.DB_PATH)
    Base.metadata.create_all(bind=engine)
    ensure_dual_script_tables()
    run_startup_backup()
    runtime = get_runtime_mode()
    if is_turso_configured():
        if runtime == "cloud":
            # Cloud ephemeral filesystem: hydrate from Turso BEFORE serving requests
            try:
                logger.info("Startup Turso sync/pull starting (runtime=cloud)...")
                result = await asyncio.to_thread(sync_all)
                if result.get("ok"):
                    logger.info(
                        "Startup Turso sync complete: pushed=%s pulled=%s",
                        result.get("pushed_count", 0),
                        result.get("pulled_count", 0),
                    )
                else:
                    logger.warning("Startup Turso sync reported error: %s", result.get("error"))
            except Exception as exc:
                logger.warning("Startup Turso sync skipped: %s", exc)
        else:
            # Desktop local-first: NEVER block app launch on network; sync silently in background
            def _bg_desktop_sync() -> None:
                try:
                    logger.info("Background Turso sync starting (runtime=desktop)...")
                    result = sync_all()
                    if result.get("ok"):
                        logger.info(
                            "Background Turso sync complete: pushed=%s pulled=%s",
                            result.get("pushed_count", 0),
                            result.get("pulled_count", 0),
                        )
                    else:
                        logger.warning("Background Turso sync reported error: %s", result.get("error"))
                except Exception as exc:
                    logger.warning("Background Turso sync skipped: %s", exc)

            threading.Thread(target=_bg_desktop_sync, name="turso-startup-sync", daemon=True).start()
    yield
    logger.info("Shutting down MITHRAMANDALI STUDIO API cleanly.")


app = FastAPI(
    title="MITHRAMANDALI STUDIO API",
    version="1.0.0",
    description="Local-first unified filmmaking pre-production workspace backend.",
    lifespan=lifespan,
)

@app.middleware("http")
async def cloud_pin_guard(request: Request, call_next):
    if request.method == "OPTIONS":
        return await call_next(request)
    path = request.url.path
    if path.startswith("/api/") and path != "/api/health":
        runtime = get_runtime_mode()
        expected_pin = get_access_pin()
        if runtime == "cloud" and expected_pin:
            supplied = (request.headers.get("X-Studio-Pin") or "").strip()
            if supplied != expected_pin:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Invalid or missing Studio PIN.", "code": "PIN_REQUIRED"},
                )
    response = await call_next(request)
    if (
        request.method in ("POST", "PUT", "PATCH", "DELETE")
        and path.startswith("/api/")
        and not path.startswith("/api/sync")
        and response.status_code < 400
        and is_turso_configured()
    ):
        schedule_background_push(1.5)
    return response


# Register CORSMiddleware LAST so Starlette runs it OUTERMOST (ensures 401/error responses include CORS headers)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_origin_regex=r"^https?://(127\.0\.0\.1|localhost)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*", "X-Studio-Pin", "Content-Type", "Authorization"],
)

app.include_router(projects.router)
app.include_router(story.router)
app.include_router(planning.router)
app.include_router(screenplay.router)
app.include_router(audio_timeline.router)
app.include_router(visual_prod.router)
app.include_router(assets_exports_search.router)
app.include_router(google_workspace.router)
app.include_router(mindmaps.router)
app.include_router(story_lab.router)
app.include_router(ai_copilot.router)
app.include_router(exports_center.router)
app.include_router(settings_center.router)
app.include_router(startup_backup.router)
app.include_router(media_tools.router)
app.include_router(script_beats.router)
app.include_router(calendar_notes.router)
app.include_router(edit_studio.router)
app.include_router(sync.router)


@app.get("/api/health")
def health_check():
    runtime = get_runtime_mode()
    project_count = 0
    try:
        db = SessionLocal()
        try:
            project_count = int(db.query(Project).count())
        finally:
            db.close()
    except Exception:
        project_count = 0
    return {
        "ok": True,
        "runtime": runtime,
        "gpu_available": runtime == "desktop",
        "turso_configured": is_turso_configured(),
        "project_count": project_count,
        "pin_required": bool(runtime == "cloud" and get_access_pin()),
        "last_sync_status": get_last_sync_status_label(),
        "last_sync_error": get_redacted_last_sync_error(),
        "status": "ok",
        "app": "MITHRAMANDALI STUDIO",
        "local_first": runtime == "desktop",
        "frontend_bundled": (FRONTEND_DIST / "index.html").exists(),
    }


@app.get("/media/{project_slug}/{relative_path:path}")
def serve_project_media(project_slug: str, relative_path: str):
    project_root = (app_cfg.PROJECTS_DIR / project_slug).resolve()
    target = (project_root / relative_path).resolve()
    if project_root not in target.parents or not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found.")
    return FileResponse(target)


# Mount built frontend assets when present (single-process desktop mode)
if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="frontend-assets")


@app.get("/{full_path:path}")
def serve_spa_frontend(full_path: str):
    if full_path.startswith("api/") or full_path == "api" or full_path.startswith("media/"):
        raise HTTPException(status_code=404, detail="Not Found")
    dist_root = FRONTEND_DIST.resolve()
    if full_path:
        candidate = (dist_root / full_path).resolve()
        if dist_root in candidate.parents and candidate.exists() and candidate.is_file():
            return FileResponse(candidate)
    index_file = dist_root / "index.html"
    if index_file.exists():
        return FileResponse(
            index_file,
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
                "Expires": "0",
            },
        )
    raise HTTPException(status_code=404, detail="Frontend build (frontend/dist) not found.")
