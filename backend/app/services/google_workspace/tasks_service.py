from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import quote

from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.types import err_result

TASKS_BASE_URL = "https://tasks.googleapis.com/tasks/v1"


def _normalize_due_iso(due_value: Optional[str]) -> Optional[str]:
    if not due_value or not due_value.strip():
        return None
    clean = due_value.strip()
    if len(clean) == 10 and clean[4] == "-" and clean[7] == "-":
        return f"{clean}T00:00:00.000Z"
    return clean


class TasksService:
    """Modular Google Tasks API v1 client."""

    async def list_task_lists(self) -> dict[str, Any]:
        res = await oauth_manager.request("GET", f"{TASKS_BASE_URL}/users/@me/lists")
        if not res["ok"]:
            return res
        items = [
            {"id": tl.get("id"), "title": tl.get("title"), "updated": tl.get("updated")}
            for tl in res["data"].get("items", [])
        ]
        return {
            "ok": True,
            "data": {"taskLists": items, "count": len(items)},
            "error": None,
            "retryable": False,
        }

    async def create_task_list(self, title: str) -> dict[str, Any]:
        clean = title.strip()
        if not clean:
            return err_result("Task list title is required.")
        return await oauth_manager.request(
            "POST",
            f"{TASKS_BASE_URL}/users/@me/lists",
            json_body={"title": clean},
        )

    async def list_open_tasks(
        self,
        *,
        tasklist_id: str = "@default",
        show_completed: bool = False,
        max_results: int = 50,
    ) -> dict[str, Any]:
        encoded_list = quote(tasklist_id.strip() or "@default", safe="@")
        res = await oauth_manager.request(
            "GET",
            f"{TASKS_BASE_URL}/lists/{encoded_list}/tasks",
            params={
                "showCompleted": "true" if show_completed else "false",
                "showHidden": "false",
                "maxResults": max(1, min(int(max_results), 100)),
            },
        )
        if not res["ok"]:
            return res
        tasks = [
            {
                "id": t.get("id"),
                "title": t.get("title"),
                "notes": t.get("notes", ""),
                "status": t.get("status"),
                "due": t.get("due"),
                "completed": t.get("completed"),
                "updated": t.get("updated"),
            }
            for t in res["data"].get("items", [])
        ]
        return {
            "ok": True,
            "data": {"taskListId": tasklist_id, "tasks": tasks, "count": len(tasks)},
            "error": None,
            "retryable": False,
        }

    async def create_task(
        self,
        *,
        title: str,
        notes: str = "",
        due_date: Optional[str] = None,
        tasklist_id: str = "@default",
    ) -> dict[str, Any]:
        if not title.strip():
            return err_result("Task title is required.")
        body: dict[str, Any] = {"title": title.strip()}
        if notes.strip():
            body["notes"] = notes.strip()
        due_iso = _normalize_due_iso(due_date)
        if due_iso:
            body["due"] = due_iso

        encoded_list = quote(tasklist_id.strip() or "@default", safe="@")
        return await oauth_manager.request(
            "POST",
            f"{TASKS_BASE_URL}/lists/{encoded_list}/tasks",
            json_body=body,
        )

    async def complete_task(
        self,
        *,
        task_id: str,
        tasklist_id: str = "@default",
    ) -> dict[str, Any]:
        if not task_id.strip():
            return err_result("task_id is required.")
        encoded_list = quote(tasklist_id.strip() or "@default", safe="@")
        now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        return await oauth_manager.request(
            "PATCH",
            f"{TASKS_BASE_URL}/lists/{encoded_list}/tasks/{task_id.strip()}",
            json_body={"status": "completed", "completed": now_iso},
        )

    async def update_task(
        self,
        *,
        task_id: str,
        tasklist_id: str = "@default",
        title: Optional[str] = None,
        notes: Optional[str] = None,
        due_date: Optional[str] = None,
        completed: Optional[bool] = None,
    ) -> dict[str, Any]:
        if not task_id.strip():
            return err_result("task_id is required.")
        body: dict[str, Any] = {}
        if title is not None:
            body["title"] = title.strip()
        if notes is not None:
            body["notes"] = notes
        if due_date is not None:
            due_iso = _normalize_due_iso(due_date)
            body["due"] = due_iso
        if completed is not None:
            if completed:
                body["status"] = "completed"
                body["completed"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
            else:
                body["status"] = "needsAction"
                body["completed"] = None
        if not body:
            return err_result("No task fields supplied to update.")
        encoded_list = quote(tasklist_id.strip() or "@default", safe="@")
        return await oauth_manager.request(
            "PATCH",
            f"{TASKS_BASE_URL}/lists/{encoded_list}/tasks/{task_id.strip()}",
            json_body=body,
        )


tasks_service = TasksService()
