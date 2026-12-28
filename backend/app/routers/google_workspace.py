from __future__ import annotations

import json
from typing import Any, Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.project import Project
from app.models.screenplay import Scene
from app.models.story import Character, StoryFoundation
from app.models.visual_prod import ProductionTask, Shot
from app.models.ai_copilot import AIToolLog
from app.services.ai_service import gather_project_context, plan_workspace_tool_calls
from app.services.google_workspace.calendar_service import calendar_service
from app.services.google_workspace.docs_service import docs_service
from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.gmail_service import gmail_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.sheets_service import sheets_service
from app.services.google_workspace.sync_service import (
    apply_pull_screenplay_from_doc,
    attach_drive_file,
    get_project_workspace_summary,
    initialize_drive_workspace,
    link_or_create_screenplay_doc,
    link_or_create_shots_sheet,
    preview_pull_screenplay_from_doc,
    pull_shots_from_sheet,
    push_screenplay_to_doc,
    push_shots_to_sheet,
    set_link_auto_sync,
    sync_project_tasks,
    unlink_resource,
    upsert_project_calendar_event,
)
from app.services.google_workspace.tasks_service import tasks_service
from app.services.google_workspace.tools import (
    GOOGLE_WORKSPACE_TOOLS,
    check_confirmation_needed,
    execute_workspace_tool,
)
from app.services.google_workspace.types import GoogleServiceName, SERVICE_LABELS, SERVICE_SCOPES

router = APIRouter(prefix="/api/google", tags=["google-workspace"])


class GoogleConfigUpdate(BaseModel):
    client_id: Optional[str] = None
    client_secret: Optional[str] = None
    redirect_uri: Optional[str] = None
    frontend_url: Optional[str] = None
    enabled_services: Optional[list[GoogleServiceName]] = None


class OAuthStartPayload(BaseModel):
    services: Optional[list[GoogleServiceName]] = None


class DriveFolderCreate(BaseModel):
    name: str
    parent_id: str = ""


class DriveRenameMove(BaseModel):
    new_name: Optional[str] = None
    new_parent_id: Optional[str] = None


class DocCreatePayload(BaseModel):
    title: str
    initial_text: str = ""
    folder_id: str = ""


class DocAppendPayload(BaseModel):
    heading: str = ""
    body_text: str = ""


class DocBatchEditPayload(BaseModel):
    replacements: list[dict[str, Any]] = Field(default_factory=list)
    bullets: list[str] = Field(default_factory=list)
    bullet_heading: str = ""


class SheetCreatePayload(BaseModel):
    title: str
    sheet_titles: list[str] = Field(default_factory=list)
    folder_id: str = ""


class SheetAppendPayload(BaseModel):
    range_a1: str = "Sheet1!A:Z"
    rows: list[list[Any]] = Field(default_factory=list)


class SheetUpdatePayload(BaseModel):
    range_a1: str
    values: list[list[Any]] = Field(default_factory=list)


class SheetBatchUpdatePayload(BaseModel):
    data: list[dict[str, Any]] = Field(default_factory=list)


class CalendarFreeBusyPayload(BaseModel):
    time_min: str
    time_max: str
    calendar_ids: list[str] = Field(default_factory=lambda: ["primary"])
    timezone_name: str = "UTC"


class CalendarEventCreatePayload(BaseModel):
    summary: str
    start_iso: str
    end_iso: str
    description: str = ""
    location: str = ""
    timezone_name: str = "Asia/Kolkata"
    attendees: list[str] = Field(default_factory=list)
    calendar_id: str = "primary"


class CalendarEventUpdatePayload(BaseModel):
    summary: Optional[str] = None
    description: Optional[str] = None
    location: Optional[str] = None
    start_iso: Optional[str] = None
    end_iso: Optional[str] = None
    timezone_name: str = "Asia/Kolkata"
    calendar_id: str = "primary"


class GmailComposePayload(BaseModel):
    to: str
    subject: str
    body_text: str = ""
    cc: str = ""
    bcc: str = ""
    thread_id: Optional[str] = None
    confirmed: bool = False


