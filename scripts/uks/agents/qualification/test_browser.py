"""Browser proof must be fresh and specific to this worker at both stages."""

import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from exercise import AFTER, BEFORE, browser_proof, verify
from ledger import Ledger
from page import probe
from qualify import Approval, fixture, main, qualify
from test_qualification import IMAGE_ID, UID, local_target
from wire import Refused

CALL = "call_" + "a" * 24


class Browser(unittest.TestCase):
    def test_tool_requires_both_lines(self):
        token = browser_proof(UID, CALL.encode()).decode()
        prefix = "Process exited with code 0\nOutput:\n"
        marker = f"proof:{UID}:browser"
        for sep in ("", "\n"):
            verify(3, prefix + token + sep + marker, UID, CALL)
        for bad in (
            "",
            token[:-3],
            token + token,
            token + "more\n",
            browser_proof("other", CALL.encode()).decode(),
            browser_proof(UID, b"stale").decode(),
        ):
            with self.subTest(bad=bad), self.assertRaises(Refused):
                verify(3, prefix + bad + marker, UID, CALL)

    def test_fixed_page_and_observed_result_required(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            marker = root / "worker"
            marker.write_text(UID)
            page = root / "index.html"
            with (
                patch("page.ROOT", root),
                patch("page.MARKER", marker),
                patch.dict("os.environ", CHROME_BIN="/opt/fixture"),
                patch("page.sp.run") as launch,
            ):
                for body in (BEFORE, AFTER + b"extra", b""):
                    page.write_bytes(body)
                    with self.assertRaises(Refused):
                        probe(UID, b"test")
                page.write_bytes(AFTER)
                with self.assertRaises(Refused):
                    probe("other", b"test")
                launch.assert_not_called()
                launch.return_value.stdout = b""
                with self.assertRaises(Refused):
                    probe(UID, b"test")
                launch.return_value.stdout = b"PASS\n"
                self.assertEqual(probe(UID, b"test"), browser_proof(UID, b"test"))
                self.assertTrue(launch.call_args.kwargs["check"])

    def test_callable_consent_before_reservation(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            repo = root / "repo"
            base = fixture(repo)
            store = Ledger(root, "qualification", repo)
            self.addCleanup(store.db.close)
            target = local_target()
            for approval in (
                Approval(confirm=Mock()),
                Approval(confirm=Mock(), consent=False),
                Approval(confirm=Mock(), consent=1),
                Approval(confirm=None, consent=True),
            ):
                with self.assertRaises(Refused):
                    qualify(store, base, target, None, approval)
            target.create.assert_not_called()
            self.assertIsNone(store.db.execute("SELECT * FROM sessions").fetchone())

    def test_cli_does_not_infer_consent_or_accept_a_second_profile(self):
        with tempfile.TemporaryDirectory() as name:
            state = Path(name) / "unused"
            args = ["qualify", "--state", str(state), "--codex", sys.executable]
            for extra in (
                ["--local-image", IMAGE_ID],
                ["--uks-profile", "unused"],
                [
                    "--uks-profile",
                    "unused",
                    "--browser-profile",
                    "old",
                    "--confirm-synthetic-release",
                ],
            ):
                with (
                    patch.object(sys, "argv", args + extra),
                    patch("sys.stderr", io.StringIO()),
                    self.assertRaises(SystemExit) as exc,
                ):
                    main()
                self.assertEqual(exc.exception.code, 2)
                self.assertFalse(state.exists())


if __name__ == "__main__":
    unittest.main()
