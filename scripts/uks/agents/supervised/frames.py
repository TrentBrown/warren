"""One private app-server stdio connection. No protocol logging or retries."""

import json
import os
import select
import time
from collections import deque

from exercise import read_json
from wire import require

from .account import before_device
from .thread_evidence import ThreadEvidence
from .turn_record import turn_record

FRAME = 1 << 20


class Frames:
    def __init__(self, process, stopped, seconds):
        self.process = process
        self.stopped = stopped
        self.deadline = time.monotonic() + seconds
        self.buffer = bytearray()
        self.budget = 16 * FRAME
        self.sequence = 10
        self.early = deque()
        self.bindings = ThreadEvidence()
        self.observe = before_device
        for stream in (process.stdin, process.stdout):
            os.set_blocking(stream.fileno(), False)

    def guard(self):
        require(not self.stopped())
        require(time.monotonic() < self.deadline)

    def ready(self, stream, writing=False):
        while True:
            self.guard()
            # A response can share a pipe read with a newer account refusal.
            # Before writing, process all queued events, including partial frames.
            if writing and self.buffer:
                self.idle_notice()
                continue
            r, w = ([self.process.stdout], [stream]) if writing else ([stream], [])
            readable, writable, _ = select.select(r, w, [], 0.1)
            if writing and readable:
                self.idle_notice()
                continue
            if readable or writable:
                self.guard()
                return stream.fileno()

    def send(self, frame):
        require(not self.early)
        data = memoryview(json.dumps(frame, allow_nan=False).encode() + b"\n")
        require(len(data) <= FRAME)
        while data:
            count = os.write(self.ready(self.process.stdin, True), data)
            require(count > 0)
            data = data[count:]

    def incoming(self):
        self.guard()
        while b"\n" not in self.buffer:
            require(len(self.buffer) < FRAME and self.budget > 0)
            data = os.read(self.ready(self.process.stdout), 65536)
            self.budget -= len(data)
            require(data and self.budget >= 0)
            self.buffer.extend(data)
        pos = self.buffer.index(10)
        require(0 < pos < FRAME)
        obj = read_json(bytes(self.buffer[:pos]).decode("utf-8"))
        # ASCII escapes would hide lone surrogates, even in nested keys.
        json.dumps(obj, ensure_ascii=False, allow_nan=False).encode("utf-8")
        del self.buffer[: pos + 1]
        require(type(obj) is dict and "error" not in obj)
        if "id" in obj:
            require(type(obj["id"]) is int and "method" not in obj)
            require(type(obj["result"]) is dict)
        else:
            require(type(obj["method"]) is str and "result" not in obj)
            require(type(obj["params"]) is dict and obj["method"] != "error")
            if obj["method"] in ("turn/started", "turn/completed"):
                turn_record(
                    obj["params"].get("turn"),
                    completed=obj["method"] == "turn/completed",
                )
            self.bindings.notice(obj["method"], obj["params"])
            self.observe(obj)
        return obj

    def read(self):
        self.guard()
        value = self.early.popleft() if self.early else self.incoming()
        require("id" not in value)
        return value

    def idle_notice(self):
        obj = self.read()
        require(not obj["method"].startswith(("item/", "turn/")))

    def rpc(self, frame, *, after_send=None):
        self.bindings.check(frame["params"])
        self.send(frame)
        self.bindings.sent(frame)
        # Install any phase change only after the entire request is on the
        # wire. Draining an older event must still use the earlier observer.
        if after_send is not None:
            self.observe = after_send
        while True:
            obj = self.incoming()
            if "id" in obj:
                require(obj["id"] == frame["id"])
                self.bindings.reply(frame["method"], obj["result"])
                if frame["method"] == "turn/start":
                    turn_record(obj["result"].get("turn"), completed=False)
                    self.bindings.turn_time(obj["result"]["turn"])
                return obj
            if frame["method"] == "turn/start":
                # Replay the entire interval in order against the acknowledged
                # turn, independent of method namespace. A late reply cannot
                # hide a conflicting thread event or account refusal.
                require(len(self.early) < 512)
                self.early.append(obj)
            else:
                require(not obj["method"].startswith(("item/", "turn/")))

    def ask(self, method, *, after_send=None, **params):
        self.sequence += 1
        frame = dict(method=method, params=params, id=self.sequence)
        return self.rpc(frame, after_send=after_send)["result"]

    def initialize(self):
        self.ask(
            "initialize",
            clientInfo=dict(name="warren", version="1"),
            capabilities=dict(experimentalApi=True),
        )
        self.send({"method": "initialized", "params": {}})

    def finish(self):
        # No leftover RPC or unhandled requests can be mistaken for success.
        require(not self.buffer and not self.early)
        self.process.stdin.close()
        require(not os.read(self.ready(self.process.stdout), 1))
        require(self.process.wait(timeout=5) == 0)