class TaskCreatePayload(BaseModel):
    title: str
    notes: str = ""
    due_date: Optional[str] = None
    tasklist_id: str = "@default"


class ToolExecutePayload(BaseModel):
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    confirmed: bool = False
    project_id: Optional[str] = None
    thread_id: Optional[str] = None


class AIToolPlanPayload(BaseModel):
    project_id: Optional[str] = None
    instruction: str


class StudioSyncPayload(BaseModel):
    project_id: str
    folder_id: str = ""
    title: Optional[str] = None


class DriveAttachPayload(BaseModel):
    file_id: str
    name: str
    mime_type: str = ""
    web_view_link: str = ""
    target_type: str = "project"
    target_id: str = ""
    notes: str = ""


class LinkDocSheetPayload(BaseModel):
    existing_id: str = ""
    title: str = ""


class LinkAutoSyncPayload(BaseModel):
    auto_sync: bool


class TasksSyncPayload(BaseModel):
    prefer_remote: bool = False


class CalendarUpsertPayload(BaseModel):
    local_entity_id: str
    summary: str
    start_iso: str
    end_iso: str
    description: str = ""
    location: str = ""
    timezone_name: str = "Asia/Kolkata"
    calendar_id: str = "primary"
    attendees: list[str] = Field(default_factory=list)


# ── OAuth & Configuration ──────────────────────────────────────────────────


@router.get("/status")
async def get_google_status():
    return {"ok": True, "data": oauth_manager.get_public_status(), "error": None, "retryable": False}


@router.put("/config")
async def update_google_config(payload: GoogleConfigUpdate):
    saved = oauth_manager.save_config(payload.model_dump(exclude_none=True))
    return {"ok": True, "data": saved, "error": None, "retryable": False}


@router.post("/oauth/start")
async def start_google_oauth(payload: OAuthStartPayload | None = None):
    services = payload.services if payload else None
    return oauth_manager.build_authorization_url(services=services)


@router.get("/oauth/callback")
async def google_oauth_callback(
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
):
    cfg = oauth_manager.load_config()
    frontend_url = (cfg.get("frontend_url") or "http://localhost:5173").rstrip("/")

    if error:
        qs = urlencode({"google_oauth": "error", "reason": error})
        return RedirectResponse(url=f"{frontend_url}/?{qs}")
    if not code or not state:
        qs = urlencode({"google_oauth": "error", "reason": "missing_code_or_state"})
        return RedirectResponse(url=f"{frontend_url}/?{qs}")

    res = await oauth_manager.exchange_code_for_tokens(code=code, state=state)
    if not res["ok"]:
        qs = urlencode({"google_oauth": "error", "reason": res["error"] or "oauth_exchange_failed"})
        return RedirectResponse(url=f"{frontend_url}/?{qs}")

    qs = urlencode({"google_oauth": "connected"})
    return RedirectResponse(url=f"{frontend_url}/?{qs}")


@router.post("/disconnect")
async def disconnect_google():
    return await oauth_manager.disconnect()


@router.delete("/credentials")
async def clear_google_credentials():
    return {"ok": True, "data": oauth_manager.clear_credentials(), "error": None, "retryable": False}


