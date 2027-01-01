"""Scripted app-server for the disposable Warren assignment tests."""

from contextlib import contextmanager

from assignment.operator import Admission

PROMPT = "Implement the approved disposable page change"
RUN = "run_0123456789ab"


def approval(base):
    return Admission(
        run=RUN,
        base=base,
        prompt=PROMPT,
        subscription_only=True,
        capacity_confirmed=True,
        paid_fallbacks_off=True,
        isolated=True,
    )


class Native:
    subscription_only = True
    remote_only = True
    fail = False

    @contextmanager
    def connect(self, uid, stopped):
        assert not stopped()
        self.environment = uid
        yield self

    def rpc(self, frame):
        args = frame["params"]
        env = [{"environmentId": self.environment, "cwd": "/work/A"}]
        assert args["environments"] == env
        if frame["method"] == "thread/start":
            return {
                "id": 1,
                "result": {
                    "thread": {
                        "id": "thread",
                        "status": {"type": "idle"},
                        "environments": env,
                        "cwd": "/work/A",
                    }
                },
            }
        assert args["input"] == [{"type": "text", "text": PROMPT}]
        assert args["threadId"] == "thread"
        return {"id": 2, "result": {"turn": {"id": "turn", "status": "inProgress"}}}

    def read(self):
        state = "failed" if self.fail else "completed"
        return {
            "method": "turn/completed",
            "params": {"threadId": "thread", "turn": {"id": "turn", "status": state}},
        }
