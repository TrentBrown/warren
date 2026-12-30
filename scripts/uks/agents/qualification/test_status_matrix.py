"""Independent decision table for the two qualification profiles."""

import copy
import itertools
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import test_uks_lifecycle
from observations import Observations
from pull_admission import pull_manifest
from qualification_profile import manifest
from test_pod_lifecycle import receive, stages, starting, unbound
from test_status_contract import deleting
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID, pod
from wire import Refused


def condition(name, value):
    return {"type": name, "status": value}


class StatusMatrix(unittest.TestCase):
    def check_sample(self, record, result, *, stage="read"):
        for factory in (manifest, pull_manifest):
            expected = factory(JOB, IMAGE)
            sample = copy.deepcopy(record)
            sample["spec"].update(expected["spec"])
            history = Observations()
            with self.subTest(profile=factory.__name__, stage=stage):
                if result is None:
                    with self.assertRaises(Refused):
                        receive(
                            history,
                            stage,
                            sample,
                            expected,
                            "pending" if stage == "lab-delete" else "succeeded",
                        )
                    self.assertTrue(history.conflict)
                    with self.assertRaises(Refused):
                        clean = terminal()
                        clean["spec"].update(expected["spec"])
                        history.observe(clean, expected, UID)
                else:
                    self.assertEqual(
                        receive(history, stage, sample, expected, result), result
                    )
                    self.assertFalse(history.conflict)

    def test_terminal_readiness_table(self):
        values = (None, "False", "True", "Unknown")
        for ready, containers in itertools.product(values, repeat=2):
            with self.subTest(ready=ready, containers=containers):
                sample = terminal()
                sample["status"]["conditions"] = [
                    condition(key, value)
                    for key, value in (
                        ("Ready", ready),
                        ("ContainersReady", containers),
                    )
                    if value is not None
                ]
                clean = ready in (None, "False") and containers in (None, "False")
                self.check_sample(sample, "succeeded" if clean else None)
                failed = terminal(1)
                failed["status"]["conditions"] = sample["status"]["conditions"]
                self.check_sample(failed, "failed" if clean else None)

    def test_generation_at_every_stage(self):
        for stage, original, state in stages():
            bump = original["metadata"]["generation"] == 2
            for field in ("status", "condition"):
                for value in (0, 1, 2, 3, -1, True, False, 1.0, "1", None):
                    with self.subTest(field=field, value=value):
                        sample = copy.deepcopy(original)
                        target = sample["status"]
                        if field == "condition":
                            item = condition("Custom", "True")
                            target["conditions"] = [item]
                            target = item
                        target["observedGeneration"] = value
                        valid = type(value) is int and value in (
                            (0, 1, 2) if bump else (0, 1)
                        )
                        self.check_sample(sample, state if valid else None, stage=stage)

    def test_ambiguous_conditions(self):
        yes, no = condition("Ready", "True"), condition("Ready", "False")
        for conditions in (
            [yes, no],
            [no, yes],
            [no, no],
            [None],
            ["Ready"],
            [{}],
            [condition("", "False")],
            [condition(" ", "False")],
            [condition("Ready", True)],
            [condition("Other", "false")],
            [condition("Other", None)],
            [{"type": "Custom"}],
            {},
            None,
        ):
            with self.subTest(conditions=conditions):
                sample = terminal()
                sample["status"]["conditions"] = conditions
                self.check_sample(sample, None)

    def test_nonterminal_signals_can_only_withhold_exec(self):
        for name in ("Ready", "ContainersReady", "PodScheduled"):
            for value in ("True", "False", "Unknown"):
                with self.subTest(name=name, value=value):
                    for sample in (starting(), pod()):
                        sample["status"]["conditions"] = [condition(name, value)]
                        ready = sample["status"]["containerStatuses"][0]["ready"]
                        self.check_sample(
                            sample, "ready" if ready and value == "True" else "pending"
                        )
        for value in ("False", "Unknown"):
            sample = terminal()
            sample["status"]["conditions"] = [condition("PodScheduled", value)]
            self.check_sample(sample, None)

    def test_readiness_can_recover_in_wait_but_veto_a_new_command(self):
        worker = test_uks_lifecycle.Lifecycle().cluster()
        worker.guard = Mock()
        worker.args = Mock()
        worker.admission = unbound()
        unsure = pod()
        unsure["status"]["conditions"] = [condition("Ready", "Unknown")]
        worker.api.side_effect = [
            json.dumps(item).encode() for item in (unsure, pod(), pod(), unsure)
        ]
        with patch("uks.time.sleep") as wait:
            self.assertEqual(worker.identity(), UID)
            wait.assert_called_once()
        with self.assertRaises(Refused):
            worker.command("check")
        worker.args.assert_not_called()

    def test_executor_readiness_requires_a_boolean(self):
        for factory in (pod, starting, terminal):
            for value in (None, 0, 1, "False", "missing"):
                sample = factory()
                entry = sample["status"]["containerStatuses"][0]
                if value == "missing":
                    del entry["ready"]
                else:
                    entry["ready"] = value
                with self.subTest(factory=factory.__name__, value=value):
                    self.check_sample(sample, None)
        sample = starting()
        sample["status"]["phase"] = "Pending"
        del sample["status"]["containerStatuses"][0]["ready"]
        self.check_sample(sample, None)

    def test_deletion_generation_may_lag_without_masking_conflict(self):
        for factory in (manifest, pull_manifest):
            expected = factory(JOB, IMAGE)
            history = Observations()
            for sample, observed in ((terminal(), 1), (deleting(), 1), (deleting(), 2)):
                sample["spec"].update(expected["spec"])
                sample["status"].update(
                    observedGeneration=observed,
                    conditions=[
                        condition("PodScheduled", "True"),
                        condition("PodReadyToStartContainers", "True"),
                        condition("ContainersReady", "False")
                        | {"observedGeneration": 1},
                    ],
                )
                self.assertEqual(
                    history.observe(
                        sample,
                        expected,
                        UID,
                        deleting="deletionTimestamp" in sample["metadata"],
                    ),
                    "succeeded",
                )
            bad = copy.deepcopy(sample)
            bad["status"]["conditions"][-1]["status"] = "True"
            with self.assertRaises(Refused):
                history.deleted(bad, expected, UID, "succeeded", receipt=False)
            with self.assertRaises(Refused):
                history.deleted(sample, expected, UID, "succeeded", receipt=False)


if __name__ == "__main__":
    unittest.main()
