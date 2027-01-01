"""One fresh assignment can prove absence only before its first side effect."""

from codex_controller import NeverCreated
from wire import require


class CreationFence:
    def __init__(self):
        self.assignment = self.active = None
        self.submitted = False

    def bind(self, job, active):
        # Only the fresh request in qualify(), never a recovery or retry.
        require(self.assignment is None and job and callable(active))
        self.assignment, self.active = job, active

    def check_creation(self, job):
        require(job == self.assignment and not self.submitted)
        require(self.active and self.active())

    def begin_creation(self, job):
        self.check_creation(job)
        # From here even a missing UID can mean a lost response.
        self.submitted = True

    def fence(self, job):
        require(job == self.assignment and self.active is not None)
        require(not self.submitted and self.uid is None)
        self.active = None
        return NeverCreated(job)
