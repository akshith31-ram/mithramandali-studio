from __future__ import annotations

from typing import Generic, Literal, Optional, TypeVar

from pydantic import BaseModel

T = TypeVar("T")

GoogleServiceName = Literal["drive", "docs", "sheets", "calendar", "gmail", "tasks"]

BASE_USERINFO_SCOPES = [
    "openid",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
]

SERVICE_SCOPES: dict[GoogleServiceName, list[str]] = {
    "drive": ["https://www.googleapis.com/auth/drive"],
    "docs": ["https://www.googleapis.com/auth/documents"],
    "sheets": ["https://www.googleapis.com/auth/spreadsheets"],
    "calendar": ["https://www.googleapis.com/auth/calendar"],
    "gmail": [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.compose",
        "https://www.googleapis.com/auth/gmail.send",
    ],
    "tasks": ["https://www.googleapis.com/auth/tasks"],
}

SERVICE_LABELS: dict[GoogleServiceName, str] = {
    "drive": "Google Drive",
    "docs": "Google Docs",
    "sheets": "Google Sheets",
    "calendar": "Google Calendar",
    "gmail": "Gmail",
    "tasks": "Google Tasks",
}


class ServiceResult(BaseModel, Generic[T]):
    ok: bool
    data: Optional[T] = None
    error: Optional[str] = None
    retryable: bool = False


def ok_result(data: T) -> dict:
    return ServiceResult(ok=True, data=data).model_dump()


def err_result(error: str, retryable: bool = False) -> dict:
    return ServiceResult(ok=False, error=error, retryable=retryable).model_dump()
