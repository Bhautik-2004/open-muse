"""Signing in to connectors, against a real HTTP service that behaves like Notion or GitHub."""

import asyncio
import contextlib
import socket

import httpx
import pytest
import uvicorn
from mock_service import Service

from muse import config, connectors, db

ORIGIN = "http://localhost:3000"


@pytest.fixture
async def service(request):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    service = Service(f"http://127.0.0.1:{port}", registration=getattr(request, "param", True))
    server = uvicorn.Server(uvicorn.Config(service.app, port=port, log_level="warning"))
    server.install_signal_handlers = lambda: None
    task = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.01)
    yield service
    await connectors.stop_all()
    server.should_exit = True
    server.force_exit = True
    with contextlib.suppress(asyncio.CancelledError):
        await task


async def add(api, service, **extra):
    r = await api.post("/api/connectors", json={"name": "Notes", "kind": "http", "url": f"{service.url}/mcp", **extra})
    assert r.status_code == 200, r.text
    return r.json()


async def approve(url: str) -> str:
    """What the browser does: opens the service's page, which sends it back."""
    async with httpx.AsyncClient() as browser:
        return (await browser.get(url)).headers["location"]


async def sign_in(api, connector, **extra):
    r = await api.post(f"/api/connectors/{connector['id']}/sign-in", json={"origin": ORIGIN, **extra})
    assert r.status_code == 200, r.text
    back = await approve(r.json()["url"])
    return back, await api.post("/api/oauth/finish", json={"url": back})


async def state(api, id):
    await connectors.settle(id, 5)
    return connectors.public(db.get("connectors", id))


async def test_sign_in_use_and_delete(api, service):
    c = await add(api, service)
    assert c["status"] == "sign_in"
    back, done = await sign_in(api, c)
    assert back.startswith(f"{ORIGIN}/api/oauth/callback/")
    assert done.json() == {"name": "Notes"}
    assert (await state(api, c["id"]))["status"] == "connected"
    assert (await connectors.call(c["id"], "read_note", {}))[0] == "buy milk"

    # Nothing that grants access is readable on disk, or shown to the UI.
    token = next(iter(service.access))
    files = [p for p in config.DATA_DIR.rglob("*") if p.is_file()]
    assert any(p.name == "oauth.sqlite3" for p in files)
    assert not any(token.encode() in p.read_bytes() for p in files)

    assert (await api.delete(f"/api/connectors/{c['id']}")).status_code == 200
    assert service.revoked >= 1
    assert not db.query("SELECT * FROM connectors")


async def test_sign_in_survives_a_restart_and_renews_itself(api, service):
    service.lifetime = 1
    c = await add(api, service)
    await sign_in(api, c)
    await connectors.stop_all()
    await asyncio.sleep(1.1)
    await connectors.start_all()
    assert (await state(api, c["id"]))["status"] == "connected"
    assert service.renewals >= 1


async def test_ended_access_asks_for_a_new_sign_in(api, service):
    c = await add(api, service)
    await sign_in(api, c)
    await state(api, c["id"])
    service.access.clear()
    service.refresh.clear()
    with pytest.raises(connectors.ConnectorError, match="sign in again"):
        await connectors.call(c["id"], "read_note", {})
    assert (await state(api, c["id"]))["status"] == "sign_in"
    assert not connectors.tools()
    assert (await sign_in(api, c))[1].status_code == 200
    assert (await state(api, c["id"]))["status"] == "connected"


async def test_only_the_browser_that_started_can_finish(api, service):
    c = await add(api, service)
    url = (await api.post(f"/api/connectors/{c['id']}/sign-in", json={"origin": ORIGIN})).json()["url"]
    back = await approve(url)
    page = await api.get(back.removeprefix(ORIGIN), headers={"Cookie": ""})
    assert page.status_code == 200 and "code=" not in page.text
    first = dict(api.cookies)
    api.cookies.clear()
    assert (await api.post("/api/oauth/finish", json={"url": back})).status_code == 401
    await api.post("/api/auth/login", json={"password": "correct horse"})
    assert (await api.post("/api/oauth/finish", json={"url": back})).status_code == 422
    assert not service.access
    api.cookies.clear()
    api.cookies.update(first)
    assert (await api.post("/api/oauth/finish", json={"url": back})).status_code == 200


async def test_declining_and_bad_addresses(api, service):
    c = await add(api, service)
    service.decline = True
    _, done = await sign_in(api, c)
    assert done.status_code == 422 and "declined" in done.json()["detail"]
    for origin in ("http://192.168.1.5:8000", "javascript:alert(1)", "http://localhost{x}"):
        r = await api.post(f"/api/connectors/{c['id']}/sign-in", json={"origin": origin})
        assert r.status_code == 422, origin


@pytest.mark.parametrize("service", [False], indirect=True)
async def test_a_service_that_needs_a_registered_app(api, service):
    c = await add(api, service, oauth=True)
    assert c["status"] == "sign_in" and not c["config"]["client"]
    r = await api.post(f"/api/connectors/{c['id']}/sign-in", json={"origin": ORIGIN})
    setup = r.json()["setup"]
    assert setup["issuer"] == service.url
    client = {"issuer": setup["issuer"], "client_id": "mine", "client_secret": "s3cret"}
    back, done = await sign_in(api, c, client=client)
    assert back.split("?")[0] == setup["redirect_uri"]
    assert done.status_code == 200
    assert service.seen[-1]["client_id"] == "mine" and service.seen[-1]["client_secret"] == "s3cret"
    shown = await state(api, c["id"])
    assert shown["status"] == "connected" and shown["config"]["client"]
    assert "s3cret" not in str(shown)


async def test_a_key_in_the_headers_is_used_instead(api, service):
    service.access["mykey"] = 9e12
    c = await add(api, service, secrets={"Authorization": "Bearer mykey"})
    assert c["status"] == "connected"
