# UKS exercise records, 31 December 2026

These are the saved readbacks for operator `a88528b4`. The [assignment](uks-codex-qualification-result.json) is byte-identical to `assignment.json`. The controller stayed locked during the audit. No new run was used to obtain these records.

## Reading the records

| Attempt | Event worker and placement step | Purpose | Verified node | Pod UID hash prefix | Samples | Exit | Pull Secret |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 1 | First probe | 2 | 5dcd6c6f | 7 | 0 | Absent |
| 1 | 2 | Targeted probe | 1 | a446fb0c | 5 | 0 | Absent |
| 2 | 3 | Assignment | 2 | 2444ec44 | 27 | 0 | Absent |

The placement reader matched each closed record to the SHA-256 of its sealed trace. It compared job and node, then matched job, Pod, Secret and image to the removal receipt. It required zero exit, successful pull, no reported gap and Secret absence for every row. Only step two used a hostname selector. The event reader matched the three full UID hashes from the ledger audit to kubelet pull events for the signed image. Event rows are in API order.

The independent ledger reader compared each observed marker and exit proof to its receipt and the closed pull row. It required two cancelled probes with no result refs and one completed assignment. It compared the assignment to the delivery journal, SQLite answer and Git objects. The third UID hash and fixture commit below also appear in the assignment JSON.

## Timing and limits

The timeline prints record keys in a fixed order. Use UTC timestamps for chronology. Delivery followed the third seal and preceded the final assignment bookkeeping entry. Trace columns give the attempt, stage, event, outcome, elapsed milliseconds and milliseconds since the previous stage. These are stage transitions. For example, the assignment's first two stages include connection setup. Their sum cannot measure the policy sampling interval.

The [per-attempt timing verdicts and operator excerpts](uks-codex-sampling-evidence.md) show which checks were necessary to seal each result. The operator required a healthy watch, bounded consecutive observations through watched process exit and a separate successful terminal phase and deletion before sealing. The observer used a two-second bound from the preceding acquisition start through validation or confirmed stop. The signed-off count and empty gap list summarize passed checks. The retained readbacks omit individual acquisition timestamps and raw watch events, so they cannot independently reconstruct latency or establish continuous enforcement. The private traces and original host records remain outside Git.

## Placement, execution, removal and Git comparison

### placement.log

```text
Step 1 verified node 2 targeted False policy samples 7
Step 2 verified node 1 targeted True policy samples 5
Step 3 verified node 2 targeted False policy samples 27
Distinct verified nodes 2 local completion True
```

### audit.log

```text
Closed pull, terminal and execution proofs for 0 Pod UID SHA256 5dcd6c6f3acdf48a0edf4f3d108ea2fc1c36c031b0ae94790ab400b31b01c6a5
Closed pull, terminal and execution proofs for 1 Pod UID SHA256 a446fb0cfebe10dde8712fbf646249b621a9702ea1c52dc0969b73c4d80b2c9e
PASS two browser checks, Git branch, parent, tree, exact fixture, unchanged main. Fixture commit 463e818579da038fe4566b709964c1a5a084c998
Closed pull, terminal and execution proofs for 2 Pod UID SHA256 2444ec44115abe517a605e068a1daad8e50d4e22288d23ce6a3d772d84cc8043
PASS ledger and delivery after restoration, 3 sessions, zero holds
```

### events.log

```text
Operator records verified read-only, volume relocked
One Warren cluster in us-chi1, running dev-md, encrypted.
worker 1 Scheduled warning False time 2026-12-31T21:31:13Z
worker 1 Pulling warning False time 2026-12-31T21:31:14Z
worker 1 Pulled warning False time 2026-12-31T21:31:14Z
worker 1 Created warning False time 2026-12-31T21:31:14Z
worker 1 Started warning False time 2026-12-31T21:31:14Z
worker 3 Scheduled warning False time 2026-12-31T21:34:13Z
worker 3 Pulling warning False time 2026-12-31T21:34:13Z
worker 3 Pulled warning False time 2026-12-31T21:34:14Z
worker 3 Created warning False time 2026-12-31T21:34:14Z
worker 3 Started warning False time 2026-12-31T21:34:14Z
worker 2 Scheduled warning False time 2026-12-31T21:32:35Z
worker 2 Pulling warning False time 2026-12-31T21:32:36Z
worker 2 Pulled warning False time 2026-12-31T21:32:36Z
worker 2 Created warning False time 2026-12-31T21:32:36Z
worker 2 Started warning False time 2026-12-31T21:32:36Z
Verified first and second pull events on different nodes
Both probes and the assignment had successful signed digest pulls. Distinct nodes 2 Warnings 0
Verified operator lock and relock
```

