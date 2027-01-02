"""Private project stdio entry point. Discoverable even before admission."""

import os
import re
import stat
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from codex_mcp import Warren, handle
from wire import Refused, require

from server import serve


def private_file(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
    require(info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == 0o600)
    require(0 < info.st_size <= 128)
    return path.read_bytes().decode("ascii")


def binding(root):
    info = root.lstat()
    require(root.is_absolute() and root.resolve() == root and root.is_dir())
    require(info.st_uid == os.getuid() and stat.S_IMODE(info.st_mode) == 0o700)
    run, base = private_file(root / "assignment").splitlines()
    token = private_file(root / "key")
    require(re.fullmatch("[0-9a-f]{64}", token))
    return Warren(root / "http", token, run, base)


class Connector:
    """Bind once. A client cannot switch to a replacement assignment."""

    def __init__(self, root):
        self.root = root
        self.client = None

    def call(self, name, args):
        current = binding(self.root)
        if self.client is None:
            self.client = current
        require(vars(current) == vars(self.client))
        return self.client.call(name, args)


def main():
    require(len(sys.argv) == 1)
    serve(Connector(HERE.parent / "active"), handle)


if __name__ == "__main__":
    try:
        main()
    except (OSError, Refused, ValueError):
        sys.exit("Warren connector unavailable")
