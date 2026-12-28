from __future__ import annotations

from typing import Any

from app.services.google_workspace.calendar_service import calendar_service
from app.services.google_workspace.docs_service import docs_service
from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.gmail_service import gmail_service
from app.services.google_workspace.sheets_service import sheets_service
from app.services.google_workspace.tasks_service import tasks_service
from app.services.google_workspace.types import err_result

GOOGLE_WORKSPACE_TOOLS: list[dict[str, Any]] = [
    {
        "name": "drive_list_files",
        "service": "drive",
        "description": "Search or list Google Drive files and folders by name query, file type, or parent folder ID.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Optional filename substring to search."},
                "file_type": {
                    "type": "string",
                    "description": "Optional type filter: folder, document, spreadsheet, pdf, image, audio, video.",
                },
                "folder_id": {"type": "string", "description": "Optional parent folder ID."},
                "page_size": {"type": "integer", "description": "Max files to return (1-100)."},
            },
            "required": [],
        },
    },
    {
        "name": "drive_create_folder",
        "service": "drive",
        "description": "Create a new folder in Google Drive, optionally inside a parent folder.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Folder name."},
                "parent_id": {"type": "string", "description": "Optional parent folder ID."},
            },
            "required": ["name"],
        },
    },
    {
        "name": "drive_move_or_rename",
        "service": "drive",
        "description": "Rename a Google Drive file/folder and/or move it into another folder.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "file_id": {"type": "string", "description": "Drive file ID."},
                "new_name": {"type": "string", "description": "Optional new file name."},
                "new_parent_id": {"type": "string", "description": "Optional destination folder ID."},
            },
            "required": ["file_id"],
        },
    },
    {
        "name": "drive_get_link",
        "service": "drive",
        "description": "Get the clean shareable view URL for a Google Drive file without altering permissions.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "file_id": {"type": "string", "description": "Drive file ID."},
            },
            "required": ["file_id"],
        },
    },
    {
        "name": "drive_delete_file",
        "service": "drive",
        "description": "Move a Google Drive file to trash (or delete permanently). Destructive: requires explicit user confirmation.",
        "requires_confirmation": True,
        "confirmation_reason": "Deletes or moves a Google Drive file to Trash.",
        "parameters": {
            "type": "object",
            "properties": {
                "file_id": {"type": "string", "description": "Drive file ID."},
                "permanent": {"type": "boolean", "description": "Permanent delete instead of Trash (default false)."},
            },
            "required": ["file_id"],
        },
    },
    {
        "name": "docs_create",
        "service": "docs",
        "description": "Create a new Google Doc with optional initial text and parent folder.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Google Doc title."},
                "initial_text": {"type": "string", "description": "Optional initial document text."},
                "folder_id": {"type": "string", "description": "Optional Google Drive parent folder ID."},
            },
            "required": ["title"],
        },
    },
    {
        "name": "docs_read",
        "service": "docs",
        "description": "Read a Google Doc and return clean plain text and Markdown.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "document_id": {"type": "string", "description": "Google Docs document ID."},
            },
            "required": ["document_id"],
        },
    },
    {
        "name": "docs_append_section",
        "service": "docs",
        "description": "Append a new heading and paragraph section to the end of a Google Doc.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "document_id": {"type": "string", "description": "Google Docs document ID."},
                "heading": {"type": "string", "description": "Optional Heading 2 title."},
                "body_text": {"type": "string", "description": "Section paragraph content."},
            },
            "required": ["document_id"],
        },
    },
    {
        "name": "docs_batch_edit",
        "service": "docs",
        "description": "Perform targeted find-and-replace or append structured bullet lists in a Google Doc. Overwrites matching text when replacements are provided.",
        "requires_confirmation": True,
        "confirmation_reason": "Modifies/overwrites existing content inside an existing Google Doc via batchUpdate.",
        "parameters": {
            "type": "object",
            "properties": {
                "document_id": {"type": "string", "description": "Google Docs document ID."},
                "replacements": {
                    "type": "array",
                    "description": "List of {find, replace, match_case} rules.",
                    "items": {"type": "object"},
                },
                "bullet_heading": {"type": "string", "description": "Optional heading above inserted bullets."},
                "bullets": {
                    "type": "array",
                    "description": "Optional bullet strings to insert.",
                    "items": {"type": "string"},
                },
            },
            "required": ["document_id"],
        },
    },
    {
        "name": "sheets_create",
        "service": "sheets",
        "description": "Create a new Google Spreadsheet with optional tab names.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Spreadsheet title."},
                "sheet_titles": {
                    "type": "array",
                    "description": "Optional tab names.",
                    "items": {"type": "string"},
                },
                "folder_id": {"type": "string", "description": "Optional Drive parent folder ID."},
            },
            "required": ["title"],
        },
    },
    {
        "name": "sheets_list_tabs",
        "service": "sheets",
        "description": "List all worksheet tabs in a Google Spreadsheet.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "spreadsheet_id": {"type": "string", "description": "Spreadsheet ID."},
            },
            "required": ["spreadsheet_id"],
        },
    },
    {
        "name": "sheets_read_range",
        "service": "sheets",
        "description": "Read an A1 range from Google Sheets into raw values and structured JSON records.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "spreadsheet_id": {"type": "string", "description": "Spreadsheet ID."},
                "range_a1": {"type": "string", "description": "A1 range, e.g. 'ShotList!A1:J50'."},
                "has_header": {"type": "boolean", "description": "Treat row 1 as headers (default true)."},
            },
            "required": ["spreadsheet_id", "range_a1"],
        },
    },
    {
        "name": "sheets_append_rows",
        "service": "sheets",
        "description": "Append rows to a Google Sheet using USER_ENTERED (formulas supported).",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "spreadsheet_id": {"type": "string", "description": "Spreadsheet ID."},
                "range_a1": {"type": "string", "description": "Target A1 range, e.g. 'Sheet1!A:E'."},
                "rows": {"type": "array", "description": "2D array of row values.", "items": {"type": "array"}},
            },
            "required": ["spreadsheet_id", "range_a1", "rows"],
        },
    },
    {
        "name": "sheets_update_range",
        "service": "sheets",
        "description": "Overwrite a specific cell range in Google Sheets using USER_ENTERED. Requires user confirmation.",
        "requires_confirmation": True,
        "confirmation_reason": "Overwrites existing cells in the specified Google Sheet range.",
        "parameters": {
            "type": "object",
            "properties": {
                "spreadsheet_id": {"type": "string", "description": "Spreadsheet ID."},
                "range_a1": {"type": "string", "description": "A1 range to overwrite."},
                "values": {"type": "array", "description": "2D array of values.", "items": {"type": "array"}},
            },
            "required": ["spreadsheet_id", "range_a1", "values"],
        },
    },
    {
        "name": "calendar_list_events",
        "service": "calendar",
        "description": "Read upcoming Google Calendar events within an optional time range.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "calendar_id": {"type": "string", "description": "Calendar ID (default 'primary')."},
                "time_min": {"type": "string", "description": "RFC3339 start timestamp."},
                "time_max": {"type": "string", "description": "RFC3339 end timestamp."},
                "max_results": {"type": "integer", "description": "Max events to return."},
                "timezone_name": {"type": "string", "description": "IANA timezone, e.g. 'Asia/Kolkata'."},
            },
            "required": [],
        },
    },
    {
        "name": "calendar_check_free_busy",
        "service": "calendar",
        "description": "Check busy/free availability blocks for one or more calendars.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "time_min": {"type": "string", "description": "RFC3339 start timestamp."},
                "time_max": {"type": "string", "description": "RFC3339 end timestamp."},
                "calendar_ids": {"type": "array", "items": {"type": "string"}},
                "timezone_name": {"type": "string", "description": "IANA timezone."},
            },
            "required": ["time_min", "time_max"],
        },
    },
    {
        "name": "calendar_create_event",
        "service": "calendar",
        "description": "Create a timezone-aware Google Calendar event. Requires confirmation if inviting external attendees.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "summary": {"type": "string", "description": "Event title."},
                "start_iso": {"type": "string", "description": "ISO start datetime or YYYY-MM-DD."},
                "end_iso": {"type": "string", "description": "ISO end datetime or YYYY-MM-DD."},
                "description": {"type": "string"},
                "location": {"type": "string"},
                "timezone_name": {"type": "string", "description": "IANA timezone (default 'Asia/Kolkata')."},
                "attendees": {"type": "array", "items": {"type": "string"}, "description": "Optional attendee emails."},
                "calendar_id": {"type": "string"},
            },
            "required": ["summary", "start_iso", "end_iso"],
        },
    },
    {
        "name": "calendar_update_event",
        "service": "calendar",
        "description": "Update details or timing of an existing Google Calendar event.",
        "requires_confirmation": True,
        "confirmation_reason": "Updates an existing Google Calendar event.",
        "parameters": {
            "type": "object",
            "properties": {
                "event_id": {"type": "string"},
                "summary": {"type": "string"},
                "description": {"type": "string"},
                "location": {"type": "string"},
                "start_iso": {"type": "string"},
                "end_iso": {"type": "string"},
                "timezone_name": {"type": "string"},
                "calendar_id": {"type": "string"},
            },
            "required": ["event_id"],
        },
    },
    {
        "name": "gmail_search_threads",
        "service": "gmail",
        "description": "Search Gmail threads using Gmail query syntax (e.g. 'subject:shoot', 'from:producer@example.com').",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Gmail search query."},
                "max_results": {"type": "integer", "description": "Max threads to return."},
            },
            "required": [],
        },
    },
    {
        "name": "gmail_read_message",
        "service": "gmail",
        "description": "Read a Gmail message stripped to clean readable plain text.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "message_id": {"type": "string", "description": "Gmail message ID."},
            },
            "required": ["message_id"],
        },
    },
    {
        "name": "gmail_create_draft",
        "service": "gmail",
        "description": "Create a Gmail draft without sending it.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "to": {"type": "string"},
                "subject": {"type": "string"},
                "body_text": {"type": "string"},
                "cc": {"type": "string"},
                "bcc": {"type": "string"},
                "thread_id": {"type": "string"},
            },
            "required": ["to", "subject", "body_text"],
        },
    },
    {
        "name": "gmail_send_message",
        "service": "gmail",
        "description": "Send an email via Gmail. External action: NEVER call without explicit user confirmation.",
        "requires_confirmation": True,
        "confirmation_reason": "Sends a real external email from your connected Gmail account.",
        "parameters": {
            "type": "object",
            "properties": {
                "to": {"type": "string"},
                "subject": {"type": "string"},
                "body_text": {"type": "string"},
                "cc": {"type": "string"},
                "bcc": {"type": "string"},
                "thread_id": {"type": "string"},
            },
            "required": ["to", "subject", "body_text"],
        },
    },
    {
        "name": "tasks_list_lists",
        "service": "tasks",
        "description": "List all Google Tasks task lists.",
        "requires_confirmation": False,
        "parameters": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "tasks_list_open",
        "service": "tasks",
        "description": "Fetch open tasks from a Google Tasks list.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "tasklist_id": {"type": "string", "description": "Task list ID (default '@default')."},
                "show_completed": {"type": "boolean"},
            },
            "required": [],
        },
    },
    {
        "name": "tasks_create",
        "service": "tasks",
        "description": "Create a new Google Task with optional notes and due date (YYYY-MM-DD).",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "notes": {"type": "string"},
                "due_date": {"type": "string", "description": "Optional YYYY-MM-DD or RFC3339 date."},
                "tasklist_id": {"type": "string"},
            },
            "required": ["title"],
        },
    },
    {
        "name": "tasks_complete",
        "service": "tasks",
        "description": "Mark a Google Task as completed.",
        "requires_confirmation": False,
        "parameters": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string"},
                "tasklist_id": {"type": "string"},
            },
            "required": ["task_id"],
        },
    },
]

