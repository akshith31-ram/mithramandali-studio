"""MITHRAMANDALI STUDIO — Fast Cold-Start Local-First Windows Desktop Launcher.

- Skips redundant Alembic imports/runs on every launch via a 1ms raw sqlite3 check.
- Opens the dark pywebview splash window immediately while uvicorn boots in parallel.
- Polls http://127.0.0.1:<port>/api/health every 50ms (never localhost) and loads the
  bundled studio UI the millisecond the backend responds 200 OK.
- Redirects stdout/stderr safely under pythonw.exe and logs crashes with MessageBoxW.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
from pathlib import Path

STUDIO_ROOT = Path(__file__).resolve().parent
BACKEND_DIR = STUDIO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

PREFERRED_PORT = 8765
HOST = "127.0.0.1"

SPLASH_HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MITHRAMANDALI STUDIO</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    height: 100%; width: 100%;
    background:
      radial-gradient(circle at 50% 45%, rgba(209, 167, 90, 0.09) 0%, rgba(143, 23, 27, 0.07) 32%, transparent 66%),
      #0B0B0D;
    color: #F4F1EA;
    font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
    display: flex; align-items: center; justify-content: center;
    overflow: hidden;
    user-select: none;
    box-shadow: inset 0 0 180px rgba(0, 0, 0, 0.85);
  }
  .wrap { text-align: center; width: 420px; padding: 0 24px; position: relative; }
  .logo-stage {
    position: relative;
    display: inline-block;
    overflow: hidden;
    margin-bottom: 24px;
    border-radius: 6px;
  }
  .logo-img {
    width: 260px; max-width: 100%; height: auto;
    display: block;
    object-fit: contain;
    filter: drop-shadow(0 10px 30px rgba(0, 0, 0, 0.72));
  }
  .logo-stage::after {
    content: '';
    position: absolute;
    inset: -20% -60%;
    background: linear-gradient(
      115deg,
      transparent 35%,
      rgba(209, 167, 90, 0.22) 48%,
      rgba(221, 85, 85, 0.16) 53%,
      transparent 66%
    );
    animation: sheen 2.4s ease-in-out infinite;
    pointer-events: none;
  }
  @keyframes sheen {
    0% { transform: translateX(-60%); }
    100% { transform: translateX(60%); }
  }
  .track {
    width: 260px; max-width: 100%; height: 2px; margin: 0 auto 14px;
    background: #1E2028; border-radius: 2px;
    overflow: hidden; position: relative;
  }
  .bar {
    position: absolute; top: 0; left: -40%; width: 40%; height: 100%;
    background: linear-gradient(90deg, #8F171B, #D1A75A, #8F171B);
    animation: slide 1.1s ease-in-out infinite;
  }
  @keyframes slide {
    0% { left: -40%; }
    100% { left: 100%; }
  }
  .cue {
    font-family: 'JetBrains Mono', 'Cascadia Mono', Consolas, monospace;
    font-size: 10px;
    letter-spacing: 0.22em;
    color: #B4B8C4;
    text-transform: uppercase;
    min-height: 14px;
  }
  .err {
    margin-top: 16px; font-size: 11px; color: #F87171; display: none;
    line-height: 1.5;
  }
</style>
</head>
<body>
  <div class="wrap">
    <div class="logo-stage">__LOGO_TAG__</div>
    <div class="track"><div class="bar"></div></div>
    <div id="cue" class="cue">INITIALIZING LOCAL VAULT...</div>
    <div id="err" class="err"></div>
  </div>
  <script>
    (function () {
      var cues = ['INITIALIZING LOCAL VAULT...', 'LOADING SOUNDSTAGE...', 'ROLLING...'];
      var idx = 0;
      var el = document.getElementById('cue');
      setInterval(function () {
        idx = (idx + 1) % cues.length;
        if (el) el.textContent = cues[idx];
      }, 1100);
    })();
  </script>
</body>
</html>
"""


def _build_splash_html() -> str:
    logo_path = STUDIO_ROOT / "assets" / "brand_logo.png"
    if logo_path.exists():
        try:
            b64 = base64.b64encode(logo_path.read_bytes()).decode("ascii")
            tag = f'<img class="logo-img" src="data:image/png;base64,{b64}" alt="MITHRAMANDALI STUDIO" />'
            return SPLASH_HTML_TEMPLATE.replace("__LOGO_TAG__", tag)
        except Exception:
            pass
    fallback = '<div style="font-size:16px;font-weight:600;letter-spacing:0.24em;margin-bottom:20px;">MITHRAMANDALI STUDIO</div>'
    return SPLASH_HTML_TEMPLATE.replace("__LOGO_TAG__", fallback)


