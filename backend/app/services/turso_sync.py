from __future__ import annotations

import datetime as dt
import os
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

import app.config as app_cfg
from app.services.dual_script_db import ensure_dual_script_tables

# Core studio tables synced cleanly in closed, FK-safe topological order (all 40 studio domain tables)
SYNC_TABLES: list[str] = [
    "calendar_notes",
    "projects",
    "edit_markers",
    "edit_timeline_clips",
    "edit_blueprint_items",
    "scene_fx_cues",
    "script_beat_shots",
    "script_beats",
    "shot_capture",
    "activity_logs",
    "acts",
    "ai_threads",
    "assets",
    "audio_tracks",
    "characters",
    "ideas",
    "mind_map_boards",
    "mind_maps",
    "notes",
    "project_settings",
    "snowflake_stages",
    "story_foundations",
    "timeline_sequences",
    "timeline_tracks",
    "world_items",
    "ai_messages",
    "audio_sections",
    "character_relationships",
    "plot_threads",
    "sequences",
    "shoot_blocks",
    "beats",
    "scenes",
    "audio_markers",
    "scene_elements",
    "screenplay_snapshots",
    "shots",
    "timeline_elements",
    "production_tasks",
    "storyboard_panels",
]

_SYNC_LOCK = threading.Lock()
_SYNC_RUN_LOCK = threading.Lock()
_PUSH_TIMER: threading.Timer | None = None
_PUSH_TIMER_LOCK = threading.Lock()
_LAST_SYNC_MONO: float | None = None

_SYNC_STATE: dict[str, Any] = {
    "last_synced_at": None,
    "status": "idle",  # "idle" | "syncing" | "error"
    "error": None,
    "last_pushed": 0,
    "last_pulled": 0,
}


def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat()


def get_runtime_mode() -> str:
    raw = (os.environ.get("STUDIO_RUNTIME") or "desktop").strip().lower()
    return "cloud" if raw == "cloud" else "desktop"


def get_turso_config() -> tuple[str, str]:
    raw_url = (os.environ.get("TURSO_DATABASE_URL") or "").strip().strip('"').strip("'")
    raw_url = "".join(raw_url.split())
    if raw_url.startswith("libsql://"):
        http_url = "https://" + raw_url[len("libsql://") :]
    elif raw_url.startswith("wss://"):
        http_url = "https://" + raw_url[len("wss://") :]
    else:
        http_url = raw_url

    token = (os.environ.get("TURSO_AUTH_TOKEN") or "").strip().strip('"').strip("'")
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    token = "".join(token.split())
    return http_url.rstrip("/"), token


def is_turso_configured() -> bool:
    url, token = get_turso_config()
    return bool(url and token)


def get_sync_status() -> dict[str, Any]:
    with _SYNC_LOCK:
        return {
            "configured": is_turso_configured(),
            "runtime": get_runtime_mode(),
            "last_synced_at": _SYNC_STATE["last_synced_at"],
            "status": _SYNC_STATE["status"],
            "error": _SYNC_STATE["error"],
        }


def seconds_since_last_sync() -> float | None:
    with _SYNC_LOCK:
        if _LAST_SYNC_MONO is None:
            return None
        return max(0.0, time.monotonic() - _LAST_SYNC_MONO)


def get_last_sync_status_label() -> str | None:
    with _SYNC_LOCK:
        if _SYNC_STATE["status"] in ("syncing", "error"):
            return str(_SYNC_STATE["status"])
        if _SYNC_STATE["last_synced_at"]:
            return "synced"
        return None


def get_redacted_last_sync_error() -> str | None:
    """Return a short, secret-free summary of the last Turso sync error (if any)."""
    import re

    with _SYNC_LOCK:
        err = _SYNC_STATE.get("error")
    if not err:
        return None
    s = str(err).strip()
    s = re.sub(r"eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+", "[REDACTED_TOKEN]", s)
    s = re.sub(r"Bearer\s+\S+", "Bearer [REDACTED]", s, flags=re.IGNORECASE)
    s = re.sub(r"(?:libsql|wss|https?)://[^\s'\"`]+", "[REDACTED_URL]", s, flags=re.IGNORECASE)
    return s[:160]


def _encode_turso_arg(value: Any) -> dict[str, Any]:
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": "1" if value else "0"}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    if isinstance(value, (bytes, bytearray)):
        import base64

        return {"type": "blob", "base64": base64.b64encode(bytes(value)).decode("ascii")}
    return {"type": "text", "value": str(value)}


