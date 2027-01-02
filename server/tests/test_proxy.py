"""The way out of a closed network."""

import asyncio
import base64

import pytest

from muse import config, db, proxy, sites


@pytest.fixture
async def site():
    """A web server that answers with the request it got."""
    got = []

    async def answer(reader, writer):
        got.append((await reader.readuntil(b"\r\n\r\n")).decode())
        writer.write(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi")
        await writer.drain()
        writer.close()

    server = await asyncio.start_server(answer, "127.0.0.1", 0)
    yield server.sockets[0].getsockname()[1], got
    server.close()


@pytest.fixture
async def ask(api, site, monkeypatch):
    monkeypatch.setattr(config, "COMPUTER_TOKEN", "secret")
    monkeypatch.setattr(sites, "blocked", sites.deque(maxlen=12))
    lookups = {}

    async def getaddrinfo(host, port, **_):
        address = lookups.get(host, "127.0.0.1")
        return [(0, 0, 0, "", (address, port))]

    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
    monkeypatch.setattr(proxy, "reachable", lambda a: a == "127.0.0.1")
    server = await proxy.start(0, "127.0.0.1")
    port = server.sockets[0].getsockname()[1]

    async def send(text, after=""):
        reader, writer = await asyncio.open_connection("127.0.0.1", port)
        writer.write(text.encode())
        answer = b""
        if after:
            answer = await reader.readuntil(b"\r\n\r\n")
            writer.write(after.encode())
        answer += await asyncio.wait_for(reader.read(), 5)
        writer.close()
        return answer.decode()

    send.lookups = lookups
    yield send
    server.close()


async def test_plain_and_tunnelled(ask, site):
    port, got = site
    assert (
        await ask(f"GET http://a.test:{port}/x?y=1 HTTP/1.1\r\nHost: a.test\r\nProxy-Authorization: p\r\n\r\n")
    ).endswith("hi")
    assert (
        got[0].startswith("GET /x?y=1 HTTP/1.1")
        and "Proxy-Authorization" not in got[0]
        and "Connection: close" in got[0]
    )
    answer = await ask(f"CONNECT a.test:{port} HTTP/1.1\r\n\r\n", "GET /inside HTTP/1.1\r\n\r\n")
    assert "200 Connection" in answer and answer.endswith("hi") and "/inside" in got[1]


async def test_only_listed_sites(ask, site):
    port, got = site
    db.set_setting("sites", {"only": True, "hosts": ["a.test"]})
    assert "403" in await ask(f"CONNECT b.test:{port} HTTP/1.1\r\n\r\n")
    assert "200" in await ask(f"CONNECT www.a.test:{port} HTTP/1.1\r\n\r\n", "GET / HTTP/1.1\r\n\r\n")
    assert list(sites.blocked) == ["b.test"]
    engine = base64.b64encode(f"engine:{proxy.engine_password()}".encode()).decode()
    model = f"CONNECT api.anthropic.com:{port} HTTP/1.1\r\n"
    assert "403" in await ask(f"{model}\r\n")  # bots do not get to use the engines' way out
    assert "403" in await ask(f"{model}Proxy-Authorization: Basic {base64.b64encode(b'engine:x').decode()}\r\n\r\n")
    assert "200" in await ask(f"{model}Proxy-Authorization: Basic {engine}\r\n\r\n", "GET / HTTP/1.1\r\n\r\n")


async def test_private_addresses_and_nonsense(ask, site):
    ask.lookups["router.test"] = "192.168.1.1"
    assert "private address" in await ask("GET http://router.test/ HTTP/1.1\r\n\r\n")
    assert "403" in await ask("GET ftp://a.test/ HTTP/1.1\r\n\r\n")
    assert await ask("hello\r\n\r\n") == ""


@pytest.mark.parametrize("address", ["127.0.0.1", "10.0.0.1", "169.254.169.254", "172.17.0.1", "::1", "fe80::1%eth0"])
def test_what_is_private(address):
    assert not proxy.reachable(address)


def test_what_is_public():
    assert proxy.reachable("1.1.1.1")
