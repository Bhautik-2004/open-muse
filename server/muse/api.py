"""The HTTP API behind the UI. Everything here requires a session; see main.py."""

import asyncio
import json
import mimetypes
import posixpath
import re
import secrets
import shutil
import time
from typing import Literal
from urllib.parse import quote, urlsplit
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, Field, field_validator
from starlette.background import BackgroundTask

from . import (
    backup,
    card_actions,
    cards,
    computer,
    config,
    connectors,
    db,
    events,
    initiative,
    oauth,
    prompts,
    providers,
    runner,
    scheduler,
    security,
    sites,
    sources,
    spending,
    telegram,
    vault,
)

router = APIRouter(prefix="/api")


def found(row):
    if not row:
        raise HTTPException(404, "Not found")
    return row


def changed(what: str) -> None:
    events.publish("changed", what=what)


# --- live updates -----------------------------------------------------------


@router.get("/events")
async def event_stream():
    queue = events.subscribe()

    async def stream():
        try:
            yield "retry: 1000\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), 15)
                except TimeoutError:
                    yield ": ping\n\n"
                    continue
                if event is None:
                    return
                yield f"data: {json.dumps(event)}\n\n"
        finally:
            events.unsubscribe(queue)

    headers = {"Cache-Control": "no-store", "X-Accel-Buffering": "no"}
    return StreamingResponse(stream(), media_type="text/event-stream", headers=headers)


@router.get("/state")
async def state():
    """Everything the UI needs besides messages."""
    return {
        "bots": db.query("SELECT * FROM bots ORDER BY created"),
        "conversations": db.query("SELECT * FROM conversations ORDER BY updated DESC"),
        "approvals": db.query("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created"),
        "running": [
            r["conversation_id"]
            for r in db.query("SELECT DISTINCT conversation_id FROM messages WHERE status = 'running'")
        ],
        "providers": [providers.public(p) for p in db.query("SELECT * FROM providers ORDER BY created")],
        "provider_kinds": {k: {"name": v["name"], "base_url": v["base_url"]} for k, v in providers.KINDS.items()},
        "goals": db.query("SELECT * FROM goals ORDER BY created DESC"),
        "ideas": db.query("SELECT * FROM ideas ORDER BY created DESC LIMIT 200"),
        "routines": [public_routine(r) for r in db.query("SELECT * FROM routines ORDER BY created DESC")],
        "skills": db.query("SELECT * FROM skills ORDER BY name"),
        "connectors": [connectors.public(c) for c in db.query("SELECT * FROM connectors ORDER BY created")],
        "logins": [vault.public(r) for r in db.query("SELECT * FROM logins ORDER BY name")],
        "settings": settings(),
        "telegram": telegram.public(),
        "control": runner.control.held,
        "local": config.LOCAL,
        "now": time.time(),
    }


# --- settings and providers --------------------------------------------------


def settings() -> dict:
    return {
        "timezone": db.setting("timezone", "UTC"),
        "notify_url": db.setting("notify_url", ""),
        "sentinel": db.setting("sentinel") or {"provider_id": None, "model": ""},
        "daily_tokens": spending.limit(),
        "sites": sites.setting(),
        "blocked_sites": [h for h in sites.blocked if not sites.allowed(h)],
        "closed_network": config.PROXY_PORT > 0,
        "password_from_env": bool(config.PASSWORD),
    }


class SentinelIn(BaseModel):
    provider_id: str | None = None
    model: str = ""


HOST = re.compile(r"(?=.{1,253}$)[a-z0-9_-]+(\.[a-z0-9_-]+)*")


class SitesIn(BaseModel):
    only: bool
    hosts: list[str] = Field(max_length=1000)

    @field_validator("hosts")
    @classmethod
    def clean(cls, hosts: list[str]) -> list[str]:
        out = []
        for entry in filter(None, map(str.strip, hosts)):
            try:
                # People paste addresses, and write *.example.com for what example.com already covers here.
                host = urlsplit(entry if "//" in entry else f"//{entry}").hostname or ""
                host = host.removeprefix("*.").encode("idna").decode().lower()
            except (ValueError, UnicodeError):
                host = ""
            if not HOST.fullmatch(host):
                raise ValueError(f"{entry!r} is not a site. Write it like example.com")
            out.append(host)
        return list(dict.fromkeys(out))


class SettingsIn(BaseModel):
    timezone: str | None = None
    notify_url: str | None = None
    sentinel: SentinelIn | None = None
    daily_tokens: int | None = Field(None, ge=0, le=10**12)
    sites: SitesIn | None = None


