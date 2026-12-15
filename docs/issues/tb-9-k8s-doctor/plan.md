# Plan - tb-9-k8s-doctor

**Feature:** `tb-9-k8s-doctor`
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)
**Created:** 2026-12-15

## Inputs

The validated spec controls acceptance. The design and interview fix the existing-subject and no-provisioning boundaries.

## Strategy

Separate CLI presentation from observation and decision logic. Use Warren's Kubernetes constants, wire states, SDK and token helper. Execute bounded fixed programs through kubectl without a shell. Keep machine-generated diagnostics narrow so failures reveal no raw responses. Test with simulated resources and a local HTTP server.

## Steps

- **P1.** Register the nested command, validate input, preserve existing modes, add the JSON contract and generated docs. Exercise command boundaries. **Advances:** R1, R6.
- **P2.** Build bounded kubectl and loopback HTTP adapters. Check run states, scoped terminal rejection, pod and fixture identity, placement and continuity. Test mismatches, timeouts and sanitized failures. **Advances:** R2, R5.
- **P3.** Implement in-container observations, positive controls and network checks. Evaluate runtime and image evidence using real pod shapes. Cover denial distinctions and false-pass cases. **Advances:** R3, R4.
- **P4.** Connect the report, add an offline end-to-end CLI rehearsal and document the future operator workflow including fixtures, limits and cleanup. **Advances:** R1, R2, R3, R4, R5, R6.

## Verification

Run focused tests with synthetic kube responses, local process fixtures and loopback HTTP. Run the full Warren gates on final inputs. No deployment, dispatch, real credentials or cloud tests.

**Final step:** Evaluate R1–R6 and report the offline results and pending live validation through GateReeve.
