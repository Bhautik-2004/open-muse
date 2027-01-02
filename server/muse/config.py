"""Process configuration, read once from the environment."""

import os
from pathlib import Path

DATA_DIR = Path(os.environ.get("MUSE_DATA_DIR", "./data")).resolve()
IMAGE_DIR = DATA_DIR / "images"
STATIC_DIR = Path(os.environ.get("MUSE_STATIC_DIR", "../out")).resolve()

# Set by `npm run dev:all`: the bots' computer is this machine, without a sandbox. See computer/host_local.py.
LOCAL = os.environ.get("MUSE_LOCAL") == "1"
WORKSPACE = Path(os.environ["MUSE_WORKSPACE"]).resolve().as_posix() if LOCAL else "/workspace"

# Where the control plane reaches the bots' computer, and the shared secret for it.
COMPUTER_URL = os.environ.get("COMPUTER_URL", "http://127.0.0.1:7000").rstrip("/")
COMPUTER_TOKEN = os.environ.get("COMPUTER_TOKEN", "")

# Where CLI engines inside the computer reach this server (for MCP).
CALLBACK_URL = os.environ.get("MUSE_CALLBACK_URL", "http://host.docker.internal:8000").rstrip("/")

# Set when serving over HTTPS so the session cookie is never sent in the clear.
SECURE_COOKIES = os.environ.get("MUSE_SECURE_COOKIES", "").lower() in {"1", "true", "yes"}

# Set through the environment, the password is applied at every start, so it cannot be changed in the UI.
PASSWORD = os.environ.get("MUSE_PASSWORD", "")

# Set by docker-compose.locked.yml: the computer has no network of its own and goes online through this port.
PROXY_PORT = int(os.environ.get("MUSE_PROXY_PORT") or 0)

MAX_STEPS = int(os.environ.get("MUSE_MAX_STEPS", "100"))
