"""What happens when the user does something on a card."""

import contextlib
import time
from datetime import datetime, timedelta

from . import cards, computer, confirm, connectors, db, events, prompts, runner, services

_doing: set[str] = set()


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


def change(message_id: str, card_id: str, tell: bool = True, data: dict | None = None, **state) -> dict:
    """Keeps what was done on the card, and with data also what it shows."""
    message, part = find(message_id, card_id)
    part.update(data or {})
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
            part["state"].pop("did", None)
        if fresh:
            events.publish("message", message=db.update("messages", row["id"], parts=row["parts"]))
    return "\n".join(lines)


def _said(part: dict) -> str:
    state, title = part["state"], part["title"]
    if did := state.get("did"):
        about = f"{part['repo']} #{part['number']}" if part["kind"] == "pull" else title or part.get("service")
        return f"On the card {about}: they {', '.join(did)}."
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


def _reply(message: dict, text: str, about: dict | None = None) -> None:
    """Writes to the bot as the user. What others wrote goes in `about`, so that it does not pass for their words."""
    parts = [{"type": "text", "text": text}, *([{"type": "data", **about}] if about else [])]
    runner.post(message["conversation_id"], parts, targets=[message["bot_id"]])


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

    elif kind in SERVICES and action in SERVICES[kind][1]:
        return await SERVICES[kind][0](message, part, body)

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


# --- in a connected service ----------------------------------------------------


@contextlib.contextmanager
def _once(key: str):
    """So that a second press does not do it twice."""
    if key in _doing:
        raise cards.CardError("This is being done already.")
    _doing.add(key)
    try:
        yield
    finally:
        _doing.discard(key)


async def _perform(message: dict, live, tool: str, args: dict, confirmed: str, log: bool = True):
    """Does it as the user. Returns what the service said, and its question if it wants them to confirm first."""
    name = live.name
    asker = confirm.Direct(live.name, args, confirmed)
    text, _, failed = await connectors.call(live.id, tool, args, asker)
    if asker.question:
        return "", asker.question
    if failed or asker.unanswerable:
        raise cards.CardError(asker.unanswerable or f"{name} did not accept it: {text[:300]}")
    if log:
        # Listed with everything else that left this computer.
        db.insert(
            "approvals", kind="action", conversation_id=message["conversation_id"], message_id=message["id"],
            bot_id=message["bot_id"], tool="connector", title=f"{name}: {tool}", detail=args,
            reason="You did this on a card.", rule_key="", status="approved", note="", resolved=time.time(),
        )  # fmt: skip
    return text, ""


def _did(message: dict, part: dict, what: str, data: dict | None = None, **state) -> None:
    _, fresh = find(message["id"], part["id"])
    change(message["id"], part["id"], data=data, did=[*fresh["state"].get("did", []), what], **state)


def _renew(message: dict, part: dict, fresh: dict, **state) -> None:
    data = {k: v for k, v in fresh.items() if k not in ("type", "kind", "id", "state", "told")}
    change(message["id"], part["id"], tell=part.get("told") is False, data=data, **state)


async def _pull(message: dict, part: dict, body: dict) -> dict:
    action, name = body["action"], f"{part['repo']} #{part['number']}"
    where = services.repository(part["repo"], part["number"])
    if action == "refresh":
        _renew(message, part, await services.pull(services.directly(services.GITHUB), part["repo"], part["number"]))
        return {}
    if action == "ask":
        _reply(message, f"Find out what keeps {name} from being merged, and fix it.")
        return {}
    if action == "comment":
        if not (text := body["body"].strip()):
            raise cards.CardError("Write a comment first.")
        args = {"owner": where["owner"], "repo": where["repo"], "issue_number": where["pullNumber"], "body": text}
        tool, done, data = "add_issue_comment", f'commented "{text[:500]}"', {}
    else:
        if part["status"] != "open":
            raise cards.CardError(f"It is already {part['status']}.")
        if action == "merge":
            if body["choice"] not in ("merge", "squash", "rebase"):
                raise cards.CardError("Choose how to merge it.")
            # Only what the user saw: GitHub refuses if something was pushed since.
            args = {**where, "merge_method": body["choice"], "expectedHeadSha": part["sha"]}
            tool, done, data = "merge_pull_request", "merged it", {"status": "merged"}
        else:
            args = {**where, "state": "closed"}
            tool, done, data = "update_pull_request", "closed it without merging", {"status": "closed"}
    with _once(part["id"]):
        _, question = await _perform(message, services.connected(services.GITHUB), tool, args, body["confirmed"])
        if question:
            return {"confirm": question}
        _did(message, part, done, data)
    return {}


async def _inbox(message: dict, part: dict, body: dict) -> dict:
    thread = next((t for t in part["threads"] if t["id"] == body["item"]), None)
    if not thread:
        raise cards.CardError("There is no such email.")
    if body["action"] == "ask":
        about = (
            f"From: {thread['name']} <{thread['address']}>\nSubject: {thread['subject']}\n"
            f"Thread id: {thread['id']}\nMessage id: {thread['message']}"
        )
        _reply(message, "Draft a reply to this email.", {"title": "The email", "text": about})
        return {}
    done = [id for id in part["state"]["done"] if id != thread["id"]] + ([thread["id"]] if body["done"] else [])
    what = f'{"ticked off" if body["done"] else "took the tick off"} the email "{thread["subject"]}"'
    _did(message, part, what, done=done)
    return {}


REPLIES = {"accepted": "accepted", "declined": "declined", "tentative": "said maybe to"}


