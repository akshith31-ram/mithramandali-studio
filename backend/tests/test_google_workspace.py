from __future__ import annotations

import asyncio
import base64
import importlib
import json
import time
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app import config as studio_config
from app.main import app
from app.services.google_workspace.oauth_manager import GoogleOAuthManager
from app.services.google_workspace.tools import GOOGLE_WORKSPACE_TOOLS, execute_workspace_tool

om_mod = importlib.import_module("app.services.google_workspace.oauth_manager")
drv_mod = importlib.import_module("app.services.google_workspace.drive_service")
docs_mod = importlib.import_module("app.services.google_workspace.docs_service")
sh_mod = importlib.import_module("app.services.google_workspace.sheets_service")
cal_mod = importlib.import_module("app.services.google_workspace.calendar_service")
gmail_mod = importlib.import_module("app.services.google_workspace.gmail_service")
tsk_mod = importlib.import_module("app.services.google_workspace.tasks_service")


@pytest.fixture()
def isolated_oauth(tmp_path: Path, monkeypatch):
    mgr = GoogleOAuthManager()
    cfg_path = tmp_path / "gw_config.json"
    tok_path = tmp_path / "gw_tokens.json"

    monkeypatch.setattr(studio_config, "GOOGLE_CONFIG_PATH", cfg_path)
    monkeypatch.setattr(studio_config, "GOOGLE_TOKENS_PATH", tok_path)
    monkeypatch.setattr(om_mod, "oauth_manager", mgr)
    monkeypatch.setattr(drv_mod, "oauth_manager", mgr)
    monkeypatch.setattr(docs_mod, "oauth_manager", mgr)
    monkeypatch.setattr(sh_mod, "oauth_manager", mgr)
    monkeypatch.setattr(cal_mod, "oauth_manager", mgr)
    monkeypatch.setattr(gmail_mod, "oauth_manager", mgr)
    monkeypatch.setattr(tsk_mod, "oauth_manager", mgr)

    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-client-secret-value")
    monkeypatch.setenv("GOOGLE_REDIRECT_URI", "http://localhost:8000/api/google/oauth/callback")
    return mgr, cfg_path, tok_path


def test_incremental_oauth_url_and_secret_masking(isolated_oauth):
    mgr, _, _ = isolated_oauth
    status = mgr.get_public_status()
    assert status["configured"] is True
    assert status["has_client_secret"] is True
    assert "test-client-secret-value" not in json.dumps(status)

    res = mgr.build_authorization_url(services=["docs", "drive"])
    assert res["ok"] is True
    url = res["data"]["authorization_url"]
    assert "include_granted_scopes=true" in url
    assert "access_type=offline" in url
    assert "auth%2Fdrive" in url
    assert "auth%2Fdocuments" in url
    assert "gmail" not in url
    assert "calendar" not in url

    updated = mgr.save_config({"enabled_services": ["drive", "sheets"]})
    assert updated["enabled_services"]["sheets"] is True
    assert updated["enabled_services"]["gmail"] is False
    assert set(updated["enabled_service_list"]) == {"drive", "sheets"}


