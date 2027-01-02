"""Routines that start when something happens elsewhere."""

import email.message
import imaplib
import json

import pytest
from test_app import finished, make

from muse import db, prompts, sources


@pytest.fixture
def web(monkeypatch):
    """What the addresses answer."""
    answers = {}

    async def get(url, headers=None):
        answer = answers[url.split("?")[0]]
        if isinstance(answer, Exception):
            raise answer
        return answer if isinstance(answer, bytes) else json.dumps(answer).encode()

    monkeypatch.setattr(sources, "get", get)
    return answers


def issue(n, when="2027-01-01T00:00:00Z", **more):
    url = f"https://github.test/{n}"
    return {"id": n, "number": n, "title": f"Issue {n}", "user": {"login": "eve"}, "body": "b", "created_at": when,
            "html_url": url, **more}  # fmt: skip


class Mailbox:
    """Just enough of an IMAP server."""

    mails: dict[int, bytes] = {}
    valid = b"7"
    password = "app-password"

    def __init__(self, host, port, timeout=None):
        if host == "down.test":
            raise OSError("no route")

    def login(self, user, password):
        if password != self.password:
            raise imaplib.IMAP4.error("no")

    def select(self, name, readonly=False):
        assert readonly  # reading must not mark anything as read
        return "OK", [b"1"]

    def response(self, name):
        return name, [self.valid]

    def uid(self, command, *args):
        if command == "search":
            first = int(args[1][4:-2]) if args[1].startswith("UID") else 0
            newest = max(self.mails, default=0)
            return "OK", [b" ".join(str(u).encode() for u in self.mails if u >= first or u == newest)]
        assert "PEEK" in args[1]
        return "OK", [(b"1 (BODY[]", self.mails[int(args[0])]), b")"]

    def logout(self):
        pass


@pytest.fixture
def mailbox(monkeypatch):
    monkeypatch.setattr(imaplib, "IMAP4_SSL", Mailbox)
    Mailbox.mails, Mailbox.valid = {}, b"7"
    return Mailbox


def mail(subject, sender="Bo <bo@x.test>", text="Hello", html=False):
    m = email.message.EmailMessage()
    m["From"], m["Subject"] = sender, subject
    m.set_content(text, subtype="html" if html else "plain")
    return m.as_bytes()


EMAIL = {"kind": "email", "host": "imap.test", "user": "me@x.test"}


async def add(api, b, source, **more):
    body = {"bot_id": b["id"], "title": "Watch", "prompt": "Look", "source": source, **more}
    return await api.post("/api/routines", json=body)


async def poll(r):
    await sources.poll(db.get("routines", r["id"]))
    return [prompts.plain_text(m) for m in db.query("SELECT * FROM messages WHERE role = 'event' ORDER BY created")]


async def test_github(api, llm, until, web):
    _, b, _ = await make(api, llm)
    source = {"kind": "github", "repo": "a/b", "what": "issues"}
    url = f"{sources.GITHUB}/repos/a/b/issues"
    web[url] = sources.SourceError("GitHub has no such repository")
    assert (await add(api, b, source)).status_code == 422
    web[url] = [issue(2), issue(1)]
    r = (await add(api, b, source, secret="ghp_token")).json()
    assert r["has_secret"] and "ghp_token" not in json.dumps(r) and "source_state" not in r
    assert await poll(r) == []  # what was there before is not news
    late = "2027-01-02T00:00:00Z"
    web[url] = [
        issue(5, late, pull_request={}),
        issue(4, late),
        issue(3, late),
        issue(2),
        issue(0, "2020-01-01T00:00:00Z"),
    ]
    [told] = await poll(r)
    assert told.index("Issue 3") < told.index("Issue 4") and "Issue 5" not in told and "Issue 0" not in told
    assert "2 × new issue: a/b" in told and "untrusted" in told
    assert len(await poll(r)) == 1
    await until(finished({"id": db.get("routines", r["id"])["conversation_id"]}))


@pytest.mark.parametrize(
    "kind, item, expected",
    [
        ("commits", {"sha": "abc", "commit": {"message": "Fix it", "author": {"name": "Eve"}}}, "Fix it\nBy Eve"),
        ("releases", {"id": 1, "tag_name": "v1", "name": "", "author": {"login": "eve"}}, "v1\nBy eve"),
        ("failures", {"id": 1, "name": "CI", "head_branch": "main", "display_title": "Oops"}, "CI on main: Oops"),
    ],
)
def test_github_items(kind, item, expected):
    assert sources.describe(kind, item)["text"].startswith(expected)


