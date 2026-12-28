"""In-process pub/sub that feeds the UI's event stream."""

import asyncio

_subscribers: set[asyncio.Queue] = set()


def publish(type: str, **data) -> None:
    for queue in list(_subscribers):
        try:
            queue.put_nowait({"type": type, **data})
        except asyncio.QueueFull:
            # A stalled client: drop it. The browser reconnects and refetches.
            _subscribers.discard(queue)
            while not queue.empty():
                queue.get_nowait()
            queue.put_nowait(None)


def subscribe() -> asyncio.Queue:
    queue: asyncio.Queue = asyncio.Queue(maxsize=2000)
    _subscribers.add(queue)
    return queue


def unsubscribe(queue: asyncio.Queue) -> None:
    _subscribers.discard(queue)
