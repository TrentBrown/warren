# Spec — Warren run detach

**Feature:** `tb-warren-run-detach`
**Created:** 2026-12-15

## Summary

A caller can dispatch a run and immediately use its confirmed ID without
waiting for work to finish. The coordinator does this in both harnesses.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin,
and boundary reviewers receive it with the review packet.

## Failure model

Usage and failed probes stop before dispatch. Definite API refusals retain
their existing codes and nonzero exit status. A timed-out acknowledgement,
transport loss after a create attempt with unknown delivery, HTTP gateway or server failure, or missing usable
ID leaves launch uncertain and needs reconciliation. A detached invocation
makes one create request and never automatically retries. An older CLI must
be detected before the coordinator attempts native ungoverned dispatch.

An acknowledged ID at `run.id` is usable exactly when it is a string
matching `^[A-Za-z0-9_-]+$`. A missing value, number, empty string or
whitespace-only ID is an uncertain launch. The detached acknowledgement
deadline is 120 seconds from the create attempt through reading the complete response and parsing its ID, including a body that stalls after headers. HTTP 4xx responses are refusals except 408 and
499, which are uncertain like 5xx and 3xx responses. The detached create
request does not follow redirects.

## Acceptance Criteria

- **AC1.** `warren run --detach` sends the normal create body. Once the server confirms a usable ID it exits 0 without any request after the create. JSON emits exactly one `warren.cli/v1` `result` with the ID at `data.runId` and `true` at `data.detached`. NDJSON emits the standard single `run.spawned` record and pretty mode emits the standard dispatch confirmation with the same ID.
- **AC2.** Usage and pre-dispatch probe failures keep existing exit behavior. Definite API refusal retains its structured code, hint where present and exit status. Once the create is attempted, failures with unknown delivery or acceptance, including a 120-second acknowledgement deadline, emit a nonzero `dispatch_uncertain` failure, with guidance to run `warren runs --json` to inspect existing runs before dispatching again, and with no success record or retry.
- **AC3.** Without the flag the current attached JSON and NDJSON records and pretty output, stream behavior, post-stream terminal resolution, and exit mappings remain compatible.
- **AC4.** The shared coordinator skill uses native detached JSON, reads `data.runId` and requires a local help check before ungoverned dispatch, stops that dispatch if help lacks the flag or fails, directs the operator to the CLI setup instructions in `docs/coordinator-skill.md`, and tells operators how to reconcile uncertainty. Both generated packages match the source and load. The dispatch helper is retired; governed workflow commands still run through their existing paths.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 detached acknowledgement | Prove all three modes in separate fixture invocations. JSON emits exactly one `warren.cli/v1` result with the fixture ID at `data.runId` and `true` at `data.detached`. NDJSON emits exactly one standard `run.spawned` record with that ID. Pretty emits exactly one standard dispatch confirmation line with that ID. Each exits 0 with only the health probe followed by one create POST. Existing dispatch fields are forwarded. | At least one required pass observation is missing, including the acknowledgement shape, ID, exit status, dispatch fields or the exact ordered request log. The probe must precede the create. | Loopback CLI tests assert exact stdout record or line count, output contents, exit status and request sequence independently in JSON, NDJSON and pretty. Rescue/options tests assert the create payload. |
| R2 | AC2 dispatch failures | Bad usage exits 2 without requests. A failed pre-dispatch health probe exits 3 without a POST. Definite refusals preserve established error values and exit codes, with exactly one create attempt and no redirect or retry. Invalid or missing ID, delivery-unknown connection failure, acknowledgement deadline, HTTP 408, HTTP 499, 5xx and redirects each yield exactly one error record with code `dispatch_uncertain`, no result, and exit code 1, with guidance to use `warren runs --json` to inspect existing run records before retrying, and exactly one create attempt after the initial probe. Use the client-side transport call log when delivery is unknown and the server request log for delivered requests. Redirect fixtures include 303 and 307 with a same-fixture Location. The target receives zero requests of any method. The CLI default bounds reading the complete create acknowledgement at 120 seconds, including after response headers have arrived. | At least one required pass observation is missing, including the existing usage or probe exit code or its request limit, refusal diagnostics, the 120-second default, or the uncertainty error, guidance, or exact two-request sequence. A request to a redirect target fails this row. | CLI and client fixtures comparing usage exit 2, probe exit 3 and uncertainty exit 1 with the exact error record and no result, covering refusal, connection loss during create, malformed acknowledgements including whitespace-only IDs, exact request logs including zero requests at the redirect target, and actual abort on a shortened deadline both before headers and when the server sends headers and partial JSON then stalls before sending the ID, plus source inspection of the production 120-second default. |
| R3 | AC3 attached compatibility | Passing attached tests cover JSON and NDJSON spawn and terminal records, pretty confirmation and terminal output, cursored events, terminal polling and status mapping including tail failures. | A listed behavior changes, its evidence is absent, or its regression test fails. | Existing attached CLI tests and repository quality checks. |
| R4 | AC4 coordinator parity | Both harness packages use the shared native command, require a successful local help exit and a listed `--detach` flag before ungoverned dispatch, stop dispatch if either condition fails (including failed help with the flag present), direct the operator to the CLI setup in `docs/coordinator-skill.md` after either failure, read `data.runId` from the result, instruct the operator to list existing coordinator run records with `warren runs --parent "$CRD" --json` before considering a retry after uncertainty, preserve governed dispatch and the workflow wait helper, and load in local smoke. The source and both packages omit the dispatch helper, and its specific guard branches and tests are removed. | At least one required pass observation is missing for either package, including the exact ID field, stop and setup-document pointer on either preflight failure, existing run-record lookup, and absence of the retired dispatch helper and its specific checks. | Generated parity, command contract checker, local smoke for both harnesses and direct inspection of each shipped instruction for preflight success, missing flag and a failed help command even if output mentions the flag, the setup-document pointer, the `data.runId` extraction, and the coordinator run-record lookup after uncertainty. Inspect the source and generated package listings for helper removal and the guard and test diff for removal of helper-specific checks. |

## Changes

Initial specification. Planning tightened the acknowledgement shape, usable IDs, request counts, deadline, HTTP and transport errors, attached pretty output and coordinator preflight.
