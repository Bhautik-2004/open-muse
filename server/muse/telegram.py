"""Talking to bots from Telegram. This server asks Telegram for messages, so no public address is needed.

Exactly one private chat is listened to: the one that opened the link shown in Settings. Everyone else is ignored.
"""

import asyncio
import contextlib
import hmac
import html
import json
import logging
import os
import posixpath
import re
import secrets
import time

import httpx

from . import cards, charts, computer, db, events, prompts, runner, security

log = logging.getLogger(__name__)
API = os.environ.get("MUSE_TELEGRAM_URL", "https://api.telegram.org").rstrip("/")
CODE_TTL = 15 * 60
CHUNK = 3500  # Telegram takes 4096 characters, and the markup needs some
DETAIL = 2500
FILE_LIMIT = 20 * 1024 * 1024  # what Telegram lets a bot download
HELP = "Write to {name} here. Use /bots to switch, or start with @Name. Reply to a message to answer in its chat."


class TelegramError(Exception):
    """Shown to the user."""

    def __init__(self, text: str, code: int = 0, wait: float = 0):
        super().__init__(text)
        self.code, self.wait = code, wait


_task: asyncio.Task | None = None
_error = ""


def saved() -> dict:
    return db.setting("telegram") or {}


def save(**changes) -> None:
    db.set_setting("telegram", {**saved(), **changes})
    events.publish("changed", what="settings")


def public() -> dict:
    s = saved()
    if not s.get("token"):
        return {"status": "off"}
    out = {"username": s["username"], "error": _error, "owner": s.get("owner_name", "")}
    if s.get("owner"):
        return {**out, "status": "connected"}
    fresh = s.get("code") and s["expires"] > time.time()
    return {**out, "status": "pairing", "link": f"https://t.me/{s['username']}?start={s['code']}" if fresh else ""}


# --- the Bot API ------------------------------------------------------------


async def call(method: str, token: str = "", files: dict | None = None, wait: float = 30, **params):
    """Errors never carry the address, because the token is part of it."""
    token = token or security.decrypt(saved().get("token"))
    try:
        async with httpx.AsyncClient(timeout=wait) as client:
            url = f"{API}/bot{token}/{method}"
            response = await (client.post(url, data=params, files=files) if files else client.post(url, json=params))
            data = response.json()
    except (httpx.HTTPError, httpx.InvalidURL, ValueError) as e:
        raise TelegramError(f"Telegram cannot be reached ({type(e).__name__}).") from None
    if not data.get("ok"):
        code = data.get("error_code", 0)
        reason = {
            401: "Telegram does not accept this token.",
            404: "Telegram does not accept this token.",
            409: "Something else is using this Telegram bot, such as a second Open Muse.",
        }.get(code, f"Telegram said: {data.get('description', 'no')}")
        raise TelegramError(reason, code, (data.get("parameters") or {}).get("retry_after", 0))
    return data["result"]


