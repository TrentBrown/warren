#!/bin/sh
# Dispatch a Warren run and return as soon as it is spawned.
#
#   dispatch.sh <warren run arguments...>
#
# Pass the `warren run` arguments without --json; this script adds it.
# It prints exactly one warren.cli/v1 record on stdout:
#   - the `spawned` progress record (read data.runId), exit 0. The CLI is then
#     stopped; the run keeps going on the server, because the CLI only tails it
#     and only `warren cancel` cancels a run;
#   - the CLI's own last record when the CLI ends first (a refusal, a usage
#     error, an unreachable server), with the CLI's exit code (1 if it was 0);
#   - an error record with code `dispatch_timeout` when no spawned record
#     arrives within WARREN_DISPATCH_TIMEOUT seconds (default 120), exit 1.
#     The run may still exist: list the coordinator's workers before retrying.
#
# The CLI is stopped with SIGTERM, not SIGINT: a background job of a
# non-interactive sh ignores SIGINT.
set -u

timeout="${WARREN_DISPATCH_TIMEOUT:-120}"
log="$(mktemp "${TMPDIR:-/tmp}/warren-dispatch.XXXXXX")" || exit 1
trap 'rm -f "$log"' EXIT

warren run "$@" --json >"$log" 2>/dev/null &
pid=$!

stop_cli() {
	kill -TERM "$pid" 2>/dev/null
	wait "$pid" 2>/dev/null
}

elapsed=0
while :; do
	if grep -q '"stage":"spawned"' "$log"; then
		grep -m 1 '"stage":"spawned"' "$log"
		stop_cli
		exit 0
	fi
	if ! kill -0 "$pid" 2>/dev/null; then
		wait "$pid"
		code=$?
		# The CLI may have printed the spawned record and then exited (a tail
		# that fails just after the spawn): the run exists, so report it.
		if grep -q '"stage":"spawned"' "$log"; then
			grep -m 1 '"stage":"spawned"' "$log"
			exit 0
		fi
		[ "$code" -eq 0 ] && code=1
		if [ -s "$log" ]; then
			tail -n 1 "$log"
		else
			printf '{"schema":"warren.cli/v1","type":"error","command":"run","exitCode":%s,"error":{"code":"dispatch_no_output","message":"warren run exited with code %s and printed no record"}}\n' "$code" "$code"
		fi
		exit "$code"
	fi
	if [ "$elapsed" -ge "$timeout" ]; then
		stop_cli
		printf '{"schema":"warren.cli/v1","type":"error","command":"run","exitCode":1,"error":{"code":"dispatch_timeout","message":"no spawned record within %s s; the run may exist, list the coordinator workers before retrying"}}\n' "$timeout"
		exit 1
	fi
	sleep 1
	elapsed=$((elapsed + 1))
done
