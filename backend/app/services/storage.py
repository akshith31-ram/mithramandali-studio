from __future__ import annotations

import base64
import re
import shutil
import uuid
from pathlib import Path

from fastapi import HTTPException, UploadFile

import app.config as app_cfg
from app.config import ensure_project_directories

ALLOWED_UPLOAD_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg",
    ".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".webm",
    ".mp4", ".mov", ".mkv",
    ".obj", ".fbx", ".glb", ".gltf", ".blend", ".cube",
    ".ttf", ".otf", ".woff", ".woff2",
    ".pdf", ".txt", ".md", ".fountain", ".docx", ".csv", ".json",
}

MAX_UPLOAD_BYTES = 250 * 1024 * 1024  # 250 MB local safety cap


def make_unique_project_slug(title: str, existing_slugs: set[str]) -> str:
    clean = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-") or "project"
    clean = clean[:48]
    idx = 1
    while True:
        candidate = f"project_{idx:03d}_{clean}"
        if candidate not in existing_slugs and not (app_cfg.PROJECTS_DIR / candidate).exists():
            return candidate
        idx += 1


def safe_filename(filename: str) -> str:
    base = Path(filename or "file").name
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", base).strip("._")
    return cleaned or f"file_{uuid.uuid4().hex[:8]}"


def resolve_project_subpath(project_slug: str, relative_path: str) -> Path:
    project_dir = (app_cfg.PROJECTS_DIR / project_slug).resolve()
    target = (project_dir / relative_path).resolve()
    if project_dir not in target.parents and target != project_dir:
        raise HTTPException(status_code=400, detail="Invalid project file path.")
    return target


async def save_uploaded_file(
    project_slug: str,
    subfolder: str,
    upload: UploadFile,
    allowed_exts: set[str] | None = None,
) -> tuple[str, str, int, str]:
    ensure_project_directories(project_slug)
    orig_name = safe_filename(upload.filename or "upload.bin")
    ext = Path(orig_name).suffix.lower()
    allowed = allowed_exts or ALLOWED_UPLOAD_EXTENSIONS
    if ext not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file extension '{ext or 'none'}'.",
        )
    unique_name = f"{uuid.uuid4().hex[:8]}_{orig_name}"
    rel_path = f"{subfolder}/{unique_name}"
    dest = resolve_project_subpath(project_slug, rel_path)
    dest.parent.mkdir(parents=True, exist_ok=True)

    total = 0
    with dest.open("wb") as out:
        while True:
            chunk = await upload.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_UPLOAD_BYTES:
                out.close()
                dest.unlink(missing_ok=True)
                raise HTTPException(status_code=413, detail="Uploaded file exceeds 250 MB safety limit.")
            out.write(chunk)

    mime = upload.content_type or "application/octet-stream"
    return rel_path, orig_name, total, mime


def save_data_url_png(project_slug: str, subfolder: str, data_url: str, prefix: str = "sketch") -> str:
    ensure_project_directories(project_slug)
    if not data_url.startswith("data:image/"):
        raise HTTPException(status_code=400, detail="Invalid image data URL.")
    header, _, b64 = data_url.partition(",")
    ext = ".png"
    if "image/jpeg" in header:
        ext = ".jpg"
    elif "image/webp" in header:
        ext = ".webp"
    elif "image/svg+xml" in header:
        ext = ".svg"
    raw = base64.b64decode(b64)
    filename = f"{prefix}_{uuid.uuid4().hex[:8]}{ext}"
    rel_path = f"{subfolder}/{filename}"
    dest = resolve_project_subpath(project_slug, rel_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    return rel_path


def delete_project_file_safely(project_slug: str, relative_path: str) -> None:
    if not relative_path:
        return
    target = resolve_project_subpath(project_slug, relative_path)
    if target.exists() and target.is_file():
        target.unlink()


def delete_project_folder_safely(project_slug: str) -> None:
    root = app_cfg.PROJECTS_DIR.resolve()
    target = (app_cfg.PROJECTS_DIR / project_slug).resolve()
    if root in target.parents and target.exists() and target.is_dir():
        shutil.rmtree(target, ignore_errors=True)


def clone_project_folder(src_slug: str, dst_slug: str) -> None:
    src = (app_cfg.PROJECTS_DIR / src_slug).resolve()
    dst = ensure_project_directories(dst_slug)
    if not src.exists():
        return
    for sub in ("audio", "assets", "storyboards"):
        s_sub = src / sub
        d_sub = dst / sub
        if s_sub.exists():
            shutil.copytree(s_sub, d_sub, dirs_exist_ok=True)


def compute_project_storage_summary(project_slug: str) -> dict:
    from datetime import datetime, timezone

    proj_dir = (app_cfg.PROJECTS_DIR / project_slug).resolve()
    folders = ("audio", "assets", "storyboards", "exports", "backups")
    result: dict = {"total_bytes": 0, "backup_archives": []}
    for sub in folders:
        sub_dir = proj_dir / sub
        f_bytes = 0
        f_count = 0
        if sub_dir.exists() and sub_dir.is_dir():
            for fp in sub_dir.rglob("*"):
                if fp.is_file():
                    st = fp.stat()
                    f_bytes += st.st_size
                    f_count += 1
                    if sub == "backups" and fp.suffix.lower() == ".zip":
                        result["backup_archives"].append({
                            "filename": fp.name,
                            "bytes": st.st_size,
                            "modified_at": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
                        })
        result[sub] = {"bytes": f_bytes, "files": f_count}
        result["total_bytes"] += f_bytes
    result["backup_archives"].sort(key=lambda x: x["modified_at"], reverse=True)
    return result
