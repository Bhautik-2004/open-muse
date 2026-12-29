"""Main chats, first meetings, check-ins, goals, ideas and shared memories."""

import asyncio
import json
import sqlite3
import time

from test_app import finished, make, say, text_of

from muse import computer, db, initiative, prompts, providers, runner


async def meet(api, llm, until, **bot):
    p, b, _ = await make(api, llm, **bot)
    chat = (await api.post(f"/api/bots/{b['id']}/chat")).json()
    await until(finished(chat))
    return p, b, chat


def instruct(monkeypatch, text):
    """The mock model obeys the last line it is sent, so this scripts what a check-in does."""
    monkeypatch.setattr(prompts, "CHECKIN", "{time}{bar}{silent}{chat}\n" + text.replace("{", "{{").replace("}", "}}"))


async def check_in(api, bot, until):
    before = time.time()
    assert (await api.post(f"/api/bots/{bot['id']}/check-in")).status_code == 200
    return await until(lambda: (b := db.get("bots", bot["id"]))["last_checkin"] and b["last_checkin"] > before and b)


def bot_messages(chat):
    return db.query("SELECT * FROM messages WHERE conversation_id = ? AND role = 'bot' ORDER BY created", chat["id"])


async def test_first_meeting_happens_once(api, llm, until):
    _, b, chat = await meet(api, llm, until)
    assert chat["main"] is True
    again = (await api.post(f"/api/bots/{b['id']}/chat")).json()
    assert again["id"] == chat["id"]
    assert len(db.query("SELECT * FROM messages WHERE conversation_id = ?", chat["id"])) == 2


async def test_check_in_speaks_only_when_there_is_something(api, llm, until, monkeypatch):
    _, b, chat = await meet(api, llm, until)
    await say(api, chat, "hello")
    await until(finished(chat, 2))
    with monkeypatch.context() as quiet:
        quiet.setattr(prompts, "is_silent", lambda text: True)
        assert (await check_in(api, b, until))["checkin_note"] == "Nothing worth a message"
    assert len(bot_messages(chat)) == 2
    instruct(monkeypatch, "your visa expires on Friday")
    assert (await check_in(api, b, until))["checkin_note"] == "Wrote to you"
    message = bot_messages(chat)[-1]
    assert prompts.unprompted(message) and "visa" in text_of(message)
    # The next reply knows about it, as a turn of its own.
    history = prompts.build_history(db.query("SELECT * FROM messages ORDER BY created"), db.get("bots", b["id"]), False)
    assert "on your own" in history[-2]["text"] and "visa" in history[-1]["text"]


def test_silence_is_recognized():
    assert all(map(prompts.is_silent, ["NOTHING_NEW", " **NOTHING_NEW**.\n", ""]))
    assert not any(
        map(prompts.is_silent, ["Your visa expires Friday", "OK", "NOTHING_NEW on the visa itself, but do call them."])
    )


async def test_check_in_cannot_act_even_with_full_autonomy(api, llm, fake_computer, until, monkeypatch):
    _, b, _ = await meet(api, llm, until, autonomy="full")
    for call in ('CALL shell {"command": "rm x"}', 'CALL delegate {"tasks": ["x"]}'):
        instruct(monkeypatch, call)
        await check_in(api, b, until)
        assert fake_computer.commands == []
        assert not db.query("SELECT * FROM approvals")


async def test_message_from_the_user_replaces_a_check_in(api, llm, until, monkeypatch):
    _, b, chat = await meet(api, llm, until)
    stream = providers.stream

    async def slow(provider, model, system, history, *args, **kwargs):
        if "This is a check-in" in history[0]["text"]:
            await asyncio.sleep(60)
        return await stream(provider, model, system, history, *args, **kwargs)

    monkeypatch.setattr(providers, "stream", slow)
    assert (await api.post(f"/api/bots/{b['id']}/check-in")).status_code == 200
    assert (await api.post(f"/api/bots/{b['id']}/check-in")).status_code == 409
    await say(api, chat, "I am here")
    await until(finished(chat, 2))
    assert not any(map(prompts.unprompted, bot_messages(chat)))
    assert chat["id"] not in runner.checkins
    assert "you were talking" in db.get("bots", b["id"])["checkin_note"]


