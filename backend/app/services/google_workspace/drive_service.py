from __future__ import annotations

import json
import uuid
from typing import Any, Optional

from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.types import err_result

DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"

TYPE_TO_MIME = {
    "folder": "application/vnd.google-apps.folder",
    "doc": "application/vnd.google-apps.document",
    "document": "application/vnd.google-apps.document",
    "sheet": "application/vnd.google-apps.spreadsheet",
    "spreadsheet": "application/vnd.google-apps.spreadsheet",
    "slides": "application/vnd.google-apps.presentation",
    "pdf": "application/pdf",
    "image": "image/",
    "audio": "audio/",
    "video": "video/",
}

DEFAULT_FIELDS = "id,name,mimeType,modifiedTime,createdTime,size,parents,webViewLink,webContentLink"


def _escape_drive_query_literal(value: str) -> str:
    return value.replace("\\", "\\\\").replace("'", "\\'")


class DriveService:
    """Modular Google Drive API v3 client built on shared GoogleOAuthManager."""

    async def list_files(
        self,
        *,
        query: str = "",
        file_type: str = "",
        folder_id: str = "",
        page_size: int = 25,
        order_by: str = "modifiedTime desc",
    ) -> dict[str, Any]:
        clauses = ["trashed = false"]
        if query.strip():
            escaped = _escape_drive_query_literal(query.strip())
            clauses.append(f"name contains '{escaped}'")
        if folder_id.strip():
            escaped_folder = _escape_drive_query_literal(folder_id.strip())
            clauses.append(f"'{escaped_folder}' in parents")
        if file_type.strip():
            ft = file_type.strip().lower()
            mapped = TYPE_TO_MIME.get(ft, ft)
            if mapped.endswith("/"):
                clauses.append(f"mimeType contains '{_escape_drive_query_literal(mapped)}'")
            else:
                clauses.append(f"mimeType = '{_escape_drive_query_literal(mapped)}'")

        params = {
            "q": " and ".join(clauses),
            "pageSize": max(1, min(int(page_size), 100)),
            "orderBy": order_by,
            "fields": f"files({DEFAULT_FIELDS}),nextPageToken",
            "supportsAllDrives": "true",
            "includeItemsFromAllDrives": "true",
        }
        res = await oauth_manager.request("GET", DRIVE_FILES_URL, params=params)
        if not res["ok"]:
            return res
        files = res["data"].get("files", [])
        return {
            "ok": True,
            "data": {"files": files, "count": len(files), "nextPageToken": res["data"].get("nextPageToken")},
            "error": None,
            "retryable": False,
        }

    async def get_file_metadata(self, file_id: str) -> dict[str, Any]:
        if not file_id.strip():
            return err_result("file_id is required.")
        return await oauth_manager.request(
            "GET",
            f"{DRIVE_FILES_URL}/{file_id}",
            params={"fields": DEFAULT_FIELDS, "supportsAllDrives": "true"},
        )

    async def create_folder(self, *, name: str, parent_id: str = "") -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name:
            return err_result("Folder name is required.")
        body: dict[str, Any] = {
            "name": clean_name,
            "mimeType": "application/vnd.google-apps.folder",
        }
        if parent_id.strip():
            body["parents"] = [parent_id.strip()]
        return await oauth_manager.request(
            "POST",
            DRIVE_FILES_URL,
            params={"fields": DEFAULT_FIELDS, "supportsAllDrives": "true"},
            json_body=body,
        )

    async def upload_file(
        self,
        *,
        name: str,
        content_bytes: bytes,
        mime_type: str = "application/octet-stream",
        parent_id: str = "",
        description: str = "",
    ) -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name:
            return err_result("File name is required for upload.")
        metadata: dict[str, Any] = {"name": clean_name}
        if parent_id.strip():
            metadata["parents"] = [parent_id.strip()]
        if description.strip():
            metadata["description"] = description.strip()

        boundary = f"mithramandali_{uuid.uuid4().hex}"
        meta_json = json.dumps(metadata).encode("utf-8")
        parts = [
            f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".encode("utf-8"),
            meta_json,
            f"\r\n--{boundary}\r\nContent-Type: {mime_type}\r\n\r\n".encode("utf-8"),
            content_bytes,
            f"\r\n--{boundary}--\r\n".encode("utf-8"),
        ]
        payload = b"".join(parts)

        return await oauth_manager.request(
            "POST",
            DRIVE_UPLOAD_URL,
            params={
                "uploadType": "multipart",
                "fields": DEFAULT_FIELDS,
                "supportsAllDrives": "true",
            },
            content=payload,
            headers={"Content-Type": f"multipart/related; boundary={boundary}"},
            timeout=60.0,
        )

    async def move_or_rename_file(
        self,
        *,
        file_id: str,
        new_name: Optional[str] = None,
        new_parent_id: Optional[str] = None,
    ) -> dict[str, Any]:
        if not file_id.strip():
            return err_result("file_id is required.")
        params: dict[str, Any] = {"fields": DEFAULT_FIELDS, "supportsAllDrives": "true"}
        body: dict[str, Any] = {}
        if new_name is not None and new_name.strip():
            body["name"] = new_name.strip()

        if new_parent_id is not None and new_parent_id.strip():
            current = await self.get_file_metadata(file_id)
            if not current["ok"]:
                return current
            old_parents = current["data"].get("parents") or []
            params["addParents"] = new_parent_id.strip()
            if old_parents:
                params["removeParents"] = ",".join(old_parents)

        if not body and "addParents" not in params:
            return err_result("Provide new_name and/or new_parent_id to update the file.")

        return await oauth_manager.request(
            "PATCH",
            f"{DRIVE_FILES_URL}/{file_id}",
            params=params,
            json_body=body or {},
        )

    async def get_shareable_link(self, file_id: str) -> dict[str, Any]:
        """Returns the Drive file's clean view link without altering visibility ACLs."""
        meta = await self.get_file_metadata(file_id)
        if not meta["ok"]:
            return meta
        file_obj = meta["data"]
        view_link = file_obj.get("webViewLink") or f"https://drive.google.com/file/d/{file_id}/view"
        return {
            "ok": True,
            "data": {
                "id": file_obj.get("id", file_id),
                "name": file_obj.get("name", ""),
                "mimeType": file_obj.get("mimeType", ""),
                "webViewLink": view_link,
                "webContentLink": file_obj.get("webContentLink"),
            },
            "error": None,
            "retryable": False,
        }

    async def delete_file(self, *, file_id: str, permanent: bool = False, confirmed: bool = False) -> dict[str, Any]:
        if not file_id.strip():
            return err_result("file_id is required.")
        if not confirmed:
            return err_result(
                "Confirmation required before deleting or trashing a Google Drive file. Pass confirmed=True only after explicit user approval."
            )
        if permanent:
            res = await oauth_manager.request(
                "DELETE",
                f"{DRIVE_FILES_URL}/{file_id}",
                params={"supportsAllDrives": "true"},
            )
            if not res["ok"]:
                return res
            return {
                "ok": True,
                "data": {"id": file_id, "deleted": True, "permanent": True},
                "error": None,
                "retryable": False,
            }

        return await oauth_manager.request(
            "PATCH",
            f"{DRIVE_FILES_URL}/{file_id}",
            params={"fields": DEFAULT_FIELDS, "supportsAllDrives": "true"},
            json_body={"trashed": True},
        )


drive_service = DriveService()
