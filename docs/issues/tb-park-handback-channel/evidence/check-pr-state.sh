#!/usr/bin/env bash
# R13 PR-state receipt: the PR is open, ready for review (not a draft), not
# merged, targets main, and its head is exactly this checkout's HEAD.
# Usage: check-pr-state.sh <owner/repo> <pr-number>
set -euo pipefail
repo=$1; number=$2
head=$(git rev-parse HEAD)
json=$(gh pr view "$number" --repo "$repo" --json number,url,state,isDraft,mergedAt,headRefOid,baseRefName)
echo "$json"
echo "$json" | HEAD_SHA="$head" node -e '
const pr = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
const fail = [];
if (pr.state !== "OPEN") fail.push(`state ${pr.state}`);
if (pr.isDraft) fail.push("draft");
if (pr.mergedAt) fail.push(`merged at ${pr.mergedAt}`);
if (pr.baseRefName !== "main") fail.push(`base ${pr.baseRefName}`);
if (pr.headRefOid !== process.env.HEAD_SHA) fail.push(`head ${pr.headRefOid} is not ${process.env.HEAD_SHA}`);
if (fail.length) { console.log(`FAIL ${fail.join("; ")}`); process.exit(1); }
console.log(`PASS PR ${pr.url} is open, ready for review, unmerged, targets main, head ${pr.headRefOid}`);
'
