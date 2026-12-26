"""Single-use, destination-pinned TCP listener. Contains no resolver or admin API."""

import asyncio
import os
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tunnel
from snapshot import LIFETIME, PORT, parse, require

LIMIT = 32


def boot():
    return time.clock_gettime(time.CLOCK_BOOTTIME)


class Window:
    def __init__(self, issued):
        self.start = issued
        self.end = issued + LIFETIME
        self.deadline = boot() + self.end - time.time()

    def active(self):
        return self.start <= time.time() < self.end and boot() < self.deadline


async def dial(addresses, window):
    loop = asyncio.get_running_loop()
    for ip in addresses:
        require(window.active())
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            sock.setblocking(False)
            # Canonical IPv4 literals only. asyncio connects these numerically.
            await loop.sock_connect(sock, (ip, 443))
            return sock
        except OSError:
            sock.close()
        except BaseException:
            sock.close()
            raise
    raise ConnectionError()


async def handle(client, pins, window):
    with client:
        try:
            name, raw = await tunnel.handshake(client)
            async with asyncio.timeout(tunnel.PHASE_SECONDS):
                upstream = await dial(pins[name], window)
            with upstream:
                require(window.active())
                await asyncio.get_running_loop().sock_sendall(upstream, raw)
                await tunnel.relay(client, upstream)
        except (ValueError, OSError):
            return


async def accept(listener, pins, window, tasks):
    loop = asyncio.get_running_loop()
    while window.active():
        client, _peer = await loop.sock_accept(listener)
        if len(tasks) >= LIMIT or not window.active():
            client.close()
        else:
            handler = asyncio.create_task(handle(client, pins, window))
            tasks.add(handler)
            handler.add_done_callback(tasks.discard)
        await asyncio.sleep(0)


async def expire(window):
    while window.active():
        await asyncio.sleep(0.1)


async def serve(listener, pins, window):
    tasks = set()
    with listener:
        listener.setblocking(False)
        listener.listen(LIMIT)
        acceptor = asyncio.create_task(accept(listener, pins, window, tasks))
        timer = asyncio.create_task(expire(window))
        try:
            done, _ = await asyncio.wait(
                [acceptor, timer], return_when=asyncio.FIRST_COMPLETED
            )
            for task in done:
                task.result()
        finally:
            listener.close()
            pending = [acceptor, timer, *tasks]
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)


def main():
    # CPython can report non-ASCII SNI bytes before calling sni_callback.
    # This dedicated process must never send peer-controlled bytes to logs.
    sys.unraisablehook = lambda _event: None
    require(len(sys.argv) == 1)
    plan = parse(os.environ.get("SNAPSHOT", ""))
    window = Window(plan["issued"])
    require(window.active())
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("0.0.0.0", PORT))
        asyncio.run(serve(listener, plan["pins"], window))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, TypeError, RecursionError):
        sys.exit("Proxy unavailable")
