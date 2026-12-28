"""Fixed worker operations. The Kubernetes exec command carries no project data."""
import hashlib
import os
from pathlib import Path
import signal
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import native
from wire import MAX_WIRE, collect, frame, install, require

TASK = Path("/session/task")
ROOT = Path("/workspace")


def receive():
    print("READY", os.environ["POD_UID"], flush=True)
    raw = sys.stdin.buffer.read(MAX_WIRE + 1)
    require(len(raw) <= MAX_WIRE)
    require(hashlib.sha256(raw).hexdigest() == os.environ["PACKET"])
    prompt, payload = raw.split(b"\0", 1)
    install(ROOT, payload)
    TASK.write_bytes(prompt)


def main():
    os.umask(0o077)
    if sys.argv[1:] == ["wait"]:
        signal.pause()
        return
    _, action, uid = sys.argv
    require(uid == os.environ["POD_UID"])
    if action == "load":
        receive()
    elif action == "open":
        with (TASK.parent / "used").open("xb"):
            native.interact(os.environ["PROVIDER"], TASK.read_text())
        (TASK.parent / "closed").touch(exist_ok=False)
    elif action == "save":
        require((TASK.parent / "closed").is_file())
        sys.stdout.buffer.write(frame(collect(ROOT)))
    elif action == "logout":
        provider = os.environ["PROVIDER"]
        native.run(provider, native.commands(provider)[-1], True)
    else:
        raise ValueError("Unknown worker operation")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Worker stopped. Check account and cleanup.")