@router.patch("/settings")
async def save_settings(body: SettingsIn):
    if body.timezone is not None:
        try:
            ZoneInfo(body.timezone)
        except (KeyError, ValueError):
            raise HTTPException(422, "Unknown timezone") from None
    if body.notify_url and not body.notify_url.startswith(("http://", "https://")):
        raise HTTPException(422, "The notification address must be an http or https URL")
    for key, value in body.model_dump(exclude_none=True).items():
        db.set_setting(key, value)
    if body.timezone is not None:
        for bot in db.query("SELECT * FROM bots"):
            initiative.plan(bot)
    changed("settings")
    return settings()


@router.get("/spending")
async def spending_report():
    return spending.report()


class TokenIn(BaseModel):
    token: str = Field(pattern=r"^\s*\d+:[\w-]+\s*$", max_length=200)


@router.post("/telegram")
async def connect_telegram(body: TokenIn):
    try:
        await telegram.connect(body.token.strip())
    except telegram.TelegramError as e:
        raise HTTPException(422, str(e)) from None
    return telegram.public()


@router.post("/telegram/link")
async def new_telegram_link():
    if telegram.public()["status"] != "pairing":
        raise HTTPException(409, "Telegram is not waiting to be connected")
    telegram.new_code()
    return telegram.public()


@router.delete("/telegram")
async def disconnect_telegram():
    await telegram.disconnect()


class LoginIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    url: str = Field(max_length=500)
    username: str = Field("", max_length=300)
    password: str | None = Field(None, max_length=1000)  # None keeps the saved one
    totp: str | None = Field(None, max_length=300)


def login_values(body: LoginIn, existing: dict | None) -> dict:
    url = body.url.strip()
    url = url if "//" in url else f"https://{url}"
    try:
        parts = urlsplit(url)
        host = parts.hostname or ""
    except ValueError:
        host = ""
    if parts.scheme not in ("http", "https") or not HOST.fullmatch(host.lower()):
        raise HTTPException(422, "Enter the address of the site, such as https://example.com")
    values = {"name": body.name.strip(), "url": f"{parts.scheme}://{parts.netloc.rpartition('@')[2]}"}
    values["username"] = body.username.strip()
    if existing and vault.host(existing) != vault.host(values) and body.password is None:
        raise HTTPException(422, "Enter the password again when you change the site")
    if body.password is not None or not existing:
        values["password"] = security.encrypt(body.password or "")
    if body.totp is not None or not existing:
        try:
            values["totp"] = security.encrypt(vault.clean_key(body.totp or ""))
        except ValueError:
            raise HTTPException(
                422, "That two-factor key is not valid. It is the text shown next to the QR code."
            ) from None
    return values


@router.post("/logins")
async def add_login(body: LoginIn):
    if not body.password:
        raise HTTPException(422, "Enter the password")
    row = db.insert("logins", **login_values(body, None))
    vault.changed()
    changed("logins")
    return vault.public(row)


@router.put("/logins/{id}")
async def save_login(id: str, body: LoginIn):
    existing = found(db.get("logins", id))
    row = db.update("logins", id, **login_values(body, existing))
    if vault.host(existing) != vault.host(row) or existing["username"] != row["username"]:
        # "Always allow" was given for the site and account it was for then.
        db.execute("DELETE FROM rules WHERE tool = 'login' AND rule_key = ?", id)
    vault.changed()
    changed("logins")
    return vault.public(row)


@router.delete("/logins/{id}")
async def delete_login(id: str):
    found(db.delete("logins", id))
    db.execute("DELETE FROM rules WHERE tool = 'login' AND rule_key = ?", id)
    vault.changed()
    changed("logins")


class ConfirmIn(BaseModel):
    password: str = Field(max_length=500)


async def confirm(password: str) -> None:
    if not await security.try_password(password):
        raise HTTPException(403, "That password is not right")


@router.post("/backup")
async def make_backup(body: ConfirmIn):
    """It holds every credential, so being signed in is not enough."""
    await confirm(body.password)
    path = await asyncio.to_thread(backup.create)
    name = time.strftime("open-muse-%Y-%m-%d.zip")
    gone = BackgroundTask(shutil.rmtree, path.parent, True)
    return FileResponse(path, filename=name, background=gone, headers={"Cache-Control": "no-store"})


