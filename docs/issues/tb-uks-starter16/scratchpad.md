# Implementation decisions - tb-uks-starter16

## 1. Keep the generator and the headroom check aligned

- **Question:** Should the profile and probe each hardcode the new totals?
- **Answer:** Use a shared pilot definition for the plan identifier and the maximum worker count. Keep literal expected values in tests.
- **Answered by:** agent
- **Options:** Duplicate the values, parse the identifier or generate it from the same inputs as the quotas.
- **Decision:** The shared inputs keep sizing and quota arithmetic together. Independent fixture totals catch a wrong formula.
- **Reversibility:** Change the definition and revalidate both consumers before considering a different pilot.

## 2. Price and workload assumptions

- **Question:** How should this change explain burst capacity?
- **Answer:** Retain the application storage allowance, distinguish hourly increments from monthly totals and give an explicit mixed-job placement counterexample.
- **Answered by:** agent
- **Options:** Report only requested resources or include simultaneous memory peaks and service placement.
- **Decision:** Use peak memory in the example because requests alone can allow a combination that exceeds available memory. Check actual reservations, physical storage and schedulable capacity separately.
- **Reversibility:** Replace illustrative reserves with verified measurements in a future preflight.
