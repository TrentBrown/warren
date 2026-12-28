"""Linux only. Real Git and PTY, local stand-ins for kubectl and Claude."""

from contextlib import chdir
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import uuid
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import client
import packet as wire
import provider
from stage_fixture import ANSWER, StageFixture, run

HERE = Path(__file__).resolve().parent
RUN = "run_0123456789ab"
UID = str(uuid.uuid4())
QUESTION = "Where is the private-question-marker defined?"
FILE = "sub/task.txt"
BODY = "private-file-marker\n"


class Assignment(StageFixture, unittest.TestCase):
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
            provider,
            "native",
            return_value='{"loggedIn":true,"authMethod":"oauth_token"}',
        ):
            with self.assertRaises(ValueError):
                provider.check_subscription()
        with (
            patch.object(provider, "ROOT", self.root),
            patch.object(provider, "BINARY", "/bin/sleep"),
            patch.object(provider, "environment", return_value={}),
        ):
            Path("task").mkdir()
            with self.assertRaises(ValueError):
                provider.native(["10"], 0.05)

    def test_stage(self):
        for mode in ("ok", "api", "login", "unknown", "overflow", "error", "logout"):
            with self.subTest(mode=mode):
                self.stage(mode)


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
