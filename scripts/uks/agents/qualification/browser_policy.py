"""Pinned browser-only seccomp policy for the two-Pod qualification."""

import base64
import hashlib
from pathlib import Path

from wire import require

POLICY = Path(__file__).with_name("browser-seccomp.json")
SHA256 = "175a01f5900a2d6d0b03c79fb7fa898906773e5dfba9adac6a7014d2261024cf"
LABEL = "warren.io.node-restriction.kubernetes.io/browser-seccomp"
# A hex digest exceeds Kubernetes' 63-character label value limit.
VALUE = "sha256-" + base64.b32encode(bytes.fromhex(SHA256)).decode().rstrip("=").lower()
GUARDS = {"protected_browser_nodes", "browser_only_admission"}


def verify(pin):
    # Operator attestation covers the on-node bytes. This checks the local copy.
    require(pin == SHA256 and hashlib.sha256(POLICY.read_bytes()).hexdigest() == SHA256)


def restrict(spec):
    (browser,) = spec["containers"]
    spec["nodeSelector"] = {
        "kubernetes.io/os": "linux",
        "kubernetes.io/arch": "amd64",
        LABEL: VALUE,
    }
    browser["securityContext"]["seccompProfile"] = {
        "type": "Localhost",
        "localhostProfile": f"warren/browser-{SHA256}.json",
    }
