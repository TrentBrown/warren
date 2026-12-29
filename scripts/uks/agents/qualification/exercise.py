"""Exact workload. No user prompts, project input, tokens or remote URLs."""

import hashlib
import json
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


def files(content):
    return {"index.html": (0o644, content)}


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
        3: "/usr/bin/python3 -IB /opt/page.py",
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


def verify(index, output, uid):
    require(type(output) is str)
    if index == 1:
        require("Success" in output and "index.html" in output)
    else:
        require("exited with code 0" in output)
        require(output.strip().endswith(f"proof:{uid}:{MARKS[index]}"))
