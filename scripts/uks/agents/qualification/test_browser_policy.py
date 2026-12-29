"""Check the exact browser exception and both role boundaries without a cluster."""

import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import browser_policy as policy
from qualification_profile import GUARDS
from remote_browser import Pair, RemoteBrowser
from test_uks_profile import IMAGE, JOB, UID, pod
from uks import UKS
from wire import Refused


def rule(name, flags=None):
    entry = {"action": "SCMP_ACT_ALLOW", "names": [name]}
    if flags is not None:
        entry["args"] = [{"index": 0, "op": "SCMP_CMP_EQ", "value": flags}]
    return entry


def settings(image=IMAGE):
    return {
        "enabled": True,
        "context": "ctx",
        "image": image,
        "kubeconfig": "/unused",
        "sha256": "a" * 64,
        "verified": dict.fromkeys(GUARDS, True),
    }


class BrowserPolicy(unittest.TestCase):
    def test_exact_delta(self):
        data = json.loads(policy.POLICY.read_bytes())
        rules = data["syscalls"]
        self.assertEqual(
            rules[-5:],
            [
                rule("clone", 0x10000011),
                rule("clone", 0x70000011),
                rule("unshare", 0x10000000),
                rule("chroot"),
                rule("clone", 0x20000011),
            ],
        )
        del rules[-5:]
        # Independently pin the full containerd 2.4.2 baseline, including sockets.
        raw = (json.dumps(data, sort_keys=True, indent=2) + "\n").encode()
        self.assertEqual(
            hashlib.sha256(raw).hexdigest(),
            "a7eccd789e9121cd703e466909ba993abbf97e9a44a7fa7408a5a9653a64a923",
        )

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.worker = self.write("worker", settings())
        self.browser = settings(IMAGE.replace("a" * 64, "b" * 64))
        self.browser["verified"].update(dict.fromkeys(policy.GUARDS, True))
        self.browser["browser_seccomp_sha256"] = policy.SHA256
        self.other = self.write("browser", self.browser)
        self.enterContext(patch("qualification_profile.verify_config"))
        self.enterContext(patch.object(UKS, "guard"))

    def write(self, name, content):
        path = self.root / name
        path.touch(mode=0o600)
        path.write_text(json.dumps(content))
        return path

    def test_refuse_before_either_create(self):
        with patch.object(UKS, "api") as api:
            for files in [(self.other, self.worker), (self.worker, self.worker)]:
                with self.assertRaises(Refused):
                    Pair(*files, self.root)
            for flag in policy.GUARDS:
                for value in (False, 1, None):
                    bad = copy.deepcopy(self.browser)
                    bad["verified"][flag] = value
                    with self.assertRaises(Refused):
                        RemoteBrowser(self.write("bad", bad))
            bad = self.browser | {"browser_seccomp_sha256": "0" * 64}
            with self.assertRaises(Refused):
                RemoteBrowser(self.write("bad", bad))
            with (
                patch.object(policy, "POLICY", self.worker),
                self.assertRaises(Refused),
            ):
                Pair(self.worker, self.other, self.root)
            api.assert_not_called()

    def created(self, target):
        with patch.object(target, "api", return_value=json.dumps(pod())) as api:
            target.create(JOB)
            return api.call_args.kwargs["body"]["spec"]

    def test_only_the_browser_container(self):
        pair = Pair(self.worker, self.other, self.root)
        worker = self.created(pair.worker)
        browser = copy.deepcopy(self.created(pair.browser))
        self.assertEqual(pair.receipt()["browser_seccomp_sha256"], policy.SHA256)
        self.assertEqual(
            worker["securityContext"]["seccompProfile"], {"type": "RuntimeDefault"}
        )
        self.assertNotIn("seccompProfile", worker["containers"][0]["securityContext"])
        self.assertNotIn("nodeSelector", worker)
        self.assertEqual(
            browser.pop("nodeSelector"),
            {
                "kubernetes.io/os": "linux",
                "kubernetes.io/arch": "amd64",
                "warren.io.node-restriction.kubernetes.io/browser-seccomp": "sha256-c5nad5mqbiww2cydy6p3p6ujredhops57ou23ldkoaknejqqethq",
            },
        )
        container = browser["containers"][0]
        self.assertEqual(
            container["securityContext"].pop("seccompProfile"),
            {
                "type": "Localhost",
                "localhostProfile": f"warren/browser-{policy.SHA256}.json",
            },
        )
        container["image"] = IMAGE
        self.assertEqual(browser, worker)
        for action in ("serve", "check"):
            with self.assertRaises(Refused):
                pair.browser.command(action)

    def test_admission_drift_closes_browser(self):
        for field in ("nodeSelector", "localhostProfile", "type"):
            browser = RemoteBrowser(self.other)
            self.created(browser)
            actual = copy.deepcopy(browser.expected)
            actual["metadata"].update(uid=UID, generation=1)
            actual["status"] = {"phase": "Pending"}
            spec = actual["spec"]
            if field == "nodeSelector":
                del spec[field]
            else:
                security = spec["containers"][0]["securityContext"]
                security["seccompProfile"][field] = "Unconfined"
            browser.admission = actual
            with self.assertRaises(Refused):
                browser.identity()
            self.assertTrue(browser.observed.conflict)


if __name__ == "__main__":
    unittest.main()
