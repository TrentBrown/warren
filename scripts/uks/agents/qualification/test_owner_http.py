"""Actual HTTP parser, fixed-size owner replies and no network or credentials."""

import http.client
import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from offline import owner_lab
from owner_fixture import FixtureOwner, not_found
from owner_transport import PATH
from wire import Refused


def exchange(headers, raw):
    stream = io.BytesIO(b"HTTP/1.1 404 Not Found\r\n" + headers + b"\r\n" + raw)
    sock = Mock()
    sock.makefile.return_value = stream
    response = http.client.HTTPResponse(sock)
    response.begin()
    with (
        patch.object(owner_lab.ssl, "create_default_context"),
        patch.object(http.client, "HTTPSConnection") as factory,
    ):
        client = factory.return_value
        client.getresponse.return_value = response
        try:
            return owner_lab.request("GET", PATH)
        finally:
            client.close.assert_called_once_with()


def length(n):
    return f"Content-Length: {n}\r\n".encode()


class FramedOwner(FixtureOwner):
    def __init__(self, short):
        super().__init__()
        self.short = short

    def request(self, method, path, body=None):
        status, result = super().request(method, path, body)
        if status == 404 and self.deleted and self.reads == 2:
            raw = json.dumps(result).encode()
            return exchange(length(len(raw) + int(self.short)), raw)
        return status, result


class OwnerHttp(unittest.TestCase):
    def test_complete_and_limit(self):
        raw = json.dumps(not_found()).encode()
        for body in (raw, raw.ljust(16384)):
            self.assertEqual(exchange(length(len(body)), body), (404, not_found()))

    def test_incomplete_or_ambiguous(self):
        raw = json.dumps(not_found()).encode()
        header = length(len(raw))
        for headers, body in [
            (length(len(raw) + 1), raw),
            (length(16385), raw.ljust(16385)),
            (length(16386), raw.ljust(16385) + b"!"),
            (header + header, raw),
            (header + length(len(raw) + 1), raw),
            (b"", raw),
            (b"Content-Length: invalid\r\n", raw),
            (b"Transfer-Encoding: chunked\r\n" + header, raw),
            (header + b"Content-Encoding: gzip\r\n", raw),
        ]:
            with self.subTest(headers=headers), self.assertRaises(Refused):
                exchange(headers, body)


if __name__ == "__main__":
    unittest.main()
