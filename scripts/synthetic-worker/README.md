# Exercise the pod lifecycle offline

From a Warren checkout with the pinned Bun version, Git, and the locked root dependencies installed, run this on Linux.

```sh
bun test scripts/synthetic-worker/worker.test.ts
```

No Kubernetes client configuration, container engine, model, provider keys or Git hosting account are needed. The three cases use private temporary directories, an in-memory database and a loopback server. Run them only with the generated disposable projects. The test removes the fixture after each case.

The test sends two simultaneous authenticated `POST /runs` requests with the same project and idempotency key. It expects one row and one pod creation. The real Kubernetes provider builds the pod. A local substitute for the Kubernetes API materializes the seed ConfigMap, remaps the workspace and service address and executes the pod commands as local processes. The fixture supplies a private callback signer, simulated forge and project refresh, and no optional Secrets. It uses a single host UID. The standard init command clones a local bare repository and creates the run branch.

The replacement runs Warren's agent entrypoint with a private adapter for the default runtime ID. The only command it gives the entrypoint is the fixed test child. It ignores prompts and steering content. The child gets no callback token. Warren reads the pod log, persists progress and the terminal envelope, reaps the run and handles authenticated inbox, finalize-intent and finalize-result requests. The test checks the run and attempt IDs, rejects a stale submission, checks the recorded state and reads the branch directly from the bare origin.

| Tracked file `synthetic-mode` | Expected evidence |
| --- | --- |
| `success` | Exit 0, succeeded row and one commit ahead of main. The file `synthetic-receipt.txt` contains `completed <run ID>` plus a newline. |
| `failure` | Exit 42, failed row, zero commits ahead and no receipt. |
| `wait` | The test cancels through HTTP after persisted progress. Expect `cancel.requested`, the entrypoint's SIGTERM event and no receipt. With the pod still visible, Warren maps the killed child's synthesized terminal event to `failed`. The 30-second child timeout is a failure. |

Two fresh clones contend in the waiting case. A worker claims the run once by creating a directory under the shared bare origin's `synthetic-worker/` directory before callbacks or child startup. A losing process exits with an error and produces no pod events or callbacks. A retry after exit also loses. A crash retains the claim. Use a new run ID for a new attempt. This protection requires the same shared filesystem and atomic directory creation. Request deduplication separately lasts for Warren's idempotency window.

## Image contract for isolated fixtures

The executable test above exercises the image's package command. To check the container packaging separately on a local Docker host with build dependencies available, build from the repository root.

```sh
docker build -f scripts/synthetic-worker/Dockerfile -t synthetic-worker:test .
docker run --rm --network none synthetic-worker:test
```

The second command must fail for missing run configuration. Do not publish this image. For a disposable test harness only, set `WARREN_K8S_AGENT_IMAGE=synthetic-worker:test` with no project-level image override. Keep the standard init image, workspace, Git author settings and scoped callback plumbing. The command is `bun run agent:run` in the image working directory. Keep model and Git Secrets absent and external network access disabled. The worker accepts HTTP callbacks on 127.0.0.1 or Warren service DNS under `.svc.cluster.local`. It refuses redirects.

Both stages need the same absolute local origin path. Supply a dedicated bare Git fixture with `synthetic-worker/enabled` containing exactly `disposable` and a newline, writable by the entrypoint UID. Use only trusted generated inputs. Git transport is restricted to files. A stock pod with only an empty workspace volume cannot see a host fixture path. The image override alone does not supply that mount. Do not point this at a real repository or deploy it to a shared cluster.

The offline suite does not establish cluster scheduling, DNS, volume permissions or UID separation. For a separate local image check, inspect the image's `setpriv` file capabilities with `docker run --rm --network none synthetic-worker:test getcap /usr/bin/setpriv` and confirm setuid and setgid are effective and permitted. A full split-UID test additionally needs a disposable shared group-writable workspace and the standard pod security context.
