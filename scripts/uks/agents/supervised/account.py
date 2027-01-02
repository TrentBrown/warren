"""Personal native sign-in inside a fresh controller. No stored login import."""

from wire import require, text


PLANS = ("plus", "pro", "promax", "prolite")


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
    account = rpc.ask("account/read", refreshToken=False).get("account")
    require(type(account) is dict and account.get("type") == "chatgpt")
    require(account.get("planType") in PLANS)
    email = text(account.get("email"), 320)
    require(email and email.isprintable() and email == email.strip())
    return email, account["planType"]


def capacity(rpc):
    data = rpc.ask("account/rateLimits/read")
    require(data.get("ordinaryUsageAllowed") is True)
    snapshot = data["rateLimits"]
    check_limits(snapshot)


def signed_in_event(event):
    method = event["method"]
    require(method not in ("account/updated", "account/login/completed"))
    if method == "account/rateLimits/updated":
        check_limits(event["params"].get("rateLimits"))


def before_device(event):
    if event["method"] == "account/updated":
        require(event["params"].get("authMode", False) is None)
        require(event["params"].get("planType") is None)
    else:
        signed_in_event(event)


class LoginTransition:
    """Only the initial device exchange may introduce a subscription."""

    def __init__(self):
        self.attempted = False
        self.completed = False
        self.plan = None
        self.reasons = set()

    def observe(self, event):
        method, fields = event["method"], event["params"]
        if method == "account/login/completed":
            # sign_in checks the terminal against the outstanding login ID.
            require(not self.completed)
        elif method == "account/updated":
            require(fields.get("authMode") == "chatgpt")
            reason = fields.get("reason")
            require(
                reason in (None, "workspaceRoutingReady") and reason not in self.reasons
            )
            self.reasons.add(reason)
            plan = fields.get("planType")
            if plan is not None:
                require(plan in PLANS and self.plan in (None, plan))
                self.plan = plan
        else:
            signed_in_event(event)


def device_field(value, limit):
    value = text(value, limit)
    require(value and value.isascii() and value.isprintable() and " " not in value)
    return value


def device_challenge(pending):
    require(type(pending) is dict and pending.get("type") == "chatgptDeviceCode")
    expected = device_field(pending.get("loginId"), 256)
    url = device_field(pending.get("verificationUrl"), 512)
    code = device_field(pending.get("userCode"), 128)
    require(url.startswith("https://auth.openai.com/") and "\\" not in url)
    return expected, url, code


def sign_in(rpc, private, transition=None):
    transition = transition or LoginTransition()
    rpc.observe = before_device
    require(rpc.ask("account/read", refreshToken=False)["account"] is None)
    pending = rpc.ask("account/login/start", type="chatgptDeviceCode")
    # Only our own device exchange can arm cleanup. Never log out an existing user.
    transition.attempted = True
    expected, url, code = device_challenge(pending)
    # Only the explicit pending device read may see one login terminal.
    rpc.observe = transition.observe
    private.device(url, code)
    while True:
        event = rpc.read()
        if event["method"] == "account/login/completed":
            params = event["params"]
            require(params.get("loginId") == expected and params.get("success") is True)
            require(params.get("error") is None)
            transition.completed = True
            break
        require(event["method"].startswith("account/"))
    # An account update can straddle the terminal and the identity reply.
    # It never substitutes for a direct identity and capacity read.
    account = identity(rpc)
    capacity(rpc)
    rpc.observe = signed_in_event
    require(transition.plan in (None, account[1]))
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
