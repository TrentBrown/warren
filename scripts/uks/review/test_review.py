"""Linux only. Real Git and PTY, local stand-ins for kubectl and Claude."""

from contextlib import chdir
import io
import json
import os
from pathlib import Path
import pty
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import client
import packet as wire
import review

HERE = Path(__file__).resolve().parent
RUN = "run_0123456789ab"
UID = str(uuid.uuid4())
QUESTION = "Where is the private-question-marker defined?"
FILE = "sub/task.txt"
BODY = "private-file-marker\n"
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


class Assignment(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.enterContext(chdir(self.root))
        self.env = {
            "PATH": "/usr/bin:/bin",
            "HOME": str(self.root),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_DATE": "2026-01-01T00:00:00Z",
            "GIT_COMMITTER_DATE": "2026-01-01T00:00:00Z",
            "GIT_DEFAULT_HASH": "sha1",
        }
        self.enterContext(patch.dict(os.environ, self.env, clear=True))
        self.git("init", "-q")
        (self.root / "sub").mkdir()
        Path(FILE).write_text(BODY)
        Path("link").symlink_to(FILE)
        for name, data in [("nul", b"a\0b"), ("bad", b"\xff"), ("long", b"x" * 49153)]:
            Path(name).write_bytes(data)
        self.git("add", ".")
        self.git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "snapshot",
        )
        self.commit = self.git("rev-parse", "HEAD").decode().strip()
        Path(FILE).write_text("uncommitted")
        self.target = [RUN, UID]
        result = run(
            sys.executable,
            "-IB",
            HERE / "client.py",
            "prepare",
            RUN,
            self.commit,
            FILE,
            data=QUESTION.encode(),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.raw = result.stdout
        self.digest = wire.sha(self.raw)
        self.assertEqual(result.stderr.decode().strip(), self.digest)
        self.target.append(self.digest)

    def git(self, *args):
        return subprocess.check_output(["git", *args], env=self.env)

    def test_snapshot(self):
        info = wire.packet(self.raw, RUN, self.digest)
        self.assertEqual(info["files"], {FILE: BODY})
        self.assertNotEqual(
            self.digest, wire.sha(client.prepare(RUN, self.commit, [FILE], "other"))
        )
        for paths in [
            [],
            [FILE] * 2,
            [FILE] * 13,
            ["../file"],
            ["*.txt"],
            ["/etc/passwd"],
            [":(top)sub/task.txt"],
            ["link"],
            ["sub"],
            ["missing"],
            ["nul"],
            ["bad"],
            ["long"],
            ["sub//task.txt"],
            ["sub/./task.txt"],
        ]:
            with self.assertRaises(ValueError, msg=paths):
                client.prepare(RUN, self.commit, paths, QUESTION)
        for commit in ["HEAD", self.commit[:10], self.commit.upper()]:
            with self.assertRaises(ValueError):
                client.prepare(RUN, commit, [FILE], QUESTION)
        for raw in [
            self.raw + b"\n",
            self.raw.replace(b"{", b'{"version":1,', 1),
            wire.encode({**info, "version": True}),
            wire.encode({**info, "version": 2}),
            wire.encode({**info, "extra": 1}),
            wire.encode({**info, "question": "\x01"}),
            wire.encode({**info, "question": "x" * 4097}),
        ]:
            with self.assertRaises(ValueError):
                wire.packet(raw, RUN, wire.sha(raw))

    def test_receipt(self):
        original = wire.receipt(*self.target, self.commit, ANSWER)
        for key in json.loads(original):
            bad = wire.encode(
                {
                    **json.loads(original),
                    key: "" if key == "untrustedAnswer" else "wrong",
                }
            )
            with self.assertRaises(ValueError):
                wire.validate(bad, *self.target, self.commit)
        for bad in [
            b"",
            original * 2,
            b"x" * (wire.MAX_RECEIPT + 1),
            b'{"success":true}',
        ]:
            with self.assertRaises(ValueError):
                wire.validate(bad, *self.target, self.commit)

    def test_handshake(self):
        # Check that no packet data was available before rejection.
        for hello in [
            b"",
            b"bad\n",
            wire.ready(RUN, str(uuid.uuid4()), self.digest),
            wire.ready(RUN, UID, "a" * 64),
            wire.ready("run_111111111111", UID, self.digest),
        ]:
            process = MagicMock()
            child = process.__enter__.return_value
            child.stdout = io.BytesIO(hello)
            with patch.object(client.subprocess, "Popen", return_value=process):
                with self.assertRaises(ValueError):
                    client.exchange(["fake"], self.raw, *self.target)
            child.stdin.write.assert_not_called()

    def test_status_and_timeouts(self):
        with patch.object(
            review,
            "native",
            return_value='{"loggedIn":true,"authMethod":"oauth_token"}',
        ):
            with self.assertRaises(ValueError):
                review.check_subscription()
        with (
            patch.object(review, "ROOT", self.root),
            patch.object(review, "BINARY", "/bin/sleep"),
            patch.object(review, "environment", return_value={}),
        ):
            Path("task").mkdir()
            with self.assertRaises(ValueError):
                review.native(["10"], 0.05)

    def stage(self, mode="ok"):
        root = self.root / mode
        root.mkdir()
        worker = root / "review.py"
        source = (HERE / "review.py").read_text()
        source = source.replace('Path("/tmp/review")', repr_path(root / "session"))
        source = source.replace('"/usr/local/bin/claude"', repr(str(root / "claude")))
        self.assertNotIn("/usr/local/bin/claude", source)
        worker.write_text(source)
        (root / "packet.py").write_bytes((HERE / "packet.py").read_bytes())
        (root / "mode").write_text(mode)
        for file, text in [("kubectl", TRANSPORT), ("claude", FAKE)]:
            (root / file).write_text(text)
            (root / file).chmod(0o700)
        env = dict(
            self.env,
            TASK_RUN=RUN,
            TASK_UID=UID,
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
        with subprocess.Popen(
            [*command, "wait"], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        ) as server:
            try:
                for _ in range(300):
                    if (root / "session/home").exists():
                        break
                    time.sleep(0.01)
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
                self.assertEqual(
                    login.returncode == 0, mode not in ("api", "login", "unknown")
                )
                if login.returncode == 0:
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

    def test_stage(self):
        for mode in ("ok", "api", "login", "unknown", "overflow", "error", "logout"):
            with self.subTest(mode=mode):
                self.stage(mode)


def repr_path(path):
    return "Path(" + repr(str(path)) + ")"


if __name__ == "__main__":
    if sys.argv[1:2] == ["relay"]:
        RUN = sys.argv[2]
        case = Assignment("test_stage")
        try:
            case.setUp()
            if len(sys.argv) == 3:
                print(case.digest)
            else:
                case.assertEqual(sys.argv[3:], [case.digest])
                case.stage()
        finally:
            case.doCleanups()
    else:
        unittest.main()
