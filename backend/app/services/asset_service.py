from __future__ import annotations

import hashlib
import io
import json
import mimetypes
from pathlib import Path
import re
import shutil
import subprocess
import uuid
import zipfile
from typing import Any, Optional

from sqlalchemy.orm import Session

import app.config as app_cfg
from app.models.project import Project
from app.models.screenplay import Scene
from app.models.story import Character, WorldItem
from app.models.visual_prod import (
    Asset,
    AssetEntityLink,
    AssetFolder,
    AssetLink,
    ProductionTask,
    Shot,
    StoryboardPanel,
)
from app.schemas.production import AssetEntityLinkOut, AssetFolderOut, AssetLinkOut, AssetOut
from app.services.storage import ALLOWED_UPLOAD_EXTENSIONS, resolve_project_subpath, safe_filename


STANDARD_FILM_FOLDERS = [
    ("Characters", "#8F171B"),
    ("Locations", "#3EA373"),
    ("Props & Gear", "#D1A75A"),
    ("3D & Blender", "#A855F7"),
    ("Logos & Fonts", "#5CA4E6"),
    ("LUTs & Lookdev", "#22B8CF"),
    ("Reference Sheets", "#E08E45"),
    ("Video & Audio Plates", "#EC4899"),
]

MIME_OVERRIDES = {
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".blend": "application/x-blender",
    ".obj": "text/plain",
    ".fbx": "application/octet-stream",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".cube": "text/plain; charset=utf-8",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".pdf": "application/pdf",
}


def mime_for_path(path: Path, fallback: str = "application/octet-stream") -> str:
    ext = path.suffix.lower()
    if ext in MIME_OVERRIDES:
        return MIME_OVERRIDES[ext]
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or fallback or "application/octet-stream"


def classify_asset(filename: str, mime_type: str = "", explicit: str = "") -> str:
    ext = Path(filename or "").suffix.lower()
    low_name = (filename or "").lower()
    low_exp = (explicit or "").strip().lower()
    if low_exp in ("logo", "logos") or ("logo" in low_name and ext in (".png", ".svg", ".webp", ".jpg", ".jpeg")):
        return "logo"
    if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg") or mime_type.startswith("image/"):
        return "image"
    if ext in (".mp4", ".mov", ".mkv", ".webm") or mime_type.startswith("video/"):
        return "video"
    if ext in (".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac") or mime_type.startswith("audio/"):
        return "audio"
    if ext in (".glb", ".gltf", ".blend", ".obj", ".fbx"):
        return "model_3d"
    if ext in (".ttf", ".otf", ".woff", ".woff2"):
        return "font"
    if ext == ".cube":
        return "lut"
    if ext in (".pdf", ".txt", ".md", ".fountain", ".docx", ".csv", ".json"):
        return "document"
    if low_exp in ("image", "logo", "video", "audio", "model_3d", "font", "document", "lut"):
        return low_exp
    return "other"


def compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _extract_dominant_colors_and_thumb(
    src_path: Path, thumb_dest: Path
) -> tuple[dict[str, Any], bool]:
    meta: dict[str, Any] = {}
    if src_path.suffix.lower() == ".svg":
        return meta, False
    try:
        from PIL import Image

        with Image.open(src_path) as img:
            w, h = img.size
            has_alpha = img.mode in ("RGBA", "LA") or "transparency" in img.info
            meta["width"] = w
            meta["height"] = h
            meta["has_alpha"] = has_alpha

            # Quantize to extract top 5 dominant colors
            rgb_small = img.convert("RGB")
            rgb_small.thumbnail((96, 96))
            pal = rgb_small.quantize(colors=5, method=Image.Quantize.MEDIANCUT)
            palette_data = pal.getpalette() or []
            counts = sorted(pal.getcolors() or [], key=lambda x: -x[0])
            hex_colors: list[str] = []
            for _cnt, idx in counts[:5]:
                base = idx * 3
                if base + 2 < len(palette_data):
                    r, g, b = palette_data[base : base + 3]
                    hx = f"#{r:02X}{g:02X}{b:02X}"
                    if hx not in hex_colors:
                        hex_colors.append(hx)
            meta["dominant_colors"] = hex_colors

            # Generate cached .webp thumbnail
            thumb_dest.parent.mkdir(parents=True, exist_ok=True)
            thumb_img = img.convert("RGBA" if has_alpha else "RGB")
            thumb_img.thumbnail((480, 480))
            thumb_img.save(thumb_dest, format="WEBP", quality=82)
            return meta, True
    except Exception:
        return meta, False


