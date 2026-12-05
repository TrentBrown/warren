#!/usr/bin/env bash
# Start a local Warren server for the questions contract test.
# Usage: start-warren.sh <port> <data-dir> [public]
set -euo pipefail
PORT=${1:-18080}; DATA=${2:-$(mktemp -d)}
export WARREN_DB_URL=:memory: WARREN_API_TOKEN=local-contract-token WARREN_BIND_HOST=127.0.0.1 \
  WARREN_BIND_PORT="$PORT" WARREN_DATA_DIR="$DATA" WARREN_FORGE=fake WARREN_SCHEDULER_DISABLED=1 \
  WARREN_PLAN_RUN_DISABLED=1 WARREN_WATCHDOG_DISABLED=1 WARREN_WORKSPACE_GC_DISABLED=1 \
  WARREN_FORGE_HEARTBEAT_DISABLED=1 WARREN_PREVIEW_EVICTION_DISABLED=1
if [ "${3:-}" = public ]; then export WARREN_AUTH=public WARREN_PUBLIC_ALLOWLIST=example-owner; fi
exec bun src/server/main/index.ts
