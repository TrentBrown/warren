"""One remote thread. Validate evidence on arrival, even during unrelated RPCs."""

from codex_protocol import CWD
from wire import require

from .payload import count, optional, string, token_usage


class ThreadEvidence:
    def __init__(self):
        self.ids = {}
        self.uid = None
        self.started = False
        self.in_turn = False
        self.active = False

    def check(self, fields):
        require(type(fields) is dict and fields.get("error") is None)
        for kind in ("thread", "turn"):
            if kind in fields:
                nested = fields[kind]
                require(type(nested) is dict and nested.get("error") is None)
                self.bind(kind, nested.get("id"))
            if kind + "Id" in fields:
                self.bind(kind, fields[kind + "Id"])

    def bind(self, kind, value):
        require(type(value) is str and value.strip())
        require(self.ids.setdefault(kind, value) == value)

    def sent(self, frame):
        # Link checks the requested environment against the assigned Pod UID.
        # Do not open a new phase while Frames.send drains older notices.
        if frame["method"] == "thread/start":
            require(self.uid is None)
            self.uid = frame["params"]["environments"][0]["environmentId"]
            require(type(self.uid) is str and self.uid)
        elif frame["method"] == "turn/start":
            require(not self.in_turn)
            self.in_turn = True

    def placement(self, fields):
        require(self.uid is not None and type(fields) is dict)
        require(fields.get("cwd") == CWD)
        require(
            fields.get("environments")
            == [dict(environmentId=self.uid, cwd=CWD, runtimeWorkspaceRoots=[CWD])]
        )

    def opened(self, thread):
        self.placement(thread)
        require(thread.get("status") == {"type": "idle"})
        require(thread.get("ephemeral") is True and thread.get("turns") == [])

    def reply(self, method, result):
        self.check(result)
        if method == "thread/start":
            self.opened(result.get("thread"))
            require(result.get("cwd") == CWD)
            require(result.get("runtimeWorkspaceRoots") == [CWD])
            require(result.get("approvalPolicy") == "never")

    def notice(self, method, fields):
        self.check(fields)
        if method == "thread/started":
            require(not self.started)
            self.opened(fields.get("thread"))
            self.started = True
        elif method.startswith("thread/"):
            require(self.uid is not None and "threadId" in fields)
            if method == "thread/status/changed":
                self.status(fields.get("status"))
            elif method == "thread/settings/updated":
                settings = fields.get("threadSettings")
                self.placement(settings)
                require(settings.get("approvalPolicy") == "never")
            elif method == "thread/tokenUsage/updated":
                token_usage(fields)
            else:
                require(method == "thread/name/updated")
                optional(fields, "threadName", string)
        elif method.startswith("item/"):
            require("threadId" in fields and "turnId" in fields)
            if method == "item/started":
                count(fields.get("startedAtMs"))
            elif method == "item/completed":
                count(fields.get("completedAtMs"))
                optional(fields, "contentTokenCount", count)
        elif method == "turn/completed":
            require(not self.active)
            self.in_turn = False

    def status(self, status):
        # This unattended turn has no approval or input channel. Only a
        # runnable active state or idle is meaningful. Neither proves success.
        if status == {"type": "active", "activeFlags": []}:
            require(self.in_turn)
            self.active = True
        else:
            require(status == {"type": "idle"})
            self.active = False