async def test_schedule_and_holding_back(api, llm, until, monkeypatch):
    _, b, chat = await meet(api, llm, until, checkins="quiet")
    assert b["next_checkin"] > time.time()
    assert "not talked" in initiative.hold(b)
    await say(api, chat, "hello")
    await until(finished(chat, 2))
    assert initiative.hold(b) == ""
    for _ in range(2):
        parts = [{"type": "checkin"}, {"type": "text", "text": "psst"}]
        db.insert("messages", conversation_id=chat["id"], role="bot", bot_id=b["id"], parts=parts, status="done")
    assert "waiting for you" in initiative.hold(b)
    started = []
    monkeypatch.setattr(initiative, "hold", lambda bot: "")
    monkeypatch.setattr(initiative, "start", lambda bot: started.append(bot["id"]) or "")
    day = 1_800_000_000 // 86400 * 86400
    db.update("bots", b["id"], next_checkin=1)
    initiative.tick(day + 3 * 3600)  # the middle of the night: skipped, not queued up
    assert not started and db.get("bots", b["id"])["next_checkin"] > time.time()
    db.update("bots", b["id"], next_checkin=1)
    initiative.tick(day + 10 * 3600)
    assert started == [b["id"]]
    off = {k: b[k] for k in ("name", "engine", "provider_id", "model")}
    assert (await api.put(f"/api/bots/{b['id']}", json=off)).json()["next_checkin"] is None


async def test_goals_and_ideas(api, llm, until):
    _, b, chat = await meet(api, llm, until)
    steps = [{"step": "Book a court", "done": True}, {"step": "Find a coach", "done": False}]
    await say(api, chat, "CALL save_goal " + json.dumps({"title": "Learn tennis", "steps": steps}))
    await until(finished(chat, 2))
    [goal] = (await api.get("/api/state")).json()["goals"]
    assert goal["steps"] == steps
    system = prompts.system_prompt(b, chat, "/workspace/ada", 0)
    assert goal["id"] in system and "- [x] Book a court" in system

    await say(api, chat, 'CALL suggest {"title": "Compare three coaches", "why": "You wanted one by May."}')
    messages = await until(finished(chat, 3))
    assert any(p["type"] == "idea" for p in messages[-1]["parts"])
    [idea] = db.query("SELECT * FROM ideas")
    assert (await api.post(f"/api/ideas/{idea['id']}", json={"accept": True})).json()["id"] == chat["id"]
    assert (await api.post(f"/api/ideas/{idea['id']}", json={"accept": False})).status_code == 409
    messages = await until(finished(chat, 4))
    assert "Compare three coaches" in text_of(messages[-1])

    await api.patch(f"/api/goals/{goal['id']}", json={"status": "done"})
    assert "Learn tennis" not in prompts.system_prompt(b, chat, "/workspace/ada", 0)


async def test_facts_about_the_user_reach_every_bot(api, llm, until):
    p, ada, chat = await meet(api, llm, until)
    await say(api, chat, 'CALL remember {"fact": "Their name is Sam.", "about_user": true}')
    await until(finished(chat, 2))
    await say(api, chat, 'CALL remember {"fact": "Reports go in Notion."}')
    await until(finished(chat, 3))
    max_ = {"name": "Max", "engine": "api", "provider_id": p["id"], "model": "mock-1"}
    max_ = (await api.post("/api/bots", json=max_)).json()
    system = prompts.system_prompt(max_, chat, "/workspace/max", 0)
    assert "Sam" in system and "Notion" not in system
    await api.delete(f"/api/bots/{ada['id']}")
    assert [m["content"] for m in db.query("SELECT * FROM memories")] == ["Their name is Sam."]


async def test_long_main_chat_is_folded_into_a_recap(api, llm, until, monkeypatch):
    _, b, chat = await meet(api, llm, until)
    monkeypatch.setattr(runner, "RECAP_AT", 3000)
    monkeypatch.setattr(runner, "RECAP_KEEP", 500)
    for n in range(8):
        await say(api, chat, f"note {n} " + "x" * 600)
        await until(finished(chat, n + 2))
    row = db.get("conversations", chat["id"])
    assert row["recap"] and row["recap_until"]
    sent = (await _requests(llm))[-1]["messages"]
    assert "[Recap of the chat before this]" in str(sent) and "note 0 xx" not in str(sent[1:])
    assert "note 7" in str(sent[-1])


