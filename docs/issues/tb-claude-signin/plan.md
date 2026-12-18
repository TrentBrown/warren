# Plan - tb-claude-signin

## Strategy

Build a local simulation first. Drive it from a separate Vite HTML entry using Warren's React controls and theme. Keep it outside the application graph and leave production configuration untouched.

## Steps

- **P1.** Define fresh run, pod UID and attempt bindings. Test the launcher result projection and pure transitions with explicit time, replacement, cancellation and replay. **Advances:** R2, R3, R4, R5.
- **P2.** Present one waiting run, a separate simulated launcher, outcome controls and a way to start a new demonstration. Wire timers. Exercise phone and desktop in both themes with Playwright. Verify no application traffic or production entry. **Advances:** R1, R2, R4, R5.
- **P3.** Write an operator walkthrough with trust boundaries and provider decisions. Reconcile it against rendered states and the current worker path. **Advances:** R5.

## Verification

Run focused Bun tests, type and build checks, Playwright against the local fixture and Warren's rendered checks. Run the full gate via the commit hook. Evaluate the complete rubric on the pinned change.
