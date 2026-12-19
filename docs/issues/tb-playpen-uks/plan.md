# Plan - tb-playpen-uks

## Inputs

Use the interview, approved design and spec in this directory. Preserve the existing local provider, forge, locked profile and original synthetic harness.

## Strategy

One feature candidate. Isolate synthetic placement before normal spawn, restrict communication and correlate the durable lifecycle. Test each layer with disposable data.

## Steps

- **P1.** Implement the profile, pod and external client. **Advances:** R4, R5.
- **P2.** Add durable owner, events, callbacks, reconciliation, cleanup and failure tests. **Advances:** R2, R3, R4.
- **P3.** Wire server, manual API and console selection. Guard retries and recovery. **Advances:** R1, R2.
- **P4.** Render locked policy, document operations and rehearse the actual worker offline. **Advances:** R5, R6.
- **P5.** Run focused and full checks, UI checks, hosted CI and independent assessment. **Advances:** R1, R2, R3, R4, R5, R6.

## Verification

Run the repository hook, rendered smoke and focused integration tests. Require full acceptance without waivers. Check PR label and auto-merge state. Stop before merge.
