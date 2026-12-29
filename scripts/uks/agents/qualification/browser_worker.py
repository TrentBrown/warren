"""Entrypoint for the dedicated browser image. No repository or model client."""

import os
import signal
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from browser import browse
from exercise import AFTER
from wire import require


def main():
    signal.alarm(650)
    os.umask(0o077)
    action, uid = sys.argv[1:]
    require(uid and uid == os.environ["POD_UID"])
    stop = Path("/tmp/stop")
    if action == "wait":
        while not stop.exists():
            time.sleep(0.2)
    elif action == "stop":
        stop.touch(exist_ok=False)
    else:
        require(action == "observe" and not stop.exists())
        signal.alarm(32)
        data = sys.stdin.buffer.read(32 + len(AFTER) + 1)
        require(len(data) == 32 + len(AFTER) and data[32:] == AFTER)
        pending = threading.Event()
        browse(Path(os.environ["CHROME_BIN"]), data[32:], pending)
        require(not pending.is_set() and not stop.exists())
        sys.stdout.buffer.write(data[:32] + uid.encode() + b"\nPASS\n")


if __name__ == "__main__":
    main()