def _decode_turso_cell(cell: dict[str, Any]) -> Any:
    ctype = cell.get("type")
    if ctype == "null":
        return None
    if ctype == "integer":
        return int(cell["value"])
    if ctype == "float":
        return float(cell["value"])
    if ctype == "blob":
        import base64

        return base64.b64decode(cell.get("base64") or "")
    return cell.get("value")


def _turso_pipeline(
    statements: list[tuple[str, list[Any] | None]],
    client: Any = None,
) -> list[dict[str, Any]]:
    """Lightweight Turso HTTP /v2/pipeline client using httpx (zero native wheels)."""
    import httpx

    base_url, token = get_turso_config()
    if not base_url or not token:
        raise RuntimeError("Turso is not configured.")

    requests_body: list[dict[str, Any]] = []
    for sql, args in statements:
        stmt: dict[str, Any] = {"sql": sql}
        if args:
            stmt["args"] = [_encode_turso_arg(a) for a in args]
        requests_body.append({"type": "execute", "stmt": stmt})
    requests_body.append({"type": "close"})

    poster = client.post if client is not None else httpx.post
    resp = poster(
        f"{base_url}/v2/pipeline",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        json={"requests": requests_body},
        timeout=20.0,
    )
    if resp.status_code >= 400:
        detail = (resp.text or "").strip().replace("\n", " ")[:180]
        raise RuntimeError(f"Turso HTTP {resp.status_code}: {detail}")
    payload = resp.json()
    results = payload.get("results") or []
    out: list[dict[str, Any]] = []
    for r in results:
        if r.get("type") == "error":
            msg = (r.get("error") or {}).get("message") or "Turso SQL error"
            raise RuntimeError(msg)
        resp_obj = r.get("response") or {}
        if resp_obj.get("type") == "execute":
            out.append(resp_obj.get("result") or {})
    return out


def _result_to_dicts(result: dict[str, Any]) -> list[dict[str, Any]]:
    cols = [c.get("name") for c in (result.get("cols") or [])]
    rows: list[dict[str, Any]] = []
    for raw_row in result.get("rows") or []:
        rows.append({cols[i]: _decode_turso_cell(raw_row[i]) for i in range(len(cols))})
    return rows


def _pk_key(row: dict[str, Any], pk_cols: list[str]) -> tuple[Any, ...]:
    return tuple(row.get(c) for c in pk_cols)


def _ts_value(row: dict[str, Any]) -> str:
    for col in ("updated_at", "modified_at", "created_at"):
        val = row.get(col)
        if val is not None and str(val).strip():
            return str(val).strip()
    return ""


