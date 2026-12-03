#!/usr/bin/env bash
# Print the UKS spike's retained evidence (docs/issues/spike/upcloud-k8s/evidence/)
# exactly as committed, with each file's git blob id. Workflow tooling excludes
# that directory from review source exports, so a verification run prints it
# into a receipt that a reviewer can read. Fails if a file is untracked or
# differs from HEAD.
set -euo pipefail
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$REPO"
DIR=docs/issues/spike/upcloud-k8s/evidence

untracked=$(git ls-files --others --exclude-standard -- "$DIR")
changed=$(git diff --name-only HEAD -- "$DIR")
if [ -n "$untracked$changed" ]; then
  echo "FAIL: evidence not committed as-is:" >&2
  printf '%s\n' $untracked $changed >&2
  exit 1
fi

echo "HEAD $(git rev-parse HEAD)"
git ls-files -s -- "$DIR"
for f in $(git ls-files -- "$DIR"); do
  echo
  echo "===== $f (blob $(git rev-parse "HEAD:$f"))"
  git show "HEAD:$f"
done
