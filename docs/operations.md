# Operations and observability

Warren exposes enough operational state to run a single-box or cluster deployment without a required observability stack. This page covers the common surface. The [Kubernetes runbook](RUNBOOK-K8S.md) adds pod-specific procedures.

## Probes

`GET /healthz` is an auth-free liveness probe. It returns a cheap `{ok: true}` response and is suitable for a container or load-balancer health check.

`GET /readyz` requires the operator bearer token. It checks the database, registered agents, project configuration, and the selected runtime. Use it during deployment and diagnosis rather than on every request.

`GET /version` reports the running warren version. Release automation uses it to prove that a rollout replaced the image.

## Structured logs

Warren writes one Pino JSON object per line to stdout. `WARREN_LOG_LEVEL` selects the minimum level and defaults to `info`.

```bash
docker compose logs -f warren | jq
kubectl -n warren logs deploy/warren | jq
```

Configure retention in the container runtime, cluster logger, or an external Pino transport. The shipped Compose file rotates its `json-file` logs.

## Request IDs

Every HTTP response includes `X-Request-ID`. Warren accepts a valid incoming ID or creates one, then binds it to the request logger. Forward the header through a reverse proxy so one value traces the request across the edge and server logs.

```bash
jq 'select(.req_id == "<request-id>")' warren.log
```

## Metrics

`GET /metrics` is bearer-gated and uses Prometheus exposition format. It reports run counts, cost, tokens, event-stream state, and runtime-specific gauges. Kubernetes deployments also expose pod lifecycle metrics.

Use the endpoint for alerting on admission rejection, runtime loss, finalization failure, and growing queue depth. The [Kubernetes runbook](RUNBOOK-K8S.md#6-observability) lists its provider-specific metrics and alert signals.

## Cost and tokens

Each run can record cost and token totals when its harness adapter supplies usage events. The UI exposes per-run values and analytics. `GET /analytics/cost` aggregates them by project, agent, provider, and model.

A cost cap can come from three levels, in strongest-first order:

1. Dispatch override
2. Agent frontmatter
3. Project `maxCostUsd` default

Warren enforces the resolved cap during the run. A malformed agent cap fails open rather than overriding a valid project default silently.

## Run events

`GET /runs/:id/events` returns the persisted NDJSON stream. A request follows a non-terminal run by default. Use `?follow=0` for replay, `?since=<seq>` for cursor paging, or `?limit=N` for a bounded read.

The event store is the core run record. The optional audit-log extension consumes this surface and exports a separate append-only projection. The optional judge extension stores its verdicts outside the warren database. Neither extension is part of a base installation.

### Scrubbing events stored before credential redaction

Since warren#8, warren scrubs credentials from every event payload before it stores the row: known token shapes, values under credential-named keys, and this server's own secret-named env values. Rows stored by an earlier version are still raw. `warren db scrub-events` rewrites them through the same scrub, along with the `tool_calls` command and file paths copied from them.

The command is safe to run while warren is serving. It works in batches of 200 rows by id and writes each batch in one short transaction, with a 50 ms pause between batches. It stops at the highest id it saw at the start, because later rows were scrubbed on insert. It is idempotent: a second pass finds nothing to change.

1. Deploy a warren version with warren#8 first, so new rows arrive scrubbed.
2. Back up the database just before the pass, for example `sqlite3 warren.db "VACUUM INTO '/backups/pre-scrub.db'"` (or `bun -e` with `bun:sqlite` where the host has no `sqlite3`). The backup holds the raw credentials: once the pass is verified, delete it, or keep it as securely as the credentials themselves.
3. Run the command on the warren host with the server's environment exported, so the env-value rule sees the same secrets the server does. The `start` line lists the env variable names it redacts (never the values) and warns on stderr when there are none.
4. Run a dry run. It writes nothing and prints counts per table and per event kind, never a payload value:

   ```bash
   warren db scrub-events --dry-run
   ```

5. Run the pass, then run the dry run again and check that every table reports `"changed":0`:

   ```bash
   warren db scrub-events
   ```

   If the second dry run still reports changes, run the pass again. A raw row can still arrive above a table's starting id during the pass, for example when a server that just booted copies an older tool call into the rollup from an event it read before the pass scrubbed it.

Each `batch` line names its `table` and `lastId`. To resume an interrupted pass from there, run `warren db scrub-events --table <table> --after-id <lastId>`, then the other table. Running the whole pass again also works, because rows already scrubbed cost no write. An interrupted pass needs no rollback: each batch commits whole, so every row is either still raw or fully scrubbed.

To revert a completed pass, never restore the whole backup: that would drop everything the server wrote since it was taken. Copy back only the columns the pass rewrote, by id, for ids at or below the `throughId` each table reported in the `done` line. The restore is one transaction over every rewritten row, so stop warren first and start it again afterwards: on a large history it would hold the write lock longer than the server waits. On SQLite, with the three placeholders filled in:

```sql
ATTACH DATABASE '<backup path>' AS backup;
BEGIN;
UPDATE events
SET payload_json = (SELECT b.payload_json FROM backup.events b WHERE b.id = events.id)
WHERE id <= <events throughId> AND id IN (SELECT id FROM backup.events);
UPDATE tool_calls
SET command = (SELECT b.command FROM backup.tool_calls b WHERE b.id = tool_calls.id),
    file_paths = (SELECT b.file_paths FROM backup.tool_calls b WHERE b.id = tool_calls.id)
WHERE id <= <tool_calls throughId> AND id IN (SELECT id FROM backup.tool_calls);
COMMIT;
DETACH DATABASE backup;
```

On Postgres, restore the backup into a separate database and copy the same three columns back by id with the same bounds.

## Pre-flight checks

Run the deployment-side doctor from the server environment:

```bash
warren doctor --local
```

It checks environment and runtime prerequisites that are cheaper to diagnose before a dispatch. The client-side form checks reachability, authentication, and version compatibility:

```bash
warren doctor --url https://warren.example.com
```

## Backups

The local default stores runtime state in `/data/warren.db`. The same data root also contains managed clones and runtime workspaces. Back up the database and project configuration. Treat active workspaces as recoverable run state rather than the sole copy of source changes.

Postgres deployments set `WARREN_DB_URL`. Back up that database with the operator's normal Postgres procedure. Agent pods and containers do not receive the database credential.

## Common triage order

1. Check `/healthz` and `/version`.
2. Check authenticated `/readyz`.
3. Read the run row and its bounded event tail.
4. Filter server logs by request or run ID.
5. Inspect the selected runtime: local process, sibling container, or Kubernetes pod.
6. Confirm the forge credential can fetch and push the target repository.
7. Confirm the configured cost and admission limits did not reject or cancel the run.

Use [Docker self-hosting](self-host/docker.md) or the [Kubernetes runbook](RUNBOOK-K8S.md) for topology-specific remedies.
