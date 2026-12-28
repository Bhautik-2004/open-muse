"""Application entry point: auth, static UI, webhooks, and the desktop stream."""

import asyncio
import contextlib
import logging
import os
import time
from contextlib import asynccontextmanager

import websockets
from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

from . import api, computer, config, connectors, db, mcp_endpoint, oauth, runner, scheduler, security

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(_):
    db.connect()
    if (password := os.environ.get("MUSE_PASSWORD")) and not security.check_password(password):
        security.set_password(password)
    runner.recover()
    await connectors.start_all()
    clock = asyncio.create_task(scheduler.loop())
    yield
    clock.cancel()
    await runner.stop_all()
    await connectors.stop_all()


app = FastAPI(title="Open Muse", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

# Reachable without a session: signing in, webhooks (secret in the URL), MCP (bearer token), the static UI, and the page
# a connector's sign-in returns to, which holds no data.
PUBLIC = ("/api/auth", "/api/hooks/", oauth.CALLBACK)


@app.middleware("http")
async def guard(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/"):
        hook = path.startswith("/api/hooks/")
        # A custom header cannot be sent cross-site without a CORS preflight, which is never granted.
        if request.method not in ("GET", "HEAD") and not hook and request.headers.get("x-muse") != "1":
            return JSONResponse({"detail": "Missing X-Muse header"}, 403)
        if not path.startswith(PUBLIC) and not security.valid_session(request.cookies.get(security.COOKIE)):
            return JSONResponse({"detail": "Sign in first"}, 401)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


@app.exception_handler(computer.ComputerError)
async def computer_error(_, exc):
    return JSONResponse({"detail": str(exc)}, 502)


class PasswordIn(BaseModel):
    password: str = Field(min_length=1, max_length=500)


failures: list[float] = []


def sign_in(response: Response) -> None:
    response.set_cookie(
        security.COOKIE, security.create_session(), max_age=security.SESSION_TTL,
        httponly=True, samesite="strict", secure=config.SECURE_COOKIES,
    )  # fmt: skip


@app.get("/api/auth")
async def auth_status(request: Request):
    return {
        "configured": security.is_configured(),
        "signed_in": security.valid_session(request.cookies.get(security.COOKIE)),
    }


@app.post("/api/auth/setup")
async def auth_setup(body: PasswordIn, response: Response):
    if security.is_configured():
        raise HTTPException(409, "A password is already set")
    if len(body.password) < 8:
        raise HTTPException(422, "Use at least 8 characters")
    security.set_password(body.password)
    sign_in(response)


@app.post("/api/auth/login")
async def auth_login(body: PasswordIn, response: Response):
    now = time.time()
    failures[:] = [t for t in failures if t > now - 60]
    if len(failures) >= 10:
        raise HTTPException(429, "Too many attempts. Wait a minute.")
    if not await asyncio.to_thread(security.check_password, body.password):
        failures.append(now)
        raise HTTPException(401, "That password is not right")
    sign_in(response)


@app.post("/api/auth/logout")
async def auth_logout(request: Request, response: Response):
    security.end_session(request.cookies.get(security.COOKIE))
    response.delete_cookie(security.COOKIE)


@app.post("/api/hooks/{token}")
async def hook(token: str, request: Request):
    routine = db.one("SELECT * FROM routines WHERE hook_token = ? AND enabled = 1", token)
    if not routine:
        raise HTTPException(404)
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > 200_000:
            raise HTTPException(413)
    scheduler.fire(routine, body.decode(errors="replace"))
    return {"ok": True}


@app.get(oauth.CALLBACK + "{issuer}")
async def oauth_callback(issuer: str):
    return HTMLResponse(oauth.CALLBACK_PAGE, headers={"Cache-Control": "no-store"})


@app.websocket("/api/computer/vnc")
async def vnc(ws: WebSocket):
    if not security.valid_session(ws.cookies.get(security.COOKIE)):
        await ws.close(4401)
        return
    url = config.COMPUTER_URL.replace("http", "ws", 1) + "/vnc"
    headers = {"Authorization": f"Bearer {config.COMPUTER_TOKEN}"}
    try:
        remote = await websockets.connect(url, additional_headers=headers, max_size=None, compression=None)
    except (OSError, websockets.WebSocketException):
        await ws.close(1013)
        return
    await ws.accept()

    async def up():
        while (message := await ws.receive())["type"] != "websocket.disconnect":
            if data := message.get("bytes"):
                await remote.send(data)

    async def down():
        async for data in remote:
            await ws.send_bytes(data)

    tasks = [asyncio.create_task(up()), asyncio.create_task(down())]
    try:
        with runner.control.viewer():
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await remote.close()
        with contextlib.suppress(RuntimeError, WebSocketDisconnect):  # already closed by the other side
            await ws.close()


app.include_router(api.router)
app.include_router(mcp_endpoint.router)


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
async def unknown_api(path: str):
    raise HTTPException(404)


@app.get("/{path:path}", include_in_schema=False)
async def static(path: str):
    """The exported UI. It is a single page, so unknown paths get index.html."""
    root = config.STATIC_DIR
    target = (root / path).resolve()
    if path and target.is_relative_to(root) and target.is_file():
        immutable = path.startswith("_next/static/")
        cache = "public, max-age=31536000, immutable" if immutable else "no-cache"
        return FileResponse(target, headers={"Cache-Control": cache})
    index = root / "index.html"
    if not index.is_file():
        return JSONResponse({"detail": "The UI is not built. Run `npm run build`, or use `npm run dev`."}, 404)
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
