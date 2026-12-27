"""Validate the same immutable DNS snapshot during review, rendering and startup."""

import ipaddress
import json
import re
import time

HOSTS = ("api.anthropic.com", "platform.claude.com", "claude.ai")
LIFETIME = 900
PORT = 3128
MAX_BYTES = 4096


def require(condition):
    if not condition:
        raise ValueError("invalid proxy configuration")


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs))
    return obj


def validate_address(value):
    require(isinstance(value, str))
    addr = ipaddress.IPv4Address(value)
    # is_global includes multicast and some protocol assignments. No such
    # addresses, platform virtual services or shared address space here.
    require(str(addr) == value and addr.is_global and not addr.is_multicast)
    require(
        not value.startswith(
            ("192.0.0.", "192.88.99.", "192.31.196.", "192.52.193.", "192.175.48.")
        )
        and value != "168.63.129.16"
    )


def parse(data):
    require(len(data) <= MAX_BYTES and data.isascii())
    plan = json.loads(data, object_pairs_hook=unique)
    require(isinstance(plan, dict) and set(plan) == {"runId", "issued", "pins"})
    require(re.fullmatch(r"run_[0123456789abcdefghjkmnpqrstvwxyz]{12}", plan["runId"]))
    issued = plan["issued"]
    require(type(issued) is int and issued <= time.time() < issued + LIFETIME)
    pins = plan["pins"]
    require(isinstance(pins, dict) and set(pins) == set(HOSTS))
    for values in pins.values():
        require(isinstance(values, list) and 1 <= len(values) <= 16)
        for ip in values:
            validate_address(ip)
        require(len(set(values)) == len(values))
    return plan
