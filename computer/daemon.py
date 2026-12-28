"""The bots' computer, as an HTTP service.

Runs as root only so it can drop to one of two unprivileged users:
  agent   everything a bot does: shell, files, desktop, browser
  engine  the CLI engines and their sign-ins, unreadable to `agent`
Every request needs the shared token, because processes inside this container can reach the port.

With MUSE_LOCAL=1 it runs directly on the user's machine instead: same API, no sandbox. What differs between the two
lives in host_container.py and host_local.py.
"""

import asyncio
import base64
import contextlib
import hmac
import json
import os
import re
import tempfile
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response, StreamingResponse
from playwright.async_api import Error as PlaywrightError
from playwright.async_api import async_playwright

if os.environ.get("MUSE_LOCAL"):
    import host_local as host
else:
    import host_container as host

TOKEN = os.environ.pop("COMPUTER_TOKEN")
HERE = Path(__file__).parent
PAGE_JS = (HERE / "page.js").read_text(encoding="utf-8").split("\n", 1)[1]
DESCRIBE_JS = (HERE / "describe.js").read_text(encoding="utf-8").split("\n", 1)[1]
OUTPUT_LIMIT = 30_000
FILE_LIMIT = 100 * 1024 * 1024

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def authorized(headers) -> bool:
    return hmac.compare_digest(headers.get("authorization", "").encode(), f"Bearer {TOKEN}".encode())


@app.middleware("http")
async def auth(request: Request, call_next):
    if not authorized(request.headers):
        return JSONResponse({"detail": "unauthorized"}, 401)
    return await call_next(request)


@app.exception_handler(PlaywrightError)
async def browser_error(_, exc):
    return JSONResponse({"detail": str(exc).split("\nCall log:")[0][:1000]}, 422)


# --- processes -------------------------------------------------------------


def clip(text: str) -> str:
    if len(text) <= OUTPUT_LIMIT:
        return text
    half = OUTPUT_LIMIT // 2
    return f"{text[:half]}\n\n[... {len(text) - OUTPUT_LIMIT} characters omitted ...]\n\n{text[-half:]}"


@app.post("/exec")
async def exec_command(request: Request):
    body = await request.json()
    user = "engine" if body.get("user") == "engine" else "agent"
    cwd = body.get("cwd") or host.WORKSPACE
    timeout = min(float(body.get("timeout") or 120), 3600)
    if user == "agent":  # a bot's folder appears the first time it is used
        await host.make_dir("agent", cwd)
    # A file rather than a pipe, so a background child holding stdout open cannot hang the call.
    with tempfile.TemporaryFile() as out:
        try:
            proc = await host.start(
                user, [host.BASH, "-c", body["command"]], cwd=cwd,
                stdin=asyncio.subprocess.DEVNULL, stdout=out, stderr=asyncio.subprocess.STDOUT,
            )  # fmt: skip
        except OSError as e:
            raise HTTPException(422, f"could not start: {e}") from None
        waiter = asyncio.create_task(proc.wait())
        deadline = asyncio.get_running_loop().time() + timeout
        timed_out = False
        while not waiter.done():
            await asyncio.wait([waiter], timeout=0.5)
            timed_out = not waiter.done() and asyncio.get_running_loop().time() > deadline
            if timed_out or (not waiter.done() and await request.is_disconnected()):
                host.kill(proc)
                await waiter
        out.seek(0)
        text = out.read(20_000_000).decode(errors="replace")
    return {"output": clip(text), "exit_code": proc.returncode, "timed_out": timed_out}


@app.post("/engine/run")
async def engine_run(request: Request):
    """Run a CLI engine and stream its output lines. Dropping the request kills it."""
    body = await request.json()
    cwd = f"{host.ENGINE_WORK}/{re.sub(r'[^a-z0-9-]', '', body['workdir'])}"
    await host.make_dir("engine", cwd)
    try:
        proc = await host.start(
            "engine", body["argv"], env=body.get("env"), cwd=cwd, limit=64 * 1024 * 1024,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )  # fmt: skip
    except OSError as e:
        raise HTTPException(422, str(e)) from None

    async def feed():
        with contextlib.suppress(BrokenPipeError, ConnectionResetError):
            proc.stdin.write(body.get("stdin", "").encode())
            await proc.stdin.drain()
        proc.stdin.close()

    async def lines():
        errors = bytearray()
        queue: asyncio.Queue = asyncio.Queue(maxsize=100)

        async def pump(stream, kind: str):
            try:
                while line := await stream.readline():
                    if kind == "err":
                        errors.extend(line)
                        del errors[:-8000]
                    await queue.put({kind: line.decode(errors="replace").rstrip("\r\n")})
            finally:
                if kind == "line":
                    await queue.put(None)

        tasks = [asyncio.create_task(c) for c in (feed(), pump(proc.stderr, "err"), pump(proc.stdout, "line"))]
        try:
            while True:
                try:
                    item = await asyncio.wait_for(queue.get(), 5)
                except TimeoutError:
                    yield b"\n"  # heartbeat, which also surfaces a dropped client
                    continue
                if item is None:
                    break
                yield json.dumps(item).encode() + b"\n"
            code = await proc.wait()
            await asyncio.wait(tasks, timeout=1)
            yield json.dumps({"exit": code, "stderr": errors.decode(errors="replace")}).encode() + b"\n"
        finally:
            host.kill(proc)
            for task in tasks:
                task.cancel()

    return StreamingResponse(lines(), media_type="application/x-ndjson")


