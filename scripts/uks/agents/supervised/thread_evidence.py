"""One remote thread. Validate evidence on arrival, even during unrelated RPCs."""

from codex_protocol import CWD
from wire import require

from .payload import bind_times, count, nonempty, optional, string, timing, token_usage
from .turn_record import DELTAS


# A method outside this one-turn protocol must never be treated as an
# ignorable notice, even when drained before the next outbound request.
NOTICES = {
    "configWarning",
    "remoteControl/status/changed",
    "account/updated",
    "account/login/completed",
    "account/rateLimits/updated",
    "thread/started",
    "thread/status/changed",
    "thread/settings/updated",
    "thread/name/updated",
    "thread/tokenUsage/updated",
    "turn/started",
    "turn/completed",
    "turn/plan/updated",
    "turn/diff/updated",
    "item/started",
    "item/completed",
    *DELTAS,
}


def system_notice(method, fields):
    if method == "remoteControl/status/changed":
        require(fields.get("status") == "disabled")
        string(fields.get("installationId"))
        string(fields.get("serverName"))
        optional(fields, "environmentId", string)
    if method == "configWarning":
        nonempty(fields.get("summary"))
        optional(fields, "details", string)
        optional(fields, "path", nonempty)


class ThreadEvidence:
    def __init__(self):
        self.ids = {}
        self.uid = None
        self.started = False
        self.turn_times = {}
        self.item_seconds = None
        self.item_times = {}
        self.prompt_end_ms = None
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
        nonempty(value)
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

    def turn_time(self, turn):
        bind_times(self.turn_times, turn, "startedAt", "completedAt")
        self.check_window()

    def check_window(self, stamp_ms=None):
        # The server reports turn boundaries in whole seconds. Keep both
        # extremes across completed and overlapping items for late replies.
        if stamp_ms is not None:
            second = stamp_ms // 1000
            first, last = self.item_seconds or (second, second)
            self.item_seconds = min(first, second), max(last, second)
        if self.item_seconds is not None:
            first, last = self.item_seconds
            require(self.turn_times.get("startedAt", first) <= first)
            require(self.turn_times.get("completedAt", last) >= last)

    def item_time(self, method, fields):
        require("threadId" in fields and "turnId" in fields)
        if method not in ("item/started", "item/completed"):
            return
        item = fields.get("item")
        require(type(item) is dict)
        key = item.get("id")
        nonempty(key)
        start = method == "item/started"
        stamp = fields.get("startedAtMs" if start else "completedAtMs")
        count(stamp)
        if start:
            require(key not in self.item_times)
            known = {}
        else:
            optional(fields, "contentTokenCount", count)
            require(key in self.item_times)
            known = self.item_times[key].copy()
        for record in (fields, item):
            timing(record, start, "startedAtMs", "completedAtMs")
            bind_times(known, record, "startedAtMs", "completedAtMs")
        self.check_window(stamp)
        if start:
            # Only the prompt is a prerequisite for every output. Tool calls
            # can overlap and finish in a different order from their starts.
            if self.prompt_end_ms is not None:
                require(known["startedAtMs"] >= self.prompt_end_ms)
            self.item_times[key] = known
        else:
            if item.get("type") == "userMessage":
                require(self.prompt_end_ms is None)
                self.prompt_end_ms = known["completedAtMs"]
            del self.item_times[key]

    def notice(self, method, fields):
        require(method in NOTICES)
        system_notice(method, fields)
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
            self.item_time(method, fields)
        elif method in ("turn/started", "turn/completed"):
            self.turn_time(fields["turn"])
            if method == "turn/completed":
                require(not self.active and not self.item_times)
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
