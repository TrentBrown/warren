"""One trusted operator process per session. No model or cluster credentials in MCP."""

import fcntl
import hashlib
import json
import os
import select
import signal
import subprocess as sp
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from cluster import Cluster
from ledger import Ledger
from pod import manifest, profile
from wire import Refused, require

from workspace import Workspace


def interrupted(*_):
    raise InterruptedError("Private session interrupted")


def confirm(message, word, active=None):
    print(message + f" Type {word}: ", end="", flush=True)
    if active:
        while not select.select([sys.stdin], [], [], 1)[0]:
            active()
        active()
    return input() == word


def fingerprint(p):
    return hashlib.sha256(json.dumps([p["context"], p["sha256"]]).encode()).hexdigest()


class Supervisor:
    def __init__(self, ledger, job, p):
        self.ledger, self.job, self.p = ledger, job, p
        self.row = ledger.get(job)
        self.cluster = Cluster(p, job)
        self.workspace = Workspace(self.row)

    def active(self):
        require(not self.ledger.get(self.job)["stop"], "Cancellation requested")

    def monitor(self, command):
        self.active()
        with sp.Popen(command, env=self.cluster.env) as child:
            try:
                while child.poll() is None:
                    self.active()
                    try:
                        child.wait(timeout=1)
                    except sp.TimeoutExpired:
                        continue
                return child.returncode
            finally:
                if child.poll() is None:
                    child.kill()

    def conversation(self):
        self.ledger.phase(self.job, "interactive")
        try:
            require(self.monitor(self.cluster.exec_args("open", tty=True)) == 0)
        except BaseException:
            self.cluster.logout()
            raise
        self.active()
        self.ledger.phase(self.job, "checking")
        print("Optional test command on a private copy:", ascii(self.p["check"]))
        if confirm("Run in the checks container?", "TEST", self.active):
            status = self.monitor(self.cluster.check_args(self.p["check"]))
            print("Check exit code", status)
            return status
        return None

    def execute(self, packet):
        pod = manifest(self.row, self.p, packet)
        self.ledger.reserve(self.job, self.p["limits"], fingerprint(self.p), pod)
        try:
            self.active()
            uid = self.cluster.create(pod)
            self.ledger.phase(self.job, "provisioning", uid)
            for _ in range(120):
                self.active()
                if self.cluster.ready():
                    break
                time.sleep(1)
            else:
                raise TimeoutError("Pod readiness timed out")
            self.active()
            self.cluster.load(packet)
            status = self.conversation()
            self.active()
            return self.cluster.save(), status
        finally:
            try:
                self.ledger.phase(self.job, "cleanup-required", self.cluster.uid)
            finally:
                require(self.cluster.uid, "Creation unconfirmed. Reconcile the session.")
                self.cluster.remove()
            self.ledger.phase(self.job, "account-check")

    def start(self):
        require(self.row["state"] == "pending")
        payload = self.workspace.snapshot()
        packet = self.row["prompt"].encode() + b"\0" + payload
        print(
            "Project, commit, provider:",
            ascii((self.row["project"], self.row["base"], self.row["provider"])),
        )
        print("Entire committed workspace. Skipped links:", ascii(list(self.workspace.links)))
        print("Prompt:", ascii(self.row["prompt"]))
        print("Assignment SHA-256:", hashlib.sha256(packet).hexdigest())
        print("Check trusted sources, image, namespace isolation, egress, repository, hosting and")
        print("parallel-use permission, included subscription capacity and paid overflow disabled.")
        require(confirm("Approve this assignment and confirm every check?", "APPROVE"))
        result = None
        try:
            result = self.execute(packet)
        finally:
            if self.ledger.get(self.job)["state"] == "account-check":
                self.close(result)

    def close(self, result):
        require(
            confirm("Confirm provider session closed and included usage only.", "CLOSED"),
            "Account check pending. Reconcile after verification.",
        )
        delivery = None
        try:
            if result is not None:
                output, check = result
                require(confirm("Release reviewed workspace and optional report to T3?", "RELEASE"))
                branch = self.workspace.publish(output, lambda: self.ledger.release(self.job))
                delivery = {**branch, "check_exit": check}
        finally:
            self.ledger.finish(self.job, delivery)

    def reconcile(self):
        require(self.row["reserved"] and self.row["profile"] == fingerprint(self.p))
        self.cluster.uid = self.row["uid"]
        require(
            confirm(
                "Verify prior process ended, resolve unknown creates and discard pending work?",
                "RECONCILE",
            )
        )
        self.cluster.expected = json.loads(self.row["manifest"])
        try:
            if self.cluster.uid and self.row["state"] in ("interactive", "cleanup-required"):
                self.cluster.logout_if_present()
        finally:
            self.cluster.remove()
        self.close(None)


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
