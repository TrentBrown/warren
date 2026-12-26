"""Linux-only PTY proof, also used by the relay lifecycle test. No provider calls."""

import importlib.util
import os
import pty
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve()
SPEC = importlib.util.spec_from_file_location("session", HERE.with_name("session.py"))
session = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(session)

FAKE = """#!/usr/bin/python3 -I
import sys,os,pathlib
assert sys.argv[1:] == ["--restricted", "--strict-mcp-config", "--tools", "Write"]
assert all(os.isatty(n) for n in (0,1,2))
assert not set(os.environ) & {"ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "WARREN_API_TOKEN", "TASK_RUN"}
assert os.environ["HTTPS_PROXY"]=="http://10.0.0.10:3128"
assert not list(pathlib.Path.home().iterdir())
print("terminal-only-marker",flush=True)
task=input()
if task=="fail":sys.exit(4)
if task=="lost":sys.exit(0)
p=pathlib.Path("answer.txt")
if task=="symlink":p.symlink_to("/dev/null")
elif task=="fifo":os.mkfifo(p)
else:
    p.write_text(task[4:][::-1]+"\\n")
    if task=="hardlink":os.link(p,"copy")
"""


def check_claim(child, target, run, master, task):
    for i, value in [
        (1, run + "x"),
        (2, str(uuid.uuid4())),
        (3, str(int(time.time()) - 480)),
    ]:
        bad = target.copy()
        bad[i] = value
        assert child(*bad).wait(4) != 0
    assert child(*target, terminal=False).wait(4) != 0
    with child(*target) as first:
        try:
            import select

            data = b""
            while b"terminal-only-marker" not in data:
                assert select.select([master], [], [], 4)[0]
                data += os.read(master, 1024)
            assert child(*target).wait(4) != 0
            if task == "hangup":
                with open(os.devnull, "rb") as replacement:
                    os.dup2(replacement.fileno(), master)
                assert first.wait(4) != 0
                return
            os.write(master, (task + "\n").encode())
            assert (first.wait(4) == 0) == (task != "fail")
        finally:
            if first.poll() is None:
                first.kill()


def exercise(root, task, run):
    env = {
        "TASK_UID": str(uuid.uuid4()),
        "TASK_RUN": run,
        "HTTPS_PROXY": "http://10.0.0.10:3128",
        "ANTHROPIC_API_KEY": "sentinel",
        "CLAUDE_CODE_OAUTH_TOKEN": "sentinel",
        "WARREN_API_TOKEN": "sentinel",
    }
    path = root / "fake"
    path.write_text(FAKE)
    path.chmod(0o700)
    args = [sys.executable, "-IB", str(HERE), "child", str(root)]
    target = ["open", run, env["TASK_UID"], str(int(time.time()))]
    master, slave = pty.openpty()

    def child(*cmd, terminal=True):
        fd = slave if terminal else subprocess.DEVNULL
        return subprocess.Popen(
            args + list(cmd), env=env, stdin=fd, stdout=fd, stderr=fd
        )

    if task == "unclaimed":
        env["SHORT_WAIT"] = "1"
    waiter = subprocess.Popen(
        args + ["wait"], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    )
    try:
        for _ in range(300):
            if (root / "private/home").exists():
                break
            time.sleep(0.01)
        assert waiter.poll() is None
        if task != "unclaimed":
            check_claim(child, target, run, master, task)
        out, err = waiter.communicate(timeout=4)
        assert out == b"" and err in (b"", b"refused\n"), (out, err)
        return waiter.returncode == 0
    finally:
        if waiter.poll() is None:
            waiter.kill()
        waiter.wait()
        os.close(master)
        os.close(slave)


def test():
    run = "run_123456789abc"
    for task in [
        run,
        "fail",
        "lost",
        "hangup",
        "unclaimed",
        "symlink",
        "hardlink",
        "fifo",
        "run_123456789abd",
        "x" * 100,
    ]:
        with tempfile.TemporaryDirectory() as d:
            assert exercise(Path(d), task, run) == (task == run)
    with (
        patch.object(session, "boot", return_value=500),
        patch.object(time, "time", return_value=900),
    ):
        assert session.remaining(510, 905) == 5
        for deadlines in [(500, 910), (510, 900), (510, 899), (499, 901)]:
            try:
                session.remaining(*deadlines)
            except ValueError:
                continue
            raise AssertionError("late work")
    print(
        "PASS PTY isolation, exclusive claim, target, deadlines, exit and result validation"
    )


if __name__ == "__main__":
    if sys.argv[1:2] == ["child"]:
        session.ROOT = Path(sys.argv[2]) / "private"
        session.BINARY = str(session.ROOT.parent / "fake")
        try:
            if "SHORT_WAIT" in os.environ:
                session.WAIT_SECONDS = 0.3
            session.main(sys.argv[3:])
            marker = session.ROOT / "leaving"
            if sys.argv[3] == "open":
                time.sleep(0.3)  # Hold the successful launcher in shutdown.
                marker.touch()
            elif not marker.exists():
                sys.exit("waiter exited before launcher shutdown")
        except (ValueError, KeyError, OSError, subprocess.SubprocessError):
            sys.exit("refused")
    elif sys.argv[1:2] == ["stage"]:
        with tempfile.TemporaryDirectory() as d:
            sys.exit(0 if exercise(Path(d), sys.argv[3], sys.argv[2]) else 1)
    else:
        test()