def _extract_video_thumb_and_meta(src_path: Path, thumb_dest: Path) -> tuple[dict[str, Any], bool]:
    meta: dict[str, Any] = {}
    ffprobe_bin = shutil.which("ffprobe")
    if ffprobe_bin:
        try:
            proc = subprocess.run(
                [
                    ffprobe_bin,
                    "-v",
                    "quiet",
                    "-print_format",
                    "json",
                    "-show_format",
                    "-show_streams",
                    str(src_path),
                ],
                capture_output=True,
                text=True,
                timeout=15,
            )
            if proc.returncode == 0 and proc.stdout:
                info = json.loads(proc.stdout)
                fmt = info.get("format") or {}
                if fmt.get("duration"):
                    meta["duration_sec"] = round(float(fmt["duration"]), 2)
                for st in info.get("streams") or []:
                    if st.get("codec_type") == "video":
                        meta["width"] = st.get("width")
                        meta["height"] = st.get("height")
                        r_fps = st.get("r_frame_rate") or ""
                        if "/" in r_fps:
                            n, d = r_fps.split("/", 1)
                            if float(d or 0) > 0:
                                meta["fps"] = round(float(n) / float(d), 2)
                        break
        except Exception:
            pass

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        try:
            thumb_dest.parent.mkdir(parents=True, exist_ok=True)
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-ss",
                    "0.5",
                    "-i",
                    str(src_path),
                    "-vframes",
                    "1",
                    "-vf",
                    "scale=480:-1",
                    str(thumb_dest),
                ],
                capture_output=True,
                text=True,
                timeout=20,
            )
            if proc.returncode == 0 and thumb_dest.exists():
                return meta, True
        except Exception:
            pass
    return meta, False


def _parse_cube_metadata(src_path: Path) -> dict[str, Any]:
    meta: dict[str, Any] = {}
    try:
        for line in src_path.read_text(encoding="utf-8", errors="ignore").splitlines()[:40]:
            s = line.strip()
            if s.upper().startswith("TITLE"):
                meta["lut_title"] = s[5:].strip().strip('"').strip("'")
            elif s.upper().startswith("LUT_3D_SIZE"):
                meta["lut_size"] = f"{s.split()[-1]}³ (3D)"
            elif s.upper().startswith("LUT_1D_SIZE"):
                meta["lut_size"] = f"{s.split()[-1]} (1D)"
    except Exception:
        pass
    return meta


def extract_asset_metadata_and_thumb(
    project_slug: str,
    src_path: Path,
    category: str,
) -> tuple[dict[str, Any], str]:
    thumb_rel = f"assets/.thumbs/{uuid.uuid4().hex[:10]}.webp"
    thumb_abs = resolve_project_subpath(project_slug, thumb_rel)

    if category in ("image", "logo"):
        meta, ok = _extract_dominant_colors_and_thumb(src_path, thumb_abs)
        return meta, (thumb_rel if ok else "")

    if category == "video":
        meta, ok = _extract_video_thumb_and_thumb_safe(src_path, thumb_abs)
        return meta, (thumb_rel if ok else "")

    if category == "lut":
        return _parse_cube_metadata(src_path), ""

    if category == "font":
        clean_stem = re.sub(r"[-_]+", " ", src_path.stem).strip()
        return {"font_family_guess": clean_stem or "Custom Font"}, ""

    return {}, ""


def _extract_video_thumb_and_thumb_safe(src_path: Path, thumb_abs: Path) -> tuple[dict[str, Any], bool]:
    return _extract_video_thumb_and_meta(src_path, thumb_abs)


def parse_tags_list(tags_json: str | None, legacy_tags: str | None = "") -> list[str]:
    if tags_json:
        try:
            arr = json.loads(tags_json)
            if isinstance(arr, list):
                return [str(x).strip() for x in arr if str(x).strip()]
        except Exception:
            pass
    if legacy_tags:
        return [x.strip() for x in legacy_tags.split(",") if x.strip()]
    return []


