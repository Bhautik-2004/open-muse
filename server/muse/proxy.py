"""The only way out for a computer on a closed network; see docker-compose.locked.yml.

Everything the computer sends passes through here, whichever program sent it, so the list of allowed sites holds for
the shell as well. It never connects to private addresses, and only speaks HTTP and HTTPS.
"""

import asyncio
import base64
import contextlib
import hashlib
import hmac
import ipaddress
import logging
import socket
from urllib.parse import urlsplit

from . import config, sites

log = logging.getLogger(__name__)
HEAD_LIMIT = 64 * 1024

# What the CLI engines need to think. Only open to them: they hold a password that bots cannot read.
ENGINE_HOSTS = [
    "anthropic.com", "claude.ai", "claude.com", "openai.com", "chatgpt.com", "opencode.ai", "models.dev",
    "registry.npmjs.org",
]  # fmt: skip


def engine_password() -> str:
    return hmac.new(config.COMPUTER_TOKEN.encode(), b"engine-proxy", hashlib.sha256).hexdigest()


def is_engine(headers: dict[str, str]) -> bool:
    given = headers.get("proxy-authorization", "").removeprefix("Basic ").strip()
    expected = base64.b64encode(f"engine:{engine_password()}".encode()).decode()
    return bool(config.COMPUTER_TOKEN) and hmac.compare_digest(given.encode(), expected.encode())


class Refused(Exception):
    pass


async def open_to(host: str, port: int):
    """Connect to the address that was checked, so a name cannot point elsewhere a moment later."""
    try:
        found = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        raise Refused(f"There is no site at {host}.") from None
    addresses = [f[4][0] for f in found]
    if not addresses or not all(reachable(a) for a in addresses):
        raise Refused(f"{host} is a private address, which the computer may not reach.")
    try:
        async with asyncio.timeout(15):
            return await asyncio.open_connection(addresses[0], port)
    except (OSError, TimeoutError):
        raise Refused(f"{host} did not answer.") from None


def reachable(address: str) -> bool:
    return ipaddress.ip_address(address.split("%")[0]).is_global


async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    with contextlib.suppress(OSError):
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
        if writer.can_write_eof():
            writer.write_eof()


async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    upstream = None
    try:
        async with asyncio.timeout(30):
            head = await reader.readuntil(b"\r\n\r\n")
        first, *lines = head.decode("latin-1").rstrip("\r\n").split("\r\n")
        method, target, version = first.split(" ")
        pairs = [line.partition(":") for line in lines]
        headers = {name.strip().lower(): value.strip() for name, _, value in pairs}
        tunnel = method == "CONNECT"
        parts = urlsplit(f"//{target}" if tunnel else target)
        host, port = parts.hostname, parts.port or (443 if tunnel else 80)
        if not host or (not tunnel and parts.scheme != "http"):
            raise Refused("Only HTTP and HTTPS are possible here.")
        if not (sites.allowed(host) or (is_engine(headers) and sites.matches(host, ENGINE_HOSTS))):
            sites.note_blocked([host])
            raise Refused(f"{host} is not on the list of allowed sites. Only the user can add it, in Settings.")
        up_reader, upstream = await open_to(host, port)
        if tunnel:
            writer.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
        else:
            path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
            kept = [f"{n}:{v}" for n, _, v in pairs if n.strip().lower() not in ("connection", "proxy-connection",
                    "proxy-authorization", "keep-alive")]  # fmt: skip
            # One request per connection, so the next one is checked again.
            sent = [f"{method} {path} {version}", *kept, "Connection: close", "", ""]
            upstream.write("\r\n".join(sent).encode("latin-1"))
        await asyncio.gather(pipe(reader, upstream), pipe(up_reader, writer))
    except Refused as e:
        body = f"Open Muse: {e}\n".encode()
        writer.write(
            b"HTTP/1.1 403 Blocked by Open Muse\r\nContent-Type: text/plain; charset=utf-8\r\n"
            b"Connection: close\r\nContent-Length: " + str(len(body)).encode() + b"\r\n\r\n" + body
        )
    except (ValueError, OSError, TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
        pass  # not a request, or the other side left
    finally:
        for w in filter(None, (writer, upstream)):
            with contextlib.suppress(OSError):
                w.close()


async def start(port: int, host: str = "0.0.0.0") -> asyncio.Server:
    server = await asyncio.start_server(handle, host, port, limit=HEAD_LIMIT)
    log.info("the computer goes online through port %s", port)
    return server