@router.post("/restore")
async def restore_backup(file: UploadFile, password: str = Form(max_length=500)):
    await confirm(password)
    try:
        kept = await backup.restore(file.file)
    except backup.BackupError as e:
        raise HTTPException(422, str(e)) from None
    return {"kept": kept}


class ProviderIn(BaseModel):
    kind: str
    name: str = ""
    base_url: str = ""
    api_key: str = ""


@router.post("/providers")
async def add_provider(body: ProviderIn):
    if body.kind not in providers.KINDS:
        raise HTTPException(422, "Unknown provider")
    if body.kind == "custom" and not body.base_url:
        raise HTTPException(422, "An OpenAI-compatible provider needs a base URL")
    row = db.insert(
        "providers", kind=body.kind, name=body.name or providers.KINDS[body.kind]["name"],
        base_url=body.base_url.strip(), api_key=security.encrypt(body.api_key.strip()),
    )  # fmt: skip
    changed("providers")
    return providers.public(row)


@router.get("/providers/{id}/models")
async def provider_models(id: str):
    provider = found(db.get("providers", id))
    try:
        return await asyncio.wait_for(providers.list_models(provider), 25)
    except TimeoutError:
        raise HTTPException(502, "The provider did not answer in time") from None
    except Exception as e:
        raise HTTPException(502, f"{type(e).__name__}: {e}"[:400]) from None


@router.delete("/providers/{id}")
async def delete_provider(id: str):
    found(db.delete("providers", id))
    changed("providers")


@router.get("/engines")
async def engines_status():
    try:
        return {"online": True, "engines": await computer.engine_status()}
    except computer.ComputerError as e:
        return {"online": False, "engines": {}, "error": str(e)}


@router.post("/engines/{engine}/login")
async def engine_login(engine: Literal["claude", "codex", "opencode"]):
    await computer.engine_login(engine)


# --- bots -------------------------------------------------------------------


class BotIn(BaseModel):
    name: str = Field(min_length=1, max_length=40, pattern=r"^[^@\n]+$")
    role: str = Field("", max_length=200)
    instructions: str = Field("", max_length=50_000)
    color: str = Field("teal", pattern=r"^[a-z]+$")
    engine: Literal["api", "claude", "codex", "opencode"] = "api"
    provider_id: str | None = None
    model: str = ""
    autonomy: Literal["ask", "auto", "full"] = "ask"
    vision: bool = True
    shape: str = Field("", pattern=r"^[a-f]?$")
    checkins: Literal["off", "quiet", "active"] = "off"


@router.post("/bots")
async def add_bot(body: BotIn):
    base = re.sub(r"[^a-z0-9]+", "-", body.name.lower()).strip("-") or "bot"
    slug = base
    while db.one("SELECT id FROM bots WHERE slug = ?", slug) or slug in {"downloads", "uploads"}:
        slug = f"{base}-{secrets.token_hex(2)}"
    row = initiative.plan(db.insert("bots", slug=slug, **body.model_dump()))
    changed("bots")
    return row


@router.put("/bots/{id}")
async def save_bot(id: str, body: BotIn):
    found(db.get("bots", id))
    row = initiative.plan(db.update("bots", id, **body.model_dump()))
    changed("bots")
    return row


@router.delete("/bots/{id}")
async def delete_bot(id: str):
    """Removes the bot and its private chats. Its files stay on the computer."""
    found(db.get("bots", id))
    for c in db.query("SELECT * FROM conversations"):
        if id in c["bot_ids"]:
            await runner.stop(c["id"])
            rest = [b for b in c["bot_ids"] if b != id]
            if c["kind"] == "group" and rest:
                db.update("conversations", c["id"], bot_ids=rest)
            else:
                remove_conversation(c["id"])
    for table in ("rules", "routines", "memories", "cli_sessions", "goals", "ideas"):
        db.execute(f"DELETE FROM {table} WHERE bot_id = ?", id)
    db.delete("bots", id)
    changed("bots")


@router.post("/bots/{id}/chat")
async def open_main_chat(id: str):
    """The bot's main chat. The first time, the bot starts it."""
    found(db.get("bots", id))
    return initiative.meet(id)


@router.post("/bots/{id}/check-in")
async def check_in_now(id: str):
    if reason := initiative.start(found(db.get("bots", id))):
        raise HTTPException(409, reason)


@router.get("/bots/{id}/memories")
async def bot_memories(id: str):
    """Its own, and those about the user that all bots share, which have no bot_id."""
    return db.query("SELECT * FROM memories WHERE bot_id IN (?, '') ORDER BY created DESC", id)


