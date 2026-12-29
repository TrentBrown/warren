"""Stage the browser recipe and verify its nonroot startup contract offline."""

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
    lines = (HERE / "Dockerfile.browser").read_text().replace("\\\n", " ")
    arg, base, wd, copy, entry, user, run = [
        line.strip()
        for line in lines.splitlines()
        if line.strip() and not line.startswith("#")
    ]
    require(
        arg == "ARG QUALIFIED_BROWSER_BASE" and base == "FROM ${QUALIFIED_BROWSER_BASE}"
    )
    require(
        wd == "WORKDIR /opt" and user == "USER 1000:1000" and run.startswith("RUN ")
    )
    require(entry == "COPY --chmod=0444 browser_worker.py /opt/worker.py")
    command, mode, *files, dest = shlex.split(copy)
    require((command, mode, dest) == ("COPY", "--chmod=0444", "/opt/"))
    require(
        sorted(files)
        == ["browser.py", "exercise.py", "observer.py", "probe.cjs", "wire.py"]
    )
    for name in [*files, "browser_worker.py"]:
        src = HERE.parent if name == "wire.py" else HERE
        target = folder / ("worker.py" if name == "browser_worker.py" else name)
        shutil.copyfile(src / name, target)
        target.chmod(0o444)
    return run.removeprefix("RUN ")


def smoke(binary, folder):
    run = recipe(folder)
    entry = shlex.join(ENTRY)
    check = f"""
test "$(id -u):$(id -g)" = "1000:1000"
cd /opt
{run} || exit 1
test -r probe.cjs
/usr/bin/python3 -B -c 'import observer, worker'
{entry} stop smoke
{entry} wait smoke
"""
    node = Path(shutil.which("node")).resolve()
    playwright = (HERE.parents[3] / "node_modules/playwright-core").resolve(strict=True)
    args = [
        *box(binary, browser=True),
        "--uid",
        "1000",
        "--gid",
        "1000",
        "--ro-bind",
        str(folder),
        "/opt",
        "--ro-bind",
        str(node),
        "/tools/node",
        "--ro-bind",
        str(playwright),
        "/node_modules/playwright-core",
        "--setenv",
        "CHROME_BIN",
        "/tools/chrome",
        "--setenv",
        "POD_UID",
        "smoke",
        "--chdir",
        "/opt",
        "/bin/sh",
        "-ec",
        check,
    ]
    sp.run(args, timeout=20, check=True, stdin=sp.DEVNULL)
    print("Offline browser recipe, dependency checks and nonroot wait/stop passed")


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as name:
        smoke(Path(sys.argv[1]), Path(name))
