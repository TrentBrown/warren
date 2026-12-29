"""Offline worker and Codex 0.177.1 protocol fixtures."""

from contextlib import closing, contextmanager

from codex_controller import Checked, Removal
from codex_protocol import APPROVAL, CWD
from session_fixtures import SessionFixture
from wire import REPORT, decode, encode
from workspace import Workspace

CAPS = {"total": 2, "codex": 2}
PRIVATE = "never-copy-this-input"


class Worker:
    def __init__(self, store):
        self.store = store
        self.starts = 0
        self.stops = 0
        self.gone = True
        self.exit = 0
        self.tamper = False

    def provision(self, job, payload):
        self.starts += 1
        self.uid = "worker-" + job
        self.files = decode(payload)
        return self.uid

    def identity(self, job):
        return self.uid

    def check(self, job, uid):
        ws = Workspace(self.store.get(job))
        ws.snapshot()
        tree = ws.tree({n: f for n, f in self.files.items() if n != REPORT})
        if self.tamper:
            self.files["late"] = (0o644, b"changed")
        return Checked(self.uid, encode(self.files), tree, self.exit)

    def remove(self, job, uid):
        self.stops += 1
        assert self.store.get(job)["reserved"]
        return Removal(self.uid, True, self.gone)


def open_thread(owner, client="t3"):
    conn = owner.attach(client)
    known = owner.binding()["thread"]
    method = "thread/resume" if known else "thread/start"
    params = dict(cwd=CWD)
    if known:
        params["threadId"] = known
    frame = conn.request(dict(id=1, method=method, params=params))
    selected = [dict(environmentId=conn.uid, cwd=CWD)]
    if not known:
        assert frame["params"]["environments"] == selected
    thread = dict(
        id=known or owner.job,
        cwd=CWD,
        status=dict(type="idle"),
        environments=[] if known else selected,
    )
    conn.response(dict(id=1, result=dict(thread=thread)))
    return conn


def turn(c, name="one"):
    params = dict(threadId=c.thread, input=[dict(type="text", text=PRIVATE)])
    rid = len(c.used) + 20
    msg = c.request(dict(id=rid, method="turn/start", params=params))
    assert msg["params"]["environments"] == [dict(environmentId=c.uid, cwd=CWD)]
    c.response(dict(id=rid, result={"turn": {"id": name, "status": "inProgress"}}))


def complete(c, status="completed"):
    c.completed(
        dict(
            method="turn/completed",
            params=dict(threadId=c.thread, turn=dict(id=c.turn, status=status)),
        )
    )


def approval(c):
    params = dict(itemId="item", threadId=c.thread, turnId=c.turn, startedAtMs=1, reason=PRIVATE)
    return c.approval(dict(method=APPROVAL, id=8, params=params))["id"]


class Project(SessionFixture):
    @contextmanager
    def fresh(self, project="first"):
        ld = self.connect(project)
        with closing(ld.db):
            yield ld

    def prepare(self, owner):
        owner.start(CAPS)
        conn = open_thread(owner)
        turn(conn)
        complete(conn)
        conn.detach()
