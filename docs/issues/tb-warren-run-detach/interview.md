# Interview — Warren issue 37

### D1. What should detached success report?

- **Answered by:** agent
- **Options considered:** Return a terminal JSON result or only the existing spawned progress record.
- **Decision:** Return one JSON result with `data.runId` and `data.detached`. Keep the existing NDJSON spawn line and pretty confirmation in those modes.
- **Reversibility:** The record shape becomes a published CLI contract. Settle it before release.

### D2. How should an unconfirmed dispatch be handled?

- **Answered by:** agent
- **Options considered:** Wait indefinitely, automatically retry, or bound the acknowledgement wait and surface uncertainty.
- **Decision:** Carry forward the helper's 120-second acknowledgement bound for detached launches. Make one POST and give reconciliation guidance if a timeout, transport failure, incomplete success or ambiguous HTTP response prevents confirmation. Preserve actionable API refusal details for ordinary client errors.
- **Reversibility:** The timeout and error classification can be adjusted independently of attached behavior. The CLI cannot undo a dispatch that the server already accepted.

### D3. How should both coordinator packages handle older CLIs?

- **Answered by:** agent
- **Options considered:** Retain the shell helper as a fallback or require CLI support for native detach in both packages.
- **Decision:** Require native detach. Check local help before dispatch and point users of older CLIs to the setup doc. Keep the governed path and workflow wait helper.
- **Reversibility:** Both packages are generated from one skill source, so compatibility instructions can be updated together.
