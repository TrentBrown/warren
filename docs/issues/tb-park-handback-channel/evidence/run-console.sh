#!/usr/bin/env bash
# R9-R11 console run: boots a token-mode and a public-mode :memory: Warren
# from this checkout, then drives the SPA with Playwright at 390 and 1440 px,
# light and dark. Writes screenshots and console-run.txt to OUT (default:
# scripts/ui-visual/out/console-run, git-ignored; the verification check binds
# its hashes through `produces`). Exits nonzero on any FAIL line. Needs a built src/ui/dist.
# Usage: run-console.sh [out-dir]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-scripts/ui-visual/out/console-run}
mkdir -p "$out"
work=$(mktemp -d)
"$here/start-warren.sh" 18280 "$work/token" >"$work/token.log" 2>&1 &
p1=$!
"$here/start-warren.sh" 18290 "$work/public" public >"$work/public.log" 2>&1 &
p2=$!
trap 'kill "$p1" "$p2" 2>/dev/null || true' EXIT
for _ in $(seq 1 100); do
	curl -sf http://127.0.0.1:18280/healthz >/dev/null && curl -sf http://127.0.0.1:18290/healthz >/dev/null && break
	sleep 0.1
done
echo "Warren: $(git rev-parse HEAD); output: $out"
WARREN_URL=http://127.0.0.1:18280 WARREN_PUBLIC_URL=http://127.0.0.1:18290 \
	WARREN_TOKEN=local-contract-token OUT="$out" node "$here/console-run.mjs"
