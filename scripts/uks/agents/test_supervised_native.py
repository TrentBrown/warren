"""Exercise the production native session against a synthetic stdio peer."""

import hashlib
import json
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from supervised import session
from transport import child
from wire import Refused

EMAIL = "private-fixture@example.invalid"
UID = "fixture-pod"


def peer(mode):
    reads = False
    signed_in = False
    login = dict(
        type="chatgptDeviceCode",
        verificationUrl="https://auth.openai.com/device",
        userCode="synthetic",
        loginId="fixture",
    )

    def send(**message):
        print(json.dumps(message), flush=True)

    for line in sys.stdin:
        frame = json.loads(line)
        method = frame["method"]
        if method == "initialized":
            continue
        result = {}
        if method == "account/login/start":
            assert frame["params"] == {"type": "chatgptDeviceCode"}
            result = login
        elif method == "account/logout":
            signed_in = False
        elif method == "account/read":
            name = EMAIL
            if signed_in and reads:
                if mode == "stall":
                    continue
                if mode == "drift":
                    name = "drift@example.invalid"
            result = {
                "account": dict(type="chatgpt", email=name, planType="pro")
                if signed_in
                else None
            }
            reads = signed_in
        elif method == "account/rateLimits/read":
            result = dict(
                ordinaryUsageAllowed=True, rateLimits={"primary": {"usedPercent": 10}}
            )
        elif method == "environment/add":
            params = frame["params"]
            assert (
                params["environmentId"] == UID
                and params["execServerUrl"] == "ws://127.0.0.1:45000"
            )
            assert len(params["authBearerToken"]) == 64
        elif method == "environment/status":
            result = {"status": "ready"}
        else:
            assert method == "initialize"
        send(id=frame["id"], result=result)
        if method == "account/login/start":
            signed_in = True
            send(
                method="account/login/completed",
                params=dict(loginId="fixture", success=True),
            )
    assert not signed_in


class NativeSession(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.binary = self.root / "fixture"
        self.binary.write_bytes(b"test-only")
        self.private = Mock()
        self.private.approve_subscription.return_value = True

    def test_reject_unknown_binary(self):
        with self.assertRaises(Refused):
            session.command(self.binary, self.root)

    @contextmanager
    def login(self, mode="ok"):
        def launch(command):
            self.assertEqual(command[-3:], ["/tools/codex", "app-server", "--stdio"])
            self.assertIn("--clearenv", command)
            self.assertIn("--unshare-all", command)
            self.assertIn("--share-net", command)
            self.assertNotIn(EMAIL, repr(command))
            for name in ("environments.toml", "config.toml"):
                i = command.index("/sandbox/" + name)
                self.assertEqual(command[i - 2], "--ro-bind")
                data = Path(command[i - 1]).read_text()
                if name == "config.toml":
                    self.assertIn('forced_login_method = "chatgpt"', data)
                    self.assertIn('model_provider = "openai"', data)
                    self.assertNotIn("api_key", data.lower())
                else:
                    self.assertEqual(data, "include_local = false\n")
            return child([sys.executable, "-IB", __file__, "peer", mode])

        with (
            patch.object(session, "BINARY", hashlib.sha256(b"test-only").hexdigest()),
            patch.object(session, "child", launch),
            session.authenticated(self.binary, self.private) as current,
        ):
            self.private.approve_subscription.assert_called_once_with(EMAIL, "pro")
            yield current

    def test_native_close(self):
        driver = Mock(uid=UID, closed=False, turn_verified=False)
        driver.identity.return_value = UID

        @contextmanager
        def tunnel(token, stopped):
            self.assertFalse(stopped())
            yield 45000, threading.Event()
            driver.closed = True

        driver.loopback = tunnel
        with self.login() as current:
            current.verify()
            with current.connector(driver, lambda: True)(UID, lambda: False) as link:
                link.verify()
                self.assertEqual(link.environment, UID)
            self.assertTrue(driver.turn_verified and current.closed)

    def test_identity_change(self):
        with self.login("drift") as current:
            with self.assertRaises(Refused):
                current.verify()
        self.assertTrue(current.closed)

    def test_stop_in_native_admission(self):
        stop = threading.Event()
        with self.login("stall") as current:
            current.watch(stop.is_set)
            threading.Timer(0.15, stop.set).start()
            with self.assertRaises(Refused):
                current.verify()
        self.assertTrue(stop.is_set() and current.closed)


if __name__ == "__main__":
    if sys.argv[1:2] == ["peer"]:
        peer(sys.argv[2])
    else:
        unittest.main()
