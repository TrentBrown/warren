"""Bounded path/bytes records. No tar extraction or provider transcripts."""

import hashlib
import io
import os
import stat
import struct
from pathlib import Path

REPORT_BYTES = 65536
MAX_BYTES = 128 << 20
MAX_FILES = 12000
MAX_WIRE = MAX_BYTES + MAX_FILES * 1032 + 100000
REPORT = "WARREN-RESULT.md"


class Refused(Exception):
    pass


def require(ok, why="Warren refused this operation"):
    if not ok:
        raise Refused(why)


def text(value, limit):
    require(type(value) is str and "\0" not in value and len(value.encode()) <= limit)
    return value


def path_ok(name):
    text(name, 1024)
    require(name.isprintable() and "\\" not in name)
    parts = name.split("/")
    require(
        len(parts) <= 64
        and all(
            part not in ("", ".", "..") and part.lower() not in (".git", ".codex") for part in parts
        )
    )
    require(
        not any(part.startswith(".env") and part != ".env.example" for part in parts),
        "Remove environment files from the committed snapshot",
    )


def encode(files):
    require(len(files) - (REPORT in files) <= MAX_FILES)
    require(sum(len(v) for name, (_, v) in files.items() if name != REPORT) <= MAX_BYTES)
    require(REPORT not in files or len(files[REPORT][1]) <= REPORT_BYTES)
    out = io.BytesIO()
    for path, (mode, body) in files.items():
        path_ok(path)
        require(mode in (0o644, 0o755))
        name = path.encode()
        out.write(struct.pack(">HHI", len(name), mode, len(body)))
        out.write(name)
        out.write(body)
    return out.getvalue()


def decode(data):
    require(len(data) <= MAX_WIRE)
    source, files, size = io.BytesIO(data), {}, 0
    while header := source.read(8):
        n, mode, length = struct.unpack(">HHI", header)
        require(0 < n <= 1024)
        raw_name = source.read(n)
        require(len(raw_name) == n)
        path = raw_name.decode()
        if path == REPORT:
            require(length <= REPORT_BYTES)
        else:
            size += length
            require(size <= MAX_BYTES and len(files) - (REPORT in files) < MAX_FILES)
        path_ok(path)
        require(path not in files and mode in (0o644, 0o755))
        body = source.read(length)
        require(len(body) == length)
        files[path] = mode, body
    for name in files:
        require(not any(str(p) in files for p in Path(name).parents))
    return files


def install(root, raw):
    require(not list(root.iterdir()))
    files = decode(raw)
    require(REPORT not in files)
    for name, (mode, body) in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as target:
            target.write(body)
        path.chmod(mode)


def read_file(directory, name, remaining):
    require(stat.S_ISREG(os.stat(name, dir_fd=directory, follow_symlinks=False).st_mode))
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
        body = stream.read(remaining + 1)
        require(len(body) == info.st_size <= remaining)
        return (0o755 if info.st_mode & 0o111 else 0o644), body


def fail_walk(error):
    raise error


def collect(root):
    files, remaining = {}, MAX_BYTES
    for parent, dirs, names, fd in os.fwalk(root, onerror=fail_walk):
        for entry in dirs:
            require(stat.S_ISDIR(os.stat(entry, dir_fd=fd, follow_symlinks=False).st_mode))
        for entry in names:
            name = str((Path(parent) / entry).relative_to(root))
            path_ok(name)
            if name == REPORT:
                files[name] = read_file(fd, entry, REPORT_BYTES)
                continue
            require(len(files) - (REPORT in files) < MAX_FILES)
            files[name] = read_file(fd, entry, remaining)
            remaining -= len(files[name][1])
    return encode(files)


def frame(data):
    return hashlib.sha256(data).digest() + data


def unframe(raw):
    require(len(raw) >= 32 and frame(raw[32:]) == raw, "Incomplete return")
    return raw[32:]