class MemoryIn(BaseModel):
    content: str = Field(min_length=1, max_length=2000)


class NewMemoryIn(MemoryIn):
    shared: bool = False


@router.post("/bots/{id}/memories")
async def add_memory(id: str, body: NewMemoryIn):
    found(db.get("bots", id))
    return db.insert("memories", bot_id="" if body.shared else id, content=body.content)


@router.put("/memories/{id}")
async def save_memory(id: str, body: MemoryIn):
    return found(db.update("memories", id, content=body.content))


@router.delete("/memories/{id}")
async def delete_memory(id: str):
    found(db.delete("memories", id))


@router.get("/bots/{id}/rules")
async def bot_rules(id: str):
    return db.query("SELECT * FROM rules WHERE bot_id = ? ORDER BY created DESC", id)


@router.delete("/rules/{id}")
async def delete_rule(id: str):
    found(db.delete("rules", id))


# --- conversations ----------------------------------------------------------


class ConversationIn(BaseModel):
    bot_ids: list[str] = Field(min_length=1, max_length=6)
    title: str = Field("", max_length=100)


@router.post("/conversations")
async def add_conversation(body: ConversationIn):
    ids = list(dict.fromkeys(body.bot_ids))
    names = [found(db.get("bots", id))["name"] for id in ids]
    return runner.new_conversation(ids, body.title or (", ".join(names) if len(ids) > 1 else "New chat"))


class ConversationChange(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=100)
    bot_ids: list[str] | None = Field(None, min_length=2, max_length=6)


@router.patch("/conversations/{id}")
async def change_conversation(id: str, body: ConversationChange):
    chat = found(db.get("conversations", id))
    if body.bot_ids is not None:
        if chat["kind"] != "group":
            raise HTTPException(422, "Only groups have members")
        ids = list(dict.fromkeys(body.bot_ids))
        if len(ids) < 2:
            raise HTTPException(422, "A group needs at least two bots")
        for bot in ids:
            found(db.get("bots", bot))
        await runner.set_members(chat, ids)
    if body.title is not None:
        db.update("conversations", id, title=body.title)
    changed("conversations")
    return db.get("conversations", id)


@router.get("/search")
async def search(q: str):
    """Words in messages, newest first. Titles and names are searched in the UI, which has them all."""
    term = " ".join(q.split()).casefold()
    if len(term) < 2:
        return []
    rows = await asyncio.to_thread(
        db.query,
        "SELECT id, conversation_id, role, bot_id, parts, created FROM messages m WHERE role IN ('user', 'bot') "
        "AND EXISTS (SELECT 1 FROM json_each(m.parts) p WHERE json_extract(p.value, '$.type') = 'text' "
        "AND instr(folded(json_extract(p.value, '$.text')), ?)) ORDER BY created DESC LIMIT 40",
        term,
    )
    out = []
    for row in rows:
        text = " ".join(" ".join(p["text"] for p in row.pop("parts") if p["type"] == "text").split())
        at = max(0, text.casefold().find(term) - 30)
        out.append({**row, "text": ("…" if at else "") + text[at : at + 160]})
    return out


PAGE = 300  # messages; the UI knows it too, to tell whether there are more


def remove_conversation(id: str) -> None:
    for table in ("messages", "approvals", "cli_sessions"):
        db.execute(f"DELETE FROM {table} WHERE conversation_id = ?", id)
    db.delete("conversations", id)


@router.delete("/conversations/{id}")
async def delete_conversation(id: str):
    found(db.get("conversations", id))
    await runner.stop(id)
    remove_conversation(id)
    changed("conversations")


@router.get("/conversations/{id}/messages")
async def messages(id: str, before: float | None = None):
    """The newest page, or the one before a given time."""
    found(db.get("conversations", id))
    rows = db.query(
        f"SELECT * FROM messages WHERE conversation_id = ? AND created < ? ORDER BY created DESC LIMIT {PAGE}",
        id, before or time.time() + 60,
    )  # fmt: skip
    return [runner.with_activity(m) for m in rows[::-1]]


@router.post("/conversations/{id}/read")
async def mark_read(id: str):
    db.update("conversations", id, read_at=time.time())


class AttachmentIn(BaseModel):
    path: str
    name: str
    image: str | None = Field(None, pattern=r"^[0-9a-f]{32}\.(png|jpg)$")


class MessageIn(BaseModel):
    text: str = Field("", max_length=200_000)
    files: list[AttachmentIn] = Field([], max_length=20)


