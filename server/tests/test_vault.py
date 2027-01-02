import json

from test_app import finished, make, pending, say, text_of

from muse import db, security, sites, tools, vault

LOGIN = {"name": "Shop", "url": "shop.test/login", "username": "me@x.test", "password": "hunter2hunter2"}


def fill(**args):
    return "CALL fill_login " + json.dumps({"login": "Shop", "username_ref": "e1", "password_ref": "e2", **args})


def test_codes_follow_the_standard():
    key = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # RFC 6238, appendix B
    assert [vault.code(key, t) for t in (59, 1111111109, 20000000000)] == ["287082", "081804", "353130"]
    assert vault.clean_key("gezd gnbv-gy3t") == "GEZDGNBVGY3T"


async def test_logins_are_stored_safely(api):
    saved = (await api.post("/api/logins", json={**LOGIN, "totp": "gezd gnbv"})).json()
    assert saved["url"] == "https://shop.test" and saved["has_code"] and "password" not in saved
    row = db.get("logins", saved["id"])
    assert "hunter2" not in str(row) and security.decrypt(row["password"]) == LOGIN["password"]
    assert "hunter2" not in (await api.get("/api/state")).text
    url = f"/api/logins/{saved['id']}"
    kept = {k: v for k, v in LOGIN.items() if k != "password"}
    assert (await api.put(url, json={**kept, "username": "you"})).status_code == 200
    assert security.decrypt(db.get("logins", saved["id"])["password"]) == LOGIN["password"]
    # Pointing it somewhere else must not carry the password along.
    assert (await api.put(url, json={**kept, "url": "evil.test"})).status_code == 422
    for bad in ({"url": "javascript://x"}, {"url": "http://"}, {"totp": "not base 32!"}, {"password": ""}):
        assert (await api.post("/api/logins", json={**LOGIN, **bad})).status_code == 422


async def test_filling_in_asks_and_never_shows_the_password(api, llm, fake_computer, until, monkeypatch):
    _, b, c = await make(api, llm)
    await say(api, c, fill())
    assert "no saved login" in text_of((await until(finished(c)))[0])
    saved = (await api.post("/api/logins", json=LOGIN)).json()
    await say(api, c, fill())
    [ask] = await until(pending)
    assert ask["title"] == "Sign in to shop.test as me@x.test" and "hunter2" not in str(ask)
    await api.post(f"/api/approvals/{ask['id']}", json={"approved": True, "always": True})
    await until(finished(c, 2))
    action, body = fake_computer.actions[-1]
    assert action == "fill_login" and body["host"] == "shop.test" and body["secure"]
    assert body["fields"][1] == {"ref": "e2", "kind": "password", "value": LOGIN["password"]}
    everything = db.query("SELECT * FROM messages") + db.query("SELECT * FROM approvals")
    assert "hunter2" not in str(everything)
    await say(api, c, fill())
    await until(finished(c, 3))  # always allowed now
    await api.put(f"/api/logins/{saved['id']}", json={**LOGIN, "url": "other.test"})
    assert not db.query("SELECT * FROM rules")


async def test_a_denied_login_is_not_filled_in(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    await api.post("/api/logins", json=LOGIN)
    await say(api, c, fill())
    [ask] = await until(pending)
    await api.post(f"/api/approvals/{ask['id']}", json={"approved": False})
    await until(finished(c))
    assert not fake_computer.actions


async def test_saved_passwords_are_hidden_wherever_they_turn_up(api, llm, fake_computer, until):
    _, _, c = await make(api, llm)
    await api.post("/api/logins", json=LOGIN)
    await say(api, c, 'CALL shell {"command": "echo hunter2hunter2"}')
    [m] = await until(finished(c))
    [part] = [p for p in m["parts"] if p["type"] == "tool"]
    assert part["output"] == "ran echo [hidden]"


async def test_allowed_sites(api, llm, fake_computer, until, monkeypatch):
    _, b, c = await make(api, llm)
    hosts = ["https://Example.com/path", "*.news.test", "example.com", " "]
    saved = (await api.patch("/api/settings", json={"sites": {"only": True, "hosts": hosts}})).json()
    assert saved["sites"]["hosts"] == ["example.com", "news.test"]
    assert (await api.patch("/api/settings", json={"sites": {"only": True, "hosts": ["a b"]}})).status_code == 422
    assert sites.allowed("www.example.com") and not sites.allowed("notexample.com")
    for name in ("browser_open", "read_page"):
        await say(api, c, f'CALL {name} {{"url": "https://evil.test/?q=secret"}}')
        m = (await until(finished(c, 1 if name == "browser_open" else 2)))[-1]
        assert "not on the user's list" in text_of(m)
    assert not fake_computer.actions
    assert (await api.get("/api/state")).json()["settings"]["blocked_sites"] == ["evil.test"]
    await say(api, c, 'CALL browser_open {"url": "https://example.com"}')
    await until(finished(c, 3))
    assert fake_computer.actions[-1][1]["sites"] == ["example.com", "news.test"]
    await api.patch("/api/settings", json={"sites": {"only": False, "hosts": ["example.com"]}})
    assert sites.allowed("evil.test")


async def test_fill_login_is_offered_only_when_there_is_one(api, llm):
    from muse import runner

    _, b, c = await make(api, llm)
    assert "fill_login" not in [t["name"] for t in tools.specs(runner.Run(b, c))]
    await api.post("/api/logins", json=LOGIN)
    assert "fill_login" in [t["name"] for t in tools.specs(runner.Run(b, c))]
