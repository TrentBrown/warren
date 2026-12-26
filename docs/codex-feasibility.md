# Could Warren run Codex workers?

Research for [issue #11](https://github.com/TrentBrown/warren/issues/11).
Source snapshot and access date 2026-12-26.

**Technically feasible. Keep dispatch off.** A public Warren fork has integrated
the Codex CLI through the worker interface. OpenAI documents
non-interactive use. For a future trial on trusted code, evaluate Platform API
access first. If the job needs ChatGPT workspace controls, evaluate a dedicated
workspace identity. Do not turn a personal subscription into a shared worker pool.

This review covers public documents and source. It includes no sign-in, live
worker test, account determination or legal clearance.

## What already exists

At [`b864ef36`](https://github.com/TrentBrown/warren/tree/b864ef36438c58f3935fac86bac10a84a4e9597a),
the [registry](../src/runtime/adapters/index.ts) contains Pi and Claude Code.
The [coordinator plugin](coordinator-skill.md) lets a Codex session direct
Warren workers. The worker still runs a registered harness. Selecting an
OpenAI model in another harness would also leave that harness in control.

The clearest precedent is [fork issue #17](https://github.com/namphuongtran/warren/issues/17)
and its [merged PR #48](https://github.com/namphuongtran/warren/pull/48)
(2026-11-21). I inspected the following files at fork commit `ee4dd6d2`.

| Worker concern | What the fork does | What Warren would still need to prove |
| --- | --- | --- |
| Launch and intervention | Its [adapter](https://github.com/namphuongtran/warren/blob/ee4dd6d2eeb13c2726725575864e0250a50f027c/src/runtime/adapters/codex.ts) sends the prompt and queued instructions once over stdin. Its [tests](https://github.com/namphuongtran/warren/blob/ee4dd6d2eeb13c2726725575864e0250a50f027c/src/runtime/adapters/codex.test.ts) exclude mid-turn steering. | Show that limitation to operators. Check cancellation, process exit and recovery on each intended runtime. Resuming a session starts another turn. |
| Events and cost | Its [parser](https://github.com/namphuongtran/warren/blob/ee4dd6d2eeb13c2726725575864e0250a50f027c/src/runtime/adapters/parsers/jsonl-codex.ts) maps items and turn outcomes to Warren events and prices token counts when it knows the model. | Test missing or duplicate terminal events, provider errors and redaction. A final token count comes too late to enforce a mid-turn spend cap. Unknown prices must not count as zero. |
| Isolation | The fork relies on the outer sandbox and disables inner protections. Its [credential helper](https://github.com/namphuongtran/warren/blob/ee4dd6d2eeb13c2726725575864e0250a50f027c/src/runtime/adapters/codex-credentials.ts) can copy a host login when API keys are absent. | Reject implicit fallback. Prove isolation from repository commands, hooks, other runs and exported artifacts. A private home alone cannot protect a credential from code running as its owner. |

OpenAI's [non-interactive CLI guide](https://learn.chatgpt.com/docs/non-interactive-mode)
documents `codex exec`, a read-only default, JSON Lines events, usage and resume.
These fit the [adapter contract](../src/runtime/adapters/types.ts) for spawning
and parsing. The fork adds parser context and credential hooks beyond this
checkout. Treat it as a design reference. No fork code or tests ran here.

### Search limits

I paged through the [upstream forks](https://github.com/jayminwest/warren/forks)
via GitHub's forks API. Of 102 listed entries, 99 resolved as public repositories
in GraphQL. I checked default-branch file names under `src/runtime/adapters/`
and searched its `index.ts` for `codex`, ignoring case. Of 44 available registries,
one registered Codex. The other 55 resolved forks lacked that registry at that
path. A branch-name search for `codex` also returned names about a formatter
and PR length. Names alone do not demonstrate worker support.

I searched open and closed issues and PRs with `codex in:title,body` in
[upstream](https://github.com/jayminwest/warren),
[the parent fork](https://github.com/luantaraschi/warren),
[this repository](https://github.com/TrentBrown/warren) and
[the implementing fork](https://github.com/namphuongtran/warren).
I found the worker change above and a separate [coordinator change](https://github.com/TrentBrown/warren/pull/33)
here. I found no corresponding worker proposal in the upstream or parent results.
This search can miss older layouts, other branches, comments, inaccessible forks
and changes under other names.

## Which access path fits?

| Path | What OpenAI documents | Decision for Warren |
| --- | --- | --- |
| Platform API | The [authentication guide](https://learn.chatgpt.com/docs/auth) recommends API keys for programmatic CLI use. API billing and data settings apply separately from a ChatGPT plan. The [CLI environment reference](https://learn.chatgpt.com/docs/config-file/environment-variables) also describes federated workload identity inputs. | Evaluate a scoped project identity first. Verify CLI version, federation support and organization policy before relying on short-lived credentials. Keep keys out of job-wide environments and child tools. |
| Personal ChatGPT sign-in | The CLI can reuse saved sessions. The [advanced CI guidance](https://learn.chatgpt.com/docs/non-interactive-mode#authenticate-in-automation) expressly excludes public or open-source repositories from the saved-account workflow. | Reject that workflow for this public project, even on a private runner. Do not distribute a login cache to pods, share a seat or assume that headless login permits unattended pooling. |
| Managed workspace automation | The [access token guide](https://learn.chatgpt.com/docs/enterprise/access-tokens) covers Business and Enterprise trusted local automation. Personal tokens act as their creator. Token creation and local Codex access are separate permissions. [Workspace service accounts](https://learn.chatgpt.com/docs/enterprise/service-accounts) provide non-human identities on eligible pay-as-you-go plans, separate from API project accounts. | Consider only if workspace controls are necessary. Check plan, admin grants, identity owner, permitted repositories, audit, expiry and revocation. Keep public CI and untrusted fork jobs out. Confirm eligibility for the exact workload. |

### Terms that affect the decision

- The individual [Terms of Use](https://openai.com/policies/terms-of-use/)
  (effective 2026-01-01) restrict account sharing, automated extraction of data
  or output, and circumventing limits or safeguards. Separate terms apply in
  the EEA, Switzerland and UK. The CLI's automation features alone do not settle
  whether a particular subscription covers collecting results for other users.
- The [Services Agreement](https://openai.com/policies/services-agreement/)
  (effective 2026-01-01, §§2.2 and 3.1–3.3) permits API integration into customer
  applications subject to its conditions. It restricts sharing individual
  logins, transferring API keys to third parties, extracting data outside
  permitted channels and bypassing usage limits. Check the actual agreement
  and order form for the organization.
- The [Service Terms](https://openai.com/policies/service-terms/)
  (updated 2026-12-14, §§1 and 4) require documented API use and flag possible
  third-party licenses on generated code. Review outputs before delivery.
  These provisions do not establish a Warren-specific concurrency allowance.

## Before reconsidering dispatch

[Issue #50](https://github.com/TrentBrown/warren/issues/50) was open with no
comments at review time. Its proposed checks separate provider limits from
worker capacity. I found no approved Codex usage policy there. Leave pricing
scenarios, cross-project admission rules and the trial decision with that work.

1. Have the operator identify the contracting entity, permitted users, repository
   trust, data retention, budget and accountable reviewer. Resolve ambiguous
   unattended use, output collection, repository eligibility and parallel use
   with the provider or contract owner before proceeding.
2. Require offline evidence that repository-controlled scripts cannot read or
   reuse worker credentials. Include logs, event streams, Git delivery, retries
   and cleanup. Deny jobs that lack a verified isolation boundary.
3. Require separate approval even for one supervised job. Before adding parallel
   jobs, define a shared limit across projects for the provider and account.
   Stop new admissions on authentication failures, throttling or account warnings
   until the designated operator clears the cause. Do not rotate identities to
   evade limits.

Recheck the linked guidance and applicable contract before a future decision.
