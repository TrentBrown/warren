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


def notification(connection, frame):
    require(type(frame) is dict and not {"id", "error", "result"}.intersection(frame))
    method, params = frame["method"], frame["params"]
    require(type(method) is str and type(params) is dict)
    require(params.get("threadId", connection.thread) == connection.thread)
    require(params.get("turnId", connection.turn) == connection.turn)
    if "thread" in params:
        require(params["thread"]["id"] == connection.thread)
    if "turn" in params:
        require(params["turn"]["id"] == connection.turn)
    if method.startswith(("item/", "turn/")):
        require(params["threadId"] == connection.thread)
        if method not in ("turn/started", "turn/completed"):
            require(params["turnId"] == connection.turn)
    if method == "error":
        require(params.get("willRetry") is True)
    else:
        require(params.get("error") is None)
    return method, params


def finish(connection, link):
    # The transport bounds each frame and the whole turn. A long stream of
    # deltas or a failed intermediate shell command can be a healthy turn.
    started = False
    while True:
        frame = link.read()
        method, params = notification(connection, frame)
        if method == "turn/started":
            active = params["turn"]
            require(not started and active["status"] == "inProgress")
            require(active.get("error") is None and active["items"] == [])
            started = True
        elif method == "turn/completed":
            require(started)
            connection.completed(frame)
            require(connection.owner.binding()["stage"] == "idle")
            return
        elif method.startswith(("item/", "turn/")):
            require(started)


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