def test_request_auto_refreshes_on_401_and_retries_429(isolated_oauth, monkeypatch):
    mgr, _, tok_path = isolated_oauth
    tok_path.write_text(
        json.dumps(
            {
                "access_token": "expired_or_revoked_token",
                "refresh_token": "valid_refresh_token",
                "expires_at": int(time.time()) + 3600,
                "scope": "https://www.googleapis.com/auth/drive.file",
            }
        ),
        encoding="utf-8",
    )

    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append({"url": str(request.url), "auth": request.headers.get("Authorization")})
        if "oauth2.googleapis.com/token" in str(request.url):
            return httpx.Response(
                200,
                json={"access_token": "fresh_token_123", "expires_in": 3600, "scope": ""},
            )
        if request.headers.get("Authorization") == "Bearer expired_or_revoked_token":
            return httpx.Response(401, json={"error": {"message": "Invalid Credentials"}})
        fresh_hits = [c for c in calls if c["auth"] == "Bearer fresh_token_123"]
        if len(fresh_hits) == 1:
            return httpx.Response(429, headers={"Retry-After": "0"}, json={"error": {"message": "Rate limit"}})
        return httpx.Response(200, json={"files": [{"id": "file1", "name": "Script.pdf"}]})

    transport = httpx.MockTransport(handler)
    orig_client = httpx.AsyncClient

    class PatchedAsyncClient(orig_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(om_mod.httpx, "AsyncClient", PatchedAsyncClient)

    res = asyncio.run(drv_mod.drive_service.list_files(query="Script"))
    assert res["ok"] is True
    assert res["data"]["count"] == 1
    assert res["data"]["files"][0]["name"] == "Script.pdf"
    assert mgr.load_tokens()["access_token"] == "fresh_token_123"


def test_all_six_services_mock_contracts_and_safety_gates(isolated_oauth, monkeypatch):
    _, _, tok_path = isolated_oauth
    tok_path.write_text(
        json.dumps(
            {
                "access_token": "valid_tok",
                "refresh_token": "ref_tok",
                "expires_at": int(time.time()) + 3600,
                "scope": " ".join(
                    [
                        "https://www.googleapis.com/auth/drive",
                        "https://www.googleapis.com/auth/documents",
                        "https://www.googleapis.com/auth/spreadsheets",
                        "https://www.googleapis.com/auth/calendar",
                        "https://www.googleapis.com/auth/gmail.modify",
                        "https://www.googleapis.com/auth/tasks",
                    ]
                ),
            }
        ),
        encoding="utf-8",
    )

    recorded_requests: list[tuple[str, str, bytes]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        recorded_requests.append((request.method, str(request.url), request.content))
        url = str(request.url)

        if "upload/drive/v3/files" in url:
            return httpx.Response(200, json={"id": "up_1", "name": "notes.txt", "webViewLink": "https://drive.google.com/up_1"})
        if "drive/v3/files/f1" in url and request.method == "PATCH":
            return httpx.Response(200, json={"id": "f1", "name": "Renamed.pdf", "trashed": True})
        if "drive/v3/files" in url and request.method == "POST":
            return httpx.Response(200, json={"id": "fld_1", "name": "PreProduction", "webViewLink": "https://drive.google.com/fld_1"})
        if "docs.googleapis.com/v1/documents/doc1:batchUpdate" in url:
            return httpx.Response(200, json={"documentId": "doc1", "replies": [{}]})
        if "docs.googleapis.com/v1/documents/doc1" in url:
            return httpx.Response(
                200,
                json={
                    "documentId": "doc1",
                    "title": "Story Bible",
                    "body": {
                        "content": [
                            {
                                "endIndex": 15,
                                "paragraph": {
                                    "paragraphStyle": {"namedStyleType": "HEADING_1"},
                                    "elements": [{"textRun": {"content": "Act 1\n"}}],
                                },
                            },
                            {
                                "endIndex": 29,
                                "paragraph": {
                                    "elements": [{"textRun": {"content": "Opening hook\n"}}],
                                },
                            },
                        ]
                    },
                },
            )
        if "docs.googleapis.com/v1/documents" in url and request.method == "POST":
            return httpx.Response(200, json={"documentId": "doc1", "title": "Story Bible"})
        if "sheets.googleapis.com/v4/spreadsheets/sh1/values/" in url and request.method == "GET":
            return httpx.Response(200, json={"range": "ShotList!A1:B2", "values": [["Shot", "Lens"], ["1A", "35mm"]]})
        if "sheets.googleapis.com/v4/spreadsheets/sh1/values/" in url and request.method in ("POST", "PUT"):
            return httpx.Response(200, json={"updatedRange": "ShotList!A3:B3", "updatedRows": 1, "updates": {"updatedRows": 1}})
        if "sheets.googleapis.com/v4/spreadsheets" in url and request.method == "POST":
            return httpx.Response(200, json={"spreadsheetId": "sh1", "spreadsheetUrl": "https://sheets/sh1", "sheets": [{"properties": {"title": "ShotList"}}]})
        if "calendar/v3/freeBusy" in url:
            return httpx.Response(200, json={"timeMin": "2026-01-01T00:00:00Z", "timeMax": "2026-01-02T00:00:00Z", "calendars": {"primary": {"busy": []}}})
        if "calendar/v3/calendars/primary/events" in url and request.method == "POST":
            return httpx.Response(200, json={"id": "ev1", "summary": "Table Read", "htmlLink": "https://cal/ev1"})
        if "calendar/v3/calendars/primary/events" in url and request.method == "GET":
            return httpx.Response(200, json={"timeZone": "Asia/Kolkata", "items": [{"id": "ev1", "summary": "Table Read"}]})
        if "gmail/v1/users/me/threads" in url:
            return httpx.Response(200, json={"threads": []})
        if "gmail/v1/users/me/messages/m1" in url:
            b64_html = base64.urlsafe_b64encode(b"<div>Hello<br>World<script>evil()</script></div>").decode("ascii")
            return httpx.Response(
                200,
                json={
                    "id": "m1",
                    "threadId": "t1",
                    "payload": {
                        "mimeType": "text/html",
                        "headers": [{"name": "Subject", "value": "Call Sheet"}, {"name": "From", "value": "ad@studio.local"}],
                        "body": {"data": b64_html},
                    },
                },
            )
        if "gmail/v1/users/me/drafts" in url:
            return httpx.Response(200, json={"id": "dr1", "message": {"id": "m2"}})
        if "tasks/v1/lists/@default/tasks" in url and request.method == "POST":
            return httpx.Response(200, json={"id": "tsk1", "title": "Book location", "status": "needsAction"})
        if "tasks/v1/lists/@default/tasks/tsk1" in url and request.method == "PATCH":
            return httpx.Response(200, json={"id": "tsk1", "status": "completed"})
        return httpx.Response(404, json={"error": {"message": f"Unmocked: {request.method} {url}"}})

    transport = httpx.MockTransport(handler)
    orig_client = httpx.AsyncClient

    class PatchedAsyncClient(orig_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(om_mod.httpx, "AsyncClient", PatchedAsyncClient)

    async def _run_all():
        # Drive upload + safety check on delete
        up = await drv_mod.drive_service.upload_file(name="notes.txt", content_bytes=b"hello", mime_type="text/plain")
        assert up["ok"] is True
        assert (await drv_mod.drive_service.delete_file(file_id="f1", confirmed=False))["ok"] is False
        assert (await drv_mod.drive_service.delete_file(file_id="f1", confirmed=True))["ok"] is True

        # Docs read Markdown & batch_edit
        d_read = await docs_mod.docs_service.read_doc("doc1")
        assert d_read["ok"] is True
        assert "# Act 1" in d_read["data"]["markdown"]
        assert "Opening hook" in d_read["data"]["plainText"]

        # Sheets JSON record mapping & USER_ENTERED check
        s_read = await sh_mod.sheets_service.read_range(spreadsheet_id="sh1", range_a1="ShotList!A1:B2")
        assert s_read["ok"] is True
        assert s_read["data"]["rows"] == [{"Shot": "1A", "Lens": "35mm"}]
        s_app = await sh_mod.sheets_service.append_rows(spreadsheet_id="sh1", range_a1="ShotList!A:B", rows=[["1B", "=CONCAT(1,2)"]])
        assert s_app["ok"] is True
        assert any("valueInputOption=USER_ENTERED" in u for _, u, _ in recorded_requests)

        # Calendar
        ev = await cal_mod.calendar_service.create_event(
            summary="Table Read",
            start_iso="2026-12-20T10:00:00+05:30",
            end_iso="2026-12-20T11:00:00+05:30",
        )
        assert ev["ok"] is True
        fb = await cal_mod.calendar_service.check_free_busy(
            time_min="2026-12-20T00:00:00Z",
            time_max="2026-12-21T00:00:00Z",
        )
        assert fb["ok"] is True

        # Gmail HTML strip + strict send gate
        msg = await gmail_mod.gmail_service.read_message("m1")
        assert msg["ok"] is True
        assert "evil()" not in msg["data"]["bodyText"]
        assert "Hello" in msg["data"]["bodyText"] and "World" in msg["data"]["bodyText"]
        draft = await gmail_mod.gmail_service.create_draft(to="cast@example.com", subject="Draft", body_text="Ready")
        assert draft["ok"] is True
        blocked_send = await gmail_mod.gmail_service.send_message(to="cast@example.com", subject="Hi", body_text="Yo", confirmed=False)
        assert blocked_send["ok"] is False
        assert "confirmation" in blocked_send["error"].lower()

        # Tasks
        t_new = await tsk_mod.tasks_service.create_task(title="Book location", due_date="2026-12-22")
        assert t_new["ok"] is True
        t_done = await tsk_mod.tasks_service.complete_task(task_id="tsk1")
        assert t_done["ok"] is True

    asyncio.run(_run_all())


def test_ai_tool_registry_confirmation_enforcement():
    assert len(GOOGLE_WORKSPACE_TOOLS) >= 20

    async def _run():
        send_blocked = await execute_workspace_tool(
            "gmail_send_message",
            {"to": "a@b.com", "subject": "Test", "body_text": "Body"},
            confirmed=False,
        )
        assert send_blocked["ok"] is False
        assert send_blocked["data"]["requires_confirmation"] is True

        del_blocked = await execute_workspace_tool("drive_delete_file", {"file_id": "abc"}, confirmed=False)
        assert del_blocked["ok"] is False
        assert del_blocked["data"]["requires_confirmation"] is True

    asyncio.run(_run())


def test_strip_html_helper():
    cleaned = gmail_mod.strip_html_to_text(
        "<html><style>.x{color:red}</style><body><p>Scene 1</p><p>Action &amp; Cut</p></body></html>"
    )
    assert "Scene 1" in cleaned
    assert "Action & Cut" in cleaned
    assert "color:red" not in cleaned


def test_google_router_endpoints():
    with TestClient(app) as client:
        st = client.get("/api/google/status")
        assert st.status_code == 200
        assert st.json()["ok"] is True

        tools_res = client.get("/api/google/tools")
        assert tools_res.status_code == 200
        assert tools_res.json()["data"]["count"] == len(GOOGLE_WORKSPACE_TOOLS)

        exec_res = client.post(
            "/api/google/tools/execute",
            json={
                "tool_name": "gmail_send_message",
                "arguments": {"to": "x@y.com", "subject": "S", "body_text": "B"},
                "confirmed": False,
            },
        )
        assert exec_res.status_code == 200
        assert exec_res.json()["ok"] is False
        assert exec_res.json()["data"]["requires_confirmation"] is True

        send_res = client.post(
            "/api/google/gmail/send",
            json={"to": "x@y.com", "subject": "S", "body_text": "B", "confirmed": False},
        )
        assert send_res.status_code == 200
        assert send_res.json()["ok"] is False


def test_two_way_project_sync_engine_and_ai_context(tmp_path: Path, isolated_oauth, monkeypatch):
    from sqlalchemy import create_engine, inspect
    from sqlalchemy.orm import sessionmaker

    from app.models import Base, ProductionTask, Project, Scene, SceneElement, Shot
    from app.services.ai_service import gather_project_context

    sync_mod = importlib.import_module("app.services.google_workspace.sync_service")
    monkeypatch.setattr(sync_mod, "oauth_manager", isolated_oauth[0])

    _, _, tok_path = isolated_oauth
    tok_path.write_text(
        json.dumps(
            {
                "access_token": "sync_tok",
                "refresh_token": "sync_ref",
                "expires_at": int(time.time()) + 3600,
                "account_email": "filmmaker@studio.local",
                "scope": " ".join(
                    [
                        "https://www.googleapis.com/auth/drive",
                        "https://www.googleapis.com/auth/documents",
                        "https://www.googleapis.com/auth/spreadsheets",
                        "https://www.googleapis.com/auth/calendar",
                        "https://www.googleapis.com/auth/tasks",
                    ]
                ),
            }
        ),
        encoding="utf-8",
    )

    db_file = tmp_path / "sync_test.db"
    eng = create_engine(f"sqlite:///{db_file.as_posix()}", future=True)
    Base.metadata.create_all(eng)
    assert "google_workspace_links" in inspect(eng).get_table_names()

    SessionLocal = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    db = SessionLocal()

    proj = Project(slug="midnight-sync", title="Midnight Sync", project_type="Short film", language="Tenglish")
    db.add(proj)
    db.flush()

    sc1 = Scene(
        project_id=proj.id,
        scene_number=1,
        slugline="INT. HOSTEL ROOM - NIGHT",
        int_ext="INT.",
        location_text="HOSTEL ROOM",
        time_of_day="NIGHT",
        sort_order=0,
    )
    db.add(sc1)
    db.flush()
    db.add(SceneElement(scene_id=sc1.id, element_type="action", content="Ram stares at cold coffee.", sort_order=0))
    db.add(SceneElement(scene_id=sc1.id, element_type="character", content="RAM", sort_order=1))
    db.add(SceneElement(scene_id=sc1.id, element_type="dialogue", content="Scene set ayyinda?", sort_order=2))

    sh1 = Shot(
        project_id=proj.id,
        scene_id=sc1.id,
        shot_number="1A",
        scene_number_label="1",
        title="Hostel Wide",
        lens_info="24mm",
        status="Planned",
        sort_order=0,
    )
    db.add(sh1)

    t1 = ProductionTask(
        project_id=proj.id,
        title="Book hostel corridor",
        department="Direction",
        priority="High",
        status="Not started",
        due_date="2026-12-24",
    )
    db.add(t1)
    db.commit()

    # Track mutable Google Doc, Sheet, Tasks & Calendar state inside mock transport
    state: dict[str, Any] = {
        "folder_seq": 0,
        "folders": [],
        "doc_text": "",
        "doc_rev": "rev_1",
        "sheet_rows": [],
        "sheet_batch_writes": [],
        "sheet_appends": [],
        "calendar_creates": 0,
        "calendar_updates": 0,
        "tasks_remote": {
            "gt_remote_1": {"id": "gt_remote_1", "title": "Record scratch VO", "status": "needsAction", "notes": "From mobile"}
        },
        "task_seq": 0,
    }

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        body = json.loads(request.content.decode("utf-8")) if request.content else {}

        # Drive create folder / doc in folder
        if "drive/v3/files" in url and request.method == "POST":
            mime = body.get("mimeType", "")
            if mime == "application/vnd.google-apps.document":
                return httpx.Response(
                    200,
                    json={"id": "gdoc_1", "name": body.get("name"), "webViewLink": "https://docs.google.com/document/d/gdoc_1/edit"},
                )
            state["folder_seq"] += 1
            fid = f"gfld_{state['folder_seq']}"
            state["folders"].append(body.get("name"))
            return httpx.Response(200, json={"id": fid, "name": body.get("name"), "webViewLink": f"https://drive.google.com/drive/folders/{fid}"})

        # Google Docs read & batchUpdate
        if "docs.googleapis.com/v1/documents/gdoc_1:batchUpdate" in url:
            for req in body.get("requests", []):
                if "insertText" in req:
                    state["doc_text"] = req["insertText"]["text"]
            state["doc_rev"] = "rev_2"
            return httpx.Response(200, json={"documentId": "gdoc_1", "replies": [{}]})
        if "docs.googleapis.com/v1/documents/gdoc_1" in url and request.method == "GET":
            end_idx = len(state["doc_text"]) + 2
            return httpx.Response(
                200,
                json={
                    "documentId": "gdoc_1",
                    "title": "Midnight Sync — Screenplay",
                    "revisionId": state["doc_rev"],
                    "body": {
                        "content": [
                            {
                                "endIndex": end_idx,
                                "paragraph": {"elements": [{"textRun": {"content": state["doc_text"]}}]},
                            }
                        ]
                    },
                },
            )

        # Google Sheets
        if "sheets.googleapis.com/v4/spreadsheets/gsheet_1/values:batchUpdate" in url:
            state["sheet_batch_writes"].append(body.get("data", []))
            return httpx.Response(200, json={"totalUpdatedRows": len(body.get("data", [])), "responses": []})
        if "sheets.googleapis.com/v4/spreadsheets/gsheet_1/values/" in url and ":append" in url:
            rows = body.get("values", [])
            state["sheet_appends"].extend(rows)
            state["sheet_rows"].extend(rows)
            return httpx.Response(200, json={"updates": {"updatedRows": len(rows)}})
        if "sheets.googleapis.com/v4/spreadsheets/gsheet_1/values/" in url and request.method == "PUT":
            state["sheet_rows"] = body.get("values", [])
            return httpx.Response(200, json={"updatedRows": len(state["sheet_rows"])})
        if "sheets.googleapis.com/v4/spreadsheets/gsheet_1/values/ShotList!A1:A500" in url and request.method == "GET":
            col_a = [[r[0]] for r in state["sheet_rows"]]
            return httpx.Response(200, json={"range": "ShotList!A1:A500", "values": col_a})
        if "sheets.googleapis.com/v4/spreadsheets/gsheet_1/values/ShotList!A1:Q500" in url and request.method == "GET":
            return httpx.Response(200, json={"range": "ShotList!A1:Q500", "values": state["sheet_rows"]})
        if "sheets.googleapis.com/v4/spreadsheets" in url and request.method == "POST":
            return httpx.Response(200, json={"spreadsheetId": "gsheet_1", "spreadsheetUrl": "https://docs.google.com/spreadsheets/d/gsheet_1/edit", "sheets": [{"properties": {"title": "ShotList"}}]})
        if "drive/v3/files/gsheet_1" in url:
            return httpx.Response(200, json={"id": "gsheet_1", "parents": []})

        # Google Tasks
        if "tasks/v1/users/@me/lists" in url and request.method == "GET":
            return httpx.Response(200, json={"items": []})
        if "tasks/v1/users/@me/lists" in url and request.method == "POST":
            return httpx.Response(200, json={"id": "gtlist_1", "title": body.get("title")})
        if "tasks/v1/lists/gtlist_1/tasks" in url and request.method == "GET":
            return httpx.Response(200, json={"items": list(state["tasks_remote"].values())})
        if "tasks/v1/lists/gtlist_1/tasks" in url and request.method == "POST":
            state["task_seq"] += 1
            tid = f"gt_local_{state['task_seq']}"
            item = {"id": tid, "title": body.get("title"), "status": "needsAction", "due": body.get("due")}
            state["tasks_remote"][tid] = item
            return httpx.Response(200, json=item)
        if "tasks/v1/lists/gtlist_1/tasks/" in url and request.method == "PATCH":
            tid = url.rsplit("/", 1)[-1]
            state["tasks_remote"][tid].update(body)
            return httpx.Response(200, json=state["tasks_remote"][tid])

        # Google Calendar
        if "calendar/v3/calendars/primary/events" in url and request.method == "POST":
            state["calendar_creates"] += 1
            return httpx.Response(200, json={"id": "gcal_ev_1", "summary": body.get("summary"), "htmlLink": "https://cal/ev1"})
        if "calendar/v3/calendars/primary/events/gcal_ev_1" in url and request.method == "PATCH":
            state["calendar_updates"] += 1
            return httpx.Response(200, json={"id": "gcal_ev_1", "summary": body.get("summary"), "htmlLink": "https://cal/ev1"})

        return httpx.Response(404, json={"error": {"message": f"Unhandled mock URL: {request.method} {url}"}})

    transport = httpx.MockTransport(handler)
    orig_client = httpx.AsyncClient

    class PatchedAsyncClient(orig_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(om_mod.httpx, "AsyncClient", PatchedAsyncClient)

    async def _verify_all():
        # 1. Drive workspace folders idempotency
        init1 = await sync_mod.initialize_drive_workspace(db, proj)
        assert init1["ok"] is True
        assert set(init1["data"]["folders"].keys()) == {"root", "scripts", "shots", "references", "exports"}
        assert len(state["folders"]) == 5
        init2 = await sync_mod.initialize_drive_workspace(db, proj)
        assert init2["ok"] is True
        assert len(state["folders"]) == 5  # Zero duplicate folders on re-run!

        # 2. Screenplay <-> Google Docs link, local dirty detection, push, pull diff & apply
        doc_res = await sync_mod.link_or_create_screenplay_doc(db, proj)
        assert doc_res["ok"] is True
        assert doc_res["data"]["google_parent_id"] == "gfld_2"  # Scripts folder
        assert "INT. HOSTEL ROOM - NIGHT" in state["doc_text"]

        # Edit local screenplay -> summary should automatically detect local_changes
        sc1.slugline = "INT. HOSTEL ROOM - 3AM"
        db.commit()
        summary = sync_mod.get_project_workspace_summary(db, proj.id)
        assert summary["screenplay_doc"]["sync_status"] == "local_changes"

        pushed = await sync_mod.push_screenplay_to_doc(db, proj)
        assert pushed["ok"] is True
        assert "3AM" in state["doc_text"]

        # Simulate remote edit in Google Doc (adding Scene 2 in Docs)
        state["doc_text"] += "\n=== SCENE 2: EXT. TEA STALL - DAWN ===\nRAMANA (O.S.)\n    Tea ready ra!\n"
        preview = await sync_mod.preview_pull_screenplay_from_doc(db, proj)
        assert preview["ok"] is True
        assert preview["data"]["remote_scenes_count"] == 2
        applied = await sync_mod.apply_pull_screenplay_from_doc(db, proj)
        assert applied["ok"] is True
        assert applied["data"]["scenes_imported"] == 2

        # 3. Shots <-> Google Sheets shot_id-based 2-way reconciliation
        sh_res = await sync_mod.link_or_create_shots_sheet(db, proj)
        assert sh_res["ok"] is True
        assert state["sheet_rows"][1][0] == sh1.id

        # Add a local shot & push (should batch_update existing row & append new row without wiping sheet)
        sh2 = Shot(
            project_id=proj.id,
            scene_id=None,
            shot_number="2A",
            scene_number_label="2",
            title="Tea Pour Insert",
            lens_info="50mm",
            status="Planned",
            sort_order=1,
        )
        db.add(sh2)
        db.commit()
        sh_push = await sync_mod.push_shots_to_sheet(db, proj)
        assert sh_push["ok"] is True
        assert sh_push["data"]["updated_rows"] == 1
        assert sh_push["data"]["appended_rows"] == 1

        # Simulate crew editing row 1 Lens & Status AND adding a brand-new row in Google Sheets!
        state["sheet_rows"][1][7] = "35mm Anamorphic"
        state["sheet_rows"][1][15] = "Approved"
        state["sheet_rows"].append(
            ["", "2B", "2", "Ramana Smirk", "Close-up", "Eye-level", "Static", "85mm", "00:05.000", "00:08.000", 3, "Tea Stall", "RAMANA", "SFX Sip", "High", "Ready", "Added in Sheets"]
        )
        sh_pull = await sync_mod.pull_shots_from_sheet(db, proj)
        assert sh_pull["ok"] is True
        assert sh_pull["data"]["updated_count"] == 2
        assert sh_pull["data"]["created_count"] == 1
        db.refresh(sh1)
        assert sh1.lens_info == "35mm Anamorphic"
        assert sh1.status == "Approved"

        # 4. Tasks 2-way sync + remote task import
        ts_res = await sync_mod.sync_project_tasks(db, proj)
        assert ts_res["ok"] is True
        assert ts_res["data"]["task_list_title"] == "Mithramandali - Midnight Sync"
        assert ts_res["data"]["pushed_new"] == 1
        assert ts_res["data"]["imported_from_google"] == 1

        # 5. Calendar Upsert (no duplicate events on reschedule)
        c1 = await sync_mod.upsert_project_calendar_event(
            db,
            proj,
            local_entity_id=f"scene:{sc1.id}",
            summary="Shoot Sc 1",
            start_iso="2026-12-25T09:00:00+05:30",
            end_iso="2026-12-25T13:00:00+05:30",
        )
        assert c1["ok"] and c1["data"]["action"] == "created"
        c2 = await sync_mod.upsert_project_calendar_event(
            db,
            proj,
            local_entity_id=f"scene:{sc1.id}",
            summary="Shoot Sc 1 (Rescheduled)",
            start_iso="2026-12-26T09:00:00+05:30",
            end_iso="2026-12-26T13:00:00+05:30",
        )
        assert c2["ok"] and c2["data"]["action"] == "updated"
        assert state["calendar_creates"] == 1
        assert state["calendar_updates"] == 1

        # 6. AI Context automatically receives linked Google IDs
        ai_ctx, facts = gather_project_context(db, proj.id)
        assert "gdoc_1" in ai_ctx
        assert "gsheet_1" in ai_ctx
        assert "gtlist_1" in ai_ctx
        assert "gfld_1" in ai_ctx
        assert "Linked Google Workspace IDs" in facts

    asyncio.run(_verify_all())
    db.close()
    eng.dispose()