@router.post("/test-connection")
async def test_google_connection():
    """Verifies live API health for each connected Google service and flags disabled Cloud APIs clearly."""
    status = oauth_manager.get_public_status()
    if not status["connected"]:
        return {
            "ok": False,
            "data": {"connected": False, "checks": []},
            "error": "No Google account connected yet. Save OAuth Client ID/Secret and connect first.",
            "retryable": False,
        }

    probes: dict[GoogleServiceName, tuple[str, str, dict[str, Any], str]] = {
        "drive": (
            "https://www.googleapis.com/drive/v3/about",
            "https://console.cloud.google.com/apis/library/drive.googleapis.com",
            {"fields": "user(emailAddress,displayName)"},
            "Google Drive API",
        ),
        "docs": (
            "https://www.googleapis.com/drive/v3/files",
            "https://console.cloud.google.com/apis/library/docs.googleapis.com",
            {"q": "mimeType='application/vnd.google-apps.document' and trashed=false", "pageSize": 1, "fields": "files(id)"},
            "Google Docs API (+ Drive)",
        ),
        "sheets": (
            "https://www.googleapis.com/drive/v3/files",
            "https://console.cloud.google.com/apis/library/sheets.googleapis.com",
            {"q": "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false", "pageSize": 1, "fields": "files(id)"},
            "Google Sheets API (+ Drive)",
        ),
        "calendar": (
            "https://www.googleapis.com/calendar/v3/users/me/calendarList",
            "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
            {"maxResults": 1},
            "Google Calendar API",
        ),
        "gmail": (
            "https://gmail.googleapis.com/gmail/v1/users/me/profile",
            "https://console.cloud.google.com/apis/library/gmail.googleapis.com",
            {},
            "Gmail API",
        ),
        "tasks": (
            "https://tasks.googleapis.com/tasks/v1/users/@me/lists",
            "https://console.cloud.google.com/apis/library/tasks.googleapis.com",
            {"maxResults": 1},
            "Google Tasks API",
        ),
    }

    checks: list[dict[str, Any]] = []
    any_enabled_passed = False
    for svc_key in ("drive", "docs", "sheets", "calendar", "gmail", "tasks"):
        svc_status = status["services"][svc_key]
        if not svc_status["scope_granted"]:
            checks.append(
                {
                    "service": svc_key,
                    "label": SERVICE_LABELS[svc_key],
                    "scope_granted": False,
                    "ok": False,
                    "detail": f"Scope not granted yet for {SERVICE_LABELS[svc_key]}. Enable checkbox & click Reconnect.",
                    "enable_api_url": probes[svc_key][1],
                }
            )
            continue

        url, console_url, params, api_title = probes[svc_key]
        res = await oauth_manager.request("GET", url, params=params, max_retries=1)
        if res["ok"]:
            any_enabled_passed = True
            checks.append(
                {
                    "service": svc_key,
                    "label": SERVICE_LABELS[svc_key],
                    "scope_granted": True,
                    "ok": True,
                    "detail": f"{api_title} reachable and authenticated.",
                    "enable_api_url": console_url,
                }
            )
        else:
            err_msg = res["error"] or "Unknown API error"
            hint = ""
            if "has not been used" in err_msg or "accessNotConfigured" in err_msg or "403" in err_msg:
                hint = f" Enable {api_title} in Google Cloud Console."
            checks.append(
                {
                    "service": svc_key,
                    "label": SERVICE_LABELS[svc_key],
                    "scope_granted": True,
                    "ok": False,
                    "detail": f"{err_msg}{hint}",
                    "enable_api_url": console_url,
                    "required_scopes": SERVICE_SCOPES[svc_key],
                }
            )

    return {
        "ok": any_enabled_passed,
        "data": {"connected": True, "account_email": status["account_email"], "checks": checks},
        "error": None if any_enabled_passed else "Enabled Google APIs failed live health verification. Review per-service diagnostics.",
        "retryable": False,
    }


# ── Google Drive ───────────────────────────────────────────────────────────


@router.get("/drive/files")
async def api_drive_list_files(
    query: str = "",
    file_type: str = "",
    folder_id: str = "",
    page_size: int = 25,
    order_by: str = "modifiedTime desc",
):
    return await drive_service.list_files(
        query=query,
        file_type=file_type,
        folder_id=folder_id,
        page_size=page_size,
        order_by=order_by,
    )


@router.post("/drive/folders")
async def api_drive_create_folder(payload: DriveFolderCreate):
    return await drive_service.create_folder(name=payload.name, parent_id=payload.parent_id)


@router.post("/drive/upload")
async def api_drive_upload_file(
    file: UploadFile = File(...),
    parent_id: str = Form(default=""),
    description: str = Form(default=""),
):
    raw = await file.read()
    return await drive_service.upload_file(
        name=file.filename or "upload.bin",
        content_bytes=raw,
        mime_type=file.content_type or "application/octet-stream",
        parent_id=parent_id,
        description=description,
    )


