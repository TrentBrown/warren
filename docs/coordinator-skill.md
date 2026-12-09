# Coordinator skill

The `warren-coordinator` plugin gives Claude Code and Codex one skill,
`coordinator`. The skill turns a session into a Warren coordinator. The
session runs Warren worker runs like sub-agents, and the human keeps the
decisions. It uses only the `warren` CLI, so it works in a plain terminal,
in CI, or in a T3 Code thread.

The skill does these things:

- It starts a coordinator, and finds it again after a restart or after a
  compacted conversation.
- It briefs workers and dispatches them. With GateReeve, it uses governed
  dispatch.
- It waits for changes and checks each worker for attention: an open
  question, a failure, a ready pull request, or a stall.
- It relays the human's words to a worker as a recorded steer of the right
  kind.
- It reports what needs the human, or says "Nothing needs you".

The coordinator never merges, releases or deploys. It never cancels a run,
re-dispatches, or answers a question without the human's instruction for
that step.

Design record: TrentBrown/warren#32, part of TrentBrown/warren#21. See also
[coordinator identity](design/coordinators.md) and
[steering authority](design/steering-authority.md).

## Requirements

- **A `warren` CLI with the coordinator commands.** These commands are on
  `main` (from commit `d1f90b84`) and are not in a published release yet.
  The skill checks for them first. Until a release ships, install the CLI
  from a checkout of `main`:

  ```bash
  git clone https://github.com/TrentBrown/warren.git ~/src/warren
  cd ~/src/warren && bun install
  ln -sf ~/src/warren/src/cli/main.ts ~/.local/bin/warren
  warren coordinator list --limit 1 --json
  ```

  The last command must print a `result` record. An older CLI exits 2 with
  `unknown command 'coordinator'`.
- **A Warren server and an operator token.** Log in once. The token goes on
  stdin, so it stays out of the shell history:

  ```bash
  warren login --url https://warren.example.com --json <<< "$WARREN_API_TOKEN"
  warren doctor --json
  ```

- **Claude Code 2.1.333 or later, or Codex 0.172.0 or later.** The smoke
  test below used these versions.
- **Optional: GateReeve.** When `gatereeve` is on `PATH`, the skill can use
  governed dispatch. The human supplies the prepared issue, the grant and
  the host configuration. The skill never writes a grant.

## Install

The repository is the marketplace. Its root holds the marketplace files that
both harnesses read.

### Claude Code

```bash
claude plugin marketplace add TrentBrown/warren --scope user
claude plugin install warren-coordinator@warren --scope user
claude plugin details warren-coordinator@warren
```

The details output must list the skill `coordinator`. Start a new session
after you install. The skill shows as `warren-coordinator:coordinator`.

### Codex

```bash
codex plugin marketplace add TrentBrown/warren
codex plugin add warren-coordinator@warren
codex plugin list --marketplace warren
```

The list must show `warren-coordinator` installed and enabled. In a new
session, the skill shows as `warren-coordinator:coordinator`.

### From a local checkout

Each harness also accepts a path to a checkout, for example to try a branch
before it merges:

```bash
claude plugin marketplace add ~/src/warren --scope user
codex plugin marketplace add ~/src/warren
```

Then install as above.

## Use

Ask the session for the work, and name Warren:

> Start a Warren coordinator for the warren repo. Dispatch a worker on
> project prj_abc to fix the flaky steer test. Tell me when something needs me.

The session loads the skill and does these steps:

1. It checks the CLI and the server (`warren coordinator list --limit 1
   --json`, then `warren doctor --json` if that fails).
2. It starts a coordinator with a unique label and tells you its ID
   (`crd_…`). Keep the ID. It is the easiest way to resume.
3. It writes a brief and dispatches the worker. The brief has the goal, the
   scope, the done condition, "do not merge", and your words quoted
   exactly.
4. It waits, and reports when a worker needs you.

### Resume

After a restart or a compacted conversation, ask the session to resume the
coordinator. Give the ID if you have it. Without the ID, the session looks for
an exact label match. If it finds no match or more than one, it asks you to
pick. It reports nothing about workers until you do.

### How each harness waits

- **Claude Code** runs `warren wait --parent <id> --timeout 30m --json` as a
  background command. The command returns when a worker changes, or after 30
  minutes, and the session wakes. For each GateReeve-governed workflow it
  also runs the skill's `wait-workflow.sh` in the background. That helper
  returns when the workflow's status changes.
- **Codex** has no background wake. On each turn it runs
  `warren runs --parent <id> --changed-since <cursor> --json` before it
  replies.

Each report comes from a full read: the worker list, and the status of each
governed workflow. A question that you have not answered yet stays in every
report until you answer it.

### Steering

Tell the session what to tell a worker. It sends your exact words as a
recorded steer, and it chooses the kind:

- **answer:** a reply to an open question;
- **guidance:** advice that keeps the worker's task;
- **scope change:** anything that adds, drops or swaps a deliverable,
  relaxes a constraint, or widens the files or repositories. Warren refuses
  each scope change and files a grant request for you.

If the session cannot tell guidance from a scope change, it asks you. The
builtin harnesses read steering only when they start, so Warren refuses a
steer to a running builtin worker (409). The session then offers to wait for
the worker, or to cancel it and dispatch it again with your words in the
brief.

### GateReeve-governed workers

With GateReeve installed and a prepared, granted issue, the session uses
`gatereeve warren dispatch` instead of `warren run`. Governed runs do not
carry the coordinator ID yet. The session keeps their workflow IDs in
`~/.local/state/warren-coordinator/<crd_id>.workflows` and checks them with
`gatereeve warren status <wf> --json`. A park comes to you with its
question, its options and the recommended option. The session answers it
only with your answer, in your words.

### T3 Code

When the session has T3 Code's tools, it adds a Warren console link for each
run it mentions. It reads the console address from `WARREN_CONSOLE_URL`,
else from `WARREN_BASE_URL`. No other part of the skill depends on T3.

## For contributors

The plugin source is in `plugin-src/` and uses GateReeve's layout:

- `plugin-src/catalogs/` holds the two marketplace catalogs.
- `plugin-src/plugins/warren-coordinator/claude/` and `.../codex/` hold the
  harness manifests.
- `plugin-src/plugins/warren-coordinator/shared/` holds the skill and its
  helper scripts.

`bun run gen:plugins` writes the marketplace tree that the harnesses
install: `.claude-plugin/`, `.agents/plugins/` and `plugins/`. Commit the
source and the output together. `bun run gen:plugins:check` runs inside
`bun run lint` and fails when the output is out of date.

`scripts/check-coordinator-plugin.ts` runs in `bun test`. It checks that the
manifests agree. It also checks that each `warren` command line in the skill
and in this page uses a real command, real flags and `--json`. Each fenced
line that runs `warren` or `gatereeve` must be one plain command. Pipes,
redirections and substitutions on such a line fail the check.

### Smoke test

The smoke test installs the plugin from this checkout into throwaway homes.
It then asks each harness to list the skill. It needs no login and makes no
model call. It does not touch your own harness configuration.

```bash
bun run smoke:coordinator-plugin                  # each harness found on PATH
bun run smoke:coordinator-plugin --require-both   # fail unless both pass
```

It prints one JSON line per harness, with `pass`, `fail` or `skipped`.
