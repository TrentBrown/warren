"""Synthetic approvals and isolated IPC. No account or cluster access."""

import json
import subprocess as sp
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from assignment_fixtures import Native
from codex_connector import Connector
from codex_fixtures import Worker
from exercise import AFTER
from ledger import Ledger
from supervised import account, pilot
from supervised.fixture import prepare
from supervised.frames import Frames
from supervised.session import Link, ready
from wire import Refused

CANARY = "private-test-account@example.invalid"


class Client(unittest.TestCase):
    def test_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "connector"
            install = [sys.executable, "-IB", A / "install_codex.py", root]
            sp.run(install, check=True, capture_output=True)
            dest = root / "bin"
            try:
                self.assertNotEqual(sp.run(install, capture_output=True).returncode, 0)
                messages = [
                    dict(id=1, method="tools/list"),
                    dict(
                        id=2,
                        method="tools/call",
                        params=dict(
                            name="warren_codex_submit", arguments={"prompt": CANARY}
                        ),
                    ),
                ]
                payload = "".join(
                    json.dumps(dict(jsonrpc="2.0", **item)) + "\n" for item in messages
                )
                r = sp.run(
                    [sys.executable, "-IB", dest / "codex_connector.py"],
                    input=payload,
                    text=True,
                    capture_output=True,
                    check=True,
                )
                listing, reply = map(json.loads, r.stdout.splitlines())
                self.assertEqual(len(listing["result"]["tools"]), 4)
                self.assertTrue(reply["result"]["isError"])
                self.assertNotIn(CANARY, r.stdout + r.stderr)
            finally:
                dest.chmod(0o700)

    def test_bound(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch("codex_connector.Warren.call") as send,
        ):
            folder = Path(tmp)
            client = Connector(folder)
            for name, value in (
                ("assignment", "run_0123456789ab\n" + pilot.BASE),
                ("key", "a" * 64),
            ):
                pilot.write(folder / name, value)
            client.call("warren_codex_status", {})
            for content in ("b" * 64, "a" * 64 + "\n"):
                (folder / "key").write_text(content)
                with self.assertRaises(Refused):
                    client.call("warren_codex_status", {})
            (folder / "key").write_text("a" * 64)
            (folder / "key").chmod(0o644)
            with self.assertRaises(Refused):
                client.call("warren_codex_status", {})
            send.assert_called_once()


class Admission(unittest.TestCase):
    def test_signin(self):
        for allowed, accept in (
            (True, True),
            (False, True),
            (None, True),
            (True, False),
        ):
            rpc, private = Mock(), Mock()
            private.approve_subscription.return_value = accept
            rpc.ask.side_effect = [
                {"account": None},
                dict(
                    type="chatgptDeviceCode",
                    userCode="example",
                    verificationUrl="https://auth.openai.com/device",
                    loginId="abc",
                ),
                {"account": dict(type="chatgpt", email=CANARY, planType="plus")},
                dict(
                    ordinaryUsageAllowed=allowed,
                    rateLimits={"primary": {"usedPercent": 4}},
                ),
            ]
            rpc.read.return_value = dict(
                method="account/login/completed",
                params=dict(loginId="abc", success=True),
            )
            if allowed and accept:
                self.assertEqual(account.sign_in(rpc, private), (CANARY, "plus"))
                private.approve_subscription.assert_called_once()
            else:
                with self.assertRaises(Refused):
                    account.sign_in(rpc, private)

    def test_refused(self):
        rpc = Mock()
        for item in [dict(type="apiKey"), dict(type="chatgpt", planType="unknown")]:
            rpc.ask.return_value = {"account": item}
            with self.assertRaises(Refused):
                account.identity(rpc)
        for limits in [
            {},
            dict(primary=None, secondary=None),
            dict(primary=dict(usedPercent=100)),
            dict(primary=dict(usedPercent=False)),
            dict(primary=dict(usedPercent=10), secondary=dict(usedPercent=100)),
            dict(spendControlReached=True),
            dict(rateLimitReachedType="limit"),
        ]:
            rpc.ask.return_value = dict(ordinaryUsageAllowed=True, rateLimits=limits)
            with self.assertRaises(Refused):
                account.capacity(rpc)
        rpc.ask.return_value = {"status": "pending"}
        with self.assertRaises(Refused):
            ready(rpc, "id")
        with self.assertRaises(Refused):
            account.signed_in_event({"method": "account/updated"})
        with self.assertRaises(Refused):
            Link(rpc, "id", Mock()).rpc(
                {"method": "thread/start", "params": {"environments": []}}
            )

    def test_protocol(self):
        with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as p:
            frames = Frames(p, lambda: False, 5)
            for msg in (
                dict(id=4, method="command", params={}),
                dict(id=3, result={}),
                dict(method="error", params={"message": CANARY}),
            ):
                frames.send(msg)
                with self.assertRaises(Refused) as failure:
                    frames.read()
                self.assertNotIn(CANARY, str(failure.exception))
            stop = threading.Event()
            frames.stopped = stop.is_set
            threading.Timer(0.1, stop.set).start()
            with self.assertRaises(Refused):
                frames.read()
            frames.stopped = lambda: False
            frames.deadline = 0
            with self.assertRaises(Refused):
                frames.send({})


