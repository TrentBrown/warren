"""Controller-only sandbox for the fixed browser. Inherit no network channels."""

import ctypes as c
import errno
import shutil
import socket
import sys
import tempfile
from pathlib import Path
from subprocess import DEVNULL, PIPE, run

from wire import require

HERE = Path(__file__).resolve().parent


def restrict_network():
    # Node and Chromium use local socket pairs and pipes. Disallow outbound
    # connections (even loopback), listeners and io_uring in every descendant.
    lib = c.CDLL("libseccomp.so.2")
    lib.seccomp_init.restype = c.c_void_p
    rule = c.c_void_p(lib.seccomp_init(0x7FFF0000))  # SCMP_ACT_ALLOW
    require(rule.value)
    try:
        for name in (b"connect", b"bind", b"listen", b"io_uring_setup"):
            nr = lib.seccomp_syscall_resolve_name(name)
            require(nr >= 0)
            require(lib.seccomp_rule_add(rule, 0x50000 | errno.EPERM, nr, 0) == 0)

        # Limit new sockets to AF_UNIX, including connectionless traffic.
        class Comparison(c.Structure):
            _fields_ = [
                ("arg", c.c_uint),
                ("op", c.c_int),
                ("a", c.c_uint64),
                ("b", c.c_uint64),
            ]

        ne_unix = Comparison(0, 1, socket.AF_UNIX, 0)  # SCMP_CMP_NE
        nr = lib.seccomp_syscall_resolve_name(b"socket")
        require(
            nr >= 0
            and lib.seccomp_rule_add_array(
                rule, 0x50000 | errno.EPERM, nr, 1, c.byref(ne_unix)
            )
            == 0
        )
        require(lib.seccomp_load(rule) == 0)
    finally:
        lib.seccomp_release(rule)
    try:
        socket.socket().close()
    except OSError as exc:
        require(exc.errno == errno.EPERM)
    else:
        raise RuntimeError("observer network filter inactive")


def browse(binary, body, unsettled):
    from exercise import AFTER

    require(body == AFTER and binary.is_absolute() and binary.is_file())
    executable = shutil.which("node")
    require(executable and Path(executable).is_absolute())
    node = Path(executable).resolve(strict=True)
    unsettled.set()
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="warren-observer-") as tmp:
        result = run(
            [
                sys.executable,
                "-IB",
                str(HERE / "observer.py"),
                str(node),
                str(HERE / "probe.cjs"),
            ],
            input=body,
            cwd=tmp,
            env={
                "PATH": "/usr/bin:/bin",
                "HOME": tmp,
                "TMPDIR": tmp,
                "CHROME_BIN": str(binary),
            },
            stdout=PIPE,
            stderr=DEVNULL,
            timeout=26,
            check=False,
        )
        require(result.returncode in (0, 20))
    unsettled.clear()
    require(result.returncode == 0 and result.stdout == b"PASS\n")
