"""Stage the exact combined worker build context in a new operator directory."""

import os
import shlex
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from wire import require

FILES = ["exercise.py", "observer.py", "page.py", "probe.cjs", "wire.py", "worker.py"]


def stage(folder):
    recipe = HERE / "Dockerfile"
    instructions = [
        line.strip()
        for line in recipe.read_text().replace("\\\n", " ").splitlines()
        if line.strip() and not line.startswith("#")
    ]
    arg, base, copy, wd, user, run = instructions
    require(arg == "ARG QUALIFIED_BASE" and base == "FROM ${QUALIFIED_BASE}")
    require(wd == "WORKDIR /opt" and user == "USER 1000:1000")
    require(run.startswith("RUN "))
    command, mode, *files, dest = shlex.split(copy)
    require((command, mode, dest) == ("COPY", "--chmod=0444", "/opt/"))
    require(sorted(files) == FILES)
    folder.mkdir(mode=0o700)
    for name in [*FILES, "Dockerfile"]:
        src = HERE.parent if name == "wire.py" else HERE
        shutil.copyfile(src / name, folder / name)
        (folder / name).chmod(0o444)


if __name__ == "__main__":
    os.umask(0o077)
    (destination,) = sys.argv[1:]
    stage(Path(destination))
