# Governed delivery and workspace hygiene

**Kind:** contract
**Design state:** approved
**Delivery:** unscheduled
**Arrived:** 2026-12-02
**Current truth:** `src/core/wire-delivery.ts` (vocabulary), `src/runs/delivery-authorization.ts` (authorization), `src/runs/reap/governed-delivery.ts` (reap decision and evidence), `src/runtime/governed-push.ts` + `src/runtime/governed-finalize.ts` (the exact push every backend runs), `src/runtime/adapters/claude-code.ts` (hygiene)

Warren's standard reap pushes whatever the agent left checked out
(`HEAD:<branch>`). It does that for every outcome, including a cancelled
run, and a pull request can open and auto-merge can arm after it.
Governed delivery is an opt-in alternative for a trusted controller that
reviews work outside Warren. Warren delivers one exact commit the
controller authorized, to the run's pinned branch, and nothing else.
Standard runs are unchanged.

## 1. Contract

### 1.1 Dispatch

`POST /runs` takes an optional `delivery`:

```json
{ "delivery": { "mode": "governed" } }
```

- An absent `delivery`, or `{ "mode": "standard" }`, keeps today's behavior.
- The mode is stored on the run (`deliveryMode`) and cannot change.
- The dispatch is refused with `400` in these cases:
  - an unknown mode or an unknown key in `delivery`;
  - a push target equal to the project default branch;
  - a runtime provider without `capabilities.governedDelivery`. Local,
    Docker and K8s all declare it.
- Warren skips its automatic retries for a governed run (`infra-lost`
  and `provider_error`). The controller owns continuation.

### 1.2 Authorization

```http
POST   /runs/:id/delivery-authorization
DELETE /runs/:id/delivery-authorization
```

The POST body:

```json
{ "commit": "<40|64 lowercase hex>", "branch": "<the run's branch>", "openPr": false, "expectedRemoteSha": null }
```

| Field | Rule |
|---|---|
| `commit` | Required. A full commit SHA, never abbreviated. |
| `branch` | Required. Must equal the run's pinned branch (`run.branch`). |
| `openPr` | Optional, default `false`. Asks reap to open a pull request after delivery. |
| `expectedRemoteSha` | Optional. Absent: no lease, and the remote enforces fast-forward. `null`: the branch must not exist yet. A SHA: the remote tip must still be that SHA, and it must be an ancestor of `commit`. |

Both methods use the `dispatch` policy. Run-scoped callback tokens are
pinned to their callback routes, so an agent cannot authorize its own
delivery.

An authorization binds only while the agent is live. Warren writes it with
one conditional row update: governed, not terminal, and `agent_ended_at`
still NULL. Reap stamps `agent_ended_at` before it reads the authorization,
so an authorization either reaches reap or the caller gets a `409`.

| Status | Cause |
|---|---|
| `200` | Stored. The body is `{ run, authorization, replayed }`. `replayed: true` means an identical authorization was already stored, and no event was added. |
| `400` | Malformed body, or a branch that does not match the run. |
| `404` | Unknown run. |
| `409` | The run is not governed, its agent ended, it is terminal, or a cancel was requested. |

A new POST replaces the stored authorization. `DELETE` revokes it under the
same rules and returns `{ run, revoked }`. Each change appends an event:
`delivery.authorized` (`{ authorization, replaces }`) or
`delivery.authorization_revoked` (`{ revoked }`).

### 1.3 Reap

Reap delivers only when all of these are true:

- an authorization exists;
- the run's effective outcome is `succeeded` (a provider-error flip counts
  as failed);
- the run was not cancelled (outcome or a `cancel.requested` event);
- the authorization's branch is the run's branch.

When it delivers, finalize runs:

```text
git push [--force-with-lease=refs/heads/<branch>:<expected|"">] origin <commit>:refs/heads/<branch>
```

Never `HEAD`, never a `+` refspec. Before the push, finalize proves that
`commit` is a commit object in the workspace. When a SHA lease is set, it
also proves that the expected tip is an ancestor of `commit`. When the push
fails but `ls-remote` already shows `commit` on the branch, the delivery
counts as done (`replayed`), so a recovery re-reap is idempotent.

