from __future__ import annotations

from typing import Any

from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.types import err_result

DOCS_BASE_URL = "https://docs.googleapis.com/v1/documents"
DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"

HEADING_PREFIX = {
    "TITLE": "# ",
    "SUBTITLE": "## ",
    "HEADING_1": "# ",
    "HEADING_2": "## ",
    "HEADING_3": "### ",
    "HEADING_4": "#### ",
    "HEADING_5": "##### ",
    "HEADING_6": "###### ",
}


def _extract_paragraph_text(paragraph: dict[str, Any]) -> str:
    parts: list[str] = []
    for elem in paragraph.get("elements", []):
        text_run = elem.get("textRun")
        if text_run and "content" in text_run:
            parts.append(text_run["content"])
    return "".join(parts)


def _doc_body_to_text(document: dict[str, Any]) -> tuple[str, str, int]:
    """Converts a Google Docs structural JSON body to (plain_text, markdown, end_index)."""
    body = document.get("body", {})
    content = body.get("content", [])
    plain_lines: list[str] = []
    md_lines: list[str] = []
    end_index = 1

    for elem in content:
        if "endIndex" in elem:
            end_index = max(end_index, int(elem["endIndex"]))
        if "paragraph" in elem:
            para = elem["paragraph"]
            raw = _extract_paragraph_text(para)
            stripped = raw.rstrip("\n")
            plain_lines.append(stripped)

            style = para.get("paragraphStyle", {}).get("namedStyleType", "NORMAL_TEXT")
            prefix = HEADING_PREFIX.get(style, "")
            if para.get("bullet") is not None and stripped:
                md_lines.append(f"- {stripped}")
            elif prefix and stripped:
                md_lines.append(f"{prefix}{stripped}")
            else:
                md_lines.append(stripped)
        elif "table" in elem:
            rows = elem["table"].get("tableRows", [])
            for r_idx, row in enumerate(rows):
                cells_txt: list[str] = []
                for cell in row.get("tableCells", []):
                    cell_parts: list[str] = []
                    for c_elem in cell.get("content", []):
                        if "paragraph" in c_elem:
                            cell_parts.append(_extract_paragraph_text(c_elem["paragraph"]).strip())
                    cells_txt.append(" ".join(p for p in cell_parts if p))
                plain_lines.append("\t".join(cells_txt))
                md_lines.append("| " + " | ".join(cells_txt) + " |")
                if r_idx == 0 and cells_txt:
                    md_lines.append("| " + " | ".join(["---"] * len(cells_txt)) + " |")

    plain_text = "\n".join(plain_lines).strip()
    markdown = "\n".join(md_lines).strip()
    return plain_text, markdown, end_index


