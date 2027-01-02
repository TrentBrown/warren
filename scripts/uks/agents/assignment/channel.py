"""Single-use private controller socket. The trusted host owns the containing directory."""

import json
import os
import socketserver
import sqlite3
import threading
from contextlib import closing, contextmanager

from ledger import Ledger
from wire import Refused, require


def snapshot(store, job):
    row = store.get(job)
    phase = row["state"]
    reply = {
        "phase": phase,
        "generation": row["uid"],
        "stop": bool(row["stop"]),
        "account": phase in ("failed", "cancelled") and bool(row["account_pending"]),
    }
    if phase == "complete":
        require(not row["reserved"] and not row["stop"] and not row["account_pending"])
        result = store.result(job)
        require(result["base"] == row["base"] and result["check_exit"] == 0)
        reply.update(commit=result["commit"], branch=result["branch"])
    return reply


class Host:
    def __init__(self, store, admission):
        self.store = store
        self.admission = admission
        self.job = admission.stage(store)
        self.accepted = threading.Event()
        self.halted = threading.Event()

    def command(self, msg):
        profile = self.admission.profile(self.job)
        op = msg.pop("op")
        require(msg == profile and op in ("inspect", "start", "cancel"))
        store = Ledger(self.store.root, self.store.project, self.store.repo)
        with closing(store.db):
            if op == "start":
                require(
                    not self.halted.is_set()
                    and not self.accepted.is_set()
                    and store.get(self.job)["state"] == "pending"
                )
                self.accepted.set()
            elif op == "cancel":
                store.cancel(self.job)
            data = snapshot(store, self.job)
            if self.halted.is_set():
                require(
                    data["phase"]
                    in (
                        "failed",
                        "cancelled",
                        "complete",
                        "cleanup-required",
                        "account-check",
                    )
                )
            if data["phase"] == "pending" and self.accepted.is_set():
                data["phase"] = "accepted"
            return dict(
                runId=profile["runId"],
                job=self.job,
                base=profile["base"],
                **data,
            )


class Control(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(2)
        try:
            line = self.rfile.readline(1025)
            require(len(line) <= 1024 and line.endswith(b"\n"))
            result = self.server.host.command(json.loads(line))
        except (
            Refused,
            ValueError,
            TypeError,
            KeyError,
            OSError,
            sqlite3.Error,
            AttributeError,
        ):
            result = {}
        self.wfile.write(json.dumps(result).encode() + b"\n")


class Endpoint(socketserver.UnixStreamServer):
    def handle_error(self, request, client_address):
        # Lost acknowledgements never start a second turn.
        return


@contextmanager
def listen(host, path):
    parent = path.parent.lstat()
    require(path.is_absolute() and path.parent.resolve() == path.parent)
    require(parent.st_uid == os.getuid() and not parent.st_mode & 0o077)
    with Endpoint(str(path), Control) as server:
        path.chmod(0o600)
        server.host = host
        thread = threading.Thread(target=server.serve_forever, args=(0.05,))
        thread.start()
        try:
            yield
        finally:
            server.shutdown()
            thread.join()
            path.unlink()
