# Decision Scratchpad - tb-uks-burst

## 1. Model boundaries

- **Answered by:** agent
- **Options:** Assume identical job slots, or count resource reservations from generated pods and compare them with a conservative budget.
- **Decision:** Assume 2,900m CPU, 11,988 MiB RAM and 24 GiB usable temporary storage per worker. Use an ordinary-first packing bound for the mixed case. Twenty-pod admission is independent of model account approval, actual throughput and remaining account quotas.
- **Reversibility:** Replace estimates with separately authorized measurements before considering deployment.

## 2. Provider concern

- **Answered by:** agent
- **Options:** Increase subscription parallelism, change the network or leave the live configuration intact.
- **Decision:** Retain subscription controls. Provider permission, credential handling and available usage warrant their own checks. No traffic changes or single-IP assumption.
- **Reversibility:** Revisit after the owner confirms the applicable plan and operating boundaries.
