"""One private init. Only the operator's direct exec carries terminal streams."""

import ipaddress
import os
import re
import select
import socket
import stat
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path("/tmp/native")
BINARY = "/usr/local/bin/claude"
WAIT_SECONDS = 420
POD_SECONDS = 480


def require(condition):
    if not condition:
        raise ValueError("session refused")


def boot():
    return time.clock_gettime(time.CLOCK_BOOTTIME)


def remaining(deadline, wall):
    budget = min(deadline - boot(), wall - time.time())
    require(budget > 0)
    return budget


def identity():
    run = os.environ["TASK_RUN"]
    uid = os.environ["TASK_UID"]
    require(re.fullmatch("run_[0123456789abcdefghjkmnpqrstvwxyz]{12}", run))
    require(re.fullmatch("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}", uid))
    return run, uid


def result(run):
    # This is the only model-written file we inspect. No paths from the file.
    expected = (run[4:][::-1] + "\n").encode()
    directory = os.open(ROOT / "task", os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fd = os.open(
            "answer.txt", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory
        )
    finally:
        os.close(directory)
    with os.fdopen(fd, "rb") as answer:
        info = os.fstat(fd)
        require(
            stat.S_ISREG(info.st_mode)
            and info.st_nlink == 1
            and info.st_size == len(expected)
        )
        require(answer.read(len(expected) + 1) == expected)


def receive(peer):
    # SOCK_SEQPACKET preserves boundaries. Do not accept a truncated valid prefix.
    data, _, flags, _ = peer.recvmsg(64)
    require(data and not flags & socket.MSG_TRUNC)
    return data


def finish(peer, deadline, wall):
    # A socket close can precede interpreter shutdown. Pin the actual exec
    # peer before giving it permission to run, and keep PID 1 alive until
    # the kernel observes that process exit.
    credentials = peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
    pid, uid, gid = struct.unpack("iII", credentials)
    require(pid > 0 and uid == os.getuid() and gid == os.getgid())
    fd = os.pidfd_open(pid)
    try:
        peer.settimeout(remaining(deadline, wall))
        peer.sendall(f"{deadline}".encode())
        require(receive(peer) == b"finished")
        poller = select.poll()
        poller.register(fd, select.POLLIN)
        events = poller.poll(int(remaining(deadline, wall) * 1000))
        require(events and events[0][1] & select.POLLIN)
    finally:
        os.close(fd)


def wait(run, address):
    deadline = boot() + WAIT_SECONDS
    ROOT.mkdir(mode=0o700)
    for folder in ("task", "home"):
        (ROOT / folder).mkdir(mode=0o700)
    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as server:
        server.bind(address)
        server.listen(1)
        server.settimeout(deadline - boot())
        peer, _ = server.accept()
    # The listener is gone before the task starts. No writable sentinel or
    # second connection can authorize completion. The child inherits no socket.
    with peer:
        peer.settimeout(deadline - boot())
        stamp = receive(peer)
        require(re.fullmatch(rb"[0-9]{10}", stamp))
        started = int(stamp)
        now = time.time()
        require(started <= now)
        wall = started + POD_SECONDS
        deadline = min(deadline, boot() + wall - now)
        finish(peer, deadline, wall)
        remaining(deadline, wall)
        result(run)
        remaining(deadline, wall)


def environment():
    proxy = os.environ["HTTPS_PROXY"]
    match = re.fullmatch(r"http://([0-9.]+):3128", proxy)
    require(match)
    ip = ipaddress.IPv4Address(match[1])
    require(
        any(
            ip in ipaddress.ip_network(net)
            for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
        )
    )
    return {
        "HOME": str(ROOT / "home"),
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "TERM": "xterm-256color",
        "LANG": "C.UTF-8",
        "HTTPS_PROXY": proxy,
        "DISABLE_AUTOUPDATER": "1",
    }


def terminal():
    require(all(os.isatty(fd) for fd in (0, 1, 2)))
    check = select.poll()
    check.register(0, select.POLLHUP | select.POLLERR)
    require(not check.poll(0))


def launch(run, uid, address, args):
    require(len(args) == 3 and args[:2] == [run, uid])
    terminal()
    stamp = args[2]
    require(re.fullmatch("[0-9]{10}", stamp))
    require(0 <= time.time() - int(stamp) < POD_SECONDS)
    environment_vars = environment()
    with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as peer:
        peer.settimeout(4)
        peer.connect(address)
        peer.sendall(stamp.encode())
        deadline = float(receive(peer))
        wall = int(stamp) + POD_SECONDS
        # No pipes, prompt argument, token, application API or saved transcript
        # reader. Native sign-in and all user interaction stay on the exec PTY.
        subprocess.run(
            [BINARY, "--restricted", "--strict-mcp-config", "--tools", "Write"],
            env=environment_vars,
            cwd=ROOT / "task",
            check=True,
            close_fds=True,
            timeout=remaining(deadline, wall),
        )
        remaining(deadline, wall)
        terminal()
        peer.sendall(b"finished")


def main(args):
    os.umask(0o077)
    run, uid = identity()
    address = "\0interactive-" + uid
    if args == ["wait"]:
        wait(run, address)
    else:
        require(args[:1] == ["open"])
        launch(run, uid, address, args[1:])


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (
        ValueError,
        KeyError,
        OSError,
        subprocess.SubprocessError,
        KeyboardInterrupt,
    ):
        sys.exit("Interactive session refused or incomplete")
