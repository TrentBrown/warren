"""Synthetic approvals and isolated IPC. No account or cluster access."""

import json
import subprocess as sp
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from codex_connector import Connector
from supervised import account, pilot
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


if __name__ == "__main__":
    unittest.main()
