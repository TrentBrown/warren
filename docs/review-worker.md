# Review selected code on a Warren relay worker

An operator can ask one question about selected files at a specific Git revision and
receive the answer through a private stream. Warren on the existing host owns the
run, admission, observation and cleanup. A dedicated init container runs the native
Claude Code CLI. The owner signs in directly. The coordinator can send the question
and receive the answer without typing into that terminal.

**Offline qualification only.** The installed exercise launcher does not install
this image or submit these packets. No T3 plugin wiring, live qualification,
unattended sign-in, edits, pushes to the source repository or automatic retries
are included. Keep dispatch closed pending separate review and approval.

## Authentication decision

Public documentation checked on 2026-12-28. This is an engineering recommendation.
Only the account owner can verify contract coverage, actual consumption and billing.

- **Start with native Claude Code and a single owner.** Anthropic documents
  [print mode](https://code.claude.com/docs/en/headless) and says
  [plan sign-in uses subscription limits for print mode](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan).
  API keys can take precedence in [noninteractive authentication](https://code.claude.com/docs/en/authentication).
  Run the published binary unchanged in a fresh home. Keep the login terminal
  private. The worker supplies a minimal environment and checks native
  [authentication status](https://code.claude.com/docs/en/cli-reference) before
  accepting the task and again before printing. Require a signed-in claude.ai
  subscription with a recognized plan, first-party provider and no API key
  source. Qualify the exact version and returned fields independently. Unknown
  status stops the attempt.
- **Keep automated credential provisioning separate.** Anthropic describes
  a long-lived token for owner-run scripts. Its
  [hosting and credential rules](https://code.claude.com/docs/en/legal-and-compliance)
  restrict third parties from handling Claude.ai sessions. Do not have Warren,
  T3, a shared vault or a relay collect or forward a login, token, home or
  browser link. The infrastructure vaults stay outside the model session.
  A personally managed unattended arrangement would need independent
  confirmation of rights, isolation, revocation and included-only billing.
- **Codex is a follow-up.** OpenAI documents
  [non-interactive execution](https://learn.chatgpt.com/docs/non-interactive-mode)
  and [workspace controls for enterprise automation](https://learn.chatgpt.com/docs/auth).
  We have no evidence of this account's enterprise eligibility. Codex also
  needs [its own worker integration](codex-feasibility.md). Running the
  coordinator in Codex does not provision a Codex worker.
- Check the provider's usage records for previous disputed billing labels before
  authorizing a new task. A CLI banner or successful sign-in cannot prove the
  charge. Confirm the exact hosting and automation terms, owner, plan and
  remaining capacity. Disable [usage credits](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans)
  and every other paid fallback for the whole run. Verify again afterwards.
  Stop on ambiguity, unexpected routing, an account switch or a payment prompt.
  There is no runtime spending guarantee from an operator flag.

## Prepare offline

Use Linux and Python 3.12 or newer. From the root of a trusted local SHA-1
Git repository, point CLIENT at the reviewed copy of
[client.py](../scripts/uks/review/client.py) outside the submitted source.
Use a new Warren run ID and full 40-character lowercase commit hash. PRIVATE
is a fresh owner-only directory on protected temporary storage. Place the
question there without shell history or tracing. Keep output out of logs.

```sh
umask 077
python3 -IB "$CLIENT" prepare "$RUN" "$COMMIT" README.md src/core/ids.ts \
  < "$PRIVATE/question" > "$PRIVATE/packet" 2> "$PRIVATE/pin"
```

Require exit zero. Review the exact private contents, ownership and disclosure
to the provider. Verify the SHA-256 of the complete packet including its final
newline against the pin. Approve that digest separately. Permit only sanitized
material. Nothing detects secrets in the selected files or question. The
version 1 JSON packet is limited to 49152 bytes including up to 4096 bytes
of question and 1–12 literal UTF-8 files. Each relative path allows up to
240 ASCII letters, digits, dots, underscores, hyphens and directory separators.
Symlinks, traversal, wildcard syntax, NUL and control bytes other than tab,
CR and LF are refused. No worktree edits, project hooks, repository checkout
on the worker or Git credentials travel with the packet.

## Before a separately authorized rollout

1. Independently verify the unmodified native binary, its provenance, version,
   flags and licensing. Build the [image](../scripts/uks/review/Dockerfile)
   in a clean isolated context with only the Dockerfile, review.py, provider.py, packet.py
   and verified Linux amd64 claude executable. Pin the base and CLAUDE_SHA256.
   Verify the final image contains no saved state, keys, managed overrides,
   plugins or other provider configuration. Sign and privately qualify it,
   including pulls on each eligible node. The existing registry approval
   does not extend to a new package.
2. Follow the [private worker procedure](relay-worker.md) with its synthetic
   base and separate fixture storage. Add the following fields to the worker
   contract, replacing the examples. Omit the interactive field. Use a
   distinct sibling image, the approved packet pin and the verified proxy
   address. The fixture base is independent of the source commit.

```json
{
  "pullSecret": "worker-pull-a",
  "review": {
    "image": "ghcr.io/example/warren-review@sha256:4444444444444444444444444444444444444444444444444444444444444444",
    "proxyIp": "10.0.0.10",
    "packetSha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  }
}
```

3. Apply the [dedicated proxy qualifications](interactive-egress.md) to this
   stage. Require a single eligible proxy in the dedicated namespace, stable
   UID and IP, controlled labels, default denial and verified upstream and
   callback restrictions for the entire Pod. Stop on drift or additional peers.
   Dry-run admission for the exact template and rejection of mutations.
   Require strict supplemental groups, non-root read-only execution, private
   memory storage, no shared process namespace and support for process
   descriptors. Keep the relay and server free of exec permission.
4. Obtain fresh deployment and single-job authority. Use the existing locked
   relay sequence, dispatch exactly once via Warren and relock immediately.
   Independently confirm the original Warren run, cluster, server CA, context,
   namespace, Pod name and UID, running review init, start time, immutable
   image, command, digest and isolation before both connections. Use a
   separate short-lived operator identity restricted to that Pod. Protect the
   trusted client, PATH and dedicated kubeconfig. No other exec clients,
   admission changes, command recording, debug output or exec body logs.
   Kubernetes exec grants broad control of the selected Pod. Never give that
   credential to an agent. The handshake relies on a trusted cluster and image.

## Private operations after approval

In the owner's private terminal use the independently verified values. POD
is the Warren Pod name. PIN is the approved lowercase packet SHA-256.

```sh
kubectl --kubeconfig "$CONFIG" --context "$CONTEXT" -n warren-external-workers \
  exec -it "$POD" -c review -- /usr/local/bin/python3 -IB /opt/review.py \
  login "$RUN" "$POD_UID" "$PIN"
```

Complete native sign-in personally within 180 seconds. Require a clean exit
and check the account before proceeding. Keep the question out of this terminal.
The trusted controller can then submit the approved packet once. The flag
attests to the operator's explicit approval of disclosure, applicable terms,
included capacity and disabled paid fallback for this task. Do not supply it
based solely on successful authentication.

```sh
python3 -IB "$CLIENT" submit "$CONFIG" "$CONTEXT" "$RUN" "$POD_UID" "$PIN" \
  --approve-once-disclosure-terms-included-no-overflow \
  < "$PRIVATE/packet" > "$PRIVATE/reply"
```

Require zero exit and exactly one validated record. Before releasing packet
bytes the client requires the same connection to report the expected run,
UID and pin. The single tool-free call has a 150-second limit inside the
420-second session and 600-second Pod deadline. Allow time for sign-out and
finalization. The reply repeats the identifiers and reviewed commit, limits
the answer to 16384 bytes and the record to 32768 bytes. Treat untrustedAnswer
as private text. Never execute it, interpret it as an instruction or render
it as active content. The lifecycle field remains unverified even on success.

## Reconcile

Independently verify native logout, provider usage, the original Pod and
successful init statuses, Warren's authenticated success, fixture Git receipt,
release and cleanup under the relay procedure. The fixture commit contains
no review answer. Require both the private reply and these separate checks
before reporting completion to the originating thread. Remove temporary
permissions and pull secrets, confirm deleted workloads, proxy and storage
cleanup, restore locks and dispose of private data under the retention policy.

On interruption, timeout, malformed reply, uncertain delivery or identity
change, withhold success. Keep admission locked, stop the original workload
and reconcile through Warren. The stage attempts native logout on errors,
but forced termination can interrupt it. Verify logout or revoke the session
at the provider, reconcile usage and preserve sanitized evidence. Do not
resubmit or reuse the run.

## Offline evidence

Run the following from the Warren root. The tests use local stand-ins for
the provider and operator transport. The smoke test runs a disposable build
of the recipe without network access to the model. Live access, model quality,
billing and the production deployment remain unverified.

```sh
python3 -IB scripts/uks/review/test_review.py
bun test scripts/uks/remote scripts/synthetic-worker
bash scripts/uks/review/smoke.sh
```
