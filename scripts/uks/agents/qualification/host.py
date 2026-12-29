"""Host the narrow Phase 4 client and one private stream to a verified executor."""

import json
import os
import select

from cluster import timeout
from codex_protocol import CWD
from exercise import MARKS, read_json
from isolation import app
from transport import child, write
from wire import require


class Client:
    def __init__(self, process, conn, broken):
        self.p = process
        self.conn = conn
        self.broken = broken
        self.budget = 8 << 20
        self.buffer = b""

    def send(self, frame):
        require(not self.broken.is_set())
        write(self.p.stdin, json.dumps(frame).encode() + b"\n")

    def read(self):
        while b"\n" not in self.buffer:
            require(not self.conn.owner.store.get(self.conn.owner.job)["stop"])
            require(
                not self.broken.is_set()
                and self.budget > 0
                and len(self.buffer) < 1 << 20
            )
            ready, _, _ = select.select([self.p.stdout], [], [], 1)
            if ready:
                data = self.p.stdout.read(65536)
                require(data, "disconnected")
                self.buffer += data
                self.budget -= len(data)
        raw, self.buffer = self.buffer.split(b"\n", 1)
        require(not self.broken.is_set() and self.budget >= 0 and len(raw) <= 1 << 20)
        frame = read_json(raw)
        require("error" not in frame and not ("id" in frame and "method" in frame))
        return frame

    def rpc(self, frame, initialize=False):
        self.send(frame)
        for _ in range(256):
            reply = self.read()
            if "id" in reply:
                require(reply["id"] == frame["id"] and "result" in reply)
                return reply if initialize else self.conn.response(reply)
            require(reply["method"] not in ("turn/completed", "error"))
        raise ValueError()

    def initialize(self, port, secret):
        self.rpc(
            {
                "id": 1,
                "method": "initialize",
                "params": {
                    "clientInfo": {"name": "warren", "version": "1"},
                    "capabilities": {"experimentalApi": True},
                },
            },
            True,
        )
        self.send({"method": "initialized", "params": {}})
        self.rpc(
            {
                "id": 2,
                "method": "environment/add",
                "params": {
                    "environmentId": self.conn.uid,
                    "execServerUrl": f"ws://127.0.0.1:{port}",
                    "authBearerToken": secret,
                    "connectTimeoutMs": 5000,
                },
            },
            True,
        )

    def exercise(self):
        start = self.conn.request(
            {"id": 3, "method": "thread/start", "params": {"cwd": CWD}}
        )
        start["params"].update(approvalPolicy="never")
        self.rpc(start)
        args = {
            "cwd": CWD,
            "threadId": self.conn.thread,
            "input": [{"type": "text", "text": "fixed local qualification"}],
        }
        turn = self.conn.request({"id": 4, "method": "turn/start", "params": args})
        turn["params"].update(
            approvalPolicy="never",
            sandboxPolicy={"type": "externalSandbox", "networkAccess": "enabled"},
        )
        self.rpc(turn)
        for _ in range(512):
            frame = self.read()
            require("id" not in frame and frame["method"] != "error")
            if frame["method"] == "turn/completed":
                require(frame["params"]["turn"]["status"] == "completed")
                self.conn.completed(frame)
                return
        raise ValueError()


def run_turn(owner, binary, directory):
    token = os.urandom(32).hex()
    connection = owner.attach("direct")
    try:
        with (
            timeout(150),
            owner.driver.tunnel(directory, token) as broken,
            child(app(binary, directory, connection.uid)) as p,
        ):
            port = int(p.stdout.readline(10))
            require(0 < port < 65536)
            client = Client(p, connection, broken)
            client.initialize(port, token)
            client.exercise()
            receipt = read_json((directory / "verified").read_bytes())
            require(
                receipt["uid"] == connection.uid
                and len(receipt["calls"]) == len(set(receipt["calls"])) == len(MARKS)
            )
            require(not broken.is_set() and p.poll() is None)
        connection.detach()
        require(owner.active is None and owner.driver.closed)
        owner.driver.turn_verified = True
        return receipt
    except BaseException:
        connection.transport_lost()
        raise
