"""Install just the client into a fresh private directory. No server or authority."""

import hashlib
import os
import stat
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from wire import require

SOURCES = ("codex_connector.py", "codex_mcp.py", "server.py", "wire.py", "ledger.py")


def install(root):
    require(root.is_absolute() and root.resolve() == root)
    parent = root.parent.stat()
    require(parent.st_uid == os.getuid() and not parent.st_mode & 0o022)
    root.mkdir(mode=0o700)
    dest = root / "bin"
    dest.mkdir(mode=0o700)
    for name in SOURCES:
        source = HERE / name
        require(stat.S_ISREG(source.lstat().st_mode))
        data = source.read_bytes()
        target = dest / name
        with target.open("xb") as stream:
            stream.write(data)
        target.chmod(0o400)
        require(target.read_bytes() == data)
        print(hashlib.sha256(data).hexdigest(), " bin/" + name)
    dest.chmod(0o500)


if __name__ == "__main__":
    os.umask(0o077)
    (folder,) = sys.argv[1:]
    install(Path(folder))
