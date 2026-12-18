# Exercise the pod lifecycle offline

For a local Warren with one opt-in worker, see the [external worker guide](../../docs/external-worker.md). That separate contract uses a pinned private HTTPS callback and immutable fixture base. The tests below also cover the original internal HTTP contract.

From a Warren checkout with the pinned Bun version, Git, and the locked root dependencies installed, run this on Linux.

```sh
bun test scripts/synthetic-worker
```

No Kubernetes client configuration, container engine, model, provider keys or Git hosting account are needed. The four lifecycle cases use private temporary directories, an in-memory database and a loopback server. Run them only with the generated disposable projects. The test removes the fixture after each case.

The test sends two simultaneous authenticated `POST /runs` requests with the same project and idempotency key. It expects one row and one pod creation. The real Kubernetes provider builds the pod. A local substitute for the Kubernetes API materializes the seed ConfigMap, remaps the workspace and service address and executes the pod commands as local processes. The fixture supplies a private callback signer, simulated forge and project refresh, and no optional Secrets. It uses a single host UID. The standard init command clones a local bare repository and creates the run branch.

The replacement runs Warren's agent entrypoint with a private adapter for the default runtime ID. The only command it gives the entrypoint is the fixed test child. It ignores prompts and steering content. The child gets no callback token. Warren reads the pod log, persists progress and the terminal envelope, reaps the run and handles authenticated inbox, finalize-intent and finalize-result requests. The test checks the run and attempt IDs, rejects a stale submission, checks the recorded state and reads the branch directly from the bare origin.

| Tracked file `synthetic-mode` | Expected evidence |
| --- | --- |
| `success` | Exit 0, succeeded row and one commit ahead of main. The file `synthetic-receipt.txt` contains `completed <run ID>` plus a newline. |
| `failure` | Exit 42, failed row, zero commits ahead and no receipt. |
| `wait` | The test cancels through HTTP after persisted progress. Expect `cancel.requested`, the entrypoint's matching signal event (SIGTERM for pod deletion, plus a separate simulated SIGINT case) and no receipt. With the pod still visible, Warren maps the killed child's synthesized terminal event to `failed`. The 30-second child timeout is a failure. |

Two fresh clones contend in the waiting case. A worker claims the run once by creating a directory under the shared bare origin's `synthetic-worker/` directory before callbacks or child startup. A losing process exits with an error and produces no pod events or callbacks. A retry after exit also loses. A crash retains the claim. Use a new run ID for a new attempt. This protection requires the same shared filesystem and atomic directory creation. Request deduplication separately lasts for Warren's idempotency window.

## Image contract for isolated fixtures

The executable test above exercises the image's package command. To check the container packaging separately on a local Docker host with build dependencies available, build from the repository root.

```sh
docker build -f scripts/synthetic-worker/Dockerfile -t warren-synthetic:test .
docker run --rm --network none --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges warren-synthetic:test
```

The second command must fail for missing run configuration. Do not publish the image. The test uses a placeholder digest and checks the generated pod before remapping service DNS to loopback. For a disposable integration harness, use only an approved digest for `WARREN_K8S_AGENT_IMAGE` (the reference ends in `warren-synthetic@sha256:<digest>`). A project image setting takes precedence, so leave it unset. Use the default runtime ID. Keep model and Git Secrets absent and external network access disabled.

- Set `WARREN_K8S_AGENT_UID_DROP=0` in this isolated harness only. Both stages run as UID and GID 1000, drop all capabilities and disallow privilege escalation. The image has no privileged helper. The command is `bun run agent:run` in the image working directory.
- Keep the standard init image. Give each attempt a fresh empty writable `/workspace` shared by init and agent. Keep the generated run ID, base and distinct run branch. Supply fixture-only `WARREN_GIT_AUTHOR_NAME` and `WARREN_GIT_AUTHOR_EMAIL` to Warren for commits.
- Use the run-scoped callback token and internal `http://warren.warren-dev.svc.cluster.local:8080` (`WARREN_K8S_CALLBACK_NAMESPACE=warren-dev`). The worker accepts HTTP on 127.0.0.1 or service DNS under `.svc.cluster.local` and refuses redirects. Keep the normal inbox, log bridge and finalize routes active.
- Use one disposable bare Git repository outside the checkout. For example, set the project Git URL to the absolute filesystem path `/fixtures/warren.git`, without a URL scheme. Mount the same storage at that path in both stages and across retries. Use UID 1000 ownership for the bare repository and its contents, with write access for claims and pushes. Group write permission alone does not satisfy Git ownership checks. The image explicitly trusts only the documented fixture and workspace paths. Both fetch and push URLs must match. Only file transport is enabled.
- Commit the root file `synthetic-mode` on `main` with one value from the table and no existing receipt. Outside the tracked tree, create `/fixtures/warren.git/synthetic-worker/enabled` with exactly `disposable` and one LF. The parent directory must permit atomic creation of `<run ID>` subdirectories. Check the result independently with `git --git-dir=/fixtures/warren.git show <run-branch>:synthetic-receipt.txt`.

Use trusted generated inputs only. A baked working copy, a separate origin per pod or a stock pod with only a workspace volume cannot supply the shared origin. The override alone does not add a mount. Do not point this at a real repository or deploy it to a shared cluster. The offline test checks the generated pod settings and executable. Hosted CI builds the test recipe without publishing it and checks startup with networking disabled. Container builds, cluster scheduling, DNS, and actual volume permissions require separate verification.
