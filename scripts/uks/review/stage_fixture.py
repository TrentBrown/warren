"""Isolated CLI and transport stand-ins for the worker lifecycle tests."""

import os
from pathlib import Path
import pty
import subprocess
import sys
import time
import packet as wire

HERE = Path(__file__).resolve().parent
ANSWER = "private-answer-marker"

FAKE = r"""#!/usr/bin/python3 -I
import json, os, sys, pathlib
base=pathlib.Path(__file__).parent
mode=(base/"mode").read_text()
args=sys.argv[1:]
assert not any("marker" in arg for arg in args)
assert set(os.environ) <= {"HOME","PATH","TERM","LANG","HTTPS_PROXY","DISABLE_AUTOUPDATER","LC_CTYPE"}
assert os.environ["HTTPS_PROXY"]=="http://10.0.0.10:3128"
assert not list(pathlib.Path.cwd().iterdir())
with (base/"calls").open("a") as calls:
    print(args[1] if args[0]=="auth" else "model",file=calls)
print("private-provider-marker",file=sys.stderr)
if args==["auth","login","--claudeai"]:
    assert all(os.isatty(i) for i in range(3))
    assert not list(pathlib.Path.home().iterdir())
    sys.exit(int(mode=="login"))
if args==["auth","status","--json"]:
    print(json.dumps(dict(loggedIn=True,authMethod="api_key" if mode=="api" else "claude.ai",
                          subscriptionType=None if mode=="unknown" else "max",apiProvider="firstParty")))
elif args==["auth","logout"]:
    sys.exit(int(mode=="logout"))
else:
    assert args==["--print","--restricted","--tools","","--strict-mcp-config",
                  "--disable-slash-commands","--no-session-persistence","--output-format","json",
                  "--max-turns","1"]
    packet=json.loads(sys.stdin.read().split("\n",1)[1])
    assert "private-question-marker" in packet["question"]
    assert packet["files"]=={"sub/task.txt":"private-file-marker\n"}
    if mode=="overflow": print("x"*140000); sys.exit()
    print(json.dumps(dict(type="result",subtype="success",is_error=mode=="error",
                          result="private-answer-marker")))
"""

TRANSPORT = r"""#!/usr/bin/python3 -I
import sys, os
assert sys.argv[1:7]==["--kubeconfig","/fake","--context","offline","-n","warren-external-workers"]
assert sys.argv[7:10]==["exec","-i","run-run-"+os.environ["TASK_RUN"][4:]]
assert sys.argv[10:16]==["-c","review","--","/usr/local/bin/python3","-IB","/opt/review.py"]
assert sys.argv[16]=="submit"
assert not any("marker" in arg for arg in sys.argv)
os.execv(sys.executable,[sys.executable,"-IB",os.environ["TEST_WORKER"],*sys.argv[16:]])
"""


def run(*args, data=b"", **kw):
    return subprocess.run(
        args,
        input=data,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=8,
        **kw,
    )


class StageFixture:
    def setup_worker(self, mode):
        root = self.root / mode
        root.mkdir()
        worker = root / "review.py"
        worker.write_bytes((HERE / "review.py").read_bytes())
        source = (HERE / "provider.py").read_text()
        source = source.replace('Path("/tmp/review")', repr_path(root / "session"))
        source = source.replace('"/usr/local/bin/claude"', repr(str(root / "claude")))
        self.assertNotIn("/usr/local/bin/claude", source)
        (root / "provider.py").write_text(source)
        (root / "packet.py").write_bytes((HERE / "packet.py").read_bytes())
        (root / "mode").write_text(mode)
        for file, text in [("kubectl", TRANSPORT), ("claude", FAKE)]:
            (root / file).write_text(text)
            (root / file).chmod(0o700)
        env = dict(
            self.env,
            TASK_RUN=self.target[0],
            TASK_UID=self.target[1],
            TASK_SHA256=self.digest,
            TEST_WORKER=str(worker),
            HTTPS_PROXY="http://10.0.0.10:3128",
            ANTHROPIC_API_KEY="sentinel",
            WARREN_API_TOKEN="sentinel",
            CLAUDE_CODE_OAUTH_TOKEN="sentinel",
            PATH=str(root) + ":/usr/bin:/bin",
        )
        command = [sys.executable, "-IB", worker]
        submit = [
            sys.executable,
            "-IB",
            HERE / "client.py",
            "submit",
            "/fake",
            "offline",
            *self.target,
            wire.APPROVAL,
        ]
        return root, env, command, submit

    def login(self, command, env):
        master, slave = pty.openpty()
        try:
            login = subprocess.run(
                [*command, "login", *self.target],
                env=env,
                stdin=slave,
                stdout=slave,
                stderr=slave,
                timeout=5,
            )
        finally:
            os.close(slave)
            os.close(master)
        return login

    def check_submission(self, mode, submit, env):
        refused = run(*submit[:-1], data=self.raw, env=env)
        self.assertNotEqual(refused.returncode, 0)
        changed = run(*submit, data=self.raw + b" ", env=env)
        self.assertNotEqual(changed.returncode, 0)
        self.assertEqual(changed.stdout, b"")
        reply = run(*submit, data=self.raw, env=env)
        self.assertNotIn(b"marker", reply.stderr)
        if mode == "ok":
            self.assertEqual(reply.returncode, 0, reply.stderr)
            self.assertEqual(
                reply.stdout,
                wire.receipt(*self.target, self.commit, ANSWER),
            )
        else:
            self.assertNotEqual(reply.returncode, 0)
            self.assertEqual(reply.stdout, b"")

    def stage(self, mode="ok"):
        root, env, command, submit = self.setup_worker(mode)
        with subprocess.Popen(
            [*command, "wait"], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        ) as server:
            try:
                for _ in range(300):
                    if (root / "session/home").exists():
                        break
                    time.sleep(0.01)
                login = self.login(command, env)
                self.assertEqual(
                    login.returncode == 0, mode not in ("api", "login", "unknown")
                )
                if login.returncode == 0:
                    self.check_submission(mode, submit, env)
                out, err = server.communicate(timeout=5)
                self.assertEqual(out, b"")
                self.assertNotIn(b"marker", err)
                self.assertEqual(server.returncode == 0, mode == "ok", err)
                if mode == "ok":
                    self.assertNotEqual(
                        run(*submit, data=self.raw, env=env).returncode, 0
                    )
            finally:
                if server.poll() is None:
                    server.kill()
        calls = (root / "calls").read_text().splitlines()
        self.assertEqual(calls[-1], "logout")
        self.assertEqual(
            calls.count("model"), int(mode not in ("api", "login", "unknown"))
        )


def repr_path(path):
    return "Path(" + repr(str(path)) + ")"
