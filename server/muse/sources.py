"""What can start a routine besides the clock: new mail, activity on GitHub, and feeds.

These are asked every few minutes, so they work at home behind a router, where nothing outside can call a webhook.
"""

import asyncio
import email
import email.policy
import imaplib
import json
import logging
import re
import time
import xml.etree.ElementTree as ET
from html import unescape

import httpx

from . import db, events, scheduler, security, spending

log = logging.getLogger(__name__)

EVERY = {"email": 120, "github": 300, "feed": 300}  # seconds
MOST = 10  # new things handed over at once; the rest are only counted
SIZE_LIMIT = 3 * 1024 * 1024
GITHUB = "https://api.github.com"
GITHUB_KINDS = {
    "issues": ("issues?state=all&sort=created&direction=desc&per_page=30", "new issue"),
    "pulls": ("pulls?state=all&sort=created&direction=desc&per_page=30", "new pull request"),
    "comments": ("issues/comments?sort=created&direction=desc&per_page=30", "new comment"),
    "releases": ("releases?per_page=30", "new release"),
    "commits": ("commits?per_page=30", "new commit"),
    "failures": ("actions/runs?status=failure&per_page=30", "failed workflow run"),
}


class SourceError(Exception):
    """Shown to the user."""


def secret_goes_to(source: dict | None) -> tuple:
    """A saved password is only kept while it is still sent to the same place."""
    s = source or {}
    return tuple(s.get(k) for k in ("kind", "host", "user"))


# --- mail -------------------------------------------------------------------


