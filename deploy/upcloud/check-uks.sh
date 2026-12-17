#!/usr/bin/env bash
# Preview with mock resources in a fresh directory, away from live state and inputs.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

unset UPCLOUD_TOKEN UPCLOUD_USERNAME UPCLOUD_PASSWORD TF_DATA_DIR
kubectl version --client
cp deploy/upcloud/uks/{*.tf,.terraform.lock.hcl,example.tfvars} "$work/"
cp -r deploy/upcloud/uks/tests "$work/"
tofu -chdir="$work" fmt -recursive -check -diff
tofu -chdir="$work" fmt -check -diff example.tfvars
tofu -chdir="$work" init -backend=false -input=false -lockfile=readonly
tofu -chdir="$work" validate
run_mock_plans() {
  local log="$1"
  shift
  if ! tofu -chdir="$work" test -json -verbose "$@" > "$log"; then
    jq -r 'select(.type != "test_plan") | .["@message"], (.diagnostic.detail // empty)' "$log" >&2
    return 1
  fi
  jq -r 'select(.type == "test_summary") | .["@message"]' "$log"
}

run_mock_plans "$work/tests.jsonl" -var-file=example.tfvars
jq -e 'select(.type == "test_plan" and .["@testrun"] == "burst") | .test_plan.output_changes.addons.after' "$work/tests.jsonl" |
  bun --no-env-file scripts/uks/burst.ts --mock-plan

for scenario in example production; do
  echo "Simulated UKS plan: $scenario"
  jq -e --arg scenario "$scenario" '
    select(.type == "test_plan" and .["@testrun"] == $scenario) | .test_plan
    | {resources: [.resource_changes[] | {address, actions: .change.actions, initial: .change.after.node_count}],
       addons: .output_changes.addons.after}
  ' "$work/tests.jsonl" > "$work/summary.json"
  cat "$work/summary.json"
  if [[ "$scenario" == example ]]; then
    jq -e '.addons' "$work/summary.json" | bun --no-env-file scripts/uks/rehearse.ts --mock-plan
  fi
  jq -e '.addons' "$work/summary.json" | bun scripts/render-upcloud-addons.ts > "$work/$scenario.yaml"
  grep -E -- '--nodes=|--max-nodes-total=' "$work/$scenario.yaml"
done

bun --no-env-file scripts/uks/pilot-fixture.ts "$work"
cp deploy/upcloud/pilot.tftest.hcl "$work/tests/"
tofu -chdir="$work" fmt -check -diff tests/pilot.tftest.hcl
run_mock_plans "$work/pilot.jsonl" -filter=tests/pilot.tftest.hcl -var-file=pilot/terraform.tfvars.json
jq -e 'select(.type == "test_plan" and .["@testrun"] == "pilot") | .test_plan.output_changes.addons.after' "$work/pilot.jsonl" |
  bun --no-env-file scripts/uks/pilot-fixture.ts --check-addons

for path in deploy/upcloud/uks/{terraform.tfvars,custom.auto.tfvars.json,terraform.tfstate,terraform.tfstate.backup,change.tfplan,live/addons.yaml}; do
  git check-ignore -v "$path"
done
deploy/upcloud/check-pilot-a.sh
deploy/upcloud/check-overlay-render.sh
bun test scripts/uks scripts/upcloud-scripts.test.ts scripts/render-upcloud-addons.test.ts
