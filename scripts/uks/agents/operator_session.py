"""One trusted operator process per session. No model or cluster credentials in MCP."""

import fcntl
import os
import signal
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from ledger import Ledger
from pod import profile
from wire import Refused, require

from supervisor import Supervisor


def interrupted(*_):
    raise InterruptedError("Private session interrupted")


def main(args):
    action, root, project, repo, config, job = args
    require(action in ("attach", "reconcile") and all(os.isatty(i) for i in range(3)))
    os.umask(0o077)
    for sig in (signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, interrupted)
    ledger = Ledger(Path(root), project, repo)
    ledger.get(job)
    with (ledger.root / (job + ".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        supervisor = Supervisor(ledger, job, profile(config))
        if action == "attach":
            supervisor.start()
        else:
            supervisor.reconcile()
        print(ledger.status(job)["state"])


# Never display subprocess arguments, prompt text or malformed records on failures.
def private_error(kind, error, traceback):
    print(
        str(error)
        if isinstance(error, Refused)
        else "Stopped. Check session status, provider logout, usage and Pod removal.",
        file=sys.stderr,
    )


if __name__ == "__main__":
    sys.excepthook = private_error
    main(sys.argv[1:])
