from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import quote

from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.types import err_result

CALENDAR_BASE_URL = "https://www.googleapis.com/calendar/v3"


def _build_event_time(value: str, timezone_name: str) -> dict[str, str]:
    clean = value.strip()
    if len(clean) == 10 and clean[4] == "-" and clean[7] == "-":
        return {"date": clean}
    payload = {"dateTime": clean}
    if timezone_name.strip():
        payload["timeZone"] = timezone_name.strip()
    return payload


class CalendarService:
    """Modular Google Calendar API v3 client with timezone support."""

    async def list_upcoming_events(
        self,
        *,
        calendar_id: str = "primary",
        time_min: Optional[str] = None,
        time_max: Optional[str] = None,
        max_results: int = 20,
        timezone_name: Optional[str] = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "singleEvents": "true",
            "orderBy": "startTime",
            "maxResults": max(1, min(int(max_results), 100)),
            "timeMin": time_min or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        if time_max:
            params["timeMax"] = time_max
        if timezone_name:
            params["timeZone"] = timezone_name

        encoded_cal = quote(calendar_id.strip() or "primary", safe="")
        res = await oauth_manager.request("GET", f"{CALENDAR_BASE_URL}/calendars/{encoded_cal}/events", params=params)
        if not res["ok"]:
            return res

        items = [
            {
                "id": ev.get("id"),
                "summary": ev.get("summary", "(Untitled)"),
                "description": ev.get("description", ""),
                "location": ev.get("location", ""),
                "start": ev.get("start"),
                "end": ev.get("end"),
                "htmlLink": ev.get("htmlLink"),
                "status": ev.get("status"),
            }
            for ev in res["data"].get("items", [])
        ]
        return {
            "ok": True,
            "data": {"calendarId": calendar_id, "timeZone": res["data"].get("timeZone"), "events": items},
            "error": None,
            "retryable": False,
        }

    async def check_free_busy(
        self,
        *,
        time_min: str,
        time_max: str,
        calendar_ids: list[str] | None = None,
        timezone_name: str = "UTC",
    ) -> dict[str, Any]:
        if not time_min.strip() or not time_max.strip():
            return err_result("time_min and time_max ISO timestamps are required.")
        cals = [{"id": cid.strip()} for cid in (calendar_ids or ["primary"]) if cid.strip()]
        res = await oauth_manager.request(
            "POST",
            f"{CALENDAR_BASE_URL}/freeBusy",
            json_body={
                "timeMin": time_min.strip(),
                "timeMax": time_max.strip(),
                "timeZone": timezone_name or "UTC",
                "items": cals,
            },
        )
        if not res["ok"]:
            return res
        return {
            "ok": True,
            "data": {
                "timeMin": res["data"].get("timeMin", time_min),
                "timeMax": res["data"].get("timeMax", time_max),
                "calendars": res["data"].get("calendars", {}),
            },
            "error": None,
            "retryable": False,
        }

    async def create_event(
        self,
        *,
        summary: str,
        start_iso: str,
        end_iso: str,
        description: str = "",
        location: str = "",
        timezone_name: str = "Asia/Kolkata",
        attendees: list[str] | None = None,
        calendar_id: str = "primary",
    ) -> dict[str, Any]:
        if not summary.strip() or not start_iso.strip() or not end_iso.strip():
            return err_result("summary, start_iso, and end_iso are required.")
        body: dict[str, Any] = {
            "summary": summary.strip(),
            "start": _build_event_time(start_iso, timezone_name),
            "end": _build_event_time(end_iso, timezone_name),
        }
        if description.strip():
            body["description"] = description.strip()
        if location.strip():
            body["location"] = location.strip()
        if attendees:
            body["attendees"] = [{"email": email.strip()} for email in attendees if email.strip()]

        encoded_cal = quote(calendar_id.strip() or "primary", safe="")
        res = await oauth_manager.request("POST", f"{CALENDAR_BASE_URL}/calendars/{encoded_cal}/events", json_body=body)
        if not res["ok"]:
            return res
        ev = res["data"]
        return {
            "ok": True,
            "data": {
                "id": ev.get("id"),
                "summary": ev.get("summary"),
                "start": ev.get("start"),
                "end": ev.get("end"),
                "htmlLink": ev.get("htmlLink"),
            },
            "error": None,
            "retryable": False,
        }

    async def update_event(
        self,
        *,
        event_id: str,
        summary: Optional[str] = None,
        description: Optional[str] = None,
        location: Optional[str] = None,
        start_iso: Optional[str] = None,
        end_iso: Optional[str] = None,
        timezone_name: str = "Asia/Kolkata",
        calendar_id: str = "primary",
    ) -> dict[str, Any]:
        if not event_id.strip():
            return err_result("event_id is required.")
        patch: dict[str, Any] = {}
        if summary is not None:
            patch["summary"] = summary.strip()
        if description is not None:
            patch["description"] = description.strip()
        if location is not None:
            patch["location"] = location.strip()
        if start_iso is not None and start_iso.strip():
            patch["start"] = _build_event_time(start_iso, timezone_name)
        if end_iso is not None and end_iso.strip():
            patch["end"] = _build_event_time(end_iso, timezone_name)
        if not patch:
            return err_result("Provide at least one field to update.")

        encoded_cal = quote(calendar_id.strip() or "primary", safe="")
        return await oauth_manager.request(
            "PATCH",
            f"{CALENDAR_BASE_URL}/calendars/{encoded_cal}/events/{event_id.strip()}",
            json_body=patch,
        )


calendar_service = CalendarService()