@router.post("/conversations/{id}/messages")
async def send(id: str, body: MessageIn):
    found(db.get("conversations", id))
    parts: list[dict] = [{"type": "text", "text": body.text}] if body.text.strip() else []
    parts += [{"type": "file", **f.model_dump()} for f in body.files]
    if not parts:
        raise HTTPException(422, "The message is empty")
    return runner.post(id, parts)


class ResendIn(BaseModel):
    text: str = Field("", max_length=200_000)


@router.post("/conversations/{id}/messages/{message_id}/resend")
async def resend(id: str, message_id: str, body: ResendIn):
    message = found(db.get("messages", message_id))
    if message["conversation_id"] != id or message["role"] != "user":
        raise HTTPException(404, "Not found")
    if not body.text.strip() and not any(p["type"] == "file" for p in message["parts"]):
        raise HTTPException(422, "The message is empty")
    return await runner.resend(id, message, body.text)


@router.post("/conversations/{id}/stop")
async def stop(id: str):
    await runner.stop(id)


class CardIn(BaseModel):
    action: Literal["tick", "answer", "pick", "accept", "undo", "reject", "send", "save",
                    "refresh", "merge", "close", "comment", "ask", "respond", "move", "press"]  # fmt: skip
    index: int = 0
    done: bool = False
    answers: list[str | list[str]] = Field([], max_length=20)
    item: str = Field("", max_length=200)
    choice: str = Field("", max_length=40)
    to: str = Field("", max_length=5000)
    cc: str = Field("", max_length=5000)
    subject: str = Field("", max_length=1000)
    body: str = Field("", max_length=100_000)
    confirmed: str = Field("", max_length=200_000)


@router.post("/messages/{message_id}/cards/{card_id}")
async def use_card(message_id: str, card_id: str, body: CardIn):
    try:
        return await card_actions.act(message_id, card_id, body.model_dump())
    except LookupError:
        raise HTTPException(404, "This card is no longer there") from None
    except (cards.CardError, computer.ComputerError, connectors.ConnectorError) as e:
        raise HTTPException(422, str(e)) from None


class DecisionIn(BaseModel):
    approved: bool
    always: bool = False
    note: str = Field("", max_length=2000)


@router.post("/approvals/{id}")
async def decide(id: str, body: DecisionIn):
    row = runner.resolve(id, body.approved, body.note, body.always)
    if not row:
        raise HTTPException(409, "This was already answered, or the bot is no longer waiting")
    if row["kind"] == "takeover":
        runner.control.set(False)
    return row


@router.get("/approvals")
async def approval_log():
    return db.query("SELECT * FROM approvals ORDER BY created DESC LIMIT 200")


# --- goals and ideas ---------------------------------------------------------


class GoalIn(BaseModel):
    status: Literal["active", "done", "dropped"]


@router.patch("/goals/{id}")
async def save_goal(id: str, body: GoalIn):
    row = found(db.update("goals", id, status=body.status, updated=time.time()))
    changed("goals")
    return row


@router.delete("/goals/{id}")
async def delete_goal(id: str):
    found(db.delete("goals", id))
    changed("goals")


class IdeaIn(BaseModel):
    accept: bool


@router.post("/ideas/{id}")
async def answer_idea(id: str, body: IdeaIn):
    """Accepting one sends it to the bot as the user's message. Returns the chat it went to."""
    idea = found(db.get("ideas", id))
    if idea["status"] != "open":
        raise HTTPException(409, "You already answered this one")
    db.update("ideas", id, status="accepted" if body.accept else "dismissed")
    changed("ideas")
    if not body.accept:
        return None
    chat = db.get("conversations", idea["conversation_id"]) or runner.main_chat(idea["bot_id"])
    text = f"Yes, go ahead: {idea['title']}"
    runner.post(chat["id"], [{"type": "text", "text": text}], targets=[idea["bot_id"]])
    return chat


# --- routines, skills, connectors --------------------------------------------


class EmailSource(BaseModel):
    kind: Literal["email"]
    host: str = Field(pattern=r"^[\w.-]+$", max_length=253)
    port: int = Field(993, ge=1, le=65535)
    user: str = Field(min_length=1, max_length=300)
    sender: str = Field("", max_length=200)
    subject: str = Field("", max_length=200)


class GithubSource(BaseModel):
    kind: Literal["github"]
    repo: str = Field(pattern=r"^[\w.-]+/[\w.-]+$", max_length=200)
    what: Literal["issues", "pulls", "comments", "releases", "commits", "failures"]