def _set_app_user_model_id() -> None:
    try:
        import ctypes

        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Mithramandali.Studio.Desktop")
    except Exception:
        pass


def _apply_window_icon(title: str = "MITHRAMANDALI STUDIO", logger=None) -> bool:
    """Apply assets/mithramandali_studio.ico to the native HWND via Win32 LoadImageW + WM_SETICON."""
    ico_path = STUDIO_ROOT / "assets" / "mithramandali_studio.ico"
    if not ico_path.exists():
        return False
    try:
        import ctypes

        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, title)
        if not hwnd:
            return False
        IMAGE_ICON = 1
        LR_LOADFROMFILE = 0x0010
        WM_SETICON = 0x0080
        ICON_SMALL = 0
        ICON_BIG = 1
        hicon_big = user32.LoadImageW(None, str(ico_path), IMAGE_ICON, 256, 256, LR_LOADFROMFILE)
        hicon_small = user32.LoadImageW(None, str(ico_path), IMAGE_ICON, 32, 32, LR_LOADFROMFILE)
        if hicon_big:
            user32.SendMessageW(hwnd, WM_SETICON, ICON_BIG, hicon_big)
        if hicon_small:
            user32.SendMessageW(hwnd, WM_SETICON, ICON_SMALL, hicon_small)
        if logger:
            logger.info("Applied custom Win32 window/taskbar icon (hwnd=%s).", hwnd)
        return bool(hicon_big or hicon_small)
    except Exception as exc:
        if logger:
            logger.warning("Could not apply custom window icon: %s", exc)
        return False


class _SafeLogStream(io.TextIOBase):
    """Thread-safe file-backed stream for pythonw.exe where stdout/stderr are None."""

    def __init__(self, log_path: Path) -> None:
        self._path = log_path
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._file = open(self._path, "a", encoding="utf-8", errors="replace", buffering=1)

    def writable(self) -> bool:
        return True

    def isatty(self) -> bool:
        return False

    def write(self, s: str) -> int:
        if not s:
            return 0
        with self._lock:
            try:
                self._file.write(s)
                self._file.flush()
            except Exception:
                pass
        return len(s)

    def flush(self) -> None:
        with self._lock:
            try:
                self._file.flush()
            except Exception:
                pass

    def close(self) -> None:
        with self._lock:
            try:
                self._file.close()
            except Exception:
                pass


def _redirect_std_streams(log_path: Path) -> _SafeLogStream | None:
    if sys.stdout is not None and sys.stderr is not None:
        return None
    stream = _SafeLogStream(log_path)
    if sys.stdout is None:
        sys.stdout = stream  # type: ignore[assignment]
    if sys.stderr is None:
        sys.stderr = stream  # type: ignore[assignment]
    return stream


def _find_free_port(preferred: int = PREFERRED_PORT) -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind((HOST, preferred))
            return preferred
        except OSError:
            pass
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind((HOST, 0))
        return int(s.getsockname()[1])


def _probe_health(port: int, timeout: float = 0.4) -> dict | None:
    url = f"http://{HOST}:{port}/api/health"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        return None
    return None


def _get_head_alembic_revision() -> str | None:
    """Fast pure-stdlib scan of backend/alembic/versions/*.py for the head revision ID."""
    versions_dir = BACKEND_DIR / "alembic" / "versions"
    if not versions_dir.exists():
        return None
    rev_re = re.compile(r'^revision(?:\s*:\s*[^=]+)?\s*=\s*["\']([^"\']+)["\']', re.MULTILINE)
    down_re = re.compile(r'^down_revision(?:\s*:\s*[^=]+)?\s*=\s*["\']([^"\']+)["\']', re.MULTILINE)
    revisions: set[str] = set()
    parents: set[str] = set()
    for path in versions_dir.glob("*.py"):
        try:
            txt = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        m_rev = rev_re.search(txt)
        if m_rev:
            revisions.add(m_rev.group(1))
        m_down = down_re.search(txt)
        if m_down:
            parents.add(m_down.group(1))
    heads = revisions - parents
    if len(heads) == 1:
        return next(iter(heads))
    return None


def _db_needs_migration(db_path: Path) -> tuple[bool, str | None, str | None]:
    """1ms raw sqlite3 check comparing alembic_version.version_num to head revision."""
    head = _get_head_alembic_revision()
    if not db_path.exists() or db_path.stat().st_size == 0:
        return True, None, head
    try:
        conn = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True, timeout=1.0)
        try:
            row = conn.execute("SELECT version_num FROM alembic_version LIMIT 1").fetchone()
            current = str(row[0]) if row and row[0] else None
        finally:
            conn.close()
    except Exception:
        return True, None, head
    if not head or current != head:
        return True, current, head
    return False, current, head


