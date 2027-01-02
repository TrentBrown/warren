"""Private service and stdio client used only in the offline exercise."""

import json
import subprocess as sp
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock

from supervised import account, pilot
from wire import require

HERE = Path(__file__).resolve().parent


def wait(pred):
    for _ in range(100):
        if pred():
            return
        time.sleep(0.1)
    raise TimeoutError()


class LabClient:
    def __init__(self, folder):
        self.folder = folder
        self.root = folder / "active"
        self.run = None
        self.canary = "lab-identity@example.invalid"
        rpc = Mock()
        rpc.ask.side_effect = [
            {"account": None},
            dict(
                type="chatgptDeviceCode",
                loginId="fixture",
                verificationUrl="https://auth.openai.com/device",
                userCode="example",
            ),
            {"account": dict(type="chatgpt", planType="plus", email=self.canary)},
            dict(
                ordinaryUsageAllowed=True, rateLimits=dict(primary=dict(usedPercent=1))
            ),
        ]
        rpc.read.return_value = dict(
            method="account/login/completed",
            params=dict(loginId="fixture", success=True),
        )
        terminal = Mock()
        terminal.approve_subscription.return_value = True
        self.account = account.sign_in(rpc, terminal)
        terminal.approve_subscription.assert_called_once_with(self.canary, "plus")

    def private_check(self, raw):
        require(
            self.account[0].encode() not in raw
            and (self.root / "key").read_bytes() not in raw
        )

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
        self.private_check(raw)
        require(pilot.PROMPT.encode() not in raw)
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

    @contextmanager
    def service(self):
        with (
            tempfile.TemporaryFile() as output,
            sp.Popen(
                ["bun", "--no-env-file", HERE / "service.ts", self.root],
                stdout=output,
                stderr=output,
            ) as p,
        ):
            try:
                wait(lambda: (self.root / "http").is_socket())
                yield
            finally:
                p.terminate()
                p.wait(10)
                output.seek(0)
                self.private_check(output.read())
