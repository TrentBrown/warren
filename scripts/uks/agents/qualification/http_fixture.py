"""Drive the lab clients through the real HTTP parser using only memory."""

import http.client
import io
from contextlib import ExitStack, contextmanager
from unittest.mock import Mock, patch

CHUNKED = b"Transfer-Encoding: chunked\r\n"


def length(n):
    return f"Content-Length: {n}\r\n".encode()


def fixed(raw):
    return length(len(raw)), raw


def chunk(raw):
    return f"{len(raw):X}\r\n".encode() + raw + b"\r\n"


@contextmanager
def replies(*frames, status=404):
    with (
        ExitStack() as stack,
        patch("ssl.create_default_context"),
        patch("http.client.HTTPSConnection") as factory,
    ):
        responses = []
        for headers, body in frames:
            sock = Mock()
            start = f"HTTP/1.1 {status} Test\r\n".encode()
            sock.makefile.return_value = io.BytesIO(start + headers + b"\r\n" + body)
            response = stack.enter_context(http.client.HTTPResponse(sock))
            response.begin()
            responses.append(response)
        client = factory.return_value
        client.getresponse.side_effect = responses
        try:
            yield responses
        finally:
            assert client.close.call_count == client.getresponse.call_count
