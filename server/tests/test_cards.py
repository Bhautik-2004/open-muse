"""Cards: what bots may send, what they look like in words, and what happens when the user does something on one."""

import json
from zoneinfo import ZoneInfo

import pytest
from mcp import types
from test_app import finished, make, say, text_of

from muse import cards, computer, confirm, connectors, db, prompts, runner, tools

UTC = ZoneInfo("UTC")


def test_tables():
    t = cards.table(
        "T", ["Name", "Age"], [["Ann", 31], ["Bo"], [None, True]], [{"row": "2", "column": "age", "why": "?"}]
    )
    assert t["rows"] == [["Ann", 31], ["Bo", ""], ["", "Yes"]]
    assert t["marks"] == [{"row": 2, "column": "Age", "why": "?"}]
    assert cards.table("T", None, [{"a": 1, "b": 2}])["columns"] == ["a", "b"]
    assert cards.table("T", '["a"]', "[[1], [2]]")["rows"] == [[1], [2]]
    for bad in (
        lambda: cards.table("T", ["a"], [[1, 2]]),
        lambda: cards.table("T", ["a"], []),
        lambda: cards.table("T", ["a"], [[1]], [{"row": 2, "why": "x"}]),
        lambda: cards.table("T", ["a"], [[1]], [{"row": 1, "column": "b", "why": "x"}]),
        lambda: cards.table("T", ["a"], [[1]] * 201),
    ):
        with pytest.raises(cards.CardError):
            bad()


def test_table_files():
    t = cards.table_from("x.csv", '\ufeffName,City\n"Ann, B",Surat\n\nBo,\n'.encode(), "T")
    assert t["columns"] == ["Name", "City"] and t["rows"] == [["Ann, B", "Surat"], ["Bo", ""]]
    assert cards.table_from("x.csv", b"a;b\n1;2", "T")["rows"] == [["1", "2"]]
    long = cards.table_from("/w/x.csv", b"n\n" + b"\n".join(str(i).encode() for i in range(500)), "T")
    assert long["rows"] == [] and long["count"] == 500 and long["path"] == "/w/x.csv"
    assert "500 more rows in /w/x.csv" in cards.as_text(long)
    with pytest.raises(cards.CardError):
        cards.table_from("x.xlsx", b"PK\0\0", "T")


def test_email_and_form():
    e = cards.email("Ann <ann@x.example>; bo@x.example", "Hi", "Text\r\nmore")
    assert e["to"] == ["ann@x.example", "bo@x.example"] and e["body"] == "Text\nmore"
    with pytest.raises(cards.CardError, match="not an email address"):
        cards.email(["the customer"], "Hi", "Text")
    f = cards.form("Trip", [
        {"question": "Where?", "options": ["Goa", "Diu"]}, "When?", {"question": "Extras", "type": "choices",
        "options": ["Car", "Meals"], "optional": True},
    ])  # fmt: skip
    assert [x["type"] for x in f["fields"]] == ["choice", "text", "choices"]
    assert cards.answers(f["fields"], ["Goa", " soon ", ["Car", "Meals"]]) == ["Goa", "soon", "Car, Meals"]
    assert cards.answers(f["fields"], ["Goa", "soon", []])[2] == ""
    with pytest.raises(cards.CardError, match="When"):
        cards.answers(f["fields"], ["Goa", "", []])


def test_calendar():
    c = cards.calendar(
        "Week",
        [{"title": "Fair", "start": "2027-01-08"}, {"title": "Call", "start": "2027-01-04T10:00+05:30"}],
        [{"start": "2027-01-04 14:00", "end": "2027-01-04T14:30"}],
        ZoneInfo("Asia/Kolkata"),
    )
    assert [(e["title"], e["start"], e["end"]) for e in c["events"]] == [
        ("Call", "2027-01-04T10:00", "2027-01-04T11:00"),
        ("Fair", "2027-01-08T00:00", "2027-01-09T00:00"),
    ]
    assert cards.span_text(c["free"][0]) == "Monday 4 January, 14:00 to 14:30"
    assert cards.span_text(c["events"][1]) == "Friday 8 January"
    for events in (
        [{"title": "x", "start": "Friday"}],
        [{"title": "x", "start": "2027-01-04T10:00", "end": "2027-01-04T09:00"}],
        [{"title": "x", "start": "2027-01-04"}, {"title": "y", "start": "2027-03-04"}],
    ):
        with pytest.raises(cards.CardError):
            cards.calendar("T", events, None, UTC)


