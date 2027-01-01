"""Opt-in offline integration with a real Docker worker and scripted Codex responses."""

import json
import os
import subprocess as sp
import sys
import tempfile
import time
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
A = HERE.parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from cluster import timeout
from exercise import AFTER, read_json
from isolation import app
from ledger import Ledger
from qualify import verify_source
from supervised import pilot
from supervised.fixture import prepare
from supervised.frames import Frames
from supervised.session import connected
from targets import Local
from transport import child
from wire import Refused, require

IMAGE = "sha256:485f40a6a78bfe2fcd0490bc5f99898741fc8852751a55f3014cd588ce797c20"


def wait(pred):
    for _ in range(100):
        if pred():
            return
        time.sleep(0.1)
    raise TimeoutError()


class Rehearsal:
    def __init__(self, binary, folder, cancel):
        self.private = self
        self.folder = folder
        self.binary = binary
        self.root = folder / "active"
        self.local = Local(IMAGE)
        self.cancel = cancel
        self.requested = False
        self.closed = False
        self.decisions = []
        self.cluster = self.owner = self.verify_reader = None

    def tool(self, op, **params):
        req = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "warren_codex_" + op, "arguments": params},
        }
        raw = sp.check_output(
            [sys.executable, "-IB", self.folder / "bin/codex_connector.py"],
            input=json.dumps(req).encode() + b"\n",
            timeout=17,
        )
        require(
            (self.root / "key").read_bytes() not in raw
            and pilot.PROMPT.encode() not in raw
        )
        reply = json.loads(raw)["result"]
        if reply.get("isError"):
            return None
        value = json.loads(reply["content"][0]["text"])
        require(value["runId"] == self.run)
        return value

    def console(self, phase):
        sp.run(
            [
                "bun",
                "--no-env-file",
                "-e",
                "import {checkConsole} from './scripts/uks/agents/assignment-console.ts';"
                "const [d,r,p]=process.argv.slice(-3);"
                "await checkConsole(d+'/http',r,await Bun.file(d+'/key').text(),p)",
                str(self.root),
                self.run,
                phase,
            ],
            check=True,
            timeout=20,
        )

    def verify(self):
        require(type(self.local) is Local)

    def observe(self, job, uid, stage):
        return {
            "admission": uid is None,
            "running": uid == self.local.uid,
            "removed": self.local.uid is None and self.closed,
        }[stage]

    def confirm(self, stage, job, proof):
        self.decisions.append(stage)
        return self.closed and self.local.uid is None and not self.cancel

    def notification(self, frame):
        if self.cancel and frame["method"] == "turn/started":
            require(self.tool("cancel")["phase"] == "Stopping")
            self.requested = True

    def connector(self, driver, observe):
        @contextmanager
        def connect(uid, stopped):
            require(driver.target is self.local and uid == self.local.uid)
            wait(lambda: self.tool("status")["phase"] == "interactive")
            self.console("interactive")
            with tempfile.TemporaryDirectory(dir=self.folder) as work, timeout(240):
                with self.offline(Path(work), driver, stopped) as link:
                    yield link
                self.closed = True

        return connect

    @contextmanager
    def offline(self, folder, driver, stopped):
        # This responder runs in a separate network namespace. Relay only
        # its single loopback connection through the original Unix tunnel.
        uid = driver.uid
        with child(app(self.binary, folder, uid)) as proc:

            @contextmanager
            def bridge(token):
                with driver.tunnel(folder, token) as broken:
                    port = int(proc.stdout.readline(10))
                    stream.initialize()
                    yield port, broken

            def finish():
                proof = read_json((folder / "verified").read_bytes())
                require(proof["uid"] == uid and len(proof["calls"]) == 4)

            stream = Frames(proc, stopped, 200)
            stream.observe = self.notification
            with (
                patch.object(driver, "loopback", bridge),
                connected(stream, driver, stopped, self.verify, finish) as link,
            ):
                yield link

    @contextmanager
    def service(self):
        with sp.Popen(
            ["bun", "--no-env-file", HERE / "service.ts", self.root],
            stdout=sp.DEVNULL,
            stderr=sp.DEVNULL,
        ) as p:
            try:
                wait(lambda: (self.root / "http").is_socket())
                yield
            finally:
                p.terminate()
                p.wait(10)

    def inspect(self, store, job):
        verify_source(store.get(job))
        require(self.local.uid is None)

        def git(*args):
            return sp.check_output(["git", *args], cwd=store.repo, timeout=5)

        if self.cancel:
            require(
                self.requested
                and not self.decisions
                and store.get(job)["account_pending"]
            )
            wait(lambda: self.tool("status")["phase"] == "Account check required")
            require(
                not git("branch", "--list", "warren/*") and self.tool("result") is None
            )
            store.confirm_account(job)
            wait(lambda: self.tool("status")["state"] == "cancelled")
        else:
            wait(lambda: self.tool("status")["state"] == "succeeded")
            data = self.tool("result")
            require(self.decisions == ["CLOSED", "RELEASE"])
            commit = data["commit"]
            require(
                data["branch"] == "refs/heads/warren/" + job
                and data["base"] == pilot.BASE
            )
            require(git("rev-parse", data["branch"]).decode().strip() == commit)
            require(
                git("rev-list", "--parents", "-1", commit).decode().split()
                == [commit, pilot.BASE]
            )
            require(git("ls-tree", "--name-only", commit) == b"index.html\n")
            require(git("show", commit + ":index.html") == AFTER)
        self.console("Removal confirmed")
        print(self.run, "cancellation" if self.cancel else "delivery", "passed")

    def exercise(self, store):
        with (
            patch.object(pilot, "RestrictedRemote", return_value=self.local),
            pilot.stage(store, self.root, self, self) as trial,
            self.service(),
        ):
            self.run = trial.host.admission.run
            require(
                self.tool("submit", prompt="different") is None
                and not trial.host.accepted.is_set()
            )
            require(
                self.tool("submit", prompt=pilot.PROMPT) and trial.host.accepted.wait(5)
            )
            require(self.tool("result") is None)
            try:
                trial.run()
            except Refused:
                if not self.requested:
                    raise
            require(trial.driver.clean_exit)
            self.inspect(store, trial.host.job)


def main():
    binary, mode = sys.argv[1:]
    require(mode in ("delivery", "cancel"))
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="w7-") as tmp:
        root = Path(tmp)
        os.environ["HOME"] = tmp
        folder = root / "connector"
        sp.run(
            [sys.executable, "-IB", A / "install_codex.py", folder],
            stdout=sp.DEVNULL,
            check=True,
        )
        prepare(root / "repo")
        store = Ledger(root / "state", "test", root / "repo")
        lab = Rehearsal(Path(binary), folder, mode == "cancel")
        try:
            with closing(store.db):
                lab.exercise(store)
        finally:
            if lab.local.uid and lab.local.cid:
                lab.local.remove(lab.local.uid)
            (folder / "bin").chmod(0o700)


if __name__ == "__main__":
    os.umask(0o077)
    main()
