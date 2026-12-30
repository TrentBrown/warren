"""Actual HTTP parser, fixed-size owner replies and no network or credentials."""

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from http_fixture import CHUNKED, chunk, length, replies
from offline import owner_lab
from owner_fixture import FixtureOwner, not_found
from owner_transport import PATH
from wire import Refused


def exchange(headers, raw):
    with replies((headers, raw)) as frames:
        try:
            return owner_lab.request("GET", PATH)
        finally:
            assert frames[0].closed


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
            (header, raw + b"!"),
            (CHUNKED, chunk(raw) + chunk(b"")),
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
