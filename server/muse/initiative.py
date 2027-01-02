"""Bots starting a conversation themselves: the first meeting, and check-ins."""

import asyncio
import logging
import re
import time
import uuid
from datetime import datetime

from . import db, engines, events, prompts, runner, scheduler, spending

log = logging.getLogger(__name__)

# Fixed hours in the user's day, so what check-ins cost is predictable.
HOURS = {"quiet": "0 9 * * *", "active": "0 9,13,17 * * *"}
DAYTIME = range(8, 21)  # one that was missed while the server was off is only caught up on at these hours
UNANSWERED = 2  # messages of its own a bot may send before it waits for a reply
TIMEOUT = 10 * 60


def meet(bot_id: str) -> dict:
    """The bot's main chat. If nothing was said in it yet, the bot introduces itself."""
    chat = runner.main_chat(bot_id)
    if not db.one("SELECT 1 FROM messages WHERE conversation_id = ? LIMIT 1", chat["id"]):
        runner.post(chat["id"], [{"type": "text", "text": prompts.HELLO}, {"type": "hello"}], role="event")
    return chat


def plan(bot: dict) -> dict:
    """Set when the bot looks up next."""
    cron = HOURS.get(bot["checkins"])
    when = scheduler.next_run(cron, db.setting("timezone", "UTC")) if cron else None
    return db.update("bots", bot["id"], next_checkin=when)


def tick(now: float) -> None:
    for bot in db.query("SELECT * FROM bots WHERE next_checkin <= ?", now):
        plan(bot)
        if datetime.fromtimestamp(now, prompts.zone()).hour not in DAYTIME:
            continue
        if reason := hold(bot) or start(bot):
            note(bot, reason)


def hold(bot: dict) -> str:
    """Why this is not the time to bother the user, if it is not."""
    if spending.over():
        return "Skipped: today's token limit is used up"
    chat = runner.main_chat(bot["id"])
    last = db.one(
        "SELECT created FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created DESC LIMIT 1",
        chat["id"],
    )
    if not last:
        return "Skipped: you have not talked in the main chat yet"
    since = db.query(
        "SELECT * FROM messages WHERE conversation_id = ? AND role = 'bot' AND created > ?", chat["id"], last["created"]
    )
    if sum(map(prompts.unprompted, since)) >= UNANSWERED:
        return "Skipped: waiting for you to answer"
    return ""


def start(bot: dict) -> str:
    """Begin a check-in in the background. Returns why not, if it cannot."""
    chat = runner.main_chat(bot["id"])
    if chat["id"] in runner.checkins:
        return "Already checking in"
    if runner.busy(chat["id"]):
        return f"Skipped: {bot['name']} was busy"
    task = runner.checkins[chat["id"]] = runner.spawn(_check_in(bot, chat))

    def done(_):
        if runner.checkins.get(chat["id"]) is task:
            del runner.checkins[chat["id"]]

    task.add_done_callback(done)
    return ""


def note(bot: dict, text: str) -> None:
    db.update("bots", bot["id"], last_checkin=time.time(), checkin_note=text[:300])
    events.publish("changed", what="bots")


async def _check_in(bot: dict, chat: dict) -> None:
    rows = db.query("SELECT * FROM messages WHERE conversation_id = ? ORDER BY created DESC LIMIT 40", chat["id"])
    recent = engines.transcript(rows[::-1], bot, False)[-12_000:]
    task = prompts.CHECKIN.format(
        time=datetime.now(prompts.zone()).strftime("%A %d %B %Y, %H:%M"),
        bar=prompts.BARS.get(bot["checkins"], prompts.BARS["quiet"]),
        silent=prompts.SILENT,
        chat="\n\n".join(filter(None, [chat["recap"], recent])) or "(nothing yet)",
    )
    run = runner.Run(bot, chat, task=task, checkin=True)
    run.message_id = uuid.uuid4().hex[:16]  # stored only if there is something to say
    runner.runs_by_token[run.token] = run
    began = time.time()
    try:
        await asyncio.wait_for(run.think(), TIMEOUT)
    except asyncio.CancelledError:
        note(bot, "Stopped: you were talking")
        raise
    except Exception as e:
        log.warning("%s could not check in: %s", bot["name"], e)
        return note(bot, f"Failed: {str(e) or type(e).__name__}")
    finally:
        runner.runs_by_token.pop(run.token, None)
    # Keep what the user gets, not the looking around that led to it.
    shown = [p for p in run.parts if p["type"] in ("idea", "goal", "file", "chart", "card")]
    text = run.final_text()
    text = "" if prompts.is_silent(text) else re.sub(rf"\s*{prompts.SILENT}\s*$", "", text)
    if not text and not any(p["type"] != "goal" for p in shown):
        return note(bot, "Nothing worth a message")
    parts = [{"type": "checkin"}, *([{"type": "text", "text": text, "step": 0}] if text else []), *shown]
    usage = {**run.usage, "seconds": round(time.time() - began, 1)}
    message = db.insert(
        "messages", id=run.message_id, conversation_id=chat["id"], role="bot", bot_id=bot["id"], parts=parts,
        status="done", usage=usage,
    )  # fmt: skip
    db.update("conversations", chat["id"], updated=time.time())
    events.publish("message", message=message)
    note(bot, "Wrote to you")
    runner.notify(f"{bot['name']} wrote to you", chat["id"], text or shown[0].get("title", ""))
