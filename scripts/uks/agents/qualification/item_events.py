"""Cross-check the pinned app-server's item stream with the scripted transcript."""

from wire import require

ORDER = (
    "userMessage",
    "commandExecution",
    "fileChange",
    "commandExecution",
    "commandExecution",
    "agentMessage",
)


class Items:
    def __init__(self):
        self.ids = []
        self.open = None

    def record(self, frame, conn):
        params = frame["params"]
        require(params["threadId"] == conn.thread and params["turnId"] == conn.turn)
        require(conn.turn and not params.get("error"))
        item = params["item"]
        kind, key = item["type"], item["id"]
        require(len(self.ids) < len(ORDER) and kind == ORDER[len(self.ids)])
        require(type(key) is str and key and key not in self.ids)
        start = frame["method"] == "item/started"
        require(frame["method"] in ("item/started", "item/completed"))
        require(self.open == (None if start else key))
        require(item.get("error") is None)
        if kind in ("commandExecution", "fileChange"):
            require(item["status"] == ("inProgress" if start else "completed"))
        else:
            require(item.get("status") is None)
        code = item.get("exitCode")
        if kind == "commandExecution" and not start:
            require(type(code) is int and code == 0)
        else:
            require(code is None)
        if start:
            self.open = key
        else:
            self.ids.append(key)
            self.open = None

    def finish(self, turn, calls):
        require(turn["status"] == "completed" and turn.get("error") is None)
        require(self.open is None and len(self.ids) == len(ORDER))
        require(self.ids[1:-1] == calls)
        # The pinned server emits a summary with only the final message.
        require(turn["itemsView"] == "summary" and len(turn["items"]) == 1)
        summary = turn["items"][0]
        require(summary["type"] == "agentMessage" and summary["id"] == self.ids[-1])
        require(summary.get("status") is None and summary.get("error") is None)
        require(summary.get("exitCode") is None and summary["text"] == "verified")