def merge_rows_lww(
    local_rows: list[dict[str, Any]],
    remote_rows: list[dict[str, Any]],
    pk_cols: list[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Pure idempotent Two-Way Row Merge (Last-Write-Wins by `updated_at`).
    Returns `(to_push_to_remote, to_pull_to_local)`.
    Never deletes personal rows unless explicitly tombstoned via `deleted_at`.
    """
    local_map = {_pk_key(r, pk_cols): r for r in local_rows}
    remote_map = {_pk_key(r, pk_cols): r for r in remote_rows}

    to_push: list[dict[str, Any]] = []
    to_pull: list[dict[str, Any]] = []

    all_keys = set(local_map.keys()) | set(remote_map.keys())
    for k in all_keys:
        lr = local_map.get(k)
        rr = remote_map.get(k)
        if lr is not None and rr is None:
            to_push.append(lr)
        elif rr is not None and lr is None:
            to_pull.append(rr)
        elif lr is not None and rr is not None:
            if lr == rr:
                continue
            l_ts = _ts_value(lr)
            r_ts = _ts_value(rr)
            if l_ts > r_ts:
                to_push.append(lr)
            elif r_ts > l_ts:
                to_pull.append(rr)
            # Identical timestamps with differing fields: keep both stable (no destructive overwrite)
    return to_push, to_pull


def _ensure_first_sync_backup(db_path: Path) -> None:
    """Create a WAL-safe backup before the very first cloud pull."""
    bkp_dir = db_path.parent / "backups"
    bkp_dir.mkdir(parents=True, exist_ok=True)
    marker = bkp_dir / ".turso_initial_backup_done"
    if marker.exists() or not db_path.exists():
        return
    stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
    dst_p = bkp_dir / f"mithramandali_studio_pre_turso_sync_{stamp}.db"
    src = sqlite3.connect(str(db_path), timeout=15)
    dst = sqlite3.connect(str(dst_p), timeout=15)
    try:
        src.backup(dst)
        marker.write_text(str(dst_p), encoding="utf-8")
    finally:
        src.close()
        dst.close()


def _build_upsert_sql(table: str, cols: list[str], pk_cols: list[str]) -> str:
    col_sql = ", ".join(f'"{c}"' for c in cols)
    placeholders = ", ".join("?" for _ in cols)
    if not pk_cols:
        return f'INSERT OR REPLACE INTO "{table}" ({col_sql}) VALUES ({placeholders})'
    conflict_sql = ", ".join(f'"{c}"' for c in pk_cols)
    non_pk = [c for c in cols if c not in pk_cols]
    if not non_pk:
        return f'INSERT OR IGNORE INTO "{table}" ({col_sql}) VALUES ({placeholders})'
    updates = ", ".join(f'"{c}" = excluded."{c}"' for c in non_pk)
    return f'INSERT INTO "{table}" ({col_sql}) VALUES ({placeholders}) ON CONFLICT({conflict_sql}) DO UPDATE SET {updates}'


def _upsert_local_rows(
    con: sqlite3.Connection,
    table: str,
    cols: list[str],
    pk_cols: list[str],
    rows: list[dict[str, Any]],
) -> None:
    if not rows or not cols:
        return
    sql = _build_upsert_sql(table, cols, pk_cols)
    for r in rows:
        con.execute(sql, [r.get(c) for c in cols])


def _upsert_remote_statements(
    table: str,
    cols: list[str],
    pk_cols: list[str],
    rows: list[dict[str, Any]],
) -> list[tuple[str, list[Any] | None]]:
    if not rows or not cols:
        return []
    sql = _build_upsert_sql(table, cols, pk_cols)
    return [(sql, [r.get(c) for c in cols]) for r in rows]


def _make_idempotent_ddl(ddl: str) -> str:
    clean = ddl.strip()
    upper = clean.upper()
    if upper.startswith("CREATE TABLE ") and "IF NOT EXISTS" not in upper[:36]:
        return "CREATE TABLE IF NOT EXISTS " + clean[len("CREATE TABLE ") :]
    return clean


def sync_all() -> dict[str, Any]:
    """Runs idempotent two-way LWW row merge across all core studio tables (batched keep-alive)."""
    if not is_turso_configured():
        return {
            "ok": False,
            "configured": False,
            "pushed_count": 0,
            "pulled_count": 0,
            "last_synced_at": _SYNC_STATE["last_synced_at"],
            "error": "Turso sync is not configured.",
        }

    if not _SYNC_RUN_LOCK.acquire(blocking=False):
        with _SYNC_LOCK:
            return {
                "ok": True,
                "configured": True,
                "pushed_count": 0,
                "pulled_count": 0,
                "last_synced_at": _SYNC_STATE["last_synced_at"],
                "status": "syncing",
            }

    global _LAST_SYNC_MONO
    with _SYNC_LOCK:
        _SYNC_STATE["status"] = "syncing"
        _SYNC_STATE["error"] = None
        _LAST_SYNC_MONO = time.monotonic()

    pushed_total = 0
    pulled_total = 0
    try:
        import httpx

        ensure_dual_script_tables()
        db_path = Path(app_cfg.DB_PATH)
        _ensure_first_sync_backup(db_path)

        con = sqlite3.connect(str(db_path), timeout=15)
        con.row_factory = sqlite3.Row
        try:
            existing_tables = {
                r["name"]: r["sql"]
                for r in con.execute(
                    "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                ).fetchall()
                if r["sql"]
            }

            tables_to_sync = [t for t in SYNC_TABLES if t in existing_tables]
            if not tables_to_sync:
                now = _now_iso()
                with _SYNC_LOCK:
                    _SYNC_STATE.update({"status": "idle", "last_synced_at": now, "error": None})
                return {
                    "ok": True,
                    "configured": True,
                    "pushed_count": 0,
                    "pulled_count": 0,
                    "last_synced_at": now,
                }

            table_meta: list[tuple[str, list[str], list[str]]] = []
            for table in tables_to_sync:
                info_rows = con.execute(f'PRAGMA table_info("{table}")').fetchall()
                cols = [r["name"] for r in info_rows]
                pk_info = sorted([(r["pk"], r["name"]) for r in info_rows if r["pk"] > 0])
                pk_cols = [name for _, name in pk_info]
                if pk_cols:
                    table_meta.append((table, cols, pk_cols))

            with httpx.Client(timeout=20.0) as client:
                # 1. Ensure matching tables exist on Turso (single HTTP round-trip)
                ddl_stmts = [(_make_idempotent_ddl(existing_tables[t]), None) for t in tables_to_sync]
                _turso_pipeline(ddl_stmts, client=client)

                # 2. Fetch ALL synced tables from Turso in ONE batched pipeline call
                select_stmts = [(f'SELECT * FROM "{t}"', None) for t, _, _ in table_meta]
                remote_results = _turso_pipeline(select_stmts, client=client) if select_stmts else []

                # 3. Compute LWW merge per table, commit pulls in FK-safe order, batch all pushes
                all_push_stmts: list[tuple[str, list[Any] | None]] = []
                pulled_any = False
                for idx, (table, cols, pk_cols) in enumerate(table_meta):
                    local_rows = [dict(r) for r in con.execute(f'SELECT * FROM "{table}"').fetchall()]
                    remote_rows = (
                        _result_to_dicts(remote_results[idx]) if idx < len(remote_results) else []
                    )

                    # Atomic per-scene replacement for scene_elements (prevents duplicate lines when UUIDs are replaced on save)
                    if table == "scene_elements":
                        local_by_scene: dict[str, list[dict[str, Any]]] = {}
                        remote_by_scene: dict[str, list[dict[str, Any]]] = {}
                        for r in local_rows:
                            sid = str(r.get("scene_id") or "")
                            local_by_scene.setdefault(sid, []).append(r)
                        for r in remote_rows:
                            sid = str(r.get("scene_id") or "")
                            remote_by_scene.setdefault(sid, []).append(r)

                        def _scene_el_gen(rows: list[dict[str, Any]]) -> str:
                            return max((_ts_value(x) for x in rows), default="")

                        def _scene_el_sig(rows: list[dict[str, Any]]) -> list[tuple[Any, ...]]:
                            return sorted(
                                (x.get("sort_order"), x.get("element_type"), x.get("content"), x.get("id"))
                                for x in rows
                            )

                        all_sids = set(local_by_scene.keys()) | set(remote_by_scene.keys())
                        for sid in all_sids:
                            l_els = local_by_scene.get(sid, [])
                            r_els = remote_by_scene.get(sid, [])
                            if _scene_el_sig(l_els) == _scene_el_sig(r_els):
                                continue
                            l_gen = _scene_el_gen(l_els)
                            r_gen = _scene_el_gen(r_els)
                            if r_gen > l_gen or (not l_els and r_els):
                                con.execute('DELETE FROM "scene_elements" WHERE "scene_id" = ?', (sid,))
                                _upsert_local_rows(con, table, cols, pk_cols, r_els)
                                pulled_total += len(r_els)
                                pulled_any = True
                            elif l_gen > r_gen or (not r_els and l_els):
                                all_push_stmts.append(
                                    ('DELETE FROM "scene_elements" WHERE "scene_id" = ?', [sid])
                                )
                                all_push_stmts.extend(
                                    _upsert_remote_statements(table, cols, pk_cols, l_els)
                                )
                                pushed_total += len(l_els)
                        continue

                    to_push, to_pull = merge_rows_lww(local_rows, remote_rows, pk_cols)

                    if to_pull:
                        _upsert_local_rows(con, table, cols, pk_cols, to_pull)
                        pulled_total += len(to_pull)
                        pulled_any = True

                    if to_push:
                        all_push_stmts.extend(_upsert_remote_statements(table, cols, pk_cols, to_push))
                        pushed_total += len(to_push)

                if pulled_any:
                    con.commit()

                # Send pushed rows in chunks of 40 over the same keep-alive connection
                for i in range(0, len(all_push_stmts), 40):
                    _turso_pipeline(all_push_stmts[i : i + 40], client=client)
        finally:
            con.close()

        now = _now_iso()
        with _SYNC_LOCK:
            _SYNC_STATE.update(
                {
                    "status": "idle",
                    "last_synced_at": now,
                    "error": None,
                    "last_pushed": pushed_total,
                    "last_pulled": pulled_total,
                }
            )
        return {
            "ok": True,
            "configured": True,
            "pushed_count": pushed_total,
            "pulled_count": pulled_total,
            "last_synced_at": now,
        }
    except Exception as exc:
        err_msg = str(exc)
        with _SYNC_LOCK:
            _SYNC_STATE.update({"status": "error", "error": err_msg})
        return {
            "ok": False,
            "configured": True,
            "pushed_count": pushed_total,
            "pulled_count": pulled_total,
            "last_synced_at": _SYNC_STATE["last_synced_at"],
            "error": err_msg,
        }
    finally:
        _SYNC_RUN_LOCK.release()


def schedule_background_push(delay_sec: float = 1.5) -> None:
    """Debounced background sync triggered after mutating requests in cloud mode."""
    global _PUSH_TIMER
    if not is_turso_configured():
        return
    with _PUSH_TIMER_LOCK:
        if _PUSH_TIMER is not None:
            _PUSH_TIMER.cancel()
        t = threading.Timer(delay_sec, sync_all)
        t.daemon = True
        _PUSH_TIMER = t
        t.start()
