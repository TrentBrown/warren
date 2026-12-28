"""The only data exchanged by the review client and the isolated stage."""

import hashlib
import json
import re

MAX_PACKET = 49152
MAX_ANSWER = 16384
MAX_RECEIPT = 32768
APPROVAL = "--approve-once-disclosure-terms-included-no-overflow"


def require(condition):
    if not condition:
        raise ValueError("review refused")


def check_run(run):
    require(re.fullmatch(r"run_[0123456789abcdefghjkmnpqrstvwxyz]{12}", run))


def check_target(run, uid, digest):
    check_run(run)
    require(re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", uid))
    require(re.fullmatch(r"[a-f0-9]{64}", digest))


def source(commit, paths):
    require(re.fullmatch(r"[0-9a-f]{40}", commit))
    require(1 <= len(paths) <= 12 and len(set(paths)) == len(paths))
    for path in paths:
        require(0 < len(path) <= 240)
        for part in path.split("/"):
            require(re.fullmatch(r"[A-Za-z0-9_.-]+", part))
            require(part not in (".", "..") and part.lower() != ".git")


def text(value, limit, allow_empty=False):
    require(isinstance(value, str) and len(value.encode("utf-8")) <= limit)
    require(not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", value))
    require(allow_empty or value.strip())
    return value


def encode(obj):
    return (
        json.dumps(
            obj,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
            ensure_ascii=False,
        ).encode("utf-8")
        + b"\n"
    )


def exact(raw, fields, limit):
    require(0 < len(raw) <= limit)
    obj = json.loads(raw.decode("utf-8"))
    require(isinstance(obj, dict) and obj.keys() == fields and encode(obj) == raw)
    return obj


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def packet(raw, run, digest):
    require(sha(raw) == digest)
    obj = exact(raw, {"version", "run", "commit", "question", "files"}, MAX_PACKET)
    require(type(obj["version"]) is int and obj["version"] == 1 and obj["run"] == run)
    files = obj["files"]
    require(isinstance(files, dict))
    source(obj["commit"], list(files))
    text(obj["question"], 4096)
    for body in files.values():
        text(body, MAX_PACKET, allow_empty=True)
    return obj


def ready(run, uid, digest):
    return encode({"ready": 1, "run": run, "uid": uid, "sha256": digest})


def receipt(run, uid, digest, commit, answer):
    raw = encode(
        {
            "untrustedAnswer": text(answer, MAX_ANSWER),
            "run": run,
            "uid": uid,
            "sha256": digest,
            "commit": commit,
            "lifecycle": "unverified",
        }
    )
    require(len(raw) <= MAX_RECEIPT)
    return raw


def validate(raw, run, uid, digest, commit):
    fields = {"run", "uid", "sha256", "commit", "untrustedAnswer", "lifecycle"}
    result = exact(raw, fields, MAX_RECEIPT)
    require(raw == receipt(run, uid, digest, commit, result["untrustedAnswer"]))
    return raw
