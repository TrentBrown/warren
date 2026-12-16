# Decision Scratchpad - tb-uks-readiness

**Feature start:** 2026-12-16

## 1. Public server distribution

- **Answered by:** agent under goal autonomy
- **Options:** Require three private repositories or check visibility by image role.
- **Decision:** Accept the final planning finding F1 risk for the public server only. The existing GKE workflow distributes the server publicly for Compose users. Require authenticated success on every exact tag and independent anonymous denial for both workers. Reject inconclusive anonymous results. Test public, private and ambiguous responses.
- **Reversibility:** Tighten the server requirement if distribution policy changes.

## 2. Operational evidence

- **Answered by:** agent
- **Options:** Prepare a synthetic pilot and explicit operator checks or infer real account details from this host.
- **Decision:** Use synthetic data only. The original profile is an external input. Require local render and file checks before any opt-in network requests. Keep the state location and spending limits inert.
- **Reversibility:** Operators can prepare a new kit from updated inputs.
- **Remaining uncertainty:** No registry publication, account access, live pulls, cluster creation, billable use, real agent job or recovery exercise was authorized.
