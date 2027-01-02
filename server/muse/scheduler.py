"""Routines: prompts that run on a cron schedule, once at a set time, or when something happens elsewhere."""

import asyncio
import logging
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from croniter import croniter

from . import db, events

log = logging.getLogger(__name__)


def next_run(cron: str, tz: str, after: float | None = None) -> float:
    if len(cron.split()) != 5:
        raise ValueError("cron needs exactly five fields")
    zone = ZoneInfo(tz)
    start = datetime.fromtimestamp(after or time.time(), zone)
    return croniter(cron, start).get_next(datetime).timestamp()


def fire(routine: dict, payload: str = "", title: str = "The webhook sent this") -> None:
    from . import runner

    db.update("routines", routine["id"], last_run=time.time())
    parts = [{"type": "text", "text": routine["prompt"]}, {"type": "routine", "title": routine["title"]}]
    if payload:
        parts.insert(1, {"type": "data", "title": title, "text": payload[:20_000]})
    if not db.get("conversations", routine["conversation_id"] or ""):
        conversation = runner.new_conversation([routine["bot_id"]], routine["title"])
        db.update("routines", routine["id"], conversation_id=conversation["id"])
        routine = {**routine, "conversation_id": conversation["id"]}
    runner.post(
        routine["conversation_id"],
        parts,
        role="event",
        targets=[routine["bot_id"]],
    )


def tick(now: float) -> None:
    for routine in db.query("SELECT * FROM routines WHERE enabled = 1 AND next_run <= ?", now):
        try:
            # Advance first: a routine missed while offline runs once, not once per missed slot.
            if routine["cron"]:
                db.update("routines", routine["id"], next_run=next_run(routine["cron"], routine["tz"], now))
            else:
                db.update("routines", routine["id"], enabled=0, next_run=None)
            fire(routine)
        except Exception:
            log.exception("routine %s failed to start", routine["id"])
            db.update("routines", routine["id"], enabled=0)
        events.publish("changed", what="routines")
    from . import initiative

    try:
        initiative.tick(now)
    except Exception:
        log.exception("check-ins failed to start")


async def loop() -> None:
    while True:
        tick(time.time())
        await asyncio.sleep(5)
