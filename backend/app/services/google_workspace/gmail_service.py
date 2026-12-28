from __future__ import annotations

import base64
from email.message import EmailMessage
from html import unescape
from html.parser import HTMLParser
import re
from typing import Any, Optional

from app.services.google_workspace.oauth_manager import oauth_manager
from app.services.google_workspace.types import err_result

GMAIL_BASE_URL = "https://gmail.googleapis.com/gmail/v1/users/me"

BLOCK_TAGS = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"}
SKIP_TAGS = {"script", "style", "head"}


class _PlainHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        if t in SKIP_TAGS:
            self._skip_depth += 1
        elif self._skip_depth == 0 and t in BLOCK_TAGS:
            self._chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif self._skip_depth == 0 and t in BLOCK_TAGS:
            self._chunks.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0 and data:
            self._chunks.append(data)

    def text(self) -> str:
        raw = unescape("".join(self._chunks))
        raw = re.sub(r"[ \t]+\n", "\n", raw)
        raw = re.sub(r"\n{3,}", "\n\n", raw)
        return raw.strip()


def strip_html_to_text(html_content: str) -> str:
    parser = _PlainHTMLParser()
    parser.feed(html_content)
    parser.close()
    return parser.text()


def _decode_b64url(data: str) -> str:
    padded = data + "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8", errors="replace")


def _extract_body_text(payload: dict[str, Any]) -> str:
    plain_parts: list[str] = []
    html_parts: list[str] = []

    def _walk(part: dict[str, Any]) -> None:
        mime = (part.get("mimeType") or "").lower()
        body_data = part.get("body", {}).get("data")
        if body_data:
            decoded = _decode_b64url(body_data)
            if mime == "text/plain":
                plain_parts.append(decoded.strip())
            elif mime == "text/html":
                html_parts.append(strip_html_to_text(decoded))
        for sub in part.get("parts", []) or []:
            _walk(sub)

    _walk(payload)
    if plain_parts:
        return "\n\n".join(p for p in plain_parts if p)
    return "\n\n".join(h for h in html_parts if h)


def _headers_map(headers: list[dict[str, str]]) -> dict[str, str]:
    return {h.get("name", "").lower(): h.get("value", "") for h in headers}


def _encode_email_raw(
    *,
    to: str,
    subject: str,
    body_text: str,
    cc: str = "",
    bcc: str = "",
) -> str:
    msg = EmailMessage()
    msg["To"] = to.strip()
    msg["Subject"] = subject.strip()
    if cc.strip():
        msg["Cc"] = cc.strip()
    if bcc.strip():
        msg["Bcc"] = bcc.strip()
    msg.set_content(body_text, subtype="plain", charset="utf-8")
    return base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")


