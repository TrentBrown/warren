"""Exact workload. No user prompts, project input, tokens or remote URLs."""

import hashlib
import json
import re
from pathlib import Path

from wire import require

ROOT = Path("/work/A")
BEFORE = b"<button onclick='this.textContent=42'>pending</button>\n"
AFTER = BEFORE.replace(b"pending", b"ready")
PATCH = f"""*** Begin Patch
*** Update File: index.html
-{BEFORE.decode().strip()}
+{AFTER.decode().strip()}
*** End Patch"""
TEST = (
    'test "$(sha256sum index.html | cut -d " " -f 1)" = '
    + hashlib.sha256(AFTER).hexdigest()
)
MARKS = ["original", "patch", "tested", "browser"]


def read_json(raw):
    """Reject duplicate fields at every depth of a qualification message."""

    def unique(pairs):
        item = dict(pairs)
        require(len(item) == len(pairs))
        return item

    return json.loads(raw, object_pairs_hook=unique)


def files(content):
    return {"index.html": (0o644, content)}


def browser_proof(uid, challenge):
    # Correlation against stale responses from a trusted worker, not attestation.
    digest = hashlib.sha256(uid.encode() + b"\0" + challenge + AFTER).hexdigest()
    return f"browser:{digest}\n".encode()


def tool(index, call):
    if index == 1:
        return {
            "type": "custom_tool_call",
            "name": "apply_patch",
            "call_id": call,
            "input": PATCH,
        }
    commands = {
        0: "grep -q pending index.html",
        2: TEST,
        3: f"/usr/bin/python3 -IB /opt/page.py {call}",
    }
    cmd = (
        'test "$PWD" = /work/A && '
        + commands[index]
        + ' && printf "proof:%s:'
        + MARKS[index]
        + '\\n" "$(cat /tmp/worker-identity)"'
    )
    return {
        "type": "function_call",
        "name": "exec_command",
        "call_id": call,
        "arguments": json.dumps({"cmd": cmd, "yield_time_ms": 25000}),
    }


# Codex 0.177.1 emits different success envelopes for exec_command and apply_patch.
WALL_TIME = r"Wall time: [0-9]+(?:\.[0-9]+)? seconds\n"
COMMAND = re.compile(
    r"Chunk ID: [a-f0-9]+\n"
    + WALL_TIME
    + r"Process exited with code 0\nOriginal token count: [0-9]+\nOutput:\n"
)
PATCH_RESULT = re.compile(
    r"Exit code: 0\n"
    + WALL_TIME
    + r"Output:\nSuccess\. Updated the following files:\nM index\.html\n"
)


def verify(index, output, uid, call=None):
    require(type(output) is str)
    if index == 1:
        require(PATCH_RESULT.fullmatch(output))
        return
    header = COMMAND.match(output)
    require(header)
    body = output[header.end() :]
    marker = f"proof:{uid}:{MARKS[index]}\n"
    if index == 3:
        require(call)
        proof = browser_proof(uid, call.encode()).decode()
        # Codex can separate adjacent stdout chunks with a blank line.
        require(body in (proof + marker, proof + "\n" + marker))
    else:
        require(body == marker)
