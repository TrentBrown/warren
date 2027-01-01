"""Fixed worker-only browser exercise. No URL, executable or script from the client."""

import os
import re
import subprocess as sp
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from exercise import AFTER, ROOT, browser_proof
from wire import require

MARKER = Path("/tmp/worker-identity")


def probe(uid, challenge):
    require(MARKER.read_text() == uid)
    with (ROOT / "index.html").open("rb") as page:
        require(page.read(len(AFTER) + 1) == AFTER)
    with tempfile.TemporaryDirectory(dir="/tmp") as home:
        result = sp.run(
            ["/usr/bin/python3", "-IB", "/opt/observer.py"],
            cwd=home,
            env={
                "PATH": "/usr/local/bin:/usr/bin:/bin",
                "HOME": home,
                "TMPDIR": home,
                "CHROME_BIN": os.environ["CHROME_BIN"],
            },
            stdin=sp.DEVNULL,
            stdout=sp.PIPE,
            stderr=sp.DEVNULL,
            timeout=25,
            check=True,
        )
        require(result.stdout == b"PASS\n")
    return browser_proof(uid, challenge)


if __name__ == "__main__":
    (call,) = sys.argv[1:]
    require(re.fullmatch("call_[0-9a-f]{24}", call))
    print(probe(MARKER.read_text(), call.encode()).decode())
