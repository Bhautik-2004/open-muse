"""The Telegram bridge, against a stand-in for Telegram."""

import asyncio
import json

import httpx
import pytest
from test_app import finished, make, pending, say, shell, text_of

from muse import db, initiative, runner, scheduler, telegram

TOKEN = "123:abc"
ME = {"id": 42, "first_name": "Kim"}


class Telegram:
    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.updates: list[dict] = []
        self.next = 1
        self.refuse: dict = {}

    def sent(self):
        return [p for m, p in self.calls if m == "sendMessage"]

    def push(self, **update):
        self.updates.append({"update_id": self.next, **update})
        self.next += 1

    def says(self, text="", sender=ME, chat="private", **more):
        message = {"message_id": 1000 + self.next, "from": sender, "chat": {"id": sender["id"], "type": chat}}
        self.push(message={**message, **({"text": text} if text else {}), **more})

    def presses(self, data, sender=ME):
        self.push(callback_query={"id": "1", "from": sender, "data": data})

    async def answer(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.startswith("/file/"):
            return httpx.Response(200, content=b"data")
        assert path.startswith(f"/bot{TOKEN}/") or "wrong" in path
        method = path.rsplit("/")[-1]
        if "wrong" in path:
            return httpx.Response(401, json={"ok": False, "error_code": 401, "description": "Unauthorized"})
        body = request.content
        params = json.loads(body) if request.headers["content-type"] == "application/json" else {"raw": body}
        if method == "getUpdates":
            for _ in range(20):
                if found := [u for u in self.updates if u["update_id"] >= params["offset"]]:
                    return httpx.Response(200, json={"ok": True, "result": found})
                await asyncio.sleep(0.01)
            return httpx.Response(200, json={"ok": True, "result": []})
        self.calls.append((method, params))
        if error := self.refuse.pop(method, None):
            return httpx.Response(error["error_code"], json={"ok": False, **error})
        result = {
            "getMe": {"username": "muse_bot"},
            "getFile": {"file_path": "photos/1.jpg"},
        }.get(method, {"message_id": len(self.calls)})
        return httpx.Response(200, json={"ok": True, "result": result})


@pytest.fixture
async def tg(api, monkeypatch):
    fake = Telegram()
    transport = httpx.MockTransport(fake.answer)
    monkeypatch.setattr(
        telegram,
        "httpx",
        type("H", (), {**vars(httpx), "AsyncClient": lambda **k: httpx.AsyncClient(transport=transport)}),
    )
    yield fake
    await telegram.stop()


async def pair(api, tg, until):
    state = (await api.post("/api/telegram", json={"token": TOKEN})).json()
    assert state["status"] == "pairing" and TOKEN not in (await api.get("/api/state")).text
    code = state["link"].split("start=")[1]
    tg.says("/start wrong")
    tg.says("hello?")
    tg.says(f"/start {code}", sender={"id": 7, "first_name": "Group"}, chat="group")
    tg.says(f"/start {code}")
    await until(lambda: telegram.public()["status"] == "connected")
    assert telegram.public()["owner"] == "Kim"
    await until(lambda: len(tg.sent()) == 1)  # the strangers got no answer
    tg.calls.clear()
    return code


async def test_a_conversation(api, llm, tg, until):
    _, b, side = await make(api, llm)
    code = await pair(api, tg, until)
    assert (await api.post("/api/telegram", json={"token": "1:wrong"})).status_code == 422
    assert telegram.public()["status"] == "connected"  # a typo does not cut the connection
    tg.says("what is **up** <b>")
    main = runner.main_chat(b["id"])
    [m] = await until(finished(main))
    [answer] = await until(tg.sent)
    assert answer["chat_id"] == 42 and answer["parse_mode"] == "HTML"
    assert "<b>Ada</b>" in answer["text"] and "<b>up</b> &lt;b&gt;" in answer["text"]
    # Someone else is not heard, not even with the code that was used.
    tg.says(f"/start {code}", sender={"id": 7})
    tg.says("do something bad", sender={"id": 7})
    tg.presses("b:x", sender={"id": 7})
    # What is asked in the browser is answered in the browser.
    await say(api, side, "quiet")
    await until(finished(side))
    tg.says("/help")
    await until(lambda: len(tg.sent()) == 2)
    assert "Use /bots" in tg.sent()[1]["text"] and len(finished(main)()) == 1


async def test_approvals(api, llm, tg, fake_computer, until):
    _, b, c = await make(api, llm)
    await pair(api, tg, until)
    await say(api, c, shell("rm -rf build"))  # asked in the browser, but it may be closed by now
    [ask] = await until(pending)
    [shown] = await until(tg.sent)
    assert "rm -rf build" in shown["text"]
    allow, always, deny = [x["callback_data"] for row in shown["reply_markup"]["inline_keyboard"] for x in row]
    tg.presses(allow, sender={"id": 7})
    tg.presses(allow)
    await until(finished(c))
    assert fake_computer.commands == ["rm -rf build"]
    await until(lambda: any(m == "editMessageReplyMarkup" for m, _ in tg.calls))
    tg.presses(deny)  # pressed twice: too late
    await until(lambda: any(p.get("text") == "This was already answered." for m, p in tg.calls))

    tg.calls.clear()
    await say(api, c, shell("rm " + "x" * 3000))
    await until(pending)
    [shown] = await until(tg.sent)
    [[only]] = shown["reply_markup"]["inline_keyboard"]
    assert only["text"] == "Deny" and "too long" in shown["text"]  # nobody approves what they cannot read
    tg.presses(only["callback_data"])
    await until(finished(c, 2))
    assert len(fake_computer.commands) == 1


async def test_choosing_who_to_talk_to(api, llm, tg, until):
    _, a, _ = await make(api, llm)
    b = (await api.post("/api/bots", json={**a, "name": "Bo"})).json()
    await pair(api, tg, until)
    tg.says("@Bo hi there")
    [m] = await until(finished(runner.main_chat(b["id"])))
    assert "hi there" in text_of(m) and "@Bo" not in text_of(m)
    tg.says("and now?")
    await until(finished(runner.main_chat(b["id"]), 2))
    tg.says("/bots")
    menu = await until(lambda: next((p for p in tg.sent() if "reply_markup" in p), None))
    assert [row[0]["text"] for row in menu["reply_markup"]["inline_keyboard"]] == ["Ada", "✓ Bo"]
    tg.presses(f"b:{a['id']}")
    await until(lambda: telegram._bot()["id"] == a["id"])


async def test_replies_go_to_the_chat_they_answer(api, llm, tg, until):
    _, b, side = await make(api, llm)
    await pair(api, tg, until)
    telegram.remember(77, side["id"])
    tg.says("more on that", reply_to_message={"message_id": 77})
    await until(finished(side))
    assert "· more on that" in (await until(tg.sent))[0]["text"]


async def test_files_both_ways(api, llm, tg, fake_computer, until):
    _, b, _ = await make(api, llm)
    await pair(api, tg, until)
    tg.says(
        caption='CALL share_file {"path": "/workspace/uploads/cat.pdf"}',
        document={"file_id": "f", "file_name": "cat.pdf"},
    )
    await until(finished(runner.main_chat(b["id"])))
    assert fake_computer.files == {"/workspace/uploads/cat.pdf": b"data"}
    sent = await until(lambda: next((p for m, p in tg.calls if m == "sendDocument"), None))
    assert b"cat.pdf" in sent["raw"]
    tg.says(document={"file_id": "f", "file_size": 30_000_000})
    await until(lambda: any("20 MB" in p["text"] for p in tg.sent()))


async def test_routines_and_check_ins_arrive(api, llm, tg, until, monkeypatch):
    _, b, _ = await make(api, llm, checkins="quiet")
    await pair(api, tg, until)
    r = {"bot_id": b["id"], "title": "Brief", "prompt": "news", "cron": "0 9 * * *"}
    r = (await api.post("/api/routines", json=r)).json()
    scheduler.fire(db.get("routines", r["id"]))
    await until(lambda: any("· Brief" in p["text"] for p in tg.sent()))
    await say(api, runner.main_chat(b["id"]), "hi")
    await until(finished(runner.main_chat(b["id"])))
    count = len(tg.sent())
    monkeypatch.setattr("muse.prompts.CHECKIN", "Your deadline is tomorrow")
    initiative.start(b)
    await until(lambda: len(tg.sent()) > count)
    assert "deadline" in tg.sent()[-1]["text"]


async def test_trouble_with_telegram(api, llm, tg, until):
    _, b, _ = await make(api, llm)
    await pair(api, tg, until)
    tg.refuse["sendMessage"] = {"error_code": 400, "description": "can't parse entities"}
    tg.says("one")
    await until(lambda: len(tg.sent()) == 2)
    assert "parse_mode" not in tg.sent()[1]  # sent again without the markup
    tg.refuse["sendMessage"] = {"error_code": 429, "description": "slow", "parameters": {"retry_after": 0.1}}
    tg.says("two")
    await until(lambda: len(tg.sent()) == 4)
    assert (await api.delete("/api/telegram")).status_code == 200
    assert telegram.public() == {"status": "off"} and TOKEN not in str(db.query("SELECT * FROM settings"))


def test_markup():
    text = "# Title\n- **a** & `x<y` [l](https://a.test/?a=1&b=2)\n```py\nif a < b: **no**\n```\n[bad](javascript:x)"
    assert telegram.markup(text) == (
        "<b>Title</b>\n• <b>a</b> &amp; <code>x&lt;y</code> "
        '<a href="https://a.test/?a=1&amp;b=2">l</a>\n<pre>if a &lt; b: **no**</pre>\n[bad](javascript:x)'
    )
    long = telegram.chunks("word " * 200 + "\n\n" + "x" * 9000)
    assert all(len(c) <= telegram.CHUNK for c in long) and "".join(long).count("x") == 9000
