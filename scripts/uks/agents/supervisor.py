"""Supervise a single owner-approved UKS session through confirmed cleanup."""

import hashlib
import json
import os
import select
import subprocess as sp
import sys
import termios
import time
from contextlib import contextmanager

from cluster import Cluster
from pod import manifest
from wire import require

from workspace import Workspace


def confirm(message, word, active=None):
    print(message + f" Type {word}: ", end="", flush=True)
    if active:
        while not select.select([sys.stdin], [], [], 1)[0]:
            active()
        active()
    return input() == word


def fingerprint(p):
    return hashlib.sha256(json.dumps([p["context"], p["sha256"]]).encode()).hexdigest()


@contextmanager
def terminal_settings():
    # kubectl exec -it can be killed before it restores the operator's TTY.
    saved = termios.tcgetattr(0) if os.isatty(0) else None
    try:
        yield
    finally:
        if saved is not None:
            termios.tcsetattr(0, termios.TCSAFLUSH, saved)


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
        with terminal_settings(), sp.Popen(command, env=self.cluster.env) as child:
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

    def check_account(self, active=None):
        require(
            confirm("Confirm provider session closed and included usage only.", "CLOSED", active),
            "Account check pending. Reconcile after verification.",
        )

    def close(self, result):
        if result is None:
            # Absence is proven. Never depend on a lost terminal to finalize failure.
            self.ledger.finish(self.job, pending=True)
            self.check_account()
            self.ledger.confirm_account(self.job)
            return
        delivery, pending = None, True
        try:
            self.check_account(self.active)
            pending = False
            output, check = result
            require(
                confirm(
                    "Release reviewed workspace and optional report to T3?", "RELEASE", self.active
                )
            )
            branch = self.workspace.publish(output, lambda: self.ledger.release(self.job))
            delivery = {**branch, "check_exit": check}
        finally:
            self.ledger.finish(self.job, delivery, pending)

    def reconcile(self):
        require(self.row["profile"] == fingerprint(self.p))
        if self.row["account_pending"]:
            self.check_account()
            self.ledger.confirm_account(self.job)
            return
        require(self.row["reserved"])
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
