#!/usr/bin/env bash
# Print the UpCloud account inventory that matters to the UKS spike (read-only),
# across every zone. It fails closed: a failed listing exits non-zero instead of
# printing a partial inventory that would look clean.
# The account credit balance it prints is private: do not paste it into public issues.
set -euo pipefail
export UPCLOUD_TOKEN="${UPCLOUD_TOKEN:-$(tr -d '\n\r ' < "${WARREN_UKS_SECRETS:-$HOME/.config/warren-uks-spike}/upcloud-token")}"

servers=$(upctl server list -o json)
storages=$(upctl storage list -o json)
clusters=$(upctl kubernetes list -o json)
lbs=$(upctl load-balancer list -o json)
networks=$(upctl network list -o json)
credits=$(upctl account show -o json | jq -e .credits)

echo "# UpCloud inventory — $(date -u +%FT%TZ)"
echo "account credits: $credits"
# upctl prints null for an empty list; `lines` turns that into "(none)" and lets a
# real jq error stop the script (set -e).
lines() { jq -r "($1 // []) | if length == 0 then \"  (none)\" else map($2)[] end"; }
echo "servers:"; lines .servers '"  \(.hostname) \(.plan) \(.zone) \(.state)"' <<<"$servers"
echo "storages:"; lines .storages '"  \(.title) \(.size)GB \(.tier) \(.zone) \(.state)"' <<<"$storages"
echo "kubernetes clusters:"; lines . '"  \(.name) \(.zone) \(.state // .operational_state)"' <<<"$clusters"
echo "load balancers:"; lines . '"  \(.name) \(.plan) \(.zone)"' <<<"$lbs"
echo "private networks (all zones):"
lines '(.networks // [] | map(select(.type == "private")))' '"  \(.name) \(.zone) \(.ip_networks[0].address // "")"' <<<"$networks"
