"""Bounded stream and checked workspace driver for one verified executor."""

import hashlib
import os
import select
import socket
import subprocess as sp
import threading
from contextlib import contextmanager

from cluster import timeout
from codex_controller import Checked, Removal
from exercise import AFTER, BEFORE, files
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
        self.clean_exit = False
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
        challenge = os.urandom(32)
        with timeout(80), child(self.target.command("check")) as p:
            write(p.stdin, challenge)
            p.stdin.close()
            raw = p.stdout.read(4097)
            # Unbuffered pipes can split the single frame.
            while len(raw) < 4097 and (more := p.stdout.read(4097 - len(raw))):
                raw += more
            require(len(raw) <= 4096 and p.wait(timeout=5) == 0)
        prefix = challenge + uid.encode() + b"\n"
        envelope = unframe(raw)
        require(envelope.startswith(prefix))
        data = envelope[len(prefix) :]
        require(decode(data) == files(AFTER))
        ws = Workspace(self.store.get(job))
        ws.snapshot()
        return Checked(uid, data, ws.tree(files(AFTER)), p.returncode)

    def remove(self, job, uid):
        require(self.uid and self.job == job and uid in (None, self.uid))
        self.clean_exit = self.target.remove(self.uid) is True
        return Removal(self.uid, True, True)
