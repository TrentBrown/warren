#!/bin/sh
# Wait for a GateReeve-governed workflow's status to change.
#
#   wait-workflow.sh <workflow-id> <last-status> [timeout-seconds] [-- <status options>]
#
# Reads `gatereeve warren status <workflow-id> --json` every
# WARREN_WORKFLOW_POLL seconds (default 10) and returns as soon as
# `.workflow.status` differs from <last-status>, printing the full status
# record, exit 0. Pass an empty <last-status> to return on the first read.
# After the timeout (default 1800 s) it prints
# {"workflowId":...,"status":...,"timedOut":true}, exit 0.
# A failing `gatereeve` ends the wait with its exit code and an
# {"workflowId":...,"error":...} line.
# Options after `--` go to `gatereeve warren status`, for example
# `-- --ledger-root /path/to/ledger`.
#
# Run it as a background command in Claude Code: it is the wake signal for a
# governed workflow, which `warren wait --parent` cannot see.
set -u

if [ "$#" -lt 2 ]; then
	echo "usage: wait-workflow.sh <workflow-id> <last-status> [timeout-seconds] [-- <status options>]" >&2
	exit 2
fi
wf="$1"
last="$2"
shift 2
timeout=1800
if [ "$#" -gt 0 ] && [ "$1" != "--" ]; then
	timeout="$1"
	shift
fi
[ "$#" -gt 0 ] && [ "$1" = "--" ] && shift
poll="${WARREN_WORKFLOW_POLL:-10}"

out="$(mktemp "${TMPDIR:-/tmp}/warren-workflow.XXXXXX")" || exit 1
trap 'rm -f "$out"' EXIT

# Print .workflow.status of the status record on stdin, or nothing.
read_status() {
	node -e 'let s="";process.stdin.on("data",d=>{s+=d}).on("end",()=>{try{const j=JSON.parse(s);process.stdout.write(String(j?.workflow?.status??""))}catch{process.exit(3)}})'
}

elapsed=0
status=""
while :; do
	gatereeve warren status "$wf" --json "$@" >"$out" 2>/dev/null
	code=$?
	if [ "$code" -ne 0 ]; then
		printf '{"workflowId":"%s","error":"gatereeve warren status exited with code %s"}\n' "$wf" "$code"
		exit "$code"
	fi
	if ! status="$(read_status <"$out")"; then
		printf '{"workflowId":"%s","error":"gatereeve warren status printed no JSON record"}\n' "$wf"
		exit 1
	fi
	if [ "$status" != "$last" ]; then
		cat "$out"
		exit 0
	fi
	if [ "$elapsed" -ge "$timeout" ]; then
		printf '{"workflowId":"%s","status":"%s","timedOut":true}\n' "$wf" "$status"
		exit 0
	fi
	sleep "$poll"
	elapsed=$((elapsed + poll))
done
