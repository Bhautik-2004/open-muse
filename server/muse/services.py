"""Cards about things in a connected service: a pull request, the inbox, a day, tasks.

What is on them comes from the service itself. The bot only says which things to show, so it cannot get them wrong.
"""

import asyncio
import json
import re
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from email.utils import parseaddr
from html import unescape
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from . import confirm, connectors
from .cards import CardError, block, card, each, line, web_link, when

GITHUB, GMAIL = "api.githubcopilot.com", "gmailmcp.googleapis.com"
CALENDAR, TODOIST = "calendarmcp.googleapis.com", "ai.todoist.net"
NAMES = {GITHUB: "GitHub", GMAIL: "Gmail", CALENDAR: "Google Calendar", TODOIST: "Todoist"}

# What is worth showing from the services whose things go on a general card.
WORTH = {
    "mcp.linear.app": "an issue: status, priority, assignee, cycle. Offer to change its status or assignee.",
    "mcp.atlassian.com": "a Jira ticket: status, priority, assignee, sprint. Offer to move it. Or a Confluence page.",
    "mcp.notion.com": "a page or database entry: its properties as facts, its start as text. Offer to change one.",
    "drivemcp.googleapis.com": "a file: type, owner, last change. Several when it is unclear which one they mean.",
    "mcp.canva.com": "a design, with its thumbnail as image. Several to choose from.",
    "mcp.vercel.com": "a deployment: state, branch, commit, time. When it failed, the error lines as code.",
    "mcp.netlify.com": "a deploy: state, branch, time. When it failed, the error lines as code.",
    "mcp.supabase.com": "a query or migration before it runs: the SQL as code, and a button that runs it.",
    "mcp.sentry.dev": "an error: events and users as facts, where it broke as code. Offer to resolve it.",
    "mcp.stripe.com": "a payment, customer or refund, with the sum as amount. Leave a refund to a button.",
    "mcp.paypal.com": "an invoice, with the sum as amount and when it is due. Offer to send it or a reminder.",
    "huggingface.co": "a model, dataset or paper: downloads, likes, license, size.",
    "mcp.zapier.com": "what an action did: the app, the result, and a link to it.",
}
MOODS = ("good", "bad", "busy", "quiet")

STAMP = "%Y-%m-%dT%H:%M"
GROUPS = ("reply", "read", "later")

# Asks a service for something: the name of its tool and the arguments.
Read = Callable[[str, dict], Awaitable[dict | list]]


def connected(host: str) -> connectors.Connection:
    if live := connectors.at(host):
        return live
    raise CardError(f"{NAMES[host]} is not connected. Connect it under Connectors.")


def parsed(host: str, text: str, failed: bool) -> dict | list:
    if failed:
        raise CardError(f"{NAMES[host]} refused: {text[:300]}")
    try:
        found = json.loads(text or "{}")
    except ValueError:
        found = None
    if not isinstance(found, dict | list):
        raise CardError(f"{NAMES[host]} answered in a way Open Muse does not know.")
    return found


def directly(host: str) -> Read:
    """For when the user presses a button, and no bot is involved."""

    async def read(tool: str, args: dict):
        live = connected(host)
        text, _, failed = await connectors.call(live.id, tool, args, confirm.Direct(live.name, args))
        return parsed(host, text, failed)

    return read


def link(url) -> str:
    try:
        return web_link(url, "It")
    except CardError:
        return ""


def find_connector(name) -> connectors.Connection:
    wanted = connectors.slug(str(name))
    ready = connectors.ready()
    for live in ready:
        if connectors.slug(live.name) == wanted:
            return live
    raise CardError(f"service must be one of: {', '.join(live.name for live in ready) or 'none is connected'}.")