@router.patch("/drive/files/{file_id}")
async def api_drive_rename_or_move(file_id: str, payload: DriveRenameMove):
    return await drive_service.move_or_rename_file(
        file_id=file_id,
        new_name=payload.new_name,
        new_parent_id=payload.new_parent_id,
    )


@router.get("/drive/files/{file_id}/link")
async def api_drive_get_link(file_id: str):
    return await drive_service.get_shareable_link(file_id)


@router.delete("/drive/files/{file_id}")
async def api_drive_delete_file(file_id: str, permanent: bool = False, confirmed: bool = False):
    return await drive_service.delete_file(file_id=file_id, permanent=permanent, confirmed=confirmed)


# ── Google Docs ────────────────────────────────────────────────────────────


@router.post("/docs")
async def api_docs_create(payload: DocCreatePayload):
    return await docs_service.create_doc(
        title=payload.title,
        initial_text=payload.initial_text,
        folder_id=payload.folder_id,
    )


@router.get("/docs/{document_id}")
async def api_docs_read(document_id: str):
    return await docs_service.read_doc(document_id)


@router.post("/docs/{document_id}/append")
async def api_docs_append(document_id: str, payload: DocAppendPayload):
    return await docs_service.append_section(
        document_id=document_id,
        heading=payload.heading,
        body_text=payload.body_text,
    )


@router.post("/docs/{document_id}/batch-edit")
async def api_docs_batch_edit(document_id: str, payload: DocBatchEditPayload):
    return await docs_service.batch_edit(
        document_id=document_id,
        replacements=payload.replacements,
        bullets=payload.bullets,
        bullet_heading=payload.bullet_heading,
    )


# ── Google Sheets ──────────────────────────────────────────────────────────


@router.post("/sheets")
async def api_sheets_create(payload: SheetCreatePayload):
    return await sheets_service.create_spreadsheet(
        title=payload.title,
        sheet_titles=payload.sheet_titles,
        folder_id=payload.folder_id,
    )


@router.get("/sheets/{spreadsheet_id}/tabs")
async def api_sheets_tabs(spreadsheet_id: str):
    return await sheets_service.list_tabs(spreadsheet_id)


@router.get("/sheets/{spreadsheet_id}/values")
async def api_sheets_read(spreadsheet_id: str, range_a1: str = "Sheet1!A1:Z100", has_header: bool = True):
    return await sheets_service.read_range(spreadsheet_id=spreadsheet_id, range_a1=range_a1, has_header=has_header)


@router.post("/sheets/{spreadsheet_id}/append")
async def api_sheets_append(spreadsheet_id: str, payload: SheetAppendPayload):
    return await sheets_service.append_rows(
        spreadsheet_id=spreadsheet_id,
        range_a1=payload.range_a1,
        rows=payload.rows,
    )


@router.put("/sheets/{spreadsheet_id}/values")
async def api_sheets_update(spreadsheet_id: str, payload: SheetUpdatePayload):
    return await sheets_service.update_range(
        spreadsheet_id=spreadsheet_id,
        range_a1=payload.range_a1,
        values=payload.values,
    )


@router.post("/sheets/{spreadsheet_id}/batch-update")
async def api_sheets_batch_update(spreadsheet_id: str, payload: SheetBatchUpdatePayload):
    return await sheets_service.batch_update_values(spreadsheet_id=spreadsheet_id, data=payload.data)


# ── Google Calendar ────────────────────────────────────────────────────────


@router.get("/calendar/events")
async def api_calendar_events(
    calendar_id: str = "primary",
    time_min: Optional[str] = None,
    time_max: Optional[str] = None,
    max_results: int = 20,
    timezone_name: Optional[str] = None,
):
    return await calendar_service.list_upcoming_events(
        calendar_id=calendar_id,
        time_min=time_min,
        time_max=time_max,
        max_results=max_results,
        timezone_name=timezone_name,
    )


@router.post("/calendar/free-busy")
async def api_calendar_free_busy(payload: CalendarFreeBusyPayload):
    return await calendar_service.check_free_busy(
        time_min=payload.time_min,
        time_max=payload.time_max,
        calendar_ids=payload.calendar_ids,
        timezone_name=payload.timezone_name,
    )