LOGINS = {
    "claude": ["claude", "auth", "login"],
    "codex": ["codex", "login"],
    "opencode": ["opencode", "auth", "login"],
}
STATUS = {
    "claude": ["claude", "auth", "status"],
    "codex": ["codex", "login", "status"],
    "opencode": ["opencode", "auth", "list"],
}


@app.post("/engine/login/{engine}")
async def engine_login(engine: str):
    if engine not in LOGINS:
        raise HTTPException(404)
    try:
        await host.open_login(engine, LOGINS[engine])
    except OSError as e:
        raise HTTPException(422, str(e)) from None
    return {"ok": True}


@app.get("/engine/status")
async def engine_status():
    await host.make_dir("engine", host.ENGINE_WORK)

    async def check(engine: str):
        try:
            proc = await host.start(
                "engine", STATUS[engine], cwd=host.ENGINE_WORK,
                stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            )  # fmt: skip
        except OSError:
            return engine, "missing"
        try:
            out, _ = await asyncio.wait_for(proc.communicate(), 20)
        except TimeoutError:
            host.kill(proc)
            return engine, "signed_out"
        text = re.sub(r"\x1b\[[0-9;]*m", "", out.decode(errors="replace"))
        ok = proc.returncode == 0
        if engine == "opencode":  # always exits 0, so read the count
            match = re.search(r"(\d+) credentials?", text)
            ok = bool(match and int(match[1]))
        return engine, "signed_in" if ok else "signed_out"

    return dict(await asyncio.gather(*map(check, STATUS)))


# --- files -----------------------------------------------------------------


async def fs(op: str, path: str, *args: str, stdin: bytes | None = None) -> bytes:
    proc = await host.start(
        "agent", [host.PYTHON, "-I", str(HERE / "fs.py"), op, path, *args], cwd=host.WORKSPACE, env=host.FS_ENV,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )  # fmt: skip
    out, err = await proc.communicate(stdin or b"")
    if proc.returncode:
        raise HTTPException(422, err.decode(errors="replace").strip()[-500:])
    return out


@app.post("/web/read")
async def web_read(request: Request):
    url = str((await request.json())["url"])
    proc = await host.start(
        "agent", [host.PYTHON, "-I", str(HERE / "web.py"), url], cwd=host.WORKSPACE,
        stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
    )  # fmt: skip
    try:
        out, err = await asyncio.wait_for(proc.communicate(), 40)
    except TimeoutError:
        host.kill(proc)
        raise HTTPException(422, "The site took too long to answer.") from None
    if proc.returncode:
        raise HTTPException(422, err.decode(errors="replace").strip()[-500:])
    return json.loads(out)


@app.get("/fs/list")
async def fs_list(path: str = "."):
    return json.loads(await fs("list", path))


@app.get("/fs/file")
async def fs_read(path: str):
    return Response(await fs("read", path, str(FILE_LIMIT)), media_type="application/octet-stream")


@app.put("/fs/file")
async def fs_write(path: str, request: Request):
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > FILE_LIMIT:
            raise HTTPException(413, "file too large")
    await fs("write", path, stdin=bytes(data))
    return {"ok": True}


@app.delete("/fs/file")
async def fs_delete(path: str):
    await fs("delete", path)
    return {"ok": True}


# --- browser ---------------------------------------------------------------


class Browser:
    """One shared Chromium (so sign-ins are shared), with one tab per bot."""

    def __init__(self):
        self.playwright = None
        self.current = None
        self.pages: dict[str, object] = {}
        self.connecting = asyncio.Lock()
        self.locks: dict[str, asyncio.Lock] = {}

    async def context(self):
        async with self.connecting:
            if not self.current:
                self.pages.clear()
                self.playwright = self.playwright or await async_playwright().start()
                self.current = await host.open_browser(self.playwright, self.lost)
            return self.current

    def lost(self) -> None:
        self.current = None

    async def page(self, bot: str):
        context = await self.context()
        page = self.pages.get(bot)
        if not page or page.is_closed():
            page = await context.new_page()
            self.track(bot, page)
        await page.bring_to_front()
        return page

    def track(self, bot: str, page) -> None:
        self.pages[bot] = page
        page.set_default_timeout(10_000)
        page.on("popup", lambda popup: self.track(bot, popup))
        page.on("dialog", lambda dialog: asyncio.ensure_future(dialog.dismiss()))

    def lock(self, bot: str) -> asyncio.Lock:
        return self.locks.setdefault(bot, asyncio.Lock())


