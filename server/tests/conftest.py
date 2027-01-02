import asyncio
import socket
import threading
import time

import httpx
import mock_llm
import pytest
import uvicorn

from muse import computer, config, db, main, runner, security, sites, vault


@pytest.fixture(scope="session")
def llm():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(mock_llm.app, port=port, log_level="error"))
    threading.Thread(target=server.run, daemon=True).start()
    while not server.started:
        time.sleep(0.02)
    return f"http://127.0.0.1:{port}"


@pytest.fixture
async def api(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "IMAGE_DIR", tmp_path / "images")
    monkeypatch.setattr(security, "_fernet", None)
    security._failures.clear()
    vault.changed()
    sites.blocked.clear()
    db.connect()
    transport = httpx.ASGITransport(app=main.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test", headers={"X-Muse": "1"}) as client:
        await client.post("/api/auth/setup", json={"password": "correct horse"})
        yield client
        await runner.stop_all()


@pytest.fixture
def fake_computer(monkeypatch):
    """Records shell commands and serves an in-memory page and filesystem."""

    class Fake:
        commands: list[str] = []
        files: dict[str, bytes] = {}
        actions: list[tuple[str, dict]] = []
        element = {
            "tag": "button", "role": "", "type": "submit", "label": "Place order", "href": "", "host": "shop.test",
            "in_form": True, "form_method": "post", "submits": True, "search": False, "secret": False,
        }  # fmt: skip

    fake = Fake()
    fake.commands, fake.files, fake.actions = [], {}, []

    async def shell(command, cwd, timeout=120, user="agent"):
        fake.commands.append(command)
        return {"output": f"ran {command}", "exit_code": 0, "timed_out": False}

    async def browser(bot_id, action, **body):
        if action == "describe":
            return {"url": "https://shop.test/cart", "element": dict(fake.element)}
        fake.actions.append((action, body))
        return {"url": "https://shop.test/cart", "title": "Cart", "text": "hello"}

    async def write_file(path, data):
        fake.files[path] = data

    async def read_file(path):
        if path not in fake.files:
            raise computer.ComputerError("No such file")
        return fake.files[path]

    monkeypatch.setattr(computer, "shell", shell)
    monkeypatch.setattr(computer, "browser", browser)
    monkeypatch.setattr(computer, "write_file", write_file)
    monkeypatch.setattr(computer, "read_file", read_file)
    return fake


@pytest.fixture
def until():
    async def wait(check, seconds=5):
        for _ in range(int(seconds / 0.02)):
            if value := check():
                return value
            await asyncio.sleep(0.02)
        raise AssertionError("condition was not met in time")

    return wait
