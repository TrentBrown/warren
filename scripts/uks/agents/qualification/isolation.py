"""Local namespaces for the app and the optional offline worker rehearsal."""

import os
import shutil
import socket
import subprocess as sp
import sys
import threading
from pathlib import Path

from wire import require

HERE = Path(__file__).resolve().parent


def box(binary):
    args = [
        "bwrap",
        "--unshare-all",
        "--die-with-parent",
        "--new-session",
        "--clearenv",
        "--ro-bind",
        "/usr",
        "/usr",
        "--symlink",
        "usr/bin",
        "/bin",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/lib64",
        "/lib64",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
        "--tmpfs",
        "/sandbox",
        "--dir",
        "/work/A",
        "--ro-bind",
        str(binary),
        "/tools/codex",
        "--ro-bind",
        str(HERE.parent / "wire.py"),
        "/opt/wire.py",
    ]
    for script in ("responder.py", "exercise.py", "worker.py", "probe.cjs"):
        args += ["--ro-bind", str(HERE / script), "/opt/" + script]
    for k, v in {
        "PATH": "/tools:/usr/bin:/bin",
        "HOME": "/sandbox",
        "CODEX_HOME": "/sandbox",
        "LANG": "C.UTF-8",
        "USER": "worker",
        "SHELL": "/bin/bash",
    }.items():
        args += ["--setenv", k, v]
    return args


def app(binary, link, uid):
    return [
        *box(binary),
        "--bind",
        str(link),
        "/link",
        "--chdir",
        "/work/A",
        "/usr/bin/python3",
        "-IB",
        "/opt/responder.py",
        uid,
    ]


def observe(listener, directory, browser, unsettled):
    while True:
        try:
            client, _ = listener.accept()
        except TimeoutError:
            continue
        except OSError:
            return
        with client:
            try:
                unsettled.set()
                result = sp.run(
                    [
                        sys.executable,
                        "-IB",
                        str(HERE / "observer.py"),
                        "node",
                        str(HERE / "probe.cjs"),
                        "observer",
                        str(directory / "page"),
                    ],
                    env={
                        "CHROME_BIN": str(browser),
                        "PATH": os.environ["PATH"],
                        "HOME": str(directory),
                    },
                    stdin=sp.DEVNULL,
                    stdout=sp.DEVNULL,
                    stderr=sp.DEVNULL,
                    timeout=26,
                    check=False,
                )
                if result.returncode not in (0, 20):
                    return
                unsettled.clear()
                if result.returncode == 0:
                    client.sendall(b"PASS")
            except (OSError, sp.TimeoutExpired):
                return
            finally:
                (directory / "page").unlink(missing_ok=True)


class Local:
    """Fresh PID and network namespaces on each invocation, shared private scratch."""

    def __init__(self, folder, binary, browser):
        self.folder = folder
        self.binary = binary
        self.browser = browser
        self.uid = None
        self.listener = None
        self.observer = None
        self.unsettled = threading.Event()

    def create(self, job):
        require(self.uid is None)
        for name in ("page-link", "work", "temp"):
            (self.folder / name).mkdir()
        self.uid = os.urandom(16).hex()
        directory = self.folder / "page-link"
        self.listener = socket.socket(socket.AF_UNIX)
        self.listener.bind(str(directory / "request"))
        self.listener.listen(1)
        self.listener.settimeout(1)
        self.observer = threading.Thread(
            target=observe,
            args=(self.listener, directory, self.browser, self.unsettled),
            daemon=True,
        )
        self.observer.start()
        return self.uid

    def identity(self):
        require(self.uid and self.listener and self.observer.is_alive())
        return self.uid

    def command(self, action):
        args = box(self.binary)
        for path, name in (
            ("work", "/work/A"),
            ("temp", "/tmp"),
            ("page-link", "/observer"),
        ):
            args += ["--bind", str(self.folder / path), name]
        return [
            *args,
            "--ro-bind",
            str(Path(shutil.which("node")).resolve()),
            "/tools/node",
            "--setenv",
            "POD_UID",
            self.uid,
            "--setenv",
            "WARREN_LOCAL_OBSERVER",
            "1",
            "/usr/bin/python3",
            "-IB",
            "/opt/worker.py",
            action,
            self.uid,
        ]

    def remove(self, uid):
        require(self.uid and self.uid == uid)
        if self.listener is not None:
            self.listener.close()
        if self.observer is not None and self.observer.is_alive():
            self.observer.join(28)
            require(not self.observer.is_alive())
        require(not self.unsettled.is_set())
        shutil.rmtree(self.folder / "work")
        shutil.rmtree(self.folder / "temp")
        self.uid = None
        return True
