"""Reap Playwright and any detached Chromium processes in a dedicated Linux child."""

import ctypes
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

PR_SET_CHILD_SUBREAPER = 36


def reap():
    # Once the direct launcher is gone, all surviving descendants are adopted
    # here, even after setsid(). Only signal our own unreaped children.
    children = Path(f"/proc/self/task/{os.getpid()}/children")
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        try:
            if os.waitpid(-1, os.WNOHANG)[0]:
                continue
        except ChildProcessError:
            return True
        for child in children.read_text().split():
            os.kill(int(child), signal.SIGKILL)
        time.sleep(0.02)
    return False


def supervise(command, limit=20):
    if ctypes.CDLL(None).prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0):
        return 2
    try:
        ok = subprocess.run(command, timeout=limit, check=False).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        ok = False
    if not reap():
        return 2
    # 20 means the probe failed with confirmed cleanup. All unexpected
    # wrapper exits (including interpreter failure) leave the slot held.
    return 0 if ok else 20


if __name__ == "__main__":
    sys.path[:0] = [
        str(Path(__file__).resolve().parent),
        str(Path(__file__).resolve().parents[1]),
    ]
    from browser import restrict_network

    restrict_network()
    sys.exit(supervise(sys.argv[1:]))
