import asyncio
import json
import time

import pytest

from muse import computer, db, main, runner, scheduler, tools


async def make(api, llm, kind="openai", **bot):
    base = llm if kind == "anthropic" else f"{llm}/v1"
    p = (await api.post("/api/providers", json={"kind": kind, "base_url": base, "api_key": "sk-secret"})).json()
    body = {"name": "Ada", "engine": "api", "provider_id": p["id"], "model": "mock-1", **bot}
    b = (await api.post("/api/bots", json=body)).json()
    c = (await api.post("/api/conversations", json={"bot_ids": [b["id"]]})).json()
    return p, b, c


async def say(api, c, text):
    response = await api.post(f"/api/conversations/{c['id']}/messages", json={"text": text})
    assert response.status_code == 200


def finished(c, count=1):
    def check():
        rows = db.query("SELECT * FROM messages WHERE conversation_id = ? AND role = 'bot' ORDER BY created", c["id"])
        done = [m for m in rows if m["status"] != "running"]
        return done if len(done) >= count and len(done) == len(rows) else None

    return check


def pending():
    return db.query("SELECT * FROM approvals WHERE status = 'pending'")


def shell(command):
    return "CALL shell " + json.dumps({"command": command})


def text_of(message):
    return "".join(p["text"] for p in message["parts"] if p["type"] in ("text", "error"))


async def test_auth(api):
    api.cookies.clear()
    assert (await api.get("/api/state")).status_code == 401
    assert (await api.post("/api/auth/setup", json={"password": "another one"})).status_code == 409
    assert (await api.post("/api/auth/login", json={"password": "nope"})).status_code == 401
    assert (await api.post("/api/auth/login", json={"password": "correct horse"})).status_code == 200
    assert (await api.get("/api/state")).status_code == 200
    assert (await api.post("/api/bots", json={"name": "x"}, headers={"X-Muse": ""})).status_code == 403
    for _ in range(10):
        await api.post("/api/auth/login", json={"password": "nope"})
    assert (await api.post("/api/auth/login", json={"password": "correct horse"})).status_code == 429


async def test_keys_are_encrypted_and_never_returned(api, llm):
    p, _, _ = await make(api, llm)
    assert "sk-secret" not in (await api.get("/api/state")).text
    assert "sk-secret" not in db.get("providers", p["id"])["api_key"]
    assert (await api.get(f"/api/providers/{p['id']}/models")).json() == ["mock-1"]


@pytest.mark.parametrize("kind", ["openai", "anthropic"])
async def test_safe_tool_runs_without_asking(api, llm, fake_computer, until, kind):
    _, _, c = await make(api, llm, kind)
    await say(api, c, shell("ls -la"))
    [m] = await until(finished(c))
    assert m["status"] == "done", m
    assert fake_computer.commands == ["ls -la"]
    assert "result: ran ls -la" in text_of(m)
    assert m["usage"].items() >= {"input": 20, "output": 10}.items()
    # A second turn replays the first, including its tool call.
    await say(api, c, "thanks")
    messages = await until(finished(c, 2))
    assert "echo:" in text_of(messages[1])


