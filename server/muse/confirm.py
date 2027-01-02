"""When a connector's service wants a person to confirm, the question goes to the user. It is never answered for them.

Google asks this before mail is sent, for example.
"""

import re
import unicodedata
from contextvars import ContextVar

from mcp import types

# What the service gets as the answer when the user allows it once. Never an answer that allows more than this once.
ONCE = re.compile(r"^(allow|approve|accept|confirm|send|yes|ok|true)([ _-]?(once|this time))?$", re.I)


def consent(schema: dict) -> dict | None:
    """The form filled in with a plain yes, or None if it asks for something only the user can write."""
    answers, fields = {}, schema.get("properties") or {}
    for name, field in fields.items():
        if field.get("type") == "boolean":
            answers[name] = True
            continue
        options = field.get("enum") or [o.get("const") for o in field.get("oneOf") or []]
        plain = [o for o in options if isinstance(o, str) and ONCE.match(o)]
        # "once" first: next to it, a bare "allow" could mean always.
        plain.sort(key=lambda o: not re.search(r"once|this time", o, re.I))
        if plain:
            answers[name] = plain[0]
        elif name in (schema.get("required") or []):
            return None
    return answers


def readable(text: str) -> str:
    """Services break up addresses with look-alike and invisible characters, so that they do not turn into links."""
    shown = "".join(c for c in text.replace("＠", "@") if unicodedata.category(c) != "Cf" or c == "\u200d")
    return "\n".join(line.rstrip() for line in shown.split("\n")).strip()


def _pieces(value) -> set[str]:
    if isinstance(value, dict):
        return set().union(*map(_pieces, value.values()))
    if isinstance(value, list):
        return set().union(*map(_pieces, value))
    return {line.strip() for line in readable(str(value)).split("\n")}


def already_seen(message: str, args: dict) -> bool:
    """Whether everything the service shows was in what the user just allowed. Extra recipients, say, are not."""
    known = _pieces(args)
    for line in readable(message).split("\n"):
        line = line.strip()
        rest = re.sub(r"^(to|cc|bcc|subject|body):\s*", "", line, flags=re.I)
        if rest and line not in known and rest not in known and not {p.strip() for p in rest.split(",")} <= known:
            return False
    return bool(message.strip())


class Confirmation:
    """Answers the questions of one tool call."""

    def __init__(self, run, connector: str, tool: str, args: dict, allowed: bool):
        self.run, self.connector, self.tool, self.args = run, connector, tool, args
        self.allowed = allowed  # the user has just allowed this very call
        self.denied: dict | None = None
        self.unanswerable = ""

    async def answer(self, params: types.ElicitRequestParams) -> types.ElicitResult:
        content = consent(getattr(params, "requested_schema", None) or {}) if params.mode == "form" else None
        if content is None:
            self.unanswerable = f"{self.connector} asked something that Open Muse cannot show: {params.message[:300]}"
            return types.ElicitResult(action="cancel")
        if self.run.checkin:
            self.unanswerable = "A check-in can look but not act. Offer this to the user with suggest instead."
            return types.ElicitResult(action="cancel")
        if self.allowed and already_seen(params.message, self.args):
            self.allowed = False  # one yes answers one question
            return types.ElicitResult(action="accept", content=content)
        row = await self.run._wait(
            kind="action", tool="connector", title=f"{self.connector}: {self.tool}",
            detail={"message": readable(params.message)}, reason=f"{self.connector} wants you to confirm this.",
            rule_key="",
        )  # fmt: skip
        if row["status"] != "approved":
            self.denied = row
            return types.ElicitResult(action="decline")
        return types.ElicitResult(action="accept", content=content)


current: ContextVar[Confirmation | None] = ContextVar("confirmation", default=None)
