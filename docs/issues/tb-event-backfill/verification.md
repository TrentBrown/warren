# Verification - tb-event-backfill

Evidence for the rubric rows whose proof is not a unit test. The PR
description mirrors the Playpen procedure below word for word.

## warren#19 red runs and repeated runs (R8, R9, R10)

Two scripts in [`evidence/`](evidence/) produce this evidence, and the
GateReeve Verification runs both, so each run is a retained receipt:

- [`evidence/red-runs.sh`](evidence/red-runs.sh) builds throwaway trees from
  `git archive` and shows each new test in `src/db/client.close.test.ts`
  failing on the code it guards:
  - On the old `client.ts`, the close test fails with `Expected: 0` (the WAL
    was not checkpointed) and the lock test fails with `database is locked`.
  - Without the forced-collection retry, the unreferenced-statement test fails
    with `Expected: 0`.
  - With the old pragma order, the lock test fails with `database is locked`.

  It also runs the race harness 200 times on the old code and requires at
  least 10 failures.
- [`evidence/final-runs.sh`](evidence/final-runs.sh) runs on this checkout.
  It runs the race harness 200 times and allows 0 failures, then 20
  `bootFixture`, `/healthz` and `stop()` cycles, then 10 consecutive runs of
  `scripts/ui-visual/fixture-boot.test.ts`.

The race harness ([`evidence/race.ts`](evidence/race.ts) with
[`evidence/child-open.ts`](evidence/child-open.ts)) seeds the fixture
database, spawns a child that opens it with `openDatabase`, and forces the
parent's GC 20 to 60 ms later.

Results on this laptop, 2026-12-06:

| Run | Old code | Final code |
|---|---|---|
| Race harness, 200 runs | 20 failed; 16 in the `red-runs.sh` run | 0 failed |
| Close fix only, old pragma order | | 0 of 200 failed |
| Pragma order only, old close | | 0 of 200 failed |
| `bootFixture` cycles | 0 of 20 failed (the flake is rare without the forced GC) | 0 of 20 failed |
| `fixture-boot.test.ts`, consecutive runs | | 10 of 10 passed |

## Hosted CI, PR state and comments (R11, R13, R14)

These are recorded in [`tracker.md`](tracker.md) once they exist. The final
GateReeve Verification binds the hosted CI run on the exact head.

## Playpen procedure (R12): after deploy, needs Trent's go-ahead

**Not run.** I did not run this against Playpen or any live database. Run it only after this PR is merged and deployed to Playpen, and only with Trent's go-ahead. Playpen keeps its data in `~/.warren/data`, and the CLI's default data dir is `/data`, so step 3 sets `WARREN_DATA_DIR` explicitly. Without it, the command now refuses rather than creating an empty database. Playpen has no `sqlite3`, so the steps use `bun:sqlite`.

```bash
ssh playpen
cd ~/.local/share/warren/current

# 0. Confirm the env file does not point warren at another database. This prints
#    variable names only. If it prints any, use that database in steps 1 and 6.
grep -oE '^(export )?WARREN_(DB_URL|DB_PATH|DATA_DIR)=' ~/.warren/env || echo "default: ~/.warren/data/warren.db"

# 1. Backup, just before the pass (holds raw credentials; see step 7)
TS=$(date -u +%Y%m%dT%H%M%SZ); mkdir -p ~/.warren/backups/pre-scrub-$TS
bun -e "import {Database} from 'bun:sqlite'; new Database(process.env.HOME+'/.warren/data/warren.db').exec(\"VACUUM INTO '\"+process.env.HOME+\"/.warren/backups/pre-scrub-$TS/warren.db'\")"

# 2. Export the server's environment (values stay in the shell)
set -a; . ~/.warren/env; set +a

# 3. Dry run: counts only. Check that the start line's envSecretNames lists the expected variables
WARREN_DATA_DIR="${WARREN_DATA_DIR:-$HOME/.warren/data}" ~/.local/bin/warren db scrub-events --dry-run | tee ~/.warren/backups/pre-scrub-$TS/dry-run.ndjson

# 4. Pass. Keep the output: the done line holds each table's throughId
WARREN_DATA_DIR="${WARREN_DATA_DIR:-$HOME/.warren/data}" ~/.local/bin/warren db scrub-events | tee ~/.warren/backups/pre-scrub-$TS/pass.ndjson

# 5. Verify: every table reports "changed":0 (if not, run step 4 again)
WARREN_DATA_DIR="${WARREN_DATA_DIR:-$HOME/.warren/data}" ~/.local/bin/warren db scrub-events --dry-run | tail -1

# 6. Rollback, only if the scrub proves wrong: stop warren, restore the
#    rewritten columns by id up to each throughId (from pass.ndjson), start warren.
#    Same shell as step 1 (or set TS to the backup's timestamp first)
systemctl --user stop warren
EV=<events throughId> TC=<tool_calls throughId> bun -e "
import {Database} from 'bun:sqlite';
const db = new Database(process.env.HOME+'/.warren/data/warren.db');
db.exec(\"ATTACH DATABASE '\"+process.env.HOME+\"/.warren/backups/pre-scrub-$TS/warren.db' AS backup\");
db.exec('BEGIN');
db.exec('UPDATE events SET payload_json = (SELECT b.payload_json FROM backup.events b WHERE b.id = events.id) WHERE id <= '+Number(process.env.EV)+' AND id IN (SELECT id FROM backup.events)');
db.exec('UPDATE tool_calls SET command = (SELECT b.command FROM backup.tool_calls b WHERE b.id = tool_calls.id), file_paths = (SELECT b.file_paths FROM backup.tool_calls b WHERE b.id = tool_calls.id) WHERE id <= '+Number(process.env.TC)+' AND id IN (SELECT id FROM backup.tool_calls)');
db.exec('COMMIT'); db.exec('DETACH DATABASE backup'); db.close();"
systemctl --user start warren

# 7. Once verified, dispose of the backup (it holds the raw credentials)
rm -rf ~/.warren/backups/pre-scrub-$TS
```

The rollback SQL in step 6 matches the block in `docs/operations.md`, which the restore test executes.