class GmailService:
    """Modular Gmail API v1 client with strict draft-first send confirmation."""

    async def search_threads(self, *, query: str = "", max_results: int = 12) -> dict[str, Any]:
        params: dict[str, Any] = {"maxResults": max(1, min(int(max_results), 30))}
        if query.strip():
            params["q"] = query.strip()

        list_res = await oauth_manager.request("GET", f"{GMAIL_BASE_URL}/threads", params=params)
        if not list_res["ok"]:
            return list_res

        threads_raw = list_res["data"].get("threads", [])
        threads: list[dict[str, Any]] = []
        for t in threads_raw[:15]:
            tid = t.get("id")
            if not tid:
                continue
            detail = await oauth_manager.request(
                "GET",
                f"{GMAIL_BASE_URL}/threads/{tid}",
                params={"format": "metadata", "metadataHeaders": ["Subject", "From", "To", "Date"]},
            )
            if not detail["ok"]:
                threads.append({"id": tid, "snippet": t.get("snippet", "")})
                continue
            msgs = detail["data"].get("messages", [])
            last_headers = _headers_map(msgs[-1].get("payload", {}).get("headers", [])) if msgs else {}
            first_headers = _headers_map(msgs[0].get("payload", {}).get("headers", [])) if msgs else {}
            threads.append(
                {
                    "id": tid,
                    "subject": first_headers.get("subject") or "(No Subject)",
                    "from": last_headers.get("from", ""),
                    "date": last_headers.get("date", ""),
                    "snippet": detail["data"].get("snippet") or t.get("snippet", ""),
                    "messageCount": len(msgs),
                    "latestMessageId": msgs[-1].get("id") if msgs else None,
                }
            )

        return {
            "ok": True,
            "data": {"threads": threads, "count": len(threads)},
            "error": None,
            "retryable": False,
        }

    async def read_message(self, message_id: str) -> dict[str, Any]:
        if not message_id.strip():
            return err_result("message_id is required.")
        res = await oauth_manager.request(
            "GET",
            f"{GMAIL_BASE_URL}/messages/{message_id.strip()}",
            params={"format": "full"},
        )
        if not res["ok"]:
            return res
        msg = res["data"]
        payload = msg.get("payload", {})
        hdrs = _headers_map(payload.get("headers", []))
        body_text = _extract_body_text(payload) or msg.get("snippet", "")
        return {
            "ok": True,
            "data": {
                "id": msg.get("id", message_id),
                "threadId": msg.get("threadId"),
                "subject": hdrs.get("subject", "(No Subject)"),
                "from": hdrs.get("from", ""),
                "to": hdrs.get("to", ""),
                "date": hdrs.get("date", ""),
                "snippet": msg.get("snippet", ""),
                "bodyText": body_text,
                "labelIds": msg.get("labelIds", []),
            },
            "error": None,
            "retryable": False,
        }

    async def create_draft(
        self,
        *,
        to: str,
        subject: str,
        body_text: str,
        cc: str = "",
        bcc: str = "",
        thread_id: Optional[str] = None,
    ) -> dict[str, Any]:
        if not to.strip() or not subject.strip():
            return err_result("Recipient 'to' and 'subject' are required to create a draft.")
        raw = _encode_email_raw(to=to, subject=subject, body_text=body_text, cc=cc, bcc=bcc)
        message_obj: dict[str, Any] = {"raw": raw}
        if thread_id and thread_id.strip():
            message_obj["threadId"] = thread_id.strip()

        res = await oauth_manager.request(
            "POST",
            f"{GMAIL_BASE_URL}/drafts",
            json_body={"message": message_obj},
        )
        if not res["ok"]:
            return res
        draft = res["data"]
        return {
            "ok": True,
            "data": {
                "id": draft.get("id"),
                "message": draft.get("message", {}),
                "to": to.strip(),
                "subject": subject.strip(),
            },
            "error": None,
            "retryable": False,
        }

    async def send_message(
        self,
        *,
        to: str,
        subject: str,
        body_text: str,
        cc: str = "",
        bcc: str = "",
        thread_id: Optional[str] = None,
        confirmed: bool = False,
    ) -> dict[str, Any]:
        """NEVER sends silently: requires confirmed=True after explicit user confirmation."""
        if not confirmed:
            return err_result(
                "Sending an email requires explicit user confirmation. Create a draft or review the preview and pass confirmed=True only after user approval."
            )
        if not to.strip() or not subject.strip():
            return err_result("Recipient 'to' and 'subject' are required.")
        raw = _encode_email_raw(to=to, subject=subject, body_text=body_text, cc=cc, bcc=bcc)
        body: dict[str, Any] = {"raw": raw}
        if thread_id and thread_id.strip():
            body["threadId"] = thread_id.strip()

        res = await oauth_manager.request("POST", f"{GMAIL_BASE_URL}/messages/send", json_body=body)
        if not res["ok"]:
            return res
        sent = res["data"]
        return {
            "ok": True,
            "data": {
                "id": sent.get("id"),
                "threadId": sent.get("threadId"),
                "labelIds": sent.get("labelIds", []),
                "sent": True,
            },
            "error": None,
            "retryable": False,
        }


gmail_service = GmailService()
