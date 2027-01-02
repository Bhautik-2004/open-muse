import io
import zipfile

from test_app import finished, make, say

from muse import config, db, security

PASSWORD = "correct horse"


async def restore(api, data, password=PASSWORD):
    return await api.post("/api/restore", files={"file": ("b.zip", data)}, data={"password": password})


def rewritten(data, **changes):
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as old, zipfile.ZipFile(out, "w") as new:
        for name in old.namelist():
            if changes.get(name, b"") is not None:
                new.writestr(name, changes.get(name) or old.read(name))
        for name in changes.keys() - set(old.namelist()):
            new.writestr(name, changes[name])
    return out.getvalue()


async def test_round_trip(api, llm, until):
    p, b, c = await make(api, llm)
    await say(api, c, "remember the milk")
    await until(finished(c))
    image = config.IMAGE_DIR / ("a" * 32 + ".png")
    image.write_bytes(b"picture")
    assert (await api.post("/api/backup", json={"password": "wrong"})).status_code == 403
    response = await api.post("/api/backup", json={"password": PASSWORD})
    data = response.content
    assert response.status_code == 200 and not list(config.DATA_DIR.glob(".tmp-*"))
    assert set(zipfile.ZipFile(io.BytesIO(data)).namelist()) == {"muse.db", "secret.key", f"images/{image.name}"}

    # A different installation, with another password and key.
    await api.delete(f"/api/bots/{b['id']}")
    image.unlink()
    (config.DATA_DIR / "secret.key").write_bytes(security.Fernet.generate_key())
    security.forget_key()
    await api.post("/api/password", json={"current": PASSWORD, "password": "another one"})
    assert (await restore(api, data)).status_code == 403
    answer = await restore(api, data, "another one")
    assert answer.status_code == 200
    assert (config.DATA_DIR / answer.json()["kept"] / "muse.db").exists()
    assert (await api.get("/api/state")).status_code == 401  # sign in again, with the password of the backup
    assert (await api.post("/api/auth/login", json={"password": PASSWORD})).status_code == 200
    state = (await api.get("/api/state")).json()
    assert [x["name"] for x in state["bots"]] == ["Ada"] and image.read_bytes() == b"picture"
    assert security.decrypt(db.get("providers", p["id"])["api_key"]) == "sk-secret"
    await say(api, c, "still there?")
    await until(finished(c, 2))


async def test_bad_backups_change_nothing(api, llm):
    await make(api, llm)
    data = (await api.post("/api/backup", json={"password": PASSWORD})).content
    for bad in (
        b"not a zip",
        data[: len(data) // 2],
        rewritten(data, **{"secret.key": None}),
        rewritten(data, **{"secret.key": security.Fernet.generate_key()}),
        rewritten(data, **{"muse.db": b"SQLite format 3\0 but not really"}),
        rewritten(data, **{"../evil.py": b"x"}),
        rewritten(data, **{"oauth/../../evil.py": b"x"}),
        rewritten(data, **{"images/evil.html": b"x"}),
    ):
        response = await restore(api, bad)
        assert response.status_code == 422, response.text
    assert len((await api.get("/api/state")).json()["bots"]) == 1
    assert not list(config.DATA_DIR.glob("before-*")) and not list(config.DATA_DIR.glob(".tmp-*"))
    assert not (config.DATA_DIR.parent / "evil.py").exists()