def apply_standard_folders(db: Session, project_id: str) -> list[AssetFolder]:
    existing = (
        db.query(AssetFolder)
        .filter(AssetFolder.project_id == project_id)
        .order_by(AssetFolder.sort_order)
        .all()
    )
    by_name = {f.name.strip().lower(): f for f in existing}
    idx = len(existing)
    for name, color in STANDARD_FILM_FOLDERS:
        if name.lower() not in by_name:
            fld = AssetFolder(
                project_id=project_id,
                name=name,
                color=color,
                sort_order=idx,
            )
            db.add(fld)
            idx += 1
    db.commit()
    return (
        db.query(AssetFolder)
        .filter(AssetFolder.project_id == project_id)
        .order_by(AssetFolder.sort_order, AssetFolder.name)
        .all()
    )


def resolve_entity_label(
    db: Session, project_id: str, entity_type: str, entity_id: str
) -> str:
    et = (entity_type or "").lower()
    if et == "scene":
        sc = db.query(Scene).filter(Scene.id == entity_id, Scene.project_id == project_id).first()
        return f"Sc {sc.scene_number}: {sc.scene_title or sc.slugline}" if sc else f"Scene ({entity_id[:6]})"
    if et == "shot":
        sh = db.query(Shot).filter(Shot.id == entity_id, Shot.project_id == project_id).first()
        return f"Shot {sh.shot_code or sh.shot_number}: {sh.title}" if sh else f"Shot ({entity_id[:6]})"
    if et == "character":
        ch = db.query(Character).filter(Character.id == entity_id, Character.project_id == project_id).first()
        return f"Character: {ch.name}" if ch else f"Character ({entity_id[:6]})"
    if et == "location":
        loc = db.query(WorldItem).filter(WorldItem.id == entity_id, WorldItem.project_id == project_id).first()
        return f"Location: {loc.name}" if loc else f"Location ({entity_id[:6]})"
    if et == "storyboard":
        sb = db.query(StoryboardPanel).filter(StoryboardPanel.id == entity_id, StoryboardPanel.project_id == project_id).first()
        return f"Panel P{sb.panel_number}: {sb.title}" if sb else f"Panel ({entity_id[:6]})"
    if et == "task":
        t = db.query(ProductionTask).filter(ProductionTask.id == entity_id, ProductionTask.project_id == project_id).first()
        return f"Task: {t.title}" if t else f"Task ({entity_id[:6]})"
    return f"{entity_type} ({entity_id[:6]})"


def serialize_folders_with_counts(db: Session, project_id: str) -> list[AssetFolderOut]:
    folders = (
        db.query(AssetFolder)
        .filter(AssetFolder.project_id == project_id)
        .order_by(AssetFolder.sort_order, AssetFolder.name)
        .all()
    )
    assets = db.query(Asset).filter(Asset.project_id == project_id).all()
    counts_by_id: dict[str, int] = {}
    counts_by_name: dict[str, int] = {}
    for a in assets:
        if a.folder_id:
            counts_by_id[a.folder_id] = counts_by_id.get(a.folder_id, 0) + 1
        elif a.folder:
            counts_by_name[a.folder.lower()] = counts_by_name.get(a.folder.lower(), 0) + 1

    out: list[AssetFolderOut] = []
    for f in folders:
        item = AssetFolderOut.model_validate(f)
        item.asset_count = counts_by_id.get(f.id, 0) + counts_by_name.get(f.name.lower(), 0)
        out.append(item)
    return out


