"""The computer as a container: a Linux desktop with two unprivileged users."""

import asyncio
import contextlib
import os
import pwd
import signal

from playwright.async_api import Error as PlaywrightError

LOCAL = False
WORKSPACE = "/workspace"
ENGINE_WORK = "/home/engine/work"
FS_ENV: dict[str, str] = {}
PYTHON = "python3"
BASH = "bash"
ENV = {"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "DISPLAY": ":0", "TERM": "xterm-256color"}


def proxies(user: str) -> dict[str, str]:
    """On a closed network (docker-compose.locked.yml) everything goes through the server, which decides what may pass.

    The engines hold a password that lets them reach their models as well. Bots run as another user and cannot read it.
    """
    address = os.environ.get("MUSE_PROXY", "")
    if address and user == "engine":
        address = address.replace("://", f"://engine:{os.environ['MUSE_PROXY_PASSWORD']}@", 1)
    if not address:
        return {}
    direct = "localhost,127.0.0.1,server"
    names = {"HTTP_PROXY": address, "HTTPS_PROXY": address, "NO_PROXY": direct}
    return {**names, **{k.lower(): v for k, v in names.items()}}


async def start(user: str, argv: list[str], env: dict | None = None, **kwargs):
    entry = pwd.getpwnam(user)
    return await asyncio.create_subprocess_exec(
        *argv,
        user=entry.pw_uid,
        group=entry.pw_gid,
        extra_groups=[],
        umask=0o022 if user == "agent" else 0o077,
        env={**ENV, **proxies(user), "HOME": entry.pw_dir, "USER": user, **(env or {})},
        start_new_session=True,
        **kwargs,
    )


async def make_dir(user: str, path: str) -> None:
    await (await start(user, ["mkdir", "-p", path], cwd="/")).wait()


def kill(proc) -> None:
    with contextlib.suppress(ProcessLookupError):
        os.killpg(proc.pid, signal.SIGKILL)


async def open_login(engine: str, argv: list[str]) -> None:
    script = f"{' '.join(argv)}; echo; read -n1 -rp 'Press any key to close this window.'"
    proc = await start(
        "engine", [
            "xterm", "-title", f"Sign in: {engine}", "-geometry", "100x30+60+40", "-fa", "Liberation Mono", "-fs", "13",
            "-xrm", "XTerm*VT100.translations: #override Ctrl <Key>V: insert-selection(CLIPBOARD)",
            "-e", "bash", "-c", script,
        ],
        env={"BROWSER": "/opt/computer/open-url"}, cwd="/home/engine",
    )  # fmt: skip
    asyncio.create_task(proc.wait())


_pasting = None


async def set_clipboard(text: str) -> None:
    """Holds the text for a short while only, because it can be a password and bots share this desktop."""
    global _pasting
    if _pasting:
        kill(_pasting)
    proc = _pasting = await start(
        "agent", ["xclip", "-quiet", "-selection", "clipboard"], cwd="/", stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
    )  # fmt: skip
    proc.stdin.write(text.encode())
    proc.stdin.close()
    await asyncio.sleep(0.15)  # until it owns the clipboard

    async def expire():
        with contextlib.suppress(TimeoutError):
            return await asyncio.wait_for(proc.wait(), 20)
        kill(proc)
        await proc.wait()

    task = asyncio.create_task(expire())
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


_tasks: set[asyncio.Task] = set()


async def selected() -> str:
    """What is marked on the desktop, or else what was copied there."""
    for which in ("primary", "clipboard"):
        proc = await start(
            "agent", ["xclip", "-o", "-selection", which, "-target", "UTF8_STRING"], cwd="/",
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )  # fmt: skip
        try:
            out, _ = await asyncio.wait_for(proc.communicate(), 3)
        except TimeoutError:
            kill(proc)
            continue
        if out.strip():
            return out[:200_000].decode(errors="replace")
    return ""


async def stop_browser() -> None:
    """entrypoint.sh starts it again."""
    for sign, wait in (("-TERM", 4), ("-KILL", 1)):
        proc = await start("agent", ["pkill", sign, "chromium"], cwd="/")
        if await proc.wait():
            return
        await asyncio.sleep(wait)


async def open_browser(playwright, on_lost):
    """Attach to the Chromium that entrypoint.sh keeps running on the desktop."""
    for attempt in range(40):
        try:
            browser = await playwright.chromium.connect_over_cdp("http://127.0.0.1:9222")
            browser.on("disconnected", lambda _: on_lost())
            return browser.contexts[0]
        except PlaywrightError:
            if attempt == 39:
                raise
            await asyncio.sleep(0.5)
