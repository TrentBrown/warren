# Decisions - tb-relay-image-pull

**Feature start:** 2026-12-20

Permanent record of decisions promoted from `scratchpad.md`.

---

## Keep transport stopped during pull qualification

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Replace the probe plan before approval if runtime evidence cannot separate the pull from startup. Keep the rehearsal closed.

**Blast Radius:** Operator procedure only

Plan one restricted Pod at a time with a verified absent executable override, no transport identities and an independent cleanup check. Require a pull receipt before the expected start failure.

**Triggered by:** Each image needs attributable evidence without executing the transport.

**Alternatives considered:**
Starting the relay adds enrollment and network dependencies. Direct node downloads miss Pod credential selection.

**Promoted:** 2026-12-20.