class FeedSource(BaseModel):
    kind: Literal["feed"]
    url: str = Field(pattern=r"^https?://", max_length=2000)


def public_routine(row: dict) -> dict:
    """Without what was seen so far, and without the password or token."""
    error = (row["source_state"] or {}).get("error", "")
    shown = {k: v for k, v in row.items() if k not in ("source_secret", "source_state")}
    return {**shown, "source_error": error, "has_secret": bool(row["source_secret"])}


class RoutineIn(BaseModel):
    bot_id: str
    title: str = Field(min_length=1, max_length=100)
    prompt: str = Field(min_length=1, max_length=50_000)
    cron: str = ""
    webhook: bool = False
    enabled: bool = True
    source: EmailSource | GithubSource | FeedSource | None = Field(None, discriminator="kind")
    secret: str | None = Field(None, max_length=1000)  # the mailbox password or GitHub token; None keeps it


async def source_values(body: RoutineIn, existing: dict | None) -> dict:
    """Checks a new or changed source right away, so a wrong password shows up now and not at night."""
    if not body.source:
        return {"source": None, "source_secret": "", "source_state": None}
    source, old = body.source.model_dump(), existing or {}
    saved = security.decrypt(old.get("source_secret")) if existing else ""
    if sources.secret_goes_to(source) != sources.secret_goes_to(old.get("source")):
        saved = ""
    secret = saved if body.secret is None else body.secret.strip()
    if source["kind"] == "email" and not secret:
        raise HTTPException(422, "Enter the password of the mailbox")
    values = {"source": source, "source_secret": security.encrypt(secret)}
    if source == old.get("source") and secret == saved:
        # After a pause, start from now: nobody wants a week of mail at once.
        resumed = body.enabled and not old["enabled"]
        return {**values, "source_state": None if resumed else old["source_state"]}
    try:
        _, state = await sources.check(source, secret, None)
    except sources.SourceError as e:
        raise HTTPException(422, str(e)) from None
    return {**values, "source_state": state}


def routine_values(body: RoutineIn, existing: dict | None) -> dict:
    found(db.get("bots", body.bot_id))
    tz = db.setting("timezone", "UTC")
    values = body.model_dump(exclude={"webhook", "source", "secret"})
    keeps_time = existing and existing["run_at"] and existing["run_at"] > time.time()
    if not body.cron and not body.webhook and not body.source and not keeps_time:
        raise HTTPException(422, "Choose what starts the routine")
    try:
        next_run = scheduler.next_run(body.cron, tz) if body.cron else (existing["run_at"] if keeps_time else None)
    except (ValueError, KeyError) as e:
        raise HTTPException(422, f"That schedule is not valid: {e}") from None
    token = (existing or {}).get("hook_token")
    return {
        **values,
        "cron": body.cron or None,
        "tz": tz,
        "next_run": next_run,
        "hook_token": (token or secrets.token_urlsafe(24)) if body.webhook else None,
    }


@router.post("/routines")
async def add_routine(body: RoutineIn):
    values = routine_values(body, None)
    row = db.insert("routines", **values, **await source_values(body, None))
    changed("routines")
    return public_routine(row)


@router.put("/routines/{id}")
async def save_routine(id: str, body: RoutineIn):
    existing = found(db.get("routines", id))
    values = routine_values(body, existing)
    row = found(db.update("routines", id, **values, **await source_values(body, existing)))
    changed("routines")
    return public_routine(row)


@router.post("/routines/{id}/run")
async def run_routine(id: str):
    scheduler.fire(found(db.get("routines", id)))
    changed("routines")
    return public_routine(db.get("routines", id))


@router.delete("/routines/{id}")
async def delete_routine(id: str):
    found(db.delete("routines", id))
    changed("routines")


class SkillIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    description: str = Field(min_length=1, max_length=500)
    body: str = Field(min_length=1, max_length=100_000)


def unique_name(table: str, name: str, id: str = "") -> None:
    if db.one(f"SELECT id FROM {table} WHERE name = ? AND id != ?", name, id):
        raise HTTPException(409, "That name is already taken")


@router.post("/skills")
async def add_skill(body: SkillIn):
    unique_name("skills", body.name)
    row = db.insert("skills", **body.model_dump())
    changed("skills")
    return row


@router.put("/skills/{id}")
async def save_skill(id: str, body: SkillIn):
    unique_name("skills", body.name, id)
    row = found(db.update("skills", id, **body.model_dump()))
    changed("skills")
    return row