def markup(text: str) -> str:
    """The Markdown bots write, as the few HTML tags Telegram knows."""
    kept: list[str] = []

    def keep(tag: str):
        def put(match):
            kept.append(f"<{tag}>{html.escape(match[1].strip(chr(10)), quote=False)}</{tag}>")
            return f"\0{len(kept) - 1}\0"

        return put

    text = text.replace("\0", "")
    text = re.sub(r"```[^\n`]*\n(.*?)```", keep("pre"), text, flags=re.S)
    text = re.sub(r"`([^`\n]+)`", keep("code"), text)
    text = html.escape(text, quote=False)
    text = re.sub(r"\[([^\]\n]+)\]\((https?://[^\s)\"]+)\)", r'<a href="\2">\1</a>', text)
    text = re.sub(r"\*\*([^*\n]+)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"(?m)^#{1,6} +(.+)$", r"<b>\1</b>", text)
    text = re.sub(r"(?m)^( *)[-*] ", r"\1• ", text)
    return re.sub(r"\0(\d+)\0", lambda m: kept[int(m[1])], text)


def chunks(text: str) -> list[str]:
    out = []
    while len(text) > CHUNK:
        at = max(text.rfind("\n\n", 0, CHUNK), text.rfind("\n", CHUNK // 2, CHUNK))
        at = at if at > 0 else CHUNK
        out.append(text[:at])
        text = text[at:].lstrip("\n")
    return [*out, text] if text.strip() else out


async def patient(method: str, **params):
    """Telegram allows about one message a second, and says how long to wait after that."""
    for _ in range(4):
        try:
            return await call(method, **params)
        except TelegramError as e:
            if not e.wait:
                raise
            await asyncio.sleep(min(e.wait, 60) + 0.5)
    raise TelegramError("Telegram is asking to slow down.")


async def send(text: str, conversation_id: str = "", approval_id: str = "", buttons: list | None = None) -> None:
    owner = saved().get("owner")
    if not owner:
        return
    pieces = chunks(text)
    for i, piece in enumerate(pieces):
        params: dict = {"chat_id": owner, "link_preview_options": {"is_disabled": True}}
        if buttons and i == len(pieces) - 1:
            params["reply_markup"] = {"inline_keyboard": buttons}
        try:
            sent = await patient("sendMessage", text=markup(piece), parse_mode="HTML", **params)
        except TelegramError as e:
            if e.code != 400:
                raise
            sent = await patient("sendMessage", text=piece, **params)  # the markup came out broken
        remember(sent["message_id"], conversation_id, approval_id)


def remember(message_id: int, conversation_id: str, approval_id: str = "") -> None:
    """So a reply reaches the chat it answers, and an answered request can be updated."""
    if conversation_id:
        db.execute(
            "INSERT OR REPLACE INTO telegram_messages VALUES (?, ?, ?)", message_id, conversation_id, approval_id
        )
        db.execute("DELETE FROM telegram_messages WHERE id < ?", message_id - 5000)


# --- connecting -------------------------------------------------------------


async def connect(token: str) -> None:
    """Check the token and wait for its owner to open the link."""
    global _error
    me = await call("getMe", token=token)
    await call("deleteWebhook", token=token)  # a leftover one would swallow every message
    await stop()
    _error = ""
    db.execute("DELETE FROM telegram_messages")
    db.set_setting("telegram", {"token": security.encrypt(token), "username": me["username"], "offset": 0})
    new_code()
    await start()


def new_code() -> None:
    save(code=secrets.token_urlsafe(16), expires=time.time() + CODE_TTL)


async def disconnect() -> None:
    await stop()
    db.execute("DELETE FROM settings WHERE key = 'telegram'")
    db.execute("DELETE FROM telegram_messages")
    events.publish("changed", what="settings")


async def start() -> None:
    global _task
    if saved().get("token") and not _task:
        _task = asyncio.create_task(_run())


async def stop() -> None:
    global _task
    task, _task = _task, None
    if task:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


async def _run() -> None:
    async with asyncio.TaskGroup() as group:
        outbox: asyncio.Queue = asyncio.Queue()
        group.create_task(_listen(outbox))
        group.create_task(_deliver(outbox))
        group.create_task(_receive())


def _set_error(text: str) -> None:
    global _error
    if text != _error:
        _error = text
        events.publish("changed", what="settings")


# --- from Telegram ----------------------------------------------------------


async def _receive() -> None:
    while True:
        try:
            updates = await call(
                "getUpdates", wait=65, offset=saved().get("offset", 0), timeout=50,
                allowed_updates=["message", "callback_query"],
            )  # fmt: skip
            _set_error("")
        except TelegramError as e:
            _set_error(str(e))
            await asyncio.sleep(max(e.wait, 60 if e.code in (401, 404) else 5))
            continue
        for update in updates:
            # Counted as read before it is handled, so nothing is ever carried out twice.
            db.set_setting("telegram", {**saved(), "offset": update["update_id"] + 1})
            try:
                await _handle(update)
            except Exception as e:
                log.warning("could not handle a Telegram message: %s", type(e).__name__, exc_info=True)
                with contextlib.suppress(TelegramError):
                    await send("That did not work. Try again, or open Open Muse.")


async def _handle(update: dict) -> None:
    if press := update.get("callback_query"):
        if _is_owner(press["from"]["id"]):
            await _pressed(press)
        return
    message = update.get("message")
    if not message or message["chat"]["type"] != "private":
        return
    text = (message.get("text") or message.get("caption") or "").strip()
    command, _, rest = text.partition(" ")
    if command == "/start" and not saved().get("owner"):
        return await _pair(message, rest.strip())
    if not _is_owner(message["from"]["id"]):
        return
    if command in ("/start", "/help"):
        bot = _bot()
        return await send(HELP.format(name=bot["name"]) if bot else "Create a bot in Open Muse first.")
    if command == "/bots":
        return await _choose()
    if command == "/stop":
        chat = _replied_to(message) or (runner.main_chat(bot["id"])["id"] if (bot := _bot()) else "")
        if chat:
            await runner.stop(chat)
        return await send("Stopped.")
    await _take(message, text)


def _is_owner(id: int) -> bool:
    return bool(id) and id == saved().get("owner")


async def _pair(message: dict, code: str) -> None:
    s = saved()
    if not s.get("code") or s["expires"] < time.time() or not hmac.compare_digest(code.encode(), s["code"].encode()):
        return  # say nothing: whoever this is does not need to know what answers here
    person = message["from"]
    name = " ".join(filter(None, [person.get("first_name"), person.get("last_name")]))
    save(owner=person["id"], owner_name=name, code="", expires=0)
    with contextlib.suppress(TelegramError):
        commands = [("bots", "Choose who you talk to"), ("stop", "Stop what it is doing"), ("help", "How this works")]
        await call("setMyCommands", commands=[{"command": c, "description": d} for c, d in commands])
    bot = _bot()
    await send("Connected. " + (HELP.format(name=bot["name"]) if bot else "Create a bot in Open Muse first."))


def _bot() -> dict | None:
    """Who messages go to: the one chosen last, else the first."""
    return db.get("bots", saved().get("bot", "")) or db.one("SELECT * FROM bots ORDER BY created LIMIT 1")


async def _choose() -> None:
    now = _bot()
    bots = db.query("SELECT * FROM bots ORDER BY created LIMIT 50")
    buttons = [
        [{"text": f"✓ {b['name']}" if now and b["id"] == now["id"] else b["name"], "callback_data": f"b:{b['id']}"}]
        for b in bots
    ]
    await send("Who do you want to talk to?" if bots else "Create a bot in Open Muse first.", buttons=buttons)


def _replied_to(message: dict) -> str:
    to = message.get("reply_to_message")
    row = to and db.one("SELECT conversation_id FROM telegram_messages WHERE id = ?", to["message_id"])
    return row["conversation_id"] if row and db.get("conversations", row["conversation_id"]) else ""


async def _take(message: dict, text: str) -> None:
    chat = _replied_to(message)
    if not chat:
        named = prompts.mentions(text, db.query("SELECT * FROM bots")) if text.startswith("@") else []
        bot = db.get("bots", named[0]) if named else _bot()
        if not bot:
            return await send("Create a bot in Open Muse first.")
        if named:
            save(bot=bot["id"])
            text = text[len(bot["name"]) + 1 :].lstrip(" ,:") or text
        chat = runner.main_chat(bot["id"])["id"]
    parts: list[dict] = [{"type": "text", "text": text}] if text else []
    photos = message.get("photo") or []
    if file := message.get("document") or (photos and photos[-1]):
        if file.get("file_size", 0) > FILE_LIMIT:
            return await send("Telegram only hands over files up to 20 MB. Add this one in Open Muse.")
        parts.append(await _fetch(file))
    if not parts:
        return await send("Only text, pictures and files work here.")
    remember(message["message_id"], chat)
    runner.post(chat, [*parts, {"type": "via", "name": "Telegram"}])
    with contextlib.suppress(TelegramError):
        await call("sendChatAction", chat_id=saved()["owner"], action="typing")


async def _fetch(file: dict) -> dict:
    from . import api

    info = await call("getFile", file_id=file["file_id"])
    path = info["file_path"]
    try:
        async with httpx.AsyncClient(timeout=120) as client:
            response = await client.get(f"{API}/file/bot{security.decrypt(saved()['token'])}/{path}")
    except httpx.HTTPError as e:
        raise TelegramError(f"The file could not be fetched ({type(e).__name__}).") from None
    if response.status_code != 200 or len(response.content) > FILE_LIMIT:
        raise TelegramError("The file could not be fetched.")
    name = file.get("file_name") or f"telegram-{time.strftime('%Y%m%d-%H%M%S')}{posixpath.splitext(path)[1]}"
    return {"type": "file", **await api.store_upload(name, response.content)}


async def _pressed(press: dict) -> None:
    kind, _, rest = press.get("data", "").partition(":")
    told = "This was already answered."
    if kind == "b" and (bot := db.get("bots", rest)):
        save(bot=bot["id"])
        told = f"You are talking to {bot['name']}."
        await send(told)
    elif kind == "a":
        id, _, answer = rest.partition(":")
        if runner.resolve(id, answer != "no", always=answer == "always"):
            told = {"no": "Denied", "always": "Always allowed"}.get(answer, "Allowed")
    with contextlib.suppress(TelegramError):  # only closes the spinner on the button
        await call("answerCallbackQuery", callback_query_id=press["id"], text=told)


# --- to Telegram ------------------------------------------------------------


async def _listen(outbox: asyncio.Queue) -> None:
    """Keeps up with the event stream, and leaves the slow part to the other task."""
    while True:
        queue = events.subscribe()
        try:
            while (event := await queue.get()) is not None:
                if not saved().get("owner"):
                    continue
                if event["type"] == "approval" or (
                    event["type"] == "message"
                    and event["message"]["role"] == "bot"
                    and event["message"]["status"] in ("done", "error")
                ):
                    outbox.put_nowait(event)
        finally:
            events.unsubscribe(queue)


async def _deliver(outbox: asyncio.Queue) -> None:
    while True:
        event = await outbox.get()
        try:
            if event["type"] == "approval":
                await _approval(event["approval"])
            elif wanted(event["message"]):
                await _reply(event["message"])
        except TelegramError as e:
            log.warning("could not deliver to Telegram: %s", e)
        except Exception:
            log.exception("could not deliver to Telegram")


def wanted(message: dict) -> bool:
    """Answers to what was asked from Telegram, and what nobody is sitting in front of: routines and check-ins."""
    if any(p["type"] == "checkin" for p in message["parts"]):
        return True
    asked = db.one(
        "SELECT * FROM messages WHERE conversation_id = ? AND role IN ('user', 'event') AND created <= ? "
        "ORDER BY created DESC LIMIT 1", message["conversation_id"], message["created"],
    )  # fmt: skip
    return bool(asked) and any(p["type"] in ("via", "routine") for p in asked["parts"])


def _title(conversation: dict) -> str:
    return "" if conversation["main"] else f" · {conversation['title']}"


# What takes more than reading.
HERE = {
    "email": "\n\nOpen Open Muse to send it.",
    "form": "\n\nAnswer here or in Open Muse.",
    "edit": "\n\nOpen Open Muse to accept it.",
    "gallery": "\n\nSee them in Open Muse.",
}


async def _reply(message: dict) -> None:
    conversation = db.get("conversations", message["conversation_id"])
    bot = db.get("bots", message["bot_id"])
    if not conversation or not bot:
        return
    after = max((i for i, p in enumerate(message["parts"]) if p["type"] == "tool"), default=-1)
    said = [p["text"] for p in message["parts"][after + 1 :] if p["type"] in ("text", "error")]
    said += [f"💡 {p['title']}\n{p['why']}" for p in message["parts"] if p["type"] == "idea"]
    said += [f"📊 {charts.as_text(p)}" for p in message["parts"] if p["type"] == "chart"]
    said += [f"{cards.as_text(p)}{HERE.get(p['kind'], '')}" for p in message["parts"] if p["type"] == "card"]
    text = "\n\n".join(filter(None, map(str.strip, said)))
    if text:
        await send(f"**{bot['name']}**{_title(conversation)}\n\n{text}", conversation["id"])
    for part in message["parts"]:
        if part["type"] == "file":
            await _send_file(part, conversation["id"])


async def _send_file(part: dict, conversation_id: str) -> None:
    try:
        data = await computer.read_file(part["path"])
        if len(data) > 50_000_000:
            return await send(f"{part['name']} is too big for Telegram. Open it in Open Muse.", conversation_id)
        sent = await call("sendDocument", files={"document": (part["name"], data)}, wait=180, chat_id=saved()["owner"])
        remember(sent["message_id"], conversation_id)
    except (computer.ComputerError, TelegramError):
        await send(f"{part['name']} is ready. Open it in Open Muse.", conversation_id)


async def _approval(row: dict) -> None:
    if row["status"] != "pending":
        return await _close(row)
    now = db.get("approvals", row["id"])
    conversation, bot = db.get("conversations", row["conversation_id"]), db.get("bots", row["bot_id"])
    if not now or now["status"] != "pending" or not conversation or not bot:
        return
    if row["kind"] == "takeover":
        text = f"**{bot['name']} needs you at the computer**{_title(conversation)}\n\n{row['title']}\n\nOpen Open Muse."
        return await send(
            text, conversation["id"], row["id"], [[{"text": "Decline", "callback_data": f"a:{row['id']}:no"}]]
        )
    detail = row["detail"] or {}
    shown = detail.get("command") or "\n".join(
        f"{k}: {v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)}" for k, v in detail.items() if v
    )
    text = f"**{bot['name']} asks: {row['title']}**{_title(conversation)}"
    if row["reason"]:
        text += f"\n\n{row['reason']}"
    yes = [{"text": "Allow once", "callback_data": f"a:{row['id']}:yes"}]
    if row["rule_key"]:
        yes.append({"text": "Always allow", "callback_data": f"a:{row['id']}:always"})
    buttons = [yes, [{"text": "Deny", "callback_data": f"a:{row['id']}:no"}]]
    if len(shown) > DETAIL:
        # Nobody should approve what they could not read.
        text += "\n\nThis is too long to show here. Read and allow it in Open Muse."
        buttons = buttons[1:]
    elif shown:
        text += "\n\n```\n" + shown.replace("```", "'''") + "\n```"
    await send(text, conversation["id"], row["id"], buttons)


async def _close(row: dict) -> None:
    """Take the buttons off a request that was answered, here or in the browser."""
    sent = db.one("SELECT id FROM telegram_messages WHERE approval_id = ?", row["id"])
    if not sent:
        return
    with contextlib.suppress(TelegramError):
        await call("editMessageReplyMarkup", chat_id=saved()["owner"], message_id=sent["id"])
        word = {"approved": "✓ Allowed", "denied": "✗ Denied"}.get(row["status"], "No longer needed")
        await call(
            "sendMessage", chat_id=saved()["owner"], text=word,
            reply_parameters={"message_id": sent["id"]}, disable_notification=True,
        )  # fmt: skip
