# Design - tb-event-redaction

**Status:** draft

## Problem

`src/observability/event-scrub.ts` redacts credentials only when the public
projection serves an event to a spectator. Every `events` row is stored raw.
The authenticated operator stream gets the stored row by reference
(`projectEvent` returns it untouched), and anything that reads rows directly
(analytics, extensions over the operator API, the planned telemetry harvest
in TrentBrown/gatereeve-telemetry#32) sees the credentials an agent
transcript or a failure message carried: an Anthropic subscription token, a
forge token as URL userinfo, an `authorization` header value.

## Intent

- No credential in a known shape, under a credential-named key, or equal to
  this instance's env secret value reaches a stored event row (interview Q2,
  Q3).
- Every writer is covered without touching it, including kinds added later
  (Q1).
- Stored-row readers keep working: no classifier depends on raw text, and
  non-secret audit records survive (Q4).
- Live and replayed views agree (Q6); the public projection is unchanged (Q7).

## Chosen shape

- `src/observability/event-scrub.ts`:
  - Split the censored-key set: `CREDENTIAL_FIELD_SET` (`SECRET_FIELDS` plus
    `x-api-key`) and the projection's `SECRET_FIELD_SET` (credentials plus
    the four runtime handles).
  - One private walker, `scrubWalk(value, envPattern, censoredKeys,
    keptUnderCredentialKey)`. `scrubSecrets` (projection) calls it with
    `SECRET_FIELD_SET` and nothing kept, which is today's behavior.
  - New export `scrubPersistedPayload(value, envPattern)` calls it with
    `CREDENTIAL_FIELD_SET` and one exception: under `authorization`, a plain
    object keeps exactly the `RunDeliveryAuthorization` fields (`commit`,
    `branch`, `openPr`, `expectedRemoteSha`, `authorizedAt`) when they hold
    scalars, strings still pattern-scrubbed. Every other field there, and
    every other credential-named value, is censored (Q4). The field list is
    declared `satisfies Record<keyof RunDeliveryAuthorization, true>`.
- `src/db/repos/events.ts`: `EventsRepo` takes an optional
  `{ envSecretPattern?: RegExp | null }` (Q8). `append` stores
  `scrubPersistedPayload(sanitizeNulBytes(payload), pattern)`, where the
  pattern defaults to `instanceEnvSecretPattern()` (Q3), and returns the
  inserted, scrubbed row (Q6).
- `src/server/handlers/runs/event-projection.ts`: doc comment only (Q7).
- Tests: scrubber unit tests, repository tests that read the stored row
  back, a stored-row classification test comparing each classifier on stored
  and raw events, and updates to the two tests that pinned "the operator
  stream is unscrubbed".
- `CHANGELOG.md`: an Unreleased "Fixed" entry.

## Alternatives considered

- Scrub at each call site: misses future writers (Q1).
- Reuse `scrubSecrets` as is: censors operator handles and the
  `delivery.authorized` record (Q2, Q4).
- Narrower env rule for `*_URL` names: can store a credential in a URL path
  (Q3, brief review F1).
- Rewrite historical rows: a separate data-mutating action (Q5).

## Constraints

- No migration, wire-type, HTTP-route or CLI change. The NDJSON envelope
  shape is unchanged; only payload content differs for credentials.
- Layer rules: `src/db/` may import `src/observability/`, and
  `src/observability/` may import the `src/core/` kernel (a type only).
- File-size budget (at most 500 lines per file) and Biome complexity
  ceiling 15.
- Hot path: `append` runs once per persisted event. The patterns are
  compiled once (module constant and memoized env pattern); the added cost is
  one more walk of the payload, the same walk the projection does per read.

## Open risks

- A novel secret matching no shape and not held in this instance's env is
  stored as is (the projection's documented residual risk).
- A secret placed in one of the five kept authorization fields (for example
  an opaque value as `branch`) in no known shape is stored as is. Those
  fields are validated by the delivery-authorization route and are not
  credential carriers.
- A long non-secret value of a secret-named env var (such as a base URL) is
  replaced in stored rows permanently (Q3).
- Rows stored before the change stay raw until a backfill (Q5).
- Secrets held only in a pod's env, not the control plane's, are caught only
  by shape or key.

## Changes

### Amendment 1 (2026-12-05): stored-row env rule skips bare origins

Trigger: hosted CI on PR #17 (interview Q9). Changes to the chosen shape:

- `event-scrub.ts` adds `buildPersistedEnvSecretPattern(env)`: the
  projection's `buildEnvSecretPattern` over the env minus values matching a
  bare origin (`^scheme://host[:port]/?$`), and a memoized
  `instancePersistedEnvSecretPattern()`.
- `EventsRepo` defaults to `instancePersistedEnvSecretPattern()` instead of
  `instanceEnvSecretPattern()`. The projection is unchanged.

Replaces the Q3 cost in Open risks ("a long non-secret value of a
secret-named env var is replaced in stored rows"): a bare-origin value is
now kept; a non-URL non-secret value of a secret-named var is still
replaced. This does not narrow credential coverage: the secret-name rule
picks values by variable name, and a bare origin has no userinfo, path or
query to hold a credential, so it is a public address, not a secret value.
Every credential-bearing URL form (userinfo, path, query) stays redacted,
and the projection is unchanged. The one form left is a hostname that is
itself a capability (a secret subdomain, such as a tunnel host). It is
listed as residual risk; none of the URL variables in `.env.example` is
one (`WARREN_DB_URL`, `WARREN_TEST_PG_URL`, `WARREN_BASE_URL`).

Scope addition (interview Q10): a Habit Hooks code-health configuration
(`.habit-hooks/`, `ruff.toml`) is committed with the ESLint and comment
sensors disabled, because `typescript-eslint` does not support Warren's
TypeScript 7.

