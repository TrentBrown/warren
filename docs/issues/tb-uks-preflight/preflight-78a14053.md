# Chicago Starter pilot · 17 December 2026 UTC

**No-go for provisioning.** Read-only access worked. All three proposed image tags were absent from the authenticated registry view. The account passes preliminary quota checks on visible resources. Capacity, node storage and operator controls remain unverified.

Release [`78a140531d8b4fb4f201852fbb6ce7b385e029da`](https://github.com/TrentBrown/warren/commit/78a140531d8b4fb4f201852fbb6ce7b385e029da) is the squash merge of [#46](https://github.com/TrentBrown/warren/pull/46). All evidence below is for that release. The [16 December Cloud Native report](preflight-106dbe9e.md) is historical. No registry writes, infrastructure changes, live state, cluster access or jobs.

## Chicago account and cost

The **read-only** [account](https://developers.upcloud.com/1.3/3-accounts/), [plan](https://developers.upcloud.com/1.3/7-plans/), [price](https://developers.upcloud.com/1.3/4-pricing/), server, storage, network, router, IP, cluster, Kubernetes plan and zone queries all returned HTTP 200. No response bodies are included. The pilot uses one `workers` group, two nodes initially and a range of two to three.

| Check | Observed result | Still required |
|---|---|---|
| Eligibility | The account lists dev-md, us-chi1, STARTER-4xCPU-8GB and a Chicago Starter price. The plan shape matched four cores, 8 GiB and 40 GiB Standard. | Confirm the workspace, availability of three UKS workers, version and billing eligibility. A catalog entry does not reserve capacity. |
| Quotas | After visible usage, the observed limits allow 12 more cores, 24,576 MiB, three public IPv4 addresses, one managed cluster, one router and one network. | Confirm complete all-zone visibility, pending allocations and any extra capacity needed during replacement. |
| Storage quotas | The visible Standard and MaxIOPS balances cover the modeled three 40 GiB worker disks and 15 GiB of claims respectively. | Confirm allocation units, rounding, actual tiers and retention. Disk quota does not establish usable space on a worker. |
| Network | No candidate name collision or subnet overlap in the visible cluster and private network sets. No explicit IPv4 route conflict on this host. | Confirm the operator egress /32, private /24 and all connected, VPN, pod and Service ranges. |

[Chicago UKS](https://upcloud.com/docs/products/managed-kubernetes/availability/) offers the [single-instance dev-md control plane](https://upcloud.com/docs/products/managed-kubernetes/control-plane/). [UKS workers](https://upcloud.com/docs/products/managed-kubernetes/data-plane/) support [Starter in Chicago](https://upcloud.com/docs/products/cloud-servers/availability/). The [bundle](https://upcloud.com/docs/products/cloud-servers/configurations/) includes the Standard disk and one IPv4 address per worker.

**Public estimate, USD.** At [17 December rates](https://upcloud.com/global/pricing/), allow $0 for dev-md and $24 per worker including disk and IP. Model the 5 GiB Warren and 10 GiB PostgreSQL claims as 15 billed GB at $0.250 for MaxIOPS, or $3.75 per month. Two workers cost an estimated $51.75 per month including those claims. Three cost $75.75. The third adds about $0.036 per started hour ($24 ÷ 672 with the 28-day Starter cap). Round each worker lifetime separately. Taxes, backups, chargeable traffic, retained resources, churn and model usage are extra. The account price listing was checked for presence only. Verify actual rates, units and currency before approving a budget.

### Disk and scheduling decision

Both **physical headroom** and **schedulable headroom** remain unverified. The [run defaults](../../../src/warren-config/resources-config.ts) request one CPU, 2 GiB RAM and 10 GiB ephemeral storage with a 10 GiB storage limit. Two default runs on one worker need 20 GiB and three need 30 GiB. Those examples establish neither a safe count nor a placement limit. The default three-run cap applies per project and can be overridden.

Verify the worst permitted co-location across projects during normal operation, drain and scale-up. Compare the largest permitted concurrent footprints to space left after OS, kubelet, system pods, image cache and upgrades, logs, other workloads and eviction margin. Compare requests separately with allocatable storage net of other requests. Require credible evidence for the chosen node image and effective overrides before a go. Recheck on actual nodes before dispatch if provisioning is separately approved.

## Local release checks

The separate preflight worktree includes the merged release. The application, deployment scripts and Docker inputs match that revision. The standalone `bun --no-env-file scripts/uks/rehearse.ts` and [offline preview](../../../deploy/upcloud/check-uks.sh) both exited zero. The preview passed 24 general OpenTofu cases, one generated Starter plan, a Kustomize autoscaler minimum of two and maximum of three, and all 66 focused Bun tests without skips. The separate Cloud Native example still scales from two to ten. See PR #45 for the documentation commit hook and hosted results.

The [smoke harness](../../../deploy/upcloud/smoke-images.sh) ran from a disposable copy pinned to the release with the [publication helper](../../../deploy/upcloud/build-push.sh)'s final filesystem filename check added. The first attempt exited 127 at CLI startup. Extracting the Git archive under umask 077 produced a root-owned entry point with mode 0700. Re-extracting under 022 in a private temporary directory preserved the committed 0755 mode. The resulting three Linux amd64 images passed the following checks as UID 1000 with networking disabled. The corrected wrapper, including scans and cleanup, exited zero.

| Image | Smoke result | Local Docker ID (SHA-256) | Reported bytes |
|---|---|---|---:|
| warren | Server CLI help only passed | `5274824664bd628102bb9acc971637e0aa25a76906cb570e77bf325c0584ac81` | 899009456 |
| warren-agent | Bun, Git and Claude versions passed | `ab697e51cde18451b513bfd9eca2f2b2775383acc0f479a01450977ac4b6087b` | 1058177792 |
| warren-workspace-init | Git clone, branch and content passed | `6e0ee5fe7a9a7bd74b996e8f1d648288873c724b85984756f007c726543a5c34` | 254176182 |

Docker reported 2.06 GiB in aggregate. Layer sharing, unpacking and upgrade overlap make this unsuitable as an actual node cache measurement. Each root-level scan with networking disabled found no matching credential filenames. The scan excludes paths such as dependency trees and system certificates and cannot rule out embedded values or earlier layers.

Both attempts used unique tags with collision refusal and removed only run-created tags without pruning. Zero smoke tags remained. No registry login was persisted. The disposable local IDs cannot substitute for published manifest digests. Smoke and scan the exact retained release artifacts before publication and bind platform, config and manifest digests without rebuilding.

## Registry checks in execution order

Target namespace `ghcr.io/trentbrown`, tag `78a140531d8b4fb4f201852fbb6ce7b385e029da`. Checks used TLS, fixed service hosts and no redirects. The package names below are in request order.

1. Anonymous, repository-specific pull grants for `warren`, `warren-agent` and `warren-workspace-init` each returned 401. The clients skipped anonymous manifest requests. Denial does not establish tag existence.
2. Authenticated `warren` tag HEAD returned 404. Tag listing and a known manifest HEAD both returned 200 with a valid digest on the manifest.
3. Authenticated `warren-agent` tag HEAD returned 404. Tag listing and a known manifest HEAD both returned 200 with a valid digest on the manifest.
4. Authenticated `warren-workspace-init` tag HEAD returned 404. Tag listing and a known manifest HEAD both returned 200 with a valid digest on the manifest.
5. The checkout's GitHub session returned 403 on package metadata. A separate [authenticated metadata read](https://docs.github.com/en/rest/packages/packages#get-a-package-for-a-user) with package read access returned 200 for **each** package, confirming TrentBrown ownership and private visibility. For each in order, an existing manifest returned 200 with authentication and its anonymous pull grant returned 401.
6. **Set decision — blocked, zero writes.** All three target tags were missing from the authorized view. No operator-confirmed writer window, scoped publishing credential or retained release artifacts. No remote digest or source binding for this revision. No real pilot probe without a checked kit.

Do not reuse these observations as permission to push. Confirm the intended owner and visibility, exclusive control including automation, writer permissions, independent pull access and exact tested artifact digests. Repeat visibility and known-manifest checks and classify all three tags **inside** the window before a single set decision. Preserve existing tags. Stop on ambiguity or a partial failure. Require independent manifest, platform and config readback and the real pilot probe.

## Private inputs and operator actions

| Item | Result on 17 December |
|---|---|
| Profile and usage | The provisional draft pins the merged revision. The owner approved the limits and roles for planning. Three fields passed schema validation. Nine fields remain unset, including six account-wide usage values. Operator egress, network and usage remain unconfirmed. The draft predates directory verification and cannot be used for the kit. |
| State and recovery | The owner accepted single-writer, stop and recovery responsibilities. Actual protected storage, recipient, key custody, off-host backup and isolated restore evidence remain unverified. Teardown requires separate approval. No live state created. |
| Spend | Unverified. The owner accepted a cent cap for planning. Compare the three-worker projection including started hours, IP and disk charges, extras and cleanup reserve against it. |
| Duration | Unverified. A planning limit and cleanup reserve were accepted. Separately compare wall minutes from first billable creation through planned stop plus cleanup against the approved maximum. Block if either limit is missing or exceeded. |
| Kit and credentials | Draft preparation exited 1 at operator profile validation with no kit written. The two read-only credentials were used through private entry. No six-file runtime set was staged. Real prepare, check and probe remain unverified. |

### Encrypted directory and backup rehearsal · 17 December 2026 UTC

**Local rehearsal passed. Real recovery remains unverified.** The owner approved protecting the private directory and encrypting archives before transfer. The [storage procedure](../../uks-protected-storage.md) supersedes the proposed whole-disk and FileVault checks. This amendment used no provider credentials, remote worker, Mac connection or file transfer. It changes the operator procedure only. The runtime remains pinned to the release above.

With temporary copies of gocryptfs 2.6.1 and age 1.2.1, an unprivileged Linux session exercised the documented Bash checks using two disposable stores and throwaway keys. The sole test data was synthetic. The tests ran outside Git and used the repository's [pilot fixture](../../../scripts/uks/pilot-fixture.ts) and six dummy files.

| Test | Observed result |
|---|---|
| Missing mount | The guard rejected the write before creating a marker, including after final unmount. |
| Wrong store | A different encrypted source at the expected mount point failed. Substituting a different configuration at the same backing path also failed. Both used matching permissions. Neither created a marker. |
| Intended store | The guarded marker write passed. The CLI accepted the synthetic profile, prepared the kit and passed local checks. Bun resolved temporary storage inside the mount. After unmount and remount the marker matched and the kit passed again. |
| Recipient and archive | A recipient mismatch stopped creation. The wrong identity and truncated ciphertext both failed decryption. The truncated archive also failed the independent checksum comparison. No failed output was extracted. |
| Restore | The first intact check rejected a checksum line with a filename field. After retaining just the digest, the complete rehearsal passed. The intact archive decrypted to private scratch space before extraction. The marker and multi-block binary matched byte for byte. The temporary mount was closed and disposable keys removed. |

The local identity and recovery area were test substitutes on the same host. They cannot prove independent key access, actual destination protection, restore time or database recovery. Before staging a real draft, verify the operator's actual mount and backing store and re-create the inputs there. Before a go, obtain approval for a harmless off-host rehearsal and verify the actual isolated recovery path. Preserve the originals and block on failure. No existing inputs were moved.

**Earlier handling.** The draft and its parent passed resolved-path, ownership, single-link file and 0600/0700 mode checks outside the worktrees. The local command was `bun --no-env-file scripts/uks/pilot.ts prepare "$profile" "$kit"`. Read clients used `python3 -I <client> <private-file-reference>` with values in memory. Arguments used file references, output was restricted to redacted results and raw account responses were not logged. No credential values, addresses, actual usage, recovery references or private settings were put into the patch or reviewer inputs. Recheck all six file permissions and locations on the real kit.

Follow the [operator guide](../../uks-readiness.md). Stop on budget risk, health failure, unexpected access or ambiguous work. Obtain separate approval before provisioning, jobs or teardown. Verify encrypted backups and checksums and exercise recovery on an isolated target with dispatch and delivery disabled. Preserve originals until recovery succeeds. Drain and reconcile before authorized teardown, then audit all zones including retained disks. Actual pulls, scheduling, scaling, running jobs and recovery remain untested.
