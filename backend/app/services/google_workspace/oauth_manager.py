from __future__ import annotations

import asyncio
import json
import secrets
import time
from typing import Any, Optional
from urllib.parse import urlencode

import httpx

from app import config as studio_config
from app.services.google_workspace.types import (
    BASE_USERINFO_SCOPES,
    SERVICE_LABELS,
    SERVICE_SCOPES,
    GoogleServiceName,
    err_result,
    ok_result,
)

GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke"
GOOGLE_USERINFO_ENDPOINT = "https://www.googleapis.com/oauth2/v2/userinfo"

DEFAULT_ENABLED_SERVICES: dict[GoogleServiceName, bool] = {
    "drive": True,
    "docs": True,
    "sheets": True,
    "calendar": False,
    "gmail": False,
    "tasks": False,
}

# In-memory CSRF state store: state_token -> { created_at, requested_services }
_PENDING_OAUTH_STATES: dict[str, dict[str, Any]] = {}


def _mask_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 8:
        return "••••••••"
    return f"{secret[:4]}••••{secret[-4:]}"


class GoogleOAuthManager:
    """Shared OAuth 2.0 credential, token refresh, and resilient HTTP client."""

    def __init__(self) -> None:
        self._refresh_lock = asyncio.Lock()

    def load_config(self) -> dict[str, Any]:
        studio_config.ensure_studio_directories()
        env_defaults = studio_config.get_google_env_defaults()
        stored: dict[str, Any] = {}
        if studio_config.GOOGLE_CONFIG_PATH.exists():
            try:
                stored = json.loads(studio_config.GOOGLE_CONFIG_PATH.read_text(encoding="utf-8"))
            except Exception:
                stored = {}

        enabled_services = dict(DEFAULT_ENABLED_SERVICES)
        if isinstance(stored.get("enabled_services"), dict):
            for k in enabled_services:
                if k in stored["enabled_services"]:
                    enabled_services[k] = bool(stored["enabled_services"][k])

        client_id = (stored.get("client_id") or env_defaults["client_id"]).strip()
        client_secret = (stored.get("client_secret") or env_defaults["client_secret"]).strip()
        redirect_uri = (stored.get("redirect_uri") or env_defaults["redirect_uri"]).strip()
        frontend_url = (stored.get("frontend_url") or env_defaults["frontend_url"]).strip()

        return {
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect_uri,
            "frontend_url": frontend_url,
            "enabled_services": enabled_services,
            "source": "local_config" if stored.get("client_id") else ("env" if env_defaults["client_id"] else "unconfigured"),
        }

    def save_config(self, payload: dict[str, Any]) -> dict[str, Any]:
        studio_config.ensure_studio_directories()
        current: dict[str, Any] = {}
        if studio_config.GOOGLE_CONFIG_PATH.exists():
            try:
                current = json.loads(studio_config.GOOGLE_CONFIG_PATH.read_text(encoding="utf-8"))
            except Exception:
                current = {}

        if "client_id" in payload and payload["client_id"] != "__KEEP__":
            current["client_id"] = (payload["client_id"] or "").strip()
        if "client_secret" in payload and payload["client_secret"] != "__KEEP__":
            current["client_secret"] = (payload["client_secret"] or "").strip()
        if "redirect_uri" in payload and payload["redirect_uri"]:
            current["redirect_uri"] = payload["redirect_uri"].strip()
        if "frontend_url" in payload and payload["frontend_url"]:
            current["frontend_url"] = payload["frontend_url"].strip()
        if "enabled_services" in payload:
            svc_map = dict(DEFAULT_ENABLED_SERVICES)
            raw_svcs = payload["enabled_services"]
            if isinstance(raw_svcs, list):
                chosen = {str(s) for s in raw_svcs}
                for k in svc_map:
                    svc_map[k] = k in chosen
                current["enabled_services"] = svc_map
            elif isinstance(raw_svcs, dict):
                if isinstance(current.get("enabled_services"), dict):
                    svc_map.update(current["enabled_services"])
                for k, v in raw_svcs.items():
                    if k in svc_map:
                        svc_map[k] = bool(v)
                current["enabled_services"] = svc_map

        studio_config.GOOGLE_CONFIG_PATH.write_text(
            json.dumps(current, indent=2), encoding="utf-8"
        )
        return self.get_public_status()

    def load_tokens(self) -> dict[str, Any]:
        if not studio_config.GOOGLE_TOKENS_PATH.exists():
            return {}
        try:
            return json.loads(studio_config.GOOGLE_TOKENS_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def save_tokens(self, tokens: dict[str, Any]) -> None:
        studio_config.ensure_studio_directories()
        studio_config.GOOGLE_TOKENS_PATH.write_text(
            json.dumps(tokens, indent=2), encoding="utf-8"
        )

    def clear_credentials(self) -> dict[str, Any]:
        studio_config.ensure_studio_directories()
        current: dict[str, Any] = {}
        if studio_config.GOOGLE_CONFIG_PATH.exists():
            try:
                current = json.loads(studio_config.GOOGLE_CONFIG_PATH.read_text(encoding="utf-8"))
            except Exception:
                current = {}
        current.pop("client_id", None)
        current.pop("client_secret", None)
        studio_config.GOOGLE_CONFIG_PATH.write_text(json.dumps(current, indent=2), encoding="utf-8")
        self.clear_tokens()
        return self.get_public_status()

    def clear_tokens(self) -> None:
        if studio_config.GOOGLE_TOKENS_PATH.exists():
            studio_config.GOOGLE_TOKENS_PATH.unlink(missing_ok=True)

    def get_requested_scopes(self, services: Optional[list[GoogleServiceName]] = None) -> list[str]:
        cfg = self.load_config()
        chosen = services or [
            svc for svc, enabled in cfg["enabled_services"].items() if enabled
        ]
        scopes = list(BASE_USERINFO_SCOPES)
        for svc in chosen:
            for sc in SERVICE_SCOPES.get(svc, []):
                if sc not in scopes:
                    scopes.append(sc)
        return scopes

    def get_public_status(self) -> dict[str, Any]:
        cfg = self.load_config()
        tokens = self.load_tokens()
        granted = set((tokens.get("scope") or "").split())
        connected = bool(tokens.get("access_token") or tokens.get("refresh_token"))

        services_status: dict[str, dict[str, Any]] = {}
        for svc, req_scopes in SERVICE_SCOPES.items():
            enabled = bool(cfg["enabled_services"].get(svc, False))
            has_scope = any(sc in granted for sc in req_scopes)
            services_status[svc] = {
                "name": SERVICE_LABELS[svc],
                "enabled": enabled,
                "scope_granted": has_scope,
                "required_scopes": req_scopes,
                "status": "connected" if (connected and enabled and has_scope) else (
                    "needs_consent" if (connected and enabled and not has_scope) else (
                        "ready" if enabled else "disabled"
                    )
                ),
            }

        return {
            "configured": bool(cfg["client_id"] and cfg["client_secret"]),
            "client_id_masked": _mask_secret(cfg["client_id"]),
            "has_client_id": bool(cfg["client_id"]),
            "has_client_secret": bool(cfg["client_secret"]),
            "client_secret_masked": _mask_secret(cfg["client_secret"]),
            "redirect_uri": cfg["redirect_uri"],
            "frontend_url": cfg["frontend_url"],
            "config_source": cfg["source"],
            "connected": connected,
            "connected_email": tokens.get("account_email", ""),
            "account_email": tokens.get("account_email", ""),
            "account_name": tokens.get("account_name", ""),
            "account_picture": tokens.get("account_picture", ""),
            "has_refresh_token": bool(tokens.get("refresh_token")),
            "token_expires_at": tokens.get("expires_at", 0),
            "expires_at": tokens.get("expires_at", 0),
            "granted_services": [k for k, s in services_status.items() if s.get("scope_granted")],
            "granted_scopes": sorted(granted),
            "enabled_services": cfg["enabled_services"],
            "enabled_service_list": [k for k, v in cfg["enabled_services"].items() if v],
            "services": services_status,
        }

    def build_authorization_url(
        self, services: Optional[list[GoogleServiceName]] = None
    ) -> dict[str, Any]:
        cfg = self.load_config()
        if not cfg["client_id"] or not cfg["client_secret"]:
            return err_result(
                "Google OAuth Client ID and Client Secret are not configured. Add them in .env or Settings -> Google Workspace."
            )

        scopes = self.get_requested_scopes(services)
        state = secrets.token_urlsafe(24)
        # Prune expired states (> 15 min)
        now = time.time()
        for k in list(_PENDING_OAUTH_STATES):
            if now - _PENDING_OAUTH_STATES[k]["created_at"] > 900:
                _PENDING_OAUTH_STATES.pop(k, None)
        _PENDING_OAUTH_STATES[state] = {
            "created_at": now,
            "services": services or [k for k, v in cfg["enabled_services"].items() if v],
        }

        params = {
            "client_id": cfg["client_id"],
            "redirect_uri": cfg["redirect_uri"],
            "response_type": "code",
            "scope": " ".join(scopes),
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
        }
        url = f"{GOOGLE_AUTH_ENDPOINT}?{urlencode(params)}"
        return ok_result({"authorization_url": url, "auth_url": url, "state": state, "scopes": scopes})

    async def exchange_code_for_tokens(self, code: str, state: str) -> dict[str, Any]:
        state_entry = _PENDING_OAUTH_STATES.pop(state, None)
        if not state_entry:
            return err_result("Invalid or expired OAuth state parameter. Please restart connection.")

        cfg = self.load_config()
        if not cfg["client_id"] or not cfg["client_secret"]:
            return err_result("Google OAuth Client ID / Secret missing.")

        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                GOOGLE_TOKEN_ENDPOINT,
                data={
                    "code": code,
                    "client_id": cfg["client_id"],
                    "client_secret": cfg["client_secret"],
                    "redirect_uri": cfg["redirect_uri"],
                    "grant_type": "authorization_code",
                },
            )
            if resp.status_code >= 400:
                return err_result(f"OAuth token exchange failed ({resp.status_code}): {resp.text[:300]}")
            token_data = resp.json()

        existing = self.load_tokens()
        merged_scopes = set((existing.get("scope") or "").split()) | set(
            (token_data.get("scope") or "").split()
        )
        new_tokens = {
            "access_token": token_data["access_token"],
            "refresh_token": token_data.get("refresh_token") or existing.get("refresh_token", ""),
            "expires_at": int(time.time()) + int(token_data.get("expires_in", 3600)),
            "scope": " ".join(sorted(s for s in merged_scopes if s)),
            "token_type": token_data.get("token_type", "Bearer"),
        }

        # Fetch connected account email & profile
        async with httpx.AsyncClient(timeout=15.0) as client:
            u_resp = await client.get(
                GOOGLE_USERINFO_ENDPOINT,
                headers={"Authorization": f"Bearer {new_tokens['access_token']}"},
            )
            if u_resp.status_code == 200:
                profile = u_resp.json()
                new_tokens["account_email"] = profile.get("email", "")
                new_tokens["account_name"] = profile.get("name", "")
                new_tokens["account_picture"] = profile.get("picture", "")

        self.save_tokens(new_tokens)
        return ok_result(self.get_public_status())

    async def refresh_access_token(self) -> dict[str, Any]:
        async with self._refresh_lock:
            tokens = self.load_tokens()
            refresh_token = tokens.get("refresh_token", "")
            if not refresh_token:
                return err_result("No refresh token available. Please reconnect your Google account.")

            cfg = self.load_config()
            if not cfg["client_id"] or not cfg["client_secret"]:
                return err_result("Missing Google Client ID or Client Secret.")

            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.post(
                    GOOGLE_TOKEN_ENDPOINT,
                    data={
                        "client_id": cfg["client_id"],
                        "client_secret": cfg["client_secret"],
                        "refresh_token": refresh_token,
                        "grant_type": "refresh_token",
                    },
                )
                if resp.status_code >= 400:
                    return err_result(
                        f"Token refresh failed ({resp.status_code}): {resp.text[:250]}",
                        retryable=resp.status_code >= 500,
                    )
                refreshed = resp.json()

            tokens["access_token"] = refreshed["access_token"]
            tokens["expires_at"] = int(time.time()) + int(refreshed.get("expires_in", 3600))
            if refreshed.get("scope"):
                merged = set((tokens.get("scope") or "").split()) | set(refreshed["scope"].split())
                tokens["scope"] = " ".join(sorted(s for s in merged if s))
            self.save_tokens(tokens)
            return ok_result(tokens["access_token"])

    async def get_valid_access_token(self) -> dict[str, Any]:
        tokens = self.load_tokens()
        access_token = tokens.get("access_token", "")
        expires_at = int(tokens.get("expires_at") or 0)
        if not access_token and not tokens.get("refresh_token"):
            return err_result("Google account not connected. Connect in Settings -> Google Workspace.")
        if not access_token or time.time() >= (expires_at - 60):
            return await self.refresh_access_token()
        return ok_result(access_token)

    async def disconnect(self) -> dict[str, Any]:
        tokens = self.load_tokens()
        token_to_revoke = tokens.get("refresh_token") or tokens.get("access_token")
        if token_to_revoke:
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    await client.post(GOOGLE_REVOKE_ENDPOINT, params={"token": token_to_revoke})
            except Exception:
                pass  # Always clear local tokens even if offline
        self.clear_tokens()
        return ok_result({"disconnected": True})

    async def request(
        self,
        method: str,
        url: str,
        *,
        params: Optional[dict[str, Any]] = None,
        json_body: Any = None,
        content: Optional[bytes] = None,
        headers: Optional[dict[str, str]] = None,
        timeout: float = 30.0,
        max_retries: int = 3,
    ) -> dict[str, Any]:
        tok_res = await self.get_valid_access_token()
        if not tok_res["ok"]:
            return tok_res
        token = tok_res["data"]
        refreshed_once = False

        for attempt in range(max_retries + 1):
            req_headers = dict(headers or {})
            req_headers["Authorization"] = f"Bearer {token}"
            try:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    resp = await client.request(
                        method,
                        url,
                        params=params,
                        json=json_body,
                        content=content,
                        headers=req_headers,
                    )
            except (httpx.TimeoutException, httpx.NetworkError) as exc:
                if attempt < max_retries:
                    await asyncio.sleep(0.5 * (2**attempt))
                    continue
                return err_result(f"Network error contacting Google API: {exc}", retryable=True)

            # Automatic 401 token refresh + single immediate retry
            if resp.status_code == 401 and not refreshed_once:
                refreshed_once = True
                ref = await self.refresh_access_token()
                if ref["ok"]:
                    token = ref["data"]
                    continue
                return ref

            # Rate limits & transient 5xx with exponential backoff
            if resp.status_code in (429, 500, 502, 503, 504):
                if attempt < max_retries:
                    retry_after = resp.headers.get("Retry-After")
                    delay = float(retry_after) if (retry_after and retry_after.isdigit()) else 0.5 * (2**attempt)
                    await asyncio.sleep(min(delay, 8.0))
                    continue
                return err_result(
                    self._extract_google_error(resp),
                    retryable=True,
                )

            if resp.status_code >= 400:
                return err_result(self._extract_google_error(resp), retryable=False)

            if resp.status_code == 204 or not resp.content:
                return ok_result({})
            try:
                return ok_result(resp.json())
            except Exception:
                return ok_result({"raw_text": resp.text})

        return err_result("Unexpected retry exhaustion contacting Google API.", retryable=True)

    @staticmethod
    def _extract_google_error(resp: httpx.Response) -> str:
        try:
            data = resp.json()
            err = data.get("error")
            if isinstance(err, dict):
                msg = err.get("message") or str(err)
                status = err.get("status") or resp.status_code
                return f"Google API {resp.status_code} ({status}): {msg}"
            if isinstance(err, str):
                return f"Google API {resp.status_code}: {err}"
        except Exception:
            pass
        return f"Google API error {resp.status_code}: {resp.text[:300]}"


oauth_manager = GoogleOAuthManager()