def _button(given: dict, live: connectors.Connection, offered: dict[str, dict]) -> dict:
    """A button calls one tool of the service with arguments that are fixed now, so that the user can see them."""
    label, tool = line(given["label"], 40), line(given.get("tool"), 200)
    if not tool:
        return {"label": label, "tool": "", "args": {}, "asks": False, "then": ""}
    if not (found := offered.get(tool)):
        raise CardError(f"{live.name} has no tool {tool!r}. Use the exact name of one of its tools.")
    args = given.get("args") or {}
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except ValueError:
            args = None
    if not isinstance(args, dict):
        raise CardError(f'The args of "{label}" must be an object.')
    known = found["schema"].get("properties") or {}
    missing = [k for k in found["schema"].get("required") or [] if k not in args]
    unknown = [k for k in args if known and k not in known]
    if missing or unknown:
        raise CardError(f'The args of "{label}" do not fit {tool}. Missing: {missing}. Unknown: {unknown}.')
    return {
        "label": label, "tool": found["tool"], "args": args, "asks": not found["read_only"],
        "then": line(given.get("then"), 40),
    }  # fmt: skip


def items(service, title, given) -> dict:
    live = find_connector(service)
    offered = {}
    for t in connectors.tools():
        if t["connector"] == live.id:
            offered |= {t["name"]: t, t["tool"]: t}
    out = []
    for i in each(given, "items", 12, "title"):
        mood = str(i.get("mood") or "").lower()
        out.append({
            "title": line(i["title"], 200), "ref": line(i.get("ref"), 60), "url": link(i.get("url")),
            "status": line(i.get("status"), 40), "mood": mood if mood in MOODS else "quiet",
            "amount": line(i.get("amount"), 40), "text": block(i.get("text"), 1500), "code": block(i.get("code"), 6000),
            "facts": [
                {"label": line(f["label"], 40), "value": line(f.get("value"), 200)}
                for f in (each(i["facts"], "facts", 10, "label") if i.get("facts") else [])
            ],
            "image": "",
            "buttons": [
                _button(b, live, offered)
                for b in (each(i["buttons"], "buttons", 4, "label") if i.get("buttons") else [])
            ],
        })  # fmt: skip
    return card(
        "items", title, service=live.name, connector=live.id,
        host=urlsplit(live.config.get("url") or "").hostname or "", items=out,
    ) | {"state": {"pressed": {}}}  # fmt: skip


# --- GitHub ------------------------------------------------------------------


def _check(name, state: str, url) -> dict:
    return {"name": line(name, 120), "state": state, "url": link(url)}


def _checks(runs: dict, statuses: dict) -> list[dict]:
    """Actions and other apps report check runs. Older services report statuses."""
    out = []
    for r in runs.get("check_runs") or []:
        if r.get("status") != "completed":
            state = "running"
        else:
            state = {"success": "passed", "neutral": "skipped", "skipped": "skipped"}.get(r.get("conclusion"), "failed")
        out.append(_check(r.get("name"), state, r.get("html_url") or r.get("details_url")))
    for s in statuses.get("statuses") or []:
        state = {"success": "passed", "pending": "running"}.get(s.get("state"), "failed")
        out.append(_check(s.get("context"), state, s.get("target_url")))
    return sorted(out, key=lambda c: ("failed", "running", "passed", "skipped").index(c["state"]))[:100]


def _reviews(found: list) -> list[dict]:
    """Where each reviewer stands now. A comment does not change that."""
    stand = {}
    for r in found:
        who = (r.get("user") or {}).get("login") or "Someone"
        if r.get("state") in ("APPROVED", "CHANGES_REQUESTED"):
            stand[who] = r["state"] == "APPROVED"
        elif r.get("state") == "DISMISSED":
            stand.pop(who, None)
    return [{"who": line(who, 80), "approved": ok} for who, ok in stand.items()]


def repository(repo: str, number) -> dict:
    name = re.sub(r"^https?://github\.com/", "", str(repo).strip()).strip("/")
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", name):
        raise CardError("repo must look like owner/name.")
    try:
        number = int(str(number).lstrip("#"))
    except ValueError:
        raise CardError("number must be the number of the pull request.") from None
    owner, name = name.split("/")
    return {"owner": owner, "repo": name, "pullNumber": number}


