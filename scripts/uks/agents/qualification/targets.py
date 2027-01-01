"""One disposable worker per assignment, with a last pre-create stop check."""

import os
import re
import subprocess as sp

from creation import CreationFence
from exercise import read_json
from qualification_profile import operator_checks
from uks import ENTRY, ENV, UKS
from wire import require


class Remote(CreationFence):
    def __init__(self, path):
        super().__init__()
        self.worker = UKS(path)
        self.p = self.worker.p

    def evidence(self):
        # Copy the attestations without disclosing any other profile fields.
        return {"image": self.p["image"], "operator_checks": operator_checks(self.p)}

    @property
    def uid(self):
        return self.worker.uid

    def create(self, job):
        self.check_creation(job)
        return self.worker.create(job, before_send=lambda: self.begin_creation(job))

    def identity(self):
        require(self.submitted and self.active)
        uid = self.worker.identity()
        require(self.active())
        return uid

    def command(self, action):
        require(action in ("serve", "check"))
        return self.worker.command(action)

    def remove(self, uid):
        return self.worker.remove(uid)


def docker(*args):
    output = sp.check_output(
        ["docker", *args],
        stdin=sp.DEVNULL,
        stderr=sp.DEVNULL,
        env=ENV,
        timeout=25,
    ).decode()
    return output if args[0] == "ps" else output.removesuffix("\n")


def healthy(state):
    status = state.get("Status")
    return (
        status in ("running", "exited")
        and state.get("Running") is (status == "running")
        and state.get("Dead") is False
        and state.get("Paused") is False
        and state.get("Restarting") is False
        and state.get("OOMKilled") is False
        and state.get("Error") == ""
        and type(state.get("ExitCode")) is int
        and state["ExitCode"] == 0
    )


class Local(CreationFence):
    """Rehearse the combined image without credentials, host mounts or a network."""

    def __init__(self, image):
        super().__init__()
        require(re.fullmatch(r"sha256:[0-9a-f]{64}", image))
        self.image = image
        self.uid = self.cid = None
        self.healthy = True

    def evidence(self):
        return {"image": self.image}

    def create(self, job):
        uid = os.urandom(16).hex()
        self.begin_creation(job)
        cid = docker(
            "run",
            "--detach",
            "--pull=never",
            "--init",
            "--name",
            job,
            "--network=none",
            "--read-only",
            "--user=1000:1000",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--pids-limit=256",
            "--memory=2g",
            "--cpus=1",
            "--shm-size=512m",
            "--log-driver=none",
            "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=512m",
            "--tmpfs=/work/A:rw,nosuid,nodev,uid=1000,gid=1000,size=512m",
            "-e",
            "HOME=/tmp",
            "-e",
            "CODEX_HOME=/tmp/codex-home",
            "-e",
            "POD_UID=" + uid,
            "--entrypoint",
            ENTRY[0],
            self.image,
            *ENTRY[1:],
            "wait",
            uid,
        )
        require(re.fullmatch("[a-f0-9]{64}", cid))
        self.uid, self.cid = uid, cid
        return uid

    def inspect(self):
        require(self.uid and self.cid)
        (item,) = read_json(docker("container", "inspect", self.cid))
        require(item["Id"] == self.cid and item["Image"] == self.image)
        require(item["Name"] == "/" + self.assignment)
        require(type(item["RestartCount"]) is int and item["RestartCount"] == 0)
        require("POD_UID=" + self.uid in item["Config"]["Env"])
        # Never credit a later clean sample over a previous failure. Still
        # allow removal of the exact identified container after a bad sample.
        state = item["State"]
        self.healthy = self.healthy and healthy(state)
        return state

    def identity(self):
        require(
            self.inspect()["Status"] == "running" and self.healthy and self.active()
        )
        return self.uid

    def command(self, action):
        require(action in ("serve", "check"))
        self.identity()
        return ["docker", "exec", "-i", self.cid, *ENTRY, action, self.uid]

    def remove(self, uid):
        require(uid and self.uid == uid)
        if self.inspect()["Status"] == "running":
            docker("exec", self.cid, *ENTRY, "stop", uid)
        status = docker("wait", self.cid)
        state = self.inspect()
        require(state["Status"] == "exited")
        require(docker("rm", self.cid) == self.cid)
        require(docker("ps", "-aq", "--no-trunc", "--filter", "id=" + self.cid) == "")
        self.uid = None
        return status == "0" and self.healthy
