# Brief - tb-event-backfill

TrentBrown/warren#18 and TrentBrown/warren#19, tracked in the
TrentBrown/gatereeve#219 program. Light rigor, goal autonomy. One PR into
`main`, unmerged.

## Goal

**warren#18.** Event rows stored before warren#8 (PR #17, `9f23be5b`) still
hold raw credentials in `events.payload_json`, and the `tool_calls` rollup
holds the command and file paths it copied out of those raw payloads. After
this change an operator can rewrite that history so it matches what a new
event gets:

1. `warren db scrub-events` rewrites `events.payload_json` through
   `scrubPersistedPayload` with the persisted env pattern of the env it runs
   in, the same scrub `EventsRepo.append` applies, and `tool_calls.command`
   and `tool_calls.file_paths` the same way.
2. It is idempotent: a second pass changes nothing.
3. It is resumable: each batch reports its table and last id, and
   `--table <t> --after-id <id>` continues from there. Rerunning the whole
   pass also works.
4. `--dry-run` writes nothing and reports counts per table and per event
   kind, the distinct run count and the env variable names (never values).
   Nothing it prints contains a payload value.
5. It is safe while warren is serving: keyset batches by id, each batch's
   changed rows written in one short transaction, a pause between batches,
   bounded by the highest id at the start. It opens the database without
   running migrations.
6. Tests cover each of the above on SQLite (and Postgres where the env-gated
   test substrate is enabled). The PR carries the exact command, backup and
   dry-run steps for Playpen, to run after deploy with Trent's go-ahead.

**warren#19.** Find the root cause of the ui-visual fixture boot dying with
`warren: database is locked` and fix it without retries or longer timeouts,
proven with repeated runs.

## Scope

In:

- `src/db/maintenance/scrub-stored-credentials.ts` (the pass) and
  `src/cli/commands/db-scrub-events.ts` (the operator command), registered
  in `src/cli/main.ts`, with tests.
- `src/observability/event-scrub.ts`: `persistedEnvSecretNames`, sharing the
  env-name rule with the existing pattern builders.
- `src/db/client.ts`: the SQLite open and close fixes for warren#19, with
  tests in `src/db/client.close.test.ts`.
- `docs/operations.md` (operator procedure), the regenerated
  `docs/cli-reference.md` and prime goldens.

Out:

- Running the backfill against Playpen or any live database.
- Deploy configuration.
- Other tables (`runs` failure text and the rest) and novel secrets that
  match no shape and are not in the env.
- Changing the scrub rules themselves.

## Failure model

Handled: credentials in the three forms warren#8 handles (known shape,
credential-named key, this env's secret-named values of at least 12
characters), in rows with an id at or below the highest id when the pass
starts; a server writing concurrently on SQLite (WAL) or Postgres; a pass
interrupted at any point.

Outside the model: a novel secret in none of those forms; secrets held only
in another environment than the one the command runs in (the command warns
when it sees none); rows appended after the pass starts by a server running a
version before warren#8; a SQLite writer that holds the write lock longer than
the 5 s busy timeout.

## Findings log

- 2026-12-06: warren#19 root cause found and reproduced. Bun's
  `Database.close()` defers the real close (`sqlite3_close_v2`) while any
  statement from `prepare()` is unfinalized, and drizzle prepares one per
  query. After `seedFixtureDb` awaits `db.close()`, the parent still holds
  `warren.db`, `-wal` (about 1.1 MB, not checkpointed) and `-shm` open
  (observed with `lsof`). The deferred close, with its last-connection WAL
  checkpoint and exclusive lock, runs at a later GC. If that lands while the
  child warren opens the file, the child's first statement,
  `PRAGMA journal_mode = WAL`, runs before `busy_timeout` is set, so it
  fails at once with `database is locked` (stack: `configureSqlitePragmas`,
  client.ts line 219). A harness that seeds, spawns a child that opens the
  database and forces the parent's GC 20 to 60 ms later failed 20 of 200
  runs on the old code and 0 of 200 with the fix. Each half of the fix alone
  also gave 0 of 200.
- 2026-12-06: warren#19 fix. (a) `openSqlite` tracks prepared statements
  weakly, finalizes the live ones and closes with `close(true)`; when SQLite
  refuses because a collected statement is not yet swept, it runs a
  synchronous full GC and tries once more, and only then falls back to the
  deferred close. (b) `busy_timeout` is set before `journal_mode`. Found
  while testing: the weak tracking alone was not enough, because a statement
  object collected before the close can wait for Bun's lazy sweep.
- 2026-12-06 (Answered by: agent): one PR for both issues. Options: one PR,
  or two. Both are small, both touch `src/db/`, and the warren#19 fix makes
  the backfill's own open safe next to a running server. Reversible: the two
  commits can be split into two PRs.
- 2026-12-06 (Answered by: agent): the backfill also scrubs
  `tool_calls.command` and `tool_calls.file_paths`. Options: events only (the
  issue title), or events plus the rollup. Since warren#8 the rollup is
  extracted from the scrubbed row, so leaving it raw would not match "what
  new events get". Reversible: `--table events` limits a pass to events.
- 2026-12-06 (Answered by: agent): shipped as `warren db scrub-events` in the
  existing `db` admin group, not a one-off script. Options: a `scripts/`
  file, or a CLI subcommand. The installed CLI is what runs on Playpen, and
  the group already exists for database admin tools.
- 2026-12-06 (Answered by: agent): the env pattern comes from the env the
  command runs in, and the `start` line names the variables. Options: read
  the server's env file, or require the operator to export it. Warren does
  not own the env file's location (Playpen keeps it in `~/.warren/env`), so
  the command names what it sees and warns when it sees nothing.
- 2026-12-06 (Answered by: agent): the pass opens the database with
  `skipMigrations: true`. A maintenance command must not migrate a live
  database; the server already migrated it.
