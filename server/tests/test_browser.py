"""The computer's browser service against a real Chrome. Skipped where there is none, such as in CI."""

import http.server
import importlib
import json
import sys
import threading
from pathlib import Path

import httpx
import pytest

pytest.importorskip("playwright")
from playwright.async_api import Error as PlaywrightError  # noqa: E402

COMPUTER = Path(__file__).parents[2] / "computer"

LOGIN = """<title>Sign in</title><form onsubmit="return false"><label>Email <input id=u name=email></label>
<label>Password <input id=p type=password></label><label>Code <input id=c name=totp autocomplete=one-time-code></label>
<button id=show type=button onclick="p.type='text'">Show password</button><button id=go>Sign in</button></form>"""
WORK = """<title>Report</title><a href=/login id=away>Sign in</a><label>Month <select id=m><option>Jan
<option>Feb</select></label><label>Name <input id=n></label><label>PIN <input id=s type=password></label>
<label><input id=k type=checkbox> Totals</label><button id=x><b id=deep>Export</b></button>"""
LOADS = '<title>Loads</title><img src="http://cdn.test:PORT/a.png"><script>fetch("http://ok.test:PORT/b")</script>'


@pytest.fixture(scope="module")
def site():
    asked = []

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            host, path = self.headers["Host"].split(":")[0], self.path.split("?")[0]
            asked.append(host + path)
            if path == "/forward":
                self.send_response(302)
                self.send_header("Location", f"http://evil.test:{self.server.server_port}/landed")
                return self.end_headers()
            pages = {"/login": LOGIN, "/work": WORK, "/loads": LOADS}
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(pages.get(path, "ok").replace("PORT", str(self.server.server_port)).encode())

        def log_message(self, *_):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_port, asked
    server.shutdown()


@pytest.fixture
async def daemon(monkeypatch, tmp_path, site):
    for name, value in {
        "MUSE_LOCAL": "1", "COMPUTER_TOKEN": "t", "MUSE_WORKSPACE": str(tmp_path), "MUSE_LOCAL_STATE": str(tmp_path),
    }.items():  # fmt: skip
        monkeypatch.setenv(name, value)
    monkeypatch.syspath_prepend(str(COMPUTER))
    for name in ("daemon", "host_local"):
        sys.modules.pop(name, None)
    module = importlib.import_module("daemon")
    opened = []

    async def open_browser(playwright, on_lost):
        try:
            browser = await playwright.chromium.launch(
                channel="chrome", args=["--host-resolver-rules=MAP *.test 127.0.0.1", "--no-proxy-server"]
            )
        except PlaywrightError:
            pytest.skip("Chrome is not installed")
        opened.append(browser)
        return await browser.new_context()

    monkeypatch.setattr(module.host, "open_browser", open_browser)
    transport = httpx.ASGITransport(app=module.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://c", headers={"Authorization": "Bearer t"}) as c:

        async def act(action, expect=200, **body):
            response = await c.post(f"/browser/ada/{action}", json=body)
            assert response.status_code == expect, response.text
            return response.json() if expect == 200 else response.json()["detail"]

        act.client, act.module, act.url = c, module, lambda host, path: f"http://{host}:{site[0]}{path}"
        yield act
    for browser in opened:
        await browser.close()
    if module.browser.playwright:
        await module.browser.playwright.stop()


def ref(page, label):
    return next(line.split("]")[0][1:] for line in page["text"].split("\n") if f'"{label}"' in line)


async def test_filling_in_a_login(daemon):
    page = await daemon("open", url=daemon.url("www.shop.test", "/login"))
    user, password, code = (ref(page, n) for n in ("Email", "Password", "Code"))
    fields = [
        {"ref": user, "kind": "username", "value": "me@x.test"},
        {"ref": password, "kind": "password", "value": "hunter2"},
        {"ref": code, "kind": "code", "value": "123456"},
    ]
    for host in ("evil.test", "hop.test", "www.shop.test.evil.test"):
        assert "but the login is for" in await daemon("fill_login", 422, fields=fields, host=host, secure=False)
    assert "not encrypted" in await daemon("fill_login", 422, fields=fields, host="shop.test", secure=True)
    wrong = [{"ref": user, "kind": "password", "value": "hunter2"}]
    assert "not a password field" in await daemon("fill_login", 422, fields=wrong, host="shop.test", secure=False)
    assert "(empty)" in (await daemon("snapshot"))["text"]

    page = await daemon("fill_login", fields=fields, host="shop.test", secure=False)
    real = daemon.module.browser.pages["ada"]
    assert await real.evaluate("[u.value, p.value, c.value]") == ["me@x.test", "hunter2", "123456"]
    page = await daemon("click", ref=ref(page, "Show password"))
    assert await real.evaluate("p.type") == "text"
    assert "hunter2" not in json.dumps(page) and "123456" not in json.dumps(page) and "me@x.test" in page["text"]
    assert await real.evaluate("getComputedStyle(p).webkitTextSecurity") == "disc"
    seen = (await daemon.client.post("/browser/ada/describe", json={"ref": ref(page, "Password")})).json()
    assert seen["element"]["secret"]


async def test_only_listed_sites(daemon, site):
    asked = site[1]
    asked.clear()
    page = await daemon("open", url=daemon.url("ok.test", "/loads"), sites=["ok.test"])
    assert page["title"] == "Loads" and page["blocked"] == ["cdn.test"]
    assert "ok.test/b" in asked and not any(a.startswith("cdn.test") for a in asked)
    refused = await daemon("open", 422, url=daemon.url("evil.test", "/"), sites=["ok.test"])
    assert "evil.test is not on the list" in refused and not any(a.startswith("evil.test") for a in asked)
    refused = await daemon("open", 422, url=daemon.url("ok.test", "/forward"), sites=["ok.test"])
    assert "evil.test" in refused and daemon.module.browser.pages["ada"].url == "about:blank"
    assert (await daemon("snapshot", sites=["ok.test"]))["blocked"] == ["evil.test"]
    page = await daemon("open", url=daemon.url("evil.test", "/"))
    assert page["text"] == "ok"  # the list was switched off


async def test_recording(daemon):
    await daemon("open", url=daemon.url("a.test", "/work") + "?token=abc")
    page = daemon.module.browser.pages["ada"]
    assert (await daemon.client.post("/record/stop")).status_code == 409
    await daemon.client.post("/record/start", json={"bot": "ada"})
    await page.select_option("#m", "Feb")  # not by hand, so it does not count
    await page.click("#n")
    await page.keyboard.type("Sales")
    await page.keyboard.press("Enter")
    await page.click("#s")
    await page.keyboard.type("1234")
    await page.click("text=Totals")
    await page.click("#deep")
    await page.click("#away")
    await page.wait_for_url("**/login")
    await page.click("#u")
    await page.keyboard.type("me")
    await page.click("#go")
    steps = (await daemon.client.post("/record/stop")).json()
    base = daemon.url("a.test", "")
    assert steps == [
        f"Open {base}/work", 'Type "Sales" in "Name"', "Press Enter", 'Fill in "PIN" (secret, not recorded)',
        'Click "Totals" (now on)', 'Click "Export"', 'Click "Sign in"', f"Open {base}/login", 'Type "me" in "Email"',
        'Click "Sign in"',
    ]  # fmt: skip
    await page.click("#show")
    await daemon.client.post("/record/start", json={"bot": "ada"})
    await page.click("#show")
    assert (await daemon.client.post("/record/stop")).json() == [f"Open {base}/login", 'Click "Show password"']
