"""MCP connectors. They run beside the control plane, so their credentials never enter the bots' computer."""

import asyncio
import json
import logging
import re
import shlex
from urllib.parse import urlsplit

from mcp import Client, StdioServerParameters, stdio_client, types
from mcp.client.oauth import AuthorizationRequiredError, OAuthError
from mcp.client.streamable_http import create_mcp_http_client, streamable_http_client

from . import confirm, db, events, oauth, security

log = logging.getLogger(__name__)
CALL_TIMEOUT = 300


class ConnectorError(Exception):
    pass


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") or "connector"


def load_config(row: dict) -> dict:
    return json.loads(security.decrypt(row["config"]))


def public(row: dict) -> dict:
    """What the UI may see: names of headers and variables, never their values."""
    cfg = load_config(row)
    shown = {k: cfg[k] for k in ("url", "command") if cfg.get(k)}
    shown["secrets"] = sorted((cfg.get("headers") or cfg.get("env") or {}).keys())
    shown["client"] = bool(cfg.get("client"))
    live = _live.get(row["id"])
    return {
        **row,
        "config": shown,
        "status": live.status if live else "off",
        "error": live.error if live else "",
        "tools": [{"name": t["tool"], "read_only": t["read_only"]} for t in live.tools] if live else [],
    }


def refusal(url: str, status: int, body: bytes) -> str:
    """Why a service turned a request away, which the MCP client leaves out of its errors."""
    try:
        error = json.loads(body).get("error")
        said = error.get("message") if isinstance(error, dict) else error
    except (ValueError, AttributeError):
        said = None
    if isinstance(said, str) and said.strip():
        return f"{said.strip()[:260]} ({status})"
    if status == 403 and (urlsplit(url).hostname or "").endswith("mcp.googleapis.com"):
        # Google answers as if all were well, apart from the status.
        return (
            "Google refused this. Turn on this service’s MCP API in your Google Cloud project, "
            "which is separate from its normal API. Wait a few minutes, then switch this off and on."
        )
    return f"The server refused the request ({status})."


