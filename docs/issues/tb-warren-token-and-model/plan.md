# Plan - tb-warren-token-and-model

**Feature:** `tb-warren-token-and-model`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-04

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

warren#6 first, as its own commit; then warren#7 as a second commit. Test
first where a seam exists: write the failing leak test, then scrub. Focused
`bun test` runs while iterating, then one `bun run check:all --bail` on the
final inputs (the repo's validation discipline), then one PR.

## Steps

- **P1.** Export `scrubSecretText` from `src/observability/event-scrub.ts`
  reusing `SECRET_PATTERN`; unit tests. **Advances:** R4.
- **P2.** `workspace-init.ts`: thread the token into `gitOrThrow`, scrub its
  message, scrub the repo-cache fallback warning and the top-level print.
  Tests: a direct-clone failure and a mirror-clone failure and a
  mirror-fetch failure, each with an unknown-shape held literal of at least
  12 characters in argv (auth URL) and in stderr (as userinfo and bare), plus
  a direct-clone case with a `ghs_`-shaped token. **Advances:** R1, R2.
- **P3.** Scrub the remaining FM2 sites (k8s finalize-collect and salvage,
  reap pr-context and salvage, projects clone and refresh, close-child-seed,
  target-branch, local finalize and finalize-governed) with the held
  credential; a leak test per site, driven through the site's injected
  spawn, exec or git runner (add a seam where a site has none). **Advances:** R3.
- **P4.** Commit warren#6.
- **P5.** `claude-code.ts`: `--model` from trimmed `frontmatter.model`;
  tests. **Advances:** R5.
- **P6.** `RunsRepo.setModel` (body in a sibling module, short delegate in
  `runs.ts`), `src/runs/stream/observed-model.ts`, bridge call; tests for
  the write and no-write cases and the cost source. **Advances:** R6, R7.
- **P7.** Dockerfile pins to 2.1.329 with the bump comment.
  **Advances:** R8.
- **P8.** Commit warren#7; run `bun run check:all --bail`; open the PR.
  **Advances:** R9.
- **P9.** Comment the PR link and head SHA on gatereeve#219, warren#6 and
  warren#7; refresh the comments if the head moves before the PR is ready.
  **Advances:** R10.
- **P10.** Mark the PR ready for review (not draft) against `main`; never
  merge. **Advances:** R11.

## Verification

- Focused tests per step; final `bun run check:all --bail` captured to a log
  with its exit status; hosted CI on the PR head.
- **Final step:** Run full rubric evaluation and produce the completion report.
