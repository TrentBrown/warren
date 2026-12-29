"""Offline check of the qualification image's file layout and startup contract."""

import os
import shlex
import shutil
import subprocess as sp
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from isolation import box
from qualification_profile import ENTRY
from wire import require


def recipe(folder):
    instructions = [
        line.strip()
        for line in (HERE / "Dockerfile").read_text().replace("\\\n", " ").splitlines()
        if line.strip() and not line.startswith("#")
    ]
    arg, base, copy, wd, user, run = instructions
    require(arg == "ARG QUALIFIED_BASE" and base == "FROM ${QUALIFIED_BASE}")
    require(wd == "WORKDIR /opt" and user == "USER 1000:1000")
    require(run.startswith("RUN "))
    command, mode, *files, dest = shlex.split(copy)
    require((command, mode, dest) == ("COPY", "--chmod=0444", "/opt/"))
    require(sorted(files) == ["exercise.py", "page.py", "wire.py", "worker.py"])
    for name in files:
        src = HERE.parent if name == "wire.py" else HERE
        shutil.copyfile(src / name, folder / name)
        (folder / name).chmod(0o444)
    return run.removeprefix("RUN ")


def smoke(binary, folder):
    run = recipe(folder)
    entry = shlex.join(ENTRY)
    check = f"""
test "$(id -u):$(id -g)" = "1000:1000"
cd /opt
{run} || exit 1
/usr/bin/python3 -B -c 'import page'
{entry} stop smoke
{entry} wait smoke
"""
    command = [
        *box(binary, executor=True),
        "--uid",
        "1000",
        "--gid",
        "1000",
        "--ro-bind",
        str(folder),
        "/opt",
        "--setenv",
        "POD_UID",
        "smoke",
        "--chdir",
        "/opt",
        "/bin/sh",
        "-ec",
        check,
    ]
    sp.run(command, timeout=20, check=True, stdin=sp.DEVNULL)
    print("Offline Dockerfile layout, dependency checks and worker entry point passed")


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as name:
        smoke(Path(sys.argv[1]), Path(name))
