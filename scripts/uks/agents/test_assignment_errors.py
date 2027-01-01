"""Privacy on host failure, malformed stdio and precise turn rejection."""

import io
import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_assignment as fixture
from assignment.operator import execute
from codex_mcp import handle

from server import serve


def raise_provider_error():
    raise RuntimeError("private-transport-exception")


def broken_job():
    case = fixture.Suite()
    case.setUp()
    try:
        host = case.start()
        case.native.read = raise_provider_error
        try:
            execute(host, case.worker, case.native.connect, lambda *_: True)
        finally:
            row = case.store.get(host.job)
            assert row["state"] == "failed" and row["account_pending"]
            assert case.worker.stops == 1 and not row["result"]
            print("reconciled")
    finally:
        case.doCleanups()


class Errors(unittest.TestCase):
    def test_host_exception(self):
        result = subprocess.run(
            [sys.executable, "-IB", __file__, "fail"],
            capture_output=True,
            timeout=10,
            check=False,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, b"reconciled\n")
        self.assertNotIn(b"private-transport-exception", result.stderr)
        self.assertIn(b"Assignment stopped", result.stderr)

    def test_bad_metadata(self):
        for raw in (
            "NaN",
            "Infinity",
            "-Infinity",
            "1e999",
            "false",
            "null",
            "[]",
            "{}",
        ):
            with self.subTest(raw=raw):
                frame = (
                    '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":'
                    '{"name":"warren_codex_cancel","arguments":{},"_meta":'
                    '{"progressToken":' + raw + "}}}\n"
                )
                output = io.StringIO()
                client = Mock()
                client.call.return_value = {}
                with (
                    patch("sys.stdin", io.TextIOWrapper(io.BytesIO(frame.encode()))),
                    patch("sys.stdout", output),
                ):
                    serve(client, handle)
                client.call.assert_not_called()
                reply = json.loads(output.getvalue())
                self.assertTrue("error" in reply or reply["result"]["isError"])


if __name__ == "__main__":
    if sys.argv[1:] == ["fail"]:
        broken_job()
    else:
        unittest.main()
