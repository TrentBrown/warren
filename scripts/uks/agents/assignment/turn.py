"""One text turn. The operator supplies an isolated, remote-only app-server link."""

from codex_protocol import CWD
from wire import require


def begin(connection, link, prompt):
    start = connection.request(
        {"id": 1, "method": "thread/start", "params": {"cwd": CWD}}
    )
    start["params"]["approvalPolicy"] = "never"
    connection.response(link.rpc(start))
    params = {
        "threadId": connection.thread,
        "input": [{"type": "text", "text": prompt}],
    }
    frame = connection.request({"id": 2, "method": "turn/start", "params": params})
    frame["params"].update(
        approvalPolicy="never",
        sandboxPolicy={"type": "externalSandbox", "networkAccess": "enabled"},
    )
    connection.response(link.rpc(frame))


def finish(connection, link):
    # Only notification frames here. Never auto-answer a provider request.
    for _ in range(4096):
        frame = link.read()
        require(not {"id", "error", "result"}.intersection(frame))
        method = frame["method"]
        if method == "turn/completed":
            connection.completed(frame)
            require(connection.owner.binding()["stage"] == "idle")
            return
        require(method != "error")
        params = frame["params"]
        require(params.get("threadId", connection.thread) == connection.thread)
        require(params.get("turnId", connection.turn) == connection.turn)
        require(params.get("error") is None)
        if method == "item/completed":
            item = params["item"]
            require(item.get("error") is None)
            if item["type"] in ("commandExecution", "fileChange"):
                require(item["status"] == "completed")
            if item["type"] == "commandExecution":
                require(type(item["exitCode"]) is int and item["exitCode"] == 0)
    raise ValueError()


def turn(owner, connect, prompt):
    connection = owner.attach("t3")
    try:
        # Context exit fences the app-server and transport before the driver checks.
        with connect(
            connection.uid, lambda: bool(owner.store.get(owner.job)["stop"])
        ) as link:
            require(link.subscription_only is True and link.remote_only is True)
            require(link.environment == connection.uid)
            begin(connection, link, prompt)
            finish(connection, link)
        connection.detach()
    except BaseException:
        if owner.active is connection:
            connection.transport_lost()
        raise
