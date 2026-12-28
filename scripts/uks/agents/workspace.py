"""Use an isolated index. No checkout, project filters, helpers or hook execution."""

import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path

from wire import MAX_BYTES, MAX_FILES, REPORT, decode, encode, path_ok, require, text


def identity():
    # Resolve only from the installed controller, never the submitted project.
    root = Path(__file__).resolve().parents[3]
    code = 'import {warrenCommitIdentityEnv} from "./src/bot-identity.ts"; console.log(JSON.stringify(warrenCommitIdentityEnv()))'
    env = {
        k: os.environ[k] for k in ("PATH", "WARREN_BOT_NAME", "WARREN_BOT_EMAIL") if k in os.environ
    }
    return json.loads(
        subprocess.check_output(
            ["bun", "--no-env-file", "-e", code],
            cwd=root,
            env=env,
            stderr=subprocess.DEVNULL,
            timeout=15,
        )
    )


class Workspace:
    def __init__(self, row):
        self.repo = row["repo"]
        self.base = row["base"]
        self.branch = "refs/heads/warren/" + row["id"]
        self.links = {}
        self.original = {}

    def git(self, *args, data=b"", index=None):
        env = {
            "PATH": "/usr/bin:/bin",
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_NO_LAZY_FETCH": "1",
            "GIT_ALLOW_PROTOCOL": "",
            "GIT_TERMINAL_PROMPT": "0",
        }
        if args[0] == "commit-tree":
            env.update(identity())
        if index:
            env["GIT_INDEX_FILE"] = index
        return subprocess.run(
            [
                "git",
                "--no-replace-objects",
                "--literal-pathspecs",
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                *args,
            ],
            cwd=self.repo,
            env=env,
            input=data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=60,
        ).stdout

    def entries(self, commit):
        items = {}
        rows = self.git("ls-tree", "-rzl", commit).split(b"\0")[:-1]
        require(len(rows) <= MAX_FILES)
        size = 0
        for entry in rows:
            meta, path = entry.split(b"\t", 1)
            mode, kind, oid, length = meta.split()
            name = path.decode()
            path_ok(name)
            require(kind == b"blob" and mode in (b"100644", b"100755", b"120000"))
            if mode != b"120000":
                size += int(length)
            require(size <= MAX_BYTES)
            items[name] = (mode, oid)
        return items

    def snapshot(self):
        require(self.git("rev-parse", "--show-prefix") == b"\n")
        require(self.git("cat-file", "-t", self.base) == b"commit\n")
        files = {}
        self.original = self.entries(self.base)
        require(REPORT not in self.original, "Reserved report path exists")
        self.links = {k: v for k, v in self.original.items() if v[0] == b"120000"}
        source = {k: v for k, v in self.original.items() if k not in self.links}
        raw = self.git("cat-file", "--batch", data=b"".join(v[1] + b"\n" for v in source.values()))
        pos = 0
        for name, (mode, oid) in source.items():
            end = raw.index(b"\n", pos)
            actual, kind, length = raw[pos:end].split()
            require(actual == oid and kind == b"blob")
            pos = end + 1 + int(length)
            files[name] = int(mode[-3:], 8), raw[end + 1 : pos]
            require(raw[pos : pos + 1] == b"\n")
            pos += 1
        require(pos == len(raw))
        return encode(files)

    def tree(self, files):
        expected = dict(self.links)
        for name, (mode, body) in files.items():
            require(name not in self.links)
            old = self.original.get(name)
            # Compare locally to avoid writing thousands of identical blobs.
            digest = hashlib.sha1(b"blob %d\0" % len(body) + body).hexdigest().encode()
            if old is None or old[1] != digest:
                require(self.git("hash-object", "-w", "--stdin", data=body).strip() == digest)
            expected[name] = (b"100755" if mode == 0o755 else b"100644", digest)
        records = b"".join(
            mode + b" " + oid + b"\t" + name.encode() + b"\0"
            for name, (mode, oid) in expected.items()
        )
        with tempfile.TemporaryDirectory() as temp:
            index = str(Path(temp) / "index")
            self.git("read-tree", "--empty", index=index)
            self.git("update-index", "-z", "--index-info", data=records, index=index)
            tree = self.git("write-tree", index=index).strip().decode()
        require(self.entries(tree) == expected)
        return tree

    def publish(self, raw, release=None):
        files = decode(raw)
        report = text(files.pop(REPORT, (0, b""))[1].decode(), 65536)
        tree = self.tree(files)
        commit = self.base
        if tree != self.git("rev-parse", self.base + "^{tree}").strip().decode():
            commit = (
                self.git(
                    "commit-tree", tree, "-p", self.base, "-m", "Record supervised Warren workspace"
                )
                .strip()
                .decode()
            )
            require(self.git("rev-parse", commit + "^").strip().decode() == self.base)
        require(self.git("rev-parse", commit + "^{tree}").strip().decode() == tree)
        if release is not None:
            release()
        self.git("update-ref", "--no-deref", self.branch, commit, "0" * 40)
        return {
            "branch": self.branch,
            "commit": commit,
            "base": self.base,
            "untrusted_report": report,
        }
