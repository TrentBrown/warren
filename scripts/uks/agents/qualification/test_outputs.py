"""Only complete successful native tool outputs advance the script."""

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from exercise import MARKS, browser_proof, read_json, tool, verify
from responder import Script
from test_qualification import HEADER, UID
from wire import Refused

PATCHED = (
    "Exit code: 0\nWall time: 0 seconds\nOutput:\n"
    "Success. Updated the following files:\nM index.html\n"
)


class Results(unittest.TestCase):
    def test_patch_status_and_call_id(self):
        script = Script(UID)
        script.calls = ["read", "patch"]
        script.position = 2
        result = {"type": "custom_tool_call_output", "call_id": "patch"}
        read = {
            "type": "function_call_output",
            "call_id": "read",
            "output": HEADER + f"proof:{UID}:original\n",
        }
        history = [tool(0, "read"), read, tool(1, "patch"), result]
        message = {"input": history, "tools": [{"name": "exec_command"}]}
        for bad in (
            PATCHED + "Interrupted",
            PATCHED.replace("code: 0", "code: 1"),
            PATCHED.replace("M index", "D index"),
            PATCHED + "M second.html\n",
            PATCHED.split("Output:\n")[1],
            "Failure: no Success for index.html",
        ):
            result["output"] = bad
            with self.subTest(bad=bad), self.assertRaises(Refused):
                script.response(message)
            self.assertEqual(script.position, 2)
        result["output"] = PATCHED
        failed = dict(result, output="Interrupted")
        for bad in (
            [failed, *history],
            [*history[:-1], failed, result],
            [*history, failed],
            [*history, result],
            [*history[:-1], dict(result, status="incomplete")],
            [*history[:-1], dict(result, error="interrupted")],
            [*history[:1], dict(read, status="failed"), *history[2:]],
            [*history[:2], dict(history[2], status="cancelled"), result],
        ):
            with self.assertRaises(Refused):
                script.response(dict(message, input=bad))
            self.assertEqual(script.position, 2)
        result["call_id"] = "read"
        with self.assertRaises(Refused):
            script.response(message)
        result["call_id"] = "patch"
        self.assertEqual(script.response(message)["name"], "exec_command")

    def test_duplicate_fields(self):
        for raw in (
            '{"input":[{"output":"Interrupted","output":"Success"}]}',
            '[{"State":{"OOMKilled":true,"OOMKilled":false}}]',
        ):
            with self.assertRaises(Refused):
                read_json(raw)

    def test_wrong_marker(self):
        for marker in ("proof:other:browser", f"proof:{UID}:tested"):
            body = browser_proof(UID, b"call").decode() + marker + "\n"
            with self.assertRaises(Refused):
                verify(3, HEADER + body, UID, "call")

    def test_unambiguous_shell_results(self):
        for index in (0, 2, 3):
            prefix = browser_proof(UID, b"call").decode() if index == 3 else ""
            body = prefix + f"proof:{UID}:{MARKS[index]}\n"
            verify(index, HEADER + body, UID, "call")
            for bad in (
                HEADER.replace("code 0", "code 01") + body,
                HEADER + "Process exited with code 1\n" + body,
                HEADER + "Interrupted\n" + body,
                HEADER + body + body,
                HEADER + body + "Failed",
            ):
                with self.subTest(index=index, bad=bad), self.assertRaises(Refused):
                    verify(index, bad, UID, "call")


if __name__ == "__main__":
    unittest.main()
