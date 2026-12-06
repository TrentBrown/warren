#!/usr/bin/env bash
# Delivery records for rubric R12, R13 and R14, fetched live from GitHub and
# printed so the Verification receipt carries them:
#   - R14: PR #20's base, state, draft flag, merge state, auto-merge and labels;
#   - R12: the PR description's Playpen section, with each of the 7 steps,
#     the WARREN_DATA_DIR setting, the throughId bound, the stop and start
#     around the restore, and the go-ahead statement asserted;
#   - R10: the PR description's warren#19 section, recording the race
#     harness, its results on the old and the final code, and the scripts;
#   - R13: the 3 issue comments, each with the PR URL, and the gatereeve#219
#     status naming the PR state, this checkout's head, both fixes and the
#     pending Playpen go-ahead.
# Needs an authenticated gh. Exits 0 only when every condition holds.
set -euo pipefail

REPO=TrentBrown/warren
PR=20
PR_URL="https://github.com/$REPO/pull/$PR"
HEAD_SHA=$(git rev-parse HEAD)
fail=0
check() { # description, then a command that must succeed
	local what=$1
	shift
	if "$@" >/dev/null 2>&1; then echo "ok: $what"; else echo "FAILED: $what"; fail=1; fi
}

echo "== R14: gh pr view $PR"
view=$(gh pr view "$PR" -R "$REPO" --json baseRefName,state,isDraft,mergedAt,autoMergeRequest,labels,headRefOid)
echo "$view"
check "base is main" jq -e '.baseRefName == "main"' <<<"$view"
check "state is OPEN" jq -e '.state == "OPEN"' <<<"$view"
check "not a draft" jq -e '.isDraft == false' <<<"$view"
check "not merged" jq -e '.mergedAt == null' <<<"$view"
check "auto-merge not armed" jq -e '.autoMergeRequest == null' <<<"$view"
check "no-automerge label set" jq -e '[.labels[].name] | index("no-automerge") != null' <<<"$view"
check "PR head is this checkout's HEAD" jq -e --arg h "$HEAD_SHA" '.headRefOid == $h' <<<"$view"

echo "== R12: PR description, Playpen section"
body=$(gh pr view "$PR" -R "$REPO" --json body --jq .body)
section=$(awk '/^## Playpen: after deploy/{on=1} /^## Test methods/{on=0} on' <<<"$body")
echo "$section"
for step in "# 1. Backup" "# 2. Export the server's environment" "# 3. Dry run" "# 4. Pass" "# 5. Verify" "# 6. Rollback" "# 7. Once verified, dispose of the backup"; do
	check "step present: $step" grep -qF -- "$step" <<<"$section"
done
check "VACUUM INTO backup command" grep -qF "VACUUM INTO" <<<"$section"
check "WARREN_DATA_DIR set explicitly" grep -qF 'WARREN_DATA_DIR="${WARREN_DATA_DIR:-$HOME/.warren/data}"' <<<"$section"
check "dry-run command" grep -qF "warren db scrub-events --dry-run" <<<"$section"
check "restore bounded by the events throughId" grep -qF "WHERE id <= '+Number(process.env.EV)" <<<"$section"
check "restore bounded by the tool_calls throughId" grep -qF "WHERE id <= '+Number(process.env.TC)" <<<"$section"
check "warren stopped before the restore" grep -qF "systemctl --user stop warren" <<<"$section"
check "warren started after the restore" grep -qF "systemctl --user start warren" <<<"$section"
check "backup disposal command" grep -qF 'rm -rf ~/.warren/backups/pre-scrub-$TS' <<<"$section"
check "go-ahead statement" grep -qF "only with Trent's go-ahead" <<<"$section"
check "no whole-database restore offered" bash -c '! grep -qiE "cp .*backups.*warren\.db .*data/warren\.db" <<<"$1"' _ "$section"

echo "== R10: PR description, warren#19 results"
proof=$(awk '/^## warren#19: root cause/{on=1} /^## warren#18:/{on=0} on' <<<"$body")
echo "$proof"
check "race harness described" grep -qF "Race harness ×200" <<<"$proof"
check "old-code race result recorded" grep -qF "**20 / 200 failed**" <<<"$proof"
check "final-code race result recorded" grep -qF "**0 / 200**" <<<"$proof"
check "boot cycles recorded" grep -qF "**0 / 20 failed**" <<<"$proof"
check "fixture-boot runs recorded" grep -qF "**10 / 10 runs pass**" <<<"$proof"
check "evidence scripts named" grep -qF "red-runs.sh" <<<"$proof"
check "step 0 checks the database location" grep -qF "# 0. Confirm" <<<"$section"

echo "== R13: issue comments"
comment() { gh api "repos/$1/issues/comments/$2" --jq .body; }
for ref in "TrentBrown/warren 7461488951 warren#18" "TrentBrown/warren 7461489882 warren#19" "TrentBrown/gatereeve 7461491681 gatereeve#219"; do
	read -r repo id label <<<"$ref"
	text=$(comment "$repo" "$id")
	echo "-- $label (https://github.com/$repo/issues/comments/$id)"
	echo "$text"
	check "$label comment has the PR URL" grep -qF "$PR_URL" <<<"$text"
done
status=$(comment TrentBrown/gatereeve 7461491681)
check "#219 status: PR state" grep -qF "ready for review and unmerged" <<<"$status"
check "#219 status: head ${HEAD_SHA:0:8}" grep -qF "${HEAD_SHA:0:8}" <<<"$status"
check "#219 status: warren#19 fix" grep -qF "warren#19" <<<"$status"
check "#219 status: warren#18 fix" grep -qF "warren db scrub-events" <<<"$status"
check "#219 status: Playpen go-ahead pending" grep -qF "go-ahead" <<<"$status"

if [ "$fail" -ne 0 ]; then
	echo "delivery records: FAILED"
	exit 1
fi
echo "delivery records: all conditions hold"