def test_the_rest():
    c = cards.comparison("Laptops", ["A", "B"], [{"label": "Price", "values": [1, 2]}], "b", "Cheaper")
    assert c["best"] == 1 and "Best: B. Cheaper" in cards.as_text(c)
    with pytest.raises(cards.CardError):
        cards.comparison("T", ["A", "B"], [{"label": "Price", "values": [1]}])
    n = cards.numbers("", [{"label": "Sales", "value": 12, "change": "+3%", "trend": [1, 2, None, 3]}])
    assert n["items"][0]["trend"] == [1, 2, 3]
    for url in ("javascript:alert(1)", "example.com", "data:text/html,x", "", "http://[x"):
        with pytest.raises(cards.CardError):
            cards.sources("S", [{"title": "x", "url": url}])
    with pytest.raises(cards.CardError):
        cards.places([{"name": "x", "lat": 95, "lon": 0}])
    assert cards.picture_type(b"<svg onload=x>") == "" and cards.picture_type(b"RIFF0000WEBPVP8") == "webp"


# --- in a chat ---------------------------------------------------------------


async def shown(api, llm, until, name, args, **bot):
    """Has a bot show one card. Returns its chat, the message and the card."""
    _, _, c = await make(api, llm, **bot)
    await say(api, c, f"CALL {name} {json.dumps(args)}")
    message = (await until(finished(c)))[-1]
    card = next((p for p in message["parts"] if p["type"] == "card"), None)
    assert card, text_of(message)
    return c, message, card


async def use(api, message, card, action, **more):
    return await api.post(f"/api/messages/{message['id']}/cards/{card['id']}", json={"action": action, **more})


def now(message):
    return next(p for p in db.get("messages", message["id"])["parts"] if p["type"] == "card")


async def test_form_answers_are_sent_once(api, llm, until):
    c, m, card = await shown(api, llm, until, "ask_form", {"title": "Trip", "questions": ["Where?", "When?"]})
    assert (await use(api, m, card, "answer", answers=["Goa", ""])).status_code == 422
    assert (await use(api, m, card, "answer", answers=["Goa", "May"])).status_code == 200
    assert (await use(api, m, card, "answer", answers=["Diu", "May"])).status_code == 422
    sent = db.query("SELECT * FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created", c["id"])
    assert len(sent) == 2 and text_of(sent[1]) == "Trip\nWhere?: Goa\nWhen?: May"
    assert now(m)["state"]["answers"] == ["Goa", "May"]
    await until(finished(c, 2))


async def test_picks(api, llm, until):
    c, m, card = await shown(
        api, llm, until, "show_calendar", {"title": "Call", "free": [{"start": "2027-01-04T14:00"}]}
    )
    assert (await use(api, m, card, "pick", index=5)).status_code == 422
    assert (await use(api, m, card, "pick", index=0)).status_code == 200
    assert (await use(api, m, card, "pick", index=0)).status_code == 422
    last = db.query("SELECT * FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created", c["id"])[-1]
    assert text_of(last) == "Monday 4 January, 14:00 to 15:00 works."
    await until(finished(c, 2))


async def test_the_bot_hears_what_was_ticked(api, llm, until):
    c, m, card = await shown(api, llm, until, "show_checklist", {"title": "Packing", "items": ["Socks", "Passport"]})
    assert (await use(api, m, card, "tick", index=1, done=True)).status_code == 200
    assert (await use(api, m, card, "tick", index=9, done=True)).status_code == 422
    assert now(m)["state"]["done"] == [False, True]
    await say(api, c, "What is left?")
    await until(finished(c, 2))
    last = db.query("SELECT * FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created", c["id"])[-1]
    assert "done: Passport. Left: Socks" in prompts.plain_text(last)
    assert "Passport" not in prompts.request_text(last)  # a bot wrote that, so it is not the user's request
    await say(api, c, "Thanks")
    await until(finished(c, 3))
    last = db.query("SELECT * FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created", c["id"])[-1]
    assert [p["type"] for p in last["parts"]] == ["text"]  # told once