class DocsService:
    """Modular Google Docs API v1 + Drive creation service."""

    async def create_doc(
        self,
        *,
        title: str,
        initial_text: str = "",
        folder_id: str = "",
    ) -> dict[str, Any]:
        clean_title = title.strip()
        if not clean_title:
            return err_result("Document title is required.")

        if folder_id.strip():
            # Creating via Drive lets us place the Doc directly inside a target Drive folder.
            create_res = await oauth_manager.request(
                "POST",
                DRIVE_FILES_URL,
                params={"fields": "id,name,webViewLink", "supportsAllDrives": "true"},
                json_body={
                    "name": clean_title,
                    "mimeType": "application/vnd.google-apps.document",
                    "parents": [folder_id.strip()],
                },
            )
            if not create_res["ok"]:
                return create_res
            doc_id = create_res["data"]["id"]
            web_view_link = create_res["data"].get("webViewLink") or f"https://docs.google.com/document/d/{doc_id}/edit"
        else:
            create_res = await oauth_manager.request(
                "POST",
                DOCS_BASE_URL,
                json_body={"title": clean_title},
            )
            if not create_res["ok"]:
                return create_res
            doc_id = create_res["data"]["documentId"]
            web_view_link = f"https://docs.google.com/document/d/{doc_id}/edit"

        if initial_text.strip():
            batch_res = await oauth_manager.request(
                "POST",
                f"{DOCS_BASE_URL}/{doc_id}:batchUpdate",
                json_body={
                    "requests": [
                        {
                            "insertText": {
                                "location": {"index": 1},
                                "text": initial_text.rstrip() + "\n",
                            }
                        }
                    ]
                },
            )
            if not batch_res["ok"]:
                return batch_res

        return {
            "ok": True,
            "data": {
                "documentId": doc_id,
                "title": clean_title,
                "webViewLink": web_view_link,
            },
            "error": None,
            "retryable": False,
        }

    async def read_doc(self, document_id: str) -> dict[str, Any]:
        if not document_id.strip():
            return err_result("document_id is required.")
        res = await oauth_manager.request("GET", f"{DOCS_BASE_URL}/{document_id.strip()}")
        if not res["ok"]:
            return res
        doc = res["data"]
        plain_text, markdown, end_index = _doc_body_to_text(doc)
        return {
            "ok": True,
            "data": {
                "documentId": doc.get("documentId", document_id),
                "title": doc.get("title", ""),
                "revisionId": doc.get("revisionId"),
                "endIndex": end_index,
                "plainText": plain_text,
                "markdown": markdown,
                "webViewLink": f"https://docs.google.com/document/d/{document_id.strip()}/edit",
            },
            "error": None,
            "retryable": False,
        }

    async def append_section(
        self,
        *,
        document_id: str,
        heading: str = "",
        body_text: str = "",
    ) -> dict[str, Any]:
        if not document_id.strip():
            return err_result("document_id is required.")
        if not heading.strip() and not body_text.strip():
            return err_result("Provide heading and/or body_text to append.")

        cur = await self.read_doc(document_id)
        if not cur["ok"]:
            return cur

        # Docs API inserts before the final document trailing newline at (endIndex - 1)
        insert_idx = max(1, int(cur["data"]["endIndex"]) - 1)
        prefix_nl = "\n" if cur["data"]["plainText"] else ""
        heading_line = f"{heading.strip()}\n" if heading.strip() else ""
        body_block = f"{body_text.strip()}\n" if body_text.strip() else ""
        full_insert = f"{prefix_nl}{heading_line}{body_block}"

        requests: list[dict[str, Any]] = [
            {
                "insertText": {
                    "location": {"index": insert_idx},
                    "text": full_insert,
                }
            }
        ]
        if heading.strip():
            h_start = insert_idx + len(prefix_nl)
            h_end = h_start + len(heading_line)
            requests.append(
                {
                    "updateParagraphStyle": {
                        "range": {"startIndex": h_start, "endIndex": h_end},
                        "paragraphStyle": {"namedStyleType": "HEADING_2"},
                        "fields": "namedStyleType",
                    }
                }
            )

        res = await oauth_manager.request(
            "POST",
            f"{DOCS_BASE_URL}/{document_id.strip()}:batchUpdate",
            json_body={"requests": requests},
        )
        if not res["ok"]:
            return res
        return {
            "ok": True,
            "data": {
                "documentId": document_id.strip(),
                "appendedChars": len(full_insert),
                "webViewLink": f"https://docs.google.com/document/d/{document_id.strip()}/edit",
            },
            "error": None,
            "retryable": False,
        }

    async def batch_edit(
        self,
        *,
        document_id: str,
        replacements: list[dict[str, Any]] | None = None,
        bullets: list[str] | None = None,
        bullet_heading: str = "",
    ) -> dict[str, Any]:
        if not document_id.strip():
            return err_result("document_id is required.")

        requests: list[dict[str, Any]] = []
        for rule in replacements or []:
            find_txt = str(rule.get("find") or "")
            rep_txt = str(rule.get("replace") or "")
            if not find_txt:
                continue
            requests.append(
                {
                    "replaceAllText": {
                        "containsText": {
                            "text": find_txt,
                            "matchCase": bool(rule.get("match_case", True)),
                        },
                        "replaceText": rep_txt,
                    }
                }
            )

        clean_bullets = [str(item).strip() for item in (bullets or []) if str(item).strip()]
        if clean_bullets:
            cur = await self.read_doc(document_id)
            if not cur["ok"]:
                return cur
            insert_idx = max(1, int(cur["data"]["endIndex"]) - 1)
            prefix = "\n" if cur["data"]["plainText"] else ""
            cursor = insert_idx + len(prefix)
            chunk = prefix

            if bullet_heading.strip():
                h_txt = f"{bullet_heading.strip()}\n"
                chunk += h_txt
                h_start = cursor
                h_end = h_start + len(h_txt)
                cursor = h_end
            else:
                h_start = h_end = 0

            bullets_txt = "\n".join(clean_bullets) + "\n"
            b_start = cursor
            b_end = b_start + len(bullets_txt)
            chunk += bullets_txt

            requests.append({"insertText": {"location": {"index": insert_idx}, "text": chunk}})
            if bullet_heading.strip():
                requests.append(
                    {
                        "updateParagraphStyle": {
                            "range": {"startIndex": h_start, "endIndex": h_end},
                            "paragraphStyle": {"namedStyleType": "HEADING_2"},
                            "fields": "namedStyleType",
                        }
                    }
                )
            requests.append(
                {
                    "createParagraphBullets": {
                        "range": {"startIndex": b_start, "endIndex": b_end},
                        "bulletPreset": "BULLET_DISC_CIRCLE_SQUARE",
                    }
                }
            )

        if not requests:
            return err_result("No valid replacement rules or bullets provided.")

        res = await oauth_manager.request(
            "POST",
            f"{DOCS_BASE_URL}/{document_id.strip()}:batchUpdate",
            json_body={"requests": requests},
        )
        if not res["ok"]:
            return res
        return {
            "ok": True,
            "data": {
                "documentId": document_id.strip(),
                "appliedRequests": len(requests),
                "replies": res["data"].get("replies", []),
                "webViewLink": f"https://docs.google.com/document/d/{document_id.strip()}/edit",
            },
            "error": None,
            "retryable": False,
        }

    async def replace_doc_content(self, *, document_id: str, full_text: str) -> dict[str, Any]:
        """Replaces the full body text of an existing Google Doc cleanly via batchUpdate."""
        if not document_id.strip():
            return err_result("document_id is required.")
        cur = await self.read_doc(document_id)
        if not cur["ok"]:
            return cur
        end_index = int(cur["data"]["endIndex"])
        requests: list[dict[str, Any]] = []
        if end_index > 2:
            requests.append(
                {
                    "deleteContentRange": {
                        "range": {
                            "startIndex": 1,
                            "endIndex": end_index - 1,
                        }
                    }
                }
            )
        if full_text:
            requests.append(
                {
                    "insertText": {
                        "location": {"index": 1},
                        "text": full_text.rstrip() + "\n",
                    }
                }
            )
        if not requests:
            return await self.read_doc(document_id)

        upd = await oauth_manager.request(
            "POST",
            f"{DOCS_BASE_URL}/{document_id.strip()}:batchUpdate",
            json_body={"requests": requests},
        )
        if not upd["ok"]:
            return upd
        return await self.read_doc(document_id)


docs_service = DocsService()
