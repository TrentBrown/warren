"""Strict single-response framing shared by the offline lab and Pod readback."""

import re
from contextlib import closing
from dataclasses import dataclass

from exercise import read_json
from wire import require


def chunks(stream, limit):
    # The pinned API sends plain chunks without extensions or trailers.
    # HTTPResponse.read() tolerates EOF in place of the final blank line.
    body = bytearray()
    while True:
        line = stream.readline(20)
        require(re.fullmatch(rb"[0-9a-fA-F]{1,16}\r\n", line))
        size = int(line, 16)
        require(size <= limit - len(body))
        if not size:
            require(stream.read(2) == b"\r\n")
            return bytes(body)
        data = stream.read(size)
        require(len(data) == size and stream.read(2) == b"\r\n")
        body.extend(data)


def read_reply(response, *, limit, allow_chunks):
    headers = response.headers
    require(not headers.defects and "Content-Encoding" not in headers)
    require("Trailer" not in headers)
    transfer = headers.get_all("Transfer-Encoding", [])
    lengths = headers.get_all("Content-Length", [])
    # Each client requests Connection: close and sends only one request. Read
    # the framed bytes from the parser's buffered stream before JSON decoding.
    stream = response.fp
    if transfer:
        require(allow_chunks and response.chunked and not lengths)
        require(len(transfer) == 1 and transfer[0].lower() == "chunked")
        raw = chunks(stream, limit)
    else:
        size = response.length
        require(not response.chunked and type(size) is int and 0 < size <= limit)
        require(lengths == [str(size)])
        raw = stream.read(size)
        require(len(raw) == size)
    require(raw and stream.read(1) == b"")
    return read_json(raw)


@dataclass(frozen=True)
class LabRequest:
    method: str
    path: str
    body: bytes | None
    headers: dict[str, str]


def exchange(client, request, *, limit, allow_chunks):
    with closing(client):
        client.request(
            request.method,
            request.path,
            request.body,
            request.headers | {"Connection": "close"},
        )
        with closing(client.getresponse()) as response:
            return response.status, read_reply(
                response, limit=limit, allow_chunks=allow_chunks
            )
