#!/usr/bin/env bash
# R7 contract smoke: GateReeve's questions client, extracted from a pinned
# GateReeve commit with `git archive` (never a moving worktree), against a
# local :memory: Warren started from this checkout.
# Usage: run-contract-smoke.sh <gatereeve-repo> <gatereeve-commit> [port]
set -euo pipefail
repo=$1; commit=$2; port=${3:-18180}
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
git -C "$repo" archive "$commit" plugin-src/shared/resources | tar -x -C "$work"
echo "GateReeve client: $commit:plugin-src/shared/resources/protocol/current/warren-questions.js"
echo "Warren: $(git rev-parse HEAD)"
"$here/start-warren.sh" "$port" "$work/data" >"$work/server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for _ in $(seq 1 100); do curl -sf "http://127.0.0.1:$port/healthz" >/dev/null && break; sleep 0.1; done
GATEREEVE_PROTOCOL_DIR="$work/plugin-src/shared/resources/protocol/current" \
	WARREN_URL="http://127.0.0.1:$port" WARREN_TOKEN=local-contract-token \
	node "$here/contract-smoke.mjs"
