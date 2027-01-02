"""Client for the bots' computer."""

import base64
import json
from collections.abc import AsyncIterator

import httpx

from . import config


class ComputerError(Exception):
    pass


_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(
            base_url=config.COMPUTER_URL,
            headers={"Authorization": f"Bearer {config.COMPUTER_TOKEN}"},
            timeout=httpx.Timeout(120, connect=5),
        )
    return _client


async def _request(method: str, path: str, **kwargs) -> httpx.Response:
    try:
        response = await client().request(method, path, **kwargs)
    except httpx.ConnectError:
        raise ComputerError("The computer is not reachable. Is its container running?") from None
    except httpx.HTTPError as e:
        raise ComputerError(f"The computer did not respond: {type(e).__name__}") from None
    if response.is_error:
        try:
            detail = response.json()["detail"]
        except (ValueError, KeyError, TypeError):
            detail = response.text[:300] or response.reason_phrase
        raise ComputerError(str(detail))
    return response


async def shell(command: str, cwd: str, timeout: float = 120, user: str = "agent") -> dict:
    body = {"command": command, "cwd": cwd, "timeout": timeout, "user": user}
    return (await _request("POST", "/exec", json=body, timeout=timeout + 30)).json()


async def list_files(path: str) -> list[dict]:
    return (await _request("GET", "/fs/list", params={"path": path})).json()


async def read_file(path: str) -> bytes:
    return (await _request("GET", "/fs/file", params={"path": path})).content


async def write_file(path: str, data: bytes) -> None:
    await _request("PUT", "/fs/file", params={"path": path}, content=data)


async def delete_file(path: str) -> None:
    await _request("DELETE", "/fs/file", params={"path": path})


async def read_page(url: str, sites: list[str] | None = None) -> dict:
    return (await _request("POST", "/web/read", json={"url": url, "sites": sites}, timeout=50)).json()


async def fetch_picture(url: str, sites: list[str] | None = None) -> bytes:
    return (await _request("POST", "/web/picture", json={"url": url, "sites": sites}, timeout=50)).content


async def start_recording(bot_id: str) -> None:
    await _request("POST", "/record/start", json={"bot": bot_id})


async def stop_recording() -> list[str]:
    return (await _request("POST", "/record/stop")).json()


async def show_browser(restart: bool = False) -> None:
    await _request("POST", "/desktop/show", json={"restart": restart}, timeout=60)


async def set_clipboard(text: str) -> None:
    await _request("POST", "/desktop/clipboard", json={"text": text})


async def selected() -> str:
    return (await _request("GET", "/desktop/clipboard")).json()["text"]


async def browser(bot_id: str, action: str, **body) -> dict:
    return (await _request("POST", f"/browser/{bot_id}/{action}", json=body)).json()


async def screenshot(bot_id: str) -> bytes:
    return base64.b64decode((await browser(bot_id, "screenshot"))["image"])


async def healthy() -> bool:
    try:
        await _request("GET", "/health", timeout=3)
        return True
    except ComputerError:
        return False


async def engine_status() -> dict:
    return (await _request("GET", "/engine/status", timeout=30)).json()


async def engine_login(engine: str) -> None:
    await _request("POST", f"/engine/login/{engine}")


async def engine_run(argv: list[str], env: dict, stdin: str, workdir: str) -> AsyncIterator[dict]:
    """Yields {"line": str} per stdout line and {"err": str} per stderr line, then {"exit": int, "stderr": str}."""
    body = {"argv": argv, "env": env, "stdin": stdin, "workdir": workdir}
    timeout = httpx.Timeout(30, connect=5)  # the daemon heartbeats every 5s
    try:
        async with client().stream("POST", "/engine/run", json=body, timeout=timeout) as response:
            if response.is_error:
                await response.aread()
                raise ComputerError(f"Could not start the engine: {response.text[:300]}")
            async for line in response.aiter_lines():
                if line.strip():
                    yield json.loads(line)
    except httpx.HTTPError as e:
        raise ComputerError(f"Lost the computer while the engine was running: {type(e).__name__}") from None
