# Brief - tb-event-redaction

TrentBrown/warren#8, tracked in the TrentBrown/gatereeve#219 program (P1).
Light rigor, goal autonomy. One PR into `main`, unmerged.

## Goal

Provider and forge credentials never reach the `events` table. Today
`src/observability/event-scrub.ts` redacts credential shapes and this
instance's env secret values (including `CLAUDE_CODE_OAUTH_TOKEN`) only when
events are projected to public readers. The authenticated operator stream,
and everything that reads rows straight from the database (the telemetry
harvest in TrentBrown/gatereeve-telemetry#32, extensions, analytics), gets
the stored payload untouched, and every row is stored raw.

After the change:

1. `EventsRepo.append` scrubs every payload once, before the insert, so all
   current call sites (about 29) and any added later (for example the event
   types warren#13 may add) are covered without touching them.
2. The persisted scrub removes credentials only:
   - the projection's credential shapes (URL userinfo, `sk-ant-`, `gh*_`,
     JWTs and the rest of `SECRET_PATTERN`);
   - values under credential-named keys (`SECRET_FIELDS`, `x-api-key`);
   - this instance's own env secret values.

   It does not censor the runtime handles the public projection also hides
   (`sandboxId`, `sandboxRunId`, `bundlePath`, `salvagePath`). Those are not
   credentials, and the stored row stays the operator's full record.
3. The row returned by `append`, and so the broker's live publish and the
   `tool_calls` rollup derived from it, carry the scrubbed payload.
4. The required first check from gatereeve#219 is done and recorded in the
   PR: salvage, finalize and error classification do not depend on raw,
   unredacted event text, or the change keeps what they need.
5. Tests prove a credential in each form (shape, credential key, env value)
   never reaches a stored row on SQLite, and that the classifiers still
   produce the same results on scrubbed rows.

## Scope

In:

- `src/observability/event-scrub.ts`: a credential-only persistence scrub
  and its env-value pattern, sharing `SECRET_PATTERN` and the env rule with
  the projection.
- `src/db/repos/events.ts`: apply it in `append`, with an injectable env
  pattern for tests.
- Tests next to both files, and a classifier regression test over a
  scrubbed provider-error stream.
- The doc note in `src/server/handlers/runs/event-projection.ts` and
  `docs/` where the storage contract is described, if any.

Out:

- Rewriting rows already stored raw (a one-off backfill is a separate,
  data-mutating operator action; filed as a follow-up).
- Changing the public projection, its kind denylist or failure sanitizing.
- Other tables (`runs`, `tool_calls` beyond what it derives from the
  appended row).
- Detecting novel secrets that match no shape and are not held in env.

## Failure model

Handled: a credential in an event payload that matches a known shape, sits
under a credential-named key, or equals one of this control plane's env
secret values (at least 12 characters, name ending in a secret word).
Outside the model: a novel secret in none of those forms (the same residual
risk the projection documents), rows stored before the change, and secrets
held only in a pod's env and not the control plane's.

## Findings log

- 2026-12-05: Consumers of stored payloads audited. In-stream classification
  (terminal detect, usage, observed model, turn monitor, budget) runs on the
  in-memory event before `append`, so it is unaffected. Readers of stored
  rows key on `kind`, `stream`, `payload.type`, `stopReason`, `subtype`,
  usage numbers and fixed anchored messages (`bwrap: `, `spawn <bin> ENOENT`,
  the uid-drop prefix), none of which a credential shape or credential key
  touches. `classifyTerminalProviderError` already scrubs its own output, and
  the scrub is idempotent (`[redacted]` matches no shape), so it yields the
  same message on scrubbed input. Salvage and finalize write events but do
  not read payload text back; they read `hasKind` (kind only).
- 2026-12-05 (Answered by: agent): the persisted scrub skips the four
  runtime-handle keys the projection censors. Options: reuse `scrubSecrets`
  as is (also censors handles), or a credential-only variant. The handles are
  not credentials, the operator stream and analytics use them, and the public
  projection still censors them. Reversible.
- 2026-12-05 (Answered by: agent): for the env-value rule at persistence, a
  `*_URL`/`*_URI` env value is redacted only when it carries userinfo or a
  query string. Options: the projection's rule unchanged (redacts every long
  URL-named value, such as a public base URL, from stored rows), drop URL
  names entirely, or this middle rule. Credentials in URLs sit in userinfo or
  the query; a plain base URL is not a secret, and redacting it from stored
  rows loses operator data permanently. Reversible.
- 2026-12-05: The brief review (codex gpt-6.2-sol) failed it. F1: the
  `*_URL` env exception could store a credential sitting in a URL path, so it
  was dropped and storage uses the projection's env rule unchanged. F2:
  warren#8 is a security change, so the run was raised to full rigor.
  `interview.md`, `design.md`, `spec.md`, `plan.md` and `issues.md` now
  control; this brief is the light-run record. Further survey found the one
  stored-row dependency, the `delivery.authorized` record under the
  credential-named `authorization` key (interview Q4).
- 2026-12-05: Hosted CI on PR #17 showed the cost of the unchanged env rule
  in storage: `GITHUB_SERVER_URL=https://github.com` turned every stored
  `https://github.com/...` URL into `[redacted]/...`. Storage now skips env
  values that are a bare origin (`scheme://host[:port]`, no userinfo, path,
  query or fragment). Such a value carries no credential, so it is not one
  of the "env secret values" this brief protects: the secret-name rule
  selects it by its variable name only. A URL value with a path, query or
  userinfo, the form the brief review's F1 named, is still redacted.
  Interview Q9, design and spec Amendment 1.