## Watch stages, seals, delivery and withdrawal

### timeline.log

```text
Spent True
envelope 2026-12-31T21:28:08.873973+00:00
plan 2026-12-31T21:28:13.970675+00:00
staging 2026-12-31T21:29:21.685252+00:00
staged 2026-12-31T21:29:21.700893+00:00
recovery-ready 2026-12-31T21:29:47.499769+00:00
window 2026-12-31T21:30:52.374747+00:00
window cutoff 2026-12-31T22:10:52.374511+00:00 earliest expiry 2026-12-31T22:28:26+00:00
open-one-worker-ok 2026-12-31T21:30:53.142117+00:00
open-hold-until-qualified-ok 2026-12-31T21:30:53.904226+00:00
attempt-0 2026-12-31T21:30:57.346141+00:00
attempt-0-sealed 2026-12-31T21:31:27.986728+00:00
attempt-0-closed 2026-12-31T21:32:16.754261+00:00
attempt-1 2026-12-31T21:32:20.222013+00:00
attempt-1-sealed 2026-12-31T21:32:48.809988+00:00
attempt-1-closed 2026-12-31T21:33:54.419987+00:00
attempt-2 2026-12-31T21:33:57.905226+00:00
attempt-2-sealed 2026-12-31T21:34:45.210332+00:00
attempt-2-closed 2026-12-31T21:36:20.415324+00:00
delivery 2026-12-31T21:36:19.599732+00:00
recovering 2026-12-31T21:36:20.417973+00:00
withdrawn 2026-12-31T21:36:42.562191+00:00
disposing 2026-12-31T21:36:45.377536+00:00
restored 2026-12-31T21:36:48.529006+00:00
local-complete 2026-12-31T21:36:48.532082+00:00
Trace 0 start begin entered 0 0
Trace 0 pod-watch begin entered 16239 16239
Trace 0 ready begin entered 16931 692
Trace 0 identity begin entered 17814 883
Trace 0 sample-one begin entered 17970 155
Trace 0 sample-two begin entered 19016 1045
Trace 0 driver-ack begin entered 19850 833
Trace 0 ack-sent begin entered 19853 3
Trace 0 retiring begin entered 26722 6868
Trace 0 removal begin entered 28526 1804
Trace 0 closed begin entered 78331 49804
Trace 1 start begin entered 0 0
Trace 1 pod-watch begin entered 15459 15459
Trace 1 ready begin entered 16154 694
Trace 1 identity begin entered 17017 863
Trace 1 sample-one begin entered 17173 155
Trace 1 sample-two begin entered 18261 1088
Trace 1 driver-ack begin entered 19145 883
Trace 1 ack-sent begin entered 19148 3
Trace 1 retiring begin entered 24730 5581
Trace 1 removal begin entered 26566 1835
Trace 1 closed begin entered 93140 66574
Trace 2 start begin entered 0 0
Trace 2 pod-watch begin entered 15442 15442
Trace 2 ready begin entered 16089 646
Trace 2 identity begin entered 16951 861
Trace 2 sample-one begin entered 17108 157
Trace 2 sample-two begin entered 18315 1207
Trace 2 driver-ack begin entered 19169 854
Trace 2 ack-sent begin entered 19172 3
Trace 2 retiring begin entered 43296 24123
Trace 2 removal begin entered 45273 1977
Trace 2 closed begin entered 139938 94665
```

## Original wrapper failure

The wrapper returned 3 before it could verify inventory. The separate proof helper also failed on a missing retired admission file. The independent checks below include the post-run inventory. Its digest matches the saved baseline.

### exercise.log

```text
Starting the approved single exercise with launch checks, no retries
Operator exit 0 verified restored inventory False
```

### exercise.rc

```text
3
```

## Separate restoration and retirement checks

### verify.log

```text
Bindings removed 4
Policies and quotas restored 6
Certificate requests gone 3 last expiry 2026-12-31T22:28:56+00:00
Original boot, no active owner or driver, no remaining input files, volume locked
Held reservation False
Completed 0 samples 7 verified removal
Completed 1 samples 5 verified removal
Completed 2 samples 27 verified removal
Both nodes and both browser checks passed. Delivery recorded.
Unit state inactive
```

### after

```text
PASS read-only registry identity, exact nine packages and qualification image digest
Operator records verified read-only, volume relocked
One Warren cluster in us-chi1, running dev-md, encrypted.
PASS node topology, Ready status, host network inventory and policy baseline
PASS signature, target and CA digest pinned, 17 live UIDs and contents, role rules, no extra grants, empty namespace workload, two agents, lock and relock
```

### teardown.log

