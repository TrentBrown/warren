"""Private Codex app-server namespace. Only the fixture and worker socket are shared."""

from pathlib import Path

HERE = Path(__file__).resolve().parent


def runtime(binary):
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
    ]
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


def box(binary):
    args = runtime(binary)
    args += ["--ro-bind", str(HERE.parent / "wire.py"), "/opt/wire.py"]
    for script in ("responder.py", "exercise.py"):
        args += ["--ro-bind", str(HERE / script), "/opt/" + script]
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
