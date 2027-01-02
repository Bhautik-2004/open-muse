"""What happens when the user does something on a card."""

import time
from urllib.parse import urlsplit

from . import cards, computer, confirm, connectors, db, events, runner

GMAIL = "gmailmcp.googleapis.com"
_sending: set[str] = set()


def find(message_id: str, card_id: str) -> tuple[dict, dict]:
    """The message and its card. While the bot still writes, the run holds the parts and would overwrite the stored."""
    message = db.get("messages", message_id)
    if not message:
        raise LookupError
    if run := runner.working_on(message_id):
        message = {**message, "parts": run.parts}
    for part in message["parts"]:
        if part["type"] == "card" and part["id"] == card_id:
            return message, part
    raise LookupError


def change(message_id: str, card_id: str, tell: bool = True, **state) -> dict:
    message, part = find(message_id, card_id)
    part["state"] = {**part["state"], **state}
    if tell:
        part["told"] = False  # the bot hears of it with the next message
    if run := runner.working_on(message_id):
        run.changed()
    else:
        events.publish("message", message=db.update("messages", message_id, parts=message["parts"]))
    return part


def news(conversation_id: str) -> str:
    """What the user did on cards since the bots last heard. Hearing it once is enough."""
    rows = db.query(
        "SELECT id, parts FROM messages WHERE conversation_id = ? AND role = 'bot' AND status != 'running' "
        "AND parts LIKE '%\"told\"%' ORDER BY created", conversation_id,
    )  # fmt: skip
    lines = []
    for row in rows:
        fresh = [p for p in row["parts"] if p.get("told") is False]
        for part in fresh:
            if text := _said(part):
                lines.append(text)
            part["told"] = True
        if fresh:
            events.publish("message", message=db.update("messages", row["id"], parts=row["parts"]))
    return "\n".join(lines)


def _said(part: dict) -> str:
    state, title = part["state"], part["title"]
    if part["kind"] == "checklist":
        done = [t for t, d in zip(part["items"], state["done"], strict=True) if d]
        left = [t for t, d in zip(part["items"], state["done"], strict=True) if not d]
        return (
            f'On the checklist "{title}": done: {", ".join(done) or "nothing"}. Left: {", ".join(left) or "nothing"}.'
        )
    if part["kind"] == "edit":
        what = {"accepted": "accepted", "undone": "undid", "rejected": "turned down"}[state["status"]]
        return f'They {what} the change "{title}"{" in " + part["path"] if part["path"] else ""}.'
    if part["kind"] == "email":
        what = "sent it" if state["status"] == "sent" else "saved it as a Gmail draft"
        sent = state["final"]
        return (
            f'The email "{title}": they {what}. To: {", ".join(sent["to"])}. Subject: {sent["subject"]}\n{sent["body"]}'
        )
    return ""


def _reply(message: dict, text: str) -> None:
    runner.post(message["conversation_id"], [{"type": "text", "text": text}], targets=[message["bot_id"]])


async def act(message_id: str, card_id: str, body: dict) -> dict:
    message, part = find(message_id, card_id)
    kind, action, state = part["kind"], body["action"], part["state"]

    if kind == "checklist" and action == "tick":
        index, done = body["index"], list(state["done"])
        if not 0 <= index < len(done):
            raise cards.CardError("There is no such item.")
        done[index] = body["done"]
        change(message_id, card_id, done=done)

    elif kind == "form" and action == "answer":
        if state.get("answers"):
            raise cards.CardError("You already answered this.")
        given = cards.answers(part["fields"], body["answers"])
        change(message_id, card_id, tell=False, answers=given)
        said = [f"{f['question']}: {a}" for f, a in zip(part["fields"], given, strict=True) if a]
        _reply(message, "\n".join([part["title"], *said]))

    elif kind in ("comparison", "calendar") and action == "pick":
        choices = part["options"] if kind == "comparison" else part["free"]
        index = body["index"]
        if not 0 <= index < len(choices):
            raise cards.CardError("There is no such choice.")
        if state.get("picked") is not None:
            raise cards.CardError("You already picked one. Write to change it.")
        change(message_id, card_id, tell=False, picked=index)
        _reply(
            message,
            f"Let’s go with {choices[index]}." if kind == "comparison" else f"{cards.span_text(choices[index])} works.",
        )

    elif kind == "edit" and action in ("accept", "undo", "reject"):
        await _edit(message_id, card_id, part, action)

    elif kind == "email" and action in ("send", "save"):
        return await _email(message, part, body)

    else:
        raise cards.CardError("That cannot be done here.")
    return {}


async def _edit(message_id: str, card_id: str, part: dict, action: str) -> None:
    status = part["state"].get("status")
    if not part["path"] or (action == "undo") != (status == "accepted"):
        raise cards.CardError("That cannot be done now.")
    if action == "reject":
        change(message_id, card_id, status="rejected")
        return
    text = (await computer.read_file(part["path"])).decode()
    old, new = (part["before"], part["after"]) if action == "accept" else (part["after"], part["before"])
    at = text.find(old) if old else -1
    if action == "undo" and (not old or text.count(old) != 1):
        # Found by its place instead, if what comes before is still the same.
        at = part["state"]["at"]
        if text[max(0, at - 40) : at] != part["state"]["lead"] or not text.startswith(old, at):
            at = -1
    elif text.count(old) != 1:
        at = -1
    if at < 0:
        raise cards.CardError("The file has changed there since, so this no longer fits. Ask for a new proposal.")
    await computer.write_file(part["path"], (text[:at] + new + text[at + len(old) :]).encode())
    done = {"accept": "accepted", "undo": "undone"}[action]
    change(message_id, card_id, status=done, at=at, lead=text[max(0, at - 40) : at])


def gmail() -> str | None:
    """The id of the Gmail connector, if it is ready."""
    for live in connectors.ready():
        if urlsplit(live.config.get("url") or "").hostname == GMAIL:
            return live.id
    return None


async def _email(message: dict, part: dict, body: dict) -> dict:
    if part["state"].get("status") == "sent" or part["id"] in _sending:
        raise cards.CardError("This was already sent.")
    connector = gmail()
    if not connector:
        raise cards.CardError("Gmail is not connected. Connect it under Connectors, or open this in your mail app.")
    to, cc = cards.addresses(body["to"], "To"), cards.addresses(body["cc"], "Cc")
    send = body["action"] == "send"
    if send and not to:
        raise cards.CardError("Who should get it? Add an address.")
    final = {"to": to, "cc": cc, "subject": body["subject"].strip(), "body": body["body"]}
    args = {k: v for k, v in final.items() if v}
    if part["reply_to"]:
        args["replyToMessageId"] = part["reply_to"]
    asker = confirm.Direct(connectors.name_of(connector), args, body["confirmed"])
    _sending.add(part["id"])
    try:
        text, _, failed = await connectors.call(connector, "send_message" if send else "create_draft", args, asker)
    finally:
        _sending.discard(part["id"])
    if asker.question:
        return {"confirm": asker.question}
    if failed or asker.unanswerable:
        raise cards.CardError(asker.unanswerable or f"Gmail did not accept it: {text[:300]}")
    change(message["id"], part["id"], status="sent" if send else "saved", final=final)
    if send:
        # Listed with everything else that left this computer.
        db.insert(
            "approvals", kind="action", conversation_id=message["conversation_id"], message_id=message["id"],
            bot_id=message["bot_id"], tool="connector", title="Gmail: send_message", detail=args,
            reason="You sent this from a draft.", rule_key="", status="approved", note="", resolved=time.time(),
        )  # fmt: skip
    return {}
