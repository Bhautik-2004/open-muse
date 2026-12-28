"""Running without Docker: no sandbox, so the rules are stricter."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from muse import api, config, prompts, sentinel, tools

FS = Path(__file__).parents[2] / "computer" / "fs.py"


@pytest.fixture
def local(monkeypatch):
    monkeypatch.setattr(config, "LOCAL", True)
    monkeypatch.setattr(config, "WORKSPACE", "C:/Users/me/open-muse" if os.name == "nt" else "/home/me/open-muse")


async def test_even_reading_asks_and_full_autonomy_is_reviewed(local, monkeypatch):
    monkeypatch.setattr(sentinel.db, "one", lambda *_: None)
    monkeypatch.setattr(sentinel, "reviewer", lambda _: None)
    action = sentinel.shell_action("cat ~/.ssh/id_rsa", "/x")
    for autonomy in ("ask", "auto", "full"):
        bot = {"id": "b", "autonomy": autonomy, "engine": "claude"}
        assert (await sentinel.judge(bot, action, "", [])).decision == sentinel.ASK


def test_paths(local):
    root = config.WORKSPACE
    assert api.workspace_path("") == root
    assert api.workspace_path(f"{root}/ada/a.txt") == api.workspace_path("ada/a.txt") == f"{root}/ada/a.txt"
    with pytest.raises(api.HTTPException):
        api.workspace_path("../secret")

    class Run:
        home = f"{root}/ada"

    assert tools.resolve(Run, "a.txt") == f"{root}/ada/a.txt"
    if os.name == "nt":
        assert tools.resolve(Run, "C:\\x\\y") == tools.resolve(Run, "/C/x/y") == "C:/x/y"


def test_file_tools_are_confined(tmp_path):
    root = tmp_path / "ws"
    root.mkdir()
    (root / "ok.txt").write_text("fine")
    (tmp_path / "secret").write_text("no")

    def read(path):
        env = {**os.environ, "MUSE_FS_ROOT": str(root)}
        return subprocess.run([sys.executable, "-I", FS, "read", path, "99"], env=env, capture_output=True, text=True)

    assert read("ok.txt").stdout == "fine"
    for path in ("../secret", str(tmp_path / "secret")):
        assert read(path).returncode and "inside the workspace" in read(path).stderr


def test_prompt_says_there_is_no_sandbox(local, monkeypatch):
    monkeypatch.setattr(prompts.db, "query", lambda *_: [])
    bot = {"id": "b", "name": "Ada", "role": "", "instructions": ""}
    text = prompts.system_prompt(bot, {"kind": "dm", "bot_ids": ["b"]}, "/x", 0)
    assert "not a sandbox" in text and "/workspace" not in text