@router.post("/calendar/events")
async def api_calendar_create(payload: CalendarEventCreatePayload):
    return await calendar_service.create_event(
        summary=payload.summary,
        start_iso=payload.start_iso,
        end_iso=payload.end_iso,
        description=payload.description,
        location=payload.location,
        timezone_name=payload.timezone_name,
        attendees=payload.attendees,
        calendar_id=payload.calendar_id,
    )


@router.patch("/calendar/events/{event_id}")
async def api_calendar_update(event_id: str, payload: CalendarEventUpdatePayload):
    return await calendar_service.update_event(
        event_id=event_id,
        summary=payload.summary,
        description=payload.description,
        location=payload.location,
        start_iso=payload.start_iso,
        end_iso=payload.end_iso,
        timezone_name=payload.timezone_name,
        calendar_id=payload.calendar_id,
    )


# ── Gmail (Explicit Confirmation Required Before Send) ─────────────────────


@router.get("/gmail/threads")
async def api_gmail_threads(query: str = "", max_results: int = 12):
    return await gmail_service.search_threads(query=query, max_results=max_results)


@router.get("/gmail/messages/{message_id}")
async def api_gmail_message(message_id: str):
    return await gmail_service.read_message(message_id)


@router.post("/gmail/drafts")
async def api_gmail_draft(payload: GmailComposePayload):
    return await gmail_service.create_draft(
        to=payload.to,
        subject=payload.subject,
        body_text=payload.body_text,
        cc=payload.cc,
        bcc=payload.bcc,
        thread_id=payload.thread_id,
    )


@router.post("/gmail/send")
async def api_gmail_send(payload: GmailComposePayload):
    return await gmail_service.send_message(
        to=payload.to,
        subject=payload.subject,
        body_text=payload.body_text,
        cc=payload.cc,
        bcc=payload.bcc,
        thread_id=payload.thread_id,
        confirmed=payload.confirmed,
    )


# ── Google Tasks ───────────────────────────────────────────────────────────


@router.get("/tasks/lists")
async def api_tasks_lists():
    return await tasks_service.list_task_lists()


@router.get("/tasks")
async def api_tasks_open(tasklist_id: str = "@default", show_completed: bool = False):
    return await tasks_service.list_open_tasks(tasklist_id=tasklist_id, show_completed=show_completed)


@router.post("/tasks")
async def api_tasks_create(payload: TaskCreatePayload):
    return await tasks_service.create_task(
        title=payload.title,
        notes=payload.notes,
        due_date=payload.due_date,
        tasklist_id=payload.tasklist_id,
    )


@router.post("/tasks/{task_id}/complete")
async def api_tasks_complete(task_id: str, tasklist_id: str = "@default"):
    return await tasks_service.complete_task(task_id=task_id, tasklist_id=tasklist_id)


# ── MITHRAMANDALI STUDIO Sync Helpers ──────────────────────────────────────


