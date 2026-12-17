> Historical Cloud Native preflight. The [Starter report](preflight.md) supersedes this evidence.

# Chicago UKS pilot · 16 December 2026

**No-go for provisioning.** This is a preliminary, redacted handoff for [Warren 106dbe9e](https://github.com/TrentBrown/warren/commit/106dbe9e2b2ed1bd799ae7815dd774a8ab47fce7). Account access, deployable private inputs and registry artifacts remain unverified. Independent planning review passed in round twelve. Operational acceptance remains outstanding. No images were published and no cloud resources, state or real jobs were created.

## Evidence from the isolated release checkout

The [UKS preview](../../../deploy/upcloud/check-uks.sh) passed 17 existing mock OpenTofu cases, the additional two-to-three-worker pilot plan and 62 tests. Local Kustomize rendering used synthetic inputs. These checks do not attest an actual account.

A disposable copy of the [smoke harness](../../../deploy/upcloud/smoke-images.sh) used a Git archive of the full merged revision, unique tags and collision refusal. It built the three linux/amd64 images and checked them as UID 1000 with networking disabled. A first wrapper attempt stopped at a shell syntax error before scanning. The corrected run exited zero and included the [publication helper's filename check](../../../deploy/upcloud/build-push.sh) as root without networking on all three final filesystems. No matching filenames were reported. This scan has exclusions and cannot rule out embedded data or secrets in earlier layers. The trap removed only run-owned tags without parent pruning. Zero smoke tags remained. No registry login or shared cache cleanup occurred.

| Image | Local smoke result | Local Docker ID (SHA-256) |
|---|---|---|
| warren | Server CLI help passed. Connected startup untested. | `5c33848738dca01700047b7c2669272daf805e430978c53f09d12f428eac9379` |
| warren-agent | Bun, Git and Claude version checks passed | `5c387982a315b5735a5c427bed554e2ca3051f3b4483599d5bbe3db739d3e429` |
| warren-workspace-init | Local Git clone, expected branch and content passed | `50d0963da0f76d75a295bb9812ff449bd4ce34c8399d7ae3ee8e83f7f220327c` |

These disposable IDs give no evidence about remote bytes. Repeat smoke and scan on the exact retained publication artifacts and bind the platform, config and manifest digests before upload.

## Public support and illustrative costs

UpCloud lists [Chicago](https://upcloud.com/docs/products/managed-kubernetes/availability/), the [single-instance dev-md control plane](https://upcloud.com/docs/products/managed-kubernetes/control-plane/) and [Cloud Native workers](https://upcloud.com/docs/products/managed-kubernetes/data-plane/). The pilot starts with two CLOUDNATIVE-4xCPU-8GB workers and permits three. Warren defaults to three concurrent runs per project. Check project overrides before allowing dispatch. This says nothing about the number of jobs that will fit. The [development control plane](https://upcloud.com/docs/products/managed-kubernetes/billing/) is free and lacks redundancy.

The [global USD price list](https://upcloud.com/global/pricing/) quotes $37 per worker per month. [Cloud Native plans](https://upcloud.com/docs/products/cloud-servers/configurations/) exclude storage and IPs. Allow $3.85 per public IPv4 per month using the additional-address rate pending account confirmation. Illustrate 50 GB per worker, matching the disk size used in the [earlier experiment](../spike/upcloud-k8s/evidence/p5-go-ahead-and-credential-requests.md). The [current module](../../../deploy/upcloud/uks/main.tf) does not pin the worker disk size or tier. Budget a further $3.75 per month for the 5 GiB Warren and 10 GiB PostgreSQL requests using 15 billed GB of MaxIOPS as an approximation. Verify actual provisioning increments, units, class and retention.

| Assumed worker disk | Per worker per month | Two workers with application storage | Three workers with application storage | Extra worker per started hour |
|---|---:|---:|---:|---:|
| Standard at $0.131/GB | $47.40 | $98.55 | $145.95 | ~$0.071 |
| MaxIOPS at $0.250/GB | $53.35 | $110.45 | $163.80 | ~$0.079 |

The hourly approximation divides the worker subtotal by 672 hours. UpCloud bills nodes by started hour up to 28 days monthly. Churn can produce additional billed hours. These estimates exclude taxes, backups, chargeable traffic, retained resources, model usage and additional services. They do not establish the actual account bill or an approved budget.

## Repeat checks · 16 December 2026 UTC

The isolated branch differs from `106dbe9e2b2ed1bd799ae7815dd774a8ab47fce7` only in this documentation directory. The standalone `bun --no-env-file scripts/uks/rehearse.ts` and `deploy/upcloud/check-uks.sh` both exited zero. The latter ran 17 mock tests, one pilot test, local rendering and all 62 focused Bun tests with no skips or failures. No cloud or Kubernetes credentials were required. On draft `7b1052a1` the commit hook ran `bun run check:all --bail` with 12 passes. Hosted CI, public acceptance, smoke and Docker build also passed on that revision. See the PR for results on subsequent commits.

### Registry events

These read-only checks used the tag `106dbe9e2b2ed1bd799ae7815dd774a8ab47fce7` under `ghcr.io/trentbrown`. Authentication is required to determine whether the tags exist.

1. **warren** — anonymous pull grant returned 401. Skipped anonymous manifest. Authenticated tag and digest unverified.
2. **warren-agent** — anonymous pull grant returned 401. Skipped anonymous manifest. Authenticated tag and digest unverified.
3. **warren-workspace-init** — anonymous pull grant returned 401. Skipped anonymous manifest. Authenticated tag and digest unverified.
4. **Set decision** — blocked with zero writes. No proof of access, package visibility, source binding, digest stability or verified absence. No writer window opened. The pilot probe depends on a checked real kit.

### Private checks

| Check | Result |
|---|---|
| Account inventory, effective quotas and usable Chicago capacity | Unverified. No authorized account read completed. |
| Operator egress, subnet and usage | Unverified. Local route inspection covers only this host. |
| Spend | Unverified. Compare the peak bill in cents, including started hours, disks, IPs, extras and cleanup, with the approved cap. Actual rates and cap unconfirmed. |
| Duration | Unverified. Compare elapsed minutes from first billable creation through planned stop plus cleanup with the approved maximum. Neither interval nor limit confirmed. |
| State, stop owner and recovery | Unverified. No confirmed single writer, backup owner, restore plan or teardown window. |
| Private draft | Passed location, ownership and mode checks for the resolved file and parent outside the checkouts. |
| Real kit | Blocked. Twelve required values remain unset. The profile check exited 1 before writing a kit when invoked with `bun --no-env-file scripts/uks/pilot.ts prepare "$profile" "$kit"`. Real prepare, check and probe remain unverified. |

The draft invocation passed file references only and returned a generic stage error. The retained check logs, patch and review documents had no matches for private draft values or common credential patterns. No credential contents were supplied to these commands. This covers only the checks performed. The missing credential files and future live invocations still need separate verification.

## Unresolved checks and safe resumption

- **Account and network.** Unverified. The candidate subnet did not overlap this host's explicit IPv4 routes. Confirm the intended account, current all-zone inventory, Chicago capacity, stable operator egress, cluster name, router and connected network, VPN, service and pod ranges. Verify spare quota for 12 cores, 24576 MiB, three public IPv4 addresses, one managed cluster, one router, one network and sufficient disks for the peak plus both claims. Recheck version compatibility.
- **Operator inputs.** No verified profile or six-file credential set available. A private 0600 draft in a 0700 directory pins the merged revision and leaves unknown fields unset. The preparation command rejected it before writing a kit. Real preparation, local credential checks and the authenticated probe remain pending. Follow the [operator guide](../../uks-readiness.md) using private files and a credential manager. Keep secrets out of process arguments, logs and review evidence.
- **Registry.** For each of warren, warren-agent and warren-workspace-init in the proposed GHCR owner namespace, the anonymous repository pull-token request returned 401. The grant step stopped before manifest HEAD. Tag existence, content, visibility and authorized pull access remain unknown. No tag was modified. Verify the intended package permissions, owner and exclusive writer window including automation. Check independent reads and authenticated existence for all three full revision tags before writing. Preserve existing tags and require matching trusted evidence. Verify exact digests and platform independently after a push. Stop on ambiguity or a partial result.
- **Budget and recovery.** Unverified. Name the stop owner and agree on total USD cents and minutes from first billable creation. Allow a margin for started hours, peak load, backups and cleanup. Reject over-budget or uncertain plans. Require dedicated encrypted single-writer state and off-host backups with an owner and restore exercise. After separate approval, verify inventory and checksums and restore database and data to an isolated target with dispatch and delivery disabled. Keep originals until recovery is demonstrated. Stop on failed health checks, unexpected exposure, work ambiguity or budget risk. Drain, reconcile and require separate teardown approval, including retained disks. Audit all zones afterwards.

Do not provision from this handoff. A new decision requires confirmed private evidence and fresh approval. Kubelet pulls, scaling, real job behavior and recovery remain untested.