async def _requests(llm):
    import httpx

    async with httpx.AsyncClient() as client:
        return (await client.get(f"{llm}/requests")).json()


def test_database_from_0_1_0_is_upgraded(tmp_path):
    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.executescript("""
      CREATE TABLE bots (id TEXT PRIMARY KEY, name TEXT, slug TEXT UNIQUE, role TEXT, instructions TEXT, color TEXT,
        engine TEXT, provider_id TEXT, model TEXT, autonomy TEXT, vision INTEGER DEFAULT 1, created REAL);
      CREATE TABLE conversations (id TEXT PRIMARY KEY, kind TEXT, title TEXT, bot_ids TEXT, created REAL, updated REAL,
        read_at REAL DEFAULT 0);
      INSERT INTO bots (id, name) VALUES ('a', 'Ada');
      INSERT INTO conversations VALUES ('old', 'dm', 'Old', '["a"]', 1, 1, 0), ('new', 'dm', 'New', '["a"]', 2, 5, 0),
        ('other', 'dm', 'Other', '["b"]', 2, 2, 0), ('g', 'group', 'G', '["a", "b"]', 9, 9, 0);
    """)
    old.commit()
    old.close()
    db.connect(path)
    db.connect(path)  # and again, which changes nothing
    assert db.get("bots", "a")["checkins"] == "off"
    assert {c["id"] for c in db.query("SELECT * FROM conversations WHERE main = 1")} == {"new", "other"}


async def test_cli_engine_learns_what_it_wrote_in_a_check_in(api, llm, until, monkeypatch):
    calls = []

    async def engine_run(argv, env, prompt, slug):
        calls.append((argv, prompt))
        text = "your visa expires on Friday" if "This is a check-in" in prompt else "sure"
        session = f"s{len(calls)}"
        for event in (
            {"type": "thread.started", "thread_id": session},
            {"type": "item.completed", "item": {"type": "agent_message", "text": text}},
        ):
            yield {"line": json.dumps(event)}
        yield {"exit": 0, "stderr": ""}

    monkeypatch.setattr(computer, "engine_run", engine_run)
    _, b, chat = await meet(api, llm, until, engine="codex", provider_id=None, model="")
    assert (await check_in(api, b, until))["checkin_note"] == "Wrote to you"
    assert "resume" not in calls[1][0]  # a check-in is not part of the chat's own session
    await say(api, chat, "thanks, what do I need?")
    await until(finished(chat, 3))
    argv, prompt = calls[2]
    assert "resume" in argv and "s1" in argv
    assert "visa expires" in prompt and "wrote this on your own" in prompt


async def test_reactions_land_on_the_message_but_not_on_every_one(api, llm, until):
    _, b, chat = await meet(api, llm, until)

    def reactions():
        rows = db.query("SELECT * FROM messages WHERE role = 'user' ORDER BY created")
        return [[r["emoji"] for r in m["reactions"] or []] for m in rows]

    party = 'CALL react {"emoji": "\N{PARTY POPPER}"}'
    for n in range(3):
        await say(api, chat, party)
        await until(finished(chat, n + 2))
    assert reactions() == [["\N{PARTY POPPER}"], ["\N{PARTY POPPER}"], []]
    await say(api, chat, "ok")
    await until(finished(chat, 5))
    await say(api, chat, 'CALL react {"emoji": "well done"}')
    await until(finished(chat, 6))
    assert reactions()[-1] == []
    # One that was missed goes on the message it belongs to.
    await say(api, chat, "I won a set today")
    await until(finished(chat, 7))
    await say(api, chat, 'You missed one. CALL react {"emoji": "\N{TROPHY}", "quote": "won a  SET"}')
    await until(finished(chat, 8))
    assert reactions()[-2:] == [["\N{TROPHY}"], []]
