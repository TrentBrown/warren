# Decision Scratchpad - spike/upcloud-k8s

**Feature start:** 2026-12-02

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

## [1] Commit identity: Trent's GitHub noreply address

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Fully reversible: change repo config; existing commits can be amended before merge if Trent prefers another identity.

**Blast Radius:** Every commit on spike/upcloud-k8s and the test repo seed commit

Set repo-local user.name 'Trent Brown' and user.email to Trent's GitHub noreply address (<id>+TrentBrown@users.noreply.github.com). Commits land on a public fork, so the noreply address keeps Trent's personal email (used in his other repos on this host) out of public history while still attributing the commits to his GitHub account.

**Triggered by:** git commit failed: no user.name/user.email configured on upcloud-1 for this repo

**Alternatives considered:**
Trent's personal email as used in his other local repos (exposes it publicly); a bot identity (misattributes Trent-authorized work)

## [2] Subscription-token wiring lives in pod-env.ts; pod-spec.ts stays at its size ceiling

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible: a later refactor can move more of resolveK8sPodConfig out of pod-spec.ts.

**Blast Radius:** src/runtime/k8s/pod-env.ts, pod-spec.ts (K8sPodConfig gains subscriptionTokenSecret)

Put the env constant, default key and resolveSubscriptionTokenSecret in pod-env.ts beside resolveProviderSecrets; pod-spec.ts only gains the config field, the resolver call and an import. Tightened one three-line comment to two lines so pod-spec.ts sits at exactly 515. check:size passes, but the file has zero headroom: the next PR that adds a line to pod-spec.ts must move code out first.

**Triggered by:** pod-spec.ts was at 512 of its 515-line grandfathered ceiling; the new field and resolver pushed it to 516

**Alternatives considered:**
Fold the token into providerSecrets under a non-provider key (type abuse); a new pod-oauth.ts module (still needs the same pod-spec.ts lines); raise the budget (forbidden by the ratchet)

## [3] Docker from Ubuntu packages (docker.io, docker-buildx)

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** sudo apt-get purge docker.io docker-buildx after the spike.

**Blast Radius:** upcloud-1 host packages

Installed docker.io 29.1.3 and docker-buildx 0.30.1 from the Ubuntu archive with sudo apt-get. trent was not added to the docker group; builds run through sudo. Tailscale kept working after the install.

**Triggered by:** D3 approved installing Docker Engine + buildx on upcloud-1; Docker's own apt repo may not carry Ubuntu 26.04 yet

**Alternatives considered:**
Docker CE apt repo; rootless Docker

## [4] AC1 wording: token redaction happens at event projection, not at persistence

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Wording-only amendment; reversible by a further amendment.

**Blast Radius:** spec.md AC1 (wording only); no code change

AC1 said the token value is 'redacted from persisted run events like other provider credentials'. The existing behaviour, shared by every provider credential, is redaction when events are projected to readers (sk-ant- shape plus the instance env literal for names ending in TOKEN). The spike does not change event storage. Amend AC1's wording to 'redacted when run events are projected, like other provider credentials' with a Changes entry; the R1 test covers both redaction paths.

**Triggered by:** While writing the AC1 redaction test, src/observability/event-scrub.ts showed run events are stored raw and scrubbed when projected (event-projection.ts) and in provider-error text before storing

**Alternatives considered:**
Add storage-time scrubbing for all events (out of scope, changes a shared path); leave the inaccurate wording

