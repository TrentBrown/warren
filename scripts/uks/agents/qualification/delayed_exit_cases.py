"""Terminal detail must survive the wait from Running to a final phase."""

import json
import sys
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE


def delayed(code=0):
    status = terminal(code)["status"]
    status["phase"] = "Running"
    entry = status["containerStatuses"][0]
    entry.update(image=IMAGE, imageID=IMAGE)
    if code:
        entry["state"]["terminated"]["reason"] = "Error"
    return status


def inject(case, *, after_stop=False, change=None):
    read = case.pods.read
    case.injected = False

    def scripted():
        raw = read()
        if not raw:
            return raw
        record = json.loads(raw)
        if record["status"]["phase"] == "Pending":
            return raw
        entry = record["status"]["containerStatuses"][0]
        entry.update(image=IMAGE, imageID=IMAGE)
        if (not after_stop or "stop" in case.pods.calls) and not case.injected:
            case.injected = True
            record["status"] = delayed(0 if after_stop else 1)
            if change:
                change(record)
        elif not after_stop:
            record["status"] = terminal(1)["status"]
            entry = record["status"]["containerStatuses"][0]
            entry.update(image=IMAGE, imageID=IMAGE)
            entry["state"]["terminated"]["reason"] = "Error"
        if record["status"]["phase"] in ("Succeeded", "Failed"):
            case.pods.obj["status"] = record["status"]
        return json.dumps(record).encode()

    case.pods.read = scripted


class Startup:
    def test_delayed_failure(self):
        inject(self)
        self.released()
        self.assertTrue(self.injected)
        self.sleep.assert_called_once_with(1)

    def test_exit_changed(self):
        def change(record):
            record["status"] = delayed()

        inject(self, change=change)
        self.held()
        self.assertTrue(self.worker.observed.conflict)

    def test_exiting_but_ready(self):
        inject(
            self,
            change=lambda p: p["status"]["containerStatuses"][0].update(ready=True),
        )
        self.held()
        self.assertTrue(self.worker.observed.conflict)

    def test_generation_drift(self):
        inject(self, change=lambda p: p["metadata"].update(generation=2))
        self.held()
        self.assertTrue(self.worker.observed.conflict)


class Shutdown:
    def test_delayed_after_stop(self):
        inject(self, after_stop=True)
        with patch("uks.time.sleep"):
            result = self.exercise()
        self.assertTrue(self.injected)
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertFalse(self.store.get(self.remote.assignment)["reserved"])
        self.assertIsNone(self.owner.uid())

    def test_failed_after_stop(self):
        inject(self, after_stop=True, change=lambda p: p.update(status=delayed(1)))
        with patch("uks.time.sleep"):
            self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assert_submission_held()