@router.delete("/skills/{id}")
async def delete_skill(id: str):
    found(db.delete("skills", id))
    changed("skills")


class TeachIn(BaseModel):
    bot_id: str
    task: str = Field(min_length=1, max_length=200)
    steps: list[str] = Field(min_length=1, max_length=300)
    notes: str = Field("", max_length=5000)


@router.post("/skills/teach")
async def teach(body: TeachIn):
    """Hands a recorded demonstration to a bot, which writes the skill. The user reviews that before it is saved."""
    bot = found(db.get("bots", body.bot_id))
    chat = runner.new_conversation([bot["id"]], f"Learn: {body.task}"[:100])
    text = prompts.TEACH.format(task=body.task.strip())
    if body.notes.strip():
        text += f"\n\nWhat matters here: {body.notes.strip()}"
    steps = "\n".join(f"{i}. {s[:500]}" for i, s in enumerate(body.steps, 1))
    runner.post(chat["id"], [
        {"type": "text", "text": text}, {"type": "data", "title": "What I did in the browser", "text": steps[:60_000]},
    ])  # fmt: skip
    return chat


class ConnectorIn(BaseModel):
    name: str = Field(min_length=1, max_length=30)
    kind: Literal["http", "stdio"]
    url: str = ""
    command: str = ""
    secrets: dict[str, str] = {}
    oauth: bool = False


@router.post("/connectors")
async def add_connector(body: ConnectorIn):
    if body.kind == "http" and not body.url.startswith(("http://", "https://")):
        raise HTTPException(422, "Enter the server's http or https URL")
    if body.kind == "stdio" and not body.command.strip():
        raise HTTPException(422, "Enter the command that starts the server")
    # Tools are namespaced by slug, so two names with the same slug would collide.
    if any(connectors.slug(c["name"]) == connectors.slug(body.name) for c in db.query("SELECT name FROM connectors")):
        raise HTTPException(409, "That name is already taken")
    cfg = (
        {"url": body.url, "headers": body.secrets, "oauth": body.oauth}
        if body.kind == "http"
        else {"command": body.command, "env": body.secrets}
    )
    row = db.insert("connectors", name=body.name, kind=body.kind, config=security.encrypt(json.dumps(cfg)), enabled=1)
    await connectors.open_connector(row)
    await connectors.settle(row["id"], 20)
    changed("connectors")
    return connectors.public(row)


class EnabledIn(BaseModel):
    enabled: bool


@router.patch("/connectors/{id}")
async def toggle_connector(id: str, body: EnabledIn):
    row = found(db.update("connectors", id, enabled=body.enabled))
    await connectors.open_connector(row)
    await connectors.settle(id, 20)
    changed("connectors")
    return connectors.public(row)


@router.delete("/connectors/{id}")
async def delete_connector(id: str):
    row = found(db.one("SELECT * FROM connectors WHERE id = ?", id))
    await connectors.close_connector(id)
    if row["kind"] == "http":
        await oauth.forget(id, connectors.load_config(row)["url"])
    db.delete("connectors", id)
    changed("connectors")


class ClientIn(BaseModel):
    issuer: str = Field(pattern="^https?://")
    client_id: str = Field(min_length=1, max_length=500)
    client_secret: str | None = Field(None, max_length=2000)


class SignInIn(BaseModel):
    origin: str
    client: ClientIn | None = None
    setup: bool = False


@router.post("/connectors/{id}/sign-in")
async def sign_in_connector(id: str, body: SignInIn, request: Request):
    row = found(db.one("SELECT * FROM connectors WHERE id = ?", id))
    if row["kind"] != "http":
        raise HTTPException(422, "Only remote connectors can sign in")
    cfg = connectors.load_config(row)
    if body.client:
        cfg["client"] = body.client.model_dump() | {"client_secret": body.client.client_secret or None}
        db.update("connectors", id, config=security.encrypt(json.dumps(cfg)))
    session = security.session_key(request.cookies[security.COOKIE])
    try:
        return await oauth.start(id, cfg["url"], body.origin, session, connectors.challenge(id), body.setup)
    except (oauth.SignInError, ValueError) as e:
        raise HTTPException(422, str(e)) from e


class FinishIn(BaseModel):
    url: str = Field(max_length=10_000)


