"""Payloads supported by the pinned one-turn client. No provider dependencies."""

from wire import require


def nonempty(value):
    require(type(value) is str and value.strip() and "\0" not in value)


def count(value):
    # bool compares equal to 0 and 1 in Python.
    require(type(value) is int and 0 <= value < 2**63)


def optional(fields, key, check):
    if fields.get(key) is not None:
        check(fields[key])


def string(value):
    require(type(value) is str)


def token_usage(fields):
    nonempty(fields.get("turnId"))
    usage = fields.get("tokenUsage")
    require(type(usage) is dict)
    optional(usage, "modelContextWindow", count)
    for name in ("last", "total"):
        usage_row = usage.get(name)
        require(type(usage_row) is dict)
        for key in (
            "inputTokens",
            "cachedInputTokens",
            "outputTokens",
            "reasoningOutputTokens",
            "totalTokens",
        ):
            count(usage_row.get(key))
        count(usage_row.get("cacheWriteInputTokens", 0))


def plan(fields):
    optional(fields, "explanation", string)
    require(type(fields.get("plan")) is list)
    for step in fields["plan"]:
        require(type(step) is dict)
        nonempty(step.get("step"))
        require(step.get("status") in ("pending", "inProgress", "completed"))


def changes(rows):
    require(type(rows) is list and rows)
    for row in rows:
        require(type(row) is dict and set(row) == {"path", "kind", "diff"})
        nonempty(row["path"])
        string(row["diff"])
        kind = row["kind"]
        require(type(kind) is dict)
        if kind.get("type") == "update":
            require(set(kind) <= {"type", "move_path"})
            optional(kind, "move_path", nonempty)
        else:
            require(kind in ({"type": "add"}, {"type": "delete"}))


def command_action(action):
    require(type(action) is dict)
    nonempty(action.get("command"))
    kind = action.get("type")
    keys = {"type", "command"}
    if kind == "read":
        nonempty(action.get("name"))
        nonempty(action.get("path"))
        keys.update(("name", "path"))
    elif kind in ("listFiles", "search"):
        optional(action, "path", nonempty)
        keys.add("path")
        if kind == "search":
            optional(action, "query", string)
            keys.add("query")
    else:
        require(kind == "unknown")
    require(set(action) <= keys)


def command(item, start):
    nonempty(item.get("command"))
    nonempty(item.get("cwd"))
    require(type(item.get("commandActions")) is list)
    for action in item["commandActions"]:
        command_action(action)
    require(
        item.get("source", "agent")
        in ("agent", "unifiedExecStartup", "unifiedExecInteraction")
    )
    for key in ("processId", "scriptPath", "pluginId"):
        optional(item, key, nonempty)
    optional(item, "aggregatedOutput", string)
    code = item.get("exitCode")
    if code is not None:
        require(not start and type(code) is int and -(2**31) <= code < 2**31)
        require((item["status"] == "completed") == (code == 0))


def item_identity(item):
    # Text can stream and command output can grow. Bind stable tool inputs,
    # including nested actions. A patch can change only via patchUpdated.
    kind = item["type"]
    if kind == "commandExecution":
        return (
            kind,
            item["command"],
            item["cwd"],
            item["commandActions"],
            item.get("source", "agent"),
            item.get("processId"),
            item.get("scriptPath"),
            item.get("pluginId"),
        )
    if kind == "fileChange":
        return (kind, item["changes"])
    return (kind,)


def bind_times(known, record, begin, end):
    # Replies and notifications can arrive in either order. Bind all reported
    # values, including the end when it is the first timestamp we learn.
    for key in (begin, end, "durationMs"):
        value = record.get(key)
        if value is not None:
            count(value)
            require(known.setdefault(key, value) == value)
    if begin in known and end in known:
        require(known[begin] <= known[end])


def timing(record, start, begin_key, end_key):
    for key in (begin_key, end_key, "durationMs"):
        optional(record, key, count)
    begin, end = record.get(begin_key), record.get(end_key)
    if start:
        require(end is None and record.get("durationMs") is None)
    elif begin is not None and end is not None:
        require(end >= begin)


def item_body(item, start):
    kind = item["type"]
    timing(item, start, "startedAtMs", "completedAtMs")
    if kind == "commandExecution":
        command(item, start)
    elif kind == "fileChange":
        changes(item.get("changes"))
    elif kind == "reasoning":
        for key in ("summary", "content"):
            values = item.get(key, [])
            require(type(values) is list and all(type(v) is str for v in values))
    elif kind in ("agentMessage", "plan"):
        string(item.get("text"))
        require(item.get("questions") in (None, []))
    else:
        require(kind in ("userMessage", "contextCompaction"))