async def _day(message: dict, part: dict, body: dict) -> dict:
    if body["action"] == "refresh":
        read = services.directly(services.CALENDAR)
        _renew(message, part, await services.day(read, part["date"], prompts.zone()))
        return {}
    event = next((e for e in part["events"] if e["id"] == body["item"]), None)
    if not event or not event["reply"] or event["series"] or body["choice"] not in REPLIES:
        raise cards.CardError("This cannot be answered here.")
    args = {"eventId": event["id"], "responseStatus": body["choice"]}
    with _once(part["id"] + event["id"]):
        _, question = await _perform(
            message, services.connected(services.CALENDAR), "respond_to_event", args, body["confirmed"]
        )
        if question:
            return {"confirm": question}
        _, fresh = find(message["id"], part["id"])
        events = [e | {"reply": body["choice"]} if e["id"] == event["id"] else e for e in fresh["events"]]
        _did(message, part, f'{REPLIES[body["choice"]]} "{event["title"]}"', {"events": events})
    return {}


async def _tasks(message: dict, part: dict, body: dict) -> dict:
    action = body["action"]
    if action == "refresh":
        read = services.directly(services.TODOIST)
        _renew(message, part, await services.tasks(read, prompts.zone()), done={})
        return {}
    task = next((t for t in part["tasks"] if t["id"] == body["item"]), None)
    if not task:
        raise cards.CardError("There is no such task.")
    with _once(part["id"] + task["id"]):
        was = find(message["id"], part["id"])[1]["state"]["done"].get(task["id"])
        if action == "tick" and not body["done"]:
            if was != "done" or task["recurring"]:
                raise cards.CardError("Undo this one in Todoist.")
            tool, args, now, what = "uncomplete-tasks", {"ids": [task["id"]]}, None, "reopened"
        elif was:
            raise cards.CardError("This was already done.")
        elif action == "tick":
            tool, args, now, what = "complete-tasks", {"ids": [task["id"]]}, "done", "completed"
        else:
            tomorrow = f"{datetime.now(prompts.zone()) + timedelta(days=1):%Y-%m-%d}"
            tool, now, what = "reschedule-tasks", "moved", "moved to tomorrow"
            args = {"tasks": [{"id": task["id"], "date": tomorrow}]}
        text, question = await _perform(
            message, services.connected(services.TODOIST), tool, args, body["confirmed"], log=False
        )
        if question:
            return {"confirm": question}
        # Todoist answers as if all were well, and lists what failed.
        answer = services.parsed(services.TODOIST, text, False)
        if failures := isinstance(answer, dict) and answer.get("failures"):
            why = failures[0].get("error") if isinstance(failures[0], dict) else ""
            raise cards.CardError(f"Todoist did not accept it: {str(why or 'it gave no reason')[:300]}")
        done = dict(find(message["id"], part["id"])[1]["state"]["done"])
        done.pop(task["id"], None)
        if now:
            done[task["id"]] = now
        _did(message, part, f'{what} the task "{task["title"]}"', done=done)
    return {}


async def _items(message: dict, part: dict, body: dict) -> dict:
    """Presses a button. `item` is which thing, `index` which of its buttons."""
    at = body["item"]
    item = part["items"][int(at)] if at.isdecimal() and int(at) < len(part["items"]) else None
    if not item or not 0 <= body["index"] < len(item["buttons"]):
        raise cards.CardError("There is no such button.")
    button = item["buttons"][body["index"]]
    name = " ".join(filter(None, [item["ref"], item["title"]]))
    if not button["tool"]:
        about = f"Button: {button['label']}\nOn: {name}\nFrom: {part['service']} {item['url']}"
        _reply(message, "Go ahead with what I pressed on your card.", {"title": "What they pressed", "text": about})
        return {}
    with _once(part["id"] + at):
        if at in find(message["id"], part["id"])[1]["state"]["pressed"]:
            raise cards.CardError("This was already done.")
        live = next((c for c in connectors.ready() if c.id == part["connector"]), None)
        if not live:
            raise cards.CardError(f"{part['service']} is not connected. Connect it under Connectors.")
        text, question = await _perform(message, live, button["tool"], button["args"], body["confirmed"])
        if question:
            return {"confirm": question}
        pressed = find(message["id"], part["id"])[1]["state"]["pressed"]
        pressed = pressed | {at: {"label": button["label"], "then": button["then"]}}
        what = f'pressed "{button["label"]}" on "{name}", and {live.name} answered: {cards.line(text, 400) or "done"}'
        _did(message, part, what, pressed=pressed)
    return {}


SERVICES = {
    "items": (_items, ("press",)),
    "pull": (_pull, ("refresh", "merge", "close", "comment", "ask")),
    "inbox": (_inbox, ("ask", "tick")),
    "day": (_day, ("refresh", "respond")),
    "tasks": (_tasks, ("refresh", "tick", "move")),
}


async def _email(message: dict, part: dict, body: dict) -> dict:
    if part["state"].get("status") == "sent":
        raise cards.CardError("This was already sent.")
    if not connectors.at(services.GMAIL):
        raise cards.CardError("Gmail is not connected. Connect it under Connectors, or open this in your mail app.")
    to, cc = cards.addresses(body["to"], "To"), cards.addresses(body["cc"], "Cc")
    send = body["action"] == "send"
    if send and not to:
        raise cards.CardError("Who should get it? Add an address.")
    final = {"to": to, "cc": cc, "subject": body["subject"].strip(), "body": body["body"]}
    args = {k: v for k, v in final.items() if v}
    if part["reply_to"]:
        args["replyToMessageId"] = part["reply_to"]
    with _once(part["id"]):
        tool = "send_message" if send else "create_draft"
        _, question = await _perform(
            message, services.connected(services.GMAIL), tool, args, body["confirmed"], log=send
        )
        if question:
            return {"confirm": question}
        change(message["id"], part["id"], status="sent" if send else "saved", final=final)
    return {}