@router.post("/oauth/finish")
async def finish_sign_in(body: FinishIn, request: Request):
    try:
        id = await oauth.finish(body.url, security.session_key(request.cookies[security.COOKIE]))
    except oauth.SignInError as e:
        raise HTTPException(422, str(e)) from e
    row = found(db.one("SELECT * FROM connectors WHERE id = ?", id))
    cfg = connectors.load_config(row) | {"oauth": True}
    row = db.update("connectors", id, config=security.encrypt(json.dumps(cfg)), enabled=True)
    await connectors.open_connector(row)
    changed("connectors")
    return {"name": row["name"]}


# --- computer ---------------------------------------------------------------


@router.get("/computer")
async def computer_status():
    return {"online": await computer.healthy()}


class ControlIn(BaseModel):
    held: bool


@router.post("/computer/control")
async def set_control(body: ControlIn):
    runner.control.set(body.held)


class ShowIn(BaseModel):
    restart: bool = False


def in_control() -> None:
    if not runner.control.held:
        raise HTTPException(409, "Take control first")


@router.post("/computer/show")
async def show_browser(body: ShowIn):
    """Brings the browser back when its window is gone. A restart closes what bots have open, so it needs control."""
    if body.restart:
        in_control()
    await computer.show_browser(body.restart)


class ClipboardIn(BaseModel):
    text: str = Field(min_length=1, max_length=200_000)


@router.post("/computer/clipboard")
async def send_clipboard(body: ClipboardIn):
    in_control()
    await computer.set_clipboard(body.text)


@router.get("/computer/clipboard")
async def read_clipboard():
    in_control()
    return {"text": await computer.selected()}


class RecordIn(BaseModel):
    bot_id: str


@router.post("/computer/record")
async def start_recording(body: RecordIn):
    found(db.get("bots", body.bot_id))
    await computer.start_recording(body.bot_id)
    runner.control.set(True)


@router.post("/computer/record/stop")
async def stop_recording():
    """What was done since the start, one line per step."""
    try:
        return await computer.stop_recording()
    finally:
        runner.control.set(False)


def workspace_path(path: str) -> str:
    root = config.WORKSPACE
    inside = path.removeprefix(root) if path == root or path.startswith(f"{root}/") else path
    full = posixpath.normpath(f"{root}/{inside.replace(chr(92), '/')}")
    if full != root and not full.startswith(f"{root}/"):
        raise HTTPException(422, "Only files in the workspace are available")
    return full


@router.get("/files")
async def files(path: str = ""):
    return await computer.list_files(workspace_path(path))


@router.get("/files/content")
async def file_content(path: str, download: bool = False):
    full = workspace_path(path)
    data = await computer.read_file(full)
    mime = mimetypes.guess_type(full)[0] or "application/octet-stream"
    # Bots write these files, and this origin holds the user's session: never render them as active content.
    inline = mime in {"image/png", "image/jpeg", "image/gif", "image/webp"} and not download
    if not inline and not download:
        mime = "text/plain; charset=utf-8"
    kind = "attachment" if download else "inline"
    headers = {
        "Content-Disposition": f"{kind}; filename*=UTF-8''{quote(posixpath.basename(full))}",
        "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
    }
    return Response(data, media_type=mime, headers=headers)


@router.post("/files")
async def upload(file: UploadFile, folder: str = "uploads"):
    data = await file.read(100 * 1024 * 1024 + 1)
    if len(data) > 100 * 1024 * 1024:
        raise HTTPException(413, "Files can be up to 100 MB")
    return await store_upload(file.filename or "file", data, folder)


async def store_upload(name: str, data: bytes, folder: str = "uploads") -> dict:
    name = re.sub(r"[/\\\0]", "_", name).strip(". ") or "file"
    full = f"{workspace_path(folder)}/{name}"
    await computer.write_file(full, data)
    image = None
    kind = ".png" if data[:4] == b"\x89PNG" else ".jpg" if data[:3] == b"\xff\xd8\xff" else None
    if kind and len(data) < 5_000_000:
        image = secrets.token_hex(16) + kind
        (config.IMAGE_DIR / image).write_bytes(data)
    return {"path": full, "name": name, "image": image}


@router.delete("/files")
async def delete_file(path: str):
    await computer.delete_file(workspace_path(path))


@router.get("/images/{name}")
async def image(name: str):
    path = config.IMAGE_DIR / name
    if not re.fullmatch(r"[0-9a-f]{32}\.(png|jpg|gif|webp)", name) or not path.exists():
        raise HTTPException(404)
    return FileResponse(path, headers={"Cache-Control": "private, max-age=31536000, immutable"})
