"""Private TTY only. Never proxy, record or return a provider terminal."""

import json
import os
import subprocess
from pathlib import Path

from wire import REPORT, require, text

ROOT = Path("/workspace")
HOME = Path("/session")
CODEX_POLICY = b"""forced_login_method = "chatgpt"
approval_policy = "never"
default_permissions = "project-edit"
[permissions.project-edit.filesystem]
":minimal" = "read"
"/session" = "deny"
[permissions.project-edit.filesystem.":workspace_roots"]
"." = "write"
[permissions.project-edit.network]
enabled = false
"""
# Absolute Claude permission patterns start with two slashes.
CLAUDE_SETTINGS = json.dumps(
    {
        "permissions": {
            "disableBypassPermissionsMode": "disable",
            "deny": [
                f"{action}(//{root}/**)"
                for root in ("session", "proc", "tmp", "dev", "sys")
                for action in ("Read", "Edit")
            ],
        }
    }
)
PROMPT_SUFFIX = (
    "\n\nWork only in this workspace. Save a brief response in "
    + REPORT
    + ". The owner can run project checks separately. Do not include credentials."
)


def commands(provider):
    if provider == "claude":
        return (
            ["auth", "login", "--claudeai"],
            ["auth", "status", "--json"],
            [
                "--restricted",
                "--strict-mcp-config",
                "--settings",
                CLAUDE_SETTINGS,
                "--tools",
                "Read,Glob,Grep,Edit,Write",
            ],
            ["auth", "logout"],
        )
    require(provider == "codex")
    return (
        ["login", "--device-auth"],
        ["login", "status"],
        ["--strict-config", "--ask-for-approval", "never"],
        ["logout"],
    )


def unique(pairs):
    status = dict(pairs)
    require(len(status) == len(pairs))
    return status


def check_route(provider, raw):
    if provider == "codex":
        require(raw.strip() == b"Logged in using ChatGPT")
        return
    status = json.loads(raw, object_pairs_hook=unique)
    require(type(status) is dict)
    require(
        status.get("loggedIn") is True
        and status.get("authMethod") == "claude.ai"
        and status.get("apiProvider") == "firstParty"
        and status.get("apiKeySource") is None
        and status.get("subscriptionType") in ("pro", "max", "ultra", "team", "enterprise")
    )


def run(provider, args, private=False):
    env = {
        "HOME": str(HOME),
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "TERM": "xterm-256color",
        "HTTPS_PROXY": os.environ["HTTPS_PROXY"],
        "DISABLE_AUTOUPDATER": "1",
        "CODEX_HOME": str(HOME / ".codex"),
    }
    quiet = (
        {
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.STDOUT,
            "timeout": 30,
        }
        if private
        else {}
    )
    result = subprocess.run(
        ["/usr/local/bin/" + provider, *args],
        cwd=HOME if private or args[0] in ("auth", "login") else ROOT,
        env=env,
        check=True,
        **quiet,
    )
    return result.stdout


def setup(provider):
    if provider == "codex":
        require(not (ROOT / ".codex").exists())
        config = HOME / ".codex" / "config.toml"
        config.parent.mkdir(mode=0o700)
        config.write_bytes(CODEX_POLICY)


def interact(provider, prompt):
    require(all(os.isatty(i) for i in range(3)))
    text(prompt, 32768)
    login, status, options, logout = commands(provider)
    setup(provider)
    try:
        run(provider, login)
        check_route(provider, run(provider, status, True))
        if provider == "codex":
            require((HOME / ".codex/config.toml").read_bytes() == CODEX_POLICY)
        print("Check subscription, included capacity and no paid overflow. Initial prompt:")
        print(ascii(prompt + PROMPT_SUFFIX))
        require(input("Type SEND to submit and continue in this terminal: ") == "SEND")
        run(provider, [*options, "--", prompt + PROMPT_SUFFIX])
        check_route(provider, run(provider, status, True))
    finally:
        run(provider, logout, True)
