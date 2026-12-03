#!/usr/bin/env bash
# Sample one synthetic density pass (P11): pod phases, running pods per node,
# node usage, pod CPU/memory (min/avg/max), OOMKilled count and cgroup CPU
# throttling totals. usage: sample-density.sh <pass-label>
set -euo pipefail
LABEL=$1
export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/uks.yaml}"
SEL="spike/synthetic=$LABEL"
echo "## $(date -u +%FT%TZ) pass $LABEL"
echo "phases:"; kubectl -n warren-runs get pods -l "$SEL" --no-headers | awk '{print $3}' | sort | uniq -c
echo "running pods per node:"
kubectl -n warren-runs get pods -l "$SEL" --field-selector=status.phase=Running \
  -o jsonpath='{range .items[*]}{.spec.nodeName}{"\n"}{end}' | sort | uniq -c
echo "nodes:"; kubectl top nodes --no-headers
echo "pod usage (min/avg/max):"
# Force numeric comparison (+0): fields stripped of their unit suffix are strings.
kubectl -n warren-runs top pods -l "$SEL" --no-headers | awk '
  { gsub("m", "", $2); gsub("Mi", "", $3); c = $2 + 0; m = $3 + 0
    sc += c; sm += m; n++
    if (n == 1 || c < cmin) cmin = c; if (n == 1 || c > cmax) cmax = c
    if (n == 1 || m < mmin) mmin = m; if (n == 1 || m > mmax) mmax = m }
  END { if (n) printf "  cpu_m avg=%.0f min=%d max=%d  mem_mi avg=%.0f min=%d max=%d  (n=%d)\n", sc/n, cmin, cmax, sm/n, mmin, mmax, n }'
echo "OOMKilled containers:"
kubectl -n warren-runs get pods -l "$SEL" -o json \
  | jq '[.items[].status.containerStatuses[]? | select((.lastState.terminated.reason // .state.terminated.reason // "") == "OOMKilled")] | length'
echo "cpu throttling (cgroup cpu.stat, running pods):"
for p in $(kubectl -n warren-runs get pods -l "$SEL" --field-selector=status.phase=Running -o name); do
  kubectl -n warren-runs exec "${p#pod/}" -- awk '/^(nr_periods|nr_throttled|throttled_usec) /{printf "%s=%s ", $1, $2}' /sys/fs/cgroup/cpu.stat
  echo
done | awk '{ for (i = 1; i <= NF; i++) { split($i, a, "="); s[a[1]] += a[2] } n++ }
  END { printf "  pods=%d nr_periods=%d nr_throttled=%d throttled_s=%.1f\n", n, s["nr_periods"], s["nr_throttled"], s["throttled_usec"] / 1e6 }'
