"""Expected turn summaries for the pinned one-turn app-server protocol."""

from wire import require

from .payload import changes, item_body, item_identity, plan


def turn_record(record, *, completed):
    require(type(record) is dict and record.get("error") is None)
    require(type(record.get("id")) is str and record["id"].strip())
    for key in ("startedAt", "completedAt", "durationMs"):
        number = record.get(key)
        require(number is None or (type(number) is int and 0 <= number < 2**63))
    items = record.get("items")
    require(type(items) is list)
    if not completed:
        require(record.get("status") == "inProgress")
        require(record.get("itemsView") == "notLoaded" and not items)
        return
    require(record.get("status") == "completed")
    require(record.get("itemsView") == "summary" and len(items) == 1)
    message = items[0]
    _, kind = item_shape(message, False)
    require(kind == "agentMessage" and message["text"].strip())
    require(message.get("phase") in (None, "final_answer"))


def message_text(content):
    require(type(content) is list and len(content) == 1)
    entry = content[0]
    require(type(entry) is dict and entry.get("type") == "text")
    require(type(entry.get("text")) is str and entry["text"].strip())
    # The pinned server serializes the default empty annotation list.
    require(set(entry) <= {"type", "text", "text_elements"})
    require(entry.get("text_elements", []) == [])
    return entry["text"]


def item_shape(item, start, prompt=None):
    require(type(item) is dict and item.get("error") is None)
    require(type(item.get("id")) is str and item["id"].strip())
    kind = item.get("type")
    if kind != "commandExecution":
        require(item.get("exitCode") is None)
    if kind == "agentMessage":
        require(
            item.get("phase") in (None, "commentary", "partial_answer", "final_answer")
        )
    if kind in ("commandExecution", "fileChange"):
        allowed = ("inProgress",) if start else ("completed", "failed", "declined")
        require(item.get("status") in allowed)
    else:
        require(item.get("status") is None)
    item_body(item, start)
    if kind == "userMessage":
        require(message_text(item.get("content")) == prompt)
    return item["id"], kind


DELTAS = {
    "item/agentMessage/delta": "agentMessage",
    "item/commandExecution/outputDelta": "commandExecution",
    "item/fileChange/outputDelta": "fileChange",
    "item/fileChange/patchUpdated": "fileChange",
    "item/plan/delta": "plan",
    "item/reasoning/summaryTextDelta": "reasoning",
    "item/reasoning/summaryPartAdded": "reasoning",
    "item/reasoning/textDelta": "reasoning",
}


class TurnEvents:
    """Pair items by identity, allowing concurrent tools and failed intermediate commands."""

    def __init__(self, prompt):
        self.prompt = prompt
        self.user_done = False
        self.seen = set()
        self.active = {}
        self.last = None

    def record(self, event):
        method, params = event["method"], event["params"]
        if method == "turn/completed":
            require(self.user_done and not self.active and self.last is not None)
            final = params["turn"]["items"][0]
            item_shape(final, False)
            require(self.last == final)
        elif method in ("item/started", "item/completed"):
            start = method == "item/started"
            item = params.get("item")
            key, kind = item_shape(item, start, self.prompt)
            if kind == "userMessage":
                require(not self.user_done and (not start or not self.seen))
            else:
                require(self.user_done)
            if start:
                require(key not in self.seen)
                self.seen.add(key)
                self.active[key] = item_identity(item)
            else:
                require(self.active.pop(key, None) == item_identity(item))
                if kind == "userMessage":
                    self.user_done = True
                elif kind == "agentMessage":
                    self.last = item
        elif method.startswith("item/"):
            self.delta(method, params)
        elif method == "turn/diff/updated":
            require(type(params.get("diff")) is str)
        elif method == "turn/plan/updated":
            plan(params)
        elif method.startswith("turn/"):
            require(method == "turn/started")

    def delta(self, method, params):
        require(method in DELTAS)
        key = params.get("itemId")
        require(type(key) is str and key in self.active)
        require(self.active[key][0] == DELTAS[method])
        if method.endswith("patchUpdated"):
            changes(params.get("changes"))
            self.active[key] = ("fileChange", params["changes"])
        elif not method.endswith("summaryPartAdded"):
            require(type(params.get("delta")) is str)
        if DELTAS[method] == "reasoning":
            index = params.get(
                "contentIndex" if method.endswith("/textDelta") else "summaryIndex"
            )
            require(type(index) is int and index >= 0)
