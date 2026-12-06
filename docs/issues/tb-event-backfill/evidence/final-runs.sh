#!/usr/bin/env bash
# warren#19 repeated runs on this checkout (rubric R10): the race harness with
# 0 of 200 failures allowed, 20 bootFixture/healthz/stop cycles, and 10
# consecutive runs of scripts/ui-visual/fixture-boot.test.ts.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
EVID=docs/issues/tb-event-backfill/evidence

bun "$EVID/race.ts" 200 --max-fails 0
bun "$EVID/boot-loop.ts" 20
for run in $(seq 1 10); do
	if ! out=$(bun test scripts/ui-visual/fixture-boot.test.ts 2>&1); then
		tail -30 <<<"$out"
		echo "fixture-boot.test.ts: run $run failed"
		exit 1
	fi
	echo "fixture-boot.test.ts: run $run passed ($(grep -Eo '[0-9]+ pass' <<<"$out"))"
done
echo "final runs: all passed"