async def pull(read: Read, repo: str, number) -> dict:
    where = repository(repo, number)

    async def more(method: str, kind: type):
        """None when it cannot be read, which is not the same as there being none."""
        try:
            found = await read("pull_request_read", {"method": method, **where, "perPage": 100})
        except Exception:
            return None
        return found if isinstance(found, kind) else None

    pr = await read("pull_request_read", {"method": "get", **where})
    if not isinstance(pr, dict) or not pr.get("title"):
        raise CardError("GitHub has no such pull request.")
    runs, statuses, reviews = await asyncio.gather(
        more("get_check_runs", dict), more("get_status", dict), more("get_reviews", list)
    )
    head, base = pr.get("head") or {}, pr.get("base") or {}
    return card(
        "pull", pr["title"],
        repo=f"{where['owner']}/{where['repo']}", number=where["pullNumber"], url=link(pr.get("html_url")),
        author=line((pr.get("user") or {}).get("login"), 80),
        status="merged" if pr.get("merged") else "closed" if pr.get("state") == "closed" else "open",
        draft=bool(pr.get("draft")), merge=line(pr.get("mergeable_state"), 30),
        head=line(head.get("ref"), 200), base=line(base.get("ref"), 200), sha=line(head.get("sha"), 64),
        added=int(pr.get("additions") or 0), removed=int(pr.get("deletions") or 0),
        files=int(pr.get("changed_files") or 0),
        checks=None if runs is None or statuses is None else _checks(runs, statuses),
        reviews=None if reviews is None else _reviews(reviews),
        waiting=[line(r, 80) for r in pr.get("requested_reviewers") or []][:20],
    )  # fmt: skip


# --- Gmail -------------------------------------------------------------------


def _thread(found: dict, group: str, note: str) -> dict:
    last = found["messages"][-1]
    name, address = parseaddr(last.get("sender") or "")
    for known in last.get("addressDisplayNames") or []:
        if known.get("emailAddress") == address:
            name = known.get("displayName") or name
    return {
        "id": str(found["id"]), "message": str(last.get("id") or ""), "group": group, "note": line(note, 300),
        "name": line(name, 100), "address": line(address, 200),
        "subject": line(last.get("subject"), 200) or "(no subject)",
        "snippet": line(unescape(last.get("snippet") or "")),
        "date": line(last.get("date"), 40), "url": link(found.get("viewUrl") or last.get("viewUrl")),
        "count": int(found.get("messageCount") or len(found["messages"])),
        "unread": any("UNREAD" in (m.get("labelIds") or []) for m in found["messages"]),
    }  # fmt: skip


async def inbox(read: Read, title, threads) -> tuple[dict, list[str]]:
    """The card, and the ids that Gmail does not know."""
    wanted = {str(t["id"]).strip(): t for t in each(threads, "threads", 20, "id")}
    found = await asyncio.gather(
        *(read("get_thread", {"threadId": id, "messageFormat": "MINIMAL"}) for id in wanted), return_exceptions=True
    )
    shown, missing, problem = [], [], None
    for (id, want), thread in zip(wanted.items(), found, strict=True):
        if isinstance(thread, BaseException) and not isinstance(thread, Exception):
            raise thread
        if isinstance(thread, Exception) or not isinstance(thread, dict) or not thread.get("messages"):
            problem = problem or (thread if isinstance(thread, Exception) else None)
            missing.append(id)
            continue
        group = str(want.get("group") or "").lower()
        shown.append(_thread({"id": id, **thread}, group if group in GROUPS else "read", want.get("note")))
    if not shown:
        raise problem or CardError("Gmail has none of these threads. Use the thread ids from its search.")
    shown.sort(key=lambda t: GROUPS.index(t["group"]))
    return card("inbox", title or "Inbox", threads=shown) | {"state": {"done": []}}, missing


# --- Google Calendar ---------------------------------------------------------