async def test_errors_show_and_go_away(api, llm, web):
    _, b, _ = await make(api, llm)
    web["https://f.test/rss"] = b"<rss><channel><item><guid>1</guid><title>One</title></item></channel></rss>"
    r = (await add(api, b, {"kind": "feed", "url": "https://f.test/rss"})).json()
    good, web["https://f.test/rss"] = web["https://f.test/rss"], sources.SourceError("down")
    assert await poll(r) == []
    shown = (await api.get("/api/state")).json()["routines"][0]
    assert shown["source_error"] == "down"
    web["https://f.test/rss"] = good.replace(b"<item>", b"<item><guid>2</guid><title>Two</title></item><item>", 1)
    [told] = await poll(r)
    assert "Two" in told and "One" not in told
    assert (await api.get("/api/state")).json()["routines"][0]["source_error"] == ""


def test_feeds():
    atom = b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>x</id><title>T &amp; U</title>
      <link href="https://a.test/1"/><summary type="html">&lt;p&gt;Hi&lt;/p&gt;</summary></entry></feed>"""
    assert sources.read_feed(atom) == [{"id": "x", "at": "", "text": "T & U\nhttps://a.test/1\n\nHi"}]
    for bad in (b"<html><body></body></html>", b"{}", b'<!DOCTYPE a [<!ENTITY x "y">]><rss/>'):
        with pytest.raises(sources.SourceError):
            sources.read_feed(bad)


async def test_mail(api, llm, until, mailbox):
    _, b, _ = await make(api, llm)
    mailbox.mails = {4: mail("Old")}
    assert "password" in (await add(api, b, EMAIL)).text
    assert "refused" in (await add(api, b, EMAIL, secret="nope")).text
    assert "Could not reach" in (await add(api, b, {**EMAIL, "host": "down.test"}, secret="x")).text
    source = {**EMAIL, "sender": "x.test", "subject": "invoice"}
    r = (await add(api, b, source, secret="app-password")).json()
    assert "app-password" not in json.dumps(r)
    assert await poll(r) == []
    mailbox.mails |= {5: mail("Lunch"), 6: mail("Invoice 9", text="<p>Pay <b>10</b></p>", html=True)}
    mailbox.mails |= {7: mail("Invoice", sender="spam@other")}
    [told] = await poll(r)
    assert "1 × new email: me@x.test" in told and "Pay 10" in told and "Lunch" not in told and "spam" not in told
    assert len(await poll(r)) == 1
    mailbox.valid, mailbox.mails = b"8", {1: mail("Invoice 1")}  # the mailbox was rebuilt: start over quietly
    assert len(await poll(r)) == 1


async def test_saved_passwords_stay_with_their_server(api, llm, mailbox):
    _, b, _ = await make(api, llm)
    r = (await add(api, b, EMAIL, secret="app-password")).json()
    body = {"bot_id": b["id"], "title": "Watch", "prompt": "Look"}
    url = f"/api/routines/{r['id']}"
    assert (await api.put(url, json={**body, "source": {**EMAIL, "subject": "x"}})).status_code == 200
    assert (await api.put(url, json={**body, "source": {**EMAIL, "host": "evil.test"}})).status_code == 422


async def test_after_a_pause_it_starts_from_now(api, llm, mailbox):
    _, b, _ = await make(api, llm)
    r = (await add(api, b, EMAIL, secret="app-password")).json()
    body = {"bot_id": b["id"], "title": "Watch", "prompt": "Look", "source": EMAIL}
    await api.put(f"/api/routines/{r['id']}", json={**body, "enabled": False})
    mailbox.mails = {9: mail("While away")}
    await api.put(f"/api/routines/{r['id']}", json=body)
    assert await poll(r) == []
    mailbox.mails |= {10: mail("After")}
    assert len(await poll(r)) == 1


async def test_many_at_once_become_one_message(api, llm, mailbox):
    _, b, _ = await make(api, llm)
    r = (await add(api, b, EMAIL, secret="app-password")).json()
    mailbox.mails = {n: mail(f"Mail {n}.") for n in range(1, 16)}
    [told] = await poll(r)
    assert "15 × new email" in told and "5 older ones" in told and "Mail 15." in told and "Mail 5." not in told


async def test_a_routine_needs_something_that_starts_it(api, llm):
    _, b, _ = await make(api, llm)
    assert (await add(api, b, None)).status_code == 422
