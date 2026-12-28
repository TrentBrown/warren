"""Private operator CLI. No Warren server or relay identity gains exec permission."""

import os
from pathlib import Path
import signal
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import packet as wire

KUBECTL = "kubectl"


def git(*args):
    # Trusted local checkout, no replacement refs, filters, fetch or hooks.
    result = subprocess.run(
        ["git", "--no-replace-objects", "--literal-pathspecs", *args],
        env={
            "PATH": "/usr/bin:/bin",
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": "/dev/null",
            "GIT_NO_LAZY_FETCH": "1",
            "GIT_ALLOW_PROTOCOL": "",
            "GIT_TERMINAL_PROMPT": "0",
        },
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=10,
    )
    return result.stdout


def prepare(run, commit, paths, question):
    wire.check_run(run)
    wire.source(commit, paths)
    wire.text(question, 4096)
    wire.require(git("rev-parse", "--show-prefix") == b"\n")
    wire.require(git("rev-parse", "--show-object-format") == b"sha1\n")
    wire.require(git("cat-file", "-t", commit) == b"commit\n")
    files = {}
    remaining = wire.MAX_PACKET
    for path in paths:
        entry = git("ls-tree", "-z", commit, "--", path)
        meta, name = entry.split(b"\t", 1)
        mode, kind, oid = meta.split()
        wire.require(name == path.encode() + b"\0" and kind == b"blob")
        wire.require(mode in (b"100644", b"100755"))
        size = int(git("cat-file", "-s", oid))
        wire.require(0 <= size <= remaining)
        body = git("cat-file", "blob", oid)
        wire.require(len(body) == size)
        remaining -= size
        files[path] = body.decode("utf-8")
    raw = wire.encode(
        dict(version=1, run=run, commit=commit, files=files, question=question)
    )
    wire.packet(raw, run, wire.sha(raw))
    return raw


def exchange(argv, raw, run, uid, digest):
    task = wire.packet(raw, run, digest)
    hello = wire.ready(run, uid, digest)
    with subprocess.Popen(
        argv,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    ) as child:
        try:
            # No source or question on stdin until the same exec confirms its own identity.
            wire.require(child.stdout.readline(len(hello) + 1) == hello)
            child.stdin.write(raw)
            child.stdin.close()
            reply = child.stdout.read(wire.MAX_RECEIPT + 1)
            wire.require(len(reply) <= wire.MAX_RECEIPT and child.wait(timeout=10) == 0)
            return wire.validate(reply, run, uid, digest, task["commit"])
        finally:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL)


def timeout(*_):
    raise TimeoutError()


def main(args):
    wire.require(not sys.stdin.isatty() and not sys.stdout.isatty())
    if args[:1] == ["prepare"]:
        _, run, commit, *paths = args
        question = sys.stdin.buffer.read(4097).decode("utf-8")
        raw = prepare(run, commit, paths, question)
        print(wire.sha(raw), file=sys.stderr)
    else:
        verb, config, context, run, uid, digest, approval = args
        wire.require(verb == "submit" and approval == wire.APPROVAL)
        wire.require(
            Path(config).is_absolute() and context and not context.startswith("-")
        )
        wire.check_target(run, uid, digest)
        raw = sys.stdin.buffer.read(wire.MAX_PACKET + 1)
        pod = "run-run-" + run[4:]
        command = [
            KUBECTL,
            "--kubeconfig",
            config,
            "--context",
            context,
            "-n",
            "warren-external-workers",
            "exec",
            "-i",
            pod,
            "-c",
            "review",
            "--",
            "/usr/local/bin/python3",
            "-IB",
            "/opt/review.py",
            "submit",
            run,
            uid,
            digest,
            approval,
        ]
        raw = exchange(command, raw, run, uid, digest)
    sys.stdout.buffer.write(raw)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    signal.signal(signal.SIGALRM, timeout)
    signal.alarm(240)
    # An uncaught error must still exit nonzero. Tracebacks can disclose private input.
    sys.excepthook = lambda *_: sys.stderr.write(
        "Review failed or uncertain. Reconcile before further work.\n"
    )
    main(sys.argv[1:])
