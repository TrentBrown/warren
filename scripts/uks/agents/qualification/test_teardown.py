"""Compare the Pod returned by DELETE with earlier evidence in both profiles."""

import copy
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from observations import Observations
from pull_admission import pull_manifest
from pull_fixtures import PullCase
from qualification_profile import manifest
from test_status_contract import deleting
from test_uks_profile import IMAGE, JOB, UID
from wire import Refused

from workspace import Workspace

INVALID_DATE = "2026-02-30T10:00:00Z"


def receipt(record, *, stamp="2028-02-29T10:00:00Z", ready="False"):
    record["metadata"].update(
        generation=2, deletionTimestamp=stamp, deletionGracePeriodSeconds=0
    )
    record["status"]["conditions"] = [{"type": "ContainersReady", "status": ready}]
    return record


class DeletionTime(unittest.TestCase):
    def check(self, stamp, valid):
        for factory in (manifest, pull_manifest):
            expected = factory(JOB, IMAGE)
            sample = receipt(deleting(), stamp=stamp)
            sample["spec"].update(expected["spec"])
            for initial in (True, False):
                with self.subTest(
                    stamp=stamp, receipt=initial, profile=factory.__name__
                ):
                    history = Observations()
                    if valid:
                        history.deleted(
                            sample, expected, UID, "succeeded", receipt=initial
                        )
                    else:
                        with self.assertRaises(Refused):
                            history.deleted(
                                sample, expected, UID, "succeeded", receipt=initial
                            )
                    self.assertEqual(history.conflict, not valid)

    def test_supported_times(self):
        for stamp in (
            "2028-02-29T10:00:00Z",
            "2026-12-30T18:59:59.123456789Z",
            "2026-12-30T10:59:59-08:00",
        ):
            self.check(stamp, True)

    def test_invalid_times(self):
        for stamp in (
            INVALID_DATE,
            "2026-02-29T00:00:00Z",
            "2026-10-09T24:00:00Z",
            "2026-10-09T00:00:00+00:60",
            "2026-10-09T00:00:00+24:00",
            "2026-10-09T00:00:00",
            "2026-10-09 00:00:00Z",
            "2026-10-09T00:00:00Z\n",
            "2026-10-09",
            "now",
            "",
            False,
            None,
        ):
            self.check(stamp, False)


class PullDeletion(PullCase):
    def reply_with_pod(self, **changes):
        delete = self.pods.delete
        self.read_after_delete = 0
        read = self.pods.read

        def remove(uid):
            record = copy.deepcopy(self.pods.current())
            delete(uid)
            return json.dumps(receipt(record, **changes)).encode()

        def observe():
            if self.pods.current() is None:
                self.read_after_delete += 1
            return read()

        self.pods.delete = remove
        self.pods.read = observe

    def test_clean_receipt_then_absence_delivers(self):
        self.reply_with_pod()
        result = self.exercise()
        self.assertEqual(self.read_after_delete, 1)
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertEqual(self.worker.journal.read()["phase"], "closed")
        self.assertIsNone(self.owner.uid())
        row = self.store.get(self.remote.assignment)
        self.assertFalse(row["reserved"])
        self.assertEqual(row["state"], "complete")
        self.assertEqual(
            Workspace(row).git("rev-parse", result["branch"]).decode().strip(),
            result["commit"],
        )

    def disputed(self, **changes):
        self.reply_with_pod(**changes)
        self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assertEqual(self.read_after_delete, 0)
        self.assertEqual(self.pods.calls, ["create", "check", "stop", "delete"])
        self.assertIsNone(self.pods.current())
        self.assertIsNone(self.owner.uid())
        self.assertEqual(self.worker.journal.read()["phase"], "disputed")

    def test_recovered_pull_worker_stops_and_releases(self):
        read = self.pods.read
        shutdown_reads = 0

        def transient():
            nonlocal shutdown_reads
            raw = read()
            if self.pods.calls[-1:] == ["check"]:
                shutdown_reads += 1
                if shutdown_reads == 1:
                    record = json.loads(raw)
                    record["status"]["conditions"] = [
                        {"type": "ContainersReady", "status": "False"}
                    ]
                    return json.dumps(record).encode()
                self.assertLessEqual(shutdown_reads, 3)
            return raw

        remove = self.worker.remove

        def delayed_remove(uid):
            with patch.object(self.pods, "read", transient):
                return remove(uid)

        with (
            patch.object(self.worker, "remove", delayed_remove),
            patch("uks.time.sleep"),
        ):
            result = self.exercise()
        self.assertEqual(shutdown_reads, 3)  # Wait, recover, recheck identity.
        self.assertEqual(self.pods.calls, ["create", "check", "stop", "delete"])
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertIsNone(self.owner.uid())
        self.assertEqual(self.worker.journal.read()["phase"], "closed")

    def test_receipt_alone_claims_readiness(self):
        self.disputed(ready="True")

    def test_receipt_alone_has_invalid_date(self):
        self.disputed(stamp=INVALID_DATE)


if __name__ == "__main__":
    unittest.main()