def _run_alembic_upgrade(logger, db_path: Path) -> None:
    needs_mig, current, head = _db_needs_migration(db_path)
    if not needs_mig:
        logger.info("Alembic fast-check OK (version=%s matches head); skipping alembic import.", current)
        return
    logger.info("Alembic migration needed (current=%s, head=%s); running upgrade head.", current, head)
    try:
        from alembic import command
        from alembic.config import Config

        alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        command.upgrade(alembic_cfg, "head")
        logger.info("Alembic schema migration completed at head.")
    except Exception as exc:
        logger.exception("Alembic upgrade head failed: %s", exc)


def _find_edge_exe() -> str | None:
    candidates = [
        shutil.which("msedge"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if c and Path(c).exists():
            return c
    return None


def _open_edge_app(url: str, profile_dir: Path, logger, server_thread: threading.Thread | None = None) -> bool:
    edge = _find_edge_exe()
    if not edge:
        return False
    profile_dir.mkdir(parents=True, exist_ok=True)
    args = [
        edge,
        f"--app={url}",
        f"--user-data-dir={profile_dir}",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1400,900",
    ]
    logger.info("Opening Edge app fallback: %s", " ".join(args))
    started = time.monotonic()
    proc = subprocess.Popen(args)
    exit_code = proc.wait()
    elapsed = time.monotonic() - started
    if server_thread is not None and elapsed < 5.0:
        logger.info(
            "Edge launcher exited quickly (code=%s, %.2fs) — keeping server alive.",
            exit_code,
            elapsed,
        )
        try:
            while server_thread.is_alive():
                time.sleep(1.0)
        except KeyboardInterrupt:
            pass
    return True


def _show_error_dialog(title: str, message: str) -> None:
    try:
        import ctypes

        ctypes.windll.user32.MessageBoxW(0, message, title, 0x10)
    except Exception:
        pass


def _focus_existing_window(title: str = "MITHRAMANDALI STUDIO") -> bool:
    try:
        import ctypes

        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, title)
        if hwnd:
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
            user32.SetForegroundWindow(hwnd)
            return True
    except Exception:
        pass
    return False


def _run_launcher() -> int:
    t0 = time.perf_counter()
    import app.config as cfg

    cfg.ensure_studio_directories()
    cfg.WEBVIEW_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    _redirect_std_streams(cfg.STUDIO_LOG_PATH)

    logger = cfg.get_studio_logger()
    lock_file = cfg.LOGS_DIR / "studio.lock"
    logger.info("Desktop launcher started (pid=%s, executable=%s)", os.getpid(), sys.executable)

    # 1. Single-instance check: focus existing window instead of spawning an orphaned one.
    if lock_file.exists():
        try:
            lock_data = json.loads(lock_file.read_text(encoding="utf-8"))
            existing_port = int(lock_data.get("port") or 0)
            health = _probe_health(existing_port) if existing_port else None
            if health and health.get("app") == "MITHRAMANDALI STUDIO":
                logger.info("Existing Studio instance detected on port %s.", existing_port)
                if _focus_existing_window("MITHRAMANDALI STUDIO"):
                    logger.info("Focused existing Studio window; exiting duplicate launcher.")
                    return 0
                url = f"http://{HOST}:{existing_port}"
                if not _open_edge_app(url, cfg.WEBVIEW_PROFILE_DIR, logger, server_thread=None):
                    import webbrowser

                    webbrowser.open(url)
                return 0
            lock_file.unlink(missing_ok=True)
        except Exception:
            lock_file.unlink(missing_ok=True)

    # 2. Pick free localhost port (127.0.0.1 only, preferred 8765) and reserve lockfile.
    port = _find_free_port(PREFERRED_PORT)
    url = f"http://{HOST}:{port}"
    try:
        lock_file.write_text(
            json.dumps({"pid": os.getpid(), "port": port, "data_root": str(cfg.DATA_ROOT)}),
            encoding="utf-8",
        )
    except Exception:
        pass

    server_holder: dict[str, object] = {"server": None, "error": None}
    backend_ready = threading.Event()
    stop_event = threading.Event()

    def _boot_backend() -> None:
        try:
            # Non-destructive first-run migration if target DB is missing.
            if not cfg.DB_PATH.exists() or cfg.DB_PATH.stat().st_size == 0:
                mig = cfg.migrate_legacy_data_if_needed()
                if mig.get("migrated"):
                    logger.info("Migrated legacy data into %s: %s", cfg.DATA_ROOT, mig.get("copied"))

            # 1ms sqlite3 check; skips importing Alembic when already at head.
            _run_alembic_upgrade(logger, cfg.DB_PATH)

            import uvicorn
            from app.main import app as fastapi_app

            uv_config = uvicorn.Config(
                fastapi_app,
                host=HOST,
                port=port,
                log_level="warning",
                log_config=None,
                use_colors=False,
                access_log=False,
            )
            server = uvicorn.Server(uv_config)
            server_holder["server"] = server
            logger.info("Starting uvicorn server at %s (elapsed=%.3fs)", url, time.perf_counter() - t0)
            server.run()
        except Exception as exc:
            server_holder["error"] = traceback.format_exc()
            logger.exception("Backend startup thread failed: %s", exc)

    server_thread = threading.Thread(target=_boot_backend, name="mithramandali-uvicorn", daemon=True)
    server_thread.start()

    # Set explicit AppUserModelID BEFORE creating window so Windows Taskbar uses our icon.
    _set_app_user_model_id()

    # 3. Open pywebview splash window IMMEDIATELY while uvicorn boots in parallel.
    try:
        import webview

        window = webview.create_window(
            "MITHRAMANDALI STUDIO",
            html=_build_splash_html(),
            width=1400,
            height=900,
            min_size=(1024, 680),
            background_color="#0B0B0D",
        )

        def _poll_and_load() -> None:
            icon_applied = False
            deadline = time.perf_counter() + 30.0
            while not stop_event.is_set() and time.perf_counter() < deadline:
                if not icon_applied:
                    icon_applied = _apply_window_icon("MITHRAMANDALI STUDIO", logger)
                if server_holder["error"]:
                    try:
                        window.evaluate_js(
                            "var el=document.getElementById('err'); if(el){el.style.display='block';el.textContent='Local server failed to start. Check logs/studio.log.';}"
                        )
                    except Exception:
                        pass
                    return
                data = _probe_health(port, timeout=0.35)
                if data and data.get("status") == "ok":
                    if not icon_applied:
                        icon_applied = _apply_window_icon("MITHRAMANDALI STUDIO", logger)
                    backend_ready.set()
                    logger.info("Backend healthy on %s (cold_boot=%.3fs); loading UI.", url, time.perf_counter() - t0)
                    try:
                        window.load_url(f"{url}/?v={int(time.time())}")
                    except Exception as exc:
                        logger.warning("window.load_url failed: %s", exc)
                    return
                time.sleep(0.05)

        webview.start(
            func=_poll_and_load,
            private_mode=False,
            storage_path=str(cfg.WEBVIEW_PROFILE_DIR),
        )
    except Exception as exc:
        logger.exception("pywebview launch failed (%s); falling back to Edge --app.", exc)
        # Wait briefly for backend before launching Edge fallback
        deadline = time.perf_counter() + 25.0
        while time.perf_counter() < deadline and not server_holder["error"]:
            data = _probe_health(port, timeout=0.35)
            if data and data.get("status") == "ok":
                break
            time.sleep(0.05)
        if not _open_edge_app(url, cfg.WEBVIEW_PROFILE_DIR, logger, server_thread=server_thread):
            import webbrowser

            webbrowser.open(url)
            try:
                while server_thread.is_alive():
                    time.sleep(1.0)
            except KeyboardInterrupt:
                pass
    finally:
        stop_event.set()
        logger.info("Shutting down MITHRAMANDALI STUDIO server on port %s.", port)
        srv = server_holder.get("server")
        if srv is not None:
            setattr(srv, "should_exit", True)
        server_thread.join(timeout=5.0)
        try:
            if lock_file.exists():
                lock_data = json.loads(lock_file.read_text(encoding="utf-8"))
                if int(lock_data.get("pid") or 0) == os.getpid():
                    lock_file.unlink(missing_ok=True)
        except Exception:
            pass

    return 0


def main() -> int:
    fallback_log = Path.home() / "Documents" / "MithramandaliStudio" / "logs" / "studio.log"
    stream = _redirect_std_streams(fallback_log)
    try:
        return _run_launcher()
    except Exception:
        tb = traceback.format_exc()
        try:
            fallback_log.parent.mkdir(parents=True, exist_ok=True)
            with open(fallback_log, "a", encoding="utf-8") as f:
                f.write(f"\n[FATAL CRASH] {time.strftime('%Y-%m-%d %H:%M:%S')}\n{tb}\n")
        except Exception:
            pass
        _show_error_dialog(
            "MITHRAMANDALI STUDIO - Startup Error",
            f"Studio failed to start.\n\nSee log:\n{fallback_log}\n\n{tb[-600:]}",
        )
        return 1
    finally:
        if stream is not None:
            stream.flush()


if __name__ == "__main__":
    raise SystemExit(main())
