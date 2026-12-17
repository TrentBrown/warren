#!/usr/bin/env bash
# Isolated infrastructure rehearsal. No operator profile or live action.
set -euo pipefail
umask 077
if (( $# )); then
  echo 'Usage: deploy/upcloud/check-pilot-a.sh' >&2
  exit 2
fi
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
work=$(realpath "$work")
mkdir "$work/tests"
# Only module source, lock and one plan test. No state, operator files or other tests.
module=deploy/upcloud/uks
shopt -s nullglob
sources=("$module"/*.tf "$module"/*.tf.json "$module"/*.tofu "$module"/*.tofu.json)
if (( ${#sources[@]} != 3 )); then
  echo 'Unexpected UKS module source inventory' >&2
  exit 1
fi
for file in "$module"/{main.tf,variables.tf,versions.tf,.terraform.lock.hcl}; do
  [[ -f "$file" && ! -L "$file" ]] || exit 1
  cp "$file" "$work/"
done
cp deploy/upcloud/pilot-a/mock.tftest.hcl "$work/tests/"

# Allow a trusted provider mirror, never ambient CLI arguments or variable overrides.
clean=(env -i "PATH=$PATH" "HOME=$work" "TMPDIR=$work" KUBECONFIG=/dev/null CHECKPOINT_DISABLE=1)
if [[ -n "${TF_CLI_CONFIG_FILE:-}" ]]; then
  clean+=("TF_CLI_CONFIG_FILE=$TF_CLI_CONFIG_FILE")
fi
# Go provider sockets have a short path limit. Resolve them relative to
# the private working directory, even when CI supplies a long TMPDIR.
run_pilot_a_tofu() (
  cd "$work"
  if ! "${clean[@]}" TMPDIR=. tofu "$@"; then
    printf 'Pilot A OpenTofu %s failed in the mock workspace.\n' "$1" >&2
    exit 1
  fi
)
run_pilot_a_tofu fmt -check -recursive
run_pilot_a_tofu init -backend=false -input=false -lockfile=readonly > /dev/null
run_pilot_a_tofu validate > /dev/null
run_pilot_a_tofu test -json -verbose > "$work/mock.jsonl"
jq -es 'map(select(.type == "test_plan")) | if length == 1 and .[0]["@testrun"] == "pilot_a"
  then .[0].test_plan else error("expected only the Pilot A plan") end' "$work/mock.jsonl" |
  "${clean[@]}" bun --no-env-file scripts/uks/pilot-a.ts