async def test_approval_once_always_and_deny(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    await say(api, c, shell("rm x"))
    [a] = await until(pending)
    assert a["detail"]["command"] == "rm x" and fake_computer.commands == []
    assert (await api.post(f"/api/approvals/{a['id']}", json={"approved": False, "note": "keep it"})).status_code == 200
    [m] = await until(finished(c))
    assert "keep it" in text_of(m) and fake_computer.commands == []
    assert (await api.post(f"/api/approvals/{a['id']}", json={"approved": True})).status_code == 409

    await say(api, c, shell("rm x"))
    [a] = await until(pending)
    await api.post(f"/api/approvals/{a['id']}", json={"approved": True, "always": True})
    await until(finished(c, 2))
    await say(api, c, shell("rm x"))
    await until(finished(c, 3))
    assert fake_computer.commands == ["rm x", "rm x"]
    await say(api, c, shell("rm y"))  # the rule covers that exact command only
    assert await until(pending)


async def test_full_autonomy_still_cannot_type_secrets(api, llm, fake_computer, until):
    fake_computer.element = {**fake_computer.element, "secret": True}
    _, _, c = await make(api, llm, autonomy="full")
    await say(api, c, 'CALL browser_type {"ref": "e1", "text": "hunter2"}')
    [m] = await until(finished(c))
    assert "request_takeover" in text_of(m) and fake_computer.actions == []


async def test_page_changing_during_approval_is_caught(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    await say(api, c, 'CALL browser_click {"ref": "e1"}')
    [a] = await until(pending)
    assert a["title"] == 'Click "Place order" on shop.test'
    fake_computer.element = {**fake_computer.element, "label": "Send all money"}
    await api.post(f"/api/approvals/{a['id']}", json={"approved": True})
    [m] = await until(finished(c))
    assert "page changed" in text_of(m) and fake_computer.actions == []


async def test_auto_review_escalates_when_unclear(api, llm, fake_computer, until):
    _, _, c = await make(api, llm, autonomy="auto")
    await say(api, c, shell("rm x"))  # the mock never answers with a verdict
    [a] = await until(pending)
    assert a["reason"]


async def test_status_and_time_are_reported(api, llm, fake_computer, until, monkeypatch):
    _, _, c = await make(api, llm)
    shown, changed = [], runner.Run.changed
    monkeypatch.setattr(runner.Run, "changed", lambda run: (shown.append(run.activity), changed(run)))
    await say(api, c, shell("rm x"))
    [approval] = await until(pending)
    url = f"/api/conversations/{c['id']}/messages"
    assert (await api.get(url)).json()[-1]["activity"]
    await asyncio.sleep(1.1)
    await api.post(f"/api/approvals/{approval['id']}", json={"approved": True})
    await until(finished(c))
    message = (await api.get(url)).json()[-1]
    assert "activity" not in message and message["usage"]["seconds"] >= 1
    tool = next(p for p in message["parts"] if p["type"] == "tool")
    assert tool["seconds"] < 1 and "waited" not in tool  # waiting for the user is not the tool's time
    assert {"Thinking", "Writing"} <= set(shown)


async def test_stop_expires_approvals(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    await say(api, c, shell("rm x"))
    await until(pending)
    await api.post(f"/api/conversations/{c['id']}/stop")
    [m] = await until(finished(c))
    assert m["status"] == "stopped" and m["parts"][0]["status"] == "stopped" and not pending()
    await say(api, c, "hello again")
    assert len(await until(finished(c, 2))) == 2


async def test_message_during_a_run_is_absorbed(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    await say(api, c, shell("rm x"))
    [a] = await until(pending)
    await say(api, c, "also this")
    await api.post(f"/api/approvals/{a['id']}", json={"approved": True})
    messages = await until(finished(c, 2))
    assert len(messages) == 2 and "also this" in text_of(messages[1])


async def test_group_routing_and_handoff(api, llm, until):
    p, ada, _ = await make(api, llm)
    body = {"name": "Max", "engine": "api", "provider_id": p["id"], "model": "mock-1"}
    maxb = (await api.post("/api/bots", json=body)).json()
    g = (await api.post("/api/conversations", json={"bot_ids": [ada["id"], maxb["id"]]})).json()
    await say(api, g, "@Max hello")
    [m] = await until(finished(g))
    assert m["bot_id"] == maxb["id"]
    # The mock echoes the mention back, so the two hand off to each other until the hop limit.
    await say(api, g, "tell @Ada and @Max")
    await until(lambda: g["id"] not in runner._workers)
    count = len(finished(g)())
    assert 3 <= count <= 3 + runner.MAX_HOPS


async def test_delegate_runs_subagents(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    await say(api, c, 'CALL delegate {"tasks": ["alpha", "beta"]}')
    [m] = await until(finished(c))
    assert "echo: alpha" in m["parts"][0]["output"] and "echo: beta" in m["parts"][0]["output"]
    assert [(h["task"], h["status"]) for h in m["parts"][0]["helpers"]] == [("alpha", "done"), ("beta", "done")]


async def test_each_subagent_shows_its_own_state(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    tasks = [f'CALL shell {{"command": "rm {x}"}}' for x in "ab"]
    await say(api, c, f"CALL delegate {json.dumps({'tasks': tasks})}")

    def both():
        rows = [r for r in db.query("SELECT * FROM approvals WHERE status = 'pending'")]
        return rows if len(rows) == 2 else None

    asked = await until(both)

    def card():
        return next(r for r in runner.runs_by_token.values() if not r.parent).parts[0]

    assert card()["status"] == "waiting"
    assert {h["approval"] for h in card()["helpers"]} == {a["id"] for a in asked}
    runner.resolve(asked[0]["id"], True)
    await until(lambda: [h for h in card()["helpers"] if h["status"] == "done"])
    assert card()["status"] == "waiting"  # the other one still is
    runner.resolve(asked[1]["id"], True)
    [m] = await until(finished(c))
    part = m["parts"][0]
    assert part["status"] == "done" and part["seconds"] >= 0
    assert [(h["status"], h["steps"], h["tool"]["name"]) for h in part["helpers"]] == [("done", 1, "shell")] * 2


async def test_memory_reaches_the_next_prompt(api, llm, until):
    import mock_llm

    _, b, c = await make(api, llm)
    await say(api, c, 'CALL remember {"fact": "Likes tea"}')
    await until(finished(c))
    assert (await api.get(f"/api/bots/{b['id']}/memories")).json()[0]["content"] == "Likes tea"
    await say(api, c, "hi")
    await until(finished(c, 2))
    assert "Likes tea" in mock_llm.requests[-1]["messages"][0]["content"]


async def test_routines(api, llm, until):
    _, b, _ = await make(api, llm)
    bad = {"bot_id": b["id"], "title": "t", "prompt": "check", "cron": "nope"}
    assert (await api.post("/api/routines", json=bad)).status_code == 422
    r = (await api.post("/api/routines", json={**bad, "cron": "0 9 * * *", "webhook": True})).json()
    scheduler.tick(r["next_run"] + 86400 * 3)
    r = db.get("routines", r["id"])
    assert r["next_run"] > time.time() and r["conversation_id"]
    [m] = await until(finished({"id": r["conversation_id"]}))
    assert "check" in text_of(m)
    api.cookies.clear()
    assert (await api.post(f"/api/hooks/{r['hook_token']}", content="ping")).status_code == 200
    assert (await api.post("/api/hooks/wrong", content="ping")).status_code == 404
    await until(finished({"id": r["conversation_id"]}, 2))


async def test_mcp_endpoint_shares_the_gate(api, llm, fake_computer, until):
    _, b, c = await make(api, llm)
    run = runner.Run(b, c)
    run.open_message()
    runner.runs_by_token[run.token] = run
    auth = {"Authorization": f"Bearer {run.token}"}

    async def rpc(method, params=None, headers=auth):
        body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
        return await api.post("/mcp", json=body, headers=headers)

    assert (await rpc("tools/list", headers={"Authorization": "Bearer nope"})).status_code == 401
    assert (await rpc("tools/list", headers={})).status_code == 401
    assert (await rpc("initialize", {"protocolVersion": "2025-06-18"})).json()["result"][
        "protocolVersion"
    ] == "2025-06-18"
    assert (await rpc("server/discover")).json()["error"]["code"] == -32601
    names = [t["name"] for t in (await rpc("tools/list")).json()["result"]["tools"]]
    assert {"shell", "browser_click", "delegate"} <= set(names)
    import asyncio

    task = asyncio.create_task(rpc("tools/call", {"name": "shell", "arguments": {"command": "rm x"}}))
    [a] = await until(pending)
    assert fake_computer.commands == []
    runner.resolve(a["id"], True)
    reply = json.loads((await task).text.split("data: ")[1])
    assert reply["result"]["content"][0]["text"] == "ran rm x"
    runner.runs_by_token.clear()
    run.close_message("done")


async def test_files_cannot_leave_the_workspace_or_run_as_html(api, monkeypatch):
    async def read(path):
        return b"<script>alert(1)</script>"

    monkeypatch.setattr(computer, "read_file", read)
    assert (await api.get("/api/files/content", params={"path": "../etc/passwd"})).status_code == 422
    page = await api.get("/api/files/content", params={"path": "/workspace/a.html"})
    assert page.headers["content-type"].startswith("text/plain")


async def test_abandoned_control_is_released(api, monkeypatch, until):
    monkeypatch.setattr(runner.Control, "GRACE", 0.05)
    with runner.control.viewer():
        await api.post("/api/computer/control", json={"held": True})
        with runner.control.viewer():
            pass
        import asyncio

        await asyncio.sleep(0.1)
        assert runner.control.held  # someone is still watching
    await until(lambda: not runner.control.held)


async def test_static_does_not_escape(api, tmp_path, monkeypatch):
    out = tmp_path / "out"
    out.mkdir()
    (out / "index.html").write_text("home")
    (tmp_path / "secret").write_text("no")
    monkeypatch.setattr(main.config, "STATIC_DIR", out)
    assert (await api.get("/%2e%2e/secret")).text == "home"


async def test_use_skill_is_offered_only_when_there_is_one(api):
    class Run:
        depth = 0
        checkin = False

    def offered():
        return "use_skill" in [t["name"] for t in tools.specs(Run)]

    assert not offered()
    db.insert("skills", name="report", description="d", body="b")
    assert offered()
