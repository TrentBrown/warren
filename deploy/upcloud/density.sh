#!/usr/bin/env bash
# Launch N synthetic run-shaped pods in warren-runs (TrentBrown/warren#1, P11).
# Each pod carries the run-pod labels and security context, holds RSS MiB of
# memory and burns CPU for BUSY of every second. It makes no model calls.
# usage: density.sh <pass-label> <count> <cpu-request> <mem-request> [minutes] [rss-mib] [busy-fraction]
set -euo pipefail
# Use the caller's KUBECONFIG; default to the path RUNBOOK-K8S §10.7 writes.
export KUBECONFIG="${KUBECONFIG:-$HOME/.kube/uks.yaml}"
[ -r "$KUBECONFIG" ] || { echo "kubeconfig $KUBECONFIG not readable (set KUBECONFIG)" >&2; exit 2; }
LABEL=$1 N=$2 CPU=$3 MEM=$4 MIN=${5:-12} RSS=${6:-700} BUSY=${7:-0.3}
AGENT=ghcr.io/${GHCR_OWNER:?set GHCR_OWNER}/warren-agent:${IMAGE_TAG:?set IMAGE_TAG}
for i in $(seq 1 "$N"); do cat <<YAML
---
apiVersion: v1
kind: Pod
metadata:
  name: synth-$LABEL-$i
  namespace: warren-runs
  labels: {warren.io/managed-by: warren, warren.io/network: restricted, spike/synthetic: "$LABEL"}
spec:
  restartPolicy: Never
  automountServiceAccountToken: false
  securityContext: {runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: {type: RuntimeDefault}}
  containers:
    - name: agent
      image: $AGENT
      command: ["python3", "-c"]
      args:
        - |
          import time
          rss = bytearray($RSS * 1024 * 1024)
          for j in range(0, len(rss), 4096): rss[j] = 1
          end = time.time() + $MIN * 60
          while time.time() < end:
              t = time.time()
              while time.time() - t < $BUSY: pass
              time.sleep(1 - $BUSY)
      resources:
        requests: {cpu: "$CPU", memory: "$MEM", ephemeral-storage: 1Gi}
        limits: {cpu: "4", memory: 4Gi, ephemeral-storage: 2Gi}
      securityContext: {allowPrivilegeEscalation: false, capabilities: {drop: [ALL]}}
YAML
done | kubectl apply -f -
