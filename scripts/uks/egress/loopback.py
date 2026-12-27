"""Loopback sockets, disposable certificates and a controlled dial target."""

import asyncio
import contextlib
import socket
import ssl
import subprocess
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import proxy
import tunnel
from test_plan import plan

API = "api.anthropic.com"
WIRE = b"CONNECT api.anthropic.com:443 HTTP/1.1\r\nHost: api.anthropic.com:443\r\nProxy-Connection: Keep-Alive\r\n\r\n"


def client_bytes(name):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    outgoing = ssl.MemoryBIO()
    client = ctx.wrap_bio(ssl.MemoryBIO(), outgoing, server_hostname=name)
    with contextlib.suppress(ssl.SSLWantReadError):
        client.do_handshake()
    return outgoing.read()


def certificate(folder):
    cert, key = folder / "cert", folder / "key"
    subprocess.run(
        [
            "openssl",
            "req",
            "-new",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=" + API,
            "-addext",
            "subjectAltName=DNS:" + API,
            "-keyout",
            key,
            "-out",
            cert,
        ],
        check=True,
        stderr=subprocess.DEVNULL,
    )
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.load_cert_chain(cert, key)
    return server, ssl.create_default_context(cafile=str(cert))


class Loopback(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.loop = asyncio.get_running_loop()
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        self.addr = listener.getsockname()
        self.calls = []
        self.window = proxy.Window(int(time.time()))
        self.server = asyncio.create_task(
            proxy.serve(listener, plan()["pins"], self.window)
        )
        self.addAsyncCleanup(self.close)
        await asyncio.sleep(0)
        self.connect = self.loop.sock_connect
        self.upstream = None
        self.enterContext(patch.object(self.loop, "sock_connect", self.route))

    async def route(self, sock, addr):
        if addr == self.addr:
            return await self.connect(sock, addr)
        self.calls.append(addr)
        if self.upstream is None:
            raise ConnectionRefusedError()
        return await self.connect(sock, self.upstream)

    async def close(self):
        self.server.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self.server

    async def open(self):
        r, w = await asyncio.open_connection(*self.addr)
        self.addCleanup(w.close)
        return r, w

    async def start(self):
        reader, writer = await self.open()
        writer.write(WIRE[:14])
        await writer.drain()
        await asyncio.sleep(0.01)
        writer.write(WIRE[14:])
        self.assertEqual(await reader.readuntil(b"\r\n\r\n"), tunnel.OK)
        return reader, writer
