#!/usr/bin/env bash
# Read a detached, read-only copy of the dedicated fixture. Expected values
# come from Warren and the separately verified image, never from the branch.
set -euo pipefail
export LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_ALLOW_PROTOCOL=file GIT_NO_REPLACE_OBJECTS=1 GIT_OPTIONAL_LOCKS=0
if [[ $# != 4 || $1 != /* || ! $2 =~ ^run_[a-zA-Z0-9]+$ || ! $4 =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Expected absolute bare path, run ID, branch and immutable main SHA' >&2
  exit 2
fi
cd -- "$1"
run=$2
ref=refs/heads/$3
base=$4
git check-ref-format "$ref"
[[ $3 != main && $(git rev-parse --is-bare-repository) == true ]]
[[ -d synthetic-worker/$run && ! -L synthetic-worker && ! -L synthetic-worker/$run ]]
[[ -f synthetic-worker/enabled && ! -L synthetic-worker/enabled ]]
printf 'disposable\n' | cmp - synthetic-worker/enabled
[[ $(git show-ref --hash --verify refs/heads/main) == "$base" ]]
head=$(git show-ref --hash --verify "$ref")
[[ $(git rev-list --parents -1 "$head") == "$head $base" ]]
path=synthetic-receipt.txt
[[ $(git ls-tree "$head" -- "$path") == "100644 blob "* ]]
git cat-file blob "$head:$path" | cmp - <(printf 'completed %s\n' "$run")
printf 'Verified claim, parent and receipt for %s at %s\n' "$run" "$head"
