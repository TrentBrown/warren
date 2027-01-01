"""Personal native sign-in inside a fresh controller. No stored login import."""

from wire import require, text


def check_limits(snapshot):
    require(type(snapshot) is dict)
    require(snapshot.get("rateLimitReachedType") is None)
    spent = snapshot.get("spendControlReached")
    require(spent is None or spent is False)
    for key in ("primary", "secondary"):
        window = snapshot.get(key)
        if window is not None:
            used = window["usedPercent"]
            require(type(used) is int and 0 <= used < 100)


def identity(rpc):
    account = rpc.ask("account/read", refreshToken=False)["account"]
    require(account["type"] == "chatgpt")
    require(account["planType"] in ("plus", "pro", "promax", "prolite"))
    require(text(account["email"], 320) and account["email"].isprintable())
    return account["email"], account["planType"]


def capacity(rpc):
    data = rpc.ask("account/rateLimits/read")
    require(data.get("ordinaryUsageAllowed") is True)
    snapshot = data["rateLimits"]
    check_limits(snapshot)
    require(
        snapshot.get("primary") is not None or snapshot.get("secondary") is not None
    )


def signed_in_event(event):
    method = event["method"]
    require(method not in ("account/updated", "account/login/completed"))
    if method == "account/rateLimits/updated":
        check_limits(event["params"]["rateLimits"])


def sign_in(rpc, private):
    require(rpc.ask("account/read", refreshToken=False)["account"] is None)
    pending = rpc.ask("account/login/start", type="chatgptDeviceCode")
    require(pending["type"] == "chatgptDeviceCode")
    expected = text(pending["loginId"], 256)
    url = text(pending["verificationUrl"], 512)
    code = text(pending["userCode"], 128)
    require(
        expected and url.startswith("https://auth.openai.com/") and url.isprintable()
    )
    require(code and code.isascii() and code.isprintable())
    private.device(url, code)
    while True:
        event = rpc.read()
        if event["method"] == "account/login/completed":
            params = event["params"]
            require(params["loginId"] == expected and params["success"] is True)
            require(params.get("error") is None)
            break
        require(event["method"].startswith("account/"))
    account = identity(rpc)
    capacity(rpc)
    require(private.approve_subscription(*account) is True)
    rpc.observe = signed_in_event
    return account


def sign_out(rpc):
    # Keep failures visible during logout, permitting the expected account change.
    rpc.observe = lambda event: (
        None if event["method"] == "account/updated" else signed_in_event(event)
    )
    rpc.ask("account/logout")
    require(rpc.ask("account/read", refreshToken=False)["account"] is None)