async def test_edit_accept_and_undo(api, llm, until, monkeypatch):
    files = {}

    async def read(path):
        return files[path].encode()

    async def write(path, data):
        files[path] = data.decode()

    monkeypatch.setattr(computer, "read_file", read)
    monkeypatch.setattr(computer, "write_file", write)
    monkeypatch.setattr(tools, "resolve", lambda run, path: path)
    path = f"{tools.config.WORKSPACE}/a.txt"
    files[path] = "one two three two"
    change = {"title": "Shorter", "before": "one two", "after": "", "path": path}
    _, m, card = await shown(api, llm, until, "propose_edit", change)
    assert files[path] == "one two three two"
    assert (await use(api, m, card, "undo")).status_code == 422
    assert (await use(api, m, card, "accept")).status_code == 200
    assert files[path] == " three two"
    assert (await use(api, m, card, "accept")).status_code == 422
    assert (await use(api, m, card, "undo")).status_code == 200
    assert files[path] == "one two three two"
    files[path] = "something else"
    assert (await use(api, m, card, "accept")).status_code == 422
    assert files[path] == "something else"


async def test_long_edit_outside_the_workspace(api, llm, until):
    _, _, c = await make(api, llm)
    args = {"title": "x", "before": "a", "after": "b", "path": "/etc/passwd"}
    await say(api, c, f"CALL propose_edit {json.dumps(args)}")
    message = (await until(finished(c)))[-1]
    assert not any(p["type"] == "card" for p in message["parts"])


class Live:
    id, name, status, config = "g", "Gmail", "connected", {"url": "https://gmailmcp.googleapis.com/mcp/v1"}


async def test_email_is_sent_by_the_user(api, llm, until, monkeypatch):
    calls, ask = [], {"message": ""}
    _, m, card = await shown(
        api, llm, until, "draft_email", {"to": ["ann@x.example"], "subject": "Hi", "body": "Text", "reply_to": "m1"}
    )
    form = {"to": "ann@x.example", "cc": "", "subject": "Hi", "body": "Changed"}
    r = await use(api, m, card, "send", **form)
    assert r.status_code == 422 and "not connected" in r.text

    async def call(id, tool, args, asker):
        params = types.ElicitRequestFormParams(message=ask["message"] or f"To: {args['to'][0]}\nBody:\n{args['body']}",
                                               requested_schema={"type": "object", "properties": {}})  # fmt: skip
        if (await asker.answer(params)).action != "accept":
            return "canceled", None, True
        calls.append((tool, args))
        return "ok", None, False

    monkeypatch.setattr(connectors, "ready", lambda: [Live()])
    monkeypatch.setattr(connectors, "call", call)
    assert (await use(api, m, card, "send", **{**form, "to": "nobody"})).status_code == 422
    assert (await use(api, m, card, "send", **{**form, "to": ""})).status_code == 422
    assert (await use(api, m, card, "save", **form)).json() == {}
    ask["message"] = "To: ann@x.example, boss@x.example"
    shown_again = (await use(api, m, card, "send", **form)).json()["confirm"]
    assert "boss" in shown_again and len(calls) == 1
    assert (await use(api, m, card, "send", **form, confirmed=shown_again)).json() == {}
    assert (await use(api, m, card, "send", **form)).status_code == 422
    assert [c[0] for c in calls] == ["create_draft", "send_message"]
    assert calls[1][1]["body"] == "Changed" and calls[1][1]["replyToMessageId"] == "m1"
    assert now(m)["state"]["status"] == "sent"
    assert db.query("SELECT title FROM approvals")[-1]["title"] == "Gmail: send_message"


