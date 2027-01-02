"""Things done at the same moment, which one at a time would be fine."""

import asyncio
import io

from muse import backup, config, db, security


async def test_guessing_passwords_side_by_side(api):
    security._failures.clear()

    async def guess(i):
        try:
            return await security.try_password(f"wrong {i}")
        except security.TooMany:
            return "refused"

    try:
        results = await asyncio.gather(*(guess(i) for i in range(40)))
        assert results.count(False) == 10
        assert results.count("refused") == 30
    finally:
        security._failures.clear()


async def test_right_passwords_do_not_use_up_attempts(api):
    security._failures.clear()
    password = "right one here"
    security.set_password(password)
    for _ in range(12):
        assert await security.try_password(password)
    assert security._failures == []


async def test_two_restores_at_once(api):
    security.set_password("right one here")
    made = await asyncio.to_thread(backup.create)
    data = made.read_bytes()
    kept = await asyncio.gather(*(backup.restore(io.BytesIO(data)) for _ in range(2)), return_exceptions=True)
    assert db.one("SELECT 1 AS ok") == {"ok": 1}
    assert security.is_configured()
    assert all(isinstance(k, str) for k in kept), kept
    assert len(set(kept)) == 2
    assert all((config.DATA_DIR / k / "muse.db").exists() for k in kept)
