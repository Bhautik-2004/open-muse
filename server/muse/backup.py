"""Everything Open Muse knows, as one file: chats, bots, settings and credentials. Bots' own files are not in it.

The key that opens the credentials is in there too, or a restored backup would be useless. Keep the file private.
"""

import asyncio
import contextlib
import re
import secrets
import shutil
import sqlite3
import time
import zipfile
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken

from . import config, connectors, db, oauth, runner, security, telegram, vault

NAMES = re.compile(r"muse\.db|secret\.key|images/[0-9a-f]{32}\.(png|jpg|gif|webp)|oauth/[\w.-]+(/[\w.-]+)*")
MOVED = ("muse.db", "muse.db-wal", "muse.db-shm", "secret.key", "images", "oauth")
SIZE_LIMIT = 20 * 1024**3


class BackupError(Exception):
    """Shown to the user."""


def work_dir() -> Path:
    path = config.DATA_DIR / f".tmp-{secrets.token_hex(6)}"
    path.mkdir(mode=0o700)
    return path


def create() -> Path:
    """Writes the archive into a folder of its own, which the caller deletes. Runs in a thread."""
    folder = work_dir()
    try:
        db.snapshot(folder / "muse.db")
        target = folder / "backup.zip"
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(folder / "muse.db", "muse.db")
            security.derived_key("")  # makes sure there is a key
            archive.write(config.DATA_DIR / "secret.key", "secret.key")
            for name in ("images", "oauth"):
                for path in sorted((config.DATA_DIR / name).rglob("*")):
                    inside = path.relative_to(config.DATA_DIR).as_posix()
                    if path.is_file() and NAMES.fullmatch(inside):
                        kind = zipfile.ZIP_STORED if name == "images" else zipfile.ZIP_DEFLATED
                        archive.write(path, inside, kind)
        (folder / "muse.db").unlink()
        return target
    except BaseException:
        shutil.rmtree(folder, ignore_errors=True)
        raise


def unpack(file, folder: Path) -> None:
    """Checks that this is a backup that can be opened before anything is touched. Runs in a thread."""
    try:
        with zipfile.ZipFile(file) as archive:
            entries = [i for i in archive.infolist() if not i.is_dir()]
            names = {i.filename for i in entries}
            if not {"muse.db", "secret.key"} <= names:
                raise BackupError("This is not an Open Muse backup.")
            if any(not NAMES.fullmatch(n) or ".." in n.split("/") for n in names):
                raise BackupError("This backup holds files that do not belong in one.")
            if sum(i.file_size for i in entries) > SIZE_LIMIT:
                raise BackupError("This backup is too big.")
            for entry in entries:
                target = folder / entry.filename
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(entry) as source, target.open("wb") as out:
                    shutil.copyfileobj(source, out)
    except (zipfile.BadZipFile, EOFError, NotImplementedError, RuntimeError):
        raise BackupError("This file is damaged, or not a backup.") from None
    (folder / "images").mkdir(exist_ok=True)
    (folder / "secret.key").chmod(0o600)
    try:
        box = Fernet((folder / "secret.key").read_bytes())
        with contextlib.closing(sqlite3.connect(folder / "muse.db")) as found:
            if found.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise BackupError("The database in this backup is damaged.")
            if not found.execute("SELECT 1 FROM settings WHERE key = 'password'").fetchone():
                raise BackupError("This backup has no password set, so nobody could sign in.")
            found.execute("SELECT 1 FROM bots, conversations, messages LIMIT 1")
            for (key,) in found.execute("SELECT api_key FROM providers WHERE api_key != ''"):
                box.decrypt(key.encode())
    except (ValueError, InvalidToken):
        raise BackupError("The key in this backup does not fit its database.") from None
    except sqlite3.Error:
        raise BackupError("The database in this backup cannot be read.") from None


def _move(names, source: Path, target: Path) -> None:
    for name in names:
        if (source / name).exists():
            (source / name).rename(target / name)


_restoring = asyncio.Lock()


async def restore(file) -> str:
    """Swaps everything for what is in the backup. What was there is kept in a folder, whose name is returned."""
    async with _restoring:
        return await _restore(file)


async def _restore(file) -> str:
    folder = await asyncio.to_thread(work_dir)
    old = config.DATA_DIR / time.strftime("before-restore-%Y%m%d-%H%M%S")
    if old.exists():
        old = old.with_name(f"{old.name}-{secrets.token_hex(2)}")
    try:
        await asyncio.to_thread(unpack, file, folder)
        await telegram.stop()
        await runner.stop_all()
        await connectors.stop_all()
        old.mkdir(mode=0o700)
        # No await from here to the reopened database, so no request can find it closed.
        db.close()
        try:
            _move(MOVED, config.DATA_DIR, old)
            _move(MOVED, folder, config.DATA_DIR)
            _reopen()
        except BaseException:
            db.close()
            for name in MOVED:
                if (old / name).exists():
                    with contextlib.suppress(FileNotFoundError):
                        path = config.DATA_DIR / name
                        shutil.rmtree(path) if path.is_dir() else path.unlink()
            _move(MOVED, old, config.DATA_DIR)
            _reopen()
            raise
        finally:
            runner.recover()
            await connectors.start_all()
            await telegram.start()
        return old.name
    finally:
        await asyncio.to_thread(shutil.rmtree, folder, True)


def _reopen() -> None:
    security.forget_key()
    oauth._app.cache_clear()
    vault.changed()
    db.connect()