def test_links_that_google_wraps():
    wrapped = "See https://www.google.com/url?q=https://example.com/a%26b\\&source=gmail\\&ust=17989\\&sa=E \\& more"
    assert confirm.readable(wrapped) == "See https://example.com/a&b & more"
    assert confirm.already_seen(wrapped, {"body": "See https://example.com/a&b & more"})
    assert not confirm.already_seen(
        wrapped.replace("example.com", "evil.example"), {"body": "See https://example.com/a&b & more"}
    )


async def test_pictures_are_copied(api, llm, until, monkeypatch):
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 50

    async def fetch(url, sites=None):
        return png if url.endswith(".png") else b"<svg/>"

    monkeypatch.setattr(computer, "fetch_picture", fetch)
    images = [{"source": "https://x.example/a.png", "caption": "A"}, {"source": "https://x.example/b.svg"}]
    _, m, card = await shown(api, llm, until, "show_images", {"images": images})
    assert len(card["images"]) == 1 and "b.svg" in next(p for p in m["parts"] if p["type"] == "tool")["output"]
    r = await api.get(f"/api/images/{card['images'][0]['image']}")
    assert r.content == png and r.headers["content-type"] == "image/png"


async def test_map_looks_places_up(api, llm, until, monkeypatch):
    async def read(url, sites=None):
        asked.append(url.split("q=")[1])
        found = {"Fort%2C%20Surat": 30, "Surat": 16}.get(asked[-1])
        return {"text": json.dumps([{"lat": "21.17", "lon": "72.83", "place_rank": found}] if found else [])}

    asked = []

    monkeypatch.setattr(computer, "read_page", read)
    places = [
        {"name": "Fort", "address": "Surat"}, {"name": "Shop", "address": "Surat"}, {"name": "Nowhere"},
        {"name": "B", "lat": "21.2", "lon": 72.8},
    ]  # fmt: skip
    _, m, card = await shown(api, llm, until, "show_map", {"places": places})
    assert [(p["name"], p["lat"]) for p in card["places"]] == [("Fort", 21.17), ("Shop", 21.17), ("B", 21.2)]
    assert [bool(p.get("rough")) for p in card["places"]] == [False, True, False]
    assert asked == ["Fort%2C%20Surat", "Shop%2C%20Surat", "Surat", "Nowhere"]
    assert "Nowhere" in next(p for p in m["parts"] if p["type"] == "tool")["output"]


async def test_every_card_has_words(api):
    made = [
        cards.table("T", ["a"], [[1]]), cards.email("", "S", "B"), cards.form("F", ["q"]), cards.edit("E", "a", "b"),
        cards.numbers("N", [{"label": "l", "value": "v"}]), cards.checklist("C", ["i"]),
        cards.comparison("O", ["a", "b"], [{"label": "x", "values": ["1", "2"]}]),
        cards.calendar("D", [{"title": "t", "start": "2027-01-04"}], None, UTC),
        cards.sources("S", [{"title": "t", "url": "https://x.example"}]),
        cards.card("map", "M", places=[{"name": "p", "address": ""}]),
        cards.card("gallery", "G", images=[{"caption": ""}]),
    ]  # fmt: skip
    for part in made:
        assert len(cards.as_text(part).split("\n")) > 1
        json.dumps(part)
    assert (await api.post("/api/messages/x/cards/y", json={"action": "tick"})).status_code == 404


async def test_a_small_model_gets_fewer_cards(api, llm, until, monkeypatch):
    offered, real = [], runner.providers.stream

    async def stream(provider, model, system, history, specs, *rest, **more):
        offered.append({t["name"] for t in specs})
        if len(offered) == 1:
            raise RuntimeError("Request too large for model")
        assert "show_map" not in system
        return await real(provider, model, system, history, specs, *rest, **more)

    monkeypatch.setattr(runner.providers, "stream", stream)
    monkeypatch.setattr(runner, "_small", set())
    _, _, c = await make(api, llm)
    await say(api, c, "hello")
    assert (await until(finished(c)))[-1]["status"] == "done"
    assert "show_map" in offered[0] and "show_map" not in offered[1]
    assert {"show_table", "draft_email", "ask_form", "show_chart"} <= offered[1]