def serialize_assets_v2(
    db: Session,
    project: Project,
    assets: list[Asset],
) -> list[AssetOut]:
    if not assets:
        return []
    asset_ids = [a.id for a in assets]
    links_rows = db.query(AssetLink).filter(AssetLink.asset_id.in_(asset_ids)).all()
    entity_links_rows = db.query(AssetEntityLink).filter(AssetEntityLink.asset_id.in_(asset_ids)).all()

    links_by_asset: dict[str, list[AssetLinkOut]] = {}
    for ln in links_rows:
        links_by_asset.setdefault(ln.asset_id, []).append(AssetLinkOut.model_validate(ln))

    backlinks_by_asset: dict[str, list[AssetEntityLinkOut]] = {}
    for bl in entity_links_rows:
        item = AssetEntityLinkOut.model_validate(bl)
        if not item.entity_label:
            item.entity_label = resolve_entity_label(db, project.id, bl.entity_type, bl.entity_id)
        backlinks_by_asset.setdefault(bl.asset_id, []).append(item)

    out_list: list[AssetOut] = []
    for a in assets:
        out = AssetOut.model_validate(a)
        out.links = links_by_asset.get(a.id, [])
        out.backlinks = backlinks_by_asset.get(a.id, [])
        if not out.notes and a.description:
            out.notes = a.description
        if (not out.tags_json or out.tags_json == "[]") and a.tags:
            out.tags_json = json.dumps(parse_tags_list(None, a.tags))
        if a.source_type == "google_drive" and a.drive_view_url:
            out.file_url = a.drive_view_url
            out.thumb_url = f"/api/assets/{project.id}/{a.id}/thumb" if a.thumbnail_path else ""
        else:
            out.file_url = f"/api/assets/{project.id}/{a.id}/file"
            if a.thumbnail_path:
                out.thumb_url = f"/api/assets/{project.id}/{a.id}/thumb"
            elif a.category in ("image", "logo"):
                out.thumb_url = out.file_url
            else:
                out.thumb_url = ""
        out_list.append(out)
    return out_list


def scan_local_assets_folder(db: Session, proj: Project) -> dict[str, Any]:
    assets_dir = resolve_project_subpath(proj.slug, "assets")
    assets_dir.mkdir(parents=True, exist_ok=True)
    existing = db.query(Asset).filter(Asset.project_id == proj.id).all()
    existing_paths = {a.stored_path.replace("\\", "/") for a in existing}
    folders = {
        f.name.lower(): f
        for f in db.query(AssetFolder).filter(AssetFolder.project_id == proj.id).all()
    }

    added: list[Asset] = []
    for fp in assets_dir.rglob("*"):
        if not fp.is_file():
            continue
        rel = fp.relative_to(app_cfg.PROJECTS_DIR / proj.slug).as_posix()
        if "/.thumbs/" in rel or rel.startswith("assets/.thumbs/"):
            continue
        if rel in existing_paths:
            continue
        ext = fp.suffix.lower()
        if ext not in ALLOWED_UPLOAD_EXTENSIONS:
            continue

        mime = mime_for_path(fp)
        cat = classify_asset(fp.name, mime)
        sha = compute_sha256(fp)
        meta, thumb_rel = extract_asset_metadata_and_thumb(proj.slug, fp, cat)

        sub_parts = fp.relative_to(assets_dir).parts
        folder_name = sub_parts[0] if len(sub_parts) > 1 else "General"
        matched_folder = folders.get(folder_name.lower())

        a = Asset(
            project_id=proj.id,
            title=fp.stem,
            filename=fp.name,
            stored_path=rel,
            folder=matched_folder.name if matched_folder else folder_name,
            folder_id=matched_folder.id if matched_folder else None,
            category=cat,
            mime_type=mime,
            file_size_bytes=fp.stat().st_size,
            source_type="local",
            thumbnail_path=thumb_rel,
            sha256_hash=sha,
            metadata_json=json.dumps(meta),
            tags_json="[]",
        )
        db.add(a)
        added.append(a)
        existing_paths.add(rel)

    db.commit()
    for a in added:
        db.refresh(a)
    return {
        "discovered_count": len(added),
        "assets": serialize_assets_v2(db, proj, added),
    }


def build_assets_zip(proj: Project, assets: list[Asset]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        used_names: set[str] = set()
        for a in assets:
            if a.source_type == "google_drive" or not a.stored_path:
                continue
            try:
                fp = resolve_project_subpath(proj.slug, a.stored_path)
            except Exception:
                continue
            if not fp.exists() or not fp.is_file():
                continue
            arc_folder = safe_filename(a.folder or "General")
            arc_name = f"{arc_folder}/{safe_filename(a.filename)}"
            if arc_name in used_names:
                arc_name = f"{arc_folder}/{a.id[:6]}_{safe_filename(a.filename)}"
            used_names.add(arc_name)
            zf.write(fp, arcname=arc_name)
    return buf.getvalue()