TOOL_INDEX = {tool["name"]: tool for tool in GOOGLE_WORKSPACE_TOOLS}

READ_ONLY_TOOLS = {
    "drive_list_files",
    "drive_get_link",
    "docs_read",
    "sheets_list_tabs",
    "sheets_read_range",
    "calendar_list_events",
    "calendar_check_free_busy",
    "gmail_search_threads",
    "gmail_read_message",
    "tasks_list_lists",
    "tasks_list_open",
}


def is_write_or_destructive(tool_name: str) -> bool:
    return tool_name not in READ_ONLY_TOOLS


def check_confirmation_needed(tool_name: str, arguments: dict[str, Any]) -> tuple[bool, str]:
    spec = TOOL_INDEX.get(tool_name)
    if not spec:
        return False, ""
    if spec.get("requires_confirmation"):
        return True, spec.get("confirmation_reason") or f"Confirm running {tool_name}."
    if tool_name == "calendar_create_event" and arguments.get("attendees"):
        return True, "Invites external attendees on Google Calendar and sends email notifications."
    return False, ""


def openai_tool_definitions() -> list[dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["parameters"],
            },
        }
        for t in GOOGLE_WORKSPACE_TOOLS
    ]


def gemini_function_declarations() -> list[dict[str, Any]]:
    return [
        {
            "name": t["name"],
            "description": t["description"],
            "parameters": t["parameters"],
        }
        for t in GOOGLE_WORKSPACE_TOOLS
    ]