browser = Browser()


async def snapshot(page) -> dict:
    with contextlib.suppress(PlaywrightError):
        await page.wait_for_load_state("domcontentloaded", timeout=10_000)
    with contextlib.suppress(PlaywrightError):
        await page.wait_for_load_state("networkidle", timeout=1_500)
    parts = []
    for i, frame in enumerate(page.frames[:12]):
        with contextlib.suppress(PlaywrightError, TimeoutError):
            text = await asyncio.wait_for(frame.evaluate(PAGE_JS, f"f{i}" if i else ""), 5)
            if text:
                parts.append(f"--- frame {frame.url[:100]} ---\n{text}" if i else text)
    return {"url": page.url, "title": await page.title(), "text": clip("\n".join(parts))}


def locate(page, ref: str):
    match = re.fullmatch(r"(?:f(\d+))?e\d+", ref)
    index = int(match[1] or 0) if match else 0
    if not match or index >= len(page.frames):
        raise HTTPException(422, f"unknown ref {ref!r}; take a new snapshot")
    return page.frames[index].locator(f'[data-muse-ref="{ref}"]')


@app.post("/browser/{bot}/describe")
async def browser_describe(bot: str, request: Request):
    body = await request.json()
    async with browser.lock(bot):
        page = await browser.page(bot)
        if "ref" in body:
            target = locate(page, body["ref"])
            if not await target.count():
                raise HTTPException(422, f"{body['ref']} is no longer on the page; take a new snapshot")
            info = await target.first.evaluate(DESCRIBE_JS)
        elif "x" in body:
            info = await page.evaluate(
                f"([x, y]) => ({DESCRIBE_JS})(document.elementFromPoint(x, y))", [body["x"], body["y"]]
            )
        else:
            info = await page.evaluate(f"() => ({DESCRIBE_JS})(document.activeElement)")
        return {"url": page.url, "element": info}


@app.post("/browser/{bot}/{action}")
async def browser_action(bot: str, action: str, request: Request):
    body = await request.json()
    async with browser.lock(bot):
        page = await browser.page(bot)
        if action == "open":
            await page.goto(body["url"], wait_until="domcontentloaded", timeout=45_000)
        elif action == "click":
            if "ref" in body:
                await locate(page, body["ref"]).first.click()
            else:
                await page.mouse.click(body["x"], body["y"])
            await asyncio.sleep(0.4)
        elif action == "type":
            target = locate(page, body["ref"]).first
            try:
                await target.fill(body["text"])
            except PlaywrightError:  # custom editors that are not fillable
                await target.click()
                await page.keyboard.type(body["text"])
            if body.get("submit"):
                await target.press("Enter")
                await asyncio.sleep(0.4)
        elif action == "select":
            await locate(page, body["ref"]).first.select_option(label=body["option"])
        elif action == "upload":
            data = await fs("read", body["path"], str(FILE_LIMIT))
            name = os.path.basename(body["path"])
            await locate(page, body["ref"]).first.set_input_files(
                {"name": name, "mimeType": "application/octet-stream", "buffer": data}
            )
        elif action == "press":
            await page.keyboard.press(body["key"])
            await asyncio.sleep(0.3)
        elif action == "scroll":
            await page.mouse.move(500, 400)
            await page.mouse.wheel(0, 700 if body.get("direction") != "up" else -700)
            await asyncio.sleep(0.3)
        elif action == "back":
            await page.go_back(wait_until="domcontentloaded")
        elif action == "screenshot":
            shot = await page.screenshot(type="jpeg", quality=70)
            return {"url": page.url, "image": base64.b64encode(shot).decode()}
        elif action != "snapshot":
            raise HTTPException(404)
        # A click may have opened a new tab, which is now this bot's page.
        return await snapshot(browser.pages.get(bot) or page)


# --- desktop ---------------------------------------------------------------


@app.websocket("/vnc")
async def vnc(ws: WebSocket):
    if not authorized(ws.headers):
        await ws.close(4401)
        return
    try:
        reader, writer = await asyncio.open_connection("127.0.0.1", 5900)
    except OSError:
        await ws.close(1013)
        return
    await ws.accept()

    async def up():
        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                return
            writer.write(message.get("bytes") or b"")
            await writer.drain()

    async def down():
        while data := await reader.read(65536):
            await ws.send_bytes(data)

    tasks = [asyncio.create_task(up()), asyncio.create_task(down())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        writer.close()
        with contextlib.suppress(RuntimeError, WebSocketDisconnect):  # already closed by the other side
            await ws.close()


@app.get("/health")
async def health():
    return {"ok": True}
