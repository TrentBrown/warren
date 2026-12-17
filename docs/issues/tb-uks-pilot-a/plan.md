# Plan - tb-uks-pilot-a

**Feature:** tb-uks-pilot-a
**Created:** 2026-12-17
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)

## Strategy

Start from Warren 1c7ea7ec. Keep the four UKS resource declarations and the default add-on renderer unchanged. Isolate testing from the application profile, Playpen and live inputs. Write focused failure cases with Bun, implement the preview, then verify real mock output against the guide.

## Steps

- **P1.** Build an argument-free preview under deploy/upcloud and scripts/uks. Stage the locked module with a fixed mock test, limit environment and validate the emitted plan. Test malformed shape, CLI refusal, cleanup and isolation with sentinel files. **Advances:** R1.
- **P2.** Pass the mock output to the local renderer. Reuse inspectAutoscaler and check inventory, service account and token binding. Test changed flags and unexpected resources. **Advances:** R2.
- **P3.** Add a namespace and synthetic fixture with required anti-affinity and bounded resources. Test altered workload inputs, show conditional expectations and wire the rehearsal into check-uks.sh. Run the complete offline regression suite. **Advances:** R3.
- **P4.** Write and link the guide and evidence form, tracing AC4 control by control including encrypted single-writer recovery, recorded pre-spend read-only plan and access review, and the four-hour first-charge deadline with two hours reserved. Separate required approvals from future measurements, explain Playpen dependencies and verify the diff against the no-live boundary. **Advances:** R4.

## Verification

Check the standalone run, mock provider output, integrated preview, repository hook including coverage, code health, dependency scan, both reviewers and hosted CI. Verify evidence against the reviewed commit. No live action or merge.
