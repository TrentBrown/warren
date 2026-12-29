"""One serialized, host-bound Codex 0.177.1 app-server connection.

The host owns transport and initialization, including environment/add and
disabling local fallback. Only the returned frames may go to the app-server.
"""

import secrets

from codex_history import opaque
from wire import require, text

START = "thread/start"
RESUME = "thread/resume"
READ = "thread/read"
TURN = "turn/start"
APPROVAL = "item/fileChange/requestApproval"
CWD = "/work/A"


def request_id(value):
    require(type(value) is int or (type(value) is str and 0 < len(value) <= 128))
    return value


class Connection:
    def __init__(self, owner, client, uid, token):
        self.owner = owner
        self.client = client
        self.uid = uid
        self.token = token
        self.thread = None
        self.turn = None
        self.pending = None
        self.tickets = {}
        self.issued = set()
        self.lost = False
        self.used = set()

    def verify(self, stage):
        current = self.owner.binding()
        require(not self.lost and self.owner.active is self and current["attachment"] == self.token)
        require(self.owner.live(stage) == self.uid)
        return current["thread"]

    def mark(self, stage, event):
        with self.owner.store.transaction():
            require(self.owner.active is self and self.owner.binding()["attachment"] == self.token)
            self.owner.move(stage)
            self.owner.event(event, self.client)

    def transport_lost(self):
        """Unexpected loss is terminal, even when the other endpoint is still alive."""
        current = self.owner.binding()
        require(self.owner.active is self and current["attachment"] == self.token)
        if not self.lost:
            self.lost = True
            self.tickets.clear()
            self.mark("interrupted", "interrupted")

    def detach(self):
        if self.pending or self.tickets or self.turn:
            self.transport_lost()
        self.verify("idle")
        self.owner.event("detached", self.client)
        self.owner.active = None

    def request(self, frame):
        """Filter to the provider's text-only subset. Bind before forwarding."""
        require(self.pending is None and "result" not in frame and "error" not in frame)
        method = frame["method"]
        rid = request_id(frame["id"])
        params = frame["params"]
        require(type(params) is dict and rid not in self.used)
        known = self.verify("idle")
        if method in (START, RESUME):
            require(self.thread is None and params.get("cwd") == CWD)
            require((method == START) == (known is None))
            args = {"cwd": CWD}
            if method == RESUME:
                require(params["threadId"] == known)
                args["threadId"] = known
            self.mark("opening", "opening")
        else:
            require(self.thread and params["threadId"] == known == self.thread)
            args = {"threadId": known}
            if method == READ:
                args["includeTurns"] = params.get("includeTurns") is True
            else:
                require(method == TURN and params.get("cwd", CWD) == CWD)
                items = params["input"]
                require(type(items) is list and len(items) == 1 and items[0]["type"] == "text")
                prompt = text(items[0]["text"], 32768)
                require(prompt.strip())
                args.update(cwd=CWD, input=[{"type": "text", "text": prompt}])
                self.mark("sending", "sending")
        if method in (START, TURN):
            args["environments"] = [{"environmentId": self.uid, "cwd": CWD}]
        self.used.add(rid)
        self.pending = (rid, method)
        return {"id": rid, "method": method, "params": args}

    def response(self, frame):
        """Process the matched success response before forwarding it to the client."""
        try:
            return self._response(frame)
        except Exception:
            # A second response must never rehabilitate a failed dispatch.
            self.transport_lost()
            raise

    def _response(self, frame):
        require(self.pending and request_id(frame["id"]) == self.pending[0])
        require("error" not in frame and "method" not in frame)
        method = self.pending[1]
        if method == TURN:
            self.verify("sending")
            turn = frame["result"]["turn"]
            require(turn.get("status") == "inProgress" and turn.get("error") is None)
            tid = opaque(turn["id"])
            with self.owner.store.transaction():
                inserted = self.owner.store.db.execute(
                    "INSERT OR IGNORE INTO codex_turns(job,turn) VALUES(?,?)", (self.owner.job, tid)
                )
                require(inserted.rowcount == 1)
                self.owner.move("running")
                self.owner.event("started", self.client)
            self.turn = tid
            self.issued.clear()
        else:
            self._thread(method, frame["result"]["thread"])
        self.pending = None
        return frame

    def _thread(self, method, thread):
        known = self.verify("idle" if method == READ else "opening")
        require(thread.get("status") == {"type": "idle"} and thread.get("cwd") == CWD)
        require(thread.get("error") is None)
        tid = opaque(thread["id"])
        if method != START:
            require(tid == known)
        choices = thread.get("environments")
        if choices is not None and choices != [] or method == START:
            require(type(choices) is list and len(choices) == 1)
            require(choices[0]["environmentId"] == self.uid and choices[0]["cwd"] == CWD)
        if method == READ:
            return
        with self.owner.store.transaction():
            self.owner.store.db.execute(
                "UPDATE codex_bindings SET thread=? WHERE job=?", (tid, self.owner.job)
            )
            self.owner.move("idle")
            self.owner.event("opened" if method == START else "resumed", self.client)
        self.thread = tid

    def approval(self, frame):
        require(frame["method"] == APPROVAL and self.turn)
        params = frame["params"]
        require(params["threadId"] == self.verify("running") == self.thread)
        require(params["turnId"] == self.turn and params.get("grantRoot") is None)
        rid = request_id(frame["id"])
        require("result" not in frame and "error" not in frame)
        item = opaque(params["itemId"])
        require(type(params["startedAtMs"]) is int)
        require(("rpc", rid) not in self.issued and ("item", item) not in self.issued)
        self.issued.update({("rpc", rid), ("item", item)})
        token = secrets.token_hex(24)
        self.tickets[token] = rid
        self.owner.event("approval", self.client)
        return dict(frame, id=token)

    def decision(self, frame):
        require(self.turn and self.verify("running") == self.thread)
        require(set(frame) == {"id", "result"} and type(frame["result"]) is dict)
        require(set(frame["result"]) == {"decision"})
        token = frame["id"]
        require(token in self.tickets)
        answer = frame["result"]["decision"]
        require(answer in ("accept", "decline"))
        self.owner.event(answer, self.client)
        return {"id": self.tickets.pop(token), "result": {"decision": answer}}

    def completed(self, frame):
        require(frame["method"] == "turn/completed" and self.turn)
        require(not {"error", "result", "id"}.intersection(frame))
        params = frame["params"]
        require(params["threadId"] == self.verify("running") == self.thread)
        turn = params["turn"]
        require(turn["id"] == self.turn)
        self.tickets.clear()
        self.turn = None
        if turn["status"] != "completed" or turn.get("error") is not None:
            self.mark("interrupted", "interrupted")
        else:
            self.mark("idle", "completed")
        return frame