def _event(e: dict, day: datetime, zone: ZoneInfo) -> dict | None:
    start, end = ((e.get(k) or {}) for k in ("start", "end"))
    if e.get("status") == "cancelled" or not (start.get("dateTime") or start.get("date")):
        return None
    begins, whole = when(start.get("dateTime") or start["date"], zone)
    ends = when(end.get("dateTime") or end.get("date") or start.get("dateTime") or start["date"], zone)[0]
    series = bool(e.get("recurrence"))
    if series and not begins < day + timedelta(days=1) <= ends + timedelta(days=1):
        # The service may give a whole series by its first time. It is on this day, or it would not be in the answer.
        begins, ends = (t + (day - begins.replace(hour=0, minute=0)) for t in (begins, ends))
    me = next((a for a in e.get("attendees") or [] if a.get("self")), None)
    mine = bool((e.get("organizer") or {}).get("self"))
    video = ((e.get("conferenceData") or {}).get("videoEntryPoint") or {}).get("uri") or e.get("conferenceUrl")
    return {
        "id": str(e.get("id") or ""), "title": line(e.get("summary"), 200) or "(no title)",
        "start": begins.strftime(STAMP), "end": ends.strftime(STAMP), "all_day": whole,
        "where": line(e.get("location"), 200), "url": link(e.get("htmlLink")), "join": link(video),
        "people": len([a for a in e.get("attendees") or [] if not a.get("resource")]),
        "reply": line(me.get("responseStatus"), 20) if me and not mine else "",
        # An answer to a series would answer for every time it happens.
        "series": series,
        "busy": e.get("availability") != "AVAILABILITY_FREE" and e.get("transparency") != "transparent",
    }  # fmt: skip


async def day(read: Read, date, zone: ZoneInfo) -> dict:
    start = when(date, zone)[0] if date else datetime.now(zone).replace(tzinfo=None)
    start = start.replace(hour=0, minute=0, second=0, microsecond=0)
    found = await read("list_events", {
        "startTime": start.strftime("%Y-%m-%dT%H:%M:%S"),
        "endTime": (start + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%S"),
        "timeZone": zone.key, "orderBy": "startTime", "pageSize": 100,
    })  # fmt: skip
    listed = found.get("events") if isinstance(found, dict) else None
    events = [x for e in listed or [] if (x := _event(e, start, zone))]
    events.sort(key=lambda e: (not e["all_day"], e["start"], e["end"]))
    return card("day", f"{start:%A} {start.day} {start:%B}", date=f"{start:%Y-%m-%d}", events=events)


# --- Todoist -----------------------------------------------------------------


def _task(t: dict, zone: ZoneInfo) -> dict:
    due, whole = when(t["dueDate"], zone) if t.get("dueDate") else (None, True)
    return {
        "id": str(t["id"]),
        # Todoist's titles can hold links, written as in Markdown.
        "title": line(re.sub(r"\[([^\]]+)\]\([^)\s]+\)", r"\1", str(t.get("content") or "")), 300),
        "day": f"{due:%Y-%m-%d}" if due else "", "time": "" if whole else f"{due:%H:%M}",
        "priority": int(p[1]) if re.fullmatch(r"p[1-4]", p := str(t.get("priority"))) else 4,
        "recurring": bool(t.get("recurring")),
    }  # fmt: skip


async def tasks(read: Read, zone: ZoneInfo) -> dict:
    found = await read("find-tasks-by-date", {"startDate": "today", "limit": 50})
    listed = found.get("tasks") if isinstance(found, dict) else None
    if listed is None:
        raise CardError("Todoist answered in a way Open Muse does not know.")
    out = [_task(t, zone) for t in listed if not t.get("isUncompletable") and not t.get("checked")]
    today = f"{datetime.now(zone):%Y-%m-%d}"
    return card("tasks", "Today", date=today, tasks=out, more=bool(found.get("hasMore"))) | {"state": {"done": {}}}
