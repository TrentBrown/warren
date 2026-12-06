# Interview - tb-event-redaction

**Feature start:** 2026-12-05
**Status:** concluded 2026-12-05

Goal run (autonomy `goal`) for TrentBrown/warren#8, tracked in
TrentBrown/gatereeve#219. It started light. The independent brief review
(codex gpt-6.2-sol, FAIL) found two problems, so the run was raised to full
rigor: the change is security and secret handling (F2), and the brief's
`*_URL` env exception narrowed protection (F1). The human was not asked.
Every entry below was answered by the agent from the grant, gatereeve#219,
warren#8 and the code. `brief.md` keeps the earlier light-run record.

Each entry: **Question** / **Answer** / **Answered by:** `human | agent` /
**Decision**. An `agent` entry also records **Options:** and **Reversibility:**.

## Q1. Where does the redaction run?

- **Question:** Scrub at each `events.append` call site, in a wrapper, or in
  the repository's `append` itself?
- **Answer:** In `EventsRepo.append`, before the insert. It is the one seam
  every writer passes through: 29 production call sites in `src/`
  (counting the bridge's `appendOrDrop`), the acceptance and UI-fixture
  seeders, and any kind that
  TrentBrown/warren#13 (questions inbox) adds. The repository already
  sanitizes NUL bytes there (warren-fb5e).
- **Answered by:** agent
- **Options:** (a) per call site; (b) a wrapper callers must use; (c) inside
  `append`.
- **Reversibility:** reversible; one call in one method.
- **Decision:** (c). The grant asks for the append or repository seam so new
  call sites are covered automatically, and (c) touches no call site, which
  keeps it easy to rebase over warren#13.

## Q2. Which rules apply at storage?

- **Question:** Reuse the projection's `scrubSecrets` as it is, or a
  credential-only variant?
- **Answer:** A credential-only variant, `scrubPersistedPayload`. It shares
  `SECRET_PATTERN` (credential shapes, including URL userinfo), the
  credential-named keys (`SECRET_FIELDS` plus `x-api-key`) and the env-value
  matcher with the projection. It does not censor the four runtime-handle
  keys the projection also hides (`sandboxId`, `sandboxRunId`, `bundlePath`,
  `salvagePath`). Those are not credentials, the operator stream and
  analytics read them, and the projection still hides them from spectators.
- **Answered by:** agent
- **Options:** (a) `scrubSecrets` unchanged; (b) credential-only variant.
- **Reversibility:** reversible; adding handle keys later is a set edit.
- **Decision:** (b). Warren#8 is about credentials; censoring handles in
  storage would destroy operator data for no security gain.

## Q3. Which env values are redacted at storage?

- **Question:** The projection redacts every env value whose name ends in a
  secret word, including `*_URL`/`*_URI`. Does storage use the same rule?
- **Answer:** Yes, unchanged: `instanceEnvSecretPattern()`. The brief first
  proposed redacting a URL-named value only when it had userinfo or a query
  string. The brief review (F1) showed a credential can also sit in a URL
  path, so that exception narrowed protection. The cost of the unchanged rule
  is that a long non-secret URL value (such as a base URL) is also replaced
  in stored rows.
- **Answered by:** agent
- **Options:** (a) projection rule unchanged; (b) URL names only with
  userinfo or a query string; (c) drop URL names.
- **Reversibility:** reversible for new rows; a stored row's redaction is
  permanent by design.
- **Decision:** (a). It fails safe; (b) and (c) can store a credential the
  projection would have hidden.

## Q4. Do salvage, finalize or error classification need raw text?

- **Question:** The required first check from gatereeve#219: does any
  consumer depend on raw, unredacted stored event text?
- **Answer:** No consumer needs a credential, and one needed a rule change.
  Survey of every `EventsRepo` read (2026-12-05):
  - In-stream classification (terminal detect, usage, observed model, turn
    monitor, budget cap) reads the in-memory event in the bridge, before
    `append`. Unaffected.
  - Reap failure inference (`src/runs/reap/state.ts`) keys on `kind`,
    `stream` and anchored lines (`bwrap: `, `sandbox-exec: `,
    `Executable not found in $PATH`, `spawn <bin> ENOENT`, the uid-drop
    prefix). A credential shape inside the line is replaced; the anchors
    stay.
  - The provider-error classifier (`src/runs/reap/provider-error.ts`) keys on
    `stopReason` and `errorMessage` presence, parses the HTTP status and the
    upstream JSON body, and already scrubs its own output. The scrub is
    idempotent (`[redacted]` matches no shape), so it yields the same signal.
  - Provider retry (`src/runs/retry/provider-retry.ts`) reads the stored,
    already scrubbed `reap.provider_error` payload. Unaffected.
  - Finalize recovery (`src/runs/finalize-recovery.ts`) runs the terminal
    detector over the stored tail: `type`, `is_error`, `stopReason`,
    `errorMessage` presence. Unaffected.
  - Salvage and finalize write events and read only `hasKind` (kind only).
  - Usage hydration, the tool-calls backfill, analytics and alert history
    read numbers, names, kinds and timestamps. Usage keys (`input_tokens`
    and so on) are not credential-named.
  - **The one dependency:** `delivery.authorized` stores
    `{ authorization: { commit, branch, openPr, expectedRemoteSha,
    authorizedAt }, replaces }` (docs/design/governed-delivery.md 1.2), and
    `authorization` is a credential-named key. Censoring by key alone would
    wipe that audit record. Code reads the authorization from the run row,
    not the event, but the event is the documented audit trail.
- **Answered by:** agent
- **Options:** for `delivery.authorized`: (a) exempt `authorization` from
  storage key censoring; (b) walk any plain object under a credential-named
  key and censor only scalars and arrays there; (c) exempt the event kind;
  (d) an allowlist: under `authorization`, a plain object keeps exactly the
  `RunDeliveryAuthorization` fields when they hold scalars, and every other
  field and every other credential-named value is censored.
- **Reversibility:** reversible.
- **Decision:** (d). The design review (F1, codex gpt-6.2-sol) rejected (b):
  an opaque credential nested under a credential-named object, such as
  `{ authorization: { credentials: "<opaque>" } }`, would be stored. (d)
  fails safe: unknown fields are censored. (a) would store
  `{ authorization: "Bearer <opaque>" }` raw, and (c) needs kind knowledge
  in the generic seam. The kept field list is tied to the wire type by a
  `satisfies` check, so it cannot drift from the record.

## Q5. What about rows stored before the change?

- **Question:** Rewrite historical rows in a migration?
- **Answer:** No. A bulk rewrite of stored payloads is a data-mutating
  operator action that needs its own decision and rollback plan. The public
  projection still scrubs historical rows. The authenticated operator stream
  and direct readers still see them raw until a backfill runs. That matters
  to the telemetry harvest (gatereeve-telemetry#32): harvest only runs
  recorded after this change is deployed, or run a backfill first. Filed as
  a follow-up.
- **Answered by:** agent
- **Options:** (a) migration that rewrites rows; (b) a one-off backfill
  script; (c) leave history and file a follow-up.
- **Reversibility:** reversible; (a) or (b) can follow.
- **Decision:** (c), with the follow-up and the harvest caveat on the PR and
  gatereeve#219.

## Q6. What do live subscribers and the tool-calls rollup see?

- **Question:** Callers publish the row `append` returns to the broker, and
  the bridge folds it into `tool_calls`. Raw or scrubbed?
- **Answer:** Scrubbed. `append` returns the inserted row, so the broker,
  the lifecycle bus and the rollup all carry the scrubbed payload, the same
  as a later replay from the table.
- **Answered by:** agent
- **Options:** return the scrubbed row; return the caller's raw payload.
- **Reversibility:** reversible.
- **Decision:** scrubbed: live and replayed views must agree.

## Q7. Does the public projection change?

- **Question:** With storage scrubbed, drop the projection's scrub?
- **Answer:** No. It still hides runtime handles, sanitizes failure and
  delivery kinds, drops internal kinds, and scrubs rows stored before this
  change. Only its doc comment changes.
- **Answered by:** agent
- **Options:** keep; remove the redundant scrub.
- **Reversibility:** reversible.
- **Decision:** keep.

## Q8. How are the env patterns injected in tests?

- **Question:** `instanceEnvSecretPattern()` reads `process.env` once. How do
  repository tests pin env-secret behavior?
- **Answer:** `EventsRepo` takes an optional `{ envSecretPattern }`. Absent
  means the instance pattern (production, `createRepos`); `null` or a built
  pattern is for tests. The provider-error classifier already uses this
  shape (`options.envPattern`).
- **Answered by:** agent
- **Options:** constructor option; mutate `process.env` in tests.
- **Reversibility:** reversible.
- **Decision:** constructor option.

## Q9. Which env values does storage redact? (amends Q3)

- **Question:** Hosted CI on PR #17 failed `run.push-rejected.test.ts`. On
  GitHub Actions, `GITHUB_SERVER_URL=https://github.com` is a secret-named
  env value of at least 12 characters, so storage rewrote the operator's
  secret-scanning unblock URL to `[redacted]/o/r/security/...`. On a control
  plane, a forge or API base URL would do the same to every PR and API URL in
  stored events, permanently. Does Q3's unchanged rule stand?
- **Answer:** No. Storage uses the projection's env rule minus values that
  are a bare origin (`scheme://host[:port]` with an optional trailing slash:
  no userinfo, path, query or fragment). A bare origin has nowhere to carry
  a credential, so this answers brief-review F1: a URL value with a path,
  query or userinfo, the forms F1 named, is still redacted. The public
  projection keeps the broader rule; it runs per read and loses nothing.
- **Answered by:** agent
- **Options:** (a) keep Q3's rule (destroys host URLs in stored rows);
  (b) drop URL-named values entirely (brief-review F1 rejected it);
  (c) skip bare-origin values only; (d) an allowlist of public hosts.
- **Reversibility:** reversible for new rows.
- **Decision:** (c). (d) is instance-specific and incomplete. The residual
  risk is a credential encoded as the host itself (a secret subdomain), which
  design.md now lists.

## Q10. How is the code-health gate satisfied?

- **Question:** The run's default-on `code-health/1` gate was UNAVAILABLE:
  Warren had no `.habit-hooks/config.toml`. Opt the run out, or set code
  health up in this PR?
- **Answer:** Set it up in this PR (Trent, through the park question on
  2026-12-05: "Set up Habit Hooks"). `gatereeve code-health init --preset
  moderate` writes `.habit-hooks/`, `ruff.toml` and `eslint.config.mjs`.
  The preset's ESLint sensor needs `typescript-eslint`, which supports
  TypeScript `<6.1`; Warren runs TypeScript 7.0.2, so that sensor cannot
  run. The ESLint sensor and the `comment` sensor (which needs `ts-morph`,
  unused elsewhere) are disabled with a comment saying why, and
  `eslint.config.mjs` is not kept. No dependency is added. Knip, Ruff,
  deptry and the generic sensors run; Biome already enforces complexity
  and size. On this change the wrapper reports PASS (0 new findings).
- **Answered by:** human (setup); agent (the two disabled sensors)
- **Options:** (a) the preset as is, plus `typescript-eslint` with an
  aliased TypeScript 5 for ESLint; (b) the preset minus the ESLint and
  comment sensors; (c) opt the run out.
- **Reversibility:** reversible; config files only.
- **Decision:** (b). (a) adds a second TypeScript toolchain to the repo for
  one sensor. The config still needs Trent's `approve-code-health-config`.

