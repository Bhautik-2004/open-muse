"""The MCP server CLI engines use. Stateless JSON-RPC over HTTP; each run has its own bearer token."""

import asyncio
import json
import uuid

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse

from . import providers, runner, tools

router = APIRouter()
VERSIONS = {"2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"}
KEEPALIVE = 10


async def handle(run: "runner.Run", method: str, params: dict) -> dict:
    if method == "initialize":
        asked = params.get("protocolVersion")
        return {
            "protocolVersion": asked if asked in VERSIONS else "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "open-muse", "version": "1.0.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        if run.activity.startswith("Starting"):  # the CLI is up and about to ask its model
            run.set_activity("Thinking")
        return {
            "tools": [
                {"name": t["name"], "description": t["description"], "inputSchema": t["schema"]}
                for t in tools.specs(run)
            ]
        }
    if method == "tools/call":
        result = await run.execute(uuid.uuid4().hex[:16], params["name"], params.get("arguments") or {})
        content: list[dict] = [{"type": "text", "text": result.text}]
        if result.image:
            content.append({"type": "image", "data": result.image, "mimeType": providers._media_type(result.image)})
        return {"content": content, "isError": result.error}
    raise LookupError(method)


async def respond(run, message: dict) -> dict:
    base = {"jsonrpc": "2.0", "id": message["id"]}
    try:
        return {**base, "result": await handle(run, message["method"], message.get("params") or {})}
    except LookupError as e:
        return {**base, "error": {"code": -32601, "message": f"Method not found: {e}"}}


@router.post("/mcp")
async def mcp(request: Request):
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    run = runner.runs_by_token.get(token) if scheme.lower() == "bearer" else None
    if not run:
        return JSONResponse({"error": "unknown or finished run"}, 401)
    try:
        message = await request.json()
    except ValueError:
        message = None
    if not isinstance(message, dict) or not isinstance(message.get("method"), str):
        error = {"code": -32600, "message": "Expected a single JSON-RPC request"}
        return JSONResponse({"jsonrpc": "2.0", "id": None, "error": error}, 400)
    if "id" not in message:
        return Response(status_code=202)
    if message["method"] != "tools/call":
        return JSONResponse(await respond(run, message))

    async def stream():
        # Approvals can take hours, so keep the connection visibly alive.
        task = asyncio.create_task(respond(run, message))
        try:
            while not (await asyncio.wait([task], timeout=KEEPALIVE))[0]:
                yield ": waiting\n\n"
            yield f"event: message\ndata: {json.dumps(task.result())}\n\n"
        finally:
            task.cancel()

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@router.get("/mcp")
@router.delete("/mcp")
async def unsupported():
    return Response(status_code=405, headers={"Allow": "POST"})
