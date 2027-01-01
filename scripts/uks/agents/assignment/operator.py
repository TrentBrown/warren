"""Operator-side embedding API. No paths, callbacks or grants come from the MCP client."""

import hashlib
import re
from contextlib import suppress
from dataclasses import dataclass

from codex_controller import own, request
from wire import Refused, require, text

from workspace import Workspace

from .turn import turn


@dataclass(frozen=True, kw_only=True)
class Admission:
    run: str
    base: str
    prompt: str
    subscription_only: bool
    capacity_confirmed: bool
    paid_fallbacks_off: bool
    isolated: bool
    signed_in: bool = False

    def stage(self, store):
        require(re.fullmatch("run_[0123456789abcdefghjkmnpqrstvwxyz]{12}", self.run))
        require(text(self.prompt, 32768).strip())
        require(self.subscription_only is True and self.capacity_confirmed is True)
        require(self.paid_fallbacks_off is True and self.isolated is True)
        return request(store, self.run, self.base, signed_in=self.signed_in)

    def profile(self, job):
        return {
            "runId": self.run,
            "base": self.base,
            "job": job,
            "digest": hashlib.sha256(self.prompt.encode()).hexdigest(),
        }


def verify(row):
    workspace = Workspace(row)
    require(workspace.git("rev-parse", "HEAD").strip().decode() == row["base"])


def execute(host, driver, connect, confirm, *, pre_release=None):
    """Main-thread driver. The control socket services cancellation independently."""
    # Even an interruption during teardown must leave only the fixed error
    # at this process boundary, with no provider or cleanup exception chain.
    with suppress(BaseException):
        return _execute(host, driver, connect, confirm, pre_release)
    host.halted.set()
    raise Refused("Assignment stopped. Check controller status and reconcile.")


def _execute(host, driver, connect, confirm, pre_release):
    store, job = host.store, host.job
    with own(store, job, driver) as owner:
        require(owner.binding()["request"] == host.admission.run)
        row = store.get(job)
        require(row["base"] == host.admission.base and host.accepted.is_set())
        try:
            require(callable(confirm) and callable(connect))
            verify(row)
            owner.start({"total": 1, "codex": 1})
            turn(owner, connect, host.admission.prompt)

            def before_publication():
                verify(row)
                if pre_release is not None:
                    pre_release()

            return owner.deliver(confirm, verify_source=before_publication)
        except BaseException:
            row = store.get(job)
            if row["state"] == "pending":
                # The owner lock is held. Provision cannot begin before reserve.
                # A concurrent cancellation wins if it commits first.
                with store.transaction():
                    store.db.execute(
                        """UPDATE sessions SET state='failed',prompt=''
                           WHERE id=? AND state='pending' AND reserved=0
                           AND uid IS NULL AND stop=0 AND result IS NULL""",
                        (job,),
                    )
            # A failed removal or interrupted publication needs explicit recovery.
            if row["reserved"] and row["state"] not in (
                "cleanup-required",
                "publishing",
            ):
                owner.reconcile()
            raise
