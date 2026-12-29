# Qualifying a disposable Codex executor

The [qualification command](../scripts/uks/agents/qualification/qualify.py) drives a single deterministic task through the [Warren controller](uks-codex-controller.md). It uses the Codex 0.177.1 app-server and a separate codex-exec-server executable and a loopback scripted Responses fixture. It does not contact a model, use a provider account or change T3. Never expose this command as a model tool. The fixture is the only approved workload here.

## What is tested

The host creates a synthetic Git repository, reserves one ledger slot and attaches the direct client. A fresh Bubblewrap namespace contains the app, a blank home, no network route off loopback and no checkout. Local Codex environments are disabled. The host pins the worker UID and /work/A on thread and turn creation. A single private socket links the app to a bounded exec stream. The random per-run capability goes to the app through stdin. The worker receives the digest. The fixed script uses external sandbox mode and preapproved tools inside the isolated worker. This would be inappropriate for arbitrary prompts or repositories.

The script correlates four call IDs with actual tool responses. It checks the initial page in a shell, patches the button through apply_patch, checks the file hash and requests a Playwright check of the response from a worker-loopback HTTP server. Shell results require the worker identity marker. The browser checks the label, clicks the button and verifies the resulting text. The verifier independently reads the complete file map, checks modes and bytes, reruns the hash and browser checks and requires unchanged bytes. The response binds the Pod UID and a fresh per-check challenge to the checked snapshot. The host computes the tree independently. The release decision checks the original checkout, branch and pinned commit again before creating a result ref. After verified cleanup, the synthetic release flag supplies only the fixture's CLOSED and RELEASE decisions. Warren verifies the isolated result branch against the checked tree and the original commit. The command never pushes.

## Local rehearsal

Use a trusted installed Warren tree with frozen dependencies, Git, Bun, Linux Bubblewrap, libseccomp.so.2, Node with playwright-core, Python 3.11+, the Linux Codex CLI and the official standalone Linux x64 musl codex-exec-server 0.177.1 release and a Chromium headless shell allowed to use its sandbox. Keep the operator state directory outside editable projects, mode 0700, on a private local filesystem with working flock and SQLite. Use the same ledger root for every assignment on that controller. Keep trusted PATH entries and a clean environment. Do not pass a Codex npm wrapper as the binary.

```sh
bun test scripts/uks/agents/
python3 -IB scripts/uks/agents/qualification/package_check.py "$EXECUTOR_BINARY"
python3 -IB scripts/uks/agents/qualification/browser_package_check.py "$HEADLESS_SHELL"
python3 -IB scripts/uks/agents/qualification/qualify.py \
  --state "$PRIVATE_STATE" --codex "$CODEX_BINARY" \
  --local-executor "$EXECUTOR_BINARY" --local-browser "$HEADLESS_SHELL" --confirm-synthetic-release
```

The offline package check stages the Dockerfile's exact COPY list, runs its dependency checks as UID and GID 1000 in a disposable namespace and exercises the stop and wait entry points. It uses local binaries. The real base image, build, signature and pull still need qualification.

The local worker uses private PID, mount and network namespaces and temporary workspace storage shared only with its verifier. Only this local rehearsal starts Chromium on the controller. UKS uses a separate browser Pod and rejects local browser or executor arguments. The worker fetches its own fixed page over loopback HTTP. A length-bounded record on the existing exec stream carries the exact expected response body and worker identity. The independent check also requires a fresh challenge. Playwright fulfills a single main-frame GET from those bytes. This tests the returned DOM and interaction. It does not test network reachability from the browser, application assets or arbitrary sites.

The observer starts with a disposable home, a fixed environment and no inherited operator sockets. A Linux seccomp filter blocks socket creation, datagram and raw socket pairs, connect, bind, listen and io_uring setup for the observer and descendants. Local stream pairs and pipes support browser control. The system starts browsers only while the assignment is reserved. Chromium retains its own sandbox. The page cannot select a destination. Service workers, WebSockets and additional routes are denied. A subreaper accounts for detached children. A failed check blocks publication and uncertain shutdown keeps the reservation. Reconcile both Pods and any outstanding controller processes before reuse.

The callable host accepts only an explicit local target or the paired UKS target. One private Codex execution channel carries model tools to the executor. During the turn and again at verification, a separate fixed Pod command accepts a fresh 32-byte challenge followed by the exact test page. Only the matching challenge, browser UID and success marker are accepted. No model capability or arbitrary command is forwarded to the browser. The controller checks cancellation before each Pod submission, including after network policy lookup. A fresh assignment can release its slot without a Pod UID only when the same in-memory driver fences creation before either API submission. A lost create reply, process restart or other uncertain submission still requires operator reconciliation.

