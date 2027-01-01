"""Bounded stream and checked workspace driver for one verified executor."""

import os
import select
import socket
import subprocess as sp
import threading
from contextlib import contextmanager

from cluster import timeout
from codex_controller import Checked, Removal
from handshake import handshake
from exercise import AFTER, BEFORE, browser_proof, files
from restricted import RestrictedRemote
from targets import Local, Remote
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


def forward(listener, process, broken, closed):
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
                    if src == client:
                        data = client.recv(65536)
                        if not data:
                            closed.set()
                            return
                        write(process.stdin, data)
                    else:
                        data = process.stdout.read(65536)
                        require(data)
                        client.sendall(data)
                    budget -= len(data)
                    require(budget > 0)
    except (OSError, ValueError, Refused, sp.SubprocessError):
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
        require(type(target) in (Local, Remote, RestrictedRemote))
        if type(target) is RestrictedRemote:
            require(target.worker.store is store)
        self.store = store
        self.target = target
        self.job = None
        self.clean_exit = False
        self.uid = None
        self.busy = False
        self.stopped = None
        self.forwarding = threading.Event()
        self.closed = False
        self.turn_verified = False
        self.browser_checked = False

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
        require(self.uid and job == self.job)
        require(self.target.identity() == self.uid)
        return self.uid

    @contextmanager
    def tunnel(self, link, secret, stopped=None):
        with socket.socket(socket.AF_UNIX) as listener:
            listener.bind(str(link / "worker"))
            with self._stream(listener, secret, stopped) as broken:
                yield broken

    @contextmanager
    def loopback(self, secret, stopped):
        """Only for a supervisor and app-server in a dedicated network namespace."""
        with socket.socket(socket.AF_INET) as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
            with self._stream(listener, secret, stopped) as broken:
                yield port, broken

    @contextmanager
    def _stream(self, listener, secret, stopped):
        uid = self.identity(self.job)
        require(not self.busy and not self.closed)
        self.busy = True
        self.stopped = stopped
        with child(self.command("serve")) as p:
            listener.listen(1)
            listener.settimeout(20)
            handshake(p, uid, self.payload, secret, stopped)
            broken = threading.Event()
            closed = threading.Event()
            thread = threading.Thread(
                target=forward,
                args=(listener, p, broken, closed),
                daemon=True,
            )
            self.forwarding.set()
            thread.start()
            try:
                yield broken
            finally:
                thread.join(3)
                if thread.is_alive():
                    p.kill()
                    thread.join(72)
                require(not thread.is_alive())
                self.forwarding.clear()
                require(p.wait(timeout=8) == 0 and closed.is_set())
        self.closed = True
        self.busy = False

    def command(self, action):
        if self.stopped:
            require(not self.stopped())
        args = self.target.command(action)
        # Policy, owner and Pod checks above can block. Never rely solely on
        # the stop snapshot taken before them for either executor invocation.
        if self.stopped:
            require(not self.stopped())
        return args

    def check(self, job, uid):
        require(self.turn_verified and self.closed and not self.forwarding.is_set())
        require(
            not self.busy and not self.browser_checked and self.identity(job) == uid
        )
        challenge = os.urandom(32)
        with timeout(80), child(self.command("check")) as p:
            write(p.stdin, challenge)
            p.stdin.close()
            raw = p.stdout.read(4097)
            # Unbuffered pipes can split the single frame.
            while len(raw) < 4097 and (more := p.stdout.read(4097 - len(raw))):
                raw += more
            require(len(raw) <= 4096 and p.wait(timeout=5) == 0)
        prefix = browser_proof(uid, challenge)
        envelope = unframe(raw)
        require(envelope.startswith(prefix))
        data = envelope[len(prefix) :]
        require(decode(data) == files(AFTER))
        ws = Workspace(self.store.get(job))
        ws.snapshot()
        self.browser_checked = True
        return Checked(uid, data, ws.tree(files(AFTER)), p.returncode)

    def remove(self, job, uid):
        if self.uid is None and uid is None:
            return self.target.fence(job)
        require(self.uid and self.job == job and uid in (None, self.uid))
        self.clean_exit = self.target.remove(self.uid) is True
        require(not self.forwarding.is_set())
        return Removal(self.uid, True, True)
