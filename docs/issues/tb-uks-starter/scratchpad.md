# Decision Scratchpad - tb-uks-starter

**Feature start:** 2026-12-17

## 1. Preview input

- **Question:** How should the preview demonstrate actual pilot scaling bounds?
- **Answer:** Extract the mocked add-ons output and check the rendered deployment against independent expectations for the pilot.
- **Answered by:** agent
- **Options:** A standalone renderer fixture or the output produced by the pilot mock.
- **Decision:** Reuse the local rehearsal renderer and autoscaler checks with a separate maximum of three. Keep the example's maximum of ten.
- **Reversibility:** The preview is local and can be rerun against the same locked provider.

## 2. Cost comparison

- **Question:** Which storage assumptions make the cost comparison reproducible?
- **Answer:** Preserve the earlier comparison's PVC allowance, show separately priced Cloud Native resources and count the Starter bundle once.
- **Answered by:** agent
- **Options:** Compare only compute or estimate the whole baseline with explicit exclusions.
- **Decision:** Show the whole baseline and require billing and disk checks before a deployment decision.
- **Reversibility:** Replace the estimates with confirmed account rates during a new preflight.
