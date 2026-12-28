# Supervised coding sessions on UKS

This opt-in Warren controller gives one owner a private interactive Claude Code or Codex process per assignment. T3 Code submits the first prompt, shows lifecycle state, requests cancellation and reads the result. Continue the conversation and handle permissions in the attached provider terminal. This is a separate Warren command path. It does not dispatch through the Playpen HTTP daemon or write runs into its database. It keeps the [single-file review](review-worker.md) and synthetic relay unchanged. Neither their prior approval nor their Kubernetes grants cover this profile.

## Trust and rollout prerequisites

Start disabled. Without an enabled operator profile and positive limits there is no admission. Before deployment separately qualify each provider and confirm the account agreement covers this host, code, user, software distribution and intended simultaneous use. Use an unmodified official CLI with a private direct sign-in each time. Require included capacity and disable extra credits, overage and fallback billing. Login status identifies a route. Only the owner can verify eligibility and billing. Stop on account warnings, capacity limits, unexpected prompts or ambiguity. Block new starts for the provider by setting its limit to zero. Do not distribute login caches, retry failed assignments, rotate identities or use unattended user-account CI.

Read [Anthropic hosting rules](https://code.claude.com/docs/en/legal-and-compliance), [Codex authentication](https://learn.chatgpt.com/docs/auth) and [Codex automation restrictions](https://learn.chatgpt.com/docs/non-interactive-mode). Never treat a private worker as permission for automated public-repository CI.

Trust the controller, operator, cluster administrators, local Git configuration, images and reviewed project. Exclude untrusted forks. Use a single private controller root across projects on a local disk, one immutable operator profile and one deployment per owner. Restrict the controller account, storage, backups, operator terminal and kubeconfig. Separate the T3 process from cluster privileges and never expose the operator entrypoint as a model tool. Processes with arbitrary same-user filesystem access are inside this trust boundary. The ledger contains prompts and untrusted results. Protect it as source code. No session recording, exec-stream logging, swap, privileged access or workstation credential mounts.

1. Provision a dedicated namespace named `warren-supervised` under separate approval. Require restricted Pod security, strict supplemental groups, service account automount off, no mutation, no debug access and explicit quotas. Only the trusted operator may create, get, delete and exec these Pods. Constrain admission to the exact template, pinned digests and approved account. Keep node-level private pull access outside workloads. The profile supplies no registry credentials.
2. Enforce default-deny traffic outside the Pod. Permit only the pinned private proxy on TCP 3128. Independently verify proxy ownership, provider-specific HTTPS allowlists, TLS validation without interception, no content logging, no metadata, DNS or direct network bypass. The checks container shares Pod networking. Use trusted offline checks. Requalify changes before use.
3. Use a dedicated kubeconfig with pinned CA and server, no insecure transport or arbitrary credential plugins. Pin its SHA-256 and exact context. Retain the recovery configuration until every reservation is closed. Use trusted absolute executable search paths. Require a current kubectl supporting exec stdin EOF and raw DELETE with UID preconditions. The controller waits up to two minutes of readiness polling plus API latency, allows two minutes per transfer and applies a 600–28800 second Pod lifetime. Pending requests have no sign-in countdown.
4. Build from a clean private context containing only the [Dockerfile](../scripts/uks/agents/Dockerfile), worker.py, native.py, wire.py and verified standalone Linux binaries named claude and codex. Set build arguments CLAUDE_SHA256 and CODEX_SHA256 to their independently verified digests. Review redistribution permission, scan, sign and qualify the private digest. Use a distinct pinned checks image containing /bin/sleep, /bin/sh, mkdir, cp and a trusted absolute test executable with preinstalled dependencies. Its only project mount is read-only. It receives a disposable copy under /tmp/build after provider exit. Check CPU, memory and scratch space for both containers. Each requests and limits one CPU, 2 GiB of memory and 1 GiB ephemeral storage. The workspace and login use separate memory volumes.
5. Test both login/status/logout flows against approved native versions in a separate qualification. Verify Claude restricted file edits with command tools and MCP unavailable. For Codex verify strict configuration, the named :minimal read baseline, assigned workspace writes, denied provider home, no sandbox network or escalation. Test denial of outside writes and credential reads. Reject incompatible CLI versions. Confirm real account session closure and included usage after normal exit, loss of terminal and cancellation. Require two simultaneous independent Claude sessions before enabling that capacity, and separately qualify concurrency for each provider above one. These steps remain pending.

## Registration and use

Install a reviewed copy of [the scripts](../scripts/uks/agents) outside the editable project. Bind each T3 MCP registration to a fixed project key and trusted absolute project root with T3 MCP management. Use Python 3.11+ with arguments `-IB /opt/warren-agents/server.py STATE PROJECT REPO`. Supply an absolute private STATE directory shared by all registrations. The operator uses the same values. Protect that mapping and use the exact same capacity profile for every operator. Restarting the MCP process leaves reservations in SQLite.

Example disabled profile with placeholders. Keep it outside the repository and T3.

```json
{
  "enabled": false,
  "context": "verified-uks",
  "kubeconfig": "/private/operator/config",
  "sha256": "replace-with-verified-config-sha256",
  "proxy": "10.0.0.5",
  "image": "ghcr.io/owner/warren-agents@sha256:replace",
  "checks": "ghcr.io/owner/warren-checks@sha256:replace",
  "check": ["/usr/local/bin/run-offline-tests"],
  "limits": {"total": 0, "claude": 0, "codex": 0},
  "lifetime": 7200
}
```

- Call `warren_agent_start` with provider claude or codex, a full 40-character lowercase commit and a nonblank prompt up to 32768 UTF-8 bytes without NUL. The returned id is the job argument for status, cancel and result. Never put secrets in prompts. Pending means no Pod. Busy requests remain pending. No automatic retry.
- In a private unrecorded operator terminal run `python3 -IB /opt/warren-agents/operator_session.py attach STATE PROJECT REPO PROFILE JOB`. Independently inspect the committed tree and prompt before APPROVE. This sends the entire regular-file snapshot to UKS, including hidden files. Review for secrets. No working tree edits, Git history, submodules or dependency cache. Symlinks stay on the base branch and are omitted with notice. The wire accepts up to 12000 entries and 128 MiB total, 1024-byte printable paths with at most 64 components. Git and Codex config directories and environment files except .env.example are rejected. Use a SHA-1 Git repository.
- Sign in personally in that terminal. Check the account, prompt and billing before SEND. Continue using the interactive CLI. Ask for findings in WARREN-RESULT.md at the workspace root (reserved, optional, UTF-8 up to 64 KiB). Review changes before exiting. The operator can approve the fixed test command with TEST. Test output is private and its exit code accompanies the result. A nonzero exit means checks failed even if branch delivery succeeds.
- Wait for removal, independently check provider sessions and usage and sign out a matching leftover session. Confirm CLOSED only after verification. RELEASE permits branch creation and T3 retrieval. Use `warren_agent_status` and `warren_agent_result`. Review the local branch with git diff from the reported base. No changes yields a branch at the base. Otherwise the branch contains a single new commit. The controller preserves omitted links and rejects collisions, nonregular output and unsafe paths. Never run returned instructions automatically. No automatic checkout, push, PR or merge.

## Cancellation and recovery

Use `warren_agent_cancel` with the job. During active execution the supervisor checks cancellation while monitoring the private CLI and checks container. In-flight transfers and cluster calls are bounded. The operator must finish account checks. A crash, unknown creation outcome, changed UID, unavailable API, missing account confirmation or withheld release can retain the slot. Do not delete the ledger. Identify the original Pod by session name and recorded UID. Independently resolve missing create receipts and expired or replaced Pods. Never delete an unrelated replacement. Verify the operator process has ended. Run the same private command with reconcile in place of attach. It requires the same cluster profile, attempts UID-bound removal when possible, verifies absence, requires account closure confirmation and discards the unfinished result. Review preserved local branches separately if interruption occurred during publication.

## Offline evidence

Run `bun test scripts/uks/agents` and `bash scripts/uks/agents/smoke.sh` at the repository root. The smoke test uses disposable provider doubles, a private pseudoterminal and no network during execution. These tests do not authorize deployment or demonstrate real provider eligibility.
