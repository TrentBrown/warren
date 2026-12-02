#!/usr/bin/env bash
# Print the UpCloud account inventory relevant to the UKS spike (read-only).
set -uo pipefail
export UPCLOUD_TOKEN="${UPCLOUD_TOKEN:-$(tr -d '\n\r ' < "${WARREN_UKS_SECRETS:-$HOME/.config/warren-uks-spike}/upcloud-token")}"
echo "# UpCloud inventory — $(date -u +%FT%TZ)"
echo "account credits: $(upctl account show -o json | jq .credits)  # private: do not paste into public issues"
echo "servers:";  upctl server list -o json | jq -r '.servers[] | "  \(.hostname) \(.plan) \(.zone) \(.state)"'
echo "storages:"; upctl storage list -o json | jq -r '.storages[] | "  \(.title) \(.size)GB \(.tier) \(.zone) \(.state)"'
echo "kubernetes clusters:"; upctl kubernetes list -o json | jq -r '.[]? | "  \(.name) \(.zone) \(.state // .operational_state)"'
echo "load balancers:"; upctl load-balancer list -o json | jq -r '.[]? | "  \(.name) \(.plan) \(.zone)"'
echo "private networks (us-sjo1):"; upctl network list --zone us-sjo1 -o json | jq -r '.networks[]? | select(.type=="private") | "  \(.name) \(.ip_networks[0].address // "")"'
