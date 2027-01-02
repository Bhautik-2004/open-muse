"""Which sites bots may reach. Every site, or only the ones on the user's list."""

from collections import deque

from . import db, events

# Hosts that were turned away lately, so the user can add what a page turned out to need.
blocked: deque[str] = deque(maxlen=12)


def setting() -> dict:
    return db.setting("sites") or {"only": False, "hosts": []}


def listed() -> list[str] | None:
    """The allowed hosts, or None when every site is allowed."""
    saved = setting()
    return saved["hosts"] if saved["only"] else None


def matches(host: str, hosts: list[str]) -> bool:
    """example.com also covers its subdomains."""
    host = host.lower().rstrip(".")
    return any(host == h or host.endswith(f".{h}") for h in hosts)


def allowed(host: str) -> bool:
    hosts = listed()
    return hosts is None or matches(host, hosts)


def note_blocked(hosts: list[str]) -> None:
    new = [h for h in dict.fromkeys(hosts) if h and h not in blocked]
    blocked.extend(new)
    if new:
        events.publish("changed", what="settings")
