"""Personal native sign-in inside a fresh controller. No stored login import."""

from wire import require, text


def check_limits(snapshot):
    require(type(snapshot) is dict)
    require(snapshot.get("rateLimitReachedType") is None)
    spent = snapshot.get("spendControlReached")
    require(spent is None or spent is False)
    require(
        snapshot.get("primary") is not None or snapshot.get("secondary") is not None
    )
    for key in ("primary", "secondary"):
        window = snapshot.get(key)
        if window is not None:
            require(type(window) is dict)
            used = window.get("usedPercent")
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


def signed_in_event(event):
    method = event["method"]
    require(method not in ("account/updated", "account/login/completed"))
    if method == "account/rateLimits/updated":
        check_limits(event["params"]["rateLimits"])


def before_device(event):
    require(event["method"] != "account/login/completed")


def sign_in(rpc, private):
    rpc.observe = before_device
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
    # Only the explicit pending device read may see one login terminal.
    rpc.observe = lambda event: require(event["method"].startswith("account/"))
    private.device(url, code)
    while True:
        event = rpc.read()
        if event["method"] == "account/login/completed":
            params = event["params"]
            require(params["loginId"] == expected and params["success"] is True)
            require(params.get("error") is None)
            break
        require(event["method"].startswith("account/"))
    # No further read or write may drain account evidence under the login rules.
    rpc.observe = signed_in_event
    account = identity(rpc)
    capacity(rpc)
    require(private.approve_subscription(*account) is True)
    return account


def signing_out(event):
    if event["method"] == "account/updated":
        # A different signed-in account is never evidence of logout.
        params = event["params"]
        require("authMode" in params and params["authMode"] is None)
        require(params.get("planType") is None)
        return
    signed_in_event(event)


def sign_out(rpc):
    rpc.ask("account/logout", after_send=signing_out)
    require(rpc.ask("account/read", refreshToken=False)["account"] is None)
