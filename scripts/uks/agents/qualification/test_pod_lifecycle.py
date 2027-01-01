"""One contradictory reply must stop the lifecycle, regardless of its source."""

import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from delayed_exit_cases import delayed
from observations import Observations
from pull_admission import pull_manifest
from pull_fixtures import PullCase
from qualification_profile import manifest, validate
from test_status_contract import deleting
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID, pod
from wire import Refused


def unbound():
    record = pod()
    del record["spec"]["nodeName"]
    record["status"] = {"phase": "Pending"}
    return record


def starting():
    record = pod()
    record["status"]["containerStatuses"][0]["ready"] = False
    return record


def stages():
    yield "create", unbound(), "pending"
    yield "unscheduled", unbound(), "pending"
    yield "starting", starting(), "pending"
    yield "exec", pod(), "ready"
    yield "exiting", pod() | {"status": delayed()}, "exiting"
    yield "terminal", terminal(), "succeeded"
    yield "old-object", terminal(), "succeeded"
    yield "delete", deleting(), "succeeded"
    yield "final-read", deleting(), "succeeded"
    yield "lab-delete", unbound(), "pending"


def receive(history, stage, record, expected, state):
    if stage == "create":
        return history.created(record, expected, UID)
    if stage in ("delete", "final-read", "lab-delete"):
        history.deleted(record, expected, UID, state, receipt=stage != "final-read")
        return state
    return history.observe(record, expected, UID)


class Lifecycle(unittest.TestCase):
    def check_all(self, stage, original, state, mutations):
        for factory in (manifest, pull_manifest):
            expected = factory(JOB, IMAGE)
            good = copy.deepcopy(original)
            good["spec"].update(expected["spec"])
            with self.subTest(stage=stage, profile=factory.__name__, control=True):
                self.assertEqual(
                    receive(Observations(), stage, good, expected, state), state
                )
            for name, mutate in mutations.items():
                with self.subTest(stage=stage, profile=factory.__name__, fault=name):
                    bad = copy.deepcopy(good)
                    mutate(bad)
                    history = Observations()
                    with self.assertRaises(Refused):
                        receive(history, stage, bad, expected, state)
                    self.assertTrue(history.conflict)
                    with self.assertRaises(Refused):
                        receive(history, stage, good, expected, state)

    def test_common_contract_at_every_stage(self):
        for stage, record, result in stages():
            self.check_all(
                stage,
                record,
                result,
                {
                    "error": lambda p: p.update(code=409),
                    "reason": lambda p: p.update(reason="Forbidden"),
                    "identity": lambda p: p["metadata"].update(uid="other"),
                    "metadata": lambda p: p["metadata"].update(ownerReferences=[{}]),
                    "generation": lambda p: p["metadata"].update(generation=True),
                    "injected": lambda p: p["spec"].update(hostPID=True),
                    "node": lambda p: p["spec"].update(nodeName=None),
                    "extra": lambda p: p["status"].update(initContainerStatuses=[{}]),
                },
            )

    def test_no_execution_without_assignment(self):
        for stage in ("create", "unscheduled", "lab-delete"):
            self.check_all(
                stage,
                unbound(),
                "pending",
                {
                    "running": lambda p: p.update(status=starting()["status"]),
                    "ready": lambda p: p.update(status=pod()["status"]),
                    "terminal": lambda p: p.update(status=terminal()["status"]),
                    "pending-running": lambda p: p.update(
                        status=starting()["status"] | {"phase": "Pending"}
                    ),
                    "scheduled": lambda p: p["status"].update(
                        conditions=[{"type": "PodScheduled", "status": "True"}]
                    ),
                    "started": lambda p: p["status"].update(
                        startTime="2026-12-30T01:00:00Z"
                    ),
                },
            )

    def test_unscheduled_waiting(self):
        record = unbound()
        entry = starting()["status"]["containerStatuses"][0]
        entry.pop("containerID")
        entry["state"] = {"waiting": {}}
        record["status"].update(
            conditions=[{"type": "PodScheduled", "status": "False"}],
            containerStatuses=[entry],
        )
        self.check_all(
            "unscheduled",
            record,
            "pending",
            {
                "started": lambda p: p["status"]["containerStatuses"][0].update(
                    started=True
                ),
                "executor": lambda p: p["status"]["containerStatuses"][0].update(
                    containerID="running"
                ),
            },
        )

    def test_bound_unready_is_not_unassigned(self):
        expected = manifest(JOB, IMAGE)
        history = Observations()
        self.assertEqual(history.created(unbound(), expected, UID), "pending")
        self.assertEqual(history.observe(starting(), expected, UID), "pending")
        self.assertEqual(history.observe(pod(), expected, UID), "ready")
        self.assertEqual(history.observe(starting(), expected, UID), "pending")
        self.assertEqual(history.observe(terminal(), expected, UID), "succeeded")

    def test_profile_checks_outer_fields_and_binding(self):
        missing = starting()
        del missing["spec"]["nodeName"]
        for bad in (missing, terminal() | {"code": 409}):
            with self.subTest(bad=bad["status"]["phase"]), self.assertRaises(Refused):
                validate(bad, manifest(JOB, IMAGE), UID)


class PullCreation(PullCase):
    def test_running_before_scheduling_never_publishes(self):
        create = self.pods.create

        def impossible(body):
            record = json.loads(create(body))
            record["status"] = starting()["status"]
            return json.dumps(record).encode()

        self.pods.create = impossible
        self.blocked()
        self.assertEqual(self.pods.calls, ["create"])
        self.assert_submission_held()
        self.assertTrue(self.worker.observed.conflict)


if __name__ == "__main__":
    unittest.main()
