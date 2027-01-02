"""Dedicated controller netns, private app-server home and a single executor."""

import hashlib
import secrets
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from cluster import timeout
from isolation import runtime
from transport import child
from wire import require

from .account import LoginTransition, capacity, identity, sign_in, sign_out
from .frames import Frames
from .turn_record import TurnEvents, message_text

BINARY = "601d7a778446c76f8d1df3521d5a72b4a302fd758785f07d533e6ae185230b40"
POLICY = """forced_login_method = "chatgpt"
cli_auth_credentials_store = "file"
model_provider = "openai"
web_search = "disabled"
[analytics]
enabled = false
[features]
apps = false
hooks = false
multi_agent_v2 = false
plugins = false
[agents]
enabled = false
"""


def command(binary, folder):
    require(binary.is_absolute() and binary.is_file())
    with binary.open("rb") as fp:
        require(hashlib.file_digest(fp, "sha256").hexdigest() == BINARY)
    args = runtime(binary)
    # The supervisor supplies a private, egress-filtered network namespace.
    args += ["--share-net", "--chdir", "/work/A"]
    for name, contents in (
        ("config.toml", POLICY),
        ("environments.toml", "include_local = false\n"),
    ):
        path = folder / name
        with path.open("x") as file:
            file.write(contents)
        args += ["--ro-bind", str(path), "/sandbox/" + name]
    for path in ("/etc/resolv.conf", "/etc/ssl/certs"):
        args += ["--ro-bind", path, path]
    return [*args, "/tools/codex", "app-server", "--stdio"]


class Link:
    remote_only = True
    subscription_only = True

    def __init__(self, stream, uid, verify):
        self.stream, self.environment, self.verify = stream, uid, verify
        self.events = None

    def rpc(self, frame):
        params = frame["params"]
        require(
            params["environments"]
            == [{"environmentId": self.environment, "cwd": "/work/A"}]
        )
        if frame["method"] == "thread/start":
            params.update(allowProviderModelFallback=False, ephemeral=True)
        else:
            require(frame["method"] == "turn/start" and self.events is None)
            self.events = TurnEvents(message_text(params.get("input")))
            self.verify()
        return self.stream.rpc(frame)

    def read(self):
        event = self.stream.read()
        require(self.events is not None)
        self.events.record(event)
        return event


def ready(rpc, uid):
    reply = rpc.ask("environment/status", environmentId=uid)
    require(reply["status"] == "ready" and reply.get("error") is None)


@contextmanager
def connected(stream, driver, stopped, verify, finish):
    """The same framing and remote turn are used in the isolated local rehearsal."""
    uid = driver.identity(driver.job)
    token = secrets.token_hex(32)
    require(not stopped())
    stream.stopped = stopped
    with timeout(230), driver.loopback(token, stopped) as (port, broken):
        stream.stopped = lambda: broken.is_set() or stopped()
        stream.deadline = time.monotonic() + 210
        try:
            stream.ask(
                "environment/add",
                environmentId=uid,
                execServerUrl=f"ws://127.0.0.1:{port}",
                authBearerToken=token,
                connectTimeoutMs=5000,
            )

            def check():
                ready(stream, uid)
                verify()

            yield Link(stream, uid, check)
            check()
            finish()
            # A deliberate stdin EOF closes the worker tunnel before stdout EOF.
            # _stream still verifies a clean peer close and successful child exit.
            stream.guard()
            stream.stopped = stopped
            stream.finish()
        finally:
            if stream.process.poll() is None:
                stream.process.kill()
                stream.process.wait(timeout=5)
    require(driver.closed and not stopped())
    driver.turn_verified = True


class Session:
    def __init__(self, stream, account):
        self.stream, self.account = stream, account
        self.closed = False
        self.logout_attempted = False

    def watch(self, stopped):
        self.stream.stopped = stopped
        self.stream.guard()

    def verify(self):
        require(identity(self.stream) == self.account)
        capacity(self.stream)

    def logout(self):
        require(not self.logout_attempted)
        self.logout_attempted = True
        sign_out(self.stream)
        self.closed = True

    def connector(self, driver, observe):
        def connect(uid, stopped):
            require(uid == driver.uid and not self.closed)
            return connected(
                self.stream,
                driver,
                lambda: stopped() or not observe(),
                self.verify,
                self.logout,
            )

        return connect


@contextmanager
def authenticated(binary, private):
    """Called before admission. A failed login or interruption needs account readback."""
    with (
        tempfile.TemporaryDirectory() as tmp,
        child(command(binary, Path(tmp))) as process,
    ):
        rpc = Frames(process, lambda: False, 600)
        rpc.initialize()
        login = LoginTransition()
        session = Session(rpc, None)
        try:
            session.account = sign_in(rpc, private, login)
            yield session
        finally:
            if (
                login.attempted
                and not session.logout_attempted
                and process.poll() is None
            ):
                # Only logout may continue after a stop. A lost RPC still holds.
                rpc.stopped = lambda: False
                rpc.deadline = time.monotonic() + 10
                session.logout()
