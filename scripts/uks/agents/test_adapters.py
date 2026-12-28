"""Exercise provider invocation, exec transport and MCP framing without credentials."""

import hashlib
import json
import os
import subprocess as sp
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import native
import pod
import wire
from cluster import Cluster
from session_fixtures import CONFIG, UID

HERE = Path(__file__).resolve().parent
CLAUDE = {
    "loggedIn": True,
    "subscriptionType": "max",
    "apiProvider": "firstParty",
    "apiKeySource": None,
    "authMethod": "claude.ai",
}
LOGIN = b"Logged in using ChatGPT"


class Adapters(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.enterContext(patch.object(native, "HOME", self.root))
        self.enterContext(patch.object(native, "ROOT", self.root / "work"))
        self.enterContext(patch.object(os, "isatty", return_value=True))
        self.enterContext(
            patch.dict(
                os.environ,
                HTTPS_PROXY="http://10.0.0.1:3128",
                OPENAI_API_KEY="forbidden",
                ANTHROPIC_API_KEY="forbidden",
            )
        )

    def test_both_routes(self):
        for provider in ("claude", "codex"):
            status = LOGIN if provider == "codex" else json.dumps(CLAUDE).encode()
            with patch("builtins.input", return_value="SEND"), patch.object(sp, "run") as run:
                run.return_value.stdout = status
                native.interact(provider, "implement this")
                self.assertEqual(run.call_count, 5)
                calls = run.call_args_list
                for call in calls:
                    self.assertNotIn("forbidden", call.kwargs["env"].values())
                command = calls[2].args[0]
                self.assertNotIn("--print", command)
                self.assertNotIn("exec", command)
                self.assertIn("implement this", command[-1])
                self.assertNotIn("stdout", calls[2].kwargs)
                self.assertIn("logout", calls[-1].args[0])
                if provider == "claude":
                    self.assertIn("--restricted", command)
                    settings = json.loads(command[command.index("--settings") + 1])
                    denied = settings["permissions"]["deny"]
                    for root in ("session", "proc", "tmp", "dev", "sys"):
                        self.assertIn(f"Read(//{root}/**)", denied)
                        self.assertIn(f"Edit(//{root}/**)", denied)
                    self.assertIn("--strict-mcp-config", command)
                    self.assertIn("Read,Glob,Grep,Edit,Write", command)
                else:
                    self.assertIn("--strict-config", command)
                    policy = tomllib.loads(native.CODEX_POLICY.decode())
                    permissions = policy["permissions"][policy["default_permissions"]]
                    fs = permissions["filesystem"]
                    self.assertEqual(fs[":workspace_roots"]["."], "write")
                    self.assertEqual(fs[":minimal"], "read")
                    self.assertEqual(fs["/session"], "deny")
                    self.assertFalse(permissions["network"]["enabled"])
                    self.assertEqual(policy["approval_policy"], "never")

    def test_bad_route(self):
        for bad in (
            {"apiKeySource": "env"},
            {"subscriptionType": None},
            {"loggedIn": False},
            {"authMethod": "console"},
            {"apiProvider": "bedrock"},
        ):
            with self.assertRaises(wire.Refused):
                native.check_route("claude", json.dumps(CLAUDE | bad))
        for raw in (b"Logged in with an API key", b"", LOGIN + b" plus extras"):
            with self.assertRaises(wire.Refused):
                native.check_route("codex", raw)

    def test_refusal_and_interruption(self):
        for effect in (["DECLINE"], [EOFError()]):
            with patch("builtins.input", side_effect=effect), patch.object(native, "run") as run:
                run.return_value = json.dumps(CLAUDE)
                with self.assertRaises((wire.Refused, EOFError)):
                    native.interact("claude", "private")
                self.assertEqual(run.call_count, 3)
                self.assertEqual(run.call_args.args[1], ["auth", "logout"])

    def test_profile(self):
        key = self.root / "offline"
        key.write_bytes(b"fake")
        config = CONFIG | {"kubeconfig": str(key), "sha256": hashlib.sha256(b"fake").hexdigest()}
        file = self.root / "profile"
        file.write_text(json.dumps(config))
        self.assertEqual(pod.profile(file), config)
        for bad in (
            {"enabled": False},
            {"sha256": "a" * 64},
            {"proxy": "1.1.1.1"},
            {"image": "latest"},
            {"limits": {"total": 1}},
            {"api_key": "ignored"},
        ):
            file.write_text(json.dumps(config | bad))
            with self.assertRaises(wire.Refused):
                pod.profile(file)

    def test_exec_transfer(self):
        cluster = Cluster(CONFIG, "job")
        cluster.uid = UID
        fixture = self.root / "fake.py"
        fixture.write_text("""
import sys, hashlib
action, uid = sys.argv[1:]
if action == 'load':
    print('READY', uid, flush=True)
    assert sys.stdin.buffer.read() == b'input'
else:
    sys.stdout.buffer.write(hashlib.sha256(b'result').digest() + b'result')
""")
        cluster.exec_args = lambda action: [sys.executable, str(fixture), action, UID]
        cluster.load(b"input")
        self.assertEqual(cluster.save(), b"result")
        cluster.uid = "replacement"
        with self.assertRaises(wire.Refused):
            cluster.load(b"private")
        with self.assertRaises(wire.Refused):
            wire.unframe(wire.frame(b"x")[:-1])

    def test_mcp_stdio(self):
        def request(i, method, params):
            return (
                json.dumps({"jsonrpc": "2.0", "id": i, "method": method, "params": params}) + "\n"
            )

        payload = request(1, "initialize", {}) + request(2, "tools/list", {})
        payload += request(
            3,
            "tools/call",
            {
                "name": "warren_agent_start",
                "arguments": {
                    "provider": "claude",
                    "commit": "1" * 40,
                    "prompt": "never-echo-this",
                },
            },
        )
        result = sp.check_output(
            [sys.executable, "-IB", HERE / "server.py", self.root / "private", "test", self.root],
            input=payload.encode(),
        )
        rows = [json.loads(line) for line in result.splitlines()]
        self.assertEqual(len(rows[1]["result"]["tools"]), 4)
        self.assertIn(b"pending", result)
        self.assertNotIn(b"never-echo-this", result)


if __name__ == "__main__":
    unittest.main()
