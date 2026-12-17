# Decision Scratchpad - tb-uks-pilot-a

**Feature start:** 2026-12-17

## Synthetic workload and observation windows

- **Question:** How should Pilot A exercise the scheduler without external activity?
- **Answer:** Use three inert pause containers, pin the Linux amd64 manifest from the public pause 3.10.1 index, deny network traffic and reserve one CPU, 4 GiB of memory and 10 GiB temporary space each.
- **Answered by:** agent
- **Options:** Use mutable public tags, publish a private worker or reference an immutable public manifest. Allow a single open-ended wait or bound each phase.
- **Decision:** Use the digest with pre-spend verification and phase limits of 30, 15, 30 and 40 minutes. The earlier global stop always wins.
- **Reversibility:** Revise the fixture and verifier together or shorten the observation windows before a future approval. No installation follows.
