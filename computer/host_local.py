"""The computer as this machine, for running without Docker. There is no sandbox here.

Commands run as the person who started Open Muse, CLI engines use their existing sign-ins, and the browser is a
window on their desktop with its own profile. The server compensates with stricter approvals (see sentinel.py).
"""

import asyncio
import contextlib
import os
import re
import shutil
import signal
import subprocess
import sys
from pathlib import Path

from playwright.async_api import Error as PlaywrightError

LOCAL = True
WINDOWS = sys.platform == "win32"
WORKSPACE = str(Path(os.environ["MUSE_WORKSPACE"]).resolve())
STATE = Path(os.environ["MUSE_LOCAL_STATE"]).resolve()
ENGINE_WORK = str(STATE / "engines")
FS_ENV = {"MUSE_FS_ROOT": WORKSPACE, "PYTHONUTF8": "1"}  # confines the file tools to the workspace
PYTHON = sys.executable
# Markers of the shell this was started from, which would confuse a CLI started below it.
DROP = {"CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID", "VIRTUAL_ENV", "PWD", "OLDPWD", "INIT_CWD"}


def base_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if k not in DROP and not k.lower().startswith(("muse_", "npm_"))}


def find_bash() -> str | None:
    if not WINDOWS:
        return shutil.which("bash")
    # Not whatever is on PATH: System32\bash.exe is WSL, a different machine with different files.
    git = shutil.which("git")
    roots = [*(Path(git).parents if git else []), Path(os.environ.get("PROGRAMFILES", "C:/Program Files")) / "Git"]
    return next((str(p) for r in roots if (p := r / "bin" / "bash.exe").is_file() and (r / "usr").is_dir()), None)


BASH = find_bash()


def resolve(argv: list[str]) -> list[str]:
    """Find the program. npm's .cmd shims are unwrapped, because cmd.exe would reinterpret the arguments."""
    path = shutil.which(argv[0])
    if not path:
        raise FileNotFoundError(f"{argv[0]} is not installed on this machine")
    if path.lower().endswith((".cmd", ".bat")):
        targets = re.findall(r'"%(?:~dp0|dp0%)\\([^"]+\.(?:js|exe|mjs|cjs))"', Path(path).read_text(errors="replace"))
        targets = [t for t in targets if Path(t).name.lower() != "node.exe"]
        if not targets:
            raise FileNotFoundError(f"could not work out how to start {path}")
        target = str(Path(path).parent / targets[-1])
        if target.endswith(".exe"):
            return [target, *argv[1:]]
        return [shutil.which("node") or "node", target, *argv[1:]]
    return [path, *argv[1:]]


async def start(user: str, argv: list[str], env: dict | None = None, **kwargs):
    if argv[0] is None:
        raise FileNotFoundError("Bash was not found. On Windows, install Git for Windows.")
    base = base_env()
    if kwargs.get("cwd"):
        base["PWD"] = str(kwargs["cwd"])  # OpenCode believes this over its actual working directory
    if WINDOWS:
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW
    else:
        kwargs["start_new_session"] = True
    return await asyncio.create_subprocess_exec(*resolve(argv), env={**base, **(env or {})}, **kwargs)


async def make_dir(user: str, path: str) -> None:
    os.makedirs(path, exist_ok=True)


def kill(proc) -> None:
    if WINDOWS:
        if proc.returncode is None:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
    else:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGKILL)


async def open_login(engine: str, argv: list[str]) -> None:
    if not WINDOWS:
        raise FileNotFoundError(f"Run this in a terminal, then check again: {' '.join(argv)}")
    subprocess.Popen(resolve(argv), env=base_env(), creationflags=subprocess.CREATE_NEW_CONSOLE)


async def open_browser(playwright, on_lost):
    """A visible browser with its own profile, so bots never touch the user's everyday one."""
    problems = []
    for channel in ("chrome", "msedge", None):
        try:
            context = await playwright.chromium.launch_persistent_context(
                str(STATE / "browser"), channel=channel, headless=False, viewport={"width": 1280, "height": 720},
                chromium_sandbox=True,  # off by default in Playwright, and here nothing else contains a bad page
            )  # fmt: skip
        except PlaywrightError as e:
            problems.append(str(e).split("\n")[0])
            continue

        def track(page):
            page.on("download", lambda d: asyncio.ensure_future(save(d)))

        async def save(download):
            folder = Path(WORKSPACE) / "downloads"
            await download.save_as(folder / Path(download.suggested_filename).name)

        context.on("page", track)
        for page in context.pages:
            track(page)
        context.on("close", lambda _: on_lost())
        return context
    raise PlaywrightError(f"No browser could be started. Install Google Chrome. ({problems[0]})")
