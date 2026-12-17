# Chicago 16 GiB Starter preflight · 17 December 2026 UTC

**No-go for provisioning.** Warren’s 8 GiB job fits the illustrative single-job memory budget. The pilot still lacks a safe limit on which jobs can share a worker. Account, release and operator checks also remain open. Keep [#45](https://github.com/TrentBrown/warren/pull/45) in draft.

The release is [`a9a3e238c2e3f93d4dd4320eec43de6f8c8d7477`](https://github.com/TrentBrown/warren/commit/a9a3e238c2e3f93d4dd4320eec43de6f8c8d7477), merged in [#47](https://github.com/TrentBrown/warren/pull/47). Its Git tree matches the reviewed head. The preflight checkout incorporates this commit with documentation changes only. The [8 GiB Starter](preflight-78a14053.md) and [Cloud Native](preflight-106dbe9e.md) reports preserve earlier observations. Neither establishes current quotas, kit validity or registry contents.

## Capacity and cost

Use one `workers` group of `STARTER-4xCPU-16GB` in [Chicago](https://upcloud.com/docs/products/managed-kubernetes/availability/) (`us-chi1`), two initially, minimum two and maximum three. [UKS supports Starter](https://upcloud.com/docs/products/managed-kubernetes/data-plane/) and [Chicago offers it](https://upcloud.com/docs/products/cloud-servers/availability/). The [dev-md control plane](https://upcloud.com/docs/products/managed-kubernetes/control-plane/) has a single instance. These listings cannot guarantee account eligibility, Kubernetes version or spare capacity.

At [public USD prices](https://upcloud.com/global/pricing/) checked 17 December, each [worker bundle](https://upcloud.com/docs/products/cloud-servers/configurations/) costs $32 per month including four cores, 16 GiB RAM, 50 GiB Standard and one public IPv4. [Development control plane billing](https://upcloud.com/docs/products/managed-kubernetes/billing/) is $0. Model 5 GiB Warren and 10 GiB PostgreSQL as 15 billed GB of MaxIOPS at $0.250 each, or $3.75 monthly. That gives **$67.75 per month idle** or $99.75 for three all month. The third adds about $0.0476 per started hour ($32 divided by 672, the 28-day cap). Round each worker lifetime separately. Confirm the actual class, units, minimums, billing currency and rates. Taxes, backups, transfer charges, retained volumes, replacements and model usage are extra.

**Read-only account checks · preliminary.** The [account](https://developers.upcloud.com/1.3/3-accounts/), zone, [plan](https://developers.upcloud.com/1.3/7-plans/), [price](https://developers.upcloud.com/1.3/4-pricing/), server, storage, IP, network, router, cluster and Kubernetes plan endpoints returned 200. The initial singular Kubernetes plan path returned 404. The documented plural path then returned 200 and listed dev-md. The Chicago server price field exists and the requested worker shape matches. I did not verify the actual billed rate. No identifiers, usage totals or response bodies are included.

| Check | Redacted result |
|---|---|
| Visible headroom | Preliminary pass for CPU, memory, public IPv4, cluster and router counts. One more network fits when counting private networks. Counting provider public and utility networks too would fail. Confirm chargeable scope, all-zone visibility and pending usage. |
| Storage | **Preliminary pass under the [current resource limit schema](https://developers.upcloud.com/api/1.3/~schemas).** It specifies GiB for Standard, MaxIOPS and total storage. The list omits disk tiers, so I charged all visible nonpublic storage against each tier in turn. Even then the visible limits covered another 150 GiB Standard, 15 GiB MaxIOPS and 165 GiB total. The [older account reference](https://developers.upcloud.com/1.3/3-accounts/) labels tier limits in MiB, which fails the same conservative test. Confirm the actual units, tier assignments and complete usage before a go. |
| Operator network | No approved private inputs were opened. Address ownership, overlap and name checks remain outstanding. |

Require spare capacity above usage in every zone including pending allocations. Check 12 cores, 49,152 MiB RAM, three public IPv4s, one managed cluster, one router and one network. Confirm 150 GiB of Standard worker disks plus separately 15 GiB in the claims’ verified tier. Combine requirements if tiers coincide. Add rounding and replacement overlap. Verify operator egress /32 and private /24 against existing, connected, VPN, pod and Service ranges and check names before use.

### Which jobs could share a worker?

The [Warren project](../../../.warren/config.yaml) requests and limits memory to 8,192 MiB per job. [Default jobs](../../../src/warren-config/resources-config.ts) request one core, 2 GiB RAM and 10 GiB ephemeral storage and can reach four cores, 4 GiB and 10 GiB. Consider the [planning example](../../uks-readiness.md#check-capacity-before-a-go) with the server, PostgreSQL and autoscaler on the same worker. Reserve an illustrative 1,024 MiB for the system and 3,372 MiB for simultaneous service peaks. That leaves 11,988 MiB.

| Job mix on that worker | Requested memory | Peak memory | Margin at peak |
|---|---:|---:|---:|
| One Warren job | 8,192 MiB | 8,192 MiB | +3,796 MiB |
| Two default jobs | 4,096 MiB | 8,192 MiB | +3,796 MiB |
| One Warren plus one default | 10,240 MiB | 12,288 MiB | **−300 MiB** |

Requests can fit even when peaks exceed this budget. Two jobs can also contend for CPU. The default project cap of three active pods is a snapshot, can be overridden and cannot bound co-location across projects. A manual submission refused with HTTP 429 needs resubmission. Only admitted pods can wait for placement and drive scaling. Treat one Warren job or two default jobs per worker as a planning target. There is no guarantee that a burst of 10–20 becomes a queue.

Before a go, constrain the permitted job profiles and concurrent placements, including project overrides, initialization, drain, two-worker operation and scale-up. Compare the worst allowed mix to allocatable CPU, RAM and storage net of all other requests. Separately verify CPU contention, peak RAM and physical free disk after OS, kubelet, system pods, other workloads, logs, caches including upgrades and eviction margin. Two default workspaces alone can consume 20 GiB. The schema permits storage limits up to 1 TiB. Neither a 50 GiB disk nor an account quota proves usable space. No live measurement was made.

## Local release evidence

In a clean detached copy of the merged revision, `bun --no-env-file scripts/uks/rehearse.ts` and [check-uks.sh](../../../deploy/upcloud/check-uks.sh) both exited zero. OpenTofu 1.13.11 used the locked 5.50.1 provider from a local mirror and a disabled backend. All 26 mock cases including example and production plus the separate pilot case passed. Kustomize and the pilot inspector verified `--nodes=2:3:workers` and `--max-nodes-total=3`. All 67 tests in `bun test scripts/uks scripts/upcloud-scripts.test.ts scripts/render-upcloud-addons.test.ts` passed with no skips. Another 162 tests covering admission, placement inputs, provider, HTTP errors, trigger capacity and rollback passed. The commit hook runs `bun run check:all --bail` on the documentation candidate. See the PR for its result and hosted checks.

A disposable copy of [smoke-images.sh](../../../deploy/upcloud/smoke-images.sh) built all three Linux amd64 images from `git archive` at this revision. I added local ID inspection and the final filesystem filename check from [build-push.sh](../../../deploy/upcloud/build-push.sh) to that copy. The publish helper itself was never run. The first wrapper exited 127 at server startup. Extracting under umask 077 made the root-owned entry point inaccessible to UID 1000. Re-extracting with umask 022 inside a private temporary directory preserved the executable permissions. The corrected wrapper exited zero. All smoke checks ran as UID 1000 without networking.

| Image | Smoke check passed | Local Docker ID (SHA-256) | Bytes |
|---|---|---|---:|
| warren | Server CLI help only | `6b696a6a0d1fe5c738e371a8b7b0062706ea18da822159da09d0be37c3a7b714` | 899049279 |
| warren-agent | Bun, Git and Claude versions | `1860d1293b219bb9cd9bb6fe0069f256e46fc23230686e6f2deea90eecb21b04` | 1058217717 |
| warren-workspace-init | Local Git clone, branch and content | `5e940f6c8e0172d95f31a694215c9b1b8447f0e25eda5f3908ca3183002c1ee4` | 254215999 |

The offline root scans found no matching filenames on any of the three final filesystems. The scan skips selected paths including dependencies and system certificates and cannot detect secrets in arbitrary file contents or earlier layers. Both runs refused pre-existing tags, used unique names and removed only their own tags without pruning. All six tags were absent afterward. No persistent login. Local IDs and reported sizes cannot establish remote digests, tested artifact retention or the size of a live worker’s unpacked image cache.

## Registry decision

Use the full release SHA above as the tag under `ghcr.io/trentbrown`. Anonymous pull grants for `warren`, `warren-agent` and `warren-workspace-init`, in that order, returned HTTP 401. No anonymous manifest request was possible. This does not establish absence or package visibility.

Fresh authenticated reads followed in the same package order. For each package, [GitHub metadata](https://docs.github.com/en/rest/packages/packages#get-a-package-for-a-user) returned 200 and verified the intended owner and private visibility. The repository-specific pull grant returned 200, the full release tag HEAD returned **404**, the tag list returned 200 and a known manifest HEAD returned 200 with a valid digest. All three release tags were absent from this authenticated view. This observation confers no upload authority.

Only HTTPS GET and HEAD requests to fixed provider hosts were used. The clients read the two private card files locally. They passed no token values in arguments, followed no redirects and emitted only redacted outcomes. These independent reads do not replace the real kit probe.

**All three blocked. Zero writes.** Do not request writer access yet. For read-only success confirm authenticated ownership and effective visibility, anonymous denial on known private worker manifests, trusted provenance, exact artifact smoke and scan results, independent readback of unchanged digests and the real kit probe. Both workers must be private. A public server needs operator approval.

Before any upload, record explicit dated owner clearance for these packages and this revision plus an exclusive writer window covering automation. Verify independent pull and scoped writer permissions for the full set. Recheck all three tags inside the window before the first write. Only authenticated absence under verified access permits a new tag. Never replace existing tags. Bind retained tested manifest bytes, config, platform and digests to the build, smoke and scan, with no rebuild or conversion. Keep exclusivity through independent post-write readback. Stop on any discrepancy.

## Operator checks and stop conditions

| Item | Status on 17 December |
|---|---|
| Protected storage | The [procedure](../../uks-protected-storage.md) passed a fresh disposable Linux test with synthetic data. A missing mount, wrong source and replaced store at the right source all refused the marker. The intended mount allowed the merged CLI to prepare and check a fixture kit and check it again after remount. |
| Archive | A mismatched recipient prevented archive creation. A wrong identity and a truncated archive failed before extraction. The verified archive restored byte for byte locally. The disposable mount was closed. |
| Separate recovery | Earlier on 17 December Linux encrypted 512 synthetic bytes for the verified Mac recipient. The operator confirmed a matching recovery receipt. The reported 26 seconds cover the Mac check only. No new transfer. Confirm independent safekeeping of the encrypted identity and access to its passphrase. A database and volume recovery time is still unknown. |
| Real inputs | Real store locked. No private draft was reused. Verify the intended mount, dedicated state path and exclusive operator session before staging anything. Confirm account usage, network, identities, backup and restore locations. Re-create the profile for this revision. Real prepare, six-file check and probe remain unrun. |
| Spend | Owner and cap agreed privately for planning. Unverified until three-worker started hours, all disks and IPs, extras, replacements and cleanup reserve at account rates fit the approved cents. |
| Time | Manual stop owner and time limit agreed for planning. Unverified until elapsed minutes from first charge through planned stop, recovery and cleanup fit the limit. Activate independent reminders before creation. The clock has not started. |

Follow the [readiness guide](../../uks-readiness.md). Stop on either limit at risk, unexpected access, unhealthy resources or ambiguous work. Obtain separate authorization for provisioning, deployment, dispatch, transfers and teardown. Preserve originals and verify checksums, database and volume contents on an isolated restore with dispatch and delivery disabled. Drain and reconcile work before approved cleanup. Audit every zone for remaining charges including retained storage. No infrastructure changes, cluster contact, actual jobs or live state. Full acceptance, both final reviews and a ready handoff remain outstanding.