def plain(html: str) -> str:
    html = re.sub(r"(?is)<(script|style|head).*?</\1>", " ", html)
    html = re.sub(r"(?i)<(br|/p|/div|/tr|/h\d|/li)[^>]*>", "\n", html)
    lines = [" ".join(line.split()) for line in unescape(re.sub(r"(?s)<[^>]+>", " ", html)).split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def read_mail(raw: bytes) -> dict:
    message = email.message_from_bytes(raw, policy=email.policy.default)
    text = ""
    try:
        if part := message.get_body(("plain", "html")):
            text = part.get_content()
            text = plain(text) if part.get_content_type() == "text/html" else text.strip()
    except (LookupError, ValueError, KeyError):  # an unknown charset or a broken part: the subject still counts
        text = "(could not be read)"
    files = [p.get_filename() for p in message.iter_attachments() if p.get_filename()] if message.is_multipart() else []
    return {
        "from": str(message["from"] or ""), "subject": str(message["subject"] or "(no subject)"),
        "date": str(message["date"] or ""), "text": text, "files": files,
    }  # fmt: skip


def _check_mail(source: dict, password: str, state: dict | None) -> tuple[list[str], dict]:
    """Runs in a thread. Reading never marks anything as read."""
    try:
        box = imaplib.IMAP4_SSL(source["host"], source.get("port") or 993, timeout=20)
    except (OSError, imaplib.IMAP4.error) as e:
        raise SourceError(f"Could not reach the mail server {source['host']}: {e}") from None
    try:
        try:
            box.login(source["user"], password)
        except imaplib.IMAP4.error:
            raise SourceError(
                "The mail server refused the sign-in. Gmail, iCloud and others need an app password here."
            ) from None
        status, _ = box.select('"INBOX"', readonly=True)
        if status != "OK":
            raise SourceError("The mailbox has no inbox that can be opened.")
        valid = (box.response("UIDVALIDITY")[1] or [b""])[0]
        valid = valid.decode() if valid else ""
        after = state["uid"] if state and state.get("valid") == valid else None
        found = box.uid("search", None, f"UID {after + 1}:*" if after is not None else "ALL")[1]
        uids = sorted(int(u) for u in (found[0] or b"").split())
        # "5:*" always includes the newest message, even when it is older than 5.
        new = [u for u in uids if u > after] if after is not None else []
        items = []
        for uid in new[-50:]:
            data = box.uid("fetch", str(uid), "(BODY.PEEK[]<0.300000>)")[1]
            raw = next((d[1] for d in data or () if isinstance(d, tuple)), None)
            if not raw:
                continue
            mail = read_mail(raw)
            if source.get("sender", "").lower() not in mail["from"].lower():
                continue
            if source.get("subject", "").lower() not in mail["subject"].lower():
                continue
            text = f"From: {mail['from']}\nDate: {mail['date']}\nSubject: {mail['subject']}"
            if mail["files"]:
                text += f"\nAttachments: {', '.join(mail['files'])}"
            items.append(f"{text}\n\n{mail['text'][:4000]}")
        return items, {"valid": valid, "uid": max([after or 0, *uids])}
    except (OSError, imaplib.IMAP4.error) as e:
        raise SourceError(f"The mail server broke off: {e}") from None
    finally:
        try:
            box.logout()
        except (OSError, imaplib.IMAP4.error):
            pass


# --- GitHub and feeds -------------------------------------------------------


async def get(url: str, headers: dict | None = None) -> bytes:
    data = bytearray()
    try:
        async with httpx.AsyncClient(timeout=20, follow_redirects=not headers) as client:
            async with client.stream("GET", url, headers={"User-Agent": "open-muse", **(headers or {})}) as response:
                if response.status_code in (401, 403) and headers:
                    raise SourceError(
                        "GitHub refused: the token is wrong or may not read this, or its limit is used up."
                    )
                if response.status_code == 404 and headers:
                    raise SourceError("GitHub has no such repository, or it is private and needs a token.")
                if response.status_code >= 300:
                    raise SourceError(f"The address answered with an error ({response.status_code}).")
                async for chunk in response.aiter_bytes():
                    data += chunk
                    if len(data) > SIZE_LIMIT:
                        raise SourceError("That address sends too much to be a feed.")
    except (httpx.HTTPError, httpx.InvalidURL) as e:
        raise SourceError(f"Could not reach it ({type(e).__name__}).") from None
    return bytes(data)


def describe(kind: str, item: dict) -> dict:
    """The id, time and text of one thing from GitHub's API."""
    user = (item.get("user") or item.get("author") or item.get("actor") or {}).get("login", "")
    title, body = item.get("title") or item.get("name") or "", item.get("body") or ""
    if kind == "commits":
        title = item["commit"]["message"]
        user = user or item["commit"]["author"]["name"]
    elif kind == "failures":
        title = f"{item.get('name')} on {item.get('head_branch')}: {item.get('display_title')}"
    elif kind == "releases":
        title = title or item.get("tag_name") or ""
    number = f"#{item['number']} " if item.get("number") else ""
    text = f"{number}{title}\nBy {user or 'unknown'}\n{item.get('html_url', '')}"
    when = item.get("published_at") or item.get("created_at") or ""
    return {"id": str(item.get("sha") or item["id"]), "at": when, "text": f"{text}\n\n{body[:3000]}".strip()}


async def _check_github(source: dict, token: str, state: dict | None) -> tuple[list[str], dict]:
    headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.loads(await get(f"{GITHUB}/repos/{source['repo']}/{GITHUB_KINDS[source['what']][0]}", headers))
    rows = data.get("workflow_runs", []) if isinstance(data, dict) else data
    if source["what"] == "issues":  # GitHub lists pull requests as issues too
        rows = [r for r in rows if "pull_request" not in r]
    found = [describe(source["what"], r) for r in rows]
    return _unseen(found, state)


def read_feed(data: bytes) -> list[dict]:
    if b"<!ENTITY" in data:
        raise SourceError("That feed uses XML features that are not safe to read.")
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        raise SourceError("That address is not an RSS or Atom feed.") from None

    def name(element) -> str:
        return element.tag.rpartition("}")[2].lower()

    found = []
    for entry in root.iter():
        if name(entry) not in ("item", "entry"):
            continue
        fields: dict[str, str] = {}
        for child in entry:
            value = child.get("href") if name(child) == "link" and child.get("href") else "".join(child.itertext())
            fields.setdefault(name(child), value.strip())
        link, title = fields.get("link", ""), plain(fields.get("title", ""))
        body = plain(fields.get("description") or fields.get("summary") or fields.get("content") or "")
        id = fields.get("guid") or fields.get("id") or link or title
        if id:
            found.append({"id": id, "at": "", "text": f"{title}\n{link}\n\n{body[:2000]}".strip()})
    if not found and name(root) not in ("rss", "feed", "rdf"):
        raise SourceError("That address is not an RSS or Atom feed.")
    return found


def _unseen(found: list[dict], state: dict | None) -> tuple[list[str], dict]:
    """Newest first in, oldest first out. The time keeps an old one that reappears from counting as new."""
    seen = (state or {}).get("seen", [])
    since = (state or {}).get("since", "")
    new = [f for f in found if f["id"] not in seen and (not f["at"] or f["at"] >= since)] if state else []
    known = [f["id"] for f in found]
    return [f["text"] for f in reversed(new)], {
        "seen": (known + [s for s in seen if s not in set(known)])[:500],
        "since": max([since, *(f["at"] for f in found)]) or time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


# --- asking -----------------------------------------------------------------


async def check(source: dict, secret: str, state: dict | None) -> tuple[list[str], dict]:
    """What is new since the last state, and the state to remember. The first time nothing counts as new."""
    if source["kind"] == "email":
        return await asyncio.to_thread(_check_mail, source, secret, state)
    if source["kind"] == "github":
        return await _check_github(source, secret, state)
    return _unseen(read_feed(await get(source["url"])), state)


def heading(source: dict, count: int) -> str:
    what = {"email": "new email", "github": GITHUB_KINDS.get(source.get("what"), ("", "new item"))[1]}
    thing = what.get(source["kind"], "new item in a feed")
    where = {"email": source.get("user"), "github": source.get("repo")}.get(source["kind"], source.get("url"))
    return f"{count} × {thing}: {where}"


async def poll(routine: dict) -> None:
    source, before = routine["source"], routine["source_state"]
    state = {k: v for k, v in (before or {}).items() if k != "error"} or None
    try:
        items, state = await check(source, security.decrypt(routine["source_secret"]), state)
        error = ""
    except SourceError as e:
        items, error = [], str(e)
    except Exception as e:
        log.exception("routine %s could not check its source", routine["id"])
        items, error = [], f"{type(e).__name__}: {e}"[:200]
    now = db.get("routines", routine["id"])
    if not now or not now["enabled"] or now["source"] != source or now["source_state"] != before:
        return  # changed by the user meanwhile
    after = {**(state or {}), **({"error": error} if error else {})}
    if after != before:
        # Remember first: failing to start must not hand over the same mail again and again.
        db.update("routines", routine["id"], source_state=after)
    if (before or {}).get("error", "") != error:
        events.publish("changed", what="routines")
    if items:
        text = "\n\n---\n\n".join(items[-MOST:])
        if len(items) > MOST:
            text = f"({len(items) - MOST} older ones are left out)\n\n{text}"
        scheduler.fire(now, text, heading(source, len(items)))
        events.publish("changed", what="routines")


async def loop() -> None:
    asked: dict[str, float] = {}
    while True:
        await asyncio.sleep(5)
        try:
            if spending.over():  # bots could not answer now; what is new then stays new
                continue
            rows = db.query("SELECT * FROM routines WHERE enabled = 1 AND source IS NOT NULL AND source != 'null'")
            due = [r for r in rows if time.time() - asked.get(r["id"], 0) >= EVERY[r["source"]["kind"]]]
            for r in due:
                asked[r["id"]] = time.time()
            await asyncio.gather(*map(poll, due))
        except Exception:
            log.exception("could not check what starts routines")
