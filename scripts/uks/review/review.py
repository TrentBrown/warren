"""Private Warren review stage. Only the owner PTY carries native sign-in."""

from contextlib import contextmanager
import os
from pathlib import Path
import select
import signal
import socket
import struct
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import packet as wire

from provider import BINARY, ROOT, answer, check_subscription, environment, native


def receive(peer, limit):
    data, _, flags, _ = peer.recvmsg(limit)
    wire.require(data and not flags & socket.MSG_TRUNC)
    return data


@contextmanager
def once(address, notify=None):
    # One peer only. Wait for actual exec exit before allowing PID 1 to finish.
    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as server:
        server.bind(address)
        server.listen(1)
        if notify is not None:
            notify.sendall(b"ready")
        peer, _ = server.accept()
    with peer:
        cred = peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
        pid, uid, gid = struct.unpack("iII", cred)
        wire.require(pid > 0 and (uid, gid) == (os.getuid(), os.getgid()))
        fd = os.pidfd_open(pid)
        try:
            peer.sendall(b"connected")
            yield peer
            poll = select.poll()
            poll.register(fd, select.POLLIN)
            events = poll.poll(5000)
            wire.require(events and events[0][1] & select.POLLIN)
        finally:
            os.close(fd)


def wait(run, uid, digest):
    ROOT.mkdir(mode=0o700)
    for directory in ("task", "home"):
        (ROOT / directory).mkdir(mode=0o700)
    # Bound the entire stage, even when no peer arrives. Reserve time for logout.
    signal.alarm(420)
    signed_out = False
    try:
        with once("\0login-" + uid) as owner:
            wire.require(receive(owner, 32) == b"signed-in")
            check_subscription()
            with once("\0submit-" + uid, owner) as client:
                review_once(client, run, uid, digest)
                signed_out = True
    finally:
        signal.alarm(0)
        if not signed_out:
            native(["auth", "logout"], 15)


def review_once(client, run, uid, digest):
    wire.require(receive(client, 128) == wire.APPROVAL.encode())
    client.sendall(wire.ready(run, uid, digest))
    raw = receive(client, wire.MAX_PACKET)
    task = wire.packet(raw, run, digest)
    reply = wire.receipt(run, uid, digest, task["commit"], answer(raw))
    native(["auth", "logout"], 15)
    client.sendall(reply)
    wire.require(receive(client, 32) == b"delivered")


def login(peer):
    wire.require(all(os.isatty(fd) for fd in range(3)))
    subprocess.run(
        [BINARY, "auth", "login", "--claudeai"],
        cwd=ROOT / "task",
        env=environment(),
        check=True,
        timeout=180,
    )
    peer.sendall(b"signed-in")
    wire.require(receive(peer, 32) == b"ready")


def submit(peer, run, uid, digest):
    wire.require(not any(os.isatty(fd) for fd in range(3)))
    peer.sendall(wire.APPROVAL.encode())
    hello = receive(peer, 512)
    wire.require(hello == wire.ready(run, uid, digest))
    sys.stdout.buffer.write(hello)
    sys.stdout.buffer.flush()
    raw = sys.stdin.buffer.read(wire.MAX_PACKET + 1)
    task = wire.packet(raw, run, digest)
    peer.sendall(raw)
    result = receive(peer, wire.MAX_RECEIPT)
    wire.validate(result, run, uid, digest, task["commit"])
    sys.stdout.buffer.write(result)
    sys.stdout.buffer.flush()
    peer.sendall(b"delivered")


def main(args):
    os.umask(0o077)
    run, uid, digest = (
        os.environ[key] for key in ("TASK_RUN", "TASK_UID", "TASK_SHA256")
    )
    wire.check_target(run, uid, digest)
    environment()
    if args == ["wait"]:
        return wait(run, uid, digest)
    wire.require(
        args
        in (["login", run, uid, digest], ["submit", run, uid, digest, wire.APPROVAL])
    )
    signal.alarm(220)
    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as peer:
        peer.connect("\0" + args[0] + "-" + uid)
        wire.require(receive(peer, 32) == b"connected")
        if args[0] == "login":
            login(peer)
        else:
            submit(peer, run, uid, digest)


def timeout(*_):
    raise TimeoutError()


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, timeout)
    # An uncaught error must still exit nonzero. Tracebacks can disclose private input.
    sys.excepthook = lambda *_: sys.stderr.write("Review stage refused or incomplete\n")
    main(sys.argv[1:])
