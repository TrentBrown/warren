"""One isolated app-server. Supply a deterministic four-call conversation."""

import http.server
import json
import os
import select
import socket
import subprocess as sp
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from exercise import MARKS, read_json, tool, verify
from wire import Refused, require


def transcript(entries, calls, uid):
    # This pinned app-server replays every call and output. Check the whole
    # ordered history so a later success cannot mask a conflicting record.
    require(type(entries) is list)
    split = len(entries) - 2 * len(calls)
    require(split >= 0)
    for message in entries[:split]:
        require(
            message["type"] == "message"
            and set(message) <= {"type", "id", "role", "content"}
        )
    for index, call in enumerate(calls):
        start = split + index * 2
        invocation, result = entries[start : start + 2]
        expected = tool(index, call)
        for item in (invocation, result):
            require(item.get("status", "completed") == "completed")
        require(set(invocation) <= set(expected) | {"id", "status"})
        require(all(invocation[key] == value for key, value in expected.items()))
        require(set(result) <= {"type", "id", "status", "call_id", "output"})
        require(result["type"] == expected["type"] + "_output")
        require(result["call_id"] == call)
        verify(index, result["output"], uid, call)


class Script:
    def __init__(self, uid):
        self.uid = uid
        self.position = 0
        self.calls = []

    def response(self, msg):
        index = self.position
        require(index <= len(MARKS))
        require(len(self.calls) == index)
        transcript(msg.get("input", []), self.calls, self.uid)
        if index == len(MARKS):
            Path("/link/verified").write_text(
                json.dumps({"uid": self.uid, "calls": self.calls})
            )
            item = {
                "type": "message",
                "role": "assistant",
                "content": [{"type": "output_text", "text": "verified"}],
            }
        else:
            call = "call_" + os.urandom(12).hex()
            item = tool(index, call)
            require(item["name"] in [entry.get("name") for entry in msg["tools"]])
            self.calls.append(call)
        self.position += 1
        return dict(item, id=f"item_{index}")


class Responder(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send_event(self, event, **args):
        data = json.dumps(dict(type=event, **args))
        self.wfile.write(f"event: {event}\ndata: {data}\n\n".encode())

    def do_POST(self):
        try:
            self.connection.settimeout(10)
            length = int(self.headers["Content-Length"])
            require(self.path == "/v1/responses" and 0 < length <= 2 << 20)
            record = read_json(self.rfile.read(length))
            script = self.server.script
            item = script.response(record)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            rid = f"resp_{script.position}"
            self.send_event(
                "response.created", response={"id": rid, "status": "in_progress"}
            )
            self.send_event("response.output_item.done", output_index=0, item=item)
            self.send_event(
                "response.completed",
                response={"id": rid, "status": "completed", "output": [item]},
            )
        except (Refused, OSError, ValueError, TypeError, KeyError, IndexError):
            # Never include request data in HTTP diagnostics.
            os._exit(4)


def bridge(listener):
    with (
        listener,
        listener.accept()[0] as client,
        socket.socket(socket.AF_UNIX) as worker,
    ):
        listener.close()
        worker.connect("/link/worker")
        for endpoint in (worker, client):
            endpoint.settimeout(10)
        while True:
            ready, _, _ = select.select([worker, client], [], [], 60)
            require(ready)
            for src in ready:
                data = src.recv(65536)
                if not data:
                    return
                (client if src == worker else worker).sendall(data)


def verify_version():
    require(
        sp.check_output(["codex", "--version"], timeout=5).strip()
        == b"codex-cli 0.177.1"
    )


def main():
    verify_version()
    require(os.environ["HOME"] == "/sandbox" and Path("/link/worker").is_socket())
    Path("/sandbox/environments.toml").write_text("include_local = false\n")
    mock = http.server.HTTPServer(("127.0.0.1", 0), Responder)
    mock.script = Script(sys.argv[1])
    threading.Thread(target=mock.serve_forever, daemon=True).start()
    Path("/sandbox/config.toml").write_text(f"""model_provider = "fixture"
model = "gpt-5.5"
web_search = "disabled"
[model_providers.fixture]
name = "fixture"
base_url = "http://127.0.0.1:{mock.server_port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
[analytics]
enabled = false
""")
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(1)
    print(listener.getsockname()[1], flush=True)
    threading.Thread(target=bridge, args=(listener,), daemon=True).start()
    sys.exit(sp.call(["codex", "app-server", "--stdio"], cwd="/work/A"))


if __name__ == "__main__":
    main()