The two offline package checks stage each recipe and exercise its entry point as UID 1000. They use installed dependencies. The browser packaging check does not establish that a particular node runtime supports Chromium sandboxing.

## UKS operator prerequisites

Use a dedicated, pre-provisioned private test environment. Prior review-worker access does not cover either image or this namespace. Obtain owner authorization before provisioning or publishing. Each Pod requests one CPU and 2 GiB. One assignment needs both Pods. This qualifies a single button test with scripted responses. It does not run a project build, an integration suite or GateReeve's reviewers.

- Build the [executor image](../scripts/uks/agents/qualification/Dockerfile) with a digest-pinned QUALIFIED_BASE, exercise.py, worker.py, page.py and the parent directory's wire.py. Include /usr/bin/python3 (3.11+), Bash, coreutils, grep and codex-exec-server on PATH. The executable is pinned by hash and version at build and startup. Use the [0.177.1 release](https://github.com/openai/codex/releases/tag/rust-v0.177.1) asset codex-exec-server-x86_64-unknown-linux-musl.tar.gz. Keep the full CLI and model sign-in out of this image.
- Build the [browser image](../scripts/uks/agents/qualification/Dockerfile.browser) from a separate clean context with browser_worker.py, browser.py, observer.py, exercise.py, probe.cjs and wire.py. Set QUALIFIED_BROWSER_BASE to a distinct approved digest with Python, libseccomp, Node on PATH, playwright-core under /opt/node_modules and CHROME_BIN pointing to a trusted absolute headless shell path. No repository, shared volume, model access or application URL goes to the browser. The controller sends only a fresh challenge and the fixed validated page over exec. It verifies the challenge, browser UID and successful exit for each observation.
- Confirm that Chromium can start with its sandbox under the intended runtime and restricted Pod profile. Docker with the default sandbox policy failed locally. Isolated Linux service evidence cannot qualify a UKS runtime. Stop on failure. Do not disable sandboxing, grant capabilities or fall back to a controller browser.
- Scan, approve, sign and verify each private image against its immutable digest. Verify redistribution rights and provenance. Keep pull authorization outside the Pods. No signing, package grants or cluster setup are performed here.

Reject any node assignment in the Pod creation response. Pin the first scheduler binding and executor container ID across all later reads. Require a consistent Completed termination reason and zero exit code and signal for delivery. After the UID-bound delete only, accept the Kubernetes deletion generation increment when accompanied by a deletion timestamp and grace period. All other pod checks still apply. Require a dedicated warren-qualification namespace with restricted admission for both approved images with the exact [manifest](../scripts/uks/agents/qualification/qualification_profile.py), a quota for exactly one executor and one browser, no other actors or workloads, no exec logging or mutation, strict supplemental groups and Pod generation reporting. Require trusted node and cluster operators and effective deny-all ingress and egress for the entire lifetime. Verify CNI enforcement independently before running. Prevent policy changes and additional grants at admission. The driver samples the namespace policy list at admission and identity checks, requiring one deny-all policy selecting every Pod. This cannot prove continuous enforcement or exclude external cluster policy. Refuse if uncertain. No direct provider egress is needed.

### Browser policy and placement

The [browser profile](../scripts/uks/agents/qualification/browser-seccomp.json) is a candidate for Linux amd64 with containerd 2.4.2, kernel 6.12 and all capabilities dropped. It overrides seccomp on the single browser container only. The executor and both Pod defaults stay on RuntimeDefault. Local Chromium rehearsal cannot qualify a node.

Before enabling the browser profile, require all of the following.

- Verify the exact file under the kubelet seccomp root at `warren/browser-175a01f5900a2d6d0b03c79fb7fa898906773e5dfba9adac6a7014d2261024cf.json` on each eligible node. The filename embeds the SHA-256 of the file. Require root control of the file and its path, runtime compatibility, working nested user namespaces and an active Chromium sandbox. Recheck after any host or image change.
- Verify the Node authorizer, NodeRestriction and exclusive administrator control of the node label `warren.io.node-restriction.kubernetes.io/browser-seccomp`. Its value is `sha256-c5nad5mqbiww2cydy6p3p6ujredhops57ou23ldkoaknejqqethq` (full digest in lowercase unpadded base32). Require trusted scheduling. Remove eligibility before any drift or replacement and keep unverified nodes ineligible. A selector alone cannot prove the contents of a node file.
- Verify admission restricts this profile to the signed browser digest and exact browser configuration in the dedicated namespace. Reject any other use across the cluster, including init and ephemeral containers, direct node placement and changes to the executor. Restricted Pod Security alone allows Localhost profiles. If the managed service cannot enforce these conditions, leave qualification disabled.

