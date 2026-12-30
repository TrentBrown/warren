# Design — Warren issue 37

## Problem

The coordinator uses a shell helper to run the attached CLI, scrape the
spawn record, and terminate the local tail. Warren's server already owns
the worker after accepting the create request.

## Intent

Make the normal CLI able to dispatch without attaching. Return an
unambiguous handle for subsequent status, tail and coordinator operations.

## Chosen shape

- Add a `warren run --detach` flag. Share usage checks, probe, request
  construction and dispatch options with the existing command. Keep all
  existing attached output, event streaming, terminal polling and exit behavior.
- When the detached create acknowledgement includes a valid run ID,
  exit 0 with one JSON result containing `runId` and `detached: true`,
  or retain the standard spawn acknowledgement in NDJSON and pretty modes.
  Open no run event, status poll, cancellation or other post-launch request.
- Keep one POST with a 120-second detached acknowledgement bound. Propagate
  ordinary API refusals with the established CLI error contract. For lost,
  timed-out or unusable acknowledgements and ambiguous HTTP responses,
  report a nonzero `dispatch_uncertain` error and tell the operator to
  check existing runs before another dispatch. The server owns any run
  already accepted.
- Make the shared coordinator skill check local run help before its
  ungoverned dispatch and use the native JSON result. Retire the dispatch
  helper and its specific checks. Regenerate both Claude Code and Codex
  packages from the shared source. Keep governed dispatch and the workflow
  wait helper.
- Use a disposable loopback HTTP fixture, command-level tests and local
  plugin installation smoke checks.

## Alternatives considered

The interview records decisions D1–D3. The server API and its dispatch
lifecycle already support this flow, so no server capability negotiation
is needed.

## Constraints

Work from current origin/main, preserve unrelated work, and deliver a
ready unmerged PR. Full GateReeve rigor and goal autonomy apply. Use
disposable fixtures and no real workers, production operations, live
infrastructure, merges, waivers, releases or extra delegates.
