# Branch Tracker - tb-uks-preflight

**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Issues:** [issues.md](issues.md)
**Created:** 2026-12-16

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|---|---|---|---|
| R1 | Pinned build evidence | Local checks passed | Provisional | P1 |
| R2 | Capacity and price | Current account and placement evidence incomplete | Blocked | P2 |
| R3 | Private inputs | Directory rehearsal passed, real inputs incomplete | Blocked | P3 |
| R4 | Registry | Anonymous access denied, authenticated evidence required | Blocked | P4 |
| R5 | Handoff | 16 GiB no-go recorded | Pending | P5 |

## Review Log

Independent design review passed after clarifying repeat publication and artifact identity.

Planning round six raised checkout isolation, verifying all current tags before a write, and the distinction between an accurate no-go handoff and a passing operational preflight. The revised criteria passed validation.

The operator authorized continuing at round seven. Rounds seven through ten clarified the order of registry checks, source binding for existing images, read-only success, private evidence, grant denials, separate time and spending limits, independent checks and local regression requirements. Round eleven made a blocked preflight incompatible with ready delivery throughout the plan.

Planning review passed in round twelve with no blocking findings. GateReeve recorded implementation authorization under goal autonomy. Operational acceptance and final review remain outstanding.

[Preflight evidence](preflight.md) remains a no-go. The operator inputs and authenticated checks are incomplete. Keep PR #45 in draft and recheck against the pinned revision before a decision.

## Starter resumption · 17 December 2026

After the owner authorized merging #46 and resuming the live preflight, the separate worktree incorporated main at 78a14053. The [earlier report](preflight-106dbe9e.md) remains historical. Independent review of the amended spec passed and GateReeve authorized implementation. The amendment requires worst-case co-location evidence, authenticated owner visibility and a verified draft handoff.

The [8 GiB report](preflight-78a14053.md) records the regression checks, corrected local image checks, successful limited account and registry reads and outstanding operator controls. No release tags were written. R2–R4 remain blocked. Keep PR #45 in draft. Full operational acceptance and provisioning remain outstanding.

## Directory and archive protection · 17 December 2026

Independent planning review identified ambiguous draft staging order and a missing wrong-store case. After requiring verified storage before every draft and explicit missing and substituted store tests, the second review passed. GateReeve recorded the amendment and validated the spec. See the [rehearsal results](preflight-78a14053.md#encrypted-directory-and-backup-rehearsal--17-december-2026-utc). The synthetic checks passed. R3 remains blocked on actual operator and recovery evidence. R2 and R4 are unchanged.

## 16 GiB Starter resumption · 17 December 2026

The operator authorized merging #47 and resuming #45. The pinned release is a9a3e238. The first independent planning review required release-specific publication clearance. After that correction the next review passed. Specification lint identified ambiguous wording about publication. Clarifying the GHCR upload requirement passed a third independent review, formal amendment, validation and the implementation check.

The [16 GiB report](preflight.md) records local release, placement and encrypted fixture checks. R1 has local evidence. R2–R4 remain blocked. R5 requires a verified open draft with the outstanding items and a recorded park. No operational acceptance or ready delivery.
