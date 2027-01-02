"""What models use, per bot and day, and the daily limit. Counted in tokens: prices differ by model and plan."""

from datetime import datetime, timedelta

from . import db, prompts


class LimitReached(Exception):
    pass


def today() -> str:
    return datetime.now(prompts.zone()).strftime("%Y-%m-%d")


def add(bot_id: str, usage: dict) -> None:
    read, written = usage.get("input") or 0, usage.get("output") or 0
    if read or written:
        db.execute(
            "INSERT INTO spending VALUES (?, ?, ?, ?) ON CONFLICT(day, bot_id) DO UPDATE SET "
            "input = input + excluded.input, output = output + excluded.output",
            today(), bot_id, read, written,
        )  # fmt: skip


def used_today() -> int:
    return db.one("SELECT COALESCE(SUM(input + output), 0) AS n FROM spending WHERE day = ?", today())["n"]


def limit() -> int:
    """Tokens per day for all bots together. 0 is no limit."""
    return db.setting("daily_tokens", 0)


def over() -> bool:
    return bool(limit()) and used_today() >= limit()


def check() -> None:
    """Called before every model call. One that has begun is counted when it ends, so the last can go over."""
    if over():
        raise LimitReached(
            f"Today's limit of {limit():,} tokens is used up. Raise it in Settings, or carry on tomorrow."
        )


def report(days: int = 30) -> dict:
    since = (datetime.now(prompts.zone()) - timedelta(days=days - 1)).strftime("%Y-%m-%d")
    return {
        "today": used_today(),
        "limit": limit(),
        "days": db.query(
            "SELECT day, SUM(input) AS input, SUM(output) AS output FROM spending WHERE day >= ? "
            "GROUP BY day ORDER BY day", since,
        ),
        "bots": db.query(
            "SELECT bot_id, SUM(input) AS input, SUM(output) AS output, "
            "SUM(CASE WHEN day = ? THEN input + output ELSE 0 END) AS today "
            "FROM spending WHERE day >= ? GROUP BY bot_id ORDER BY SUM(input + output) DESC", today(), since,
        ),
    }  # fmt: skip
