from __future__ import annotations

from typing import Any
from urllib.parse import quote

from app.services.google_workspace.drive_service import drive_service
from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.types import err_result

SHEETS_BASE_URL = "https://sheets.googleapis.com/v4/spreadsheets"


def _rows_to_records(values: list[list[Any]], has_header: bool) -> tuple[list[str], list[dict[str, Any]]]:
    if not values or not has_header:
        return [], []
    headers = [str(col).strip() or f"col_{idx + 1}" for idx, col in enumerate(values[0])]
    records: list[dict[str, Any]] = []
    for row in values[1:]:
        rec: dict[str, Any] = {}
        for idx, h in enumerate(headers):
            rec[h] = row[idx] if idx < len(row) else ""
        records.append(rec)
    return headers, records


class SheetsService:
    """Modular Google Sheets API v4 client with USER_ENTERED formula preservation."""

    async def create_spreadsheet(
        self,
        *,
        title: str,
        sheet_titles: list[str] | None = None,
        folder_id: str = "",
    ) -> dict[str, Any]:
        clean_title = title.strip()
        if not clean_title:
            return err_result("Spreadsheet title is required.")

        body: dict[str, Any] = {"properties": {"title": clean_title}}
        clean_tabs = [t.strip() for t in (sheet_titles or []) if t.strip()]
        if clean_tabs:
            body["sheets"] = [{"properties": {"title": tab}} for tab in clean_tabs]

        res = await oauth_manager.request("POST", SHEETS_BASE_URL, json_body=body)
        if not res["ok"]:
            return res

        sheet_id = res["data"]["spreadsheetId"]
        if folder_id.strip():
            await drive_service.move_or_rename_file(file_id=sheet_id, new_parent_id=folder_id.strip())

        tabs = [s.get("properties", {}).get("title") for s in res["data"].get("sheets", [])]
        return {
            "ok": True,
            "data": {
                "spreadsheetId": sheet_id,
                "title": clean_title,
                "spreadsheetUrl": res["data"].get("spreadsheetUrl")
                or f"https://docs.google.com/spreadsheets/d/{sheet_id}/edit",
                "tabs": tabs,
            },
            "error": None,
            "retryable": False,
        }

    async def list_tabs(self, spreadsheet_id: str) -> dict[str, Any]:
        if not spreadsheet_id.strip():
            return err_result("spreadsheet_id is required.")
        res = await oauth_manager.request(
            "GET",
            f"{SHEETS_BASE_URL}/{spreadsheet_id.strip()}",
            params={"fields": "spreadsheetId,properties.title,spreadsheetUrl,sheets.properties"},
        )
        if not res["ok"]:
            return res
        sheets = []
        for s in res["data"].get("sheets", []):
            props = s.get("properties", {})
            sheets.append(
                {
                    "sheetId": props.get("sheetId"),
                    "title": props.get("title"),
                    "index": props.get("index"),
                    "gridProperties": props.get("gridProperties"),
                }
            )
        return {
            "ok": True,
            "data": {
                "spreadsheetId": res["data"].get("spreadsheetId", spreadsheet_id),
                "title": res["data"].get("properties", {}).get("title", ""),
                "spreadsheetUrl": res["data"].get("spreadsheetUrl"),
                "tabs": sheets,
            },
            "error": None,
            "retryable": False,
        }

    async def read_range(
        self,
        *,
        spreadsheet_id: str,
        range_a1: str = "Sheet1!A1:Z100",
        has_header: bool = True,
    ) -> dict[str, Any]:
        if not spreadsheet_id.strip() or not range_a1.strip():
            return err_result("spreadsheet_id and range_a1 are required.")
        encoded_range = quote(range_a1.strip(), safe="!:'$")
        res = await oauth_manager.request(
            "GET",
            f"{SHEETS_BASE_URL}/{spreadsheet_id.strip()}/values/{encoded_range}",
        )
        if not res["ok"]:
            return res
        values = res["data"].get("values", [])
        headers, records = _rows_to_records(values, has_header=has_header)
        return {
            "ok": True,
            "data": {
                "range": res["data"].get("range", range_a1),
                "values": values,
                "headers": headers,
                "rows": records,
                "rowCount": len(values),
            },
            "error": None,
            "retryable": False,
        }

    async def append_rows(
        self,
        *,
        spreadsheet_id: str,
        range_a1: str,
        rows: list[list[Any]],
    ) -> dict[str, Any]:
        if not spreadsheet_id.strip() or not range_a1.strip():
            return err_result("spreadsheet_id and range_a1 are required.")
        if not rows:
            return err_result("At least one row is required to append.")
        encoded_range = quote(range_a1.strip(), safe="!:'$")
        res = await oauth_manager.request(
            "POST",
            f"{SHEETS_BASE_URL}/{spreadsheet_id.strip()}/values/{encoded_range}:append",
            params={"valueInputOption": "USER_ENTERED", "insertDataOption": "INSERT_ROWS"},
            json_body={"values": rows},
        )
        if not res["ok"]:
            return res
        return {
            "ok": True,
            "data": {
                "spreadsheetId": spreadsheet_id.strip(),
                "updates": res["data"].get("updates", {}),
            },
            "error": None,
            "retryable": False,
        }

    async def update_range(
        self,
        *,
        spreadsheet_id: str,
        range_a1: str,
        values: list[list[Any]],
    ) -> dict[str, Any]:
        if not spreadsheet_id.strip() or not range_a1.strip():
            return err_result("spreadsheet_id and range_a1 are required.")
        encoded_range = quote(range_a1.strip(), safe="!:'$")
        res = await oauth_manager.request(
            "PUT",
            f"{SHEETS_BASE_URL}/{spreadsheet_id.strip()}/values/{encoded_range}",
            params={"valueInputOption": "USER_ENTERED"},
            json_body={"values": values},
        )
        if not res["ok"]:
            return res
        return {
            "ok": True,
            "data": {
                "spreadsheetId": spreadsheet_id.strip(),
                "updatedRange": res["data"].get("updatedRange", range_a1),
                "updatedRows": res["data"].get("updatedRows", 0),
                "updatedCells": res["data"].get("updatedCells", 0),
            },
            "error": None,
            "retryable": False,
        }

    async def batch_update_values(
        self,
        *,
        spreadsheet_id: str,
        data: list[dict[str, Any]],
    ) -> dict[str, Any]:
        if not spreadsheet_id.strip() or not data:
            return err_result("spreadsheet_id and non-empty data updates are required.")
        res = await oauth_manager.request(
            "POST",
            f"{SHEETS_BASE_URL}/{spreadsheet_id.strip()}/values:batchUpdate",
            json_body={
                "valueInputOption": "USER_ENTERED",
                "data": data,
            },
        )
        if not res["ok"]:
            return res
        return {
            "ok": True,
            "data": {
                "spreadsheetId": spreadsheet_id.strip(),
                "totalUpdatedRows": res["data"].get("totalUpdatedRows", 0),
                "totalUpdatedCells": res["data"].get("totalUpdatedCells", 0),
                "responses": res["data"].get("responses", []),
            },
            "error": None,
            "retryable": False,
        }


sheets_service = SheetsService()