class Release(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.active = root / "active"
        prepare(root / "repo")
        self.store = Ledger(root / "state", "fixture", root / "repo")
        self.addCleanup(self.store.db.close)
        self.operator = Mock()
        self.session = Mock(closed=True)
        self.operator.observe.return_value = True
        self.driver = Worker(self.store)
        self.driver.closed = self.driver.browser_checked = self.driver.clean_exit = True
        self.session.connector.return_value = self.connect

    @contextmanager
    def connect(self, uid, stopped):
        with (
            patch("assignment_fixtures.PROMPT", pilot.PROMPT),
            Native().connect(uid, stopped) as link,
        ):
            self.assertNotIn(CANARY, repr(self.driver.files))
            self.driver.files["index.html"] = (0o644, AFTER)
            yield link

    def exercise(self, reject):
        with (
            patch.object(pilot, "RestrictedRemote") as target,
            patch.object(pilot, "Driver", return_value=self.driver),
            pilot.stage(
                self.store, self.active, self.session, self.operator
            ) as assignment,
        ):
            target.assert_called_once()
            target.return_value.bind.assert_called_once()
            h = assignment.host
            h.command(dict(op="start", **h.admission.profile(h.job)))
            private = self.operator.private
            private.confirm.side_effect = lambda stage, *_: stage != reject
            if reject == "observer":
                self.operator.observe.side_effect = lambda job, uid, stage: (
                    stage != "removed"
                )
            with self.assertRaises(Refused):
                assignment.run()
            self.assertTrue(h.halted.is_set())
            self.assertEqual(self.store.get(h.job)["state"], "failed")
            self.assertEqual(
                self.store.get(h.job)["account_pending"], int(reject != "RELEASE")
            )
            self.assertEqual(self.driver.stops, 1)
            self.assertEqual(
                sp.check_output(
                    ["git", "branch", "--list", "warren/*"], cwd=self.store.repo
                ),
                b"",
            )
            with self.assertRaises(Refused):
                assignment.run()
            self.assertEqual(self.driver.starts, 1)
        with (
            self.assertRaises((Refused, FileExistsError)),
            pilot.stage(self.store, self.active, self.session, self.operator),
        ):
            self.fail()

    def test_closed(self):
        self.exercise("CLOSED")

    def test_release(self):
        self.exercise("RELEASE")

    def test_observation(self):
        self.exercise("observer")

    def test_supervision_preflight(self):
        self.operator.qualified.return_value = True
        with patch.object(pilot, "authenticated") as login:
            self.active.mkdir()
            with (
                self.assertRaises(Refused),
                pilot.supervise(self.store, self.active, self.operator),
            ):
                self.fail()
            self.active.rmdir()
            (self.store.root / "supervised-spent").touch()
            with (
                self.assertRaises(Refused),
                pilot.supervise(self.store, self.active, self.operator),
            ):
                self.fail()
            login.assert_not_called()

    def test_supervision_error(self):
        self.operator.qualified.return_value = True
        with patch.object(pilot, "authenticated", side_effect=ValueError(CANARY)):
            with (
                self.assertRaises(Refused) as failed,
                pilot.supervise(self.store, self.active, self.operator),
            ):
                self.fail()
            self.assertIsNone(failed.exception.__context__)
            self.assertNotIn(CANARY, str(failed.exception))

    def test_wrong_source(self):
        (Path(self.store.repo) / "index.html").write_text("changed")
        with self.assertRaises(Refused):
            pilot.fresh(self.store)


if __name__ == "__main__":
    unittest.main()
