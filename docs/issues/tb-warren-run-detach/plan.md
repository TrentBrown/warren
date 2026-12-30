# Plan — Warren run detach

**Feature:** `tb-warren-run-detach`
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)
**Created:** 2026-12-15

## Strategy

Use the existing client create operation and split at acknowledgement. Apply
bounded acknowledgement and uncertainty classification only in detached mode.
Prove shared request behavior through the real CLI and a disposable HTTP fixture.

## Steps

- **P1.** Wire CLI detach and update the JSON contract and reference. **Advances:** R1, R2, R3.
- **P2.** Prove success, refusal and uncertainty with fixture requests, including a delivery-unknown transport failure and a shortened deadline against the 120-second production default both before headers and after headers with an incomplete body. Assert the redirect target is never requested and run attached regression tests, adding a focused assertion where the current suites miss a promised behavior. **Advances:** R1, R2, R3.
- **P3.** Update coordinator skill source, retire the helper, regenerate and validate both packages. **Advances:** R4.

## Verification

- **Final step:** Execute the repository quality suite and both-harness plugin
  smoke. Prepare one final candidate from the pinned base, run required
  GateReeve checks and paired reviews, observe normal checks produced by the
  authorized PR on its exact head, and publish the summary on a ready unmerged
  PR closing Warren issue 37. Feature tests use disposable local fixtures.
  Hosted qualification observes the repository’s existing PR checks without
  provisioning infrastructure or dispatching Warren workers.
