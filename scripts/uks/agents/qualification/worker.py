"""Fixed worker entry points. The sole stream changes to WS bytes after READY."""

import os
import select
import signal
import socket
import stat
import subprocess as sp
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from exercise import AFTER, BEFORE, ROOT, TEST, files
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


def relay(sock):
    sock.settimeout(10)
    print("TUNNEL", flush=True)
    budget = 32 << 20
    while budget > 0:
        ready, _, _ = select.select([0, sock], [], [], 60)
        require(ready)
        for src in ready:
            chunk = os.read(0, 65536) if src == 0 else sock.recv(65536)
            if not chunk:
                return
            budget -= len(chunk)
            if src == 0:
                sock.sendall(chunk)
            else:
                sys.stdout.buffer.write(chunk)
                sys.stdout.buffer.flush()
    raise ValueError()


def serve(uid):
    print("READY", uid, flush=True)
    expected = encode(files(BEFORE))
    raw = sys.stdin.buffer.read(len(expected))
    require(raw == expected)
    install(ROOT, raw)
    MARKER.write_text(uid)
    digest = sys.stdin.buffer.read(32)
    require(len(digest) == 32)
    require(
        sp.check_output(["codex", "--version"], timeout=5).strip()
        == b"codex-cli 0.177.1"
    )
    with sp.Popen(
        [
            "codex",
            "exec-server",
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
            with connect(process) as sock:
                relay(sock)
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
    for command in (["/bin/sh", "-ec", TEST], ["node", "/opt/probe.cjs"]):
        sp.run(
            command,
            cwd=ROOT,
            check=True,
            timeout=25,
            stdout=sp.DEVNULL,
            stdin=sp.DEVNULL,
        )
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
