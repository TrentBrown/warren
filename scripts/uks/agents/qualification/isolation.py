"""Local namespaces for the app and the optional offline worker rehearsal."""

import os
import shutil
from pathlib import Path

from creation import CreationFence
from wire import require

HERE = Path(__file__).resolve().parent


def box(binary, *, executor=False, browser=False):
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
        "/tools/chrome"
        if browser
        else "/tools/codex-exec-server"
        if executor
        else "/tools/codex",
        "--ro-bind",
        str(HERE.parent / "wire.py"),
        "/opt/wire.py",
    ]
    for script in ("responder.py", "exercise.py", "worker.py", "page.py"):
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


class Local(CreationFence):
    """Fresh PID and network namespaces on each invocation, shared private scratch."""

    def __init__(self, folder, binary, browser):
        super().__init__()
        self.folder = folder
        self.binary = binary
        self.browser = browser
        self.uid = None

    def create(self, job):
        require(self.uid is None)
        self.begin_creation(job)
        for name in ("work", "temp"):
            (self.folder / name).mkdir()
        self.uid = os.urandom(16).hex()
        return self.uid

    def identity(self):
        require(self.uid)
        return self.uid

    def command(self, action):
        require(action in ("serve", "check"))
        return [
            *box(self.binary, executor=True),
            "--bind",
            str(self.folder / "work"),
            "/work/A",
            "--bind",
            str(self.folder / "temp"),
            "/tmp",
            "--setenv",
            "POD_UID",
            self.uid,
            "/usr/bin/python3",
            "-IB",
            "/opt/worker.py",
            action,
            self.uid,
        ]

    def remove(self, uid):
        require(self.uid and self.uid == uid)
        shutil.rmtree(self.folder / "work")
        shutil.rmtree(self.folder / "temp")
        self.uid = None
        return True