class Connection:
    """Owns one MCP session inside one task, because its context managers must not cross tasks."""

    def __init__(self, row: dict):
        self.id, self.name, self.kind = row["id"], row["name"], row["kind"]
        self.config = load_config(row)
        self.status, self.error = "connecting", ""
        self.tools: list[dict] = []
        self.client: Client | None = None
        self.refused = ""
        self.asking: list[confirm.Confirmation] = []  # the calls that are running
        self.challenge = None  # what the service wants the next sign-in to include
        self.stopping = asyncio.Event()
        self.settled = asyncio.Event()
        self.task = asyncio.create_task(self._run())

    def _transport(self):
        if self.kind == "http":
            headers = self.config.get("headers") or {}
            own_key = any(name.lower() == "authorization" for name in headers)
            auth = None if own_key else oauth.auth(self.id, self.config["url"])
            http = create_mcp_http_client(headers=headers, auth=auth)
            http.event_hooks["response"].append(self._note_refusal)
            return streamable_http_client(self.config["url"], http_client=http)
        argv = shlex.split(self.config["command"])
        return stdio_client(StdioServerParameters(command=argv[0], args=argv[1:], env=self.config.get("env") or None))

    async def _note_refusal(self, response) -> None:
        # 404 and 405 are how a server says it does without an optional part of the protocol.
        if response.status_code >= 400 and response.status_code not in (401, 404, 405):
            self.refused = refusal(self.config["url"], response.status_code, await response.aread())

    def _needs_sign_in(self, error: AuthorizationRequiredError | None = None) -> None:
        self.status, self.error = "sign_in", ""
        self.challenge = error.challenge if error else None

    async def _run(self) -> None:
        try:
            # Some services list their tools to anyone and only refuse later, so ask for the sign-in up front.
            if self.config.get("oauth"):
                if (await oauth.auth(self.id, self.config["url"]).status()).state != "authorized":
                    return self._needs_sign_in()
            async with Client(
                self._transport(),
                read_timeout_seconds=CALL_TIMEOUT,
                elicitation_callback=self._confirm,
                elicitation_capabilities=types.ElicitationCapability(form=types.FormElicitationCapability()),
            ) as client:
                listed = await client.list_tools()
                prefix = slug(self.name)
                self.tools = [
                    {
                        "name": f"{prefix}__{re.sub(r'[^a-zA-Z0-9_-]', '_', t.name)}"[:64],
                        "tool": t.name,
                        "description": (t.description or t.name)[:2000],
                        "schema": t.input_schema or {"type": "object", "properties": {}},
                        "read_only": bool(t.annotations and t.annotations.read_only_hint),
                        "connector": self.id,
                    }
                    for t in listed.tools
                ]
                self.client, self.status = client, "connected"
                self.settled.set()
                events.publish("changed", what="connectors")
                await self.stopping.wait()
        except Exception as e:
            while isinstance(e, BaseExceptionGroup):
                e = e.exceptions[0]
            if isinstance(e, AuthorizationRequiredError):
                self._needs_sign_in(e)
            else:
                log.warning("connector %s failed: %s", self.name, e)
                self.status, self.error = "error", self.refused or str(e)[:300] or type(e).__name__
        finally:
            self.client = None
            self.settled.set()
            events.publish("changed", what="connectors")

    async def _confirm(self, _, params) -> types.ElicitResult | types.ErrorData:
        # Older servers ask outside the call, and then it is only clear whose question it is when one call runs.
        asker = confirm.current.get() or (self.asking[0] if len(self.asking) == 1 else None)
        if not asker:
            return types.ErrorData(code=types.INVALID_REQUEST, message="There is nobody to ask right now.")
        return await asker.answer(params)

    async def call(
        self, tool: str, args: dict, asker: confirm.Confirmation | None = None
    ) -> tuple[str, str | None, bool]:
        if not self.client:
            raise ConnectorError(f"{self.name} is not connected: {self.error or self.status}")
        token = confirm.current.set(asker)
        if asker:
            self.asking.append(asker)
        try:
            result = await self.client.call_tool(tool, args)
        except AuthorizationRequiredError as e:
            self._needs_sign_in(e)
            events.publish("changed", what="connectors")
            raise ConnectorError(f"{self.name} needs the user to sign in again, on the Connectors page.") from e
        except OAuthError as e:
            raise ConnectorError(f"{self.name} could not renew its sign-in: {e}") from e
        finally:
            confirm.current.reset(token)
            if asker:
                self.asking.remove(asker)
        texts, image = [], None
        for block in result.content:
            if block.type == "text":
                texts.append(block.text)
            elif block.type == "image":
                image = block.data
            else:
                texts.append(f"[{block.type} content]")
        if not texts and result.structured_content:
            texts.append(json.dumps(result.structured_content))
        return "\n".join(texts), image, bool(result.is_error)

    async def close(self) -> None:
        self.stopping.set()
        _, pending = await asyncio.wait([self.task], timeout=5)
        if pending:
            self.task.cancel()


_live: dict[str, Connection] = {}


async def open_connector(row: dict) -> None:
    await close_connector(row["id"])
    if row["enabled"]:
        _live[row["id"]] = Connection(row)


async def close_connector(id: str) -> None:
    if live := _live.pop(id, None):
        await live.close()


def challenge(id: str):
    return _live[id].challenge if id in _live else None


async def settle(id: str, timeout: float) -> None:
    if live := _live.get(id):
        await asyncio.wait([asyncio.ensure_future(live.settled.wait())], timeout=timeout)


async def start_all() -> None:
    for row in db.query("SELECT * FROM connectors WHERE enabled = 1"):
        await open_connector(row)


async def stop_all() -> None:
    await asyncio.gather(*(close_connector(id) for id in list(_live)))


def tools() -> list[dict]:
    return [t for live in _live.values() if live.status == "connected" for t in live.tools]


async def call(
    connector_id: str, tool: str, args: dict, asker: confirm.Confirmation | None = None
) -> tuple[str, str | None, bool]:
    live = _live.get(connector_id)
    if not live:
        raise ConnectorError("This connector is turned off.")
    return await live.call(tool, args, asker)


def ready() -> list[Connection]:
    return [live for live in _live.values() if live.status == "connected"]


def at(host: str) -> Connection | None:
    """The connector of the service at this address, if it is ready."""
    return next((live for live in ready() if urlsplit(live.config.get("url") or "").hostname == host), None)


def name_of(connector_id: str) -> str:
    return _live[connector_id].name if connector_id in _live else "connector"
