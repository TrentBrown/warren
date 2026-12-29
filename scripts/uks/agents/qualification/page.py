"""One loopback GET of the synthetic page and bounded private stream records."""

import http.client
import os
import socket
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from exercise import AFTER, ROOT
from wire import require

REQUEST = "/tmp/warren-browser.sock"
DATA, PAGE, ACK = b"D", b"P", b"A"


def packet(kind, data):
    require(kind in (DATA, PAGE, ACK) and 0 < len(data) <= 65536)
    return kind + struct.pack(">I", len(data)) + data


def exact(fd, size):
    result = bytearray()
    while len(result) < size:
        chunk = os.read(fd, size - len(result))
        require(chunk)
        result.extend(chunk)
    return bytes(result)


def receive(fd):
    kind = os.read(fd, 1)
    if not kind:
        return None, b""
    size = int.from_bytes(exact(fd, 4), "big")
    require(kind in (DATA, PAGE, ACK) and 0 < size <= 65536)
    return kind, exact(fd, size)


def fetch():
    """Run both ends of the single-request HTTP fixture in the worker."""
    with socket.create_server(("127.0.0.1", 0)) as server:
        server.settimeout(3)
        port = server.getsockname()[1]
        client = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            client.request("GET", "/", headers={"Connection": "close"})
            conn, _ = server.accept()
            with conn, conn.makefile("rb") as request:
                conn.settimeout(3)
                require(conn.getpeername() == client.sock.getsockname())
                require(request.readline(128) == b"GET / HTTP/1.1\r\n")
                for _ in range(8):
                    header = request.readline(256)
                    require(header.endswith(b"\r\n"))
                    if header == b"\r\n":
                        break
                else:
                    raise ValueError()
                with (ROOT / "index.html").open("rb") as page:
                    body = page.read(len(AFTER) + 1)
                require(body == AFTER)
                conn.sendall(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n"
                    + f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode()
                    + body
                )
            with client.getresponse() as response:
                received = response.read(len(AFTER) + 1)
                require(response.status == 200 and received == AFTER)
                return received
        finally:
            client.close()


if __name__ == "__main__":
    with socket.socket(socket.AF_UNIX) as page:
        page.settimeout(20)
        page.connect(REQUEST)
        page.sendall(fetch())
        page.shutdown(socket.SHUT_WR)
        require(page.recv(2) == ACK)
