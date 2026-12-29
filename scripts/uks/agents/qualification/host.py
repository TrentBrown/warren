"""Host the narrow Phase 4 client and one private stream to a verified executor."""

import hashlib
import json
import os
import select
import socket
import subprocess as sp
import threading
from contextlib import contextmanager

from cluster import timeout
from codex_controller import Checked, Removal
from codex_protocol import CWD
from exercise import AFTER, BEFORE, MARKS, files
from isolation import app
from wire import Refused, decode, require, unframe
from workspace import Workspace


@contextmanager
def child(args):
    with sp.Popen(
        args,
        stdin=sp.PIPE,
        stdout=sp.PIPE,
        stderr=sp.DEVNULL,
        env={"PATH": os.environ["PATH"], "LANG": "C.UTF-8", "HOME": "/nonexistent"},
        bufsize=0,
    ) as p:
        try:
            yield p
        finally:
            if p.poll() is None:
                p.kill()
                p.wait(timeout=5)


def forward(listener, process, broken):
    try:
        client, _ = listener.accept()
        with client:
            listener.close()
            client.settimeout(10)
            budget = 32 << 20
            while budget > 0:
                ready, _, _ = select.select([client, process.stdout], [], [], 60)
                require(ready)
                for src in ready:
                    data = (
                        client.recv(65536)
                        if src == client
                        else process.stdout.read(65536)
                    )
                    if not data:
                        return
                    budget -= len(data)
                    if src == client:
                        write(process.stdin, data)
                    else:
                        client.sendall(data)
    except (OSError, ValueError, Refused):
        return
    finally:
        broken.set()
        process.stdin.close()


def write(stream, data):
    while data:
        size = stream.write(data)
        require(size)
        data = data[size:]


class Driver:
    def __init__(self, store, target):
        self.store = store
        self.target = target
        self.job = None
        self.uid = None
        self.busy = False

    def provision(self, job, payload):
        require(self.job is None and decode(payload) == files(BEFORE))
        self.job = job
        self.payload = payload
        try:
            self.uid = self.target.create(job)
        except BaseException:
            # Only a UID from this creation attempt may be reconciled.
            self.uid = self.target.uid
            raise
        return self.uid

    def identity(self, job):
        require(self.uid and job == self.job and self.target.identity() == self.uid)
        return self.uid

    @contextmanager
    def tunnel(self, link, secret):
        uid = self.identity(self.job)
        self.busy = True
        with (
            socket.socket(socket.AF_UNIX) as listener,
            child(self.target.command("serve")) as p,
        ):
            listener.bind(str(link / "worker"))
            listener.listen(1)
            listener.settimeout(20)
            require(p.stdout.readline(90) == f"READY {uid}\n".encode())
            write(p.stdin, self.payload + hashlib.sha256(secret.encode()).digest())
            require(p.stdout.readline(30) == b"TUNNEL\n")
            broken = threading.Event()
            thread = threading.Thread(
                target=forward, args=(listener, p, broken), daemon=True
            )
            thread.start()
            try:
                yield broken
            finally:
                thread.join(3)
                if thread.is_alive():
                    p.kill()
                    thread.join(22)
                require(not thread.is_alive() and p.wait(timeout=5) == 0)
        self.busy = False

    def check(self, job, uid):
        require(not self.busy and self.identity(job) == uid)
        with timeout(80), child(self.target.command("check")) as p:
            p.stdin.close()
            raw = p.stdout.read(4097)
            # Unbuffered pipes can split the single frame.
            while len(raw) < 4097 and (more := p.stdout.read(4097 - len(raw))):
                raw += more
            require(len(raw) <= 4096 and p.wait(timeout=5) == 0)
        data = unframe(raw)
        require(decode(data) == files(AFTER))
        ws = Workspace(self.store.get(job))
        ws.snapshot()
        return Checked(uid, data, ws.tree(files(AFTER)), p.returncode)

    def remove(self, job, uid):
        require(self.uid and self.job == job and uid in (None, self.uid))
        self.target.remove(self.uid)
        return Removal(self.uid, True, True)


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
        frame = json.loads(raw)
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
            dict(
                id=1,
                method="initialize",
                params=dict(
                    clientInfo=dict(name="warren", version="1"),
                    capabilities=dict(experimentalApi=True),
                ),
            ),
            True,
        )
        self.send(dict(method="initialized", params={}))
        self.rpc(
            dict(
                id=2,
                method="environment/add",
                params=dict(
                    environmentId=self.conn.uid,
                    execServerUrl=f"ws://127.0.0.1:{port}",
                    authBearerToken=secret,
                    connectTimeoutMs=5000,
                ),
            ),
            True,
        )

    def exercise(self):
        start = self.conn.request(
            dict(id=3, method="thread/start", params=dict(cwd=CWD))
        )
        start["params"].update(approvalPolicy="never")
        self.rpc(start)
        args = dict(
            cwd=CWD,
            threadId=self.conn.thread,
            input=[dict(type="text", text="fixed local qualification")],
        )
        turn = self.conn.request(dict(id=4, method="turn/start", params=args))
        turn["params"].update(
            approvalPolicy="never",
            sandboxPolicy=dict(type="externalSandbox", networkAccess="enabled"),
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
        with timeout(150), owner.driver.tunnel(directory, token) as broken:
            with child(app(binary, directory, connection.uid)) as p:
                port = int(p.stdout.readline(10))
                require(0 < port < 65536)
                client = Client(p, connection, broken)
                client.initialize(port, token)
                client.exercise()
                receipt = json.loads((directory / "verified").read_bytes())
                require(
                    receipt["uid"] == connection.uid
                    and len(receipt["calls"])
                    == len(set(receipt["calls"]))
                    == len(MARKS)
                )
                require(not broken.is_set() and p.poll() is None)
        connection.detach()
        return receipt
    except BaseException:
        connection.transport_lost()
        raise