async def execute_workspace_tool(
    tool_name: str,
    arguments: dict[str, Any] | None = None,
    *,
    confirmed: bool = False,
) -> dict[str, Any]:
    args = dict(arguments or {})
    if tool_name not in TOOL_INDEX:
        return err_result(f"Unknown Google Workspace tool '{tool_name}'.")

    needs_confirm, reason = check_confirmation_needed(tool_name, args)
    if needs_confirm and not confirmed:
        return {
            "ok": False,
            "data": {
                "requires_confirmation": True,
                "tool_name": tool_name,
                "arguments": args,
                "reason": reason,
            },
            "error": f"Confirmation required: {reason}",
            "retryable": False,
        }

    dispatch = {
        "drive_list_files": lambda a: drive_service.list_files(
            query=str(a.get("query", "")),
            file_type=str(a.get("file_type", "")),
            folder_id=str(a.get("folder_id", "")),
            page_size=int(a.get("page_size", 25)),
        ),
        "drive_create_folder": lambda a: drive_service.create_folder(
            name=str(a.get("name", "")),
            parent_id=str(a.get("parent_id", "")),
        ),
        "drive_move_or_rename": lambda a: drive_service.move_or_rename_file(
            file_id=str(a.get("file_id", "")),
            new_name=a.get("new_name"),
            new_parent_id=a.get("new_parent_id"),
        ),
        "drive_get_link": lambda a: drive_service.get_shareable_link(str(a.get("file_id", ""))),
        "drive_delete_file": lambda a: drive_service.delete_file(
            file_id=str(a.get("file_id", "")),
            permanent=bool(a.get("permanent", False)),
            confirmed=confirmed,
        ),
        "docs_create": lambda a: docs_service.create_doc(
            title=str(a.get("title", "")),
            initial_text=str(a.get("initial_text", "")),
            folder_id=str(a.get("folder_id", "")),
        ),
        "docs_read": lambda a: docs_service.read_doc(str(a.get("document_id", ""))),
        "docs_append_section": lambda a: docs_service.append_section(
            document_id=str(a.get("document_id", "")),
            heading=str(a.get("heading", "")),
            body_text=str(a.get("body_text", "")),
        ),
        "docs_batch_edit": lambda a: docs_service.batch_edit(
            document_id=str(a.get("document_id", "")),
            replacements=a.get("replacements"),
            bullets=a.get("bullets"),
            bullet_heading=str(a.get("bullet_heading", "")),
        ),
        "sheets_create": lambda a: sheets_service.create_spreadsheet(
            title=str(a.get("title", "")),
            sheet_titles=a.get("sheet_titles"),
            folder_id=str(a.get("folder_id", "")),
        ),
        "sheets_list_tabs": lambda a: sheets_service.list_tabs(str(a.get("spreadsheet_id", ""))),
        "sheets_read_range": lambda a: sheets_service.read_range(
            spreadsheet_id=str(a.get("spreadsheet_id", "")),
            range_a1=str(a.get("range_a1", "Sheet1!A1:Z100")),
            has_header=bool(a.get("has_header", True)),
        ),
        "sheets_append_rows": lambda a: sheets_service.append_rows(
            spreadsheet_id=str(a.get("spreadsheet_id", "")),
            range_a1=str(a.get("range_a1", "Sheet1!A:Z")),
            rows=a.get("rows") or [],
        ),
        "sheets_update_range": lambda a: sheets_service.update_range(
            spreadsheet_id=str(a.get("spreadsheet_id", "")),
            range_a1=str(a.get("range_a1", "")),
            values=a.get("values") or [],
        ),
        "calendar_list_events": lambda a: calendar_service.list_upcoming_events(
            calendar_id=str(a.get("calendar_id", "primary")),
            time_min=a.get("time_min"),
            time_max=a.get("time_max"),
            max_results=int(a.get("max_results", 20)),
            timezone_name=a.get("timezone_name"),
        ),
        "calendar_check_free_busy": lambda a: calendar_service.check_free_busy(
            time_min=str(a.get("time_min", "")),
            time_max=str(a.get("time_max", "")),
            calendar_ids=a.get("calendar_ids"),
            timezone_name=str(a.get("timezone_name", "UTC")),
        ),
        "calendar_create_event": lambda a: calendar_service.create_event(
            summary=str(a.get("summary", "")),
            start_iso=str(a.get("start_iso", "")),
            end_iso=str(a.get("end_iso", "")),
            description=str(a.get("description", "")),
            location=str(a.get("location", "")),
            timezone_name=str(a.get("timezone_name", "Asia/Kolkata")),
            attendees=a.get("attendees"),
            calendar_id=str(a.get("calendar_id", "primary")),
        ),
        "calendar_update_event": lambda a: calendar_service.update_event(
            event_id=str(a.get("event_id", "")),
            summary=a.get("summary"),
            description=a.get("description"),
            location=a.get("location"),
            start_iso=a.get("start_iso"),
            end_iso=a.get("end_iso"),
            timezone_name=str(a.get("timezone_name", "Asia/Kolkata")),
            calendar_id=str(a.get("calendar_id", "primary")),
        ),
        "gmail_search_threads": lambda a: gmail_service.search_threads(
            query=str(a.get("query", "")),
            max_results=int(a.get("max_results", 12)),
        ),
        "gmail_read_message": lambda a: gmail_service.read_message(str(a.get("message_id", ""))),
        "gmail_create_draft": lambda a: gmail_service.create_draft(
            to=str(a.get("to", "")),
            subject=str(a.get("subject", "")),
            body_text=str(a.get("body_text", "")),
            cc=str(a.get("cc", "")),
            bcc=str(a.get("bcc", "")),
            thread_id=a.get("thread_id"),
        ),
        "gmail_send_message": lambda a: gmail_service.send_message(
            to=str(a.get("to", "")),
            subject=str(a.get("subject", "")),
            body_text=str(a.get("body_text", "")),
            cc=str(a.get("cc", "")),
            bcc=str(a.get("bcc", "")),
            thread_id=a.get("thread_id"),
            confirmed=confirmed,
        ),
        "tasks_list_lists": lambda _a: tasks_service.list_task_lists(),
        "tasks_list_open": lambda a: tasks_service.list_open_tasks(
            tasklist_id=str(a.get("tasklist_id", "@default")),
            show_completed=bool(a.get("show_completed", False)),
        ),
        "tasks_create": lambda a: tasks_service.create_task(
            title=str(a.get("title", "")),
            notes=str(a.get("notes", "")),
            due_date=a.get("due_date"),
            tasklist_id=str(a.get("tasklist_id", "@default")),
        ),
        "tasks_complete": lambda a: tasks_service.complete_task(
            task_id=str(a.get("task_id", "")),
            tasklist_id=str(a.get("tasklist_id", "@default")),
        ),
    }

    try:
        return await dispatch[tool_name](args)
    except Exception as exc:
        return err_result(f"Tool execution error for '{tool_name}': {exc}")
