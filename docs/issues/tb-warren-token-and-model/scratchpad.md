# Decision Scratchpad - tb-warren-token-and-model

**Branch start:** 2026-12-04

## [1] Shared net-spawn helper for project clone and refresh

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; internal module, no public surface

**Blast Radius:** src/projects/clone.ts, refresh.ts, new net-spawn.ts

Moved trySpawn and formatStderr into src/projects/net-spawn.ts. The held secret rides beside the credential env as NetEnv.secrets, so every spawn that carries the credential env also scrubs its stderr and spawn error. A spawn error's raw cause is dropped when a credential rode the spawn, since cause would carry the secret.

**Triggered by:** Both files had identical trySpawn/formatStderr copies; the scrub had to land in both

**Alternatives considered:**
Scrub at each call site in both files; keep two trySpawn copies

## [2] Scrub the k8s governed push runner output

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/runtime/k8s/finalize-collect.ts

Inside interview Q2's finalize-collect site. The governed git runner adapter now scrubs stdout and stderr with the intent's token before finalizeGoverned sees them. A test covers stages, events and delivery evidence.

**Triggered by:** During implementation: the governed push in finalize-collect surfaces git output through finalizeGoverned (error, pushOutput), over the same token-bearing origin

**Alternatives considered:**
Scrub inside src/runtime/governed-finalize.ts (shared core has no credential to hold)

## [3] scrubSecretError helper and runs.ts comment trims for the size cap

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/observability/event-scrub.ts, src/runtime/local/finalize.ts, src/db/repos/runs.ts

Added scrubSecretError (a fresh Error from a scrubbed message, original dropped) so the local finalize change stays two lines. In runs.ts, setModel's body lives in runs-model.ts and two doc comments were shortened to keep the class at 500 lines; the CreateRunInput model doc now says the bridge overwrites model with the observed one.

**Triggered by:** check:size: local/finalize.ts and db/repos/runs.ts sit at the 500-line cap

**Alternatives considered:**
Raise the size budget (ratchet only goes down); split finalize.ts

