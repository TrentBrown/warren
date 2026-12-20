# Spec - tb-relay-image-pull

**Feature:** tb-relay-image-pull
**Created:** 2026-12-20

## Summary

Make the offline relay renderer select a single local pull reference without changing admission, activation, or credentials. Document the separately authorized operational path.

## Definition of Done

The global Definition of Done in the software development workflow applies.
Use synthetic tests, offline structural schema validation of the rendered Deployment, Warren's quality checks and hosted CI. Keep operational data and the separate private approval packet outside source and review. No cluster, registry, credential, account, network configuration, deployment or runtime action is part of implementation or acceptance.

## Failure model

Handle a single raw public JSON document with a valid fixture contract and optional exact pull name. Malformed, duplicate, unexpected, mismatched and private fields must fail closed through the CLI with no manifest or input echo. The renderer cannot establish ownership, expiry, registry access, effective admission, quota, cache state or network reachability. Operators must block staging and tests when independent evidence or approval is missing. Live qualification remains pending.

## Acceptance Criteria

- **AC1.** Omission preserves the locked output. Either reserved name selects only one namespace-local reference on the stopped relay Pod template. The two distinct role-specific digest pins and image pull policies remain intact.
- **AC2.** Reject invalid names, transport aliases, multiple references, credential fields, ambiguous JSON, wrong image roles, mutable or repeated digests and different registry or parent paths on opt-in. Errors are generic and stdout is empty.
- **AC3.** Neither mode emits a Secret, exposes the reader to containers, adds account grants, changes networking or relaxes quotas. Worker admission continues to prohibit pull references and the client and worker inputs reject the relay option.
- **AC4.** Explain the locked baseline, separate quota proposals, access boundaries, approval, secure delivery, expiry, renewal, removal and recovery with no credential content.
- **AC5.** Document a future two-image by two-node validation plan with attributable cold pulls and refusal controls, explicitly separate from offline checks and transport activation.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 relay contract | Omission has no pull reference. Each fixed name adds exactly one local name to the zero-replica relay template. Both pinned images keep `Always`. The Deployment passes offline structural schema checks. | Missing structural proof, altered defaults or extra changes fail. | Synthetic whole-List comparison, image assertions and offline Deployment schema verification. |
| R2 | AC2 rejection | Invalid inputs from AC2 return nonzero, no stdout and a fixed CLI diagnostic. | Accepting a listed case or reflecting input fails. | Negative raw stdin and image parser tests. |
| R3 | AC3 isolation | Only the template reference differs. No Secret object, container access, service account grant, token automount, quota or network change. The worker prohibition remains and both other contracts reject the option. | Expanded access, changed policy or untested isolation fails. | Synthetic renderer, worker and client tests and scoped diff. |
| R4 | AC4 lifecycle | Guidance separates zero baseline, one reader, optional overlap and two transport Secrets, protects Secret and workload permissions, and covers approval, delivery, expiry, rotation, revocation and rollback. | Missing control, implied live approval or exposed credential fails. | Operator guide and scope inspection. |
| R5 | AC5 future validation | Four explicit cases require per-node cold evidence, reader attribution, denial checks, safe probe limits and cleanup, with live verification pending. | Missing case, accepting cache hits or relying only on Pod success fails. | Operator validation plan and approval checklist. |

## Changes

Initial specification.