For the browser only, add top-level `browser_seccomp_sha256` with the full lowercase hex digest to the private JSON example below. Add `protected_browser_nodes` and `browser_only_admission` to its `verified` object. Set them to true only after checking the corresponding conditions. The controller verifies its own pinned copy, records the digest in the browser receipt and rejects changed admission responses. It has no node administration access. Keep the executor profile in its original shape.

#### Policy provenance

Copyright The containerd Authors. [Apache License 2.0](../scripts/uks/agents/qualification/LICENSE.containerd). Warren modified the [containerd default](https://github.com/containerd/containerd/blob/v2.4.2/contrib/seccomp/seccomp_default.go) for the browser. The source SHA-256 is `ccc163297bf240ab31a3fa3014067f7ab8dda68a87b8cbb4d6ce5f6752f0d5d4`. The baseline uses the amd64 zero-capability rendering for kernels at least 4.8. Starting with the 2.2.2 rendering, replace the direct socket rule with the 2.4.2 domain comparisons (below 38, equal to 39 or equal to 41 through 45). The [regression test](../scripts/uks/agents/qualification/test_browser_policy.py) pins this baseline and the five appended rules. Format the JSON with the repository formatter before hashing.

The additions allow clone with exactly 0x10000011, 0x70000011 or 0x20000011, unshare with exactly 0x10000000 and chroot. Seccomp cannot limit chroot by pathname or identify the caller as Chromium. These permissions apply to every process in that container. Keep mutable work, credentials and arbitrary input out of it. Never apply this policy to the executor or change the host default.

### Operator profiles

Use a dedicated operator with narrowly scoped Pod create/get/delete and exec and NetworkPolicy list access. Supply an absolute operator-owned private JSON kubeconfig with one context, cluster and user, pinned HTTPS server and embedded CA, inline client certificate and key or a token, and no plugins. Protect its entire path from replacement. Keep the profile and credentials outside repositories. Prepare two private profiles with the same kubeconfig digest and context, one for each role. Verify each image independently and set the following fields only after verification. Protect both paths against substitution. The default example prevents execution.

```json
{
  "enabled": false,
  "context": "verified-uks",
  "kubeconfig": "/private/operator/config.json",
  "sha256": "replace-with-kubeconfig-digest",
  "image": "ghcr.io/owner/qualified-worker@sha256:replace",
  "verified": {
    "signed_private_image": false,
    "node_pull_verified": false,
    "restricted_admission": false,
    "continuous_cni_isolation": false
  }
}
```

Run on a trusted controller with kubectl supporting stdin EOF and UID-preconditioned raw deletion.

```sh
python3 -IB scripts/uks/agents/qualification/qualify.py \
  --state "$PRIVATE_STATE" --codex "$CODEX_BINARY" \
  --uks-profile "$PRIVATE_PROFILE" --browser-profile "$BROWSER_PROFILE" --confirm-synthetic-release
```

## Evidence and failure handling

Retain the mode, assignment, UID, four ordered call IDs, check exit, Git base, result commit, tree and ordered events. Check the tree with git rev-parse on the printed branch in the disposable fixture. Require checked, removed and delivered in order, an unchanged main checkout and independent confirmation that both Pods and their processes are gone. For UKS also retain signed digest, admission, pull and continuous isolation evidence in private operator records. Never retain kubeconfig contents, capabilities, raw traffic, browser data or account material.

The controller records the executor UID before checking admission. It writes the browser name to the private assignment.browser-intent.json file before requesting creation and the returned UID to assignment.browser-created.json before checking browser admission. Replace assignment with the printed assignment ID. Use both records for recovery. An incomplete admission requires operator recovery. A failed Pod or nonzero terminal exit prevents delivery even after removal. Successful UKS output includes both images, identities and profile attestations. Keep independent evidence for both roles.

Each Pod has a 600-second active deadline. An interrupted turn cannot resume. The host attempts teardown and retains uncertain reservations. On failure stop new launches, keep the private state and inspect the assignment with the history command in the controller guide using project qualification and the printed fixture directory. Compare each original UID with trusted cluster and audit evidence. If identity, termination or absence is uncertain, keep the slot reserved. Never delete by name or assume a missing Pod proves process termination. Have the operator resolve incomplete creation or deletion and account checks before clearing a reservation through the controller reconciliation contract. Never retry an uncertain write or publish a stranded branch. Inspect private temporary data after a host crash. A new attempt is a new assignment. The synthetic run grants no authority for live accounts, concurrent use or a general-purpose service.
