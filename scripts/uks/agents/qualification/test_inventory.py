"""Offline registry metadata. No registry secrets or network."""

import hashlib
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import registry_inventory as policy


class Inventory(unittest.TestCase):
    def setUp(self):
        self.names = [f"warren-fixture-{i}" for i in range(8)]
        self.raw = json.dumps(
            {key: {"digest": "test", "tag": None} for key in self.names}
        ).encode()
        self.enterContext(
            patch.object(policy, "BASE_PINS", hashlib.sha256(self.raw).hexdigest())
        )
        self.items = [
            {
                "name": n,
                "owner": {"login": "TrentBrown"},
                "visibility": "private",
                "package_type": "container",
            }
            for n in [*self.names, policy.PACKAGE]
        ]
        self.versions = [
            {"name": policy.DIGEST, "metadata": {"container": {"tags": [policy.TAG]}}}
        ]
        self.own = []

    def get(self, path):
        if path.startswith("/user/"):
            rows = self.own
        elif "/versions?" in path:
            rows = self.versions
        else:
            rows = self.items
        return SimpleNamespace(json=lambda: rows, links={})

    def check(self, strict=True):
        return policy.checked_packages(self.get, self.raw, qualification=strict)

    def test_compatibility_does_not_lower_qualification_requirement(self):
        for required in [True, False]:
            self.assertEqual(len(self.check(required)), 9)
        self.items.pop()
        self.assertEqual(len(self.check(False)), 8)
        self.assertRaises(ValueError, self.check)

    def test_drift_and_substitution(self):
        original = self.items
        for mutation in [
            original[1:],
            original + [original[0]],
            original + [original[-1]],
            original + [original[0] | {"name": "unapproved"}],
        ]:
            self.items = mutation
            self.assertRaises(ValueError, self.check, False)
        self.items = original
        self.own = [original[0]]
        self.assertRaises(ValueError, self.check, False)
        self.own = []
        self.raw += b" "
        self.assertRaises(ValueError, self.check, False)

    def test_metadata(self):
        for i in [0, -1]:
            good = self.items[i]
            for patch_item in [
                {"visibility": "public"},
                {"repository": {}},
                {"owner": {"login": "other"}},
                {"package_type": "npm"},
            ]:
                self.items[i] = good | patch_item
                self.assertRaises(ValueError, self.check, False)
            self.items[i] = good

    def test_versions(self):
        good = self.versions[0]
        for versions in [
            [],
            [good, good],
            [good | {"name": "wrong"}],
            [good | {"metadata": {"container": {"tags": ["wrong"]}}}],
        ]:
            self.versions = versions
            self.assertRaises(ValueError, self.check, False)

    def test_delivery_requires_every_digest(self):
        checked = []

        def verified(name, digest):
            checked.append((name, digest))
            return True

        policy.verify_registry(self.get, self.raw, verified, qualification=True)
        self.assertEqual(len(checked), 9)
        self.assertIn((policy.PACKAGE, policy.DIGEST), checked)
        for bad in [self.names[0], policy.PACKAGE]:
            with self.assertRaises(ValueError):
                policy.verify_registry(
                    self.get,
                    self.raw,
                    lambda name, digest, bad=bad: name != bad,
                    qualification=False,
                )

    def test_page_bound(self):
        response = SimpleNamespace(json=list, links={"next": "untrusted"})
        with self.assertRaises(ValueError):
            list(policy.inventory_page(lambda _: response, "/user/packages"))


if __name__ == "__main__":
    unittest.main()
