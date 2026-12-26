"""Protocol, timeout and continuity tests for the real proxy listener."""

import asyncio
import ssl
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import proxy
import tunnel
from loopback import API, WIRE, Loopback, certificate, client_bytes


class Transport(Loopback):
    async def test_preface_budget_even_if_parser_needs_more(self):
        # Simulate an incomplete handshake without relying on OpenSSL's
        # independent buffer limits. A peer must not hold us until timeout.
        self.assertEqual(tunnel.HELLO_LIMIT, 65536)
        with patch.object(ssl, "SSLContext") as context:
            observer = context.return_value.wrap_bio.return_value
            observer.do_handshake.side_effect = ssl.SSLWantReadError()
            r, w = await self.start()
            w.write(b"x" * 65536)
            self.assertEqual(await asyncio.wait_for(r.read(1), 2), b"")
            self.assertTrue(observer.do_handshake.called)
        self.assertFalse(self.calls)

    async def test_pending_dial_times_out(self):
        cancelled = asyncio.Event()

        async def stall(*args):
            try:
                await asyncio.Future()
            finally:
                cancelled.set()

        r, w = await self.start()
        with (
            patch.object(tunnel, "PHASE_SECONDS", 0.2),
            patch.object(proxy, "dial", stall),
        ):
            w.write(client_bytes(API))
            await asyncio.wait_for(cancelled.wait(), 2)
            self.assertEqual(await asyncio.wait_for(r.read(1), 1), b"")

    async def test_tls_roundtrip(self):
        payload = bytes(range(256)) * 1024

        async def echo(r, w):
            try:
                w.write(await r.readexactly(len(payload)))
                await w.drain()
            finally:
                w.close()

        with tempfile.TemporaryDirectory() as folder:
            server, client = certificate(Path(folder))
            async with await asyncio.start_server(
                echo, "127.0.0.1", 0, ssl=server
            ) as service:
                self.upstream = service.sockets[0].getsockname()
                async with asyncio.timeout(5):
                    r, w = await self.start()
                    self.assertFalse(self.calls)
                    await w.start_tls(client, server_hostname=API)
                    w.write(payload)
                    await w.drain()
                    self.assertEqual(await r.readexactly(len(payload)), payload)
                    self.assertEqual(self.calls, [("1.1.1.1", 443)])
                    w.close()
                    await w.wait_closed()

    async def test_refusals_before_dial(self):
        for target in (
            b"GET",
            b"CONNECT 1.1.1.1:443",
            b"CONNECT github.com:443",
            b"CONNECT api.anthropic.com:80",
            b"CONNECT api.anthropic.com.attacker.invalid:443",
            b"CONNECT api.anthropic.com:443@localhost:443",
        ):
            with self.assertRaises(ValueError):
                tunnel.authority(
                    target + b" HTTP/1.1\r\nHost: api.anthropic.com:443\r\n\r\n"
                )
        for extra in (
            b"Host: api.anthropic.com:443",
            b"Proxy-Authorization: sentinel",
            b"Content-Length: 0",
            b"Transfer-Encoding: chunked",
            b" Proxy-Connection: close",
            b"Proxy-Connection: close\r\nProxy-Connection: close",
            b"Host: bad\x00",
            b"x" * 8200,
        ):
            r, w = await self.open()
            w.write(WIRE.split(b"Proxy-Connection")[0] + extra + b"\r\n\r\n")
            self.assertEqual(
                await asyncio.wait_for(r.readuntil(b"\r\n\r\n"), 2), tunnel.DENIED
            )
        for raw in (
            client_bytes("127.0.0.1"),  # IP literals omit SNI.
            client_bytes("claude.ai"),
            b"plain text",
            b"\x16\x03\x01\xff\xff",
        ):
            r, w = await self.start()
            w.write(raw)
            self.assertEqual(await asyncio.wait_for(r.read(1), 2), b"")
        self.assertFalse(self.calls)

    async def test_fragmented_hello_and_dial_failure(self):
        r, w = await self.start()
        hello = client_bytes(API)
        w.write(hello[:25])
        await asyncio.sleep(0.03)
        self.assertFalse(self.calls)
        w.write(hello[25:])
        self.assertEqual(await asyncio.wait_for(r.read(1), 2), b"")
        self.assertEqual(self.calls, [("1.1.1.1", 443)])

    async def test_timeout_and_interruption(self):
        with patch.object(tunnel, "PHASE_SECONDS", 0.15):
            r, _ = await self.open()
            self.assertEqual(await asyncio.wait_for(r.read(1), 1), b"")
            r, _ = await self.start()
            self.assertEqual(await asyncio.wait_for(r.read(1), 1), b"")
            _, w = await self.start()
            w.close()
            await w.wait_closed()
        self.assertFalse(self.calls)

    async def test_expiry_closes_active_and_pending(self):
        async def wait_peer(r, w):
            try:
                await r.readexactly(1)
                w.write(b"ack")
                await w.drain()
                await r.read()
            finally:
                w.close()

        async with await asyncio.start_server(wait_peer, "127.0.0.1", 0) as service:
            self.upstream = service.sockets[0].getsockname()
            r, w = await self.start()
            w.write(client_bytes(API))
            self.assertEqual(await asyncio.wait_for(r.readexactly(3), 2), b"ack")
            pending, _ = await self.open()
            self.window.deadline = proxy.boot()
            await asyncio.wait_for(self.server, 1)
            for reader in (r, pending):
                self.assertEqual(await asyncio.wait_for(reader.read(1), 1), b"")
            with self.assertRaises(OSError):
                await self.open()

    async def test_capacity_and_reuse(self):
        _, first = await self.start()
        for _ in range(31):
            await self.start()
        r, _ = await self.open()
        self.assertEqual(await asyncio.wait_for(r.read(1), 1), b"")
        first.close()
        await first.wait_closed()
        await asyncio.sleep(0.05)
        await self.start()
        self.assertFalse(self.calls)

    def test_wall_expiry(self):
        with patch.object(proxy.time, "time", return_value=self.window.end):
            self.assertFalse(self.window.active())


if __name__ == "__main__":
    unittest.main()
