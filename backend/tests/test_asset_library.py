from __future__ import annotations

import io
import json
import os
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from PIL import Image
import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "test_assets.db"
        os.environ["MITHRAMANDALI_DB_URL"] = f"sqlite:///{db_file.as_posix()}"

        import importlib
        import app.config as cfg
        import app.database as db_mod
        import app.services.storage as storage_mod
        import app.main as main_mod

        cfg.PROJECTS_DIR = Path(tmpdir) / "projects"
        cfg.DATABASE_DIR = Path(tmpdir) / "database"
        cfg.APP_SETTINGS_PATH = cfg.DATABASE_DIR / "app_settings.json"
        importlib.reload(db_mod)
        importlib.reload(storage_mod)
        importlib.reload(main_mod)

        with TestClient(main_mod.app) as c:
            yield c
        db_mod.engine.dispose()


def _make_sample_png_bytes() -> bytes:
    img = Image.new("RGBA", (64, 64), (143, 23, 27, 255))
    for x in range(32):
        for y in range(32):
            img.putpixel((x, y), (209, 167, 90, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_alembic_o8f0a2b4d310_preserves_assets_and_backfills_links():
    from alembic import command
    from alembic.config import Config

    backend_dir = Path(__file__).resolve().parents[1]
    ini_path = backend_dir / "alembic.ini"
    prev_db_url = os.environ.get("MITHRAMANDALI_DB_URL")

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmpdir:
        db_file = Path(tmpdir) / "legacy_assets.db"
        url = f"sqlite:///{db_file.as_posix()}"
        os.environ["MITHRAMANDALI_DB_URL"] = url
        cfg = Config(str(ini_path))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        cfg.set_main_option("sqlalchemy.url", url)

        command.upgrade(cfg, "n7e9f1a3c290")

        conn = sqlite3.connect(str(db_file))
        conn.execute(
            "INSERT INTO projects (id, slug, title, project_type, short_description, genre, language, status, target_duration, creation_date, cover_image_path, is_archived, last_opened_at, created_at, updated_at, sync_version) "
            "VALUES ('p1', 'project_001_chai', 'Midnight Chai Short', 'Short film', '', '', 'Tenglish', 'Concept', '10 min', '2026-12-20', '', 0, '2026-12-20', '2026-12-20', '2026-12-20', 1)"
        )
        conn.execute(
            "INSERT INTO assets (id, project_id, title, filename, stored_path, folder, category, mime_type, file_size_bytes, tags, description, created_at, updated_at, sync_version) "
            "VALUES ('a1', 'p1', 'Hostel Ref', 'hostel.png', 'assets/hostel.png', 'Locations', 'Images', 'image/png', 1024, 'hostel,night', 'Corridor mood', '2026-12-20', '2026-12-20', 1)"
        )
        conn.execute(
            "INSERT INTO asset_links (id, asset_id, linked_entity_type, linked_entity_id, created_at, updated_at, sync_version) "
            "VALUES ('l1', 'a1', 'scene', 'sc1', '2026-12-20', '2026-12-20', 1)"
        )
        conn.commit()
        conn.close()

        command.upgrade(cfg, "head")

        conn = sqlite3.connect(str(db_file))
        arow = conn.execute("SELECT id, source_type, notes FROM assets WHERE id='a1'").fetchone()
        blrow = conn.execute("SELECT id, project_id, asset_id, entity_type, entity_id FROM asset_entity_links WHERE id='l1'").fetchone()
        has_folders = conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='asset_folders'").fetchone()
        conn.close()

        assert arow == ("a1", "local", "Corridor mood")
        assert blrow == ("l1", "p1", "a1", "scene", "sc1")
        assert has_folders is not None

    if prev_db_url is not None:
        os.environ["MITHRAMANDALI_DB_URL"] = prev_db_url


def test_asset_vault_multifile_thumbs_colors_dedup_range_scan_folders_bulk_zip_reveal(client: TestClient):
    import app.config as cfg

    proj = client.post(
        "/api/projects",
        json={"title": "Midnight Chai Vault", "project_type": "Short film", "language": "Tenglish"},
    ).json()
    pid = proj["id"]
    slug = proj["slug"]

    sc = client.post(
        f"/api/projects/{pid}/scenes",
        json={"scene_number": 1, "slugline": "INT. HOSTEL - NIGHT", "scene_title": "Chai Break"},
    ).json()

    # Presets folders idempotency
    f1 = client.post(f"/api/assets/{pid}/folders/apply-presets").json()
    f2 = client.post(f"/api/assets/{pid}/folders/apply-presets").json()
    assert len(f1) == 8
    assert len(f2) == 8

    # Multi-file upload: PNG + TTF font + GLB + CUBE LUT + MP4 fake range bytes
    png_bytes = _make_sample_png_bytes()
    lut_bytes = b'TITLE "Mithra Warm Kodak"\nLUT_3D_SIZE 33\n0.0 0.0 0.0\n'
    glb_bytes = b"glTF\x02\x00\x00\x00\x14\x00\x00\x00" + b"\x00" * 20
    ttf_bytes = b"\x00\x01\x00\x00" + b"\x00" * 40
    mp4_bytes = b"0123456789ABCDEF" * 4

    up = client.post(
        f"/api/assets/{pid}/upload",
        data={"folder": "Characters", "allow_duplicate": "false"},
        files=[
            ("files", ("hero_ref.png", png_bytes, "image/png")),
            ("files", ("MithraTitle.ttf", ttf_bytes, "font/ttf")),
            ("files", ("kettle.glb", glb_bytes, "model/gltf-binary")),
            ("files", ("chai_grade.cube", lut_bytes, "text/plain")),
            ("files", ("plate.mp4", mp4_bytes, "video/mp4")),
        ],
    )
    assert up.status_code == 200
    data = up.json()
    assert data["uploaded_count"] == 5
    by_name = {a["filename"]: a for a in data["uploaded"]}

    assert by_name["hero_ref.png"]["category"] == "image"
    meta_png = json.loads(by_name["hero_ref.png"]["metadata_json"])
    assert meta_png["width"] == 64 and meta_png["height"] == 64
    assert len(meta_png["dominant_colors"]) >= 1
    assert by_name["hero_ref.png"]["thumb_url"].endswith("/thumb")

    assert by_name["MithraTitle.ttf"]["category"] == "font"
    assert by_name["kettle.glb"]["category"] == "model_3d"
    assert by_name["chai_grade.cube"]["category"] == "lut"
    assert json.loads(by_name["chai_grade.cube"]["metadata_json"])["lut_title"] == "Mithra Warm Kodak"
    assert by_name["plate.mp4"]["category"] == "video"

    # Duplicate detection blocks repeat upload when allow_duplicate=false
    dup_up = client.post(
        f"/api/assets/{pid}/upload",
        data={"allow_duplicate": "false"},
        files=[("files", ("hero_copy.png", png_bytes, "image/png"))],
    ).json()
    assert dup_up["uploaded_count"] == 0
    assert dup_up["duplicate_count"] == 1

    # Disallowed executable extension rejected cleanly
    bad_up = client.post(
        f"/api/assets/{pid}/upload",
        files=[("files", ("malware.exe", b"MZ", "application/octet-stream"))],
    )
    assert bad_up.status_code == 400

    # Thumb + MIME + HTTP Range 206 streaming
    thumb_resp = client.get(by_name["hero_ref.png"]["thumb_url"])
    assert thumb_resp.status_code == 200
    assert thumb_resp.headers["content-type"].startswith("image/webp")

    glb_resp = client.get(by_name["kettle.glb"]["file_url"])
    assert glb_resp.status_code == 200
    assert glb_resp.headers["content-type"].startswith("model/gltf-binary")

    ttf_resp = client.get(by_name["MithraTitle.ttf"]["file_url"])
    assert ttf_resp.status_code == 200
    assert ttf_resp.headers["content-type"].startswith("font/ttf")

    range_resp = client.get(by_name["plate.mp4"]["file_url"], headers={"Range": "bytes=0-15"})
    assert range_resp.status_code == 206
    assert range_resp.headers["content-range"] == f"bytes 0-15/{len(mp4_bytes)}"
    assert range_resp.content == mp4_bytes[:16]

    # Scan local assets/ folder discovers unindexed binary without duplicating existing rows
    dropped = cfg.PROJECTS_DIR / slug / "assets" / "Locations" / "hostel_drop.png"
    dropped.parent.mkdir(parents=True, exist_ok=True)
    dropped.write_bytes(png_bytes)

    scan1 = client.post(f"/api/assets/{pid}/scan-local").json()
    assert scan1["discovered_count"] == 1
    assert scan1["assets"][0]["folder"] == "Locations"
    scan2 = client.post(f"/api/assets/{pid}/scan-local").json()
    assert scan2["discovered_count"] == 0

    # Link hero_ref.png to Scene 1 and verify backlinks + safe delete guard
    png_id = by_name["hero_ref.png"]["id"]
    client.post(
        f"/api/assets/{png_id}/links",
        json={"linked_entity_type": "scene", "linked_entity_id": sc["id"]},
    ).raise_for_status()
    bl = client.get(f"/api/assets/{pid}/{png_id}/backlinks").json()["backlinks"]
    assert len(bl) == 1
    assert "Sc 1" in bl[0]["entity_label"]

    # Bulk tag + move + delete guard
    client.post(
        f"/api/assets/{pid}/bulk",
        json={"asset_ids": [png_id], "action": "add_tags", "tags": ["chai", "hero"]},
    ).raise_for_status()
    blocked_del = client.post(
        f"/api/assets/{pid}/bulk",
        json={"asset_ids": [png_id], "action": "delete", "force_unlink": False},
    )
    assert blocked_del.status_code == 409

    # Download ZIP bundle
    z_resp = client.post(f"/api/assets/{pid}/download-zip", json={"asset_ids": [png_id, by_name["kettle.glb"]["id"]]})
    assert z_resp.status_code == 200
    zf = zipfile.ZipFile(io.BytesIO(z_resp.content))
    assert len(zf.namelist()) == 2

    # Reveal rejects invalid IDs and resolves valid asset cleanly
    assert client.post(f"/api/assets/{pid}/nonexistent-id/reveal").status_code == 404
    rev = client.post(f"/api/assets/{pid}/{png_id}/reveal")
    assert rev.status_code == 200
    assert "hero_ref.png" in rev.json()["path"]

    # Force unlink deletes cleanly
    ok_del = client.post(
        f"/api/assets/{pid}/bulk",
        json={"asset_ids": [png_id], "action": "delete", "force_unlink": True},
    )
    assert ok_del.status_code == 200
    assert ok_del.json()["deleted_count"] == 1
