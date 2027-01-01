"""Cancellable worker startup framing."""

import hashlib
import os
import select

from wire import require


def handshake(process, uid, payload, secret, stopped):
    """Poll cancellation across partial reads and writes before forwarding."""

    def ready(stream, sending=False):
        reads, writes = ([], [stream]) if sending else ([stream], [])
        while True:
            if stopped:
                require(not stopped())
            r, w, _ = select.select(reads, writes, [], 0.1)
            if r or w:
                if stopped:
                    require(not stopped())
                return stream.fileno()

    def expect(data):
        for byte in data:
            require(os.read(ready(process.stdout), 1) == bytes([byte]))

    expect(f"READY {uid}\n".encode())
    data = memoryview(payload + hashlib.sha256(secret.encode()).digest())
    while data:
        n = os.write(ready(process.stdin, True), data[:4096])
        require(n > 0)
        data = data[n:]
    expect(b"TUNNEL\n")