@router.post("/studio/sync-screenplay-doc")
async def sync_screenplay_to_google_doc(payload: StudioSyncPayload, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == payload.project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    summary = get_project_workspace_summary(db, payload.project_id)
    if summary.get("screenplay_doc"):
        res = await push_screenplay_to_doc(db, project)
        if res["ok"]:
            lnk = res["data"]["link"]
            return {
                "ok": True,
                "data": {"documentId": lnk["google_resource_id"], "title": lnk["title"], "webViewLink": lnk["google_url"]},
                "error": None,
                "retryable": False,
            }
        return res

    res = await link_or_create_screenplay_doc(db, project, title=payload.title or "")
    if res["ok"]:
        lnk = res["data"]
        return {
            "ok": True,
            "data": {"documentId": lnk["google_resource_id"], "title": lnk["title"], "webViewLink": lnk["google_url"]},
            "error": None,
            "retryable": False,
        }
    return res


@router.post("/studio/sync-shots-sheet")
async def sync_shots_to_google_sheet(payload: StudioSyncPayload, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == payload.project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    summary = get_project_workspace_summary(db, payload.project_id)
    if summary.get("shots_sheet"):
        res = await push_shots_to_sheet(db, project)
        if res["ok"]:
            lnk = res["data"]["link"]
            return {
                "ok": True,
                "data": {"spreadsheetId": lnk["google_resource_id"], "spreadsheetUrl": lnk["google_url"]},
                "error": None,
                "retryable": False,
            }
        return res

    res = await link_or_create_shots_sheet(db, project, title=payload.title or "")
    if res["ok"]:
        lnk = res["data"]
        return {
            "ok": True,
            "data": {"spreadsheetId": lnk["google_resource_id"], "spreadsheetUrl": lnk["google_url"]},
            "error": None,
            "retryable": False,
        }
    return res


# ── In-App Two-Way Project Sync Endpoints ──────────────────────────────────


@router.get("/projects/{project_id}/workspace")
async def api_get_project_workspace(project_id: str, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"ok": True, "data": get_project_workspace_summary(db, project_id), "error": None, "retryable": False}


@router.post("/projects/{project_id}/drive/init")
async def api_init_project_drive(project_id: str, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await initialize_drive_workspace(db, project)


@router.post("/projects/{project_id}/drive/attach")
async def api_attach_drive_file(project_id: str, payload: DriveAttachPayload, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return attach_drive_file(
        db,
        project_id=project_id,
        file_id=payload.file_id,
        name=payload.name,
        mime_type=payload.mime_type,
        web_view_link=payload.web_view_link,
        target_type=payload.target_type,
        target_id=payload.target_id,
        notes=payload.notes,
    )


@router.delete("/links/{link_id}")
async def api_delete_workspace_link(link_id: str, db: Session = Depends(get_db)):
    return unlink_resource(db, link_id)


@router.patch("/projects/{project_id}/links/{entity_type}")
async def api_update_link_autosync(project_id: str, entity_type: str, payload: LinkAutoSyncPayload, db: Session = Depends(get_db)):
    return set_link_auto_sync(db, project_id, entity_type, payload.auto_sync)


@router.post("/projects/{project_id}/screenplay/link-doc")
async def api_link_screenplay_doc(project_id: str, payload: LinkDocSheetPayload, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await link_or_create_screenplay_doc(
        db, project, existing_doc_id=payload.existing_id, title=payload.title
    )


@router.post("/projects/{project_id}/screenplay/push")
async def api_push_screenplay_doc(project_id: str, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await push_screenplay_to_doc(db, project)


@router.get("/projects/{project_id}/screenplay/pull-preview")
async def api_preview_pull_screenplay(project_id: str, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await preview_pull_screenplay_from_doc(db, project)


@router.post("/projects/{project_id}/screenplay/pull-apply")
async def api_apply_pull_screenplay(project_id: str, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await apply_pull_screenplay_from_doc(db, project)


@router.post("/projects/{project_id}/shots/link-sheet")
async def api_link_shots_sheet(project_id: str, payload: LinkDocSheetPayload, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await link_or_create_shots_sheet(
        db, project, existing_sheet_id=payload.existing_id, title=payload.title
    )


@router.post("/projects/{project_id}/shots/push")
async def api_push_shots_sheet(project_id: str, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await push_shots_to_sheet(db, project)


@router.post("/projects/{project_id}/shots/pull")
async def api_pull_shots_sheet(project_id: str, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await pull_shots_from_sheet(db, project)


@router.post("/projects/{project_id}/tasks/sync")
async def api_sync_tasks(project_id: str, payload: TasksSyncPayload | None = None, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await sync_project_tasks(db, project, prefer_remote=bool(payload.prefer_remote if payload else False))


@router.post("/projects/{project_id}/calendar/upsert")
async def api_upsert_calendar_event(project_id: str, payload: CalendarUpsertPayload, db: Session = Depends(get_db)):
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return await upsert_project_calendar_event(
        db,
        project,
        local_entity_id=payload.local_entity_id,
        summary=payload.summary,
        start_iso=payload.start_iso,
        end_iso=payload.end_iso,
        description=payload.description,
        location=payload.location,
        timezone_name=payload.timezone_name,
        calendar_id=payload.calendar_id,
        attendees=payload.attendees or None,
    )


# ── AI Tool Definitions & Execution ────────────────────────────────────────


@router.get("/tools")
async def api_list_workspace_tools():
    return {"ok": True, "data": {"tools": GOOGLE_WORKSPACE_TOOLS, "count": len(GOOGLE_WORKSPACE_TOOLS)}, "error": None, "retryable": False}


@router.get("/tools/schema")
async def api_list_workspace_tool_schemas():
    enriched = []
    for t in GOOGLE_WORKSPACE_TOOLS:
        enriched.append(
            {
                "name": t["name"],
                "service": t.get("service", "drive"),
                "description": t.get("description", ""),
                "requires_confirmation": bool(t.get("requires_confirmation", False)),
                "confirmation_reason": t.get("confirmation_reason", ""),
                "parameters": t.get("parameters", {"type": "object", "properties": {}, "required": []}),
            }
        )
    return {
        "ok": True,
        "data": {"tools": enriched, "count": len(enriched)},
        "error": None,
        "retryable": False,
    }


@router.get("/tools/logs")
async def api_list_workspace_tool_logs(
    project_id: Optional[str] = None,
    limit: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
):
    q = db.query(AIToolLog)
    if project_id:
        q = q.filter(AIToolLog.project_id == project_id)
    rows = q.order_by(AIToolLog.created_at.desc()).limit(limit).all()
    items = []
    for r in rows:
        try:
            args = json.loads(r.arguments_json or "{}")
        except Exception:
            args = {}
        try:
            res_obj = json.loads(r.result_json or "{}")
        except Exception:
            res_obj = {}
        items.append(
            {
                "id": r.id,
                "project_id": r.project_id,
                "thread_id": r.thread_id,
                "tool_name": r.tool_name,
                "service": r.service,
                "arguments": args,
                "confirmed": r.confirmed,
                "ok": r.ok,
                "summary": r.summary,
                "result": res_obj,
                "created_at": r.created_at.isoformat(),
            }
        )
    return {"ok": True, "data": {"logs": items, "count": len(items)}, "error": None, "retryable": False}


@router.post("/tools/execute")
async def api_execute_workspace_tool(payload: ToolExecutePayload, db: Session = Depends(get_db)):
    needs_confirm, reason = check_confirmation_needed(payload.tool_name, payload.arguments)
    if needs_confirm and not payload.confirmed:
        return {
            "ok": False,
            "data": {
                "requires_confirmation": True,
                "tool_name": payload.tool_name,
                "arguments": payload.arguments,
                "reason": reason,
            },
            "error": f"Explicit confirmation required: {reason}",
            "retryable": False,
        }
    res = await execute_workspace_tool(
        payload.tool_name,
        payload.arguments,
        confirmed=payload.confirmed,
    )
    spec = next((t for t in GOOGLE_WORKSPACE_TOOLS if t["name"] == payload.tool_name), None)
    service_name = spec.get("service", "") if spec else ""
    summary = (
        f"Executed {payload.tool_name}"
        if res.get("ok")
        else f"Blocked/Error on {payload.tool_name}: {str(res.get('error') or '')[:180]}"
    )
    log_row = AIToolLog(
        project_id=payload.project_id,
        thread_id=payload.thread_id,
        tool_name=payload.tool_name,
        service=service_name,
        arguments_json=json.dumps(payload.arguments or {}, ensure_ascii=False),
        confirmed=payload.confirmed,
        ok=bool(res.get("ok")),
        summary=summary[:500],
        result_json=json.dumps(res, ensure_ascii=False)[:12000],
    )
    db.add(log_row)
    db.commit()
    return res


@router.post("/tools/ai-plan")
async def api_ai_plan_workspace_tools(payload: AIToolPlanPayload, db: Session = Depends(get_db)):
    context = ""
    if payload.project_id:
        context, _ = gather_project_context(db, payload.project_id)
    res = await plan_workspace_tool_calls(instruction=payload.instruction, project_context=context)
    return res
