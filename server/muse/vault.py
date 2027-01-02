"""Saved logins. A bot names one and where it goes; the value is put into the page without passing through the model."""

import base64
import hashlib
import hmac
import struct
import time
from urllib.parse import urlsplit

from . import db, security

HIDDEN = "[hidden]"
_known: list[str] | None = None  # every saved secret in the clear, to keep them out of what bots read


def host(row: dict) -> str:
    return (urlsplit(row["url"]).hostname or "").removeprefix("www.")


def public(row: dict) -> dict:
    return {k: row[k] for k in ("id", "name", "url", "username")} | {"has_code": bool(row["totp"])}


def clean_key(key: str) -> str:
    """A two-factor setup key as sites show it, in groups and lower case. Raises ValueError if it is not one."""
    key = "".join(key.split()).replace("-", "").upper().rstrip("=")
    if key:
        base64.b32decode(key + "=" * (-len(key) % 8))
    return key


def code(key: str, now: float | None = None) -> str:
    """RFC 6238: six digits, every 30 seconds."""
    secret = base64.b32decode(key + "=" * (-len(key) % 8))
    digest = hmac.new(secret, struct.pack(">Q", int(now or time.time()) // 30), hashlib.sha1).digest()
    at = digest[-1] & 15
    return f"{(struct.unpack('>I', digest[at : at + 4])[0] & 0x7FFFFFFF) % 1_000_000:06}"


def changed() -> None:
    global _known
    _known = None


def redact(text: str) -> str:
    """Saved secrets, wherever they turn up in something a bot is about to read."""
    global _known
    if _known is None:
        rows = db.query("SELECT password, totp FROM logins")
        found = {security.decrypt(v) for r in rows for v in (r["password"], r["totp"])}
        # Shorter ones would blank out ordinary words.
        _known = sorted((v for v in found if len(v) >= 6), key=len, reverse=True)
    for secret in _known:
        text = text.replace(secret, HIDDEN)
    return text
