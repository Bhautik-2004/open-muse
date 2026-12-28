"""Signing in to connectors with OAuth. The MCP library runs the flow, and stores and renews the tokens."""

import asyncio
import contextlib
import json
import re
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from mcp.client.oauth import (
    AuthContext,
    Challenge,
    FileOAuthStore,
    OAuthApp,
    OAuthError,
    PreRegistrationRequiredError,
    RegisteredClient,
    ServerSettings,
    UserAuth,
    issuer_hash,
)

from . import config, db, security

CALLBACK = "/api/oauth/callback/"
OWNER = "owner"  # Open Muse has one user

# Some services offer every permission they have. Ask only for what an assistant needs.
SCOPES = {
    "gmailmcp.googleapis.com": ["gmail.readonly", "gmail.compose"],
    "calendarmcp.googleapis.com": ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events"],
    "drivemcp.googleapis.com": ["drive.readonly", "drive.file"],
    "api.githubcopilot.com": ["repo", "read:org", "read:user", "user:email"],
}


class SignInError(Exception):
    pass


async def _settings(context: AuthContext) -> ServerSettings | None:
    row = db.one("SELECT config FROM connectors WHERE id = ?", context.account)
    client = json.loads(security.decrypt(row["config"])).get("client") if row else None
    host = urlsplit(context.server_url).hostname or ""
    scopes = SCOPES.get(host)
    params = {}
    if host.endswith(".googleapis.com"):
        scopes = scopes and [f"https://www.googleapis.com/auth/{s}" for s in scopes]
        # Without these Google gives no refresh token, and the sign-in would end after an hour.
        params = {"access_type": "offline", "prompt": "consent"}
    return ServerSettings(
        client=RegisteredClient(**client) if client else None, scopes=scopes, authorization_params=params
    )


@lru_cache(maxsize=1)
def _app(data_dir: Path) -> OAuthApp:
    store = FileOAuthStore(data_dir / "oauth", encryption_key=security.derived_key("oauth"))
    return OAuthApp("Open Muse", store=store, server_settings=_settings)


def auth(connector_id: str, url: str) -> UserAuth:
    return _app(config.DATA_DIR).auth(url, user_id=OWNER, account=connector_id)


def redirect_uri(origin: str) -> str:
    """Where the service sends the browser back to: the address Open Muse is open at."""
    if not re.fullmatch(r"https?://[\w.:\[\]-]+", origin):
        raise SignInError("Open Muse could not tell which address it is open at.")
    parts = urlsplit(origin)
    if parts.scheme == "http" and parts.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise SignInError("Signing in needs a secure address. Open Muse at http://localhost, or over HTTPS.")
    return f"{origin}{CALLBACK}{{issuer_hash}}"


async def start(
    connector_id: str, url: str, origin: str, session: str, challenge: Challenge | None = None, setup: bool = False
) -> dict:
    """Returns the page to send the user to, or what they need to register an app when the service requires one."""
    redirect = redirect_uri(origin)
    user = auth(connector_id, url)
    try:
        if not setup:
            with contextlib.suppress(PreRegistrationRequiredError):
                request = await user.start_authorization(challenge, session_id=session, redirect_uri=redirect)
                return {"url": request.url}
        issuer = (await user.discover()).authorization_server.issuer
    except OAuthError as e:
        raise SignInError(f"This server did not offer a way to sign in: {e}") from e
    return {"setup": {"issuer": issuer, "redirect_uri": redirect.replace("{issuer_hash}", issuer_hash(issuer))}}


async def finish(callback_url: str, session: str) -> str:
    """Stores the tokens and returns the connector they are for."""
    try:
        result = await _app(config.DATA_DIR).finish_authorization(callback_url, user_id=OWNER, session_id=session)
    except OAuthError as e:
        if e.reason == "access_denied":
            raise SignInError("You declined the request, so nothing was connected.") from e
        raise SignInError(f"Signing in did not work: {e}") from e
    return result.account or ""


async def forget(connector_id: str, url: str) -> None:
    """Deletes the tokens, and asks the service to cancel them if it answers in time."""
    user = auth(connector_id, url)
    with contextlib.suppress(OAuthError, TimeoutError):
        async with asyncio.timeout(10):
            await user.delete_tokens()
            return
    await user.delete_tokens(revoke=False)


# The session cookie is not sent when another site leads here, so this page finishes with a request of its own.
CALLBACK_PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Open Muse</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;
margin:0;padding:24px;text-align:center}</style><p id="text" role="status">Finishing sign-in…</p>
<script>
const url = location.href, text = document.getElementById("text")
history.replaceState(null, "", location.pathname)
fetch("/api/oauth/finish", {method: "POST", headers: {"X-Muse": "1", "Content-Type": "application/json"},
  body: JSON.stringify({url})})
  .then(async (r) => {
    const data = await r.json()
    if (!r.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Signing in did not work.")
    text.textContent = data.name + " is connected. You can close this window."
    setTimeout(() => window.close(), 1200)
  })
  .catch((e) => { text.textContent = e.message + " Close this window and try again from Connectors." })
</script></html>"""
