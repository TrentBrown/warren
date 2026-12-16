# Plan - tb-uks-rehearsal

**Feature:** tb-uks-rehearsal
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)
**Created:** 2026-12-16

## Inputs

The approved design and validated spec define one offline rehearsal. No live deployment.

## Strategy

Keep the rehearsal beside the existing UKS preview. Use real renderers, Warren's pod builder, admission logic and HTTP error mapper. Keep time, workers and workload states local to the rehearsal. Do not alter the coordinator CLI or production controllers.

## Steps

- **P1.** Set the example and mock assertion to 2–10. Add a local overlay with synthetic versioned images and author identity. Build a Bun entry point with fixed inputs and strict plan mode. Render the overlay and autoscaler locally. Connect the mock preview workflow to the same command. **Advances:** R1, R2.
- **P2.** Extract the reviewed fields from parsed documents. Verify namespaces, Services, Postgres, references, scale and quota. Feed literal environment values to the runtime pod builder. Add targeted negative mutations. **Advances:** R1, R2, R3.
- **P3.** Exercise admission against in-memory pod snapshots and the existing error mapper. Track work by ID under a virtual clock, simulate workers, enforce limits and verify bounded retries with explicit saturation fixtures. **Advances:** R4, R5.
- **P4.** Test the assembled command and negative cases, integrate checks in CI, and document usage and later operational gates for backup, restoration, rollout, failures, cleanup and inventory. **Advances:** R1, R2, R3, R4, R5, R6.

## Verification

Exercise the standalone command without credentials, fail on simulated misconfiguration and run the mock UKS preview. Test control and run pod shapes, time boundedness, explicit refusal and accounting. Run Warren's quality checks and obtain independent assessments. Require CI, Docker build and UKS preview on the candidate.

**Final step:** Evaluate R1–R6, explain the offline observations and identify the live evidence still needed.
