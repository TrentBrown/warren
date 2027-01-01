"""T3 stdio entry point. One local Warren instance, one pre-approved assignment."""

import hashlib
import http.client
import json
import os
import re
import socket
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wire import Refused, require, text

from server import serve

TOOLS = {
    "warren_codex_submit": "Submit the approved text to this Warren assignment once.",
    "warren_codex_status": "Observe progress and cleanup for this Warren assignment.",
    "warren_codex_cancel": "Request cancellation. Check status until cleanup finishes.",
    "warren_codex_result": "Read verified local Git metadata after successful cleanup.",
}


def tool(name):
    fields = {"prompt": {"type": "string"}} if name == "warren_codex_submit" else {}
    schema = {
        "type": "object",
        "properties": fields,
        "required": list(fields),
        "additionalProperties": False,
    }
    return {"name": name, "description": TOOLS[name], "inputSchema": schema}


class LocalHTTP(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost", timeout=12)
        self.path = Path(path)

    def connect(self):
        parent = self.path.parent
        require(self.path.is_absolute() and parent.resolve() == parent)
        require(
            parent.stat().st_uid == os.getuid() and not parent.stat().st_mode & 0o077
        )
        require(self.path.is_socket() and not self.path.is_symlink())
        require(self.path.stat().st_uid == os.getuid())
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(12)
        self.sock.connect(str(self.path))


class Warren:
    def __init__(self, endpoint, token, run, base):
        require(re.fullmatch("run_[0123456789abcdefghjkmnpqrstvwxyz]{12}", run))
        require(re.fullmatch("[a-f0-9]{40}", base))
        self.endpoint, self.token, self.run, self.base = endpoint, token, run, base

    def api(self, path, body=None):
        headers = {
            "Authorization": "Bearer " + self.token,
            "Content-Type": "application/json",
        }
        conn = LocalHTTP(self.endpoint)
        try:
            raw = json.dumps(body) if body is not None else None
            conn.request("POST" if raw else "GET", "/runs" + path, raw, headers)
            response = conn.getresponse()
            require(response.status in (200, 201))
            return json.loads(response.read(65536))
        finally:
            conn.close()

    def call(self, name, args):
        require(name in TOOLS and type(args) is dict)
        require(set(args) == set(tool(name)["inputSchema"]["properties"]))
        path = "/" + self.run
        if name == "warren_codex_submit":
            prompt = text(args["prompt"], 32768)
            require(prompt.strip())
            body = {
                "placement": "kubernetes",
                "assignment": "codex",
                "runId": self.run,
                "base": self.base,
                "digest": hashlib.sha256(prompt.encode()).hexdigest(),
            }
            row = self.api("", body)["run"]
        else:
            row = self.api(path)["run"]
        require(row["id"] == self.run and row["baseCommit"] == self.base)
        require(row["agentName"] == "warren-codex")
        status = row["renderedAgentJson"]
        require(re.fullmatch("[0-9a-f]{64}", status["assignment"]))
        if name == "warren_codex_cancel":
            self.api(path + "/cancel", {})
            return self.call("warren_codex_status", {})
        result = {"runId": self.run, "state": row["state"], "phase": status["phase"]}
        if name == "warren_codex_result":
            require(row["state"] == "succeeded" and row["reapedAt"])
            require(re.fullmatch("refs/heads/warren/agent-[a-f0-9]{32}", row["branch"]))
            require(re.fullmatch("[a-f0-9]{40}", status["commit"]))
            result.update(branch=row["branch"], base=self.base, commit=status["commit"])
        return result


def handle(client, msg):
    method = msg["method"]
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "warren-codex", "version": "1"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [tool(name) for name in TOOLS]}
    require(method == "tools/call")
    try:
        params = msg["params"]
        require(set(params) <= {"name", "arguments", "_meta"})
        meta = params.get("_meta", {})
        require(type(meta) is dict)
        if "progressToken" in meta:
            require(type(meta["progressToken"]) in (str, int, float))
        result = client.call(params["name"], params.get("arguments", {}))
        return {"content": [{"type": "text", "text": json.dumps(result)}]}
    except (
        Refused,
        ValueError,
        KeyError,
        TypeError,
        OSError,
        http.client.HTTPException,
    ):
        return {
            "isError": True,
            "content": [
                {"type": "text", "text": "Request unconfirmed. Check Warren status."}
            ],
        }


if __name__ == "__main__":
    _, endpoint, file, run, base = sys.argv
    path = Path(file)
    info = path.lstat()
    require(path.is_file() and not path.is_symlink() and info.st_uid == os.getuid())
    require(not info.st_mode & 0o077)
    serve(Warren(endpoint, path.read_text().strip(), run, base), handle)