A governed finalize intent always carries the legacy `push: false`. A
backend that predates the `delivery` field pushes nothing, and reap
records `failed`.

A governed run gets none of these:

- tracker merges or the seeds bookkeeping commit;
- the seeded-path reset;
- auto-plan-run dispatch (`auto_plan_run_skipped`, reason `governed_delivery`);
- the auto-merge arm;
- a rescue-ref push (salvage is bundle-only, local and in-pod).

A pull request opens only when the commit was delivered, `openPr` is
`true`, operator auto-open is enabled, and `commitsAhead > 0`. Its body
describes `base..<commit>`, never a drifted workspace HEAD.

### 1.4 Evidence

Every governed reap records `runs.delivery_result`. It is shown to
operators as `deliveryResult`, and is redacted from the public projection,
like `deliveryAuthorization`.

```json
{
  "outcome": "delivered | withheld | failed",
  "reason": "no_authorization | cancelled | run_failed | never_started | spawn_failed | branch_mismatch",
  "commit": "<sha|null>", "branch": "<branch>", "tree": "<sha|null>",
  "headAtFinalize": "<sha|null>", "headMatchesCommit": false,
  "expectedRemoteSha": "<sha|null, when set>", "replayed": true, "error": "<on failed>",
  "at": "<ISO-8601>"
}
```

Reap also emits the same payload as one of three events:
`reap.delivery_delivered`, `reap.delivery_withheld`, or
`reap.delivery_failed`. On the public event stream, these events and the two
`delivery.authorization*` events keep only `outcome` and `reason`, to match
the run projection's redaction.

| Outcome | Run state |
|---|---|
| `withheld` | Unchanged. A succeeded run without an authorization stays `succeeded`. |
| `failed` | Turns `failed`, with `finalize_failed` or `push_rejected_policy`, and the workspace is bundled or kept. |

`headAtFinalize` compared with `commit` is the drift evidence: the agent may
commit after the review, and Warren still delivers only the reviewed
commit.

### 1.5 Capability discovery

The operator `GET /instance` body carries
`capabilities: { governedDelivery: boolean }`, read from the boot-resolved
runtime provider. It is the same capability flag dispatch enforces.

A controller must confirm `governedDelivery === true` before it dispatches a
governed run, and must treat a missing field as unsupported. Builds older than
this field do not emit it, and they would ignore `delivery` and push HEAD. The
version string alone is not proof. The public spectator projection omits
`capabilities`.

### 1.6 K8s

The in-pod intent carries `delivery` beside `push: false`. The pod runs the
same `finalizeGoverned` helper and reports `delivery` in its result. The
control plane validates that field. A governed pod gets
`WARREN_DELIVERY_MODE=governed`, so in-pod salvage never pushes a rescue
ref in any of its three windows.

## 2. Workspace hygiene

The claude-code adapter now writes its generated `settings.json` and the
forwarded credential only into the run's private HOME (`<home>/.claude/`).
The HOME is per run on Local and Docker (warren-c865) and is `$HOME` in the
K8s pod. Before this change the adapter also wrote
`.claude/.credentials.json` and `.claude/settings.local.json` into the
workspace, where a broad `git add -A` could commit a live credential.

- `AdapterPrepareContext.homePath` is required. A HOME at or inside the
  workspace makes `prepareWorkspace` throw before anything is written.
- `commitExcludes` adds exactly `.claude/.credentials.json`, never the
  `.claude/` prefix, which real repositories track. This is the second
  guard.
- `.sandbox-tmp/` (the TMPDIR) stays in the workspace. It holds no
  credential, and its own `*` `.gitignore` keeps it out of `git status`.

## 3. Limits

- K8s needs an agent image built from this version. An older image ignores
  `delivery` and fails closed for the push. It also ignores
  `WARREN_DELIVERY_MODE`, so its salvage can still push a rescue ref.
- The controller must authorize before the agent exits. After that,
  delivery is withheld and the work stays only in the workspace, which is
  destroyed on success as usual.
- Tests prove K8s through the wire, the in-pod collect and the salvage
  units, not through a live cluster.
