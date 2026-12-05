# Decisions - tb-warren-token-and-model



---

## Shared net-spawn helper for project clone and refresh

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; internal module, no public surface

**Blast Radius:** src/projects/clone.ts, refresh.ts, new net-spawn.ts

Moved trySpawn and formatStderr into src/projects/net-spawn.ts. The held secret rides beside the credential env as NetEnv.secrets, so every spawn that carries the credential env also scrubs its stderr and spawn error. A spawn error's raw cause is dropped when a credential rode the spawn, since cause would carry the secret.

**Triggered by:** Both files had identical trySpawn/formatStderr copies; the scrub had to land in both

**Alternatives considered:**
Scrub at each call site in both files; keep two trySpawn copies

**Promoted:** 2026-12-04.

---

## Scrub the k8s governed push runner output

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/runtime/k8s/finalize-collect.ts

Inside interview Q2's finalize-collect site. The governed git runner adapter now scrubs stdout and stderr with the intent's token before finalizeGoverned sees them. A test covers stages, events and delivery evidence.

**Triggered by:** During implementation: the governed push in finalize-collect surfaces git output through finalizeGoverned (error, pushOutput), over the same token-bearing origin

**Alternatives considered:**
Scrub inside src/runtime/governed-finalize.ts (shared core has no credential to hold)

**Promoted:** 2026-12-04.

---

## scrubSecretError helper and runs.ts comment trims for the size cap

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/observability/event-scrub.ts, src/runtime/local/finalize.ts, src/db/repos/runs.ts

Added scrubSecretError (a fresh Error from a scrubbed message, original dropped) so the local finalize change stays two lines. In runs.ts, setModel's body lives in runs-model.ts and two doc comments were shortened to keep the class at 500 lines; the CreateRunInput model doc now says the bridge overwrites model with the observed one.

**Triggered by:** check:size: local/finalize.ts and db/repos/runs.ts sit at the 500-line cap

**Alternatives considered:**
Raise the size budget (ratchet only goes down); split finalize.ts

**Promoted:** 2026-12-04.

---

## Scrubbing in-pod git runner, finalize-entrypoint print, clone-apply push

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/runtime/k8s/scrubbing-git.ts, finalize-collect.ts, salvage.ts, finalize-entrypoint.ts, src/runs/reap/clone-apply.ts

The in-pod finalize and salvage entry points now wrap the git runner once (scrubbingGit): every result's stdout/stderr is scrubbed and every rejection is rethrown scrubbed, with the intent's token held. This replaces the per-call scrub in the governed push adapter. finalize-entrypoint's top-level print scrubs with WARREN_GIT_TOKEN/GITHUB_TOKEN, like workspace-init. clone-apply's push failure is scrubbed with the minted secret. Each has a test. interview.md stays pinned; this widens coverage beyond the Q2 list without changing the spec.

**Triggered by:** Boundary review round 1: codex REV-1 (a rejecting k8s git runner bypassed the scrub and reached finalize-entrypoint's console.error and the salvage notes); claude RV-2 (clone-apply's credentialed push was missing from the interview Q2 survey)

**Alternatives considered:**
Per-call try/catch at each k8s site; leave clone-apply to warren#8

**Promoted:** 2026-12-04. PR: 12.

---

## CI plan and bound evidence for R8, R10, R11

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** Verification configuration only

Local Verification now adds bun run test:pg (the ci-postgres suite, which hosted CI runs in a separate workflow that a single ci Verification run cannot name) and three evidence checks: npm publish date of 2.1.329, the three issue comments carrying the PR URL and current head SHA, and gh pr view state. ciRequiredChecks becomes ci + docker-build. The evidence checks and test:pg are re-run in the final ci Verification.

**Triggered by:** Boundary review round 1: both reviewers (CI plan omitted docker-build and the Postgres suite; R8/R10/R11 had no bound evidence)

**Alternatives considered:**
Claim them in prose; waive

**Promoted:** 2026-12-04. PR: 12.