```text
Verified temporary host installation removed
```

### host-after.log

```text
PASS receipt, locked idle users, tools, persistent directories and absent runtime paths
PASS prefix spent with completion and no ticket, no staging collisions, no active Warren system services
PASS temporary installation record absent and pull service inactive
```

## Evidence index

SHA-256 of the following original manifest is `d766d1d742b8512cb0148fccae6e27533c50ef2cb08046111617a10006513f37`. It includes private artifacts identified by relative names only. To check an included block, hash its exact UTF-8 content with its final newline and compare to its line below.

### closeout.sha256

```text
e3675264b6ca9df2af7a548608327a7b7262f37091785028f86738d1507e331f  STATUS.md
7bc67095c6368be4901fafaf127620ba65986ad234f5bb6a88c52977bb7eec73  assignment.json
7f7f68f2a24eb735ce2899a42fa628814a43dc06883e1d6714eec702e6c4084f  authority.md
725e998783b74a56289d172819fa4994fd67a56fb0a1e5fc1a8b2e09730f50a5  window.md
6f411225cf482985182d89fc8f4dd62124dc669a0ccd6b894964d63b1a6bf068  STEPS.md
b1fa04825b39de203baf41d801a04e4008b52dfcc57ac4b3d04d1553608f48ed  ready.sha256
ae4739fb9d70f25d5a716c34c1b88035ce4895aa535ff51f69f3f2abdb06d609  steps.sha256
4900af544563c4e45a0bf5e66c443c24cde1915d6ecc09fbb03702fe1407ffd1  preconditions.sha256
77e3e30a2875f7df58e8df3bceb7abd02a09d448bbdf081af6f7fed744d9ed8d  baseline
77e3e30a2875f7df58e8df3bceb7abd02a09d448bbdf081af6f7fed744d9ed8d  after
14fc03bba71a19b3924dde6258f773034271b9a59192c02b4cc6008b1b383ec5  audit.log
7355eff929fc15094ec28dcbbfa509f3ceee75ba83499d84ad768ae71634a29a  archive-audit.py
c51c92cfb94f159df9aa0ccb31cfcfe3b793396c89b34cd48eb409160420ae28  journal-read.py
8175bc575ba4f6cf453118f7b72d16e958ec47e975fc27e0af8080f985d1c072  events.log
19c5f23eca746182f55e2df87d0af32dd938a06060ad9e1b15581a97cdcaa7c1  verify.log
73921c4e4a794548cb8895e3d1fcf861ee534eb56cb117a4be8312d8a7ee0477  placement.log
611b0c9d870c281bdbf7a8c658b3b6160247ebae246bee9e1cf39cf2673ba761  prior.log
62bad266230418935014dc338adce5edcd4e329d82b4cdb52315d91c7099a7e0  host-after.log
9fa4783bf8344dcb873f272ae8a729b33a487a682d69ca0a8b4a49ccbd0573f0  teardown.log
d352b91230310e6d98557504b40228f9f3010fc50e9ff7097e9bd4b2ebd5f398  timeline.log
7093937ea1b8bac967772d8291e50f22ae3c36a3510e2ce975b1246b669656da  inspect.log
55f794f52e0a3c1bae09e332cf33bed830864e4f5cd2e9eca706ffa413c6a1fe  exercise.log
1121cfccd5913f0a63fec40a6ffd44ea64f9dc135c66634ba001d10bcf4302a2  exercise.rc
587baf5e3b5da87196e6cafe0a1dd78de75cbcb48e1e915172d6e4e4cc6ff639  exercise.start
00f72adb7b5d6a6cfad75920cea6dbea24a9fd6fab7997f74834115ad4e4d567  exercise.end
fad5fe8df1efeb1d679c26c5f76fd2454c8811034b2c98de8dec80cea66703c0  exercise.py
465177fd8658c76eb3d30a16ec24b030f563b4d27e1f2e5f82baa0bb75f4a035  proof.py
4b672229cb2c19db258305acb8f7d3ce1e4e97c58a572767b6f6d70c0912b876  proof.err
27d80eb13a41864522f90f64bf1a7877a24096e8edab556c07b115adf2fa373d  stage.log
01839262eb0721d1a8c061624c12a81cae1b0f4769e253ec4108aa0d4899ce35  ../archive-2c42f212/closeout.sha256
ceef732552334d889234f5ce7c5df71e3dd554c88549c5f2d59ecfa62e46e74b  ../rehearsal-a88528b4/verdicts.sha256
b4463ffed19a0261ef6e64faef68eebb50e0466b525611e6a49b04d6b222bc9e  ../early-setup-2c42f212/review.sha256
```
