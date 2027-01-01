"""Synthetic Pod API with a real qualification ledger and disposable Git repository."""

import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from exercise import AFTER
from ledger import Ledger
from pull_owner import SyntheticOwner
from pull_recovery import recover
from pull_trial import PullTrial
from qualification_profile import GUARDS
from qualify import Approval, fixture, qualify
from targets import Remote
from test_delivery import run
from test_qualification import reply
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, POLICY, UID, pod
from wire import Refused, require

from workspace import Workspace


class Pods:
    def __init__(self):
        self.obj = None
        self.calls = []

    def network(self):
        return json.dumps({"items": [POLICY]}).encode()

    def create(self, body):
        require(self.obj is None)
        self.calls.append("create")
        self.obj = copy.deepcopy(body)
        self.obj["metadata"].update(uid=UID, generation=1)
        self.obj["status"] = {"phase": "Pending"}
        receipt = self.read()
        self.obj["status"] = pod()["status"]
        self.obj["spec"]["nodeName"] = "fixture"
        return receipt

    def current(self):
        return self.obj

    def read(self):
        return json.dumps(self.obj).encode() if self.obj is not None else b""

    def command(self, action, uid):
        require(uid == UID)
        self.calls.append(action)
        if action == "check":
            return reply(AFTER, uid=uid)
        require(action == "stop")
        self.obj["status"] = terminal()["status"]
        return [sys.executable, "-IB", "-c", "pass"]

    def delete(self, uid):
        require(self.obj["metadata"]["uid"] == uid)
        name = self.obj["metadata"]["name"]
        self.calls.append("delete")
        self.obj = None
        return json.dumps(
            {
                "kind": "Status",
                "apiVersion": "v1",
                "metadata": {},
                "status": "Success",
                "details": {"name": name, "kind": "pods", "uid": uid},
            }
        ).encode()


class PullCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        repo = root / "repo"
        self.base = fixture(repo)
        self.store = Ledger(root, "qualification", repo)
        self.addCleanup(self.store.db.close)
        self.owner = SyntheticOwner()
        self.pods = Pods()
        self.worker = PullTrial(
            IMAGE, self.owner, lambda: self.remote.active(), self.pods, self.store
        )
        self.worker.p["verified"] = dict.fromkeys(GUARDS, True)
        with patch("targets.UKS", return_value=self.worker):
            self.remote = Remote(None)
        self.confirm = Mock(side_effect=self.after_cleanup)

    def assert_submission_held(self):
        if not hasattr(self.worker, "journal"):
            self.assertIsNone(self.owner.uid())
            return
        row = self.worker.journal.read()
        self.assertEqual(row["phase"], "submitted")
        self.assertTrue(row["secret_uid"])
        self.assertEqual(row["secret_uid"], self.owner.uid())
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])

    def assert_pull_release_refused(self):
        journal = self.worker.journal
        self.assert_submission_held()
        before = dict(journal.read())
        with self.assertRaises(Refused):
            journal.release(self.owner, before["secret_uid"])
        self.assertEqual(dict(journal.read()), before)
        self.assertEqual(self.owner.uid(), before["secret_uid"])

    def after_cleanup(self, *_):
        self.assertIsNone(self.owner.uid())
        self.assertIsNone(self.pods.current())
        return True

    def exercise(self):
        with patch("qualify.run_turn", side_effect=run):
            return qualify(
                self.store,
                self.base,
                self.remote,
                None,
                Approval(confirm=self.confirm, consent=True),
            )

    def blocked(self):
        with self.assertRaises(Refused):
            self.exercise()
        self.confirm.assert_not_called()
        row = self.store.get(self.remote.assignment)
        self.assertEqual(row["state"], "cleanup-required")
        self.assertTrue(row["reserved"])
        self.assertIsNone(row["result"])
        self.assertFalse(Workspace(row).git("for-each-ref", "refs/heads/warren/"))
        with self.assertRaises(Refused):
            self.remote.create(self.remote.assignment)

    def restart(self, *, image=IMAGE):
        # Only the simulated API objects survive. Fresh connection, no trial
        # instance or original driver in the recovery path.
        job = self.remote.assignment
        self.store.db.close()
        self.store = Ledger(self.store.root, "qualification", Path(self.store.repo))
        self.addCleanup(self.store.db.close)
        recover(self.store, job, image, self.owner, self.pods)
