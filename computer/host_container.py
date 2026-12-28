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


async def start(user: str, argv: list[str], env: dict | None = None, **kwargs):
    entry = pwd.getpwnam(user)
    return await asyncio.create_subprocess_exec(
        *argv,
        user=entry.pw_uid,
        group=entry.pw_gid,
        extra_groups=[],
        umask=0o022 if user == "agent" else 0o077,
        env={**ENV, "HOME": entry.pw_dir, "USER": user, **(env or {})},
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
        "engine", ["xterm", "-title", f"Sign in: {engine}", "-geometry", "110x30+60+60", "-e", "bash", "-c", script],
        env={"BROWSER": "/opt/computer/open-url"}, cwd="/home/engine",
    )  # fmt: skip
    asyncio.create_task(proc.wait())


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
