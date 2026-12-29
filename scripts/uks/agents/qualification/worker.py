"""Fixed worker entry points. One framed stream carries executor traffic and a page."""

import hashlib
import os
import select
import shutil
import signal
import socket
import stat
import subprocess as sp
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from exercise import AFTER, BEFORE, ROOT, TEST, files
from page import ACK, DATA, PAGE, REQUEST, fetch, packet, receive
from wire import collect, decode, encode, frame, install, require

MARKER = Path("/tmp/worker-identity")


def connect(process):
    for _ in range(100):
        require(process.poll() is None)
        try:
            return socket.create_connection(("127.0.0.1", 18801), timeout=2)
        except ConnectionRefusedError:
            time.sleep(0.05)
    raise TimeoutError()


def emit(kind, data):
    sys.stdout.buffer.write(packet(kind, data))
    sys.stdout.buffer.flush()


def relay(sock, listener, uid):
    sock.settimeout(10)
    print("TUNNEL", flush=True)
    budget = 32 << 20
    pending = None
    sources = [0, sock, listener]
    try:
        while budget > 0:
            ready, _, _ = select.select(sources, [], [], 60)
            require(ready)
            for src in ready:
                if src is listener:
                    sources.remove(listener)
                    pending, _ = listener.accept()
                    pending.settimeout(5)
                    with pending.makefile("rb") as stream:
                        page = stream.read(len(AFTER) + 1)
                    require(page == AFTER)
                    emit(PAGE, uid.encode() + b"\n" + page)
                    continue
                if src == 0:
                    kind, chunk = receive(0)
                    if kind is None:
                        return
                    if kind == ACK:
                        require(pending is not None and chunk == uid.encode())
                        pending.sendall(ACK)
                        pending.close()
                        pending = None
                        continue
                    require(kind == DATA)
                    sock.sendall(chunk)
                else:
                    chunk = sock.recv(65536)
                    if not chunk:
                        return
                    emit(DATA, chunk)
                budget -= len(chunk)
        raise ValueError()
    finally:
        if pending is not None:
            pending.close()


def executor():
    path = shutil.which("codex-exec-server")
    require(path and Path(path).is_absolute())
    with open(path, "rb") as source:
        require(
            hashlib.file_digest(source, "sha256").hexdigest()
            == "d4415cb2ac986feed65ce3eb7afdb17200b611e708f938f4911812212e466c9d"
        )
    require(
        sp.check_output([path, "--version"], timeout=5).strip()
        == b"codex-exec-server 0.177.1"
    )
    return path


def serve(uid):
    print("READY", uid, flush=True)
    expected = encode(files(BEFORE))
    raw = sys.stdin.buffer.read(len(expected))
    require(raw == expected)
    install(ROOT, raw)
    MARKER.write_text(uid)
    digest = sys.stdin.buffer.read(32)
    require(len(digest) == 32)
    with sp.Popen(
        [
            executor(),
            "--listen",
            "ws://127.0.0.1:18801",
            "--ws-auth",
            "capability-token",
            "--ws-token-sha256",
            digest.hex(),
        ],
        stdin=sp.DEVNULL,
        stdout=sp.DEVNULL,
        cwd=ROOT,
    ) as process:
        try:
            with connect(process) as sock, socket.socket(socket.AF_UNIX) as listener:
                listener.bind(REQUEST)
                listener.listen(1)
                relay(sock, listener, uid)
        finally:
            if process.poll() is None:
                process.kill()


def exact_snapshot(root):
    require(stat.S_IMODE((root / "index.html").lstat().st_mode) == 0o644)
    return collect(root)


def check(uid):
    challenge = sys.stdin.buffer.read(32)
    require(len(challenge) == 32 and MARKER.read_text() == uid)
    raw = exact_snapshot(ROOT)
    require(decode(raw) == files(AFTER))
    sp.run(
        ["/bin/sh", "-ec", TEST],
        cwd=ROOT,
        check=True,
        timeout=10,
        stdout=sp.DEVNULL,
        stdin=sp.DEVNULL,
    )
    emit(PAGE, challenge + uid.encode() + b"\n" + fetch())
    require(receive(0) == (ACK, challenge))
    require(raw == exact_snapshot(ROOT))
    sys.stdout.buffer.write(frame(challenge + uid.encode() + b"\n" + raw))


def main():
    os.umask(0o077)
    action, uid = sys.argv[1:]
    require(uid == os.environ["POD_UID"])
    if action == "wait":
        while not Path("/tmp/stop").exists():
            time.sleep(0.2)
    elif action == "serve":
        serve(uid)
    elif action == "check":
        check(uid)
    elif action == "stop":
        Path("/tmp/stop").touch(exist_ok=False)
    else:
        raise ValueError()


if __name__ == "__main__":
    signal.alarm(650)
    main()
