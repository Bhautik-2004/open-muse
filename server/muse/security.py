"""Password login, sessions, and encryption of stored credentials."""

import hashlib
import hmac
import os
import secrets
import time

from cryptography.fernet import Fernet

from . import config, db

SESSION_TTL = 60 * 60 * 24 * 30
COOKIE = "muse_session"
_fernet: Fernet | None = None


def _box() -> Fernet:
    global _fernet
    if _fernet is None:
        path = config.DATA_DIR / "secret.key"
        if not path.exists():
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(Fernet.generate_key())
        _fernet = Fernet(path.read_bytes())
    return _fernet


def derived_key(purpose: str) -> str:
    """A separate secret for a store that does its own encryption."""
    _box()
    return hmac.new((config.DATA_DIR / "secret.key").read_bytes(), purpose.encode(), hashlib.sha256).hexdigest()


def encrypt(text: str) -> str:
    return _box().encrypt(text.encode()).decode() if text else ""


def decrypt(text: str | None) -> str:
    return _box().decrypt(text.encode()).decode() if text else ""


def _digest(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def is_configured() -> bool:
    return db.setting("password") is not None


def set_password(password: str) -> None:
    salt = secrets.token_bytes(16)
    db.set_setting("password", {"salt": salt.hex(), "hash": _digest(password, salt)})
    db.execute("DELETE FROM sessions")


def check_password(password: str) -> bool:
    saved = db.setting("password")
    if not saved:
        return False
    return hmac.compare_digest(_digest(password, bytes.fromhex(saved["salt"])), saved["hash"])


def session_key(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session() -> str:
    token = secrets.token_urlsafe(32)
    db.execute("DELETE FROM sessions WHERE expires < ?", time.time())
    db.execute("INSERT INTO sessions VALUES (?, ?)", session_key(token), time.time() + SESSION_TTL)
    return token


def valid_session(token: str | None) -> bool:
    if not token:
        return False
    return db.one("SELECT id FROM sessions WHERE id = ? AND expires > ?", session_key(token), time.time()) is not None


def end_session(token: str | None) -> None:
    if token:
        db.execute("DELETE FROM sessions WHERE id = ?", session_key(token))
